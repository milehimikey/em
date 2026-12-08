// SPDX-License-Identifier: MIT
// Coverage for `em ci init`'s pure plumbing (src/cli/ciInit.ts, MIL-166): from-scratch content,
// the marker-delimited patch/idempotent/stale/missing-markers/force matrix (planCiFile), and the
// shell-injection guard. CLI-level coverage (real fs, `em ci init` end to end) lives in
// test/cli.test.ts, matching test/agentsMd.test.ts (pure) / test/cli.test.ts's AGENTS.md block
// (CLI) split for the marker-delimited AGENTS.md section this reuses the same convention from.
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  buildCiWorkflowFile,
  buildConformWorkflowFile,
  ciManagedBody,
  conformManagedBody,
  managedBlockModels,
  buildCiWorkflowFileMulti,
  buildConformWorkflowFileMulti,
  ciManagedBodyMulti,
  conformManagedBodyMulti,
  ciJobIds,
  ciModelsFromManifest,
  describeSetChange,
  fileBlockModels,
  type CiModel,
  planCiFile,
  applyCiFile,
  findUnsafeCiInitArg,
  CI_WORKFLOW_MARKER,
  CONFORM_WORKFLOW_MARKER,
  BINDINGS_WORKFLOW_MARKER,
  bindingsManagedBody,
  buildBindingsWorkflowFile,
  type CodeRepoWorkflow,
} from "../src/cli/ciInit.js";
import { spawnSync } from "node:child_process";
import { parse as parseYaml } from "yaml";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CI_REPOS_DIR, type RepoCheckout } from "../src/cli/ciCheckouts.js";
import { createMultiRepoProject, type MultiRepoProject } from "./helpers/multiRepoProject.js";
import { rmTemp } from "./helpers/rmTemp.js";

// MIL-205: the `em ci init <system.yaml>` CLI tests below spawn the real CLI (several spawns each,
// ~5-6 s cold on a GitHub runner), past vitest's 5 s default. File-level timeout, as test/cli.test.ts.
vi.setConfig({ testTimeout: 20_000 });

describe("buildCiWorkflowFile", () => {
  const content = buildCiWorkflowFile("order-fulfillment/order-fulfillment.em", "test", "1.9.0");

  it("names the workflow and wires the PR-triggered gate jobs plus a push-triggered badge job", () => {
    expect(content).toContain("name: em ci");
    expect(content).toContain("on:\n  pull_request:");
    expect(content).toContain("push:\n    branches: [main]");
    for (const job of ["validate:", "api-check:", "slice-index:", "coverage:", "ledger:", "skill-check:", "upgrade-check:", "glossary:", "status-badge:"]) {
      expect(content).toContain(`\n  ${job}\n`);
    }
  });

  it("embeds the model path and tests dir into the right commands", () => {
    expect(content).toContain('npx @milehimikey/em@1.9.0 slice index "order-fulfillment/order-fulfillment.em" --check');
    expect(content).toContain('npx @milehimikey/em@1.9.0 coverage "order-fulfillment/order-fulfillment.em" --tests "test" --strict');
    expect(content).toContain('npx @milehimikey/em@1.9.0 ledger "order-fulfillment/order-fulfillment.em" --from');
    expect(content).toContain('npx @milehimikey/em@1.9.0 status "order-fulfillment/order-fulfillment.em" --tests "test" --badge -o status-badge.svg');
    expect(content).toContain('npx @milehimikey/em@1.9.0 upgrade "order-fulfillment/order-fulfillment.em" --check');
  });

  it("wires `em api check --base` on the PR base sha right after validate (MIL-237), with full history", () => {
    expect(content).toContain(
      '          base="${{ github.event.pull_request.base.sha }}"\n' +
        '          npx @milehimikey/em@1.9.0 api check "order-fulfillment/order-fulfillment.em" --base "$base"\n',
    );
    expect(content.indexOf("\n  api-check:\n")).toBeGreaterThan(content.indexOf("\n  validate:\n"));
    expect(content.indexOf("\n  api-check:\n")).toBeLessThan(content.indexOf("\n  slice-index:\n"));
    expect(content).toMatch(/\n {2}api-check:\n(?:.*\n)*? {10}fetch-depth: 0\n/);
  });

  it("gates validate/slice-index/coverage/ledger/skill-check/upgrade-check/glossary on pull_request, and status-badge on push only", () => {
    const gateJobs = ["validate", "api-check", "slice-index", "coverage", "ledger", "skill-check", "upgrade-check", "glossary"];
    for (const job of gateJobs) {
      const re = new RegExp(`\\n  ${job}:\\n(?:.*\\n)*?    if: github\\.event_name == 'pull_request'`);
      expect(content).toMatch(re);
    }
    expect(content).toMatch(/\n {2}status-badge:\n(?:.*\n)*? {4}if: github\.event_name == 'push'/);
  });

  it("wraps the managed block in hash-style GENERATED:em-ci markers at column 0", () => {
    expect(content).toContain(`\n# GENERATED:${CI_WORKFLOW_MARKER}:start\n`);
    expect(content).toContain(`\n# GENERATED:${CI_WORKFLOW_MARKER}:end\n`);
  });

  it("is a pure function of its arguments — same inputs, byte-identical output", () => {
    expect(buildCiWorkflowFile("order-fulfillment/order-fulfillment.em", "test", "1.9.0")).toBe(content);
  });

  it("states in its own header that the file is generated once and owned by the repo after that", () => {
    expect(content).toContain("This file is yours from here: edit it, add jobs, remove ones you don't want.");
  });
});

describe("glossary job --waive-file (GH #355)", () => {
  it("single-model preset passes --waive-file glossary-waivers.txt, model-dir-relative", () => {
    expect(ciManagedBody("model.em", "test", "1.19.1")).toContain(
      '--fail-on-conflicts --waive-file glossary-waivers.txt',
    );
    expect(ciManagedBody("order-fulfillment/order-fulfillment.em", "test", "1.19.1")).toContain(
      "--fail-on-conflicts --waive-file order-fulfillment/glossary-waivers.txt",
    );
  });

  it("multi-model preset passes the repo-root waiver file", () => {
    const body = ciManagedBodyMulti(
      [
        { key: "a", path: "a/a.em", roster: false },
        { key: "b", path: "b/b.em", roster: false },
      ],
      "test",
      "1.19.1",
    );
    expect(body).toContain("--fail-on-conflicts --waive-file glossary-waivers.txt");
  });

  it("ci-block sees a 1.19.0 glossary job (no flag) as stale and regenerates it", () => {
    const path = join(mkdtempSync(join(tmpdir(), "em-ciw-")), "em-ci.yml");
    try {
      const gen = buildCiWorkflowFile("model.em", "test", "1.19.1");
      const body = ciManagedBody("model.em", "test", "1.19.1");
      const old = gen.replace(" --waive-file glossary-waivers.txt", "");
      expect(old).not.toBe(gen);
      writeFileSync(path, old, "utf8");
      const status = planCiFile(path, gen, body, CI_WORKFLOW_MARKER, false);
      expect(status.kind).toBe("stale");
      if (status.kind !== "stale") throw new Error("unreachable");
      expect(status.content).toContain("--fail-on-conflicts --waive-file glossary-waivers.txt");
    } finally {
      rmSync(dirname(path), { recursive: true, force: true });
    }
  });
});

describe("buildConformWorkflowFile", () => {
  const content = buildConformWorkflowFile("order-fulfillment/order-fulfillment.em", "1.9.0");

  it("names the workflow, schedules it, and never advances the state file's Last conformance marker", () => {
    expect(content).toContain("name: model-conformance");
    expect(content).toContain('cron: "0 6 * * 1"');
    expect(content).toContain("workflow_dispatch");
    // Advisory-only, stated explicitly in the header — this job never writes the state file.
    expect(content).toContain("never fails the build on drift");
    expect(content).toContain("only advances when a human ratifies");
  });

  it("points MODEL_DIR at the model file's own directory", () => {
    expect(content).toContain("MODEL_DIR: order-fulfillment");
  });

  it("wraps the managed block in hash-style GENERATED:em-conform markers", () => {
    expect(content).toContain(`\n# GENERATED:${CONFORM_WORKFLOW_MARKER}:start\n`);
    expect(content).toContain(`\n# GENERATED:${CONFORM_WORKFLOW_MARKER}:end\n`);
  });

  it("defaults MODEL_DIR to '.' for a model file at the repo root", () => {
    const rootContent = buildConformWorkflowFile("model.em", "1.9.0");
    expect(rootContent).toContain("MODEL_DIR: .");
  });
});

// ---- GH #616: the conformance job checks out the repositories the code map resolves to ----

const repoAt = (id: string, remote = `git@github.com:acme/${id}.git`): RepoCheckout => ({ id, remote, path: `${CI_REPOS_DIR}/${id}` });
const CODE_REPOS: RepoCheckout[] = [repoAt("checkout-svc"), repoAt("storefront-web")];
const CODE_REPOS_WITH_OTHER_HOST: RepoCheckout[] = [...CODE_REPOS, repoAt("legacy", "git@gitlab.example.com:acme/legacy.git")];
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "ci-init");
const TWO_MODELS: CiModel[] = [
  { key: "checkout", path: "models/checkout/checkout.em" },
  { key: "fulfillment", path: "models/fulfillment/fulfillment.em" },
];

