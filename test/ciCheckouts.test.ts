// SPDX-License-Identifier: MIT
// GH #616: the checkout steps a generated workflow needs when a model's code is in other
// repositories (src/cli/ciCheckouts.ts) — the remote -> `owner/name` rule, the step text, which
// repositories a model's conformance job checks out, and the acceptance on examples/multi-repo/:
// laid out as the generated job lays it out, every binding resolves.
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import {
  CI_REPOS_DIR,
  ciModelDirFor,
  codeRepoBindingsPlan,
  conformRepoCheckouts,
  EM_REPOS_TOKEN_EXPR,
  githubRepoOfRemote,
  isGithubRemote,
  modelRemoteWarning,
  modelRepoCheckoutStep,
  nonGithubRemoteWarning,
  repoCheckoutStep,
  repoCheckoutSteps,
} from "../src/cli/ciCheckouts.js";
import { gitInitQuiet } from "./helpers/gitInitQuiet.js";
import { createMultiRepoProject, MultiRepoProject } from "./helpers/multiRepoProject.js";
import { rmTemp } from "./helpers/rmTemp.js";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const em = (args: string[], cwd: string) => {
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), join(ROOT, "src", "cli.ts"), ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, EM_SKIP_VERSION_PIN: "1" },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

describe("githubRepoOfRemote", () => {
  it("reads owner/name from every form a GitHub remote is written in", () => {
    for (const remote of [
      "git@github.com:acme/checkout-svc.git",
      "git@github.com:acme/checkout-svc",
      "https://github.com/acme/checkout-svc.git",
      "https://github.com/acme/checkout-svc",
      "https://github.com/acme/checkout-svc/",
      "https://someone@github.com/acme/checkout-svc.git",
      "ssh://git@github.com/acme/checkout-svc.git",
      "ssh://git@github.com:22/acme/checkout-svc.git",
      "git://github.com/acme/checkout-svc.git",
      "git@GitHub.com:acme/checkout-svc.git",
    ]) {
      expect(githubRepoOfRemote(remote), remote).toBe("acme/checkout-svc");
    }
    // The owner and name keep their case and their dots: only a trailing `.git` goes.
    expect(githubRepoOfRemote("git@github.com:Acme/Checkout.Svc.git")).toBe("Acme/Checkout.Svc");
    expect(githubRepoOfRemote("https://github.com/acme/site.github.io")).toBe("acme/site.github.io");
  });

  it("is null for anything that is not a repository on github.com, and never guesses", () => {
    for (const remote of [
      "git@gitlab.com:acme/checkout-svc.git",
      "https://gitlab.example.com/acme/checkout-svc.git",
      "git@github.example.com:acme/checkout-svc.git", // GitHub Enterprise: another host
      "https://notgithub.com/acme/checkout-svc",
      "https://github.com.evil.example/acme/checkout-svc",
      "https://github.com/acme", // no repository
      "https://github.com/acme/group/checkout-svc", // not owner/name
      "git@github.com:acme/.git",
      "../checkout-svc",
      "/srv/git/checkout-svc.git",
      "file:///srv/git/acme/checkout-svc.git",
    ]) {
      expect(githubRepoOfRemote(remote), remote).toBeNull();
      expect(isGithubRemote(remote), remote).toBe(false);
    }
  });
});

