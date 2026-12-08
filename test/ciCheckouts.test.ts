// SPDX-License-Identifier: MIT
// GH #616: the checkout steps a generated workflow needs when a model's code is in other
// repositories (src/cli/ciCheckouts.ts) — the remote -> `owner/name` rule, the step text, which
// repositories a model's conformance job checks out, and the acceptance on examples/multi-repo/:
// laid out as the generated job lays it out, every binding resolves.
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import {
  CI_REPOS_DIR,
  conformRepoCheckouts,
  EM_REPOS_TOKEN_EXPR,
  githubRepoOfRemote,
  isGithubRemote,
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