describe("em-conform.yml and code repositories (GH #616)", () => {
  type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
  const stepsOf = (content: string) => (parseYaml(content) as { jobs: { conform: { steps: Step[] } } }).jobs.conform.steps;

  // The fixtures were written by em 1.24.0, before the job knew about code repositories.
  it("no code repositories: the single-model workflow is what 1.24.0 generated, byte for byte", () => {
    expect(buildConformWorkflowFile("orders/orders.em", "1.24.0")).toBe(readFileSync(join(FIXTURES, "em-conform.single.yml"), "utf8"));
    expect(buildConformWorkflowFile("orders/orders.em", "1.24.0", true)).toBe(readFileSync(join(FIXTURES, "em-conform.single-plugin.yml"), "utf8"));
    expect(buildConformWorkflowFile("orders/orders.em", "1.24.0", false, [])).toBe(readFileSync(join(FIXTURES, "em-conform.single.yml"), "utf8"));
  });

  it("no code repositories: the multi-model workflow is what 1.24.0 generated, byte for byte", () => {
    expect(buildConformWorkflowFileMulti("system.yaml", TWO_MODELS, "1.24.0")).toBe(readFileSync(join(FIXTURES, "em-conform.multi.yml"), "utf8"));
    expect(buildConformWorkflowFileMulti("system.yaml", TWO_MODELS, "1.24.0", true)).toBe(readFileSync(join(FIXTURES, "em-conform.multi-plugin.yml"), "utf8"));
    expect(buildConformWorkflowFileMulti("system.yaml", TWO_MODELS, "1.24.0", false, [])).toBe(readFileSync(join(FIXTURES, "em-conform.multi.yml"), "utf8"));
  });

  it("with code repositories: one checkout each after the model's own, then the mapping file; nothing else moves", () => {
    const plain = buildConformWorkflowFile("orders/orders.em", "1.24.0");
    const withRepos = buildConformWorkflowFile("orders/orders.em", "1.24.0", false, CODE_REPOS);
    const steps = stepsOf(withRepos);
    expect(steps.map((s) => s.name ?? s.uses)).toEqual([
      "actions/checkout@v4",
      "Check out checkout-svc",
      "Check out storefront-web",
      "Map each repo id to its checkout",
      "actions/setup-node@v4",
      "Note reports already present",
      "Run conform phase",
      "Post report",
    ]);
    // The model's repository stays at the workspace root: its checkout takes no `path`.
    expect(steps[0]).toEqual({ uses: "actions/checkout@v4" });
    expect(steps[1].with).toEqual({
      repository: "acme/checkout-svc",
      path: ".em/repos/checkout-svc",
      token: "${{ secrets.EM_REPOS_TOKEN || github.token }}",
      "fetch-depth": 0,
      "persist-credentials": false,
    });
    expect(steps[3].run).toContain("'  checkout-svc: .em/repos/checkout-svc'");
    expect(steps[3].run).toContain("> .em/repos.local.yaml");
    // Every other step is the one a project with no code repositories gets.
    const others = (all: Step[]) => all.filter((s) => !/^(Check out |Map each repo id)/.test(s.name ?? ""));
    expect(others(steps)).toEqual(stepsOf(plain));
    // Removing the added lines gives back the plain file exactly.
    const added = withRepos.slice(withRepos.indexOf("      # Other repositories"), withRepos.indexOf("      - uses: actions/setup-node@v4"));
    expect(withRepos.replace(added, "")).toBe(plain);
  });

  it("the multi-model form checks the same repositories out in every matrix entry", () => {
    const steps = stepsOf(buildConformWorkflowFileMulti("system.yaml", TWO_MODELS, "1.24.0", false, CODE_REPOS));
    expect(steps.filter((s) => typeof s.with?.repository === "string").map((s) => s.with!.repository)).toEqual(["acme/checkout-svc", "acme/storefront-web"]);
    const body = conformManagedBodyMulti(TWO_MODELS, "1.24.0", false, CODE_REPOS);
    // The block still names its model directories, so block identity is unaffected.
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, body)).toEqual(["models/checkout", "models/fulfillment"]);
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, conformManagedBody("orders/orders.em", "1.24.0", false, CODE_REPOS))).toEqual(["orders"]);
  });

  it("a remote that is not on github.com is a commented placeholder, and is still mapped", () => {
    const content = buildConformWorkflowFile("orders/orders.em", "1.24.0", false, CODE_REPOS_WITH_OTHER_HOST);
    const steps = stepsOf(content);
    expect(steps.some((s) => s.name === "Check out legacy")).toBe(false);
    expect(content).toContain('      # repo "legacy" (git@gitlab.example.com:acme/legacy.git) is not on github.com');
    expect(content).toContain("      # - name: Check out legacy");
    expect(steps.find((s) => s.name === "Map each repo id to its checkout")!.run).toContain("'  legacy: .em/repos/legacy'");
  });

  it("is a pure function of its arguments, and a changed set of repositories is a stale block", () => {
    expect(buildConformWorkflowFile("orders/orders.em", "1.24.0", false, CODE_REPOS)).toBe(buildConformWorkflowFile("orders/orders.em", "1.24.0", false, [...CODE_REPOS]));
    const dir = mkdtempSync(join(tmpdir(), "em-ci-conform-repos-"));
    try {
      const path = join(dir, "em-conform.yml");
      const plan = (repos: RepoCheckout[]) =>
        planCiFile(path, buildConformWorkflowFile("orders/orders.em", "1.24.0", false, repos), conformManagedBody("orders/orders.em", "1.24.0", false, repos), CONFORM_WORKFLOW_MARKER, false);
      applyCiFile(path, plan([]));
      // A 1.24.0 block in a project that has code repositories: stale, refreshed in place.
      expect(plan(CODE_REPOS).kind).toBe("stale");
      applyCiFile(path, plan(CODE_REPOS));
      expect(plan(CODE_REPOS).kind).toBe("ok");
      expect(plan([CODE_REPOS[0]]).kind).toBe("stale");
      expect(plan([]).kind).toBe("stale");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---- GH #615: em-bindings.yml, the workflow of one code repository ----

const CHECKOUT_SVC: CodeRepoWorkflow = { repoId: "checkout-svc", modelRemote: "git@github.com:acme/storefront-model.git", models: ["checkout/checkout.em"], roots: ["src/orders"] };
const CHECKOUT_SVC_TWO_MODELS: CodeRepoWorkflow = {
  repoId: "checkout-svc",
  modelRemote: "https://github.com/acme/storefront-model",
  models: ["models/checkout/checkout.em", "models/fulfillment/fulfillment.em"],
  roots: null,
};

describe("em-bindings.yml: the workflow of a code repository (GH #615)", () => {
  type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
  type Doc = { on: { pull_request: { paths?: string[] } | null; workflow_dispatch: unknown }; permissions: unknown; jobs: { "em-bindings": { steps: Step[] } } };
  const parsed = (w: CodeRepoWorkflow, arg = "checkout/checkout.em") => parseYaml(buildBindingsWorkflowFile(arg, w, "1.25.0")) as Doc;

  it("is the committed fixture, byte for byte: one model with roots, and two models over the whole repository", () => {
    expect(buildBindingsWorkflowFile("checkout/checkout.em", CHECKOUT_SVC, "1.25.0")).toBe(readFileSync(join(FIXTURES, "em-bindings.yml"), "utf8"));
    expect(buildBindingsWorkflowFile("system.yaml", CHECKOUT_SVC_TWO_MODELS, "1.25.0")).toBe(readFileSync(join(FIXTURES, "em-bindings.multi.yml"), "utf8"));
  });

  it("checks this repository out under its repo id and the model's repository beside it, read with the token expression", () => {
    const steps = parsed(CHECKOUT_SVC).jobs["em-bindings"].steps;
    expect(steps.map((s) => s.name ?? s.uses)).toEqual([
      "Check out this repository as checkout-svc",
      "Check out the model's repository",
      "actions/setup-node@v4",
      "Check this repository's bindings at the em version the model pins",
    ]);
    // This repository is read with the workflow's own token: it takes no `repository` or `token`.
    expect(steps[0].with).toEqual({ path: "checkout-svc" });
    expect(steps[1].with).toEqual({
      repository: "acme/storefront-model",
      path: "em-model",
      token: "${{ secrets.EM_REPOS_TOKEN || github.token }}",
      "persist-credentials": false,
    });
    // A repo id that is the model directory's own name does not collide with it.
    const clash = parsed({ ...CHECKOUT_SVC, repoId: "em-model" }).jobs["em-bindings"].steps;
    expect([clash[0].with!.path, clash[1].with!.path]).toEqual(["em-model", "em-model-repo"]);
  });

  it("writes no em version: the job reads the model repository's .em-version and stops when there is none", () => {
    for (const [arg, w] of [["checkout/checkout.em", CHECKOUT_SVC], ["system.yaml", CHECKOUT_SVC_TWO_MODELS]] as const) {
      const content = buildBindingsWorkflowFile(arg, w, "1.25.0");
      // The generating em is named once, in the header comment, and nowhere a runner reads.
      expect(content.match(/1\.25\.0/g)).toHaveLength(1);
      expect(content).not.toMatch(/@milehimikey\/em@\d/);
      expect(bindingsManagedBody(w)).not.toContain("1.25.0");
    }
    const run = parsed(CHECKOUT_SVC).jobs["em-bindings"].steps[3].run!;
    expect(run).toContain('npx -y "@milehimikey/em@$version" conform bindings check "$model" --repo "checkout-svc=checkout-svc" --only-repo "checkout-svc" --exit-code');
    expect(run).toContain("::error::the model's repository pins no em version");
    expect(run).toContain("This job does not run the latest em instead.");
    // Nothing runs em before the pin is read: the one npx line is the pinned one.
    expect(run.match(/npx /g)).toHaveLength(1);
  });

  it("triggers on the code repository's own paths, or on every pull request when its code is at the root", () => {
    const withRoots = parsed({ ...CHECKOUT_SVC, roots: ["services/api", "src/orders"] });
    expect(withRoots.on.pull_request).toEqual({ paths: ["services/api/**", "src/orders/**", ".github/workflows/em-bindings.yml"] });
    expect(withRoots.on.workflow_dispatch).toEqual({});
    expect(withRoots.permissions).toEqual({ contents: "read" });
    // No model artifact is in the filter: this is not the model's repository.
    expect(JSON.stringify(withRoots.on)).not.toContain(".em\"");
    expect(parsed(CHECKOUT_SVC_TWO_MODELS, "system.yaml").on.pull_request).toBeNull();
  });

  it("checks every model with code in the repository, each at its own pin", () => {
    const run = parsed(CHECKOUT_SVC_TWO_MODELS, "system.yaml").jobs["em-bindings"].steps[3].run!;
    expect(run).toContain('models=("em-model/models/checkout/checkout.em" "em-model/models/fulfillment/fulfillment.em")');
    expect(managedBlockModels(BINDINGS_WORKFLOW_MARKER, bindingsManagedBody(CHECKOUT_SVC_TWO_MODELS))).toEqual(["models/checkout/checkout.em", "models/fulfillment/fulfillment.em"]);
    expect(managedBlockModels(BINDINGS_WORKFLOW_MARKER, bindingsManagedBody(CHECKOUT_SVC))).toEqual(["checkout/checkout.em"]);
  });

  it("a model repository that is not on github.com is a commented placeholder, never a guessed checkout", () => {
    const w = { ...CHECKOUT_SVC, modelRemote: "git@gitlab.example.com:acme/storefront-model.git" };
    const content = buildBindingsWorkflowFile("checkout/checkout.em", w, "1.25.0");
    expect(content).toContain("      # The model's repository (git@gitlab.example.com:acme/storefront-model.git) is not on github.com");
    expect(content).toContain("      #   run: git clone <url with read access> em-model");
    const steps = parsed(w).jobs["em-bindings"].steps;
    expect(steps.map((s) => s.name ?? s.uses)).toEqual([
      "Check out this repository as checkout-svc",
      "actions/setup-node@v4",
      "Check this repository's bindings at the em version the model pins",
    ]);
    // Left as it is, the job says what is missing instead of looking for a pin that is not there.
    expect(steps[2].run).toContain("::error::no model at $model - is the model's repository checked out at em-model?");
  });

  it("wraps the job in GENERATED:em-bindings markers; a changed model remote or model set is a stale block", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-bindings-"));
    try {
      const path = join(dir, "em-bindings.yml");
      const plan = (w: CodeRepoWorkflow) => planCiFile(path, buildBindingsWorkflowFile("system.yaml", w, "1.25.0"), bindingsManagedBody(w), BINDINGS_WORKFLOW_MARKER, false, true);
      const first = plan(CHECKOUT_SVC);
      expect(first.kind).toBe("create");
      applyCiFile(path, first);
      expect(readFileSync(path, "utf8")).toMatch(/^# GENERATED:em-bindings:start$/m);
      expect(plan(CHECKOUT_SVC).kind).toBe("ok");
      expect(plan({ ...CHECKOUT_SVC, modelRemote: "git@github.com:acme/moved.git" }).kind).toBe("stale");
      expect(plan({ ...CHECKOUT_SVC, models: ["checkout/checkout.em", "billing/billing.em"] }).kind).toBe("stale");
      // The roots are in the header, which is the repository's after the first write.
      expect(plan({ ...CHECKOUT_SVC, roots: null }).kind).toBe("ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("findUnsafeCiInitArg", () => {
  it("flags '\"', backtick, '$', and newline — the shell-injection-relevant characters", () => {
    expect(findUnsafeCiInitArg('model".em')).toBe('model".em');
    expect(findUnsafeCiInitArg("model`.em")).toBe("model`.em");
    expect(findUnsafeCiInitArg("model$(rm -rf).em")).toBe("model$(rm -rf).em");
    expect(findUnsafeCiInitArg("model\n.em")).toBe("model\n.em");
  });

  it("passes an ordinary relative path through", () => {
    expect(findUnsafeCiInitArg("order-fulfillment/order-fulfillment.em")).toBeNull();
  });
});

describe("planCiFile / applyCiFile", () => {
  function tmpFile(): string {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-init-"));
    return join(dir, "em-ci.yml");
  }

  const generated = buildCiWorkflowFile("model.em", "test", "1.9.0");
  const body = ciManagedBody("model.em", "test", "1.9.0");

  it("plans 'create' for a missing file", () => {
    const path = tmpFile();
    try {
      const status = planCiFile(path, generated, body, CI_WORKFLOW_MARKER, false);
      expect(status).toEqual({ kind: "create", content: generated });
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("applyCiFile writes 'create', and re-planning the same inputs is 'ok' (idempotent)", () => {
    const path = tmpFile();
    try {
      const first = planCiFile(path, generated, body, CI_WORKFLOW_MARKER, false);
      applyCiFile(path, first);
      expect(readFileSync(path, "utf8")).toBe(generated);

      const second = planCiFile(path, generated, body, CI_WORKFLOW_MARKER, false);
      expect(second.kind).toBe("ok");
      applyCiFile(path, second); // a no-op write for "ok" — must not touch the file
      expect(readFileSync(path, "utf8")).toBe(generated);
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("plans 'stale' when the managed body changed, and preserves content the repo added around the markers", () => {
    const path = tmpFile();
    try {
      applyCiFile(path, planCiFile(path, generated, body, CI_WORKFLOW_MARKER, false));

      const withCustomJob = readFileSync(path, "utf8").replace(
        "jobs:\n",
        "jobs:\n  my-custom-job:\n    runs-on: ubuntu-latest\n    steps: []\n\n",
      );
      writeFileSync(path, withCustomJob, "utf8");

      const newBody = ciManagedBody("model.em", "other-tests", "1.9.0");
      const status = planCiFile(path, generated, newBody, CI_WORKFLOW_MARKER, false);
      expect(status.kind).toBe("stale");
      if (status.kind !== "stale") throw new Error("unreachable");
      expect(status.content).toContain("my-custom-job");
      expect(status.content).toContain('--tests "other-tests"');
      applyCiFile(path, status);
      const onDisk = readFileSync(path, "utf8");
      expect(onDisk).toContain("my-custom-job");
      expect(onDisk).toContain('--tests "other-tests"');
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("plans 'missing-markers' (and refuses to write) for a pre-existing file with no marker pair", () => {
    const path = tmpFile();
    try {
      writeFileSync(path, "name: my-hand-written-ci\n", "utf8");
      const status = planCiFile(path, generated, body, CI_WORKFLOW_MARKER, false);
      expect(status).toEqual({ kind: "missing-markers" });
      applyCiFile(path, status); // must be a no-op
      expect(readFileSync(path, "utf8")).toBe("name: my-hand-written-ci\n");
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("plans 'would-replace' for the same file when force is true, and applying it overwrites wholesale", () => {
    const path = tmpFile();
    try {
      writeFileSync(path, "name: my-hand-written-ci\n", "utf8");
      const status = planCiFile(path, generated, body, CI_WORKFLOW_MARKER, true);
      expect(status).toEqual({ kind: "would-replace", content: generated });
      applyCiFile(path, status);
      expect(readFileSync(path, "utf8")).toBe(generated);
    } finally {
      rmSync(path, { force: true });
    }
  });
});

// ---- MIL-256 (#173): generated workflows are lint-clean and ASCII-only ----

type Job = { steps?: Array<{ name?: string; run?: string }> };

/** Every `run:` script in a generated workflow, parsed from the YAML rather than regex-scraped. */
function runScripts(content: string): Array<{ job: string; step: string; script: string }> {
  const doc = parseYaml(content) as { jobs: Record<string, Job> };
  const out: Array<{ job: string; step: string; script: string }> = [];
  for (const [job, def] of Object.entries(doc.jobs)) {
    for (const step of def.steps ?? []) {
      if (typeof step.run === "string") out.push({ job, step: step.name ?? "", script: step.run });
    }
  }
  return out;
}

/** actionlint (and GitHub) evaluate `${{ ... }}` before the shell sees the script; mirror that
 *  with a plain word so shellcheck lints the shell, not the expression syntax. */
function neutralizeExpressions(script: string): string {
  return script.replace(/\$\{\{[^}]*\}\}/g, "EXPR");
}

function onPath(cmd: string): boolean {
  return !spawnSync(cmd, ["--version"], { encoding: "utf8" }).error;
}

const SYSTEM_MODELS: CiModel[] = [
  { key: "checkout", path: "models/checkout/checkout.em" },
  { key: "fulfillment", path: "models/fulfillment/fulfillment.em" },
  { key: "storefront", path: "storefront.em" },
  { key: "orders~2", path: "legacy/orders.em" },
];

const generatedFiles: Array<[string, string]> = [
  ["em-ci.yml", buildCiWorkflowFile("orders/orders.em", "test", "1.13.0")],
  ["em-conform.yml", buildConformWorkflowFile("orders/orders.em", "1.13.0")],
  // MIL-233: the multi-model output goes through every lint below too.
  ["em-ci.yml (multi-model)", buildCiWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "test", "1.13.0")],
  ["em-conform.yml (multi-model)", buildConformWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "1.13.0")],
  // MIL-231: the plugin variants go through every lint below too.
  ["em-conform.yml (plugin)", buildConformWorkflowFile("orders/orders.em", "1.14.0", true)],
  ["em-conform.yml (multi-model, plugin)", buildConformWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "1.14.0", true)],
  // GH #616: so do the variants that check out code repositories, placeholder included.
  ["em-conform.yml (code repositories)", buildConformWorkflowFile("orders/orders.em", "1.24.0", false, CODE_REPOS_WITH_OTHER_HOST)],
  ["em-conform.yml (multi-model, code repositories)", buildConformWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "1.24.0", true, CODE_REPOS_WITH_OTHER_HOST)],
  // GH #615: and the workflow of a code repository, in both forms and with the placeholder.
  ["em-bindings.yml", buildBindingsWorkflowFile("checkout/checkout.em", CHECKOUT_SVC, "1.25.0")],
  ["em-bindings.yml (multi-model)", buildBindingsWorkflowFile("system.yaml", CHECKOUT_SVC_TWO_MODELS, "1.25.0")],
  ["em-bindings.yml (model not on GitHub)", buildBindingsWorkflowFile("checkout/checkout.em", { ...CHECKOUT_SVC, modelRemote: "git@gitlab.example.com:acme/storefront-model.git" }, "1.25.0")],
];

describe("generated workflows are lint-clean (MIL-256, #173)", () => {
  for (const [name, content] of generatedFiles) {
    it(`${name} is ASCII-only`, () => {
      // eslint-disable-next-line no-control-regex
      expect(content.match(/[^\x00-\x7F]/g)).toBeNull();
    });

    it(`${name}: no run: script has a backtick inside a double-quoted string (SC2006-style command substitution)`, () => {
      const scripts = runScripts(content);
      expect(scripts.length).toBeGreaterThan(0);
      for (const { script } of scripts) {
        for (const quoted of neutralizeExpressions(script).match(/"(?:[^"\\]|\\.)*"/g) ?? []) {
          expect(quoted).not.toContain("`");
        }
      }
    });
  }

  it.skipIf(!onPath("shellcheck"))("every generated run: script passes shellcheck at the default severity", () => {
    for (const [name, content] of generatedFiles) {
      for (const { job, step, script } of runScripts(content)) {
        const r = spawnSync("shellcheck", ["--shell=bash", "-"], { input: neutralizeExpressions(script), encoding: "utf8" });
        expect(r.stdout, `${name} ${job} / ${step}`).toBe("");
        expect(r.status, `${name} ${job} / ${step}`).toBe(0);
      }
    }
  });

  it.skipIf(!onPath("actionlint"))("actionlint accepts both generated workflow files", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-actionlint-"));
    try {
      for (const [name, content] of generatedFiles) {
        const path = join(dir, name.replace(/ \(multi-model\)/, "-multi"));
        writeFileSync(path, content, "utf8");
        const r = spawnSync("actionlint", [path], { encoding: "utf8" });
        expect(r.stdout, name).toBe("");
        expect(r.status, name).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---- MIL-256 (#174) + MIL-233: block identity is the SET of models ----

describe("block identity (MIL-256, MIL-233, #174)", () => {
  function setup(): { ci: string; conform: string } {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-guard-"));
    return { ci: join(dir, "em-ci.yml"), conform: join(dir, "em-conform.yml") };
  }
  const gen = (model: string, ver = "1.14.0") => ({
    ci: [buildCiWorkflowFile(model, "test", ver), ciManagedBody(model, "test", ver)] as const,
    conform: [buildConformWorkflowFile(model, ver), conformManagedBody(model, ver)] as const,
  });
  const A: CiModel = { key: "orders", path: "orders/orders.em" };
  const B: CiModel = { key: "billing", path: "billing/billing.em" };
  const C: CiModel = { key: "shipping", path: "shipping/shipping.em" };
  const genMulti = (models: CiModel[], ver = "1.14.0") => ({
    ci: [buildCiWorkflowFileMulti("system.yaml", models, "test", ver), ciManagedBodyMulti(models, "test", ver)] as const,
    conform: [buildConformWorkflowFileMulti("system.yaml", models, ver), conformManagedBodyMulti(models, ver)] as const,
  });

  it("derives the model set from the block content, ignoring the version pin", () => {
    expect(managedBlockModels(CI_WORKFLOW_MARKER, ciManagedBody("orders/orders.em", "test", "1.13.0"))).toEqual(["orders/orders.em"]);
    expect(managedBlockModels(CI_WORKFLOW_MARKER, ciManagedBody("orders/orders.em", "test", "9.9.9"))).toEqual(["orders/orders.em"]);
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, conformManagedBody("orders/orders.em", "1.13.0"))).toEqual(["orders"]);
  });

  it("derives every model of a multi-model block (em-ci: per-model slice index lines; em-conform: matrix entries)", () => {
    expect(managedBlockModels(CI_WORKFLOW_MARKER, ciManagedBodyMulti([A, B], "test", "1.14.0"))).toEqual(["billing/billing.em", "orders/orders.em"]);
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, conformManagedBodyMulti([A, B], "1.14.0"))).toEqual(["billing", "orders"]);
    // A hand-edited flow-style matrix is read too; MODEL_DIR: ${{ matrix.model }} is not a model.
    const flow = "    strategy:\n      matrix:\n        model: [a, \"b/c\"]\n    env:\n      MODEL_DIR: ${{ matrix.model }}";
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, flow)).toEqual(["a", "b/c"]);
    expect(managedBlockModels(CONFORM_WORKFLOW_MARKER, "    env:\n      MODEL_DIR: ${{ matrix.model }}")).toEqual([]);
  });

  it("refuses a disjoint model in em-ci.yml, naming the original, and leaves the file untouched", () => {
    const { ci } = setup();
    writeFileSync(ci, gen("orders/orders.em").ci[0], "utf8");
    const before = readFileSync(ci, "utf8");
    const status = planCiFile(ci, ...gen("billing/billing.em").ci, CI_WORKFLOW_MARKER, false);
    expect(status).toEqual({ kind: "other-models", previous: ["orders/orders.em"], requested: ["billing/billing.em"], narrowing: false });
    applyCiFile(ci, status);
    expect(readFileSync(ci, "utf8")).toBe(before);
  });

  it("refuses a disjoint model in em-conform.yml (named by its directory)", () => {
    const { conform } = setup();
    writeFileSync(conform, gen("orders/orders.em").conform[0], "utf8");
    const status = planCiFile(conform, ...gen("billing/billing.em").conform, CONFORM_WORKFLOW_MARKER, false);
    expect(status).toEqual({ kind: "other-models", previous: ["orders"], requested: ["billing"], narrowing: false });
  });

  it("a disjoint SET (manifest form) is refused too, and --force replaces it and retargets the header", () => {
    const { ci } = setup();
    writeFileSync(ci, genMulti([A, B]).ci[0].replace("jobs:\n", "jobs:\n  mine:\n    runs-on: ubuntu-latest\n    steps: []\n\n"), "utf8");
    const disjoint = [{ key: "x", path: "x/x.em" }, { key: "y", path: "y/y.em" }];
    const refused = planCiFile(ci, ...genMulti(disjoint).ci, CI_WORKFLOW_MARKER, false, true);
    expect(refused).toEqual({ kind: "other-models", previous: ["billing/billing.em", "orders/orders.em"], requested: ["x/x.em", "y/y.em"], narrowing: false });
    const status = planCiFile(ci, ...genMulti(disjoint).ci, CI_WORKFLOW_MARKER, true, true);
    expect(status.kind).toBe("replace-models");
    applyCiFile(ci, status);
    const after = readFileSync(ci, "utf8");
    expect(after).toContain("slice-index-x:");
    expect(after).not.toContain("orders/orders.em");
    expect(after).toContain("  mine:");
  });

  it("--force over another model retargets the generated header, keeping the repo's own jobs", () => {
    const { ci } = setup();
    writeFileSync(ci, gen("orders/orders.em").ci[0].replace("jobs:\n", "jobs:\n  mine:\n    runs-on: ubuntu-latest\n    steps: []\n\n"), "utf8");
    const status = planCiFile(ci, ...gen("billing/billing.em").ci, CI_WORKFLOW_MARKER, true);
    expect(status.kind).toBe("replace-models");
    applyCiFile(ci, status);
    const after = readFileSync(ci, "utf8");
    expect(after).toContain('slice index "billing/billing.em" --check');
    expect(after).not.toContain("orders/orders.em");
    expect(after).toContain("em ci init billing/billing.em");
    expect(after).toContain("  mine:");
  });

  it("superset, subset and overlap (manifest form) regenerate for the requested set - never a refusal", () => {
    const { ci, conform } = setup();
    for (const [existing, requested] of [
      [[A], [A, B]], // superset: a model was added
      [[A, B], [A]], // subset: a model was removed from the manifest
      [[A, B], [B, C]], // overlap
    ] as Array<[CiModel[], CiModel[]]>) {
      writeFileSync(ci, genMulti(existing).ci[0], "utf8");
      const status = planCiFile(ci, ...genMulti(requested).ci, CI_WORKFLOW_MARKER, false, true);
      expect(status.kind).toBe("stale");
      applyCiFile(ci, status);
      expect(readFileSync(ci, "utf8")).toBe(genMulti(requested).ci[0]);

      writeFileSync(conform, genMulti(existing).conform[0], "utf8");
      const cstatus = planCiFile(conform, ...genMulti(requested).conform, CONFORM_WORKFLOW_MARKER, false, true);
      expect(cstatus.kind).toBe("stale");
      applyCiFile(conform, cstatus);
      expect(readFileSync(conform, "utf8")).toBe(genMulti(requested).conform[0]);
    }
  });

  it("a single-model argument never silently narrows a multi-model block (needs --force), in both files", () => {
    const { ci, conform } = setup();
    writeFileSync(ci, genMulti([A, B]).ci[0], "utf8");
    writeFileSync(conform, genMulti([A, B]).conform[0], "utf8");
    const ciBefore = readFileSync(ci, "utf8");
    const ciStatus = planCiFile(ci, ...gen("orders/orders.em").ci, CI_WORKFLOW_MARKER, false);
    expect(ciStatus).toEqual({ kind: "other-models", previous: ["billing/billing.em", "orders/orders.em"], requested: ["orders/orders.em"], narrowing: true });
    applyCiFile(ci, ciStatus);
    expect(readFileSync(ci, "utf8")).toBe(ciBefore);
    const conformStatus = planCiFile(conform, ...gen("orders/orders.em").conform, CONFORM_WORKFLOW_MARKER, false);
    expect(conformStatus).toEqual({ kind: "other-models", previous: ["billing", "orders"], requested: ["orders"], narrowing: true });
    expect(planCiFile(ci, ...gen("orders/orders.em").ci, CI_WORKFLOW_MARKER, true).kind).toBe("replace-models");
  });

  it("the same manifest re-run is idempotent ('ok')", () => {
    const { ci } = setup();
    writeFileSync(ci, genMulti([A, B]).ci[0], "utf8");
    expect(planCiFile(ci, ...genMulti([B, A]).ci, CI_WORKFLOW_MARKER, false, true).kind).toBe("ok"); // manifest order is irrelevant
  });

  it("the same model still updates as 'stale' - an old pin or old non-ASCII text is not a different model", () => {
    const { ci } = setup();
    // A block as em 1.13.0 wrote it: older pin, an em dash in a job name.
    const old = gen("orders/orders.em", "1.13.0").ci[0].replace("rebuild status badge (advisory - publish", "rebuild status badge (advisory — publish");
    writeFileSync(ci, old, "utf8");
    const status = planCiFile(ci, ...gen("orders/orders.em", "1.14.0").ci, CI_WORKFLOW_MARKER, false);
    expect(status.kind).toBe("stale");
  });

  it("a block with no recognizable model (hand-edited) is treated as the same model, not refused", () => {
    const { ci } = setup();
    const edited = gen("orders/orders.em").ci[0].replace(/slice index "[^"]*" --check/, "slice index --check");
    writeFileSync(ci, edited, "utf8");
    expect(planCiFile(ci, ...gen("billing/billing.em").ci, CI_WORKFLOW_MARKER, false).kind).toBe("stale");
  });

  it("fileBlockModels / describeSetChange name what a --check should say about a stale set", () => {
    const prev = fileBlockModels(genMulti([A, B]).ci[0], CI_WORKFLOW_MARKER);
    const next = fileBlockModels(genMulti([B, C]).ci[0], CI_WORKFLOW_MARKER);
    expect(describeSetChange(prev, next)).toBe("no section for shipping/shipping.em; section for orders/orders.em is not in the manifest");
    expect(describeSetChange(prev, prev)).toBeNull();
  });
});

// ---- MIL-233: the multi-model generators ----

describe("multi-model workflow generation (MIL-233, #174)", () => {
  const models: CiModel[] = [
    { key: "fulfillment", path: "models/fulfillment/fulfillment.em" },
    { key: "checkout", path: "models/checkout/checkout.em" },
  ];
  const content = buildCiWorkflowFileMulti("system.yaml", models, "test", "1.14.0");
  const doc = parseYaml(content) as { jobs: Record<string, { if?: string; steps: Array<{ run?: string }> }> };

  it("emits per-model jobs for every model and shared glossary/skill-check once, in key order", () => {
    expect(Object.keys(doc.jobs)).toEqual([
      ...["checkout", "fulfillment"].flatMap((k) => ["validate", "api-check", "slice-index", "coverage", "ledger", "upgrade-check", "status-badge"].map((j) => `${j}-${k}`)),
      "codeowners-check",
      "system",
      "system-scope",
      "skill-check",
      "glossary",
    ]);
  });

  it("each model's jobs point at that model's own path; badge path is under the model directory; badge is push-only", () => {
    const run = (job: string) => doc.jobs[job].steps.map((s) => s.run ?? "").join("\n");
    expect(run("api-check-checkout")).toContain('npx @milehimikey/em@1.14.0 api check "models/checkout/checkout.em" --base "$base"');
    expect(doc.jobs["api-check-fulfillment"].if).toBe("github.event_name == 'pull_request'");
    expect(run("slice-index-checkout")).toContain('npx @milehimikey/em@1.14.0 slice index "models/checkout/checkout.em" --check');
    expect(run("coverage-fulfillment")).toContain('coverage "models/fulfillment/fulfillment.em" --tests "test" --strict');
    expect(run("ledger-checkout")).toContain('ledger "models/checkout/checkout.em" --from');
    expect(run("upgrade-check-fulfillment")).toContain('upgrade "models/fulfillment/fulfillment.em" --check');
    expect(run("status-badge-checkout")).toContain('-o "models/checkout/status-badge.svg"');
    expect(run("validate-checkout")).toContain('-- "models/checkout/*.em"');
    expect(doc.jobs["status-badge-checkout"].if).toBe("github.event_name == 'push'");
    expect(doc.jobs["validate-checkout"].if).toBe("github.event_name == 'pull_request'");
    for (const line of content.split("\n").filter((l) => l.includes("npx "))) expect(line).toContain("@milehimikey/em@1.14.0");
  });

  it("is a pure function of the model SET - manifest order does not matter, markers sit at column 0", () => {
    expect(buildCiWorkflowFileMulti("system.yaml", [...models].reverse(), "test", "1.14.0")).toBe(content);
    expect(content).toContain("\n# GENERATED:em-ci:start\n");
    expect(content).toContain("\n# GENERATED:em-ci:end\n");
    expect(content).toContain("`em ci init system.yaml`");
  });

  it("a model at the repo root validates '*.em' and writes status-badge.svg at the root", () => {
    const root = ciManagedBodyMulti([{ key: "model", path: "model.em" }], "test", "1.14.0");
    expect(root).toContain("-- '*.em')");
    expect(root).toContain('-o "status-badge.svg"');
  });

  it("em-conform.yml fans the one conform job over a matrix of model directories", () => {
    const conform = parseYaml(buildConformWorkflowFileMulti("system.yaml", models, "1.14.0")) as {
      jobs: { conform: { strategy: { "fail-fast": boolean; matrix: { model: string[] } }; env: { MODEL_DIR: string } } };
    };
    expect(conform.jobs.conform.strategy.matrix.model).toEqual(["models/checkout", "models/fulfillment"]);
    expect(conform.jobs.conform.env.MODEL_DIR).toBe("${{ matrix.model }}");
  });

  it("job ids are valid Actions ids; '~2' collision keys are sanitized deterministically", () => {
    const ids = ciJobIds(["orders", "orders~2", "orders-2", "a~3"]);
    expect(Object.fromEntries(ids)).toEqual({ "a~3": "a-3", orders: "orders", "orders-2": "orders-2", "orders~2": "orders-2-2" });
    // order of input never changes the mapping
    expect(Object.fromEntries(ciJobIds(["a~3", "orders~2", "orders-2", "orders"]))).toEqual(Object.fromEntries(ids));
    const body = ciManagedBodyMulti([{ key: "orders", path: "o/orders.em" }, { key: "orders~2", path: "p/orders.em" }], "test", "1.14.0");
    const jobs = Object.keys((parseYaml(`jobs:\n${body}`) as { jobs: object }).jobs);
    for (const j of jobs) expect(j).toMatch(/^[A-Za-z_][A-Za-z0-9_-]*$/);
    expect(new Set(jobs).size).toBe(jobs.length);
    expect(jobs).toContain("validate-orders-2");
  });
});

describe("ciModelsFromManifest (MIL-233)", () => {
  function repo(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-manifest-"));
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text, "utf8");
    }
    return dir;
  }
  const MANIFEST = 'systemSchemaVersion: "2.0"\nname: S\nmodels:\n  b:\n    source: models/b/b.em\n  a:\n    source: models/a/a.em\n';

  it("reads a manifest file or its directory; paths are repo-root relative, in manifest order", () => {
    const dir = repo({ "system.yaml": MANIFEST });
    try {
      const expected = [{ key: "b", path: "models/b/b.em" }, { key: "a", path: "models/a/a.em" }];
      for (const target of [join(dir, "system.yaml"), dir]) {
        const r = ciModelsFromManifest(target, dir);
        expect(r).toMatchObject({ ok: true, models: expected });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves sources relative to the manifest, not the working directory", () => {
    const dir = repo({ "estate/system.yaml": MANIFEST });
    try {
      const r = ciModelsFromManifest(join(dir, "estate"), dir);
      expect(r).toMatchObject({ ok: true, models: [{ key: "b", path: "estate/models/b/b.em" }, { key: "a", path: "estate/models/a/a.em" }] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses unreadable and invalid manifests, non-.em sources, sources outside the repo, and unsafe paths", () => {
    const dir = repo({
      "bad/system.yaml": "not: [a manifest",
      "json/system.yaml": 'systemSchemaVersion: "2.0"\nmodels:\n  a:\n    source: a.json\n',
      "out/system.yaml": 'systemSchemaVersion: "2.0"\nmodels:\n  a:\n    source: ../../outside/a.em\n',
      "unsafe/system.yaml": 'systemSchemaVersion: "2.0"\nmodels:\n  a:\n    source: "we$ird/a.em"\n',
    });
    try {
      const msg = (t: string) => {
        const r = ciModelsFromManifest(join(dir, t), dir);
        return r.ok ? "ok" : r.message;
      };
      expect(msg("missing")).toBe(`cannot read ${join(dir, "missing")}`);
      expect(msg("bad")).toContain("is not a valid system manifest");
      expect(msg("json")).toBe(`${join(dir, "json", "system.yaml")}: model "a" source a.json is not a .em file - the CI jobs run em against .em sources`);
      expect(msg("out")).toContain('model "a" source ../../outside/a.em is outside the repository root');
      expect(msg("unsafe")).toContain("path must not contain");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---- MIL-233: end to end through the CLI, and the committed example ----

describe("em ci init <system.yaml> (CLI, MIL-233)", () => {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
  const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const CLI = join(ROOT, "src", "cli.ts");
  const em = (args: string[], cwd: string) => {
    const r = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8" });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const MANIFEST = 'systemSchemaVersion: "2.0"\nname: S\nmodels:\n  checkout:\n    source: models/checkout/checkout.em\n  fulfillment:\n    source: models/fulfillment/fulfillment.em\n';
  let dir: string;
  const wf = (f: string) => join(dir, ".github", "workflows", f);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "em-ci-cli-"));
    writeFileSync(join(dir, "system.yaml"), MANIFEST, "utf8");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("installs one workflow pair for the whole system; re-running and --check are clean", () => {
    const r = em(["ci", "init", "system.yaml"], dir);
    expect(r.status).toBe(0);
    const ci = readFileSync(wf("em-ci.yml"), "utf8");
    expect(ci).toContain("slice-index-checkout:");
    expect(ci).toContain("slice-index-fulfillment:");
    expect(readFileSync(wf("em-conform.yml"), "utf8")).toContain('- "models/fulfillment"');
    expect(em(["ci", "init", ".", "--check"], dir)).toMatchObject({ status: 0 });
    const again = em(["ci", "init", "system.yaml"], dir);
    expect(again.stdout).toContain("already up to date");
    expect(readFileSync(wf("em-ci.yml"), "utf8")).toBe(ci);
  });

  it("a single-model argument against the multi-model block is refused before any write, --check says 'different models', --force narrows", () => {
    em(["ci", "init", "system.yaml"], dir);
    const before = [readFileSync(wf("em-ci.yml"), "utf8"), readFileSync(wf("em-conform.yml"), "utf8")];
    const refused = em(["ci", "init", "models/checkout/checkout.em"], dir);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "em-ci.yml covers 2 models (models/checkout/checkout.em, models/fulfillment/fulfillment.em) - re-run with the system manifest, or --force to narrow it to models/checkout/checkout.em",
    );
    expect([readFileSync(wf("em-ci.yml"), "utf8"), readFileSync(wf("em-conform.yml"), "utf8")]).toEqual(before);
    const check = em(["ci", "init", "models/checkout/checkout.em", "--check"], dir);
    expect(check.status).toBe(1);
    expect(check.stdout).toContain("different models:");
    expect(check.stdout).not.toContain("stale:");
    expect(em(["ci", "init", "models/checkout/checkout.em", "--force"], dir).status).toBe(0);
    expect(readFileSync(wf("em-ci.yml"), "utf8")).not.toContain("fulfillment");
  });

  it("--check reports a model added to / removed from the manifest as stale, naming it, without writing", () => {
    em(["ci", "init", "system.yaml"], dir);
    const before = readFileSync(wf("em-ci.yml"), "utf8");
    writeFileSync(join(dir, "system.yaml"), MANIFEST + "  shipping:\n    source: models/shipping/shipping.em\n", "utf8");
    const added = em(["ci", "init", "system.yaml", "--check"], dir);
    expect(added.status).toBe(1);
    expect(added.stdout).toContain("stale:");
    expect(added.stdout).toContain("(no section for models/shipping/shipping.em)");
    writeFileSync(join(dir, "system.yaml"), MANIFEST.replace(/  fulfillment:\n.*\n/, ""), "utf8");
    const removed = em(["ci", "init", "system.yaml", "--check"], dir);
    expect(removed.status).toBe(1);
    expect(removed.stdout).toContain("(section for models/fulfillment/fulfillment.em is not in the manifest)");
    expect(readFileSync(wf("em-ci.yml"), "utf8")).toBe(before);
    // ...and the manifest is authoritative: plain init regenerates (no refusal) for a subset.
    expect(em(["ci", "init", "system.yaml"], dir).status).toBe(0);
    expect(readFileSync(wf("em-ci.yml"), "utf8")).not.toContain("fulfillment");
  });

  it("a disjoint manifest is refused naming both sets; a bad manifest is a clean error", () => {
    em(["ci", "init", "models/old/old.em"], dir);
    const refused = em(["ci", "init", "system.yaml"], dir);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "was generated for models/old/old.em, not models/checkout/checkout.em, models/fulfillment/fulfillment.em - re-run with --force to replace it",
    );
    writeFileSync(join(dir, "system.yaml"), "not: [valid", "utf8");
    const bad = em(["ci", "init", "system.yaml"], dir);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("em ci init:");
  });
});

// ---- GH #616: end to end through the CLI, in a project whose code is in other repositories ----

describe("em ci init and code repositories (CLI, GH #616)", () => {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
  const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const CLI = join(ROOT, "src", "cli.ts");
  const VERSION = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
  const em = (args: string[], cwd: string) => {
    const r = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, EM_SKIP_VERSION_PIN: "1" } });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  /** A 1.24.0 fixture as the em under test would write it: only the version differs. */
  const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8").split("1.24.0").join(VERSION);
  const MAP = 'codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service}\npersonas:\n  Customer: {repo: shop-web}\n  Staff: {repo: shop-web}\n';
  const system = (repos: string) => `systemSchemaVersion: "2.1"\nname: Shop\nrepos:\n${repos}models:\n  shop: {source: shop/shop.em}\n`;
  const conformOf = (dir: string) => readFileSync(join(dir, ".github", "workflows", "em-conform.yml"), "utf8");
  const repositories = (dir: string) => [...conformOf(dir).matchAll(/^ {10}repository: (.+)$/gm)].map((m) => m[1]);

  let p: MultiRepoProject | null = null;
  let dir: string | null = null;
  afterEach(() => {
    if (p) rmTemp(p.base);
    if (dir) rmSync(dir, { recursive: true, force: true });
    p = null;
    dir = null;
  });

  it("a project with no `repos:` gets the 1.24.0 conformance workflow byte for byte: single-model form", () => {
    dir = mkdtempSync(join(tmpdir(), "em-ci-no-repos-"));
    // No manifest at all; a 2.0 manifest; a 2.1 manifest with no `repos:`; `repos:` but no code map.
    const manifests = [
      null,
      'systemSchemaVersion: "2.0"\nname: S\nmodels:\n  orders: {source: orders/orders.em}\n',
      'systemSchemaVersion: "2.1"\nname: S\nmodels:\n  orders: {source: orders/orders.em}\n',
      'systemSchemaVersion: "2.1"\nname: S\nrepos:\n  svc: {remote: "git@github.com:acme/svc.git"}\nmodels:\n  orders: {source: orders/orders.em}\n',
    ];
    for (const manifest of manifests) {
      rmSync(join(dir, ".github"), { recursive: true, force: true });
      rmSync(join(dir, "system.yaml"), { force: true });
      if (manifest !== null) writeFileSync(join(dir, "system.yaml"), manifest, "utf8");
      const r = em(["ci", "init", "orders/orders.em"], dir);
      expect(r.status, String(manifest)).toBe(0);
      expect(r.stderr, String(manifest)).toBe("");
      expect(conformOf(dir), String(manifest)).toBe(fixture("em-conform.single.yml"));
    }
  });

  it("a project with no `repos:` gets the 1.24.0 conformance workflow byte for byte: multi-model form", () => {
    dir = mkdtempSync(join(tmpdir(), "em-ci-no-repos-multi-"));
    const models = "models:\n  checkout:\n    source: models/checkout/checkout.em\n  fulfillment:\n    source: models/fulfillment/fulfillment.em\n";
    for (const head of ['systemSchemaVersion: "2.0"\nname: S\n', 'systemSchemaVersion: "2.1"\nname: S\nrepos:\n  svc: {remote: "git@github.com:acme/svc.git"}\n']) {
      rmSync(join(dir, ".github"), { recursive: true, force: true });
      writeFileSync(join(dir, "system.yaml"), head + models, "utf8");
      const r = em(["ci", "init", "system.yaml"], dir);
      expect(r.status, head).toBe(0);
      expect(r.stderr, head).toBe("");
      expect(conformOf(dir), head).toBe(fixture("em-conform.multi.yml"));
    }
  });

  it("checks out every repository the code map resolves to, from the model or from the manifest; --check is clean", () => {
    p = createMultiRepoProject(["shop-web", "shop-service", "never-placed"], MAP);
    const r = em(["ci", "init", "shop/shop.em"], p.modelRepo);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    // `never-placed` is declared under `repos:` and nothing lives in it.
    expect(repositories(p.modelRepo)).toEqual(["acme/shop-service", "acme/shop-web"]);
    expect(em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo)).toMatchObject({ status: 0 });
    expect(em(["ci", "init", "shop/shop.em"], p.modelRepo).stdout).toContain("em-conform.yml already up to date");

    rmSync(join(p.modelRepo, ".github"), { recursive: true });
    expect(em(["ci", "init", "system.yaml"], p.modelRepo).status).toBe(0);
    expect(repositories(p.modelRepo)).toEqual(["acme/shop-service", "acme/shop-web"]);
    expect(conformOf(p.modelRepo)).toContain('- "shop"');
    expect(em(["ci", "init", ".", "--check"], p.modelRepo)).toMatchObject({ status: 0 });
  });

  it("--check reports drift when the code map or `repos:` changes; a deferred repository is skipped", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    em(["ci", "init", "shop/shop.em"], p.modelRepo);
    const before = conformOf(p.modelRepo);

    // The code map stops placing anything in shop-web.
    p.setCodeMap('codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service}\npersonas:\n  Customer: {repo: shop-service}\n  Staff: {repo: shop-service}\n');
    const mapChanged = em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo);
    expect(mapChanged.status).toBe(1);
    expect(mapChanged.stdout).toContain("em-conform.yml");
    expect(mapChanged.stdout).toMatch(/stale: .*em-conform\.yml/);
    expect(mapChanged.stdout).toMatch(/ok: .*em-ci\.yml/);
    expect(conformOf(p.modelRepo)).toBe(before);

    // `repos:` marks shop-web as not built yet (GH #587).
    p.setCodeMap(MAP);
    expect(em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo).status).toBe(0);
    writeFileSync(
      join(p.modelRepo, "system.yaml"),
      system('  shop-web: {remote: "git@github.com:acme/shop-web.git", deferred: true}\n  shop-service: {remote: "git@github.com:acme/shop-service.git"}\n'),
    );
    expect(em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo).status).toBe(1);
    expect(em(["ci", "init", "shop/shop.em"], p.modelRepo).stdout).toMatch(/updated .*em-conform\.yml/);
    expect(repositories(p.modelRepo)).toEqual(["acme/shop-service"]);
    expect(conformOf(p.modelRepo)).not.toContain("shop-web");

    // A remote that moves is a different checkout.
    writeFileSync(join(p.modelRepo, "system.yaml"), system('  shop-web: {remote: "git@github.com:acme/shop-web.git", deferred: true}\n  shop-service: {remote: "https://github.com/other/shop-api"}\n'));
    expect(em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo).status).toBe(1);
    em(["ci", "init", "shop/shop.em"], p.modelRepo);
    expect(repositories(p.modelRepo)).toEqual(["other/shop-api"]);
  });

  it("a remote that is not on github.com: a warning, a commented placeholder, no guessed checkout", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    writeFileSync(
      join(p.modelRepo, "system.yaml"),
      system('  shop-web: {remote: "git@gitlab.example.com:acme/shop-web.git"}\n  shop-service: {remote: "git@github.com:acme/shop-service.git"}\n'),
    );
    const r = em(["ci", "init", "shop/shop.em"], p.modelRepo);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain(
      `warn: em ci init: repo "shop-web" (git@gitlab.example.com:acme/shop-web.git) is not on github.com - ${join(".github", "workflows", "em-conform.yml")} has a commented placeholder`,
    );
    expect(repositories(p.modelRepo)).toEqual(["acme/shop-service"]);
    expect(conformOf(p.modelRepo)).toContain('      # repo "shop-web" (git@gitlab.example.com:acme/shop-web.git) is not on github.com');
    expect(em(["ci", "init", "shop/shop.em", "--check"], p.modelRepo).status).toBe(0);
  });

  it("refuses, writing nothing, when the model's repositories cannot be worked out", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    writeFileSync(join(p.modelDir, "shop.em"), "this is not a model {");
    const r = em(["ci", "init", "shop/shop.em"], p.modelRepo);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("em ci init: cannot work out which repositories");
    expect(existsSync(join(p.modelRepo, ".github"))).toBe(false);
  });
});

// ---- GH #615: `em ci init --for-repo`, end to end through the CLI ----

describe("em ci init --for-repo (CLI, GH #615)", () => {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
  const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const CLI = join(ROOT, "src", "cli.ts");
  const em = (args: string[], cwd: string) => {
    const r = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, EM_SKIP_VERSION_PIN: "1" } });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const MAP = 'codeMapSchemaVersion: "1.0"\ndefault: {repo: shop-service, root: services/shop}\npersonas:\n  Customer: {repo: shop-web}\n  Staff: {repo: shop-web}\n';
  const system = (repos: string) => `systemSchemaVersion: "2.1"\nname: Shop\nrepos:\n${repos}models:\n  shop: {source: shop/shop.em}\n`;
  const workflowIn = (dir: string) => join(dir, ".github", "workflows", "em-bindings.yml");
  const setOrigin = (remote: string) => spawnSync("git", ["remote", "add", "origin", remote], { cwd: p!.modelRepo });

  let p: MultiRepoProject | null = null;
  afterEach(() => {
    if (p) rmTemp(p.base);
    p = null;
  });

  it("writes em-bindings.yml into the code repository's checkout, from the model or from the manifest; nothing in the model's repository", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    setOrigin("git@github.com:acme/shop-model.git");
    const r = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const path = workflowIn(p.repoDir("shop-service"));
    expect(r.stdout).toContain(`installed ${path}`);
    expect(r.stdout).toContain("commit it in shop-service");
    const content = readFileSync(path, "utf8");
    // The model repository's remote is its `origin`: system.yaml does not record it.
    expect(content).toContain("          repository: acme/shop-model\n");
    expect(content).toContain('models=("em-model/shop/shop.em")');
    expect(content).toContain('--repo "shop-service=shop-service" --only-repo "shop-service" --exit-code');
    expect(content).toContain('      - "services/shop/**"\n      - ".github/workflows/em-bindings.yml"\n');
    // Neither of the model repository's own workflows is written by this form.
    expect(existsSync(join(p.modelRepo, ".github"))).toBe(false);
    expect(existsSync(workflowIn(p.repoDir("shop-web")))).toBe(false);

    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--check"], p.modelRepo)).toMatchObject({ status: 0 });
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo).stdout).toContain("already up to date");
    // The manifest form names the same model, so the block is the same one.
    expect(em(["ci", "init", ".", "--for-repo", "shop-service", "--check"], p.modelRepo)).toMatchObject({ status: 0 });
    // shop-web's code is at its root: every pull request there runs the check.
    expect(em(["ci", "init", "system.yaml", "--for-repo", "shop-web"], p.modelRepo).status).toBe(0);
    expect(readFileSync(workflowIn(p.repoDir("shop-web")), "utf8")).toContain("on:\n  pull_request:\n  workflow_dispatch: {}\n");
  });

  it("refuses an unknown id, `self`, a deferred repository and one no model places code in; writes nothing", () => {
    p = createMultiRepoProject(["shop-web", "shop-service", "never-placed"], MAP);
    setOrigin("git@github.com:acme/shop-model.git");
    const refused = (id: string) => {
      const r = em(["ci", "init", "shop/shop.em", "--for-repo", id], p!.modelRepo);
      expect(r.status, id).toBe(1);
      expect(r.stdout, id).toBe("");
      return r.stderr;
    };
    expect(refused("mobile")).toContain('em ci init: --for-repo mobile: no repo "mobile" is declared under `repos:`');
    expect(refused("mobile")).toContain("(declared: shop-web, shop-service, never-placed)");
    expect(refused("self")).toContain("`self` is the model's own repository - run `em ci init` without --for-repo for it");
    expect(refused("never-placed")).toContain('no code map places an element in repo "never-placed"');
    writeFileSync(
      join(p.modelRepo, "system.yaml"),
      system('  shop-web: {remote: "git@github.com:acme/shop-web.git", deferred: true}\n  shop-service: {remote: "git@github.com:acme/shop-service.git"}\n'),
    );
    expect(refused("shop-web")).toContain('repo "shop-web" is marked `deferred: true`');
    for (const id of ["shop-web", "shop-service", "never-placed"]) expect(existsSync(join(p.repoDir(id), ".github")), id).toBe(false);
    // The two flags belong to this form only.
    const alone = em(["ci", "init", "shop/shop.em", "--out", "x.yml"], p.modelRepo);
    expect(alone.status).toBe(1);
    expect(alone.stderr).toContain("--out is only for --for-repo <id>");
    expect(existsSync(join(p.modelRepo, ".github"))).toBe(false);
  });

  it("the model repository's remote: `origin`, or --model-remote; neither is a refusal that names the flag", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    const none = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("has no usable `origin`) - pass --model-remote <remote>");
    expect(existsSync(join(p.repoDir("shop-service"), ".github"))).toBe(false);

    const flag = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--model-remote", "https://github.com/acme/models"], p.modelRepo);
    expect(flag.status).toBe(0);
    const path = workflowIn(p.repoDir("shop-service"));
    expect(readFileSync(path, "utf8")).toContain("          repository: acme/models\n");
    // The flag wins over `origin`, and a remote that moves is a stale block.
    setOrigin("git@github.com:acme/shop-model.git");
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--model-remote", "https://github.com/acme/models", "--check"], p.modelRepo).status).toBe(0);
    const stale = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--check"], p.modelRepo);
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain(`stale: ${path}`);
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo).stdout).toContain(`updated ${path}`);
    expect(readFileSync(path, "utf8")).toContain("          repository: acme/shop-model\n");
  });

  it("a model repository that is not on github.com: a warning and a commented placeholder", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    setOrigin("git@gitlab.example.com:acme/shop-model.git");
    const r = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    expect(r.status).toBe(0);
    const path = workflowIn(p.repoDir("shop-service"));
    expect(r.stderr).toContain(`warn: em ci init: the model's repository (git@gitlab.example.com:acme/shop-model.git) is not on github.com - ${path} has a commented placeholder`);
    const content = readFileSync(path, "utf8");
    expect(content).not.toMatch(/^ {10}repository:/m);
    expect(content).toContain("      # - name: Check out the model's repository");
  });

  it("--out writes the file elsewhere; with no checkout and no --out it refuses and says so", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    setOrigin("git@github.com:acme/shop-model.git");
    rmSync(p.repoDir("shop-service"), { recursive: true, force: true });
    const missing = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('em ci init: repo "shop-service" has no checkout here');
    expect(missing.stderr).toContain("or pass --out <path>");

    const out = join(p.base, "handover", "em-bindings.yml");
    const r = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--out", out], p.modelRepo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`installed ${out}`);
    expect(readFileSync(out, "utf8")).toContain('--only-repo "shop-service"');
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--out", out, "--check"], p.modelRepo).status).toBe(0);

    // A file generated for another repository is not this one gone stale.
    const other = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-web", "--out", out], p.modelRepo);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain(`${out} was generated for repo "shop-service", not "shop-web" - re-run with --force`);
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-web", "--out", out, "--check"], p.modelRepo).stdout).toContain("different repository:");
    expect(readFileSync(out, "utf8")).toContain('--only-repo "shop-service"');
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-web", "--out", out, "--force"], p.modelRepo).status).toBe(0);
    expect(readFileSync(out, "utf8")).toContain('--only-repo "shop-web"');
    // All of it is replaced: the header and the path filter were the other repository's.
    expect(readFileSync(out, "utf8")).toContain("--for-repo shop-web`");
    expect(readFileSync(out, "utf8")).not.toContain("shop-service");
  });

  it("keeps the jobs a repository added around the markers, and leaves a file without markers alone", () => {
    p = createMultiRepoProject(["shop-web", "shop-service"], MAP);
    setOrigin("git@github.com:acme/shop-model.git");
    em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    const path = workflowIn(p.repoDir("shop-service"));
    const own = "  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make lint\n";
    writeFileSync(path, readFileSync(path, "utf8") + own);
    const r = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--model-remote", "git@github.com:acme/moved.git"], p.modelRepo);
    expect(r.stdout).toContain(`updated ${path}`);
    expect(readFileSync(path, "utf8")).toContain("          repository: acme/moved\n");
    expect(readFileSync(path, "utf8").endsWith(own)).toBe(true);

    writeFileSync(path, "name: ours\n");
    const kept = em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service"], p.modelRepo);
    expect(kept.status).toBe(0);
    expect(kept.stdout).toContain("already exists — re-run with --force to overwrite");
    expect(readFileSync(path, "utf8")).toBe("name: ours\n");
    expect(em(["ci", "init", "shop/shop.em", "--for-repo", "shop-service", "--check"], p.modelRepo).stdout).toContain("can't verify:");
  });
});

