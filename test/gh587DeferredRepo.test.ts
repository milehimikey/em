// SPDX-License-Identifier: MIT
// GH #587, from the field proof (#550): a repository that is built later. `deferred: true` on a
// `repos:` entry in system.yaml says the repository is not being built yet. A work unit placed
// there is not owed: it has no brief and no Ledger record, nothing waits for it, and its slice
// closes with the units that were built. The slice's shipped record names those repositories, so
// the unit still to build stays visible, and is added to the record when it is built.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rmTemp } from "./helpers/rmTemp.js";
import { createMultiRepoProject, MultiRepoProject } from "./helpers/multiRepoProject.js";
import { parseManifest } from "../src/system/manifest.js";
import { compile } from "../src/pipeline.js";
import { planRepoConformance } from "../src/cli/conformRepos.js";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const em = (args: string[], cwd: string) => {
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), join(ROOT, "src", "cli.ts"), ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const MAP = `codeMapSchemaVersion: "1.0"\ndefault: {repo: orders}\npersonas:\n  Customer: {repo: web}\n`;
const system = (deferred: readonly string[]): string =>
  `systemSchemaVersion: "2.1"\nname: Shop\nrepos:\n` +
  ["web", "orders"].map((r) => `  ${r}: {remote: "git@github.com:acme/${r}.git"${deferred.includes(r) ? ", deferred: true" : ""}}\n`).join("") +
  `models:\n  shop: {source: shop/shop.em}\n`;

describe("GH #587: `deferred: true` in system.yaml", () => {
  it("is an optional boolean on a repos: entry", () => {
    const ok = parseManifest(system(["web"]));
    expect(ok.ok && ok.manifest.repos.map((r) => [r.id, r.deferred])).toEqual([["web", true], ["orders", false]]);
    const bad = parseManifest(system([]).replace(`web: {remote: "git@github.com:acme/web.git"}`, `web: {remote: "git@github.com:acme/web.git", deferred: later}`));
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0].message).toContain('repo "web": `deferred` must be true or false');
  });
});