describe("repoCheckoutStep / repoCheckoutSteps", () => {
  const svc = { id: "checkout-svc", remote: "git@github.com:acme/checkout-svc.git", path: `${CI_REPOS_DIR}/checkout-svc` };
  const legacy = { id: "legacy", remote: "git@gitlab.example.com:acme/legacy.git", path: `${CI_REPOS_DIR}/legacy` };

  it("a GitHub remote is one actions/checkout step reading with EM_REPOS_TOKEN, else the default token", () => {
    expect(EM_REPOS_TOKEN_EXPR).toBe("${{ secrets.EM_REPOS_TOKEN || github.token }}");
    expect(repoCheckoutStep(svc, { fetchDepth: 0 })).toBe(
      [
        "      - name: Check out checkout-svc",
        "        uses: actions/checkout@v4",
        "        with:",
        "          repository: acme/checkout-svc",
        "          path: .em/repos/checkout-svc",
        "          token: ${{ secrets.EM_REPOS_TOKEN || github.token }}",
        "          fetch-depth: 0",
        "          persist-credentials: false",
      ].join("\n"),
    );
    // No fetch-depth unless asked for; the indent is the caller's.
    const plain = repoCheckoutStep({ ...svc, path: "checkout-svc" }, { indent: 2 });
    expect(plain).not.toContain("fetch-depth");
    expect(plain.split("\n")[0]).toBe("  - name: Check out checkout-svc");
    expect((parseYaml(plain) as Array<{ with: Record<string, unknown> }>)[0].with).toEqual({
      repository: "acme/checkout-svc",
      path: "checkout-svc",
      token: EM_REPOS_TOKEN_EXPR,
      "persist-credentials": false,
    });
  });

  it("any other remote is a commented placeholder: no step, no guessed repository", () => {
    const text = repoCheckoutStep(legacy, { fetchDepth: 0 });
    for (const line of text.split("\n")) expect(line).toMatch(/^ {6}# /);
    expect(text).toContain('repo "legacy" (git@gitlab.example.com:acme/legacy.git) is not on github.com');
    expect(text).toContain("#   run: git clone <url with read access> .em/repos/legacy");
    expect(text).not.toContain("repository:");
    expect(nonGithubRemoteWarning(legacy, ".github/workflows/em-conform.yml")).toContain(
      'repo "legacy" (git@gitlab.example.com:acme/legacy.git) is not on github.com - .github/workflows/em-conform.yml has a commented placeholder',
    );
  });

  it("several steps sit under one comment naming the secret; none is no text at all", () => {
    expect(repoCheckoutSteps([])).toBe("");
    const text = repoCheckoutSteps([svc, legacy], { fetchDepth: 0 });
    expect(text.split("\n")[0]).toMatch(/^ {6}# Other repositories are read with secrets\.EM_REPOS_TOKEN/);
    const steps = parseYaml(`steps:\n${text}\n`) as { steps: Array<{ name: string }> };
    expect(steps.steps.map((s) => s.name)).toEqual(["Check out checkout-svc"]);
  });
});

// GH #615: the model repository's checkout in a code repository's job. Its remote is the model
// repository's `origin`, so there is no repo id to name it by.
describe("modelRepoCheckoutStep", () => {
  it("a GitHub remote is the same checkout step as any other repository's, under its own comment", () => {
    const text = modelRepoCheckoutStep("git@github.com:acme/storefront-model.git", "em-model");
    expect(text.split("\n").slice(0, 3).every((l) => /^ {6}# /.test(l))).toBe(true);
    expect(text).toContain("docs/ci.md#the-token-that-reads-the-models-repository");
    expect(parseYaml(`steps:\n${text}\n`)).toEqual({
      steps: [
        {
          name: "Check out the model's repository",
          uses: "actions/checkout@v4",
          with: { repository: "acme/storefront-model", path: "em-model", token: EM_REPOS_TOKEN_EXPR, "persist-credentials": false },
        },
      ],
    });
  });

  it("any other remote is a commented placeholder and a warning; the model directory never collides with the repo id", () => {
    const text = modelRepoCheckoutStep("https://gitlab.example.com/acme/storefront-model.git", "em-model");
    for (const line of text.split("\n")) expect(line).toMatch(/^ {6}# /);
    expect(text).toContain("#   run: git clone <url with read access> em-model");
    expect(modelRemoteWarning("https://gitlab.example.com/acme/storefront-model.git", "em-bindings.yml")).toContain(
      "the model's repository (https://gitlab.example.com/acme/storefront-model.git) is not on github.com - em-bindings.yml has a commented placeholder",
    );
    expect(ciModelDirFor("checkout-svc")).toBe("em-model");
    expect(ciModelDirFor("em-model")).toBe("em-model-repo");
  });
});

describe("conformRepoCheckouts: the repositories a model's code map resolves to", () => {
  const MAP = 'codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service}\npersonas:\n  Customer: {repo: shop-web}\n  Staff: {repo: shop-web}\n';
  let p: MultiRepoProject | null = null;
  afterEach(() => {
    if (p) rmTemp(p.base);
    p = null;
  });
  const model = () => join(p!.modelDir, "shop.em");

  it("is every repository a place names, sorted, each at .em/repos/<id> - not every `repos:` entry", () => {
    p = createMultiRepoProject(["shop-web", "shop-service", "never-placed"], MAP);
    expect(conformRepoCheckouts([model()])).toEqual({
      ok: true,
      undeclared: [],
      checkouts: [
        { id: "shop-service", remote: "git@github.com:acme/shop-service.git", path: ".em/repos/shop-service" },
        { id: "shop-web", remote: "git@github.com:acme/shop-web.git", path: ".em/repos/shop-web" },
      ],
    });
    // The union over several models, each repository once.
    expect((conformRepoCheckouts([model(), model()]) as { checkouts: unknown[] }).checkouts).toHaveLength(2);
  });

  it("leaves out `self` and a repository marked `deferred: true`", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], 'codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service}\npersonas:\n  Customer: {repo: shop-web}\n  Staff: {root: admin}\n');
    writeFileSync(
      join(p.modelRepo, "system.yaml"),
      'systemSchemaVersion: "2.1"\nname: Shop\nrepos:\n  shop-web: {remote: "git@github.com:acme/shop-web.git", deferred: true}\n  shop-service: {remote: "git@github.com:acme/shop-service.git"}\nmodels:\n  shop: {source: shop/shop.em}\n',
    );
    const found = conformRepoCheckouts([model()]);
    expect(found.ok && found.checkouts.map((c) => c.id)).toEqual(["shop-service"]);
  });

  it("is empty, and does not read the model, with no manifest, no `repos:` or no code map", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"]);
    // `repos:` but no code map: a model file that is not even there is fine.
    expect(conformRepoCheckouts([join(p.modelDir, "absent.em")])).toEqual({ ok: true, checkouts: [], undeclared: [] });
    // A code map of `self` places under a manifest with no `repos:`.
    p.setCodeMap('codeMapSchemaVersion: "1.0"\ndefault: {root: services/shop}\n');
    writeFileSync(join(p.modelRepo, "system.yaml"), 'systemSchemaVersion: "2.0"\nname: Shop\nmodels:\n  shop: {source: shop/shop.em}\n');
    writeFileSync(model(), "this is not a model {");
    expect(conformRepoCheckouts([model()])).toEqual({ ok: true, checkouts: [], undeclared: [] });
    // No manifest at all.
    const bare = realpathSync(mkdtempSync(join(tmpdir(), "em-ci-checkouts-bare-")));
    try {
      gitInitQuiet(bare, "-b", "main");
      expect(conformRepoCheckouts([join(bare, "model.em")])).toEqual({ ok: true, checkouts: [], undeclared: [] });
    } finally {
      rmTemp(bare);
    }
  });

  it("refuses, saying why, when the repositories cannot be worked out", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    writeFileSync(model(), "this is not a model {");
    const broken = conformRepoCheckouts([model()]);
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.message).toContain("cannot work out which repositories");
    writeFileSync(join(p.modelRepo, "system.yaml"), "not: [valid");
    const manifest = conformRepoCheckouts([model()]);
    expect(!manifest.ok && manifest.message).toContain("system.yaml cannot be used to find");
  });

  it("names a repository the code map places code in but `repos:` does not declare", () => {
    p = createMultiRepoProject(["shop-service"], MAP);
    const found = conformRepoCheckouts([model()]);
    expect(found).toMatchObject({ ok: true, undeclared: ["shop-web"] });
    expect(found.ok && found.checkouts.map((c) => c.id)).toEqual(["shop-service"]);
  });
});