describe("examples/multi-model workflows (MIL-233)", () => {
  const exampleDir = join(dirname(fileURLToPath(import.meta.url)), "..", "examples", "multi-model");
  const manifest = ciModelsFromManifest(exampleDir, exampleDir);
  if (!manifest.ok) throw new Error(manifest.message);

  it("the committed workflows are exactly what `em ci init system.yaml` generates (at the pin they carry)", () => {
    const ciFile = readFileSync(join(exampleDir, ".github", "workflows", "em-ci.yml"), "utf8");
    const pin = /npx @milehimikey\/em@(\S+) /.exec(ciFile)![1];
    expect(ciFile).toBe(buildCiWorkflowFileMulti("system.yaml", manifest.models, "test", pin));
    expect(readFileSync(join(exampleDir, ".github", "workflows", "em-conform.yml"), "utf8")).toBe(
      buildConformWorkflowFileMulti("system.yaml", manifest.models, pin),
    );
    expect(existsSync(join(exampleDir, ".github", "workflows", "em-ci.yml"))).toBe(true);
  });

  it("covers both models of the example", () => {
    const ciFile = readFileSync(join(exampleDir, ".github", "workflows", "em-ci.yml"), "utf8");
    expect(managedBlockModels(CI_WORKFLOW_MARKER, ciFile)).toEqual(["models/checkout/checkout.em", "models/fulfillment/fulfillment.em"]);
  });
});