describe("GH #587: a slice with a unit in a deferred repository", () => {
  let p: MultiRepoProject;
  const sys = (deferred: readonly string[]) => writeFileSync(join(p.modelRepo, "system.yaml"), system(deferred));
  const plan = () => JSON.parse(em(["engagement", "plan", "shop.em", "all", "--json"], p.modelDir).stdout);
  const node = (id: string) => plan().units.find((u: any) => u.id === id);
  const doc = (key: string) => readFileSync(join(p.modelDir, "slices", `${key}.md`), "utf8");

  beforeAll(() => {
    p = createMultiRepoProject(["web", "orders"], MAP);
    // place-order is public-touching: with its contract generated it is ready, and not held.
    expect(em(["api", "generate", "shop.em"], p.modelDir).status).toBe(0);
    expect(em(["engagement", "new", "shop.em", "all", "--slices", "place-order,cancel-order"], p.modelDir).status).toBe(0);
  });
  afterAll(() => rmTemp(p.base));

  it("with nothing deferred, the plan carries no `deferred` key", () => {
    expect(plan().units.some((u: any) => "deferred" in u)).toBe(false);
    expect(node("close:place-order").dependsOn).toEqual(["place-order@web", "place-order@orders"]);
    sys(["web"]);
  });

  it("the plan marks the unit deferred, and the closing step no longer waits for it", () => {
    expect(node("place-order@web")).toMatchObject({ deferred: true, state: "planned", pr: null });
    expect(node("place-order@orders").deferred).toBeUndefined();
    expect(node("close:place-order").dependsOn).toEqual(["place-order@orders"]);
    const text = em(["engagement", "plan", "shop.em", "all"], p.modelDir).stdout;
    expect(text).toContain("place-order@web — web · 1 element · deferred: this repository is not built yet");
    expect(text).toMatch(/^startable now: place-order@orders$/m);
  });

  it("a unit that waits for a deferred unit is reported before dispatch", () => {
    // cancel-order has no public element, so its web unit waits for its orders unit.
    sys(["orders"]);
    const finding = plan().preflight.find((f: any) => f.kind === "unit-waits-on-deferred");
    expect(finding).toMatchObject({ subject: "cancel-order@web", slices: ["cancel-order"] });
    expect(finding.message).toContain("waits for cancel-order@orders");
    // The other way round nothing is blocked: the deferred unit is the one that waits.
    sys(["web"]);
    expect(plan().preflight.some((f: any) => f.kind === "unit-waits-on-deferred")).toBe(false);
  });

  it("there is no brief for the deferred unit unless it is asked for, and its sibling is told", () => {
    const all = JSON.parse(em(["engagement", "brief", "shop.em", "all", "--json"], p.modelDir).stdout);
    expect(all.slices.map((s: any) => s.unit.id)).toEqual(["place-order@orders", "cancel-order@orders"]);
    expect(all.slices[0].unit.siblings).toEqual([expect.objectContaining({ id: "place-order@web", deferred: true })]);
    const text = em(["engagement", "brief", "shop.em", "all", "--slice", "place-order"], p.modelDir).stdout;
    expect(text).toContain("deferred: that repository is not built yet");
    const asked = JSON.parse(em(["engagement", "brief", "shop.em", "all", "--slice", "place-order", "--unit", "web", "--json"], p.modelDir).stdout);
    expect(asked.slices.map((s: any) => s.unit.id)).toEqual(["place-order@web"]);
  });

  it("the Ledger records the slice as one unit: merged when the built unit is", () => {
    const set = (...args: string[]) => em(["engagement", "set", "shop.em", "all", ...args], p.modelDir);
    const refused = set("place-order", "--unit", "web", "--state", "building");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('repo "web" is marked `deferred: true` in system.yaml, so slice "place-order" owes no unit there');
    const done = set("place-order", "--state", "merged", "--pr", "https://github.com/acme/orders/pull/7");
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toContain("set place-order: merged");
    const text = readFileSync(join(p.modelDir, "engagements", "all.md"), "utf8");
    expect(text).toContain('{key: place-order, state: merged, branch: null, base: null, pr: "https://github.com/acme/orders/pull/7"}');
    expect(node("place-order@orders").state).toBe("merged");
    expect(node("place-order@web")).toMatchObject({ deferred: true, state: "planned" });
  });

  it("mark-implemented flips the doc on the owed unit, and the record says which repository was built", () => {
    const r = em(["slice", "mark-implemented", "shop.em", "place-order", "https://github.com/acme/orders/pull/7", "--json"], p.modelDir);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ implementedIn: "orders=https://github.com/acme/orders/pull/7", unit: "place-order@orders", complete: true, waiting: [] });
    expect(doc("place-order")).toContain("status: implemented");
    expect(doc("place-order")).toContain("implementedIn: orders=https://github.com/acme/orders/pull/7\nunitsDeferred: web\n");
    expect(node("close:place-order").state).toBe("merged");
  });

  it("em query slices lists the unit still to build", () => {
    const q = JSON.parse(em(["query", "slices", "shop.em", "--json"], p.modelDir).stdout);
    expect(q.results.find((s: any) => s.ref === "place-order").unitsOutstanding).toEqual(["web"]);
    expect(q.results.find((s: any) => s.ref === "cancel-order").unitsOutstanding).toBeUndefined();
    expect(em(["query", "slices", "shop.em", "--repo", "web"], p.modelDir).stdout).toContain("units-outstanding=[web]");
  });

  it("em repos check does not fail on a deferred repository with no checkout", () => {
    rmSync(p.repoDir("web"), { recursive: true, force: true });
    const r = em(["repos", "check", "shop.em", "--json", "--exit-code"], p.modelDir);
    expect(r.status).toBe(0);
    const report = JSON.parse(r.stdout);
    expect(report.ok).toBe(true);
    expect(report.repos.find((x: any) => x.id === "web")).toMatchObject({ status: "missing", deferred: true });
    expect(report.repos.find((x: any) => x.id === "orders").deferred).toBeUndefined();
    const text = em(["repos", "check", "shop.em"], p.modelDir).stdout;
    expect(text).toContain("deferred: not built yet");
    expect(text).toContain("no checkout is needed while it is deferred");
    expect(text).toContain("2 of 3 repos resolved, 1 deferred with no checkout");
    expect(report.summary).toMatchObject({ total: 3, resolved: 2, missing: 1, deferred: 1 });
  });

  it("conformance does not ask for a revision of a deferred repository", () => {
    const { model, refs } = compile(readFileSync(join(p.modelDir, "shop.em"), "utf8"));
    const planned = planRepoConformance({ modelFile: join(p.modelDir, "shop.em"), model, refs, repoValues: [], recordedRevision: null });
    expect(planned.mode === "multi" && planned.inPlay).toEqual(["orders"]);
  });

  it("when the repository is built, a second engagement sees the unit as still to build", () => {
    sys([]);
    expect(em(["engagement", "new", "shop.em", "app", "--slices", "place-order"], p.modelDir).status).toBe(0);
    const second = () => JSON.parse(em(["engagement", "plan", "shop.em", "app", "--json"], p.modelDir).stdout);
    const at = (id: string) => second().units.find((u: any) => u.id === id);
    // The slice doc says implemented, but one owed unit is not in its record: not done.
    expect(second().slices[0]).toMatchObject({ key: "place-order", state: "planned", stateInferred: false, docStatus: "implemented", ready: true, held: null });
    expect(at("place-order@orders")).toMatchObject({ state: "merged", pr: "https://github.com/acme/orders/pull/7" });
    expect(at("place-order@web")).toMatchObject({ state: "planned", pr: null });
    expect(at("place-order@web").deferred).toBeUndefined();
    expect(at("close:place-order")).toMatchObject({ state: "planned", dependsOn: ["place-order@web", "place-order@orders"] });
    const text = em(["engagement", "plan", "shop.em", "app"], p.modelDir).stdout;
    expect(text).toMatch(/^startable now: place-order@web$/m);
    // Recording the late unit: the built one starts out merged, with its link.
    const set = em(["engagement", "set", "shop.em", "app", "place-order", "--unit", "web", "--state", "merged", "--pr", "https://github.com/acme/web/pull/3"], p.modelDir);
    expect(set.status, set.stderr).toBe(0);
    expect(set.stdout).toContain("slice place-order: merged, 2 of 2 units merged");
    expect(em(["engagement", "plan", "shop.em", "app"], p.modelDir).stdout).toMatch(/^startable now: close:place-order$/m);
  });

  it("when the repository is built, its unit is added to the shipped record", () => {
    // Both units are owed again, so the unit has to be named.
    const bare = em(["slice", "mark-implemented", "shop.em", "place-order", "https://github.com/acme/web/pull/3"], p.modelDir);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain("record each pull request with --unit <repo>");
    const r = em(["slice", "mark-implemented", "shop.em", "place-order", "https://github.com/acme/web/pull/3", "--unit", "web", "--json"], p.modelDir);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ changed: true, complete: true, waiting: [] });
    expect(doc("place-order")).toContain("implementedIn: orders=https://github.com/acme/orders/pull/7,web=https://github.com/acme/web/pull/3");
    expect(doc("place-order")).not.toContain("unitsDeferred");
    expect(doc("place-order")).toContain("status: implemented");
    const q = JSON.parse(em(["query", "slices", "shop.em", "--json"], p.modelDir).stdout);
    expect(q.results.find((s: any) => s.ref === "place-order").unitsOutstanding).toBeUndefined();
    // Running it again changes nothing.
    const again = em(["slice", "mark-implemented", "shop.em", "place-order", "https://github.com/acme/web/pull/3", "--unit", "web", "--json"], p.modelDir);
    expect(JSON.parse(again.stdout).changed).toBe(false);
    // The record is complete, so the second engagement's closing step is done.
    const plan2 = JSON.parse(em(["engagement", "plan", "shop.em", "app", "--json"], p.modelDir).stdout);
    expect(plan2.units.find((u: any) => u.id === "close:place-order").state).toBe("merged");
  });

  it("a slice whose every repository is deferred has nothing to close", () => {
    sys(["web", "orders"]);
    expect(node("close:cancel-order")).toMatchObject({ deferred: true, dependsOn: [] });
    const r = em(["slice", "mark-implemented", "shop.em", "cancel-order", "https://github.com/acme/orders/pull/9"], p.modelDir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('slice "cancel-order" owes no work unit');
  });
});

