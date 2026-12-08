// SPDX-License-Identifier: MIT
// End-to-end coverage for the MCP server (src/mcp/server.ts, MIL-21): exercises createServer()
// directly over the SDK's in-memory transport with a real MCP Client — no child process, no
// stdio — so every tool's request/response shape is checked exactly as an MCP client would see
// it. CLI-level coverage of `em mcp` (that the subcommand exists and is wired) lives in
// test/cli.test.ts; the stdio entry point itself (src/mcp/main.ts) is a 3-line wrapper with
// nothing of its own to unit-test.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gitInitQuiet } from "./helpers/gitInitQuiet.js";
import { rmTemp } from "./helpers/rmTemp.js";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "../src/mcp/server.js";
import { readContract } from "../src/cli/contract.js";
import { LOOP_FIXTURE } from "./helpers/loopFixture.js";
import { writeInvariantFixture } from "./helpers/invariantFixture.js";
import { makeMultiModelRepo } from "./helpers/multiModelRepo.js";
import { LENDING_ENGAGEMENT_KEYS, writeLendingFixture } from "./helpers/engagementFixture.js";

// CLI-spawning file (the byte-identity assertions below): a cold CI runner takes ~5–6 s per
// spawn and vitest's default is 5 s (briefing §5, MIL-205 pattern).
vi.setConfig({ testTimeout: 20_000 });

// Spawns the real CLI (via tsx), same helper shape as test/cli.test.ts's `em()` — used here only
// for the byte-identity assertions (MCP tool result === `em <cmd> --json`/stdout for the same
// inputs), not for every test, so the MCP-vs-CLI parity claim is checked against the actual
// commander wiring, not just against the same builder function called twice.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(ROOT, "src", "cli.ts");
function em(args: string[], cwd: string) {
  const res = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

const git = (args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) =>
  spawnSync("git", ["-c", "user.email=t@t.test", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", env });

// Same fixtures shape as test/cli.test.ts's CLEAN/WITH_ERROR/WITH_ISSUE/etc — kept local and
// MCP-specific rather than imported, since cli.test.ts's constants aren't exported.
const CLEAN = `slice "Place" {
  ui Checkout @Customer
  command Place Order issue "who validates the discount code?"
  event Order Placed @Order public
}
slice "Open Orders" {
  view Open Orders public from "Order Placed" divergence "tracking token covers idempotency"
  ui Order List @Customer
}
`;

// Error: view sourced from an event that doesn't exist.
const WITH_ERROR = `slice "Read" {
  view Open Orders from "No Such Event"
}
`;

// export_slice scoping fixture: one genuinely complete slice ("Good") and a second, unrelated
// slice ("Bad") with its own real error — export_slice on "good" must not refuse.
const SCOPED_ERROR = `slice "Good" {
  ui Screen @Customer
  command Do Thing
  event Thing Done
}
slice "Bad" {
  view Broken View from "No Such Event"
}
`;

let dir: string;
let brokenDocDir: string;
let reviewedDocDir: string;
let implementedDocDir: string;
let continuationDir: string;
let modelVersionDir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "em-mcp-"));
  writeFileSync(join(dir, "clean.em"), CLEAN);
  writeFileSync(join(dir, "error.em"), WITH_ERROR);
  writeFileSync(join(dir, "scoped-error.em"), SCOPED_ERROR);
  writeFileSync(join(dir, "loop.em"), LOOP_FIXTURE);

  mkdirSync(join(dir, "slices"), { recursive: true });
  writeFileSync(
    join(dir, "slices", "ready-slice.md"),
    "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n---\n" +
      "## Invariants / Business Rules\n- **INV-1:** cited\n- **INV-2:** not cited\n\n## Open Questions\n- [x] resolved\n",
  );

  mkdirSync(join(dir, "tests"), { recursive: true });
  writeFileSync(join(dir, "tests", "ready-slice.test.ts"), `it("enforces INV-1", () => {});\n`);
  // Genuinely complete (ui -> command -> event -> view -> ui), so this slice's own
  // both-ends-of-a-flow diagnostics stay silent — same fixture shape as
  // test/cli.test.ts's "em validate --slice-ready" suite.
  writeFileSync(
    join(dir, "ready.em"),
    `slice "Ready Slice" {\n  ui Screen @Customer\n  command Do Thing note "slices/ready-slice.md"\n  event Thing Done\n}\nslice "Read Model" {\n  view Thing List from "Thing Done"\n  ui List Screen @Customer\n}\n`,
  );

  // PR #116 review finding 2 (MCP parity): a doc that's bound but has no usable frontmatter —
  // the status tool should surface the join warning in its `diagnostics` field, same as the CLI.
  // Own directory (not `dir`'s shared `slices/`): MIL-183's orphaned-slice-doc check is
  // model-scoped, so a usable-frontmatter doc from an unrelated fixture sharing that directory
  // (e.g. `ready-slice.md`) would otherwise be flagged as orphaned relative to THIS one-slice
  // model — a real (if edge-case) consequence of the documented "one directory per model"
  // convention (docs/cli.md, "Multi-model projects"), not something this fixture should exercise.
  brokenDocDir = join(dir, "broken-doc-model");
  mkdirSync(join(brokenDocDir, "slices"), { recursive: true });
  writeFileSync(join(brokenDocDir, "slices", "broken.md"), "# Slice: Broken\nNo frontmatter fence at all.\n");
  writeFileSync(join(brokenDocDir, "status-broken-doc.em"), 'slice "Broken" {\n  ui Broken Screen @Customer note "slices/broken.md"\n}\n');

  // MIL-218 (model_version_show tool) fixture — own directory, since it grows its own
  // model-versions/ manifest and must not affect any other fixture's status/export doc.
  modelVersionDir = join(dir, "model-version-model");
  mkdirSync(modelVersionDir, { recursive: true });
  writeFileSync(join(modelVersionDir, "mv.em"), 'slice "Place Order" {\n  command Place Order\n  event Order Placed\n}\n');
  // `em model version bump` refuses without a state file — minimal hand-built one, same
  // shape conformDir's own fixture below uses.
  writeFileSync(
    join(modelVersionDir, ".event-modeling.md"),
    "# Event Modeling Progress — Model Version Fixture\n\n" +
      "- **Model file:** `mv.em`\n" +
      "- **Current phase:** discover\n" +
      "- **Current step:** 1\n" +
      "- **Last updated:** 2026-09-08\n" +
      "- **Last conformance:** never\n" +
      "- **Last stakeholder review:** never\n",
  );

  // MIL-201 parity fixture: a slice doc carrying `reviewedBy:`/`reviewedOn:`, so export's new
  // doc-join fields are actually populated (not just null) in the byte-identity assertion below.
  // Own directory, same reason brokenDocDir has one.
  reviewedDocDir = join(dir, "reviewed-model");
  mkdirSync(join(reviewedDocDir, "slices"), { recursive: true });
  writeFileSync(
    join(reviewedDocDir, "slices", "reviewed-slice.md"),
    "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: reviewed\nversion: 1\n" +
      "reviewedBy: Sam Okafor\nreviewedOn: 2026-09-05\n---\n# Slice: Reviewed Slice\n",
  );
  writeFileSync(
    join(reviewedDocDir, "reviewed.em"),
    'slice "Reviewed Slice" {\n  ui Screen @Customer\n  command Do Thing note "slices/reviewed-slice.md"\n  event Thing Done\n}\n' +
      'slice "Read Model" {\n  view Thing List from "Thing Done"\n  ui List Screen @Customer\n}\n',
  );

  // MIL-207 fixture: an `implemented` doc — the default in-scope status — kept in its own
  // directory/model rather than added to `ready.em` (whose "Ready Slice"/"Read Model" pair and
  // slice-count assertions are shared by many tests above and shouldn't shift). Used to check
  // that a missing testsDir is still an error once something is actually in scope.
  implementedDocDir = join(dir, "implemented-model");
  mkdirSync(join(implementedDocDir, "slices"), { recursive: true });
  writeFileSync(
    join(implementedDocDir, "slices", "implemented-slice.md"),
    "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: implemented\nversion: 1\nimplementedIn: PR#1\n---\n" +
      "## Invariants / Business Rules\n- **INV-IMPL-1:** cited\n",
  );
  writeFileSync(
    join(implementedDocDir, "implemented.em"),
    'slice "Implemented Slice" {\n  ui Screen @Customer\n  command Do Thing note "slices/implemented-slice.md"\n  event Thing Done\n}\n',
  );

  // MIL-208 fixture: an originating view slice with its own doc, plus a later `again` instance
  // that has NO doc of its own — export_slice on the again-key must return the originating
  // doc byte-identical, with `continuationOf` naming it.
  continuationDir = join(dir, "continuation-model");
  mkdirSync(join(continuationDir, "slices"), { recursive: true });
  writeFileSync(
    join(continuationDir, "slices", "browse-widgets.md"),
    "---\nschemaVersion: 1\npattern: state-view\nswimlane: order\nstatus: ready-to-implement\nversion: 1\n---\n" +
      "## Scenarios\n- lists widgets\n## Invariants / Business Rules\n- **INV-W-1:** list excludes retired widgets\n",
  );
  writeFileSync(
    join(continuationDir, "continuation.em"),
    'slice "Make Widget" {\n  command Make Widget\n  event Widget Made\n}\n' +
      'slice "Browse Widgets" {\n  view Widget List from "Widget Made" note "slices/browse-widgets.md"\n  ui Widget List Screen @Customer\n}\n' +
      'slice "Retire Widget" {\n  command Retire Widget\n  event Widget Retired\n}\n' +
      'slice "Widget List Shows Retirement" {\n  view Widget List again from "Widget Retired"\n}\n',
  );

  // Two-file `diff` tool fixture: clean2 adds one slice on top of CLEAN.
  writeFileSync(join(dir, "clean2.em"), CLEAN + `slice "Ship" {\n  command Ship Order\n  event Order Shipped\n}\n`);

  // `glossary` tool fixture: "total" is Money in one model, number in the other — a
  // field-type-conflict, same shape as docs/cli.md's own example.
  writeFileSync(join(dir, "glossary-a.em"), `slice "A" {\n  command Do Thing { total: Money }\n  event Thing Done\n}\n`);
  writeFileSync(join(dir, "glossary-b.em"), `slice "B" {\n  command Other Thing { total: number }\n  event Other Done\n}\n`);

  // `query` tool ambiguous-name fixture: the same display name declared twice, in two slices.
  writeFileSync(join(dir, "ambiguous.em"), 'slice "A" {\n  ui Screen @Customer\n}\nslice "B" {\n  ui Screen @Customer\n}\n');
});
afterAll(() => rmTemp(dir));

// `diff` (git-revision form) + `changelog` tool fixture: one small git repo, two commits plus a
// working-tree edit on top, so `--from`/`--to`/no-args all have something real to walk.
const HISTORY_INTRO = `slice "Place" {\n  command Place Order\n  event Order Placed\n}\n`;
const HISTORY_ADD_SHIP = HISTORY_INTRO + `slice "Ship" {\n  command Ship Order\n  event Order Shipped\n}\n`;
const HISTORY_ADD_CANCEL = HISTORY_ADD_SHIP + `slice "Cancel" {\n  command Cancel Order\n  event Order Canceled\n}\n`;