// GH #615: what the workflow of one code repository covers.
describe("codeRepoBindingsPlan: one code repository's models and roots", () => {
  const MAP = 'codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service, root: services/shop}\npersonas:\n  Customer: {repo: shop-web, root: src/b}\n  Staff: {repo: shop-web, root: src/a}\n';
  let p: MultiRepoProject | null = null;
  afterEach(() => {
    if (p) rmTemp(p.base);
    p = null;
  });
  const model = () => join(p!.modelDir, "shop.em");

  it("is the repository's recorded remote, the models with code there, and their roots, sorted", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    expect(codeRepoBindingsPlan([model()], "shop-web")).toEqual({ ok: true, remote: "git@github.com:acme/shop-web.git", modelFiles: [model()], roots: ["src/a", "src/b"] });
    expect(codeRepoBindingsPlan([model()], "shop-service")).toMatchObject({ ok: true, roots: ["services/shop"] });
    // A place at the repository's root means every path is the code's: no filter.
    p.setCodeMap('codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service}\npersonas:\n  Customer: {repo: shop-service, root: web}\n  Staff: {repo: shop-web}\n');
    expect(codeRepoBindingsPlan([model()], "shop-service")).toMatchObject({ ok: true, roots: null });
  });

  it("refuses `self`, an undeclared id, a deferred repository, a repository with no code, and a model it cannot read", () => {
    p = createMultiRepoProject(["shop-web", "shop-service", "never-placed"], MAP);
    const message = (id: string) => {
      const plan = codeRepoBindingsPlan([model()], id);
      return plan.ok ? "" : plan.message;
    };
    expect(message("self")).toContain("is the model's own repository");
    expect(message("mobile")).toContain('no repo "mobile" is declared under `repos:`');
    expect(message("never-placed")).toContain('no code map places an element in repo "never-placed"');
    writeFileSync(
      join(p.modelRepo, "system.yaml"),
      'systemSchemaVersion: "2.1"\nname: Shop\nrepos:\n  shop-web: {remote: "git@github.com:acme/shop-web.git", deferred: true}\n  shop-service: {remote: "git@github.com:acme/shop-service.git"}\nmodels:\n  shop: {source: shop/shop.em}\n',
    );
    expect(message("shop-web")).toContain("is marked `deferred: true`");
    writeFileSync(model(), "this is not a model {");
    expect(message("shop-service")).toContain('cannot work out which of');
    rmSync(join(p.modelRepo, "system.yaml"));
    expect(message("shop-service")).toContain("no system.yaml governs");
  });
});