// ---- MIL-231: plugin-aware skill-check job, conform workflow, codeowners-check ----

describe("plugin-aware presets (MIL-231)", () => {
  const SKILL_JOB_STEP = "npx @milehimikey/em@1.14.0 skill check --ci";
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
  const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const CLI = join(ROOT, "src", "cli.ts");

  it("the skill-check job runs `skill check --ci` for a vendored bundle OR a pinned plugin, and registers the pinned plugin first", () => {
    for (const content of [
      buildCiWorkflowFile("orders/orders.em", "test", "1.14.0"),
      buildCiWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "test", "1.14.0"),
    ]) {
      const doc = parseYaml(content) as { jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }> };
      const steps = doc.jobs["skill-check"].steps;
      const check = steps.find((s) => s.name === "Check the em skills match installed em")!.run!;
      expect(check).toContain("[ -d .claude/skills/event-modeling ]");
      expect(check).toContain(".claude/settings.json");
      expect(check).toContain(SKILL_JOB_STEP);
      const register = steps.find((s) => s.name === "Register the pinned em plugin")!.run!;
      expect(register).toContain("claude plugin marketplace add milehimikey/em@v1.14.0 --scope project");
      expect(register).toContain("claude plugin install em@em-1-14-0 --scope project");
    }
  });

  it("the conform workflow uses the plugin when declared, the vendored bundle otherwise", () => {
    const plugin = conformManagedBody("orders/orders.em", "1.14.0", true);
    expect(plugin).toContain(
      "claude plugin marketplace add milehimikey/em@v1.14.0 --scope project && claude plugin install em@em-1-14-0 --scope project",
    );
    expect(plugin).toContain('claude -p "/em:conform"');
    expect(plugin).not.toContain("em skill install");
    expect(plugin).not.toContain("/event-modeling");
    const vendored = conformManagedBody("orders/orders.em", "1.14.0");
    expect(vendored).toContain("em skill install --force");
    expect(vendored).toContain('claude -p "/event-modeling conform"');
    expect(vendored).not.toContain("claude plugin");
    expect(conformManagedBody("orders/orders.em", "1.14.0", false)).toBe(vendored);
    // multi-model: same swap inside the matrix job
    expect(conformManagedBodyMulti(SYSTEM_MODELS, "1.14.0", true)).toContain('claude -p "/em:conform"');
    expect(conformManagedBodyMulti(SYSTEM_MODELS, "1.14.0")).toContain('claude -p "/event-modeling conform"');
  });

  it("the multi-model block carries one codeowners-check job; the single-model block has none", () => {
    const multi = parseYaml(buildCiWorkflowFileMulti("system.yaml", SYSTEM_MODELS, "test", "1.14.0")) as {
      jobs: Record<string, { if: string; steps: Array<{ run?: string }> }>;
    };
    expect(Object.keys(multi.jobs).filter((j) => j.startsWith("codeowners-check"))).toEqual(["codeowners-check"]);
    expect(multi.jobs["codeowners-check"].if).toBe("github.event_name == 'pull_request'");
    expect(multi.jobs["codeowners-check"].steps.map((s) => s.run ?? "").join("\n")).toContain(
      "npx @milehimikey/em@1.14.0 system codeowners --check .",
    );
    const run = (j: string) => multi.jobs[j].steps.map((s) => s.run ?? "").join("\n");
    expect(run("system")).toContain("npx @milehimikey/em@1.14.0 system .");
    expect(run("system-scope")).toContain('npx @milehimikey/em@1.14.0 system scope --base "$base"');
    expect(multi.jobs["system-scope"].if).toBe("github.event_name == 'pull_request'");
    expect(Object.keys(multi.jobs).slice(-5, -2)).toEqual(["codeowners-check", "system", "system-scope"]);
    const single = buildCiWorkflowFile("orders/orders.em", "test", "1.14.0");
    for (const j of ["codeowners", "system scope", " system ."]) expect(single).not.toContain(j);
  });

  it("`em ci init` generates the plugin conform workflow in a repo that pins the plugin, the vendored one otherwise", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-ci-plugin-"));
    try {
      writeFileSync(join(dir, "model.em"), 'model "M"\n', "utf8");
      const vendored = spawnSync(process.execPath, [TSX, CLI, "ci", "init", "model.em"], { cwd: dir, encoding: "utf8" });
      expect(vendored.status).toBe(0);
      expect(readFileSync(join(dir, ".github/workflows/em-conform.yml"), "utf8")).toContain('claude -p "/event-modeling conform"');
      rmSync(join(dir, ".github"), { recursive: true });

      mkdirSync(join(dir, ".claude"), { recursive: true });
      writeFileSync(
        join(dir, ".claude/settings.json"),
        JSON.stringify({ extraKnownMarketplaces: { "em-1-13-1": { source: { source: "github", repo: "milehimikey/em", ref: "v1.13.1" } } } }),
      );
      const plugin = spawnSync(process.execPath, [TSX, CLI, "ci", "init", "model.em"], { cwd: dir, encoding: "utf8" });
      expect(plugin.status).toBe(0);
      const conform = readFileSync(join(dir, ".github/workflows/em-conform.yml"), "utf8");
      expect(conform).toContain('claude -p "/em:conform"');
      expect(conform).toContain("claude plugin install em@em-");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