let historyRepo: string;
beforeAll(() => {
  historyRepo = mkdtempSync(join(tmpdir(), "em-mcp-history-"));
  gitInitQuiet(historyRepo, "-b", "main");
  writeFileSync(join(historyRepo, "model.em"), HISTORY_INTRO);
  git(["add", "model.em"], historyRepo);
  git(["commit", "-qm", "introduce order placement"], historyRepo);
  writeFileSync(join(historyRepo, "model.em"), HISTORY_ADD_SHIP);
  git(["add", "model.em"], historyRepo);
  git(["commit", "-qm", "add shipping slice"], historyRepo);
  // Working-tree edit on top of the last commit — nothing committed — so `--from HEAD` (no
  // `--to`) has a real, uncommitted difference to report.
  writeFileSync(join(historyRepo, "model.em"), HISTORY_ADD_CANCEL);
});
afterAll(() => rmTemp(historyRepo));

// `conform_scope` tool fixture: a model with one doc-bound, `implementedIn`-carrying slice, a
// hand-written state file recording `Last conformance:`, and a separate target-codebase git repo
// with a matching changed path — same shape as test/cli.test.ts's "em conform-scope" suite.
let conformDir: string;
let conformTargetRepo: string;
let conformBaseRev: string;
beforeAll(() => {
  conformDir = mkdtempSync(join(tmpdir(), "em-mcp-conform-"));
  writeFileSync(
    join(conformDir, "model.em"),
    `slice "Place Order" {\n  ui Checkout @Customer\n  command Place Order note "slices/place-order.md"\n  event Order Placed\n}\n`,
  );
  mkdirSync(join(conformDir, "slices"), { recursive: true });
  writeFileSync(
    join(conformDir, "slices", "place-order.md"),
    "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: implemented\nversion: 1\nimplementedIn: src/checkout\n---\n## Intent\n",
  );

  conformTargetRepo = mkdtempSync(join(tmpdir(), "em-mcp-conform-target-"));
  gitInitQuiet(conformTargetRepo, "-b", "main");
  mkdirSync(join(conformTargetRepo, "src", "checkout"), { recursive: true });
  writeFileSync(join(conformTargetRepo, "src", "checkout", "Handler.kt"), "class Handler\n");
  git(["add", "."], conformTargetRepo);
  git(["commit", "-qm", "initial"], conformTargetRepo);
  conformBaseRev = git(["rev-parse", "HEAD"], conformTargetRepo).stdout.trim();

  writeFileSync(join(conformTargetRepo, "src", "checkout", "Handler.kt"), "class Handler2\n");
  git(["add", "."], conformTargetRepo);
  git(["commit", "-qm", "tweak checkout handler"], conformTargetRepo);

  writeFileSync(
    join(conformDir, ".event-modeling.md"),
    "# Event Modeling Progress — Checkout\n\n" +
      "- **Model file:** `model.em`\n" +
      "- **Current phase:** conform\n" +
      "- **Current step:** 1\n" +
      "- **Last updated:** 2026-08-01\n" +
      `- **Last conformance:** 2026-08-01 @ ${conformBaseRev} — report: conformance/2026-08-01-report.md\n` +
      "- **Last stakeholder review:** never\n",
  );
});
afterAll(() => {
  rmTemp(conformDir);
  rmTemp(conformTargetRepo);
});

/** Connect a fresh server/client pair over the SDK's in-memory transport — the recommended way
 *  to test an MCP server end-to-end without a child process (per the SDK's own docs). */
async function connectedClient(): Promise<{ client: Client; close: () => Promise<void> }> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  const client = new Client({ name: "em-mcp-test-client", version: "0.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

async function callJson(client: Client, name: string, args: Record<string, unknown> = {}): Promise<{ result: CallToolResult; doc: any }> {
  const result = (await client.callTool({ name, arguments: args })) as unknown as CallToolResult;
  const text = (result.content?.[0] as { type: "text"; text: string } | undefined)?.text ?? "";
  return { result, doc: result.isError ? undefined : JSON.parse(text) };
}

let client: Client;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ client, close } = await connectedClient());
});
afterAll(async () => {
  await close();
});

describe("MCP server identity", () => {
  it("names itself \"em\" at the installed package version", async () => {
    // getServerVersion() is populated once the initialize handshake (part of client.connect())
    // completes.
    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: SERVER_VERSION });
  });
});

describe("tools/list", () => {
  it("exposes exactly the documented tools (GH #240 adds engagement_foundation; GH #449 adds conform_bindings_check; GH #454 adds engagement_brief)", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "api_check",
        "api_surface",
        "changelog",
        "conform_bindings_check",
        "conform_findings_check",
        "conform_scope",
        "contract",
        "coverage",
        "diff",
        "discover_triage_check",
        "engagement_brief",
        "engagement_foundation",
      "engagement_plan",
        "engagement_status",
        "export_model",
        "export_slice",
        "freshness",
        "glossary",
        "list_markers",
        "metrics",
        "model_version_show",
        "query",
        "slice_ready",
        "slice_sync",
        "system",
        "system_codeowners",
        "system_scope",
        "status",
        "upgrade",
        "validate",
      ].sort(),
    );
    // Every tool carries a non-empty description an agent can route on.
    for (const t of tools) expect(t.description?.length ?? 0).toBeGreaterThan(20);
  });
});