// The acceptance of GH #615. The job is not run on GitHub here; what it does is done by hand:
// a workspace with the code repository under its repo id and the model's repository at the
// `path` of the generated checkout step, then the generated `run:` script as written. The one
// stand-in is `npx`: a script that records the package it was asked for and runs this em.
describe("examples/multi-repo/: the generated workflow of a code repository checks its own bindings", () => {
  type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
  const CODE_REPOS = ["checkout-svc", "payments-svc", "storefront-web"];
  const PIN = "9.9.9"; // not this em's version: only the model repository's file can supply it
  let base: string;
  let bin: string;
  let npxLog: string;

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "em-ci-bindings-example-")));
    cpSync(join(ROOT, "examples", "multi-repo"), join(base, "repos"), { recursive: true });
    for (const r of ["storefront-model", ...CODE_REPOS]) gitInitQuiet(join(base, "repos", r), "-b", "main");
    spawnSync("git", ["remote", "add", "origin", "git@github.com:example/storefront-model.git"], { cwd: join(base, "repos", "storefront-model") });
    bin = join(base, "bin");
    npxLog = join(base, "npx.log");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "npx"),
      `#!/usr/bin/env bash\necho "$1 $2" >> "${npxLog}"\nshift 2\nEM_SKIP_VERSION_PIN=1 exec "${process.execPath}" "${join(ROOT, "node_modules", "tsx", "dist", "cli.mjs")}" "${join(ROOT, "src", "cli.ts")}" "$@"\n`,
    );
    chmodSync(join(bin, "npx"), 0o755);
    for (const id of CODE_REPOS) {
      const r = em(["ci", "init", "checkout/checkout.em", "--for-repo", id], join(base, "repos", "storefront-model"));
      expect(r.stderr, id).toBe("");
      expect(r.status, id).toBe(0);
    }
  });
  afterAll(() => rmTemp(base));

  /** The runner's workspace for `id`'s job: only that repository and the model's. */
  const workspaceOf = (id: string, opts: { pin?: string | null } = {}) => {
    const workspace = join(base, `workspace-${id}`);
    rmSync(workspace, { recursive: true, force: true });
    const steps = (parseYaml(readFileSync(join(base, "repos", id, ".github", "workflows", "em-bindings.yml"), "utf8")) as { jobs: { "em-bindings": { steps: Step[] } } }).jobs["em-bindings"].steps;
    expect(steps[0].with, id).toEqual({ path: id });
    expect(steps[1].with, id).toEqual({ repository: "example/storefront-model", path: "em-model", token: EM_REPOS_TOKEN_EXPR, "persist-credentials": false });
    cpSync(join(base, "repos", id), join(workspace, String(steps[0].with!.path)), { recursive: true });
    cpSync(join(base, "repos", "storefront-model"), join(workspace, String(steps[1].with!.path)), { recursive: true });
    const pin = opts.pin === undefined ? PIN : opts.pin;
    if (pin !== null) writeFileSync(join(workspace, "em-model", ".em-version"), `${pin}\n`);
    const run = steps.find((s) => s.run !== undefined)!.run!;
    return { workspace, job: () => spawnSync("bash", ["-e", "-c", run], { cwd: workspace, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }) };
  };

  it("each code repository's job passes on its own units, with only that repository and the model's checked out", () => {
    const expected: Record<string, string[]> = {
      "checkout-svc": ["command.place-order -> checkout-svc:src/orders/PlaceOrderHandler.kt", "event.order-placed -> checkout-svc:src/orders/Events.kt", "processor.charge-card -> checkout-svc:src/orders/ChargeCardProcessor.kt"],
      "payments-svc": ["command.take-payment -> payments-svc:src/payments/TakePaymentHandler.kt", "event.payment-taken -> payments-svc:src/payments/Events.kt"],
      "storefront-web": ["ui.checkout -> storefront-web:src/checkout/CheckoutPage.tsx"],
    };
    for (const id of CODE_REPOS) {
      rmSync(npxLog, { force: true });
      const { job } = workspaceOf(id);
      const ran = job();
      expect(ran.stderr, id).toBe("");
      expect(ran.status, id).toBe(0);
      for (const line of expected[id]) expect(ran.stdout, id).toContain(`[ok] ${line}`);
      expect(ran.stdout.match(/\[ok\]/g), id).toHaveLength(expected[id].length);
      expect(ran.stdout, id).toContain(`only the bindings in repo "${id}" were checked`);
      expect(ran.stdout, id).not.toContain("has no checkout here");
      expect(ran.stdout, id).not.toContain("FAIL");
      // em ran once, at the version the model's repository pins.
      expect(readFileSync(npxLog, "utf8"), id).toBe(`-y @milehimikey/em@${PIN}\n`);
    }
  });

  it("fails when the repository's own code no longer matches a binding", () => {
    const { workspace, job } = workspaceOf("payments-svc");
    writeFileSync(join(workspace, "payments-svc", "src", "payments", "Events.kt"), "data class PaymentCaptured(val orderId: String)\n");
    const ran = job();
    expect(ran.status).toBe(1);
    expect(ran.stdout).toContain('[FAIL] event.payment-taken -> payments-svc:src/payments/Events.kt ("PaymentTaken") — identifier not found');
  });

  it("with no .em-version in the model's repository the job fails with a message and never runs em", () => {
    for (const pin of [null, "  \n", "latest"]) {
      rmSync(npxLog, { force: true });
      const ran = workspaceOf("checkout-svc", { pin }).job();
      expect(ran.status, String(pin)).toBe(1);
      expect(ran.stdout, String(pin)).toContain(
        pin === "latest" ? "::error::em-model/.em-version does not hold an em version: 'latest'" : "::error::the model's repository pins no em version: there is no .em-version at or above em-model/checkout/checkout.em.",
      );
      expect(existsSync(npxLog), String(pin)).toBe(false);
    }
    // A pin beside the model, below the repository's root, is the nearest one, as it is for em.
    rmSync(npxLog, { force: true });
    const { workspace, job } = workspaceOf("checkout-svc");
    writeFileSync(join(workspace, "em-model", "checkout", ".em-version"), "8.8.8\n");
    expect(job().status).toBe(0);
    expect(readFileSync(npxLog, "utf8")).toBe("-y @milehimikey/em@8.8.8\n");
  });

  it("with the model's repository not checked out, the job says so", () => {
    const { workspace, job } = workspaceOf("checkout-svc");
    rmSync(join(workspace, "em-model"), { recursive: true });
    const ran = job();
    expect(ran.status).toBe(1);
    expect(ran.stdout).toContain("::error::no model at em-model/checkout/checkout.em - is the model's repository checked out at em-model?");
  });

  it("`em repos check` finds no em version fixed in a repository that uses the generated workflow", () => {
    const modelRepo = join(base, "repos", "storefront-model");
    writeFileSync(join(modelRepo, ".em-version"), "1.25.0\n");
    try {
      const doc = JSON.parse(em(["repos", "check", "checkout/checkout.em", "--json"], modelRepo).stdout);
      expect(doc.emPin).toMatchObject({ version: "1.25.0" });
      expect(doc.ownEmPins).toEqual([]);
      const text = em(["repos", "check", "checkout/checkout.em", "--exit-code"], modelRepo);
      expect(text.status).toBe(0);
      // A version written into the same workflow is what the check is there to find.
      const path = join(base, "repos", "checkout-svc", ".github", "workflows", "em-bindings.yml");
      const generated = readFileSync(path, "utf8");
      writeFileSync(path, generated.replace('"@milehimikey/em@$version"', "@milehimikey/em@1.20.0"));
      const pinned = JSON.parse(em(["repos", "check", "checkout/checkout.em", "--json"], modelRepo).stdout);
      expect(pinned.ownEmPins).toEqual([{ repo: "checkout-svc", file: ".github/workflows/em-bindings.yml", version: "1.20.0" }]);
      writeFileSync(path, generated);
    } finally {
      rmSync(join(modelRepo, ".em-version"), { force: true });
    }
  });
});