// States an independent review found the first cut got wrong.
describe("GH #587: deferring and un-deferring part-way through", () => {
  let p: MultiRepoProject;
  const sys = (deferred: readonly string[]) => writeFileSync(join(p.modelRepo, "system.yaml"), system(deferred));
  const run = (...args: string[]) => em(args, p.modelDir);
  const planOf = (slug: string) => JSON.parse(run("engagement", "plan", "shop.em", slug, "--json").stdout);
  const doc = (key: string) => readFileSync(join(p.modelDir, "slices", `${key}.md`), "utf8");
  const fresh = () => {
    if (p) rmTemp(p.base);
    p = createMultiRepoProject(["web", "orders"], MAP);
    expect(run("api", "generate", "shop.em").status).toBe(0);
    expect(run("engagement", "new", "shop.em", "all", "--slices", "place-order,open-orders").status).toBe(0);
  };
  afterAll(() => rmTemp(p.base));

  it("a project that never deferred is untouched when its code map later gains a repository", () => {
    fresh();
    for (const [repo, n] of [["web", 1], ["orders", 2]] as const) {
      expect(run("slice", "mark-implemented", "shop.em", "place-order", `https://x/${repo}/${n}`, "--unit", repo).status).toBe(0);
    }
    expect(doc("place-order")).not.toContain("unitsDeferred");
    // The Orders context moves to a third repository after the slice shipped.
    writeFileSync(join(p.modelRepo, "system.yaml"), system([]).replace("models:", `  mobile: {remote: "git@github.com:acme/mobile.git"}\nmodels:`));
    p.setCodeMap(`${MAP}contexts:\n  Orders: {repo: mobile}\n`);
    const slice = planOf("all").slices.find((s: any) => s.key === "place-order");
    expect(slice).toMatchObject({ state: "merged", stateInferred: true });
    expect(planOf("all").units.find((u: any) => u.id === "close:place-order").state).toBe("merged");
    expect(run("query", "slices", "shop.em").stdout).not.toContain("units-outstanding");
    const late = run("slice", "mark-implemented", "shop.em", "place-order", "https://x/mobile/9", "--unit", "mobile");
    expect(late.status).toBe(1);
    expect(late.stderr).toContain("already marked implemented with a different URL");
  });

  it("per-unit records, then the repository is deferred: the slice follows the owed units", () => {
    fresh();
    const set = (...a: string[]) => run("engagement", "set", "shop.em", "all", "place-order", ...a);
    expect(set("--unit", "web", "--state", "building").status).toBe(0);
    expect(set("--unit", "orders", "--state", "merged").status).toBe(0);
    expect(planOf("all").slices.find((s: any) => s.key === "place-order").state).toBe("building");
    sys(["web"]);
    // Plan and status agree with no further write.
    expect(planOf("all").slices.find((s: any) => s.key === "place-order").state).toBe("merged");
    const status = JSON.parse(run("engagement", "status", "shop.em", "all", "--json").stdout);
    expect(status.slices.find((s: any) => s.key === "place-order").state).toBe("merged");
    // Re-recording the merged unit writes the slice's state down.
    const again = set("--unit", "orders", "--state", "merged");
    expect(again.status, again.stderr).toBe(0);
    expect(readFileSync(join(p.modelDir, "engagements", "all.md"), "utf8")).toContain("{key: place-order, state: merged,");
  });

  it("a link recorded before the repository was deferred is kept at the flip", () => {
    fresh();
    expect(run("slice", "mark-implemented", "shop.em", "place-order", "https://x/web/1", "--unit", "web").status).toBe(0);
    expect(doc("place-order")).toContain("implementedInPending: web=https://x/web/1");
    sys(["web"]);
    const refused = run("slice", "mark-implemented", "shop.em", "place-order", "https://x/web/1", "--unit", "web");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('repo "web" is marked `deferred: true` in system.yaml');
    const flip = run("slice", "mark-implemented", "shop.em", "place-order", "https://x/orders/2");
    expect(flip.status, flip.stderr).toBe(0);
    expect(flip.stdout).toContain("(implementedIn: orders=https://x/orders/2,web=https://x/web/1)");
    expect(doc("place-order")).toContain("implementedIn: orders=https://x/orders/2,web=https://x/web/1");
    expect(doc("place-order")).not.toContain("implementedInPending");
    // Built, so nothing is left for later.
    expect(doc("place-order")).not.toContain("unitsDeferred");
  });

  it("the engagement that finished the slice stays finished after the mark is removed", () => {
    fresh();
    sys(["web"]);
    expect(run("engagement", "set", "shop.em", "all", "place-order", "--state", "merged", "--pr", "https://x/orders/2").status).toBe(0);
    expect(run("slice", "mark-implemented", "shop.em", "place-order", "https://x/orders/2").status).toBe(0);
    sys([]);
    const plan = planOf("all");
    const at = (id: string) => plan.units.find((u: any) => u.id === id);
    expect(plan.slices.find((s: any) => s.key === "place-order").state).toBe("merged");
    expect(at("place-order@orders")).toMatchObject({ state: "merged", pr: "https://x/orders/2" });
    // Not this engagement's unit, and never shown merged on another unit's link.
    expect(at("place-order@web")).toMatchObject({ deferred: true, state: "planned", pr: null });
    expect(at("close:place-order").state).toBe("merged");
    expect(run("engagement", "plan", "shop.em", "all").stdout).not.toMatch(/^startable now: .*place-order/m);
    // A later engagement: the unit the record names can be re-recorded as merged without a refusal.
    expect(run("engagement", "new", "shop.em", "app", "--slices", "place-order").status).toBe(0);
    const same = run("engagement", "set", "shop.em", "app", "place-order", "--unit", "orders", "--state", "merged");
    expect(same.status, same.stderr).toBe(0);
    // The unit stays visible when the doc's status moves on to its next draft.
    writeFileSync(join(p.modelDir, "slices", "place-order.md"), doc("place-order").replace("status: implemented", "status: draft"));
    expect(run("query", "slices", "shop.em", "--repo", "web").stdout).toContain("units-outstanding=[web]");
  });

  it("a slice whose every repository is deferred: nothing to brief, nothing to record", () => {
    fresh();
    sys(["orders"]); // open-orders is all in orders
    const brief = run("engagement", "brief", "shop.em", "all", "--slice", "open-orders");
    expect(brief.status).toBe(1);
    expect(brief.stderr).toContain('slice "open-orders" has no work unit to brief');
    const set = run("engagement", "set", "shop.em", "all", "open-orders", "--state", "merged");
    expect(set.status).toBe(1);
    expect(set.stderr).toContain('slice "open-orders" owes no work unit');
  });

  it("a recorded revision that names a deferred repository is not compared", () => {
    fresh();
    sys(["web"]);
    const { model, refs } = compile(readFileSync(join(p.modelDir, "shop.em"), "utf8"));
    const planned = planRepoConformance({ modelFile: join(p.modelDir, "shop.em"), model, refs, repoValues: [], recordedRevision: "orders=abc1234,web=def5678" });
    expect(planned.mode === "multi" && planned.inPlay).toEqual(["orders"]);
  });
});

