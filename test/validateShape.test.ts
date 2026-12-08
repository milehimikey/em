// SPDX-License-Identifier: MIT
// GH #282 — `em validate --shape`: the focused view of the shape-family lints, its waive file, and
// the engagement plan pre-flight that lists the same findings. (MCP parity: test/mcp.test.ts.)
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "../src/pipeline.js";
import { RULES } from "../src/model/rules.js";
import { buildShapeReport, shapeRuleCodes } from "../src/cli/shape.js";
import { buildNewEngagement, engagementPlanFor, formatEngagementPlanText, type EngagementModelInput } from "../src/cli/engagement.js";
import { engagementPath } from "../src/cli/engagementFile.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(ROOT, "src", "cli.ts");
function em(args: string[], cwd: string) {
  const res = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

// The CRUD-on-a-timeline fixture (same shape as test/timelineEntityClustered.test.ts's CLUSTERED).
const CRUD = `
slice "Create Class" {
  ui Class Form
  command Create Class
  event Class Created @Catalog
}
slice "Rename Class" {
  ui Rename Form
  command Rename Class
  event Class Renamed @Catalog
}
slice "Retire Class" {
  ui Retire Form
  command Retire Class
  event Class Retired @Catalog
}
slice "Class List" {
  view Class List from "Class Created", "Class Renamed", "Class Retired"
  ui Class Screen
}
slice "Set Price" {
  ui Price Form
  command Set Price
  event Price Set @Pricing
}
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "em-shape-"));
  writeFileSync(join(dir, "crud.em"), CRUD);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("shape family registry", () => {
  it("selects rules by the family field alone, and slice-outside-storyline is in it", () => {
    const codes = shapeRuleCodes();
    expect(codes).toContain("timeline-entity-clustered");
    expect(codes).toContain("slice-outside-storyline");
    for (const c of codes) expect(RULES[c].severity).toBe("warning");
  });
});

describe("em validate --shape", () => {
  it("prints a rule / count / first ref / docs table and exits 0 on the CRUD fixture", () => {
    const r = em(["validate", "crud.em", "--shape"], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^rule\s+count\s+first ref\s+docs/);
    expect(r.stdout).toMatch(/timeline-entity-clustered\s+1\s+create-class\s+docs\/validation\.md#shape/);
    expect(r.stdout).toContain("shape-accepted: <rule> <refs> — <reason>");
  }, 30_000);

  it("--json carries shapeSchemaVersion 1.1 with per-rule arrays and refs; every family rule is listed", () => {
    const r = em(["validate", "crud.em", "--shape", "--json"], dir);
    expect(r.status).toBe(0);
    const doc = JSON.parse(r.stdout);
    expect(doc.shapeSchemaVersion).toBe("1.1");
    expect(doc.clean).toBe(false);
    expect(doc.summary).toMatchObject({ findings: 1, waived: 0 });
    const rule = doc.rules.find((x: { code: string }) => x.code === "timeline-entity-clustered");
    expect(rule.count).toBe(1);
    expect(rule.findings[0].refs).toEqual(["create-class", "rename-class", "retire-class"]);
    expect(rule.waived).toEqual([]);
    expect(doc.rules.map((x: { code: string }) => x.code)).toEqual(shapeRuleCodes());
  }, 30_000);

  it("a clean model reports clean and exits 0", () => {
    writeFileSync(join(dir, "ok.em"), 'slice "A" {\n  command Do A\n  event A Done\n}\n');
    const doc = JSON.parse(em(["validate", "ok.em", "--shape", "--json"], dir).stdout);
    expect(doc.clean).toBe(true);
    expect(em(["validate", "ok.em", "--shape"], dir).stdout).toContain("ok — no shape findings");
  }, 30_000);

  it("--waive-file lists waived findings separately and does not count them", () => {
    writeFileSync(join(dir, "shape.waive"), "# baseline\ncreate-class\nrename-class\nretire-class\n");
    const doc = JSON.parse(em(["validate", "crud.em", "--shape", "--waive-file", "shape.waive", "--json"], dir).stdout);
    expect(doc.clean).toBe(true);
    expect(doc.summary).toMatchObject({ findings: 0, waived: 1 });
    const rule = doc.rules.find((x: { code: string }) => x.code === "timeline-entity-clustered");
    expect(rule.count).toBe(0);
    expect(rule.waived).toHaveLength(1);
    const text = em(["validate", "crud.em", "--shape", "--waive-file", "shape.waive"], dir);
    expect(text.stdout).toContain("waived (1, not counted):");
  }, 30_000);

  it("a partial waive file leaves the finding counted; a stale key is noted; a missing file waives nothing", () => {
    writeFileSync(join(dir, "partial.waive"), "create-class\nno-such-slice\n");
    const r = em(["validate", "crud.em", "--shape", "--waive-file", "partial.waive", "--json"], dir);
    expect(JSON.parse(r.stdout).summary).toMatchObject({ findings: 1, waived: 0 });
    expect(r.stderr).toContain('waiver "no-such-slice"');
    expect(JSON.parse(r.stdout).staleWaivers).toEqual(["create-class", "no-such-slice"]);
    expect(JSON.parse(em(["validate", "crud.em", "--shape", "--waive-file", "absent.waive", "--json"], dir).stdout).summary.findings).toBe(1);
  }, 30_000);

  it("rule-scoped waivers: `<rule> <key>` waives only that rule; a bare key waives every shape rule; unknown rule codes are stale", () => {
    // Class List is inside a storyline; the other slices are outside it, so two shape rules fire.
    const both = CRUD.replace(
      /slice "Class List" \{[\s\S]*?\n\}\n/,
      'storyline "Main" {\n  slice "Class List" {\n    view Class List from "Class Created", "Class Renamed", "Class Retired"\n    ui Class Screen\n  }\n}\n',
    );
    writeFileSync(join(dir, "both.em"), both);
    const run = (waive: string) => {
      writeFileSync(join(dir, "w.waive"), waive);
      const r = em(["validate", "both.em", "--shape", "--waive-file", "w.waive", "--json"], dir);
      expect(r.status).toBe(0);
      return { doc: JSON.parse(r.stdout), stderr: r.stderr };
    };
    const rule = (doc: any, code: string) => doc.rules.find((x: { code: string }) => x.code === code);
    const base = run("");
    expect(rule(base.doc, "timeline-entity-clustered").count).toBe(1);
    expect(rule(base.doc, "slice-outside-storyline").count).toBeGreaterThan(0);
    const scoped = run("timeline-entity-clustered create-class\ntimeline-entity-clustered rename-class\ntimeline-entity-clustered retire-class\n");
    expect(rule(scoped.doc, "timeline-entity-clustered").count).toBe(0);
    expect(rule(scoped.doc, "slice-outside-storyline").count).toBe(rule(base.doc, "slice-outside-storyline").count);
    const bare = run("create-class\nrename-class\nretire-class\nset-price\n");
    expect(rule(bare.doc, "timeline-entity-clustered").count).toBe(0);
    expect(rule(bare.doc, "slice-outside-storyline").count).toBe(0);
    expect(bare.doc.summary.findings).toBe(0);
    const unknown = run("no-such-rule create-class\n");
    expect(unknown.doc.staleWaivers).toEqual(["no-such-rule create-class"]);
    expect(unknown.stderr).toContain("no-such-rule create-class");
    expect(unknown.doc.summary.waived).toBe(0);
  }, 30_000);

  it("refuses --waive-file without --shape and --shape with --slice-ready", () => {
    expect(em(["validate", "crud.em", "--waive-file", "x"], dir).status).toBe(1);
    expect(em(["validate", "crud.em", "--shape", "--slice-ready", "create-class"], dir).status).toBe(1);
  }, 30_000);

  it("refuses --strict together with --shape (shape findings never gate)", () => {
    const r = em(["validate", "crud.em", "--shape", "--strict"], dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--strict applies only without --shape");
  }, 30_000);

  it("buildShapeReport waives only when every ref is under a waived key", () => {
    const { diagnostics } = compile(CRUD);
    expect(buildShapeReport(diagnostics, ["create-class", "rename-class", "retire-class"]).waived).toBe(1);
    expect(buildShapeReport(diagnostics, ["create-class"]).waived).toBe(0);
  });
});

// GH #595: the `shape-accepted:` / `accepted:` bullets of `.event-modeling.md` `## Decisions log`.
describe("accepted findings: em validate reads the Decisions log (GH #595)", () => {
  const RULE = "timeline-entity-clustered";
  const ACCEPT = `- 2026-10-18: shape-accepted: ${RULE} create-class rename-class retire-class — one entity, CRUD on purpose`;
  const stateFile = (...bullets: string[]) =>
    writeFileSync(join(dir, ".event-modeling.md"), `# Crud\n\n- **Model file:** \`crud.em\`\n\n## Decisions log\n\n${bullets.join("\n")}\n\n## Open questions / parking lot\n`);
  const UNREAD = '  warn :24 event "Price Set" is not read by any read model';

  it("plain validate: the accepted finding leaves the warnings and is listed in an `accepted` block; exit 0", () => {
    const before = em(["validate", "crud.em"], dir);
    expect(before.stderr).toContain("3 consecutive State Change slices");
    stateFile(ACCEPT);
    const r = em(["validate", "crud.em"], dir);
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("3 consecutive State Change slices");
    expect(r.stderr).toContain(UNREAD);
    expect(r.stderr).not.toContain("note:");
    expect(r.stdout).toBe(`accepted (1, not counted):\n  ${RULE}: create-class, rename-class, retire-class — one entity, CRUD on purpose\n`);
  }, 30_000);

  it("plain validate --json (1.1): `accepted[]` carries accepted: true and the bullet; totals leave it out", () => {
    stateFile(ACCEPT);
    const doc = JSON.parse(em(["validate", "crud.em", "--json"], dir).stdout);
    expect(doc.validateSchemaVersion).toBe("1.1");
    expect(doc.ok).toBe(true);
    expect(doc.summary).toEqual({ errors: 0, warnings: 1, total: 1, accepted: 1 });
    expect(doc.diagnostics.map((d: { code: string }) => d.code)).toEqual(["both-ends-of-a-flow/event-unread"]);
    expect(doc.accepted).toHaveLength(1);
    expect(doc.accepted[0]).toMatchObject({
      severity: "warning",
      code: RULE,
      refs: ["create-class", "rename-class", "retire-class"],
      usageCategory: RULES[RULE].usageCategory,
      accepted: true,
      acceptedBy: [{ line: 7, date: "2026-10-18", reason: "one entity, CRUD on purpose" }],
    });
    expect(doc.acceptedNotes).toEqual([]);
  }, 30_000);

  it("a model whose only finding is accepted prints `ok — no issues` after the block", () => {
    writeFileSync(join(dir, "crud.em"), CRUD + 'slice "Prices" {\n  view Prices from "Price Set"\n  ui Price Screen\n}\n');
    stateFile(ACCEPT);
    const r = em(["validate", "crud.em"], dir);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe(`accepted (1, not counted):\n  ${RULE}: create-class, rename-class, retire-class — one entity, CRUD on purpose\nok — no issues\n`);
  }, 30_000);

  it("--shape: the table counts 0, the finding is in the `accepted` block, and --json is clean with it under the rule's `accepted`", () => {
    stateFile(ACCEPT);
    const text = em(["validate", "crud.em", "--shape"], dir);
    expect(text.status).toBe(0);
    expect(text.stdout).toMatch(/timeline-entity-clustered\s+0\s+-\s+docs\/validation\.md#shape/);
    expect(text.stdout).toContain(`\naccepted (1, not counted):\n  ${RULE}: create-class, rename-class, retire-class — one entity, CRUD on purpose\n\nok — no shape findings`);
    const doc = JSON.parse(em(["validate", "crud.em", "--shape", "--json"], dir).stdout);
    expect(doc.clean).toBe(true);
    expect(doc.summary).toEqual({ findings: 0, waived: 0, accepted: 1, rules: shapeRuleCodes().length });
    const rule = doc.rules.find((x: { code: string }) => x.code === RULE);
    expect(rule.count).toBe(0);
    expect(rule.findings).toEqual([]);
    expect(rule.accepted).toEqual([
      { message: expect.stringContaining("3 consecutive"), line: 2, refs: ["create-class", "rename-class", "retire-class"], accepted: true, acceptedBy: [{ line: 7, date: "2026-10-18", reason: "one entity, CRUD on purpose" }] },
    ]);
    expect(doc.acceptedNotes).toEqual([]);
  }, 30_000);

  it("--shape with a waive file too: the finding stays under `waived` (accepted: true), the waiver and the bullet are both used", () => {
    stateFile(ACCEPT);
    writeFileSync(join(dir, "shape.waive"), "create-class\nrename-class\nretire-class\n");
    const r = em(["validate", "crud.em", "--shape", "--waive-file", "shape.waive", "--json"], dir);
    expect(r.stderr).toBe("");
    const doc = JSON.parse(r.stdout);
    expect(doc.summary).toMatchObject({ findings: 0, waived: 1, accepted: 0 });
    expect(doc.staleWaivers).toEqual([]);
    expect(doc.acceptedNotes).toEqual([]);
    const rule = doc.rules.find((x: { code: string }) => x.code === RULE);
    expect(rule.waived.map((w: { accepted: boolean }) => w.accepted)).toEqual([true]);
    expect(rule.accepted).toEqual([]);
    // waived only, no bullet: the entry says so
    rmSync(join(dir, ".event-modeling.md"));
    const waivedOnly = JSON.parse(em(["validate", "crud.em", "--shape", "--waive-file", "shape.waive", "--json"], dir).stdout);
    expect(waivedOnly.rules.find((x: { code: string }) => x.code === RULE).waived.map((w: { accepted: boolean }) => w.accepted)).toEqual([false]);
  }, 30_000);

  it("--slice-ready: the accepted finding is listed as accepted for the slices it names, not as a scoped diagnostic", () => {
    const before = JSON.parse(em(["validate", "crud.em", "--slice-ready", "create-class", "--json"], dir).stdout);
    expect(before.validateSliceReadySchemaVersion).toBe("1.6");
    expect(before.diagnostics.map((d: { code: string }) => d.code)).toContain(RULE);
    expect(before.accepted).toEqual([]);
    expect(before.acceptedNotes).toEqual([]);
    stateFile(ACCEPT);
    const r = em(["validate", "crud.em", "--slice-ready", "create-class", "--json"], dir);
    const doc = JSON.parse(r.stdout);
    expect(doc.diagnostics.map((d: { code: string }) => d.code)).not.toContain(RULE);
    expect(doc.accepted.map((a: { code: string; accepted: boolean }) => [a.code, a.accepted])).toEqual([[RULE, true]]);
    expect(doc.blockedBy).toEqual(before.blockedBy);
    expect(r.status).toBe(1); // still not ready: no doc bound — acceptance changed no gate
    expect(r.stderr).not.toContain("3 consecutive State Change slices");
    const text = em(["validate", "crud.em", "--slice-ready", "create-class"], dir);
    expect(text.stdout).toBe(
      `accepted (1, not counted):\n  ${RULE}: create-class, rename-class, retire-class — one entity, CRUD on purpose\nslice "create-class" is NOT ready-to-implement — blocked by: slice-ready-no-doc-bound\n`,
    );
    // a slice the finding does not name lists nothing
    expect(JSON.parse(em(["validate", "crud.em", "--slice-ready", "set-price", "--json"], dir).stdout).accepted).toEqual([]);
  }, 60_000);

  it("GH #591: view-no-source and event-unread block --slice-ready until an `accepted:` bullet covers them; plain validate still exits 0", () => {
    const doc = "---\nschemaVersion: 1\npattern: state-change\nswimlane: pricing\nstatus: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n---\n\n## Open Questions\n- [x] done\n";
    mkdirSync(join(dir, "slices"));
    writeFileSync(join(dir, "slices", "set-price.md"), doc);
    writeFileSync(join(dir, "slices", "audit-log.md"), doc);
    writeFileSync(join(dir, "crud.em"), CRUD.replace("  command Set Price\n", '  command Set Price note "slices/set-price.md"\n') + 'slice "Audit Log" {\n  view Audit Log note "slices/audit-log.md"\n  ui Audit Screen\n}\n');
    const plain = em(["validate", "crud.em"], dir);
    expect(plain.status).toBe(0);
    expect(plain.stderr).toContain('read model "Audit Log" has no source event');
    expect(plain.stderr).toContain(UNREAD);
    const cases = [
      ["audit-log", "view-no-source", "audit-log/view.audit-log", "filled by a nightly import"],
      ["set-price", "both-ends-of-a-flow/event-unread", "set-price/event.price-set", "read by the billing system"],
    ];
    for (const [key, code] of cases) {
      const r = em(["validate", "crud.em", "--slice-ready", key, "--json"], dir);
      expect(r.status, key).toBe(1);
      expect(JSON.parse(r.stdout), key).toMatchObject({ ready: false, blockedBy: [code], accepted: [] });
    }
    stateFile(...cases.map(([, code, ref, reason]) => `- 2026-12-07: accepted: ${code} ${ref} — ${reason}`));
    for (const [key, code, ref, reason] of cases) {
      const r = em(["validate", "crud.em", "--slice-ready", key, "--json"], dir);
      expect(r.status, key).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out, key).toMatchObject({ ready: true, blockedBy: [], acceptedNotes: [] });
      expect(out.accepted.map((a: { code: string; refs: string[] }) => [a.code, a.refs]), key).toEqual([[code, [ref]]]);
      expect(em(["validate", "crud.em", "--slice-ready", key], dir).stdout, key).toBe(`accepted (1, not counted):\n  ${code}: ${ref} — ${reason}\nslice "${key}" is ready-to-implement\n`);
    }
    // plain validate: no longer warnings, listed as accepted
    const after = em(["validate", "crud.em"], dir);
    expect(after.status).toBe(0);
    expect(after.stderr).not.toContain("has no source event");
    expect(after.stdout).toContain("accepted (2, not counted):");
  }, 120_000);

  it("stale, unknown-rule, not-acceptable and unparseable bullets are notes on stderr and in --json; the exit code and the warnings do not change", () => {
    const clean = em(["validate", "crud.em"], dir);
    stateFile(
      "- 2026-10-18: shape-accepted: retry-slice-of set-price — nothing fires there any more",
      "- 2026-10-18: accepted: no-such-rule set-price — a typo",
      "- 2026-10-18: accepted: both-ends-of-a-flow/command-untriggered set-price — not a rule that can be accepted",
      `- 2026-10-18: shape-accepted: ${RULE} create-class`,
    );
    const notes = [
      'note: accepted bullet at .event-modeling.md:8 names an unknown rule "no-such-rule" — ignored',
      'note: accepted bullet at .event-modeling.md:9 names rule "both-ends-of-a-flow/command-untriggered", which cannot be accepted (only shape-family rules and rules marked acceptable can) — ignored',
      "note: accepted bullet at .event-modeling.md:10 is not read: it gives no reason — expected `- <YYYY-MM-DD>: shape-accepted: <rule> <refs> — <reason>`",
      "note: accepted bullet at .event-modeling.md:7 (retry-slice-of set-price) matches no current finding — stale; remove it, or correct its refs",
    ];
    const r = em(["validate", "crud.em"], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(clean.stdout);
    expect(r.stderr).toBe(clean.stderr + notes.join("\n") + "\n");
    expect(r.stderr.split("\n").filter((l) => l.trimStart().startsWith("warn"))).toEqual(clean.stderr.split("\n").filter((l) => l.trimStart().startsWith("warn")));
    const json = em(["validate", "crud.em", "--json"], dir);
    const doc = JSON.parse(json.stdout);
    expect(json.status).toBe(0);
    expect(doc.summary).toEqual({ errors: 0, warnings: 2, total: 2, accepted: 0 });
    expect(doc.accepted).toEqual([]);
    expect(doc.acceptedNotes.map((n: { kind: string; line: number; rule: string | null }) => [n.kind, n.line, n.rule])).toEqual([
      ["unknown-rule", 8, "no-such-rule"],
      ["rule-not-acceptable", 9, "both-ends-of-a-flow/command-untriggered"],
      ["unparseable", 10, RULE],
      ["stale", 7, "retry-slice-of"],
    ]);
    expect(doc.acceptedNotes[3]).toEqual({
      kind: "stale",
      line: 7,
      text: "2026-10-18: shape-accepted: retry-slice-of set-price — nothing fires there any more",
      rule: "retry-slice-of",
      refs: ["set-price"],
      message: notes[3].slice("note: ".length),
    });
    const shape = em(["validate", "crud.em", "--shape", "--json"], dir);
    expect(shape.status).toBe(0);
    expect(shape.stderr).toBe(notes.join("\n") + "\n");
    expect(JSON.parse(shape.stdout).acceptedNotes).toEqual(doc.acceptedNotes);
    expect(JSON.parse(shape.stdout).summary.findings).toBe(1);
    // --slice-ready reports only the notes of bullets naming that slice
    const ready = em(["validate", "crud.em", "--slice-ready", "set-price", "--json"], dir);
    expect(JSON.parse(ready.stdout).acceptedNotes.map((n: { line: number }) => n.line)).toEqual([8, 9, 7]);
    expect(JSON.parse(em(["validate", "crud.em", "--slice-ready", "class-list", "--json"], dir).stdout).acceptedNotes).toEqual([]);
  }, 90_000);

  it("a failing model still fails: an accepted bullet never changes a non-zero exit", () => {
    writeFileSync(join(dir, "crud.em"), CRUD + 'slice "Broken" {\n  view Broken View from "No Such Event"\n}\n');
    const before = em(["validate", "crud.em"], dir);
    expect(before.status).toBe(1);
    stateFile(ACCEPT, "- 2026-10-18: accepted: view-from-unresolved broken — errors cannot be accepted");
    const r = em(["validate", "crud.em"], dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('names rule "view-from-unresolved", which cannot be accepted');
    expect(r.stderr.split("\n").filter((l) => l.trimStart().startsWith("error"))).toEqual(before.stderr.split("\n").filter((l) => l.trimStart().startsWith("error")));
  }, 30_000);

  it("no state file, or one with no accepted bullet: text is byte-identical, and JSON differs only by the new empty fields", () => {
    const modes = [["validate", "crud.em"], ["validate", "crud.em", "--shape"], ["validate", "crud.em", "--slice-ready", "create-class"]];
    const none = modes.map((m) => em(m, dir));
    const noneJson = modes.map((m) => em([...m, "--json"], dir));
    stateFile("- 2026-10-18: renamed the Catalog context", "- 2026-10-19: decided to keep one price per class");
    modes.forEach((m, i) => {
      const r = em(m, dir);
      expect([r.status, r.stdout, r.stderr], m.join(" ")).toEqual([none[i].status, none[i].stdout, none[i].stderr]);
      expect(r.stdout + r.stderr).not.toContain("accepted (");
      expect(r.stderr).not.toContain("note:");
      const j = em([...m, "--json"], dir);
      expect([j.status, j.stdout, j.stderr], m.join(" ") + " --json").toEqual([noneJson[i].status, noneJson[i].stdout, noneJson[i].stderr]);
    });
    // The text a project saw before 1.25.0, spelled out.
    expect(none[0].stdout).toBe("");
    expect(none[0].stderr.split("\n")).toHaveLength(3);
    expect(none[1].stdout.split("\n").slice(-3)).toEqual([
      "",
      "1 shape finding(s) — fix each, or record it as `shape-accepted: <rule> <refs> — <reason>` in `.event-modeling.md` `## Decisions log` (advisory: exit 0)",
      "",
    ]);
    expect(none[2].stdout).toBe('slice "create-class" is NOT ready-to-implement — blocked by: slice-ready-no-doc-bound\n');
    // The JSON documents: exactly the pre-1.25.0 keys plus the new ones, all empty.
    const [plain, shape, ready] = noneJson.map((r) => JSON.parse(r.stdout));
    expect(Object.keys(plain)).toEqual(["validateSchemaVersion", "generator", "file", "ok", "summary", "diagnostics", "accepted", "acceptedNotes"]);
    expect(plain.summary).toEqual({ errors: 0, warnings: 2, total: 2, accepted: 0 });
    expect([plain.accepted, plain.acceptedNotes]).toEqual([[], []]);
    expect(Object.keys(shape)).toEqual(["shapeSchemaVersion", "generator", "file", "clean", "modelErrors", "summary", "staleWaivers", "acceptedNotes", "rules"]);
    expect(shape.summary).toEqual({ findings: 1, waived: 0, accepted: 0, rules: shapeRuleCodes().length });
    expect(shape.acceptedNotes).toEqual([]);
    for (const rule of shape.rules) {
      expect(Object.keys(rule)).toEqual(["code", "title", "docAnchor", "count", "findings", "waived", "accepted"]);
      expect(rule.accepted).toEqual([]);
    }
    expect(Object.keys(shape.rules.find((x: { code: string }) => x.code === RULE).findings[0])).toEqual(["message", "line", "refs"]);
    expect(Object.keys(ready)).toEqual([
      "validateSliceReadySchemaVersion", "generator", "file", "sliceKey", "gates", "continuationOf", "reviewSkipped", "ready", "blockedBy", "diagnostics", "advisories", "accepted", "acceptedNotes",
    ]);
    expect([ready.accepted, ready.acceptedNotes]).toEqual([[], []]);
  }, 120_000);

  it("a state file that describes another model file is not read", () => {
    stateFile(ACCEPT);
    writeFileSync(join(dir, "crud-asis.em"), CRUD);
    const r = em(["validate", "crud-asis.em"], dir);
    expect(r.stderr).toContain("3 consecutive State Change slices");
    expect(r.stdout).toBe("");
  }, 30_000);
});

describe("em engagement plan pre-flight lists shape findings (plan schema 1.3)", () => {
  function input(file: string): EngagementModelInput {
    const source = readFileSync(file, "utf8");
    const { model, refs, diagnostics } = compile(source);
    return { file, model, refs, baseDir: dirname(file), contract: { file, source, diagnostics }, allDiagnostics: diagnostics };
  }
  it("names the shape lint and the engagement slices it spans; a slice off the run sees none", () => {
    const file = join(dir, "crud.em");
    mkdirSync(join(dir, "engagements"), { recursive: true });
    const mk = (slug: string, keys: string[]) => {
      const r = buildNewEngagement(input(file), { slug, selector: { kind: "slices", keys }, parallel: 3, createdBy: null, tracking: null, created: "2026-10-18" });
      if (!r.ok) throw new Error(r.message);
      writeFileSync(engagementPath(file, slug), r.text);
      const p = engagementPlanFor(input(file), slug);
      if (!p.ok) throw new Error(p.message);
      return p.plan;
    };
    const p = mk("crud", ["create-class", "rename-class", "class-list"]);
    expect(p.preflight.filter((f) => f.kind === "shape").map((f) => [f.subject, f.slices])).toEqual([["timeline-entity-clustered", ["create-class", "rename-class"]]]);
    expect(formatEngagementPlanText(p)).toContain("shape: shape lint timeline-entity-clustered fires on 2 of the engagement's slices");
    expect(mk("price", ["set-price"]).preflight.filter((f) => f.kind === "shape")).toEqual([]);
    expect(formatEngagementPlanText(p)).toContain("pre-flight reads the log, and an accepted finding is not listed");
  });

  it("GH #595: pre-flight reads the Decisions log — an accepted shape finding raises no `shape` finding; a partly covering bullet changes nothing", () => {
    const file = join(dir, "crud.em");
    mkdirSync(join(dir, "engagements"), { recursive: true });
    const r = buildNewEngagement(input(file), { slug: "crud", selector: { kind: "slices", keys: ["create-class", "rename-class", "class-list"] }, parallel: 3, createdBy: null, tracking: null, created: "2026-10-18" });
    if (!r.ok) throw new Error(r.message);
    writeFileSync(engagementPath(file, "crud"), r.text);
    const shapeOf = () => {
      const p = engagementPlanFor(input(file), "crud");
      if (!p.ok) throw new Error(p.message);
      return { plan: p.plan, shape: p.plan.preflight.filter((f) => f.kind === "shape").map((f) => f.subject) };
    };
    const before = shapeOf();
    expect(before.shape).toEqual(["timeline-entity-clustered"]);
    const state = (bullet: string) => writeFileSync(join(dir, ".event-modeling.md"), `- **Model file:** \`crud.em\`\n\n## Decisions log\n${bullet}\n`);
    state("- 2026-10-18: shape-accepted: timeline-entity-clustered create-class rename-class — the third slice is not covered");
    expect(shapeOf().shape).toEqual(["timeline-entity-clustered"]);
    state("- 2026-10-18: shape-accepted: timeline-entity-clustered create-class rename-class retire-class — one entity, CRUD on purpose");
    const after = shapeOf();
    expect(after.shape).toEqual([]);
    expect(formatEngagementPlanText(after.plan)).not.toContain("shape lint");
    // nothing else in the plan moves: same holds, same other pre-flight findings
    expect(after.plan.preflight).toEqual(before.plan.preflight.filter((f) => f.kind !== "shape"));
    expect(after.plan.slices.map((s) => [s.key, s.planHeld])).toEqual(before.plan.slices.map((s) => [s.key, s.planHeld]));
  });

  it("slice-outside-storyline surfaces as a pre-flight shape finding and in --shape output", () => {
    const file = join(dir, "outside.em");
    writeFileSync(file, 'storyline "Main" {\n  slice "In" {\n    command Do In\n    event In Done\n  }\n}\nslice "Out" {\n  command Do Out\n  event Out Done\n}\n');
    mkdirSync(join(dir, "engagements"), { recursive: true });
    const r = buildNewEngagement(input(file), { slug: "o", selector: { kind: "slices", keys: ["out"] }, parallel: 3, createdBy: null, tracking: null, created: "2026-10-18" });
    if (!r.ok) throw new Error(r.message);
    writeFileSync(engagementPath(file, "o"), r.text);
    const p = engagementPlanFor(input(file), "o");
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.preflight.filter((f) => f.kind === "shape").map((f) => [f.subject, f.slices])).toEqual([["slice-outside-storyline", ["out"]]]);
    const shape = JSON.parse(em(["validate", "outside.em", "--shape", "--json"], dir).stdout);
    expect(shape.rules.find((x: { code: string }) => x.code === "slice-outside-storyline").findings[0].refs).toEqual(["out"]);
  }, 30_000);
});