// The acceptance of GH #616. The job is not run on GitHub here; what it does is done by hand:
// the model repository at the "workspace" root, each repository of a generated checkout step
// put at that step's `path`, then the generated mapping script run as written.
describe("examples/multi-repo/: the generated conformance job resolves every binding", () => {
  type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
  const CODE_REPOS = ["checkout-svc", "payments-svc", "storefront-web"];
  let base: string;
  let workspace: string;
  let steps: Step[];

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "em-ci-checkouts-example-")));
    // Only the model repository: no sibling checkout for the resolver's fallback to find.
    workspace = join(base, "storefront-model");
    cpSync(join(ROOT, "examples", "multi-repo", "storefront-model"), workspace, { recursive: true });
    gitInitQuiet(workspace, "-b", "main");
    expect(em(["ci", "init", "checkout/checkout.em"], workspace).status).toBe(0);
    const doc = parseYaml(readFileSync(join(workspace, ".github", "workflows", "em-conform.yml"), "utf8")) as { jobs: { conform: { steps: Step[] } } };
    steps = doc.jobs.conform.steps;
  });
  afterAll(() => rmTemp(base));

  it("checks out all three code repositories after the model's own, each read with the token expression", () => {
    expect(steps[0]).toEqual({ uses: "actions/checkout@v4" });
    const checkouts = steps.slice(1).filter((s) => s.uses === "actions/checkout@v4");
    expect(checkouts.map((s) => s.with)).toEqual(
      CODE_REPOS.map((id) => ({
        repository: `example/${id}`,
        path: `.em/repos/${id}`,
        token: "${{ secrets.EM_REPOS_TOKEN || github.token }}",
        "fetch-depth": 0,
        "persist-credentials": false,
      })),
    );
    // ...and all of that happens before em is installed and the conform phase runs.
    const names = steps.map((s) => s.name ?? s.uses);
    expect(names.indexOf("Map each repo id to its checkout")).toBe(4);
    expect(names.indexOf("Run conform phase")).toBeGreaterThan(4);
  });

  it("before the job's checkouts, every binding in another repository has no checkout", () => {
    const r = em(["conform", "bindings", "check", "checkout/checkout.em", "--exit-code"], workspace);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("has no checkout here");
  });

  it("laid out as the job lays it out, em finds every repository and the bindings check passes with no flags", () => {
    for (const step of steps) {
      const path = step.with?.path;
      if (typeof path !== "string") continue;
      const id = String(step.with!.repository).split("/")[1];
      mkdirSync(dirname(join(workspace, path)), { recursive: true });
      cpSync(join(ROOT, "examples", "multi-repo", id), join(workspace, path), { recursive: true });
      gitInitQuiet(join(workspace, path), "-b", "main");
    }
    const map = steps.find((s) => s.name === "Map each repo id to its checkout")!;
    const ran = spawnSync("bash", ["-e", "-c", map.run!], { cwd: workspace, encoding: "utf8" });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(readFileSync(join(workspace, ".em", "repos.local.yaml"), "utf8")).toBe(
      "repos:\n  checkout-svc: .em/repos/checkout-svc\n  payments-svc: .em/repos/payments-svc\n  storefront-web: .em/repos/storefront-web\n",
    );

    const repos = JSON.parse(em(["repos", "check", "checkout/checkout.em", "--json"], workspace).stdout);
    expect(repos.repos.map((r: { id: string; status: string; source: string }) => `${r.id}:${r.status}:${r.source}`)).toEqual([
      "self:resolved:self",
      "storefront-web:resolved:local-file",
      "checkout-svc:resolved:local-file",
      "payments-svc:resolved:local-file",
    ]);

    const check = em(["conform", "bindings", "check", "checkout/checkout.em", "--exit-code"], workspace);
    expect(check.stdout).toContain("2 file(s) checked, 0 failed; 6 element binding(s), 0 failed");
    expect(check.stdout).not.toContain("has no checkout here");
    expect(check.status).toBe(0);

    // The checkouts and the mapping file are not changes to the model's repository.
    const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: workspace, encoding: "utf8" }).stdout;
    expect(status).not.toContain(".em/");
  });
});