// A second review, after the rework.
describe("GH #587: the late unit, in the states a second review probed", () => {
  let p: MultiRepoProject;
  const sys = (deferred: readonly string[]) => writeFileSync(join(p.modelRepo, "system.yaml"), system(deferred));
  const run = (...args: string[]) => em(args, p.modelDir);
  const planOf = (slug: string) => JSON.parse(run("engagement", "plan", "shop.em", slug, "--json").stdout);
  const docPath = () => join(p.modelDir, "slices", "place-order.md");
  const doc = () => readFileSync(docPath(), "utf8");
  // place-order shipped with `web` deferred, the mark then removed, a later engagement `app` open.
  const shippedThenUndeferred = () => {
    if (p) rmTemp(p.base);
    p = createMultiRepoProject(["web", "orders"], MAP);
    expect(run("api", "generate", "shop.em").status).toBe(0);
    expect(run("engagement", "new", "shop.em", "all", "--slices", "place-order").status).toBe(0);
    sys(["web"]);
    expect(run("engagement", "set", "shop.em", "all", "place-order", "--state", "merged", "--pr", "https://x/orders/2").status).toBe(0);
    expect(run("slice", "mark-implemented", "shop.em", "place-order", "https://x/orders/2").status).toBe(0);
    sys([]);
    expect(run("engagement", "new", "shop.em", "app", "--slices", "place-order").status).toBe(0);
  };
  afterAll(() => rmTemp(p.base));

  it("a next version that is not ratified yet is not planned as buildable", () => {
    shippedThenUndeferred();
    for (const status of ["draft", "reviewed"]) {
      writeFileSync(docPath(), doc().replace(/^status: .*$/m, `status: ${status}`));
      const plan = planOf("app");
      expect(plan.slices[0]).toMatchObject({ state: "merged", stateInferred: true });
      expect(run("engagement", "plan", "shop.em", "app").stdout).toMatch(/^startable now: none$/m);
      // Still visible as a unit to build.
      expect(run("query", "slices", "shop.em", "--repo", "web").stdout).toContain("units-outstanding=[web]");
    }
  });

  it("the later engagement briefs only the unit still to build", () => {
    shippedThenUndeferred();
    const briefs = JSON.parse(run("engagement", "brief", "shop.em", "app", "--slice", "place-order", "--json").stdout);
    expect(briefs.slices.map((s: any) => s.unit.id)).toEqual(["place-order@web"]);
  });

  it("recording the late unit on the doc first does not strand the slice", () => {
    shippedThenUndeferred();
    expect(run("slice", "mark-implemented", "shop.em", "place-order", "https://x/web/5", "--unit", "web").status).toBe(0);
    const set = run("engagement", "set", "shop.em", "app", "place-order", "--unit", "web", "--state", "merged", "--pr", "https://x/web/5");
    expect(set.status, set.stderr).toBe(0);
    expect(set.stdout).toContain("slice place-order: merged, 2 of 2 units merged");
    const status = JSON.parse(run("engagement", "status", "shop.em", "app", "--json").stdout);
    expect(status.slices[0].state).toBe("merged");
    // The engagement that first finished the slice shows the late unit under its own link.
    const web = planOf("all").units.find((u: any) => u.id === "place-order@web");
    expect(web).toMatchObject({ state: "merged", pr: "https://x/web/5" });
    expect(web.deferred).toBeUndefined();
  });

  it("naming a deferred repository is refused even when it already has a Ledger record", () => {
    shippedThenUndeferred();
    expect(run("engagement", "set", "shop.em", "app", "place-order", "--unit", "web", "--state", "building").status).toBe(0);
    sys(["web"]);
    const refused = run("engagement", "set", "shop.em", "app", "place-order", "--unit", "web", "--state", "review");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('repo "web" is marked `deferred: true` in system.yaml');
  });

  it("a version shipped as one pull request clears a stale unitsDeferred line, and its re-run is a no-op", () => {
    shippedThenUndeferred();
    expect(doc()).toContain("unitsDeferred: web");
    // Re-running the original call is still the no-op, though the record is per repository now.
    p.setCodeMap(`codeMapSchemaVersion: "1.0"\ndefault: {repo: orders}\n`);
    const again = run("slice", "mark-implemented", "shop.em", "place-order", "https://x/orders/2", "--json");
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout).changed).toBe(false);
    // The next version, all in one repository now.
    writeFileSync(docPath(), doc().replace("status: implemented", "status: ready-to-implement").replace(/^version: 1$/m, "version: 2"));
    const v2 = run("slice", "mark-implemented", "shop.em", "place-order", "https://x/orders/8");
    expect(v2.status, v2.stderr).toBe(0);
    expect(doc()).toContain("implementedIn: https://x/orders/8");
    expect(doc()).not.toContain("unitsDeferred");
  });

  it("a hand-edited unitsDeferred line is still read", () => {
    shippedThenUndeferred();
    for (const value of ["web # the phone app", "[web]", "web, web", '"web"']) {
      writeFileSync(docPath(), doc().replace(/^unitsDeferred: .*$/m, `unitsDeferred: ${value}`));
      expect(run("query", "slices", "shop.em", "--repo", "web").stdout, value).toContain("units-outstanding=[web]");
    }
  });
});