describe("validate tool", () => {
  it("happy path: a clean model reports ok:true with no diagnostics", async () => {
    const { doc } = await callJson(client, "validate", { file: join(dir, "clean.em") });
    expect(doc.ok).toBe(true);
    expect(doc.summary.errors).toBe(0);
  });

  it("an errored model still returns the diagnostics document, not a tool error", async () => {
    const { result, doc } = await callJson(client, "validate", { file: join(dir, "error.em") });
    expect(result.isError).toBeFalsy();
    expect(doc.ok).toBe(false);
    expect(doc.summary.errors).toBeGreaterThan(0);
    expect(doc.diagnostics.length).toBeGreaterThan(0);
    expect(doc.diagnostics[0]).toHaveProperty("usageCategory");
  });

  it("multi-model key collision (MIL-193): ~2-suffixed keys, byte-identical to the CLI", async () => {
    writeFileSync(join(dir, "same-a.em"), 'model "Shared Name"\nslice "Alpha" {\n  command Do A\n  event A Done\n}\n');
    writeFileSync(join(dir, "same-b.em"), 'model "Shared Name"\nslice "Beta" {\n  command Do B\n  event B Done\n}\n');
    const files = [join(dir, "same-a.em"), join(dir, "same-b.em")];
    const { result, doc } = await callJson(client, "query", { files, verb: "slices" });
    expect(doc.results.map((r: { ref: string }) => r.ref)).toEqual(["shared-name:alpha", "shared-name~2:beta"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "slices", ...files, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stderr).toContain('duplicate model key "shared-name"');
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("shape: true is byte-identical to `em validate --shape --json`; waiveFile baselines; waiveFile alone is an error (GH #282)", async () => {
    const crud = join(dir, "crud-shape.em");
    writeFileSync(
      crud,
      ["Create", "Rename", "Retire"].map((n) => `slice "${n} Class" {\n  command ${n} Class\n  event Class ${n}d @Catalog\n}\n`).join("") +
        'slice "Class List" {\n  view Class List from "Class Created", "Class Renamed", "Class Retired"\n  ui Class Screen\n}\n' +
        'slice "Set Price" {\n  command Set Price\n  event Price Set @Pricing\n}\n',
    );
    const { result } = await callJson(client, "validate", { file: crud, shape: true });
    expect((result.content[0] as { text: string }).text + "\n").toBe(em(["validate", crud, "--shape", "--json"], dir).stdout);
    const doc = JSON.parse((result.content[0] as { text: string }).text);
    expect(doc.shapeSchemaVersion).toBe("1.1");
    expect(doc.summary.findings).toBe(1);
    const waive = join(dir, "shape.waive");
    writeFileSync(waive, "create-class\nrename-class\nretire-class\n");
    const waived = await callJson(client, "validate", { file: crud, shape: true, waiveFile: waive });
    expect(waived.doc.summary).toMatchObject({ findings: 0, waived: 1 });
    expect((await callJson(client, "validate", { file: crud, waiveFile: waive })).result.isError).toBe(true);
  });

  it("reads the accepted bullets of the state file beside the model, byte-identical to the CLI (GH #595)", async () => {
    const sub = join(dir, "accepted-model");
    mkdirSync(sub, { recursive: true });
    const crud = join(sub, "crud.em");
    writeFileSync(
      crud,
      ["Create", "Rename", "Retire"].map((n) => `slice "${n} Class" {\n  command ${n} Class\n  event Class ${n}d @Catalog\n}\n`).join("") +
        'slice "Class List" {\n  view Class List from "Class Created", "Class Renamed", "Class Retired"\n  ui Class Screen\n}\n' +
        'slice "Set Price" {\n  command Set Price\n  event Price Set @Pricing\n}\n',
    );
    writeFileSync(
      join(sub, ".event-modeling.md"),
      "- **Model file:** `crud.em`\n\n## Decisions log\n" +
        "- 2026-10-18: shape-accepted: timeline-entity-clustered create-class rename-class retire-class — one entity\n" +
        "- 2026-10-18: accepted: retry-slice-of set-price — stale\n",
    );
    const text = async (tool: string, args: Record<string, unknown>) => ((await callJson(client, tool, args)).result.content[0] as { text: string }).text;
    const plain = await text("validate", { file: crud });
    expect(plain + "\n").toBe(em(["validate", crud, "--json"], dir).stdout);
    expect(JSON.parse(plain).summary).toMatchObject({ accepted: 1 });
    expect(JSON.parse(plain).accepted.map((a: { code: string; accepted: boolean }) => [a.code, a.accepted])).toEqual([["timeline-entity-clustered", true]]);
    expect(JSON.parse(plain).acceptedNotes.map((n: { kind: string }) => n.kind)).toEqual(["stale"]);
    const shape = await text("validate", { file: crud, shape: true });
    expect(shape + "\n").toBe(em(["validate", crud, "--shape", "--json"], dir).stdout);
    expect(JSON.parse(shape)).toMatchObject({ clean: true, summary: { findings: 0, accepted: 1 } });
    const ready = await text("slice_ready", { file: crud, sliceKey: "create-class" });
    expect(ready + "\n").toBe(em(["validate", crud, "--slice-ready", "create-class", "--json"], dir).stdout);
    expect(JSON.parse(ready).accepted.map((a: { code: string }) => a.code)).toEqual(["timeline-entity-clustered"]);
    expect(JSON.parse(ready).diagnostics.map((d: { code: string }) => d.code)).not.toContain("timeline-entity-clustered");
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "validate", { file: join(dir, "no-such-file.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });

  it("a parse error is a tool error", async () => {
    const badFile = join(dir, "bad-parse.em");
    writeFileSync(badFile, "this is not valid em syntax {{{");
    const { result } = await callJson(client, "validate", { file: badFile });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("parse error");
  });
});

describe("slice_ready tool", () => {
  it("happy path: a bound, ready, fully-checked doc reports ready:true with all gates passing", async () => {
    const { doc } = await callJson(client, "slice_ready", { file: join(dir, "ready.em"), sliceKey: "ready-slice" });
    expect(doc.validateSliceReadySchemaVersion).toBeDefined();
    expect(doc.sliceKey).toBe("ready-slice");
    expect(doc.gates).toEqual({
      docBound: true,
      frontmatterUsable: true,
      statusReady: true,
      noUncheckedOpenQuestions: true,
      ratified: true,
      contractCurrent: true,
    });
    expect(doc.ready).toBe(true);
    expect(doc.diagnostics).toEqual([]);
  });

  it("GH #256: requireRatifiedHash flips the verdict for a ready doc with no ratifiedHash — same strict mode as the CLI flag; gates unchanged", async () => {
    const { doc } = await callJson(client, "slice_ready", { file: join(dir, "ready.em"), sliceKey: "ready-slice", requireRatifiedHash: true });
    expect(doc.ready).toBe(false);
    expect(doc.gates.ratified).toBe(true);
    expect(doc.diagnostics.map((d: { code: string }) => d.code)).toEqual(["slice-ready-missing-ratified-hash"]);
  });

  it("GH #259: the roster param is honoured — a ratifiedBy off the roster is ratified-by-not-in-roster (same as the CLI --roster); absent roster = unchanged", async () => {
    const roster = join(dir, "mcp-ratifiers.yaml");
    writeFileSync(roster, 'rosterSchemaVersion: "1.0"\nratifiers:\n  - name: Someone Else\n');
    const { doc } = await callJson(client, "slice_ready", { file: join(dir, "ready.em"), sliceKey: "ready-slice", roster });
    expect(doc.ready).toBe(false);
    expect(doc.diagnostics.map((d: { code: string }) => d.code)).toEqual(["ratified-by-not-in-roster"]);
    expect(doc.diagnostics[0].refs).toEqual(["ready-slice"]);
    writeFileSync(roster, 'rosterSchemaVersion: "1.0"\nratifiers:\n  - name: Alex Rivera\n');
    expect((await callJson(client, "slice_ready", { file: join(dir, "ready.em"), sliceKey: "ready-slice", roster })).doc.ready).toBe(true);
  });

  it("verdict shape for an unknown slice key: gates null, ready false, not a tool error", async () => {
    const { result, doc } = await callJson(client, "slice_ready", { file: join(dir, "ready.em"), sliceKey: "no-such-key" });
    expect(result.isError).toBeFalsy();
    expect(doc.gates).toBeNull();
    expect(doc.ready).toBe(false);
    expect(doc.diagnostics.length).toBeGreaterThan(0);
    expect(doc.diagnostics[0].code).toBe("slice-ready-unknown-slice");
  });
});

// MIL-238: the API-first gate rides the same validateSliceReady/computeSliceReadyGates calls in
// both surfaces — byte-identical `--slice-ready --json` before and after `em api generate`, and
// `em status --json` with `publicSlicesUnconfirmed`.
describe("API-first gate parity (MIL-238)", () => {
  let apiDir: string;
  const MODEL =
    'model "Shop"\nslice "Place Order" {\n  ui Checkout @Customer\n  command Place Order public { orderId: uuid } note "slices/place-order.md"\n  event Order Placed\n}\n';
  beforeAll(() => {
    apiDir = mkdtempSync(join(tmpdir(), "em-mcp-api-first-"));
    mkdirSync(join(apiDir, "slices"), { recursive: true });
    writeFileSync(join(apiDir, "shop.em"), MODEL);
    writeFileSync(
      join(apiDir, "slices", "place-order.md"),
      "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n---\nbody\n",
    );
  });
  afterAll(() => rmTemp(apiDir));

  it("slice_ready is byte-identical to the CLI with the contract missing, then current", async () => {
    const file = join(apiDir, "shop.em");
    const before = await callJson(client, "slice_ready", { file, sliceKey: "place-order" });
    expect(before.doc.ready).toBe(false);
    expect(before.doc.gates.contractCurrent).toBe(false);
    expect(before.doc.diagnostics.map((d: { code: string }) => d.code)).toContain("slice-ready-contract-stale");
    const cliBefore = em(["validate", file, "--slice-ready", "place-order", "--json"], apiDir);
    expect(cliBefore.status).toBe(1);
    expect(cliBefore.stdout).toBe((before.result.content[0] as { text: string }).text + "\n");

    expect(em(["api", "generate", file], apiDir).status).toBe(0);
    const after = await callJson(client, "slice_ready", { file, sliceKey: "place-order" });
    expect(after.doc.gates.contractCurrent).toBe(true);
    expect(after.doc.diagnostics.map((d: { code: string }) => d.code)).not.toContain("slice-ready-contract-stale");
    const cliAfter = em(["validate", file, "--slice-ready", "place-order", "--json"], apiDir);
    expect(cliAfter.stdout).toBe((after.result.content[0] as { text: string }).text + "\n");
  });

  it("status counts the unconfirmed public-touching slice, byte-identical to the CLI", async () => {
    const file = join(apiDir, "shop.em");
    const { result, doc } = await callJson(client, "status", { files: [file] });
    expect(doc.publicSlicesUnconfirmed).toBe(1);
    const cli = em(["status", file, "--json"], apiDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe((result.content[0] as { text: string }).text + "\n");
  });
});

describe("list_markers tool", () => {
  it("happy path: defaults to all three marker kinds", async () => {
    const { doc } = await callJson(client, "list_markers", { file: join(dir, "clean.em") });
    const kinds = doc.markers.map((m: any) => m.markerKind).sort();
    expect(kinds).toEqual(["divergence", "issue", "public", "public"]);
  });

  it("narrows to just the requested kind", async () => {
    const { doc } = await callJson(client, "list_markers", {
      file: join(dir, "clean.em"),
      divergences: false,
      public: false,
    });
    expect(doc.markers.every((m: any) => m.markerKind === "issue")).toBe(true);
    expect(doc.markers.length).toBe(1);
  });
});

describe("export_model tool", () => {
  it("happy path: returns the full export document for a clean model", async () => {
    const { doc } = await callJson(client, "export_model", { file: join(dir, "clean.em") });
    expect(doc.schemaVersion).toBeDefined();
    expect(doc.model.slices.map((s: any) => s.key)).toEqual(["place", "open-orders"]);
  });

  it("refuses (tool error) on an errored model, same as `em export`", async () => {
    const { result } = await callJson(client, "export_model", { file: join(dir, "error.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not exporting");
  });

  it("carries the MIL-201 reviewedBy/reviewedOn doc fields, byte-identical to `em export --json`", async () => {
    const modelFile = join(reviewedDocDir, "reviewed.em");
    const { result, doc } = await callJson(client, "export_model", { file: modelFile });
    expect(result.isError).toBeFalsy();
    expect(doc.schemaVersion).toBe("1.24");
    expect(doc.model.slices[0].doc).toMatchObject({
      found: true,
      status: "reviewed",
      reviewedBy: "Sam Okafor",
      reviewedOn: "2026-09-05",
      ratifiedBy: null,
      ratifiedOn: null,
    });
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["export", modelFile], reviewedDocDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("GH #401: docJson:true returns the structured doc export (schema 1.2), byte-identical to `em export --doc-json`", async () => {
    const { result, doc } = await callJson(client, "export_model", { file: join(dir, "clean.em"), docJson: true });
    expect(result.isError).toBeFalsy();
    expect(doc.schemaVersion).toBe("1.2");
    expect(doc.model.slices.map((s: any) => s.key)).toEqual(["place", "open-orders"]);
    expect(doc.model.invariants).toBeDefined(); // the model-level invariant catalog
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["export", join(dir, "clean.em"), "--doc-json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("GH #401: includeHtml:true adds each slice's rendered HTML (key absent without it)", async () => {
    const { doc: without } = await callJson(client, "export_model", { file: join(dir, "clean.em"), docJson: true });
    expect("html" in without.model.slices[0]).toBe(false);
    const { doc: withHtml } = await callJson(client, "export_model", {
      file: join(dir, "clean.em"),
      docJson: true,
      includeHtml: true,
    });
    expect("html" in withHtml.model.slices[0]).toBe(true);
  });
});

describe("export_slice tool", () => {
  it("happy path: exports one slice, scoped, unaffected by an unrelated slice's error", async () => {
    const { result, doc } = await callJson(client, "export_slice", { file: join(dir, "scoped-error.em"), sliceKey: "good" });
    expect(result.isError).toBeFalsy();
    expect(doc.sliceKey).toBe("good");
    expect(doc.slice.key).toBe("good");
  });

  it("an unknown slice key is a tool error", async () => {
    const { result } = await callJson(client, "export_slice", { file: join(dir, "clean.em"), sliceKey: "no-such-key" });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("no-such-key");
  });

  it("MIL-208: a continuation key's doc/status is byte-identical to `em export --slice <originating-key>`, with continuationOf naming it", async () => {
    const modelFile = join(continuationDir, "continuation.em");
    const { result, doc } = await callJson(client, "export_slice", {
      file: modelFile,
      sliceKey: "widget-list-shows-retirement",
    });
    expect(result.isError).toBeFalsy();
    expect(doc.sliceKey).toBe("widget-list-shows-retirement");
    expect(doc.slice.continuationOf).toBe("browse-widgets");
    expect(doc.slice.doc).toMatchObject({ found: true, path: "slices/browse-widgets.md", status: "ready-to-implement" });

    const cli = em(["export", modelFile, "--slice", "browse-widgets"], continuationDir);
    expect(cli.status).toBe(0);
    const cliDoc = JSON.parse(cli.stdout);
    // The doc object itself is identical to the ORIGINATING slice's own export — only the
    // sliceKey/slice envelope differs (this key vs. that one).
    expect(doc.slice.doc).toEqual(cliDoc.slice.doc);
  });
});

describe("coverage tool", () => {
  // MIL-207: the fixture's "ready-slice" doc is `status: ready-to-implement`, out of scope by
  // default — `includeReady: true` restores the pre-MIL-207 scope this test originally checked.
  it("happy path (includeReady: true): returns the same document `em coverage --json --include-ready` prints", async () => {
    const { doc } = await callJson(client, "coverage", { file: join(dir, "ready.em"), testsDir: join(dir, "tests"), includeReady: true });
    expect(doc.coverageSchemaVersion).toBe("1.2");
    expect(doc.includeReady).toBe(true);
    expect(doc.ok).toBe(false); // INV-2 is uncovered
    expect(doc.summary).toEqual({ totalInvariants: 2, cited: 1, uncovered: 1 });
    const readySlice = doc.slices.find((s: any) => s.key === "ready-slice");
    expect(readySlice.inScope).toBe(true);
    expect(readySlice.docReason).toBeNull();
    expect(readySlice.invariants).toContainEqual(
      expect.objectContaining({ id: "INV-1", cited: true }),
    );
    expect(readySlice.invariants).toContainEqual({ id: "INV-2", cited: false, citations: [] });
  });

  // MIL-207: default scope (no includeReady) is `implemented` only — a `ready-to-implement` doc
  // has nothing yet to cite it.
  it("default scope (MIL-207): a ready-to-implement doc is out of scope", async () => {
    const { doc } = await callJson(client, "coverage", { file: join(dir, "ready.em"), testsDir: join(dir, "tests") });
    expect(doc.includeReady).toBe(false);
    expect(doc.ok).toBe(true);
    expect(doc.summary).toEqual({ totalInvariants: 0, cited: 0, uncovered: 0 });
    const readySlice = doc.slices.find((s: any) => s.key === "ready-slice");
    expect(readySlice.inScope).toBe(false);
    expect(readySlice.invariants).toEqual([]);
  });

  it("refuses (tool error) on an errored model, same as `em coverage`", async () => {
    const { result } = await callJson(client, "coverage", { file: join(dir, "error.em"), testsDir: join(dir, "tests") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not checking coverage");
  });

  it("refuses (tool error) when testsDir doesn't exist and includeReady puts something in scope", async () => {
    const { result } = await callJson(client, "coverage", {
      file: join(dir, "ready.em"),
      testsDir: join(dir, "no-such-dir"),
      includeReady: true,
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("testsDir not found");
  });

  // MIL-207: same leniency `em coverage` gives a fresh scaffold — with default scope and
  // nothing implemented yet, a missing testsDir isn't a defect.
  it("tolerates a missing testsDir when nothing is in scope (default scope, MIL-207)", async () => {
    const { doc, result } = await callJson(client, "coverage", { file: join(dir, "ready.em"), testsDir: join(dir, "no-such-dir") });
    expect(result.isError).toBeFalsy();
    expect(doc.summary).toEqual({ totalInvariants: 0, cited: 0, uncovered: 0 });
  });
});

describe("coverage tool, slice input (MIL-255)", () => {
  it("scopes to one ready-to-implement slice without includeReady", async () => {
    const { result, doc } = await callJson(client, "coverage", {
      file: join(dir, "ready.em"),
      testsDir: join(dir, "tests"),
      slice: "ready-slice",
    });
    expect(result.isError).toBeFalsy();
    expect(doc.coverageSchemaVersion).toBe("1.2");
    expect(doc.slice).toBe("ready-slice");
    expect(doc.continuationOf).toBeNull();
    expect(doc.includeReady).toBe(false);
    expect(doc.slices.map((s: any) => s.key)).toEqual(["ready-slice"]);
    expect(doc.summary).toEqual({ totalInvariants: 2, cited: 1, uncovered: 1 });
  });

  it("an unknown slice key is a tool error", async () => {
    const { result } = await callJson(client, "coverage", {
      file: join(dir, "ready.em"),
      testsDir: join(dir, "tests"),
      slice: "no-such-key",
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("no-such-key");
  });

  it("a continuation key resolves to its originating slice and names it", async () => {
    const { result, doc } = await callJson(client, "coverage", {
      file: join(continuationDir, "continuation.em"),
      testsDir: join(dir, "tests"),
      slice: "widget-list-shows-retirement",
    });
    expect(result.isError).toBeFalsy();
    expect(doc.slice).toBe("widget-list-shows-retirement");
    expect(doc.continuationOf).toBe("browse-widgets");
    expect(doc.slices.map((s: any) => s.key)).toEqual(["browse-widgets"]);
    expect(doc.slices[0].invariants).toEqual([{ id: "INV-W-1", cited: false, citations: [] }]);
  });

  it("the default (unscoped) document carries slice: null, continuationOf: null", async () => {
    const { doc } = await callJson(client, "coverage", { file: join(dir, "ready.em"), testsDir: join(dir, "tests") });
    expect(doc.slice).toBeNull();
    expect(doc.continuationOf).toBeNull();
  });
});

describe("status tool", () => {
  // MIL-207: `ready.em`'s only doc ("ready-slice") is `status: ready-to-implement`, out of scope
  // for coverage by default — `em status` has no `--include-ready` of its own, so its invariant
  // totals are now 0/0 for this fixture (was 2/1/1 pre-MIL-207).
  it("happy path: returns the same document `em status --json` prints (parity, MIL-163)", async () => {
    const { doc } = await callJson(client, "status", { files: [join(dir, "ready.em")], testsDir: join(dir, "tests") });
    expect(doc.statusSchemaVersion).toBe("1.14");
    expect(doc.files).toEqual([join(dir, "ready.em")]);
    expect(doc.slices.total).toBe(2); // "Ready Slice" + "Read Model"
    expect(doc.slices.byStatus.readyToImplement).toBe(1);
    expect(doc.slices.byStatus.noDoc).toBe(1); // "Read Model" has no bound doc
    expect(doc.continuations).toBe(0);
    expect(doc.invariants).toEqual({ testsDir: join(dir, "tests"), total: 0, cited: 0, uncovered: 0 });
    expect(doc.conformance).toHaveLength(1);
    expect(doc.conformance[0].hasStateFile).toBe(false); // no .event-modeling.md next to ready.em
    expect(doc.conformance[0].slicePRsBehindHead).toBeNull(); // MIL-164 — no state file, nothing to compute
    expect(doc.conformance[0].constitution).toEqual({ present: false, path: "constitution.md" }); // MIL-202
  });

  // MIL-202: the constitution fact rides on the shared builder, so the tool's document must stay
  // byte-identical to `em status --json` — including the new field and the 1.4 schema version.
  it("byte-identical to `em status <file> --json`, constitution field included", async () => {
    const model = join(dir, "ready.em");
    writeFileSync(join(dir, "constitution.md"), "# house rules\n");
    try {
      const { result, doc } = await callJson(client, "status", { files: [model] });
      expect(doc.conformance[0].constitution).toEqual({ present: true, path: "constitution.md" });
      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["status", model, "--json"], dir);
      expect(cli.status).toBe(0);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      rmSync(join(dir, "constitution.md"), { force: true });
    }
  });

  it("omits invariants (null) when testsDir isn't given", async () => {
    const { doc } = await callJson(client, "status", { files: [join(dir, "ready.em")] });
    expect(doc.invariants).toBeNull();
  });

  it("aggregates across multiple files", async () => {
    const { doc } = await callJson(client, "status", { files: [join(dir, "clean.em"), join(dir, "ready.em")] });
    expect(doc.files).toEqual([join(dir, "clean.em"), join(dir, "ready.em")]);
    expect(doc.slices.total).toBe(4); // 2 slices in clean.em + 2 in ready.em
    expect(doc.conformance).toHaveLength(2);
  });

  it("refuses (tool error) on an errored model, same as `em status`", async () => {
    const { result } = await callJson(client, "status", { files: [join(dir, "error.em")] });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not reporting status");
  });

  it("refuses (tool error) when testsDir doesn't exist and something is implemented (in scope)", async () => {
    const { result } = await callJson(client, "status", {
      files: [join(implementedDocDir, "implemented.em")],
      testsDir: join(dir, "no-such-dir"),
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("testsDir not found");
  });

  // MIL-207: `ready.em` has nothing `implemented` (only `ready-to-implement`), so with the
  // default scope a missing testsDir is no longer a defect — same leniency `em status` gives a
  // fresh scaffold.
  it("tolerates a missing testsDir when nothing is in scope (MIL-207)", async () => {
    const { doc, result } = await callJson(client, "status", { files: [join(dir, "ready.em")], testsDir: join(dir, "no-such-dir") });
    expect(result.isError).toBeFalsy();
    expect(doc.invariants).toEqual({ testsDir: join(dir, "no-such-dir"), total: 0, cited: 0, uncovered: 0 });
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "status", { files: [join(dir, "no-such-file.em")] });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });

  // PR #116 review finding 2 (MCP parity): the doc-join diagnostic reaches the tool's JSON
  // output — the MCP tool has no stderr channel of its own, so the document is the only place
  // this can surface for an MCP client.
  it("surfaces frontmatter-invalid doc-join diagnostics in the document, same as `em status --json`", async () => {
    const { doc } = await callJson(client, "status", { files: [join(brokenDocDir, "status-broken-doc.em")] });
    expect(doc.slices.byStatus.frontmatterInvalid).toBe(1);
    expect(doc.driftSignal.frontmatterInvalid).toBe(1);
    expect(doc.diagnostics).toHaveLength(1);
    expect(doc.diagnostics[0]).toMatchObject({ file: join(brokenDocDir, "status-broken-doc.em"), code: "frontmatter-invalid" });
  });
});

describe("freshness tool (MIL-164)", () => {
  it("happy path: returns the same document `em freshness --json` prints, byte-identical to status's own conformance[0]", async () => {
    const { doc: statusDoc } = await callJson(client, "status", { files: [join(dir, "ready.em")] });
    const { doc } = await callJson(client, "freshness", { file: join(dir, "ready.em") });
    expect(doc.freshnessSchemaVersion).toBe("1.3");
    expect(doc.file).toBe(join(dir, "ready.em"));
    expect(doc.hasStateFile).toBe(false);
    expect(doc.slicePRsBehindHead).toBeNull();
    // Parity: same facts either surface reports for this model's conformance entry.
    expect(doc.hasStateFile).toBe(statusDoc.conformance[0].hasStateFile);
    expect(doc.lastConformance).toEqual(statusDoc.conformance[0].lastConformance);
    expect(doc.commitsBehindHead).toEqual(statusDoc.conformance[0].commitsBehindHead);
    expect(doc.slicePRsBehindHead).toEqual(statusDoc.conformance[0].slicePRsBehindHead);
  });

  it("refuses (tool error) on an errored model, same as `em freshness`", async () => {
    const { result } = await callJson(client, "freshness", { file: join(dir, "error.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not reporting freshness");
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "freshness", { file: join(dir, "no-such-file.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });
});

describe("model_version_show tool (MIL-218)", () => {
  it("reports design: null, certified: null before any bump", async () => {
    const { doc } = await callJson(client, "model_version_show", { file: join(modelVersionDir, "mv.em") });
    expect(doc).toEqual({ file: join(modelVersionDir, "mv.em"), design: null, certified: null });
  });

  it("byte-identical to `em model version show --json` once bumped", async () => {
    const bump = em(["model", "version", "bump", join(modelVersionDir, "mv.em"), "--by", "Alex", "--on", "2026-09-08"], modelVersionDir);
    expect(bump.status).toBe(0);

    const { doc } = await callJson(client, "model_version_show", { file: join(modelVersionDir, "mv.em") });
    expect(doc).toEqual({ file: join(modelVersionDir, "mv.em"), design: 1, certified: null });

    const cli = em(["model", "version", "show", join(modelVersionDir, "mv.em"), "--json"], modelVersionDir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
  });
});

describe("status tool: modelVersion field (MIL-218)", () => {
  it("surfaces the design/certified version, byte-identical to `em status --json`", async () => {
    const { doc } = await callJson(client, "status", { files: [join(modelVersionDir, "mv.em")] });
    expect(doc.modelVersion).toEqual([
      { file: join(modelVersionDir, "mv.em"), design: 1, certified: null, drifted: false, changes: { hashChanged: false, slices: [] } },
    ]);

    const cli = em(["status", join(modelVersionDir, "mv.em"), "--json"], modelVersionDir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout).modelVersion).toEqual(doc.modelVersion);
  });
});

describe("upgrade tool (MIL-219)", () => {
  let upgradeDir: string;

  beforeAll(() => {
    upgradeDir = mkdtempSync(join(tmpdir(), "em-mcp-upgrade-"));
    writeFileSync(
      join(upgradeDir, "checkout.em"),
      'slice "Payments To Process" {\n  view Payments To Process from "Payment Requested"\n  processor Payment Gateway\n}\n\nslice "Capture Payment" {\n  command Capture Payment\n  event Payment Captured @Payment\n}\n',
    );
    writeFileSync(
      join(upgradeDir, ".event-modeling.md"),
      "# Event Modeling Progress — Upgrade Fixture\n\n" +
        "- **Model file:** `checkout.em`\n" +
        "- **Current phase:** slice\n" +
        "- **Current step:** 4\n" +
        "- **Last updated:** 2026-01-01\n" +
        "- **Last conformance:** never\n" +
        "- **Last stakeholder review:** never\n",
    );
    gitInitQuiet(upgradeDir);
    git(["add", "-A"], upgradeDir);
    git(["commit", "-qm", "init"], upgradeDir);
  });

  afterAll(() => {
    rmTemp(upgradeDir);
  });

  it("dry-run reports the old two-slice reaction shape as applicable, never writing anything (byte-identical to `em upgrade --json`)", async () => {
    const { doc } = await callJson(client, "upgrade", { file: join(upgradeDir, "checkout.em") });
    expect(doc.from.version).toBe("1.6.0");
    const byId = Object.fromEntries(doc.steps.map((s: { id: string; applicable: boolean }) => [s.id, s.applicable]));
    expect(byId["reaction-shape"]).toBe(true);
    expect(byId["state-file"]).toBe(true);

    const cli = em(["upgrade", join(upgradeDir, "checkout.em"), "--json"], upgradeDir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
    // Never writes: still the exact same working tree the CLI call above also left clean.
    expect(git(["status", "--porcelain"], upgradeDir).stdout.trim()).toBe("");
  });

  it("does not refuse on a model with validation errors — the old shape IS such an error", async () => {
    const { result } = await callJson(client, "upgrade", { file: join(upgradeDir, "checkout.em") });
    expect(result.isError).toBeFalsy();
  });
});

describe("conform_findings_check tool (MIL-214)", () => {
  it("returns the same document `em conform-findings check <path> --json` prints, byte-identical, for a valid file", async () => {
    const findingsPath = join(dir, "conformance", "2026-09-01-findings.json");
    mkdirSync(join(dir, "conformance"), { recursive: true });
    writeFileSync(
      findingsPath,
      JSON.stringify(
        {
          findingsSchemaVersion: "1.0",
          model: "model.em",
          report: "conformance/2026-09-01-report.md",
          revision: "8f12ed8",
          findings: [
            { id: 1, surface: "structural", class: "Real drift", slice: "checkout", evidence: "e1", locus: null, resolvedBy: null, resolvedOn: null },
          ],
        },
        null,
        2,
      ),
    );
    const { doc } = await callJson(client, "conform_findings_check", { path: findingsPath });
    expect(doc).toEqual({ ok: true, path: findingsPath, findingsCount: 1, errors: [] });

    const cli = em(["conform-findings", "check", findingsPath, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
  });

  it("reports shape errors for an invalid file, byte-identical to the CLI (both exit non-error at the tool/exit-code level differently, but the JSON body matches)", async () => {
    const findingsPath = join(dir, "conformance", "2026-09-02-findings.json");
    writeFileSync(findingsPath, "not json");
    const { doc } = await callJson(client, "conform_findings_check", { path: findingsPath });
    expect(doc.ok).toBe(false);
    expect(doc.findingsCount).toBeNull();
    expect(doc.errors[0]).toContain("not valid JSON");

    const cli = em(["conform-findings", "check", findingsPath, "--json"], dir);
    expect(cli.status).toBe(1);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
  });
});

describe("conform_bindings_check tool (GH #449)", () => {
  // Own fixture: a model with one slice and a target repo with a matching source file — kept
  // separate from `dir`'s broader fixture so the bindings directory's presence/absence never
  // interacts with any other tool's tests.
  let bindingsDir: string;
  let bindingsRepo: string;
  beforeAll(() => {
    bindingsDir = mkdtempSync(join(tmpdir(), "em-mcp-bindings-"));
    writeFileSync(
      join(bindingsDir, "model.em"),
      'slice "Place Order" {\n  ui Checkout @Customer\n  command Place Order\n  event Order Placed\n}\n',
    );
    mkdirSync(join(bindingsDir, "conformance", "bindings"), { recursive: true });
    writeFileSync(
      join(bindingsDir, "conformance", "bindings", "place-order.yaml"),
      'bindingsSchemaVersion: "1.0"\nslice: place-order\nelements:\n  - ref: command.place-order\n    file: src/handler.ts\n    identifier: placeOrder\ninvariants: []\n',
    );
    bindingsRepo = mkdtempSync(join(tmpdir(), "em-mcp-bindings-repo-"));
    mkdirSync(join(bindingsRepo, "src"), { recursive: true });
    writeFileSync(join(bindingsRepo, "src", "handler.ts"), "export function placeOrder() {}\n");
  });
  afterAll(() => {
    rmTemp(bindingsDir);
    rmTemp(bindingsRepo);
  });

  it("returns the same document `em conform bindings check <file> --repo <repo> --json` prints, byte-identical", async () => {
    const { doc } = await callJson(client, "conform_bindings_check", { file: join(bindingsDir, "model.em"), repo: bindingsRepo });
    expect(doc).toMatchObject({ ok: true, slice: null });
    expect(doc.files[0]).toMatchObject({ path: "conformance/bindings/place-order.yaml", slice: "place-order", kind: "checked", ok: true });

    const cli = em(["conform", "bindings", "check", "model.em", "--repo", bindingsRepo, "--json"], bindingsDir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
  });

  it("scopes to one slice with `slice`, byte-identical to --slice", async () => {
    const { doc } = await callJson(client, "conform_bindings_check", {
      file: join(bindingsDir, "model.em"),
      repo: bindingsRepo,
      slice: "place-order",
    });
    expect(doc.slice).toBe("place-order");

    const cli = em(["conform", "bindings", "check", "model.em", "--repo", bindingsRepo, "--slice", "place-order", "--json"], bindingsDir);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toEqual(doc);
  });

  it("is a tool error for an unknown slice key", async () => {
    const { result } = await callJson(client, "conform_bindings_check", {
      file: join(bindingsDir, "model.em"),
      repo: bindingsRepo,
      slice: "no-such-slice",
    });
    expect(result.isError).toBe(true);
  });

  it("is a tool error when the model has validation errors, same as the CLI", async () => {
    const { result } = await callJson(client, "conform_bindings_check", { file: join(dir, "error.em"), repo: bindingsRepo });
    expect(result.isError).toBe(true);
  });

  it("reports an identifier-not-found failure without being a tool error", async () => {
    const brokenRepo = mkdtempSync(join(tmpdir(), "em-mcp-bindings-broken-"));
    mkdirSync(join(brokenRepo, "src"), { recursive: true });
    writeFileSync(join(brokenRepo, "src", "handler.ts"), "export function somethingElse() {}\n");
    const { doc } = await callJson(client, "conform_bindings_check", { file: join(bindingsDir, "model.em"), repo: brokenRepo });
    expect(doc.ok).toBe(false);
    expect(doc.files[0].elements[0]).toMatchObject({ ref: "command.place-order", fileExists: true, identifierFound: false, ok: false });
    rmTemp(brokenRepo);
  });
});

describe("contract tool", () => {
  it("returns the packaged implementation contract verbatim, matching `em contract`", async () => {
    const result = (await client.callTool({ name: "contract", arguments: {} })) as unknown as CallToolResult;
    expect(result.isError).toBeFalsy();
    const text = (result.content[0] as { type: "text"; text: string }).text;
    // Compare against the real packaged contract via readContract, same helper `em contract`
    // itself uses, resolved from this repo's own checkout (test runs from the repo root).
    expect(text).toBe(readContract(join(process.cwd(), ".claude", "skills", "event-modeling-implement")));
  });
});

describe("diff tool", () => {
  it("files form: happy path, byte-identical to `em diff <old> <new> --json`", async () => {
    const oldFile = join(dir, "clean.em");
    const newFile = join(dir, "clean2.em");
    const { result, doc } = await callJson(client, "diff", { oldFile, newFile });
    expect(doc.diffSchemaVersion).toBeDefined();
    expect(doc.identical).toBe(false);
    expect(doc.changes).toContainEqual(expect.objectContaining({ type: "slice-added", name: "Ship" }));

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["diff", oldFile, newFile, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("git-revision form (--from/--to): resolves via `git show`, byte-identical to the CLI", async () => {
    const modelFile = join(historyRepo, "model.em");
    const { result, doc } = await callJson(client, "diff", { oldFile: modelFile, from: "HEAD~1", to: "HEAD" });
    expect(doc.oldModel.label).toBe(`${modelFile}@HEAD~1`);
    expect(doc.newModel.label).toBe(`${modelFile}@HEAD`);
    expect(doc.changes).toContainEqual(expect.objectContaining({ type: "slice-added", name: "Ship" }));

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["diff", modelFile, "--from", "HEAD~1", "--to", "HEAD", "--json"], historyRepo);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("git-revision form without --to diffs against the current working-tree content", async () => {
    const modelFile = join(historyRepo, "model.em");
    const { doc } = await callJson(client, "diff", { oldFile: modelFile, from: "HEAD" });
    expect(doc.oldModel.label).toBe(`${modelFile}@HEAD`);
    expect(doc.newModel.label).toBe(modelFile);
    expect(doc.changes).toContainEqual(expect.objectContaining({ type: "slice-added", name: "Cancel" }));
  });

  it("invalid argument combination is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "diff", {
      oldFile: join(dir, "clean.em"),
      newFile: join(dir, "clean2.em"),
      from: "HEAD",
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot combine");
  });

  it("refuses (tool error) when either side has errors, same as `em diff`", async () => {
    const { result } = await callJson(client, "diff", { oldFile: join(dir, "clean.em"), newFile: join(dir, "error.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not diffing");
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "diff", { oldFile: join(dir, "no-such.em"), newFile: join(dir, "clean.em") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });
});

describe("glossary tool", () => {
  it("happy path: byte-identical to `em glossary --json`, field-type conflict detected", async () => {
    const a = join(dir, "glossary-a.em");
    const b = join(dir, "glossary-b.em");
    const { result, doc } = await callJson(client, "glossary", { files: [a, b] });
    expect(doc.glossarySchemaVersion).toBe("1.1");
    expect(doc.conflicts).toContainEqual(expect.objectContaining({ type: "field-type-conflict", term: "total" }));

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["glossary", a, b, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("waive_file (GH #355): waived field-type-conflict moves to `waived`, byte-identical to the CLI; missing file = no waivers", async () => {
    const a = join(dir, "glossary-a.em");
    const b = join(dir, "glossary-b.em");
    const w = join(dir, "glossary-waivers.txt");
    writeFileSync(w, "# deliberate\ntotal money vs number, per context\n");
    const { result, doc } = await callJson(client, "glossary", { files: [a, b], waive_file: w });
    expect(doc.conflicts).toEqual([]);
    expect(doc.waived).toContainEqual(expect.objectContaining({ type: "field-type-conflict", term: "total" }));
    const cli = em(["glossary", a, b, "--json", "--waive-file", w], dir);
    expect(cli.stdout).toBe((result.content[0] as { text: string }).text + "\n");

    const missing = await callJson(client, "glossary", { files: [a, b], waive_file: join(dir, "no-such.txt") });
    expect(missing.doc.conflicts).toHaveLength(1);
    expect(missing.doc.waived).toEqual([]);
  });

  it("refuses (tool error) when any input file has errors, same as `em glossary`", async () => {
    const { result } = await callJson(client, "glossary", { files: [join(dir, "clean.em"), join(dir, "error.em")] });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not building glossary");
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "glossary", { files: [join(dir, "no-such.em")] });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });
});

describe("changelog tool", () => {
  it("happy path: markdown text, byte-identical to `em changelog <file>`", async () => {
    const modelFile = join(historyRepo, "model.em");
    const result = (await client.callTool({ name: "changelog", arguments: { file: modelFile } })) as unknown as CallToolResult;
    expect(result.isError).toBeFalsy();
    const text = (result.content[0] as { type: "text"; text: string }).text;
    expect(text.startsWith(`# Model changelog — ${modelFile}`)).toBe(true);
    expect(text).toContain("add shipping slice");
    expect(text).toContain("introduce order placement");
    expect(text).toContain("Model introduced:");

    const cli = em(["changelog", modelFile], historyRepo);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(text + "\n");
  });

  it("--from bounds the walk, same as the CLI's flag", async () => {
    const modelFile = join(historyRepo, "model.em");
    const result = (await client.callTool({
      name: "changelog",
      arguments: { file: modelFile, from: "HEAD" },
    })) as unknown as CallToolResult;
    const text = (result.content[0] as { type: "text"; text: string }).text;
    expect(text).not.toContain("introduce order placement");
    expect(text).toContain("add shipping slice");
    // The model existed before the walk, so its oldest commit is diffed, not shown as the introduction.
    expect(text).not.toContain("Model introduced:");
  });

  it("a file outside a git repository is a tool error, not a crash", async () => {
    const result = (await client.callTool({
      name: "changelog",
      arguments: { file: join(dir, "clean.em") },
    })) as unknown as CallToolResult;
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("is not inside a git repository");
  });
});

describe("discover_triage_check tool (GH #295)", () => {
  const FIX = join(ROOT, "test", "fixtures", "prd-triage");

  it("returns ok for the library fixture, resolving `source` relative to the triage file", async () => {
    const { doc } = await callJson(client, "discover_triage_check", { path: join(FIX, "library-triage.json") });
    expect(doc).toMatchObject({ ok: true, statements: 9, storylines: 2, groups: 5, referenceOnlyGroups: ["Correct Book Details"], errors: [] });
    expect(doc.source).toBe(join(FIX, "library-api-spec.md"));
  });

  it("returns findings for a doctored copy", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "em-mcp-triage-"));
    try {
      cpSync(FIX, tmp, { recursive: true });
      const d = JSON.parse(readFileSync(join(tmp, "library-triage.json"), "utf8"));
      d.statements[0].quote = "A member teleports a book.";
      writeFileSync(join(tmp, "library-triage.json"), JSON.stringify(d));
      const { doc } = await callJson(client, "discover_triage_check", { path: join(tmp, "library-triage.json") });
      expect(doc.ok).toBe(false);
      expect(doc.errors.join("\n")).toContain("S1: quote does not appear verbatim");
    } finally {
      rmTemp(tmp);
    }
  });
});

describe("conform_scope tool", () => {
  it("diff-scoped happy path: byte-identical to `em conform-scope --repo <repo>`", async () => {
    const modelFile = join(conformDir, "model.em");
    const result = (await client.callTool({
      name: "conform_scope",
      arguments: { file: modelFile, repo: conformTargetRepo },
    })) as unknown as CallToolResult;
    expect(result.isError).toBeFalsy();
    const text = (result.content[0] as { type: "text"; text: string }).text;
    const doc = JSON.parse(text);
    expect(doc.lastConformance).toEqual({ date: expect.any(String), partial: false, revision: conformBaseRev });
    expect(doc.changedPaths).toEqual(["src/checkout/Handler.kt"]);
    expect(doc.candidateSlices).toEqual([
      { key: "place-order", matchedBy: "implementedIn", paths: ["src/checkout/Handler.kt"], file: null },
    ]);
    expect(doc.unmappedPaths).toEqual([]);

    const cli = em(["conform-scope", "model.em", "--repo", conformTargetRepo], conformDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(text + "\n");
  });

  it("full mode: every implemented slice, changedPaths/unmappedPaths empty", async () => {
    const modelFile = join(conformDir, "model.em");
    const result = (await client.callTool({
      name: "conform_scope",
      arguments: { file: modelFile, repo: conformTargetRepo, full: true },
    })) as unknown as CallToolResult;
    const doc = JSON.parse((result.content[0] as { text: string }).text);
    expect(doc.changedPaths).toEqual([]);
    expect(doc.unmappedPaths).toEqual([]);
    expect(doc.candidateSlices).toEqual([{ key: "place-order", matchedBy: "full", paths: [], file: null }]);
  });

  it("never writes: the CLI's --seed-asis isn't exposed, so no scratch model appears on disk", async () => {
    const modelFile = join(conformDir, "model.em");
    await client.callTool({ name: "conform_scope", arguments: { file: modelFile, repo: conformTargetRepo } });
    expect(existsSync(join(conformDir, "model-asis.em"))).toBe(false);
  });

  it("refuses (tool error) when the model has errors, same as `em conform-scope`", async () => {
    const result = (await client.callTool({
      name: "conform_scope",
      arguments: { file: join(dir, "error.em"), repo: conformTargetRepo },
    })) as unknown as CallToolResult;
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not scoping");
  });

  it("a missing state file is a tool error, not a crash", async () => {
    const result = (await client.callTool({
      name: "conform_scope",
      arguments: { file: join(dir, "ready.em"), repo: conformTargetRepo },
    })) as unknown as CallToolResult;
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("no state file");
  });

  it("state-file model mismatch (MIL-179): falls back to full mode, carries stateFile.error, byte-identical to the CLI's --json", async () => {
    const siblingFile = join(conformDir, "model-asis.em");
    writeFileSync(siblingFile, readFileSync(join(conformDir, "model.em"), "utf8"));
    try {
      const result = (await client.callTool({
        name: "conform_scope",
        arguments: { file: siblingFile, repo: conformTargetRepo },
      })) as unknown as CallToolResult;
      expect(result.isError).toBeFalsy();
      const text = (result.content[0] as { type: "text"; text: string }).text;
      const doc = JSON.parse(text);
      expect(doc.lastConformance).toBeNull();
      expect(doc.candidateSlices).toEqual([{ key: "place-order", matchedBy: "full", paths: [], file: null }]);
      expect(doc.stateFile).toEqual({ error: 'state file describes "model.em", not "model-asis.em" — not attributing its conformance record' });

      const cli = em(["conform-scope", "model-asis.em", "--repo", conformTargetRepo], conformDir);
      expect(cli.status).toBe(0);
      expect(cli.stdout).toBe(text + "\n");
    } finally {
      rmSync(siblingFile, { force: true });
    }
  });
});

describe("api_check tool (MIL-237)", () => {
  const exampleDir = join(ROOT, "examples", "multi-model");

  it("byte-identical to `em api check <file> --json` for a shipped multi-model model (current contract)", async () => {
    const file = join(exampleDir, "models", "checkout", "checkout.em");
    const { result, doc } = await callJson(client, "api_check", { file });
    expect(result.isError).toBeFalsy();
    expect(doc).toMatchObject({ apiCheckSchemaVersion: "1.0", current: true, base: null, changes: [] });
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["api", "check", file, "--json"], exampleDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  // GH #611: the namespace is in the model, so the tool needs no input to agree with the CLI.
  it("reads a header `namespace` clause from the model: a contract generated with it is current, one generated before it is stale", async () => {
    const dir = mkdtempSync(join(tmpdir(), "em-mcp-api-namespace-"));
    try {
      const body = `slice "S" {\n  command Run Job public { jobId: uuid }\n  event Job Ran @Ops\n}\n`;
      const file = join(dir, "ops.em");
      writeFileSync(file, `model "Operations"\n${body}`);
      expect(em(["api", "generate", "ops.em"], dir).status).toBe(0);
      writeFileSync(file, `model "Operations" namespace "OperationsApi"\n${body}`);
      expect((await callJson(client, "api_check", { file })).doc).toMatchObject({ current: false });
      expect(em(["api", "generate", "ops.em"], dir).status).toBe(0);
      expect(readFileSync(join(dir, "contracts", "operations.tsp"), "utf8")).toContain("\nnamespace OperationsApi {\n");
      const { result, doc } = await callJson(client, "api_check", { file });
      expect(result.isError).toBeFalsy();
      expect(doc).toMatchObject({ current: true, changes: [] });
    } finally {
      rmTemp(dir);
    }
  });

  it("with `base`: byte-identical to `em api check --base <rev> --json`, a stale contract stays inside the document", async () => {
    const dir = mkdtempSync(join(tmpdir(), "em-mcp-api-"));
    try {
      writeFileSync(join(dir, "shop.em"), `model "Shop"\nslice "S" {\n  command Buy public { sku: string }\n  event Bought @D\n}\n`);
      gitInitQuiet(dir);
      git(["add", "-A"], dir);
      git(["commit", "-q", "-m", "seed"], dir);
      writeFileSync(join(dir, "shop.em"), `model "Shop"\nslice "S" {\n  command Buy public { sku: string, qty: int }\n  event Bought @D\n}\n`);
      const file = join(dir, "shop.em");
      const { result, doc } = await callJson(client, "api_check", { file, base: "HEAD" });
      expect(result.isError).toBeFalsy();
      expect(doc.current).toBe(false);
      expect(doc.changes).toEqual([{ kind: "breaking", element: "command.buy", field: "qty", what: "added (required)" }]);
      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["api", "check", file, "--base", "HEAD", "--json"], dir);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      rmTemp(dir);
    }
  });
});

describe("api_surface tool (GH #448)", () => {
  const exampleDir = join(ROOT, "examples", "multi-model");

  it("byte-identical to `em api surface <file> --json` for a shipped multi-model model", async () => {
    const file = join(exampleDir, "models", "checkout", "checkout.em");
    const { result, doc } = await callJson(client, "api_surface", { file });
    expect(result.isError).toBeFalsy();
    expect(doc).toMatchObject({ apiSurfaceSchemaVersion: "1.2", modelKey: "checkout" });
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["api", "surface", file, "--json"], exampleDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("refuses (tool error) when the model has a public-field-type-unresolved error, same as the CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "em-mcp-api-surface-"));
    try {
      writeFileSync(join(dir, "shop.em"), `slice "S" {\n  command Buy public { sku: Sku }\n  event Bought @D\n}\n`);
      const file = join(dir, "shop.em");
      const { result } = await callJson(client, "api_surface", { file });
      expect(result.isError).toBe(true);
      const cli = em(["api", "surface", file], dir);
      expect(cli.status).toBe(1);
    } finally {
      rmTemp(dir);
    }
  });
});

describe("consumer adaptation over MCP (MIL-239)", () => {
  const renamed = () => {
    const repo = makeMultiModelRepo();
    writeFileSync(repo.checkout, readFileSync(repo.checkout, "utf8").replace("    orderId: uuid assigned\n", '    customerOrderId: uuid assigned renamed from "orderId"\n'));
    repo.git("commit", "-aqm", "rename orderId");
    return repo;
  };

  it("system: a not-adapted consumer is byte-identical to `em system --json`", async () => {
    const repo = renamed();
    try {
      const { result, doc } = await callJson(client, "system", { manifest: repo.manifest });
      expect(doc.consumerAdaptation).toEqual({ checked: 1, notAdapted: 1 });
      expect(doc.diagnostics.map((d: { code: string }) => d.code)).toContain("consumer-not-adapted");
      const cli = em(["system", repo.manifest, "--json"], repo.dir);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe((result.content[0] as { text: string }).text + "\n");
    } finally {
      repo.cleanup();
    }
  });

  it("status: the system block is byte-identical to `em status --json`, with and without a manifest", async () => {
    const repo = renamed();
    const bare = makeMultiModelRepo({ manifest: false });
    try {
      for (const [r, expected] of [
        [repo, 1],
        [bare, null],
      ] as const) {
        const file = join(r.dir, "models", "fulfillment", "fulfillment.em");
        const { result, doc } = await callJson(client, "status", { files: [file] });
        expect(doc.system === null ? null : doc.system.consumerNotAdapted).toBe(expected);
        const cli = em(["status", file, "--json"], r.dir);
        expect(cli.status).toBe(0);
        expect(cli.stdout).toBe((result.content[0] as { text: string }).text + "\n");
      }
    } finally {
      repo.cleanup();
      bare.cleanup();
    }
  });
});

describe("system tool (MIL-194, MIL-235)", () => {
  const exampleDir = join(ROOT, "examples", "multi-model");

  it("byte-identical to `em system <manifest> --json` for the shipped multi-model example", async () => {
    const manifest = join(exampleDir, "system.yaml");
    const { result, doc } = await callJson(client, "system", { manifest });
    expect(result.isError).toBeFalsy();
    expect(doc.systemSchemaVersion).toBe("2.0");
    expect(doc.discovery).toBeNull();
    expect(doc.seams.map((s: { status: string }) => s.status)).toEqual(["verified"]);
    expect(doc.contextMap.edges).toEqual([{ from: "checkout", to: "fulfillment", seams: 1 }]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["system", manifest, "--json"], exampleDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("discovery (no manifest): byte-identical to `em system <dir> --json`, manifest null, both models found", async () => {
    const repo = makeMultiModelRepo({ manifest: false });
    try {
      const { result, doc } = await callJson(client, "system", { manifest: repo.dir });
      expect(result.isError).toBeFalsy();
      expect(doc.manifest).toBeNull();
      expect(doc.discovery).toEqual({ root: repo.dir, files: ["models/checkout/checkout.em", "models/fulfillment/fulfillment.em"] });
      expect(doc.seams.map((s: { from: string; status: string }) => [s.from, s.status])).toEqual([["checkout:checkout/event.order-submitted", "verified"]]);

      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["system", repo.dir, "--json"], dir);
      expect(cli.status).toBe(0);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      repo.cleanup();
    }
  });

  it("a seam error is reported INSIDE the document (not a tool error), byte-identical to the CLI's exit-1 document", async () => {
    const manifest = join(dir, "failing-system.yaml");
    writeFileSync(
      manifest,
      `systemSchemaVersion: "1.0"\nmodels:\n  checkout:\n    source: ${join(exampleDir, "models", "checkout", "checkout.em")}\n` +
        `seams:\n  - from: checkout:checkout/event.order-submitted\n    to: checkout:checkout/command.submit-order\n`,
    );
    const { result, doc } = await callJson(client, "system", { manifest });
    expect(result.isError).toBeFalsy();
    expect(doc.seams[0].status).toBe("error");
    expect(doc.seams[0].diagnostics).toEqual(["seam-consumer-not-reaction"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["system", manifest, "--json"], dir);
    expect(cli.status).toBe(1);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("an invalid manifest, or a missing one, is a tool error naming the problem — never a crash", async () => {
    const bad = join(dir, "bad-system.yaml");
    writeFileSync(bad, "systemSchemaVersion: \"9.9\"\nmodels:\n  a:\n    source: a.em\n");
    const { result } = await callJson(client, "system", { manifest: bad });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('unsupported systemSchemaVersion "9.9"');

    const missing = await callJson(client, "system", { manifest: join(dir, "no-such-system.yaml") });
    expect(missing.result.isError).toBe(true);
    expect((missing.result.content[0] as { text: string }).text).toContain("cannot read");
  });
});

describe("system_scope tool (MIL-240)", () => {
  it("byte-identical to `em system scope --base <rev> --json` (crossing reported inside the document)", async () => {
    const repo = makeMultiModelRepo();
    try {
      const base = repo.git("rev-parse", "HEAD").trim();
      writeFileSync(repo.checkout, readFileSync(repo.checkout, "utf8").replace("    placedAt: datetime assigned\n", ""));
      mkdirSync(join(repo.dir, "models", "fulfillment", "slices"), { recursive: true });
      writeFileSync(join(repo.dir, "models", "fulfillment", "slices", "receive-order.md"), "# Receive Order\n");
      repo.git("add", "-A");
      repo.git("commit", "-q", "-m", "both sides");
      const { result, doc } = await callJson(client, "system_scope", { target: repo.dir, base });
      expect(result.isError).toBeFalsy();
      expect(doc.scopeSchemaVersion).toBe("1.0");
      expect(doc.crossings).toBe(1);
      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["system", "scope", repo.dir, "--base", base, "--json"], dir);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      repo.cleanup();
    }
  });

  it("refuses without --base/--staged, and on an unknown revision (tool errors)", async () => {
    const repo = makeMultiModelRepo();
    try {
      const none = await callJson(client, "system_scope", { target: repo.dir });
      expect(none.result.isError).toBe(true);
      expect((none.result.content[0] as { text: string }).text).toContain("em system scope: pass --base <rev>");
      const bad = await callJson(client, "system_scope", { target: repo.dir, base: "no-such-rev" });
      expect(bad.result.isError).toBe(true);
      expect((bad.result.content[0] as { text: string }).text).toBe('em system scope: unknown revision "no-such-rev"');
    } finally {
      repo.cleanup();
    }
  });
});

describe("query tool", () => {
  it("consumers: byte-identical to `em query consumers <files...> --json`", async () => {
    const modelFile = join(dir, "ready.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "consumers", event: "Thing Done" });
    expect(result.isError).toBeFalsy();
    expect(doc.querySchemaVersion).toBe("1.4"); // MIL-237: +field optional; MIL-199: +loops-to QueryEdgeKind; MIL-265: +invariant rule/declaredIn
    expect(doc.verb).toBe("consumers");
    expect(doc.results.map((r: { ref: string }) => r.ref)).toEqual(["read-model/view.thing-list"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "consumers", modelFile, "--event", "Thing Done", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("producers: includes the ui trigger, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "producers", event: "Thing Done" });
    expect(doc.results[0].uiTriggers.map((t: { ref: string }) => t.ref)).toEqual(["ready-slice/ui.screen"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "producers", modelFile, "--event", "Thing Done", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("downstream: --depth limits the closure, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "downstream", of: "Screen", depth: 1 });
    expect(doc.results.map((r: { ref: string }) => r.ref)).toEqual(["ready-slice/command.do-thing"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "downstream", modelFile, "--of", "Screen", "--depth", "1", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("upstream: walks back to the ui, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const { doc } = await callJson(client, "query", { files: [modelFile], verb: "upstream", of: "Thing Done" });
    expect(doc.results.map((r: { ref: string }) => r.ref)).toContain("ready-slice/ui.screen");
  });

  it("downstream: follows a `loops-to` edge (MIL-199), byte-identical to the CLI", async () => {
    const modelFile = join(dir, "loop.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "downstream", of: "Waitlist Entry Expired" });
    expect(doc.results.map((r: { ref: string }) => r.ref)).toContain("entries-to-notify/view.entries-to-notify");
    expect(doc.results.find((r: { ref: string }) => r.ref === "entries-to-notify/view.entries-to-notify").via).toBe("loops-to");

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "downstream", modelFile, "--of", "Waitlist Entry Expired", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("slices: storyline filter (GH #277), byte-identical to the CLI, unknown name is a tool error", async () => {
    const modelFile = join(dir, "story.em");
    writeFileSync(modelFile, `storyline "Main" {\n  slice "Place" {\n    ui U @P\n    command Do It\n    event It Done\n  }\n  slice "Show" {\n    view Things from "It Done"\n    ui V @P\n  }\n}\n`);
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "slices", storyline: "main" });
    expect(doc.results.map((r: { storyline: string }) => r.storyline)).toEqual(["Main", "Main"]);
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "slices", modelFile, "--storyline", "main", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
    const bad = await callJson(client, "query", { files: [modelFile], verb: "slices", storyline: "nope" });
    expect(bad.result.isError).toBe(true);
  });

  it("slices: filters AND-combine, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "slices", status: "ready-to-implement" });
    expect(doc.results.map((r: { ref: string }) => r.ref)).toEqual(["ready-slice"]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "slices", modelFile, "--status", "ready-to-implement", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("invariant: with testsDir, returns citations via the coverage machinery, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const testsDir = join(dir, "tests");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "invariant", id: "INV-1", testsDir });
    expect(doc.results[0].citations).toEqual([{ file: "ready-slice.test.ts", line: 1 }]);

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "invariant", modelFile, "--id", "INV-1", "--tests", testsDir, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("invariant: an unknown id is a tool error", async () => {
    const { result } = await callJson(client, "query", { files: [join(dir, "ready.em")], verb: "invariant", id: "INV-NO-SUCH" });
    expect(result.isError).toBe(true);
  });

  it("field: reports type/tag facts, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "clean.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "field", of: "Place Order", name: "customerId" });
    expect(doc.results).toEqual([]); // "customerId" isn't declared on this fixture's command — legitimately empty

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "field", modelFile, "--of", "Place Order", "--name", "customerId", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("path: shortest path, byte-identical to the CLI", async () => {
    const modelFile = join(dir, "ready.em");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "path", from: "Screen", to: "Thing List" });
    expect(doc.results[0].refs[0]).toBe("ready-slice/ui.screen");
    expect(doc.results[0].refs.at(-1)).toBe("read-model/view.thing-list");

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "path", modelFile, "--from", "Screen", "--to", "Thing List", "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("an ambiguous bare name is a tool error listing every candidate ref", async () => {
    const { result } = await callJson(client, "query", { files: [join(dir, "ambiguous.em")], verb: "consumers", event: "Screen" });
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain("a/ui.screen");
    expect(text).toContain("b/ui.screen");
  });

  it("refuses (tool error) when a model has errors, same as the CLI", async () => {
    const { result } = await callJson(client, "query", { files: [join(dir, "error.em")], verb: "slices" });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("not querying");
  });

  it("multi-model: results are <modelKey>:ref-qualified, byte-identical to the CLI", async () => {
    const files = [join(dir, "clean.em"), join(dir, "clean2.em")];
    const { result, doc } = await callJson(client, "query", { files, verb: "slices" });
    const refs = doc.results.map((r: { ref: string }) => r.ref);
    expect(refs).toContain("clean:place");
    expect(refs).toContain("clean2:ship");

    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "slices", ...files, "--json"], dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("a missing file is a tool error, not a crash", async () => {
    const { result } = await callJson(client, "query", { files: [join(dir, "no-such-file.em")], verb: "slices" });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("cannot read");
  });
});

describe("system_codeowners tool (MIL-234)", () => {
  it("byte-identical to `em system codeowners --check --json`, and never writes", async () => {
    const repo = makeMultiModelRepo();
    rmSync(join(repo.dir, "CODEOWNERS"), { force: true }); // the example ships its generated file
    try {
      const { result, doc } = await callJson(client, "system_codeowners", { manifest: join(repo.dir, "system.yaml"), output: join(repo.dir, "CODEOWNERS") });
      expect(result.isError).toBeFalsy();
      expect(doc.codeownersSchemaVersion).toBe("1.0");
      expect(doc.status).toBe("missing");
      expect(existsSync(join(repo.dir, "CODEOWNERS"))).toBe(false);
      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["system", "codeowners", join(repo.dir, "system.yaml"), "-o", join(repo.dir, "CODEOWNERS"), "--check", "--json"], repo.dir);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      repo.cleanup();
    }
  });

  it("refuses (tool error) when a model has no usable owner", async () => {
    const repo = makeMultiModelRepo();
    try {
      writeFileSync(repo.checkout, readFileSync(repo.checkout, "utf8").replace('owner "@example/storefront"', 'owner "Storefront team"'));
      const result = (await client.callTool({ name: "system_codeowners", arguments: { manifest: repo.manifest } })) as CallToolResult;
      expect(result.isError).toBe(true);
      expect((result.content[0] as { text: string }).text).toContain('model "checkout" has no usable owner');
    } finally {
      repo.cleanup();
    }
  });
});

// MIL-265: the two read surfaces whose answers change with model-declared invariants stay
// byte-identical across CLI and MCP.
describe("model-declared invariants — CLI/MCP byte identity (MIL-265)", () => {
  let invDir: string;
  beforeAll(() => {
    invDir = mkdtempSync(join(tmpdir(), "em-mcp-inv-"));
    writeInvariantFixture(invDir, true);
  });
  afterAll(() => rmTemp(invDir));

  it("query invariant: byte-identical to `em query invariant --json`, rule + declaredIn: model", async () => {
    const modelFile = join(invDir, "model.em");
    const testsDir = join(invDir, "tests");
    const { result, doc } = await callJson(client, "query", { files: [modelFile], verb: "invariant", id: "INV-ORD-1", testsDir });
    expect(result.isError).toBeFalsy();
    expect(doc.results[0]).toMatchObject({ sliceRef: "place-order", rule: "Order total must be positive", declaredIn: "model" });
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["query", "invariant", modelFile, "--id", "INV-ORD-1", "--tests", testsDir, "--json"], invDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("coverage: byte-identical to `em coverage --json`, model ids credited to the owning slice", async () => {
    const modelFile = join(invDir, "model.em");
    const testsDir = join(invDir, "tests");
    const { result, doc } = await callJson(client, "coverage", { file: modelFile, testsDir });
    expect(doc.slices.find((s: any) => s.key === "cancel-order").invariants.map((i: any) => i.id)).toEqual(["INV-1"]);
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["coverage", modelFile, "--tests", testsDir, "--json"], invDir);
    expect(cli.status).toBe(0); // uncited INV-ORD-2 fails only under --strict
    expect(cli.stdout).toBe(mcpText + "\n");
  });
});

describe("slice_sync tool (MIL-266)", () => {
  const exampleDir = join(ROOT, "examples", "multi-model");

  it("byte-identical to `em slice sync <file> --check --json` on a shipped example (every region current)", async () => {
    const file = join(exampleDir, "models", "checkout", "checkout.em");
    const { result, doc } = await callJson(client, "slice_sync", { file });
    expect(result.isError).toBeFalsy();
    expect(doc).toMatchObject({ sliceSyncSchemaVersion: "1.0", docs: [{ key: "checkout", path: "slices/checkout.md", status: "ok" }] });
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["slice", "sync", file, "--check", "--json"], exampleDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });

  it("check-only: reports a stale doc without writing it, byte-identical to the CLI's --check --json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "em-mcp-slice-sync-"));
    try {
      cpSync(join(exampleDir, "models", "checkout"), dir, { recursive: true });
      const emFile = join(dir, "checkout.em");
      writeFileSync(emFile, readFileSync(emFile, "utf8").replace("    total: decimal\n    note?: text\n  }", "    amount: decimal\n    note?: text\n  }"));
      const before = readFileSync(join(dir, "slices", "checkout.md"), "utf8");
      const { result, doc } = await callJson(client, "slice_sync", { file: emFile, sliceKey: "checkout" });
      expect(result.isError).toBeFalsy();
      expect(doc.docs[0].status).toBe("stale");
      expect(readFileSync(join(dir, "slices", "checkout.md"), "utf8")).toBe(before);
      const mcpText = (result.content[0] as { type: "text"; text: string }).text;
      const cli = em(["slice", "sync", emFile, "checkout", "--check", "--json"], dir);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe(mcpText + "\n");
    } finally {
      rmTemp(dir);
    }
  });

  it("an unknown slice key is a tool error with the CLI's message", async () => {
    const file = join(exampleDir, "models", "checkout", "checkout.em");
    const { result } = await callJson(client, "slice_sync", { file, sliceKey: "nope" });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('no slice with export key "nope" in this model');
  });

  it("export_model carries slice.doc.scenarios, byte-identical to `em export`", async () => {
    const file = join(exampleDir, "models", "fulfillment", "fulfillment.em");
    const { result, doc } = await callJson(client, "export_model", { file });
    expect(result.isError).toBeFalsy();
    expect(doc.model.slices[0].doc.scenarios.map((s: { title: string }) => s.title)).toEqual([
      "A submitted order is accepted",
      "A redelivered order is accepted once (INV-FUL-1)",
    ]);
    expect(doc.model.slices[1].doc.scenarios).toBeNull();
    const mcpText = (result.content[0] as { type: "text"; text: string }).text;
    const cli = em(["export", file], exampleDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText + "\n");
  });
});

// MIL-268: `engagement_plan`/`engagement_status` are byte-identical to `em engagement plan|status
// --json` (same builders), and `em status --json` carries the open-engagements block on both
// surfaces. Own directory: the engagement and the lending model must not leak into other fixtures.
describe("engagement_plan / engagement_status tools (MIL-268)", () => {
  let lendDir: string;
  beforeAll(() => {
    lendDir = mkdtempSync(join(tmpdir(), "em-mcp-engagement-"));
    writeLendingFixture(lendDir);
    const r = em(["engagement", "new", "lending.em", "loans", "--slices", LENDING_ENGAGEMENT_KEYS.join(","), "--by", "Alex Rivera"], lendDir);
    expect(r.status).toBe(0);
    expect(em(["engagement", "set", "lending.em", "loans", "reserve-tool", "--state", "merged", "--pr", "https://example.test/pr/1"], lendDir).status).toBe(0);
  });
  afterAll(() => rmTemp(lendDir));

  const mcpText = (result: CallToolResult) => (result.content?.[0] as { type: "text"; text: string }).text;

  it("engagement_plan is byte-identical to `em engagement plan --json`", async () => {
    const file = join(lendDir, "lending.em");
    const { result, doc } = await callJson(client, "engagement_plan", { file, slug: "loans" });
    expect(result.isError).toBeFalsy();
    expect(doc.engagementPlanSchemaVersion).toBe("1.7");
    // MIL-280: one upstream merged, one still open — base is main either way, and nothing is held.
    expect(doc.slices.find((s: { key: string }) => s.key === "reservations")).toMatchObject({ base: "main", held: null });
    const cli = em(["engagement", "plan", file, "loans", "--json"], lendDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText(result) + "\n");
  });

  it("engagement_status is byte-identical to `em engagement status --json`", async () => {
    const file = join(lendDir, "lending.em");
    const { result, doc } = await callJson(client, "engagement_status", { file, slug: "loans" });
    expect(result.isError).toBeFalsy();
    expect(doc.engagementStatusSchemaVersion).toBe("1.2");
    expect(doc.closable).toBe(false);
    const cli = em(["engagement", "status", file, "loans", "--json"], lendDir);
    expect(cli.stdout).toBe(mcpText(result) + "\n");
  });

  it("status carries engagements on both surfaces, byte-identical", async () => {
    const file = join(lendDir, "lending.em");
    const { result, doc } = await callJson(client, "status", { files: [file] });
    expect(doc.engagements).toEqual({ open: 1, slugs: ["loans"] });
    expect(em(["status", file, "--json"], lendDir).stdout).toBe(mcpText(result) + "\n");
  });

  it("a missing engagement is a tool error with the CLI's message", async () => {
    const { result } = await callJson(client, "engagement_plan", { file: join(lendDir, "lending.em"), slug: "ghost" });
    expect(result.isError).toBe(true);
    expect(mcpText(result)).toContain('em engagement plan: no engagement "ghost"');
  });

  // GH #454: `engagement_brief` mirrors `em engagement brief --json` byte-for-byte, including the
  // optional `slice`/`inlineContext` params and the "not in engagement" tool error.
  it("engagement_brief is byte-identical to `em engagement brief --json`", async () => {
    const file = join(lendDir, "lending.em");
    const { result, doc } = await callJson(client, "engagement_brief", { file, slug: "loans" });
    expect(result.isError).toBeFalsy();
    expect(doc.engagementBriefSchemaVersion).toBe("1.1");
    expect(doc.slices.length).toBeGreaterThan(1);
    const cli = em(["engagement", "brief", file, "loans", "--json"], lendDir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toBe(mcpText(result) + "\n");
  });

  it("engagement_brief with `slice` narrows to one, byte-identical to the CLI's --slice", async () => {
    const file = join(lendDir, "lending.em");
    const { result, doc } = await callJson(client, "engagement_brief", { file, slug: "loans", slice: "reservations" });
    expect(result.isError).toBeFalsy();
    expect(doc.slices).toHaveLength(1);
    expect(doc.slices[0].key).toBe("reservations");
    const cli = em(["engagement", "brief", file, "loans", "--slice", "reservations", "--json"], lendDir);
    expect(cli.stdout).toBe(mcpText(result) + "\n");
  });

  it("engagement_brief with an unknown `slice` is a tool error naming the engagement", async () => {
    const { result } = await callJson(client, "engagement_brief", { file: join(lendDir, "lending.em"), slug: "loans", slice: "ghost" });
    expect(result.isError).toBe(true);
    expect(mcpText(result)).toBe('em engagement brief: slice "ghost" is not in engagement "loans"');
  });
});
