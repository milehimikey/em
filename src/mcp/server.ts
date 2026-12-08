// SPDX-License-Identifier: MIT
// MIL-21: MCP server for em models — agent-facing structured access to `em export`'s data
// layer over the Model Context Protocol, for tool surfaces beyond Claude Code + a shell
// (the Slicewright story's cross-agent demonstration).
//
// Deliberately outside the CLI core: nothing here imports src/cli.ts or commander. Every tool
// is a thin adapter — compile the named file fresh (stateless per call, no session state, no
// caching) and hand back the EXACT SAME JSON document the matching `em <cmd> --json` CLI
// surface emits (src/emit/json.ts, src/emit/validateJson.ts), so there is exactly one schema
// per surface and no drift between "em from a shell" and "em over MCP". No new judgment lives
// here: this module only wires existing builders to MCP's tool-call shape.
//
// Diagnostic scope per tool deliberately mirrors src/cli.ts's own per-command choice, not a
// single shared "compile everything" helper:
//   - `validate`/`slice_ready`/`list_markers` fold in the same fs-aware checks `em validate`
//     does (lineage, frontmatter coherence, note bindings, doc↔model consistency) — see
//     compileWithValidation() below.
//   - `export_model`/`export_slice` gate refusal on compile()'s own diagnostics only, same as
//     `em export` — the doc-join/note-binding diagnostics buildExport() adds are folded into
//     the returned document, never into the refusal gate itself.
//
// Every tool takes the model file path as an input parameter; nothing is held across calls.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { compileModelFile, compileModelText } from "../pipeline.js";
import { ModelLoadError, SourceReader } from "../model/loadModel.js";
import { ParseError } from "../parser/parser.js";
import { Diagnostic, hasErrors } from "../model/validate.js";
import { NormalizedModel } from "../model/model.js";
import { RefsResult } from "../model/refs.js";
import { diffModels, LineageResolvers } from "../model/diff.js";
import { buildExport, buildSliceExport, GENERATOR_VERSION } from "../emit/json.js";
import { buildDocJsonExport } from "../emit/docJson.js";
import { buildValidateJson, buildShapeJson, buildSliceReadyJson, buildValidateListJson, collectMarkers } from "../emit/validateJson.js";
import { buildDiffJson } from "../emit/diffJson.js";
import { runApiCheck, runApiSurface } from "../cli/api.js";
import { buildApiCheckJson } from "../emit/apiCheckJson.js";
import { buildApiSurfaceJson } from "../emit/apiSurfaceJson.js";
import { buildShapeReport, readWaiveFile } from "../cli/shape.js";
import { acceptFindings, notesConcerning } from "../catalog/acceptedFindings.js";
import { validateLineage } from "../catalog/lineageValidate.js";
import { validateFrontmatterCoherence } from "../catalog/frontmatterCoherenceValidate.js";
import { validateNoteBindings } from "../catalog/noteBindingValidate.js";
import { validateDocModelConsistency } from "../catalog/docModelConsistencyValidate.js";
import { validateOrphanedSliceDocs } from "../catalog/orphanedSliceDocValidate.js";
import { validateCodeMap } from "../codemap/codeMapValidate.js";
import { validateModelVersionStale } from "../catalog/modelVersionValidate.js";
import { validateInvariants } from "../catalog/invariantsValidate.js";
import { loadRoster } from "../roster/roster.js";
import { statusPolicyEntry } from "../policy/policy.js";
import { computeSliceReadiness } from "../catalog/sliceReadyValidate.js";
import { engagementMembersFor, engagementPlanFor, engagementStatusFor } from "../cli/engagement.js";
import { checkFoundation, foundationRepoFilter } from "../cli/engagementFoundation.js";
import { readOpenEngagements } from "../cli/engagementFile.js";
import { engagementBriefFor } from "../cli/engagementBrief.js";
import { buildEngagementBriefJson, buildEngagementFoundationJson, buildEngagementPlanJson, buildEngagementStatusJson } from "../emit/engagementJson.js";
import { buildSliceSyncJson, runSliceSync } from "../cli/sliceSync.js";
import { buildCoverageReport, resolveScopedSlices, resolveCoverageSliceKey, CoverageReport } from "../cli/coverage.js";
import { buildCoverageJson } from "../emit/coverageJson.js";
import { readContract, contractPath } from "../cli/contract.js";
import { UpgradeContext, resolveRepoRoot, detectUpgrade } from "../cli/upgrade.js";
import { buildUpgradeJson } from "../emit/upgradeJson.js";
import {
  resolveSliceStatusFacts,
  countOpenIssues,
  resolveConformanceEntry,
  aggregateInvariantTotals,
  buildStatusReport,
  resolveModelVersionStatusEntry,
  resolveEmVersionStatusEntry,
  EmVersionStatusEntry,
  SliceStatusFact,
  StatusDiagnostic,
} from "../cli/status.js";
import { buildStatusJson } from "../emit/statusJson.js";
import { findCertifiedVersion, latestModelVersionNumber } from "../cli/modelVersion.js";
import { planDiffArgs, resolveRevision, resolveDocAtRevision } from "../cli/diff-inputs.js";
import { readSliceDoc } from "../catalog/readSliceDoc.js";
import { buildGlossary, detectKindConflicts, detectFieldTypeConflicts, applyGlossaryWaivers, GlossaryModelInput } from "../model/glossary.js";
import { buildGlossaryJson, GlossaryFileSide } from "../emit/glossaryJson.js";
import { changelogBaseline, listModelCommits } from "../cli/changelog-git.js";
import { buildChangelogDoc } from "../cli/changelogBuild.js";
import { buildConformScope, changedPathsSince, ConformScopeJson, resolveSliceDocFacts, SliceDocFacts } from "../cli/conformScope.js";
import { buildConformScopeAcrossRepos, planRepoConformance } from "../cli/conformRepos.js";
import { findRepoRoot } from "../system/repoResolver.js";
import { loadStateFile, parseState, modelPathMismatch } from "../cli/stateFile.js";
import { buildFreshnessJson } from "../emit/freshnessJson.js";
import { computeMetrics } from "../cli/metrics.js";
import { buildMetricsJson } from "../emit/metricsJson.js";
import { runSystemScope } from "../cli/scopeInputs.js";
import { buildScopeJson } from "../emit/scopeJson.js";
import { checkFindingsFile, buildCheckFindingsJson } from "../cli/findings.js";
import { runBindingsCheck, buildBindingsCheckJson } from "../cli/bindings.js";
import { buildBindingRepos } from "../cli/bindingRepos.js";
import { resolveSliceKey } from "../model/resolveSlice.js";
import { checkPrdTriage, buildCheckPrdTriageJson } from "../cli/prdTriage.js";
import { compileForQuery } from "../query/pipeline.js";
import type { ModelIndex } from "../model/queryIndex.js";
import { buildQuerySystem, QuerySystem } from "../query/system.js";
import {
  queryConsumers,
  queryProducers,
  queryDownstream,
  queryUpstream,
  querySlices,
  queryInvariant,
  queryField,
  queryPath,
} from "../query/verbs.js";
import { buildQueryJson } from "../emit/queryJson.js";
import { gitProducerCommit, loadSystem, statusSystemBlock } from "../cli/systemInputs.js";
import { verifySystem } from "../system/verify.js";
import { buildSystemJson } from "../emit/systemJson.js";
import { runCodeowners } from "../system/codeowners.js";
import { buildCodeownersJson } from "../emit/codeownersJson.js";

/** MCP server identity: name "em", version = the installed package's own version — same
 *  `GENERATOR_VERSION` `em export`'s `generator.version` field already reads from package.json,
 *  so `em --version`/`em export`'s `generator.version`/this server's version never drift apart. */
export const SERVER_NAME = "em";
export const SERVER_VERSION = GENERATOR_VERSION;

/** Path to the packaged `event-modeling-implement` skill directory bundled with whatever em
 *  package is actually running — same resolution as src/cli.ts's own packagedSkillsRoot(),
 *  computed independently here (this module never imports cli.ts) since `contract` needs it for
 *  readContract()/contractPath(). One directory level deeper than cli.ts's own version
 *  (src/mcp/server.ts, not src/cli.ts, so dist/mcp/server.js sits one level further from the
 *  package root than dist/cli.js does). The implementation contract (reference/implement.md,
 *  MIL-129) lives specifically under `event-modeling-implement/` since the skill split
 *  (MIL-157) — see src/cli/skillDirs.ts. */
function packagedSkillDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".claude", "skills", "event-modeling-implement");
}

/** The `.claude/skills/` root itself (not one specific skill directory inside it) — same
 *  resolution as src/cli.ts's own packagedSkillsRoot(), computed independently here for the
 *  same reason packagedSkillDir() above is: `upgrade`'s `skill-bundle` step needs the whole
 *  bundle root, not just `event-modeling-implement/`. */
function packagedSkillsRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".claude", "skills");
}

function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

interface CompiledSource {
  model: NormalizedModel;
  refs: RefsResult;
  source: string;
  /** compile()'s own diagnostics — parse/validate/refs, nothing fs-aware. Exactly what
   *  src/cli.ts's compileFile() returns as `diagnostics`, and what `em export`'s refusal gate
   *  checks. */
  diagnostics: Diagnostic[];
}

/** Read + compile `file`, mirroring src/cli.ts's compileFile() but returning a result instead
 *  of calling process.exit(): a missing file or parse error becomes an `{ error }`, never a
 *  crash or a process exit (MCP tools must survive both — see this module's header). */
function compileFile(file: string): CompiledSource | { error: string } {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    return { error: `cannot read ${file}` };
  }
  try {
    const { model, refs, diagnostics } = compileModelFile(file); // GH #421: root + storyline model files
    return { model, refs, source, diagnostics };
  } catch (e) {
    if (e instanceof ParseError) return { error: `parse error in ${file} ${e.message}` };
    if (e instanceof ModelLoadError) return { error: e.message };
    throw e;
  }
}

/** Same as compileFile(), but for source text already in hand (e.g. `git show`'s stdout) rather
 *  than a path to read — shared by the `diff` tool's git-revision form, which never has a real
 *  file on disk for the revision side. `label` is used only for the parse-error message. */
function compileText(source: string, label: string, read: SourceReader): CompiledSource | { error: string } {
  try {
    const { model, refs, diagnostics } = compileModelText(source, read, label); // GH #421
    return { model, refs, source, diagnostics };
  } catch (e) {
    if (e instanceof ParseError) return { error: `parse error in ${label} ${e.message}` };
    if (e instanceof ModelLoadError) return { error: e.message };
    throw e;
  }
}

/** GH #421: storyline model files of `file` as of git revision `rev` (throws when git cannot). */
function gitReader(file: string, rev: string): SourceReader {
  return (rel) => {
    const r = resolveRevision(join(dirname(file), rel), rev);
    if (!r.ok) throw new Error(r.message);
    return r.content;
  };
}

/** compileFile() plus the same fs-aware checks `em validate` folds into its own diagnostic set
 *  unconditionally (lineage, frontmatter coherence, note bindings, doc↔model consistency,
 *  orphaned slice docs — MIL-183) — shared by the `validate`, `slice_ready`, and `list_markers`
 *  tools, same as src/cli.ts's `validate` action computes them once and reuses the result for all
 *  three of its own modes (--slice-ready, --list-*, plain). */
function compileWithValidation(file: string): (CompiledSource & { allDiagnostics: Diagnostic[] }) | { error: string } {
  const compiled = compileFile(file);
  if ("error" in compiled) return compiled;
  const { model, refs } = compiled;
  const baseDir = dirname(file);
  const allDiagnostics = [
    ...compiled.diagnostics,
    ...validateLineage(model, refs, baseDir),
    ...validateFrontmatterCoherence(model, refs, baseDir),
    ...validateNoteBindings(model, refs, baseDir),
    ...validateDocModelConsistency(model, refs, baseDir),
    ...validateOrphanedSliceDocs(model, refs, baseDir),
    ...validateModelVersionStale(model, refs, baseDir, compiled.source),
    ...validateInvariants(model, refs, baseDir),
    ...validateCodeMap(model, refs, file),
  ];
  return { ...compiled, allDiagnostics };
}

/** Same compile-and-diagnose scaffolding `compileFile()`/`compileWithValidation()` give every
 *  other tool, but pointed at `query/pipeline.ts`'s lighter sub-pipeline (no layout allocation,
 *  no DOT emission — see that module's header) and returning a built `QuerySystem` (the exact
 *  same one `src/cli.ts`'s `query` command builds — MCP parity) instead of a single compiled
 *  model. Refuses (an `{ error }`, never a crash) the same way every other tool does when any
 *  input file fails to compile or has errors. */
function compileFilesForQueryMcp(files: string[]): { system: QuerySystem } | { error: string } {
  const entries: Array<{ file: string; model: NormalizedModel; refs: RefsResult; index: ModelIndex }> = [];
  for (const file of files) {
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      return { error: `cannot read ${file}` };
    }
    let compiled;
    try {
      compiled = compileForQuery(source, dirname(file));
    } catch (e) {
      if (e instanceof ParseError) return { error: `parse error in ${file} ${e.message}` };
      if (e instanceof ModelLoadError) return { error: e.message };
      throw e;
    }
    if (hasErrors(compiled.diagnostics)) {
      return { error: `not querying: "${file}" has errors — run \`validate\` first and fix them` };
    }
    entries.push({ file, model: compiled.model, refs: compiled.refs, index: compiled.index });
  }
  return { system: buildQuerySystem(entries) };
}

const fileParam = z.string().describe("path to the .em model file, resolved relative to the server's working directory");
const sliceKeyParam = z
  .string()
  .describe('the slice\'s export key (its stable JSON identity, e.g. "place-order" — see `em export`\'s slice.key)');

/** Registers all MCP tools on a fresh McpServer instance and returns it, unconnected — the
 *  caller (src/mcp/main.ts's stdio entry, or a test harness using an in-memory transport)
 *  decides how to connect it. Building the server is a pure, side-effect-free function so tests
 *  can exercise it directly with the SDK's in-memory transport, no child process required. */
export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "validate",
    {
      title: "Validate an em model",
      description:
        "Check a .em model against event-modeling rules and return the same JSON document " +
        "`em validate <file> --json` prints: a pass/fail summary plus every diagnostic (code, " +
        "message, line, refs, usageCategory). Works even when the model has errors — this is " +
        "the tool to call first when you just need to know what's wrong, or to confirm a model " +
        "is clean before exporting it. With `shape: true` (GH #282) it returns the " +
        "`em validate <file> --shape --json` document instead: only the advisory shape-family " +
        "lints, per-rule finding arrays with refs (`shapeSchemaVersion`), never a failure; " +
        "`waiveFile` (a path, only with `shape`) baselines accepted slice keys. Both documents read " +
        "the `shape-accepted:` / `accepted:` bullets of `.event-modeling.md` `## Decisions log` beside " +
        "the model (GH #595): an accepted finding is listed under `accepted` and not counted, and a " +
        "bullet that does nothing (stale, unknown rule, unparseable) is listed under `acceptedNotes`.",
      inputSchema: {
        file: fileParam,
        shape: z.boolean().default(false).describe("GH #282: return the shape-lint view (`em validate --shape --json`) instead of the full diagnostics"),
        waiveFile: z.string().optional().describe("with `shape`: path of a waive file (one slice key per line, `#` comments) whose shape findings are listed as waived, not counted"),
      },
    },
    async ({ file, shape, waiveFile }) => {
      const compiled = compileWithValidation(file);
      if ("error" in compiled) return errorResult(compiled.error);
      if (waiveFile && !shape) return errorResult("waiveFile applies only with shape: true");
      // GH #595: the accepted bullets of the state file beside the model, as `em validate` reads them.
      const acceptance = acceptFindings(file, compiled.allDiagnostics);
      if (shape) {
        const report = buildShapeReport(compiled.allDiagnostics, waiveFile ? readWaiveFile(waiveFile) : [], acceptance.accepted);
        return textResult(buildShapeJson(file, report, compiled.allDiagnostics.filter((d) => d.severity === "error").length, acceptance.notes));
      }
      return textResult(buildValidateJson(file, acceptance.diagnostics, acceptance.accepted, acceptance.notes));
    },
  );

  server.registerTool(
    "slice_ready",
    {
      title: "Check whether a slice is ready to implement",
      description:
        "Return the machine-readable readiness verdict for one slice — the same JSON document " +
        "`em validate <file> --slice-ready <key> --json` prints: 6 named gates (doc bound, " +
        "frontmatter usable, status ready-to-implement, no unchecked Open Questions, ratified, " +
        "contract current for a public-touching slice), the " +
        "overall `ready` boolean, `blockedBy` (the diagnostic codes that flipped it — `ready` can be " +
        "false with every gate true, GH #377) and the scoped diagnostics behind it. A finding accepted " +
        "by a `shape-accepted:` / `accepted:` bullet in `.event-modeling.md` `## Decisions log` is listed " +
        "under `accepted` and never gates (GH #595). Call this before " +
        "implementing a slice — never infer readiness yourself from `export_slice`'s content.",
      inputSchema: {
        file: fileParam,
        sliceKey: sliceKeyParam,
        requireRatifiedHash: z
          .boolean()
          .default(false)
          .describe("GH #256 strict mode (`em validate --slice-ready --require-ratified-hash`): a ready-to-implement doc with no `ratifiedHash:` is not ready"),
        roster: z
          .string()
          .optional()
          .describe("GH #259: path of the ratifier roster to check `ratifiedBy` against (`em validate --slice-ready --roster`); omitted = the nearest ratifiers.yaml above the model, none = unrestricted"),
      },
    },
    async ({ file, sliceKey, requireRatifiedHash, roster }) => {
      const compiled = compileWithValidation(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, allDiagnostics, source, diagnostics } = compiled;
      const baseDir = dirname(file);
      const contractInput = { file, source, diagnostics };
      const acceptance = acceptFindings(file, allDiagnostics); // GH #595
      const { scoped, advisories, ready, blockedBy, accepted, result } = computeSliceReadiness(model, refs, baseDir, sliceKey, contractInput, acceptance.diagnostics, { requireRatifiedHash, rosterPath: roster }, acceptance.accepted);
      return textResult(
        buildSliceReadyJson(file, sliceKey, result?.gates ?? null, scoped, ready, result?.continuationOf ?? null, result?.reviewSkipped ?? null, advisories, blockedBy, accepted, notesConcerning(acceptance.notes, sliceKey)),
      );
    },
  );

  server.registerTool(
    "slice_sync",
    {
      title: "Check slice docs' generated regions against the model",
      description:
        "Return the same JSON document `em slice sync <file> [<key>] --check --json` prints: for " +
        "each bound slice doc (or only the one `sliceKey` resolves to), whether its GENERATED " +
        "regions (command/event/view field tables, the Invariants list) match the model — `ok`, " +
        "`stale`, `no-regions` or `malformed` per doc, and `ok`/`stale`/`missing`/`orphan` per " +
        "region. Check-only: never writes. Run `em slice sync <file>` to regenerate stale regions.",
      inputSchema: { file: fileParam, sliceKey: sliceKeyParam.optional() },
    },
    async ({ file, sliceKey }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      if (hasErrors(compiled.diagnostics)) {
        return errorResult(`not syncing: "${file}" has errors — run \`validate\` first and fix them`);
      }
      const outcome = runSliceSync(compiled.model, compiled.refs, dirname(file), sliceKey, true);
      if (!outcome.ok) return errorResult(outcome.message);
      return textResult(buildSliceSyncJson(file, outcome.docs));
    },
  );

  server.registerTool(
    "list_markers",
    {
      title: "List issue/divergence/public markers",
      description:
        "Return the structured marker enumeration `em validate <file> --list-issues " +
        "--list-divergences --list-public --json` prints: every open `issue` annotation, " +
        "accepted `divergence` annotation, and `public`-marked command/event/view in the model, each " +
        "with its slice/element ref and line. All three kinds default to included — pass " +
        "`issues`/`divergences`/`public: false` to narrow. Never fails the model on its own; " +
        "genuine errors still appear in the `diagnostics` field.",
      inputSchema: {
        file: fileParam,
        issues: z.boolean().default(true).describe("include open `issue` markers"),
        divergences: z.boolean().default(true).describe("include accepted `divergence` markers"),
        public: z.boolean().default(true).describe("include `public`-marked commands/events/views"),
      },
    },
    async ({ file, issues, divergences, public: pub }) => {
      const compiled = compileWithValidation(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, allDiagnostics } = compiled;
      const errorsOnly = allDiagnostics.filter((d) => d.severity === "error");
      const markers = collectMarkers(model, refs, { issues, divergences, public: pub });
      return textResult(buildValidateListJson(file, markers, errorsOnly));
    },
  );

  server.registerTool(
    "export_model",
    {
      title: "Export the full normalized model",
      description:
        "Return the same JSON document `em export <file>` prints: a versioned, deterministic " +
        "snapshot of the whole normalized model — types, slices (pattern, fields, doc, " +
        "elements), arrows, the complete semantic edge list (`model.edges`, the canonical graph " +
        "— read it rather than re-deriving connections from slice membership), and export-stable " +
        "refs. Refuses (tool error) when the model has " +
        "errors, same as the CLI — call `validate` first, or use `export_slice` to read one " +
        "already-ratified slice while the rest of the model is still broken. With `docJson: true` " +
        "(GH #401) it returns the structured slice-doc export instead (`em export --doc-json`): " +
        "per slice the frontmatter join plus the parsed sections as data (fields, invariants, " +
        "scenarios, error flows, open questions) and a model-level invariant catalog, under its " +
        "own `DOC_EXPORT_SCHEMA_VERSION`. `includeHtml: true` adds each slice doc's rendered HTML " +
        "body (excluded by default, and only read with `docJson`).",
      inputSchema: {
        file: fileParam,
        docJson: z
          .boolean()
          .optional()
          .describe("return the structured slice-doc export (`em export --doc-json`) instead of the model snapshot"),
        includeHtml: z
          .boolean()
          .optional()
          .describe("with `docJson`, include each slice doc's rendered HTML body (excluded by default)"),
      },
    },
    async ({ file, docJson, includeHtml }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, diagnostics, source } = compiled;
      if (hasErrors(diagnostics)) {
        return errorResult(`not exporting: "${file}" has errors — run \`validate\` first and fix them`);
      }
      if (docJson) {
        const exportedDoc = buildDocJsonExport(model, refs, diagnostics, source, file, { includeHtml });
        return textResult(exportedDoc.text);
      }
      const exported = buildExport(model, refs, diagnostics, source, file);
      return textResult(exported.text);
    },
  );

  server.registerTool(
    "export_slice",
    {
      title: "Export one slice, scoped",
      description:
        "Return the same JSON document `em export <file> --slice <key>` prints: just that " +
        "slice's object (pattern, fields, doc, elements) plus the export envelope. Refuses " +
        "(tool error) only if THIS slice has an error, or if `sliceKey` names no slice in the " +
        "model — an unrelated slice's breakage elsewhere never blocks it. Use this to " +
        "implement one already-ratified slice while the rest of a large, still-WIP model has " +
        "unrelated errors.",
      inputSchema: { file: fileParam, sliceKey: sliceKeyParam },
    },
    async ({ file, sliceKey }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, diagnostics, source } = compiled;
      const scopedErrors = diagnostics.filter(
        (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
      );
      if (scopedErrors.length > 0) {
        return errorResult(`not exporting: slice "${sliceKey}" has errors — fix them first`);
      }
      const sliceExport = buildSliceExport(model, refs, diagnostics, source, file, sliceKey);
      if (!sliceExport.found) {
        return errorResult(`no slice with export key "${sliceKey}" in "${file}"`);
      }
      return textResult(sliceExport.text!);
    },
  );

  server.registerTool(
    "coverage",
    {
      title: "Check invariant-to-test citation coverage",
      description:
        "Return the same JSON document `em coverage <file> --tests <dir> --json` prints: for " +
        "every slice whose joined doc status is implemented (or, with includeReady, also " +
        "ready-to-implement), or with `slice`, only that one slice whatever its status, each INV-* invariant ID found in the doc body, whether a test " +
        "file under `testsDir` cites it (word-boundary match on the exact ID), and every " +
        "citing file:line. Mechanizes reference/implement.md's definition-of-done citation " +
        "check — confirms an ID is cited, not that the citing test is good or passing (that " +
        "stays with review and CI). Refuses (tool error) if the model has errors, or if " +
        "`testsDir` doesn't exist AND at least one doc is in scope (MIL-207: a fresh scaffold " +
        "with zero implemented docs has nothing to check yet, so a missing testsDir is fine).",
      inputSchema: {
        file: fileParam,
        testsDir: z.string().describe("directory to scan recursively for test files citing invariant IDs"),
        includeReady: z
          .boolean()
          .optional()
          .describe("also count ready-to-implement docs, not just implemented (MIL-207, forward-looking report)"),
        slice: z
          .string()
          .optional()
          .describe(
            "only this slice (export key), whether ready-to-implement or implemented — the pre-merge " +
              "check for a slice under build (MIL-255); includeReady is not needed with it. An unknown " +
              "key is a tool error; a continuation key resolves to its originating slice",
          ),
      },
    },
    async ({ file, testsDir, includeReady, slice }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, diagnostics } = compiled;
      if (hasErrors(diagnostics)) {
        return errorResult(`not checking coverage: "${file}" has errors — run \`validate\` first and fix them`);
      }
      const baseDir = dirname(file);
      const scope = !!includeReady;
      // MIL-255: same --slice resolution as the CLI — unknown key is an error, a continuation
      // key scopes to its originating slice.
      let onlyKey: string | undefined;
      let sliceScope: { requested: string; continuationOf: string | null } | null = null;
      if (slice !== undefined) {
        const target = resolveCoverageSliceKey(model, refs, slice);
        if (!target) return errorResult(`no slice with export key "${slice}" in this model`);
        onlyKey = target.key;
        sliceScope = { requested: slice, continuationOf: target.continuationOf };
      }
      const anyInScope = resolveScopedSlices(model, refs, baseDir, scope, onlyKey).some((s) => s.inScope);
      if (!existsSync(testsDir)) {
        if (anyInScope) return errorResult(`testsDir not found: ${testsDir}`);
        // MIL-207: nothing in scope yet — same leniency `em coverage` gives a fresh scaffold.
      } else if (!statSync(testsDir).isDirectory()) {
        return errorResult(`testsDir is not a directory: ${testsDir}`);
      }
      const report = buildCoverageReport(model, refs, baseDir, testsDir, scope, onlyKey);
      return textResult(buildCoverageJson(file, testsDir, report, scope, sliceScope));
    },
  );

  server.registerTool(
    "contract",
    {
      title: "Print the implementation contract",
      description:
        "Return the packaged implementation contract (reference/implement.md) verbatim — the " +
        "same text `em contract` prints to stdout. Read this before implementing any slice: it " +
        "defines what \"ready\" means, treats the slice doc as the read-only spec, and says " +
        "when to stop and hand a gap to a human instead of deciding it silently. Takes no " +
        "input.",
      inputSchema: {},
    },
    async () => {
      try {
        return textResult(readContract(packagedSkillDir()));
      } catch {
        return errorResult(`cannot read the packaged contract at ${contractPath(packagedSkillDir())} — broken em installation`);
      }
    },
  );

  server.registerTool(
    "status",
    {
      title: "Deterministic state-of-the-system rollup",
      description:
        "Return the same JSON document `em status <files...> --json` prints (MIL-163): slices " +
        "by lifecycle status, driftSignal breakdown, invariant coverage totals (when testsDir " +
        "is given), open `issue` markers + unchecked Open Questions, and last-conformance " +
        "commits-behind-HEAD per model. Refuses (tool error) when any model has errors, same " +
        "as the CLI — call `validate` first, or use `export_slice` for one broken model.",
      inputSchema: {
        files: z.array(fileParam).min(1).describe("one or more .em model file paths"),
        testsDir: z
          .string()
          .optional()
          .describe("directory to scan for INV-* test citations — enables invariant coverage totals"),
        repo: z
          .string()
          .optional()
          .describe("git repo to compute commits-behind-HEAD in (default: each model's own directory)"),
      },
    },
    async ({ files, testsDir, repo }) => {
      // MIL-207: the "directory not found" half of the testsDir check needs the compiled
      // model+refs to know whether it's actually a defect (see below) — the isDirectory half
      // doesn't, so it stays up front.
      if (testsDir !== undefined && existsSync(testsDir) && !statSync(testsDir).isDirectory()) {
        return errorResult(`testsDir is not a directory: ${testsDir}`);
      }

      const compiledFiles: Array<{ file: string; compiled: CompiledSource }> = [];
      for (const file of files) {
        const compiled = compileFile(file);
        if ("error" in compiled) return errorResult(compiled.error);
        if (hasErrors(compiled.diagnostics)) {
          return errorResult(`not reporting status: "${file}" has errors — run \`validate\` first and fix them`);
        }
        compiledFiles.push({ file, compiled });
      }

      if (testsDir !== undefined && !existsSync(testsDir)) {
        // Same leniency as `em coverage`/`em status`: only a defect when at least one model has
        // something in scope (`implemented`) to check.
        const anyInScope = compiledFiles.some(({ file, compiled }) =>
          resolveScopedSlices(compiled.model, compiled.refs, dirname(file), false).some((s) => s.inScope),
        );
        if (anyInScope) return errorResult(`testsDir not found: ${testsDir}`);
      }

      const sliceFacts: SliceStatusFact[] = [];
      const factsByFile = new Map<string, SliceStatusFact[]>();
      const statusDiagnostics: StatusDiagnostic[] = [];
      let openIssuesCount = 0;
      const coverageReports: CoverageReport[] = [];
      for (const { file, compiled } of compiledFiles) {
        const { model, refs } = compiled;
        const baseDir = dirname(file);
        const { facts, diagnostics: docDiags } = resolveSliceStatusFacts(file, model, refs, baseDir);
        sliceFacts.push(...facts);
        factsByFile.set(file, facts);
        for (const d of docDiags) statusDiagnostics.push({ file, ...d });
        // MIL-183: fold in orphaned-slice-doc warnings the same way the CLI's `status` action does.
        for (const d of validateOrphanedSliceDocs(model, refs, baseDir)) statusDiagnostics.push({ file, ...d });
        openIssuesCount += countOpenIssues(model);
        if (testsDir !== undefined) coverageReports.push(buildCoverageReport(model, refs, baseDir, testsDir));
      }
      const invariants = testsDir !== undefined ? aggregateInvariantTotals(testsDir, coverageReports) : null;

      // MIL-164: slice-PRs-behind-HEAD is scoped per model — THIS model's own facts, not the
      // merged `sliceFacts` above (which spans every input file when several are given).
      const conformance = compiledFiles.map(({ file, compiled }) => {
        const facts = factsByFile.get(file) ?? [];
        const sliceDocFacts: SliceDocFacts[] = facts.map((f) => ({ key: f.key, status: f.rawStatus, implementedIn: f.implementedIn, shipped: f.shipped, file: f.sliceFile, boundFiles: f.boundFiles }));
        return resolveConformanceEntry(file, repo === undefined ? [] : [repo], sliceDocFacts, undefined, { model: compiled.model, refs: compiled.refs });
      });
      // MIL-218: one model-version entry per input file — same computation cli.ts's `status`
      // action makes, for MCP parity.
      const modelVersion = compiledFiles.map(({ file, compiled }) => resolveModelVersionStatusEntry(file, compiled.model, compiled.refs, compiled.source));
      // MIL-219: same em-version resolution the CLI's `status` action makes, for MCP parity.
      const emVersion = compiledFiles
        .map(({ file }) => resolveEmVersionStatusEntry(file, GENERATOR_VERSION))
        .filter((e): e is EmVersionStatusEntry => e !== null);

      const report = buildStatusReport(files, sliceFacts, openIssuesCount, invariants, conformance, statusDiagnostics, modelVersion, emVersion, statusSystemBlock(files[0]), readOpenEngagements(files), loadRoster(dirname(files[0])).state, files.map((f) => statusPolicyEntry(f, dirname(f))));
      return textResult(buildStatusJson(report));
    },
  );

  server.registerTool(
    "upgrade",
    {
      title: "Dry-run em upgrade: what would bring this repo up to date",
      description:
        "Return the same JSON document `em upgrade <file> --json` prints (MIL-219, dry-run — " +
        "this tool never writes anything, unlike the CLI's `--apply`): from/to em versions, " +
        "every mechanical step (skill bundle, reaction shape, state-file bullets, generated CI " +
        "blocks, constitution scaffold) with whether it's applicable and why, and the human " +
        "list of things no command can safely decide by itself. REQUIRES `file`'s directory to " +
        "be inside a git repository. Unlike most tools here, this one does NOT refuse when the " +
        "model has validation errors — the old pre-1.7.1 reaction shape `reaction-shape` " +
        "migrates is itself such an error, so refusing would make it (and the `predates-1.6` " +
        "human item) unreachable for exactly the repos that need them. Only a parse error " +
        "(can't compile at all) is a tool error.",
      inputSchema: {
        file: z.string().describe("input .em model file"),
      },
    },
    async ({ file }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs } = compiled;

      const repoRootResult = resolveRepoRoot(dirname(file));
      if (!repoRootResult.ok) return errorResult(repoRootResult.message);

      const ctx: UpgradeContext = {
        modelFile: file,
        baseDir: dirname(file),
        repoRoot: repoRootResult.repoRoot,
        installedVersion: GENERATOR_VERSION,
        packagedSkillsRoot: packagedSkillsRoot(),
        model,
        refs,
      };
      const report = detectUpgrade(ctx);
      return textResult(buildUpgradeJson(file, report));
    },
  );

  server.registerTool(
    "diff",
    {
      title: "Compare two models structurally",
      description:
        "Return the same JSON document `em diff <old> <new> --json` (or `em diff <file> --from " +
        "<rev> [--to <rev>] --json`) prints: a rollup of counts plus every structural change — " +
        "slices/elements added, removed, or moved; field/from/note changes; issue lifecycle; " +
        "an event's public promotion/demotion; declared-type changes. Two mutually exclusive " +
        "forms: pass `oldFile` + `newFile` to compare two files directly (no git involved), or " +
        "`oldFile` + `from` (and optionally `to`) to diff ONE file across git revisions via " +
        "`git show <rev>:<path>` — that form REQUIRES `oldFile` to be tracked in a git " +
        "repository reachable from the server's working directory; `to` defaults to the file's " +
        "current on-disk content. Refuses (tool error) if either side fails to compile or has " +
        "validation errors, same as the CLI.",
      inputSchema: {
        oldFile: z.string().describe("old model file — or the file to diff, when using `from`"),
        newFile: z.string().optional().describe("new model file (omit when using `from`/`to`)"),
        from: z
          .string()
          .optional()
          .describe("diff `oldFile` against this git revision instead of `newFile` — requires a git repository"),
        to: z
          .string()
          .optional()
          .describe("diff against this git revision instead of the current file (requires `from`) — requires a git repository"),
      },
    },
    async ({ oldFile, newFile, from, to }) => {
      const plan = planDiffArgs(oldFile, newFile, { from, to });
      if ("error" in plan) return errorResult(plan.error);

      let oldResult: CompiledSource | { error: string };
      let newResult: CompiledSource | { error: string };
      let oldLabel: string;
      let newLabel: string;
      let lineage: LineageResolvers;

      if (plan.form === "files") {
        oldResult = compileFile(plan.oldFile);
        newResult = compileFile(plan.newFile);
        oldLabel = plan.oldFile;
        newLabel = plan.newFile;
        lineage = {
          oldDoc: (key) => readSliceDoc(dirname(plan.oldFile), key),
          newDoc: (key) => readSliceDoc(dirname(plan.newFile), key),
        };
      } else {
        const oldRev = resolveRevision(plan.file, plan.from);
        if (!oldRev.ok) return errorResult(oldRev.message);
        oldLabel = `${plan.file}@${plan.from}`;
        oldResult = compileText(oldRev.content, oldLabel, gitReader(plan.file, plan.from));

        if (plan.to) {
          const newRev = resolveRevision(plan.file, plan.to);
          if (!newRev.ok) return errorResult(newRev.message);
          newLabel = `${plan.file}@${plan.to}`;
          newResult = compileText(newRev.content, newLabel, gitReader(plan.file, plan.to));
        } else {
          newLabel = plan.file;
          newResult = compileFile(plan.file);
        }

        const toRev = plan.to;
        lineage = {
          oldDoc: (key) => resolveDocAtRevision(plan.file, key, plan.from),
          newDoc: (key) => (toRev ? resolveDocAtRevision(plan.file, key, toRev) : readSliceDoc(dirname(plan.file), key)),
        };
      }

      if ("error" in oldResult) return errorResult(oldResult.error);
      if ("error" in newResult) return errorResult(newResult.error);
      if (hasErrors(oldResult.diagnostics) || hasErrors(newResult.diagnostics)) {
        return errorResult(`not diffing: "${oldLabel}" and/or "${newLabel}" have errors — run \`validate\` first and fix them`);
      }

      const diff = diffModels(oldResult.model, newResult.model, oldResult.refs, newResult.refs, lineage);
      const oldSide = { label: oldLabel, source: oldResult.source, diagnostics: oldResult.diagnostics };
      const newSide = { label: newLabel, source: newResult.source, diagnostics: newResult.diagnostics };
      return textResult(buildDiffJson(diff, oldSide, newSide));
    },
  );

  server.registerTool(
    "glossary",
    {
      title: "Cross-model glossary of terms, with conflict detection",
      description:
        "Return the same JSON document `em glossary <files...> --json` prints: element, field, " +
        "persona, and context terms aggregated across the given models, plus kind-conflict and " +
        "field-type-conflict findings where the same normalized term disagrees across models. " +
        "Each file is compiled independently — never merged. Refuses (tool error) if any file " +
        "fails to compile or has validation errors, same as the CLI.",
      inputSchema: {
        files: z.array(z.string()).min(1).describe("one or more .em model file paths"),
        waive_file: z
          .string()
          .optional()
          .describe(
            "path to a baseline file of field names (one per line, `#` comments) whose field-type-conflict is deliberate; " +
              "waived terms are listed under `waived` and excluded from `conflicts`; kind-conflict is never waived; missing file = no waivers",
          ),
      },
    },
    async ({ files, waive_file }) => {
      const inputs: GlossaryModelInput[] = [];
      const sources: GlossaryFileSide[] = [];
      for (const file of files) {
        const compiled = compileFile(file);
        if ("error" in compiled) return errorResult(compiled.error);
        if (hasErrors(compiled.diagnostics)) {
          return errorResult(`not building glossary: "${file}" has errors — run \`validate\` first and fix them`);
        }
        inputs.push({ label: file, model: compiled.model });
        sources.push({ label: file, source: compiled.source });
      }
      const glossary = buildGlossary(inputs);
      const all = [...detectKindConflicts(glossary), ...detectFieldTypeConflicts(glossary)];
      const applied = applyGlossaryWaivers(all, waive_file ? readWaiveFile(waive_file) : []);
      return textResult(buildGlossaryJson(glossary, applied.conflicts, sources, waive_file ? applied.waived : undefined));
    },
  );

  server.registerTool(
    "changelog",
    {
      title: "Render a model's git history as a business-readable ledger",
      description:
        "Return the exact markdown text `em changelog <file>` prints to stdout: one section per " +
        "commit that touched the file (newest first), each with its structural delta (same " +
        "vocabulary as the `diff` tool) and any dated Decisions-log entries from the adjacent " +
        "state file (.event-modeling.md) woven in by date. REQUIRES `file` to be tracked in a " +
        "git repository reachable from the server's working directory — the walk is driven by " +
        "`git log --follow`. Returns markdown, not JSON: this command has no `--json` form on " +
        "the CLI either, the rendered document IS the artifact.",
      inputSchema: {
        file: z.string().describe("input .em model file (must be tracked in git)"),
        from: z.string().optional().describe("start the walk at this revision (inclusive)"),
        to: z.string().optional().describe("end the walk at this revision (inclusive; default HEAD)"),
      },
    },
    async ({ file, from, to }) => {
      const commitsResult = listModelCommits(file, { from, to });
      if (!commitsResult.ok) return errorResult(commitsResult.message);
      const baseline = changelogBaseline(commitsResult.repoRoot, from, commitsResult.commits);
      return textResult(buildChangelogDoc(file, commitsResult.repoRoot, commitsResult.commits, undefined, baseline));
    },
  );

  server.registerTool(
    "conform_scope",
    {
      title: "Scope a conformance check: map changed paths to slices",
      description:
        "Return the same JSON document `em conform-scope <file> --repo <repo>` prints: the " +
        "state file's `Last conformance:` marker, the target repo's changed paths since that " +
        "revision (`git diff --name-only`), each mapped to a candidate slice via its bindings " +
        "manifest or its doc's `implementedIn`, and any leftover unmapped paths. REQUIRES `repo` to be (or be inside) " +
        "a git repository, and `file`'s sibling state file (.event-modeling.md) to exist and " +
        "parse. Read-only: unlike the CLI's `--seed-asis` flag (which writes a scratch model " +
        "file to disk), this tool never writes anything — use the CLI directly for that step.",
      inputSchema: {
        file: z.string().describe("input .em model file"),
        repo: z.string().optional().describe("path to (or inside) the target codebase's git repository (default: the model's own repository)"),
        repos: z
          .array(z.string())
          .optional()
          .describe("`<id>=<path>` entries mapping a repo id to a checkout, for a model whose code is in several repositories (same as the CLI's repeatable --repo)"),
        full: z
          .boolean()
          .default(false)
          .describe("ignore Last conformance:/changed paths; scope every status: implemented slice"),
      },
    },
    async ({ file, repo, repos, full }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      if (hasErrors(compiled.diagnostics)) {
        return errorResult(`not scoping: "${file}" has errors — run \`validate\` first and fix them`);
      }
      const { model, refs } = compiled;

      const loaded = loadStateFile(dirname(file));
      if (!loaded.ok) return errorResult(loaded.message);
      const parsed = parseState(loaded.text);
      if (!parsed.ok) return errorResult(`em conform-scope: ${parsed.message}`);
      // MIL-179: same state-file-mismatch check the CLI runs — keeps this tool byte-identical
      // to `em conform-scope --json` on the mismatch path too.
      const stateFileMismatch = modelPathMismatch(parsed.state.modelPath, file);
      const lastConformance = stateFileMismatch ? null : parsed.state.lastConformance;

      const { facts } = resolveSliceDocFacts(model, refs, dirname(file));

      // GH #533: one repository (as always), or one comparison per repository the code is in.
      const plan = planRepoConformance({ modelFile: file, model, refs, repoValues: [...(repo === undefined ? [] : [repo]), ...(repos ?? [])], recordedRevision: lastConformance?.revision ?? null });
      if (plan.mode === "error") return errorResult(`conform_scope: ${plan.message}`);
      let scope: ConformScopeJson;
      if (plan.mode === "multi") {
        scope = buildConformScopeAcrossRepos(facts, lastConformance, full, plan, file);
      } else {
        const skipGit = full || lastConformance === null;
        let changedPaths: string[] = [];
        let boundPrefix = "";
        if (!skipGit) {
          const result = changedPathsSince(plan.dir ?? findRepoRoot(dirname(file)) ?? dirname(file), lastConformance!.revision);
          if (!result.ok) return errorResult(result.message);
          changedPaths = result.paths;
          boundPrefix = result.boundPrefix;
        }
        scope = buildConformScope(facts, lastConformance, changedPaths, full, boundPrefix);
      }
      const output: Record<string, unknown> = { ...scope };
      if (stateFileMismatch) {
        output.stateFile = { error: stateFileMismatch };
      }
      return textResult(JSON.stringify(output, null, 2));
    },
  );

  server.registerTool(
    "freshness",
    {
      title: "Standalone conformance freshness signal",
      description:
        "Return the same JSON document `em freshness <file> --json` prints (MIL-164): one " +
        "model's conformance record — last-conformed revision, commits behind HEAD, and slice-" +
        "PRs behind HEAD — without the rest of `em status`'s rollup. Refuses (tool error) when " +
        "the model has errors, same as the CLI.",
      inputSchema: {
        file: fileParam,
        repo: z.string().optional().describe("git repo to compute behind-HEAD in (default: the model's own directory)"),
        repos: z
          .array(z.string())
          .optional()
          .describe("`<id>=<path>` entries mapping a repo id to a checkout, for a model whose code is in several repositories (same as the CLI's repeatable --repo)"),
      },
    },
    async ({ file, repo, repos }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      if (hasErrors(compiled.diagnostics)) {
        return errorResult(`not reporting freshness: "${file}" has errors — run \`validate\` first and fix them`);
      }
      const { model, refs } = compiled;
      const baseDir = dirname(file);
      const { facts } = resolveSliceDocFacts(model, refs, baseDir);
      const entry = resolveConformanceEntry(file, [...(repo === undefined ? [] : [repo]), ...(repos ?? [])], facts, undefined, { model, refs });
      return textResult(buildFreshnessJson(entry));
    },
  );

  server.registerTool(
    "model_version_show",
    {
      title: "Show the model's design/certified version",
      description:
        "Return the same JSON document `em model version show <file> --json` prints (MIL-218): " +
        "the model's current design version (from model-versions/*.json, or null if it has " +
        "never been bumped via `em model version bump`) and the most recently certified " +
        "version, if any (`{ version, at, on }`, written by a full, non---partial `em state " +
        "set-conformance`). Reads only the manifest files beside the model — never compiles it, " +
        "so this works even on a model with errors.",
      inputSchema: { file: fileParam },
    },
    async ({ file }) => {
      const baseDir = dirname(file);
      const design = latestModelVersionNumber(baseDir);
      const certifiedFound = findCertifiedVersion(baseDir);
      const certified = certifiedFound
        ? { version: certifiedFound.version, at: certifiedFound.certified.at, on: certifiedFound.certified.on }
        : null;
      return textResult(JSON.stringify({ file, design, certified }, null, 2));
    },
  );

  server.registerTool(
    "metrics",
    {
      title: "The pilot metrics from git history",
      description:
        "Return the same JSON document `em metrics <file> --from <rev> [--to <rev>] --json` " +
        "prints (MIL-170): ratification turnaround (reviewed -> ratified -> implemented), " +
        "conform-cycle cadence + finding counts, and status-vs-reality disagreement over time — " +
        "computed from git history over `from..to` (`to` defaults to `HEAD`). A fourth metric " +
        "(readiness-gate effect) is not computable from history; the document always carries " +
        "`readinessGateEffect: null`. `file` is an anchor .em model, used only to locate " +
        "slices/, conformance/, and .event-modeling.md relative to it — never parsed or " +
        "compiled. Refuses (tool error) when `file` isn't inside a git repository, or `from`/" +
        "`to` doesn't resolve to a commit.",
      inputSchema: {
        file: z.string().describe("anchor .em model file"),
        from: z.string().describe("baseline revision"),
        to: z.string().optional().describe("compare revision (default: HEAD)"),
      },
    },
    async ({ file, from, to }) => {
      const computed = computeMetrics(file, from, to ?? "HEAD");
      if (!computed.ok) return errorResult(computed.message);
      return textResult(buildMetricsJson(computed.result));
    },
  );

  server.registerTool(
    "conform_findings_check",
    {
      title: "Shape-validate a conformance findings record",
      description:
        "Return the same JSON document `em conform-findings check <path> --json` prints " +
        "(MIL-214): whether a conformance/<date>-findings.json file is shape-valid " +
        "(findingsSchemaVersion, required fields, enum values, ids sorted+unique, a ruled " +
        "finding carries resolvedBy+resolvedOn), and the finding count when it is. The conform " +
        "skill writes this file directly alongside its report; this is how a headless run " +
        "verifies what it just wrote.",
      inputSchema: {
        path: z.string().describe("path to a conformance/<date>-findings.json file"),
      },
    },
    async ({ path }) => {
      return textResult(buildCheckFindingsJson(checkFindingsFile(path)));
    },
  );

  server.registerTool(
    "conform_bindings_check",
    {
      title: "Verify per-slice bindings manifests against a target repo",
      description:
        "Return the same JSON document `em conform bindings check <file> --repo <repo> --json` " +
        "prints (GH #449): for each conformance/bindings/<slice-key>.yaml beside `file` (or just " +
        "`slice`'s), whether each bound element's `ref` resolves against the compiled model and " +
        "each bound `file`/`identifier` exists/is found under `repo` (plain substring, never " +
        "code-parsed). Distinct failure kinds: an unknown `slice` key (tool error), a missing " +
        "bindings file, malformed YAML, an unknown slice named inside a file, and an unknown " +
        "element ref. Advisory only — read-only, never wired into `validate`/`slice_ready`.",
      inputSchema: {
        file: z.string().describe("input .em model file"),
        repo: z
          .string()
          .optional()
          .describe("path to the target codebase (bound files resolve relative to it; not required to be a git repository). Default: the model's own repository"),
        repos: z
          .array(z.string())
          .optional()
          .describe("`<id>=<path>` entries mapping a repo id to a checkout, when the bindings span repositories (same as the CLI's repeatable --repo)"),
        slice: z.string().optional().describe("check only this slice's bindings file (default: every conformance/bindings/*.yaml)"),
      },
    },
    async ({ file, repo, repos, slice }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, diagnostics } = compiled;
      if (hasErrors(diagnostics)) {
        return errorResult(`not checking bindings: "${file}" has errors — run \`validate\` first and fix them`);
      }
      let sliceKey: string | undefined;
      if (slice !== undefined) {
        const resolved = resolveSliceKey(model, refs, slice);
        if (!resolved.ok) return errorResult(resolved.message);
        sliceKey = resolved.key;
      }
      const where = buildBindingRepos({ modelFile: file, model, refs, repoValues: [...(repo === undefined ? [] : [repo]), ...(repos ?? [])], sliceKey });
      if (!where.ok) return errorResult(`conform bindings check: ${where.message}`);
      return textResult(buildBindingsCheckJson(runBindingsCheck(refs, dirname(file), where.repos, sliceKey)));
    },
  );

  server.registerTool(
    "discover_triage_check",
    {
      title: "Check a PRD/spec discovery triage record",
      description:
        "Return the same JSON document `em discover triage-check <path> --json` prints (GH #295): " +
        "whether a discovery/prd-triage.json is valid (prdTriageSchemaVersion 1.0, the shipped " +
        "rubric version, every statement/storyline quote appearing verbatim in the input " +
        "document, every statement carrying a category and outcome, modeled/rewritten ones a " +
        "group and storyline). `source` overrides the file's own `source` path.",
      inputSchema: {
        path: z.string().describe("path to a discovery/prd-triage.json file"),
        source: z.string().optional().describe("the input PRD/spec to check quotes against (default: the file's own `source`)"),
      },
    },
    async ({ path, source }) => {
      return textResult(buildCheckPrdTriageJson(checkPrdTriage(path, { source })));
    },
  );

  server.registerTool(
    "query",
    {
      title: "Deterministic graph queries over the compiled model",
      description:
        "Return the same JSON document `em query <verb> <files...> --json` prints (MIL-168): " +
        "scoped, token-cheap graph answers instead of a whole-model `export_model` — 8 verbs " +
        "selected by `verb`: consumers/producers (who reads/writes an event), downstream/" +
        "upstream (transitive closure along the six legal connections, optionally depth-" +
        "limited), slices (filtered list — pattern/status/context/persona/tag AND-combine), " +
        "invariant (an INV-* id's declaring slice + doc facts, and with `testsDir` its test " +
        "citations), field (one field's type/tag/assigned/renamed-from facts), and path " +
        "(shortest path between two elements). `event`/`of`/`from`/`to` accept a stable export " +
        "ref or a bare display name — an ambiguous bare name is a tool error listing every " +
        "candidate ref, never a guess. Refs in `results` are `<modelKey>:<ref>`-qualified " +
        "whenever `files` has more than one entry, bare otherwise. Refuses (tool error) when " +
        "any input model has errors, same as every other tool; a legitimately empty answer " +
        "(e.g. an event with no consumers) is `results: []`, not an error.",
      inputSchema: {
        files: z.array(fileParam).min(1).describe("one or more .em model file paths"),
        verb: z
          .enum(["consumers", "producers", "downstream", "upstream", "slices", "invariant", "field", "path"])
          .describe("which query to run"),
        event: z.string().optional().describe("consumers/producers: the event's export ref or display name"),
        of: z.string().optional().describe("downstream/upstream/field: the element's export ref or display name"),
        depth: z.number().int().positive().optional().describe("downstream/upstream: limit traversal to n hops (default: unlimited)"),
        pattern: z.string().optional().describe("slices: state-change | state-view | automation | translation | unclassified"),
        status: z.string().optional().describe("slices: the slice's joined doc status"),
        context: z.string().optional().describe("slices: match a slice with an event in this @Context"),
        persona: z.string().optional().describe("slices: match a slice with a ui in this @Persona"),
        tag: z.string().optional().describe("slices: match a slice with an event carrying this tag key"),
        storyline: z.string().optional().describe("slices: match a slice declared in this `storyline` block"),
        repo: z.string().optional().describe("slices: match a slice with an element placed in this repo id by the model's code-map.yaml"),
        id: z.string().optional().describe("invariant: the INV-* id to look up"),
        testsDir: z.string().optional().describe("invariant: directory to scan for test files citing this id"),
        name: z.string().optional().describe("field: the field's name"),
        from: z.string().optional().describe("path: the starting element's export ref or display name"),
        to: z.string().optional().describe("path: the ending element's export ref or display name"),
      },
    },
    async ({ files, verb, event, of, depth, pattern, status, context, persona, tag, storyline, repo, id, testsDir, name, from, to }) => {
      if (testsDir !== undefined) {
        if (!existsSync(testsDir)) return errorResult(`testsDir not found: ${testsDir}`);
        if (!statSync(testsDir).isDirectory()) return errorResult(`testsDir is not a directory: ${testsDir}`);
      }
      const compiled = compileFilesForQueryMcp(files);
      if ("error" in compiled) return errorResult(compiled.error);
      const { system } = compiled;

      switch (verb) {
        case "consumers": {
          if (!event) return errorResult("query consumers: `event` is required");
          const result = queryConsumers(system, event);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { event }, result.results));
        }
        case "producers": {
          if (!event) return errorResult("query producers: `event` is required");
          const result = queryProducers(system, event);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { event }, result.results));
        }
        case "downstream": {
          if (!of) return errorResult("query downstream: `of` is required");
          const result = queryDownstream(system, of, depth);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { of, depth: depth ?? null }, result.results));
        }
        case "upstream": {
          if (!of) return errorResult("query upstream: `of` is required");
          const result = queryUpstream(system, of, depth);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { of, depth: depth ?? null }, result.results));
        }
        case "slices": {
          // `repo` is echoed in `args` only when given, so a query without it is byte-identical to 1.3's.
          const filters = { pattern, status, context, persona, tag, storyline, ...(repo === undefined ? {} : { repo }) };
          const result = querySlices(system, filters);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, filters, result.results));
        }
        case "invariant": {
          if (!id) return errorResult("query invariant: `id` is required");
          const result = queryInvariant(system, id, testsDir);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { id, tests: testsDir ?? null }, result.results));
        }
        case "field": {
          if (!of || !name) return errorResult("query field: `of` and `name` are required");
          const result = queryField(system, of, name);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { of, name }, result.results));
        }
        case "path": {
          if (!from || !to) return errorResult("query path: `from` and `to` are required");
          const result = queryPath(system, from, to);
          if (!result.ok) return errorResult(result.error);
          return textResult(buildQueryJson(verb, files, { from, to }, result.results));
        }
      }
    },
  );

  server.registerTool(
    "system",
    {
      title: "Verify a system of models (consumes bindings, context map)",
      description:
        "Return the same JSON document `em system [<target>] --json` prints (MIL-194/MIL-235): every " +
        "translation's `consumes <modelKey>:<kind>.<slug>` ref resolved against the other models' " +
        "`public` events/views (`consumes-unknown-model`, `consumes-unknown-element`), plus the " +
        "cross-model lints (`dangling-public-event`, `unbound-translation`, " +
        "`undeclared-seam-candidate`) and the org-level context map (models as nodes, bindings as " +
        "edges). The system is a system.yaml (schema 2.0: name + models only; a legacy 1.0 " +
        "manifest still verifies with a `system-manifest-outdated` warning) or, with no manifest, " +
        "every *.em the repository tracks (discovery; `manifest: null`, `discovery: {root, files}`). " +
        "Verification reads export JSON only: a `.em` source is compiled to the same document " +
        "`export_model` returns, a `.json` source is read as one (schema >= 1.10). Refuses (tool " +
        "error) when the manifest is unreadable/invalid or any source can't be loaded or has " +
        "errors, same as the CLI; binding-level errors are reported INSIDE the document " +
        "(`diagnostics`, `seams[].status`), not as a tool error.",
      inputSchema: {
        manifest: z
          .string()
          .optional()
          .describe(
            "a system.yaml path (YAML or JSON), or a directory (its system.yaml if present, else " +
              "discovery from it), resolved relative to the server's working directory; omitted = the " +
              "working directory. Each model's `source` resolves relative to the manifest itself",
          ),
      },
    },
    async ({ manifest }) => {
      const target = manifest ?? ".";
      const loaded = loadSystem(target);
      if (!loaded.ok) {
        return errorResult(
          `not verifying: ${target} could not be loaded — ${loaded.diagnostics.map((d) => `${d.file}${d.line ? `:${d.line}` : ""}: ${d.message}`).join("; ")}`,
        );
      }
      const report = verifySystem(loaded.manifest, loaded.models, loaded.manifestPath, loaded.diagnostics, { producerCommit: gitProducerCommit() });
      return textResult(buildSystemJson(loaded, report));
    },
  );

  server.registerTool(
    "system_codeowners",
    {
      title: "Check the generated CODEOWNERS block",
      description:
        "Return the same JSON document `em system codeowners [<target>] [-o <path>] --check --json` " +
        "prints (MIL-234): the entries em generates from each model's `owner` handles and each " +
        "translation's `consumes` refs (the model's team on its design directory, every consuming team " +
        "on the producer's contract file), and whether the CODEOWNERS file already carries them " +
        "(`status`: ok, missing, stale or no-markers). Read-only: this tool never writes the file. " +
        "Refuses (tool error) when the system can't be loaded or a model has no usable owner, same as the CLI.",
      inputSchema: {
        manifest: z.string().optional().describe("a system.yaml path, or a directory (its system.yaml if present, else discovery); omitted = the working directory"),
        output: z.string().optional().describe("the CODEOWNERS file to check (default: the first of CODEOWNERS, .github/CODEOWNERS, docs/CODEOWNERS that exists)"),
      },
    },
    async ({ manifest, output }) => {
      const result = runCodeowners(manifest ?? ".", { output, write: false });
      if (!result.ok) return errorResult(`em system codeowners: ${result.message}`);
      return textResult(buildCodeownersJson(result.file, result.plan.entries, result.status));
    },
  );

  server.registerTool(
    "system_scope",
    {
      title: "Check a change set against the seams",
      description:
        "Return the same JSON document `em system scope [<target>] [--base <rev>] [--staged] --json` prints " +
        "(MIL-240): the change set (committed since `base` in merge-base form, and/or staged) mapped to " +
        "models by the model-directory convention, with `seam-crossing` (error) when it alters a " +
        "producer's public surface or contract file AND a consuming model's design dir together, " +
        "`seam-crossing-greenfield`, `multi-model-change-set` and `code-spans-seam` warnings. Files changed " +
        "only by `Em-Upgrade:` commits are exempt. There is no override. Refuses (tool error) when neither " +
        "`base` nor `staged` is given, the system can't be loaded, the revision is unknown or the path " +
        "is not in a git repository. A crossing is reported INSIDE the document (`crossings`, " +
        "`diagnostics`), not as a tool error.",
      inputSchema: {
        target: z.string().optional().describe("a system.yaml path, or a directory (its system.yaml if present, else discovery); omitted = the working directory"),
        base: z.string().optional().describe("revision the change set is measured from (`<base>...HEAD`)"),
        staged: z.boolean().optional().describe("also (or only) check what is staged right now"),
      },
    },
    async ({ target, base, staged }) => {
      const run = runSystemScope(target ?? ".", { base, staged });
      if (!run.ok) {
        const detail = run.diagnostics.map((d) => `${d.file}${d.line ? `:${d.line}` : ""}: ${d.message}`).join("; ");
        return errorResult(detail === "" ? run.message : `${run.message} - ${detail}`);
      }
      return textResult(buildScopeJson(run.facts, run.report));
    },
  );

  server.registerTool(
    "api_check",
    {
      title: "Check the model-owned API contract",
      description:
        "Return the same JSON document `em api check <file> [--base <rev>] --json` prints " +
        "(MIL-237): whether the committed contract (<model dir>/contracts/<model key>.tsp) equals " +
        "a fresh `em api generate`, and — with `base` — every public-surface change since that " +
        "git revision annotated `additive` or `breaking` from structural facts only. A stale " +
        "contract is reported in the document (`current: false`), not as a tool error. Refuses " +
        "(tool error) when the model has errors or the revision cannot be read, same as the CLI.",
      inputSchema: {
        file: fileParam,
        base: z.string().optional().describe("git revision to diff the public surface against"),
      },
    },
    async ({ file, base }) => {
      const outcome = runApiCheck(file, base);
      if (!outcome.ok) return errorResult(outcome.message);
      return textResult(buildApiCheckJson(outcome.report));
    },
  );

  server.registerTool(
    "api_surface",
    {
      title: "The model's public surface as a JSON document",
      description:
        "Return the same JSON document `em api surface <file> --json` prints (GH #448): the " +
        "model's public commands, events and views, plus every declared type, declared " +
        "identity scalar (GH #477) and declared enum (GH #478) reachable from their fields, " +
        "each field's type resolved through the fixed scalar table, a declared type, a " +
        "declared identity scalar, or a declared enum (`resolvePublicType`) — the same notion " +
        "of the public surface `em api generate`/`em api check` already share, so a companion " +
        "tool reads it directly instead of re-deriving it from `em export --json`. Refuses " +
        "(tool error) when the model has errors, same as `em api generate`.",
      inputSchema: { file: fileParam },
    },
    async ({ file }) => {
      const outcome = runApiSurface(file);
      if (!outcome.ok) return errorResult(outcome.message);
      return textResult(buildApiSurfaceJson(outcome.report));
    },
  );

  const slugParam = z.string().describe("engagement slug — the file <model dir>/engagements/<slug>.md");

  server.registerTool(
    "engagement_plan",
    {
      title: "Build plan for an engagement",
      description:
        "Return the same JSON document `em engagement plan <file> <slug> --json` prints (MIL-268): " +
        "the engagement's slices in dependency levels over model.edges (loops-to excluded), each " +
        "with its --slice-ready verdict, branch impl/<key>, base (always main — every slice PR " +
        "targets main, MIL-280), and any computed hold (not-ready, " +
        "upstream-outside-engagement-unmerged); level widths vs the parallel ceiling; and `preflight` (GH #239, plus a `shape` kind per shape-family lint firing on the engagement's slices, GH #282 — an accepted finding, i.e. one a `shape-accepted:` bullet in `.event-modeling.md` covers, is read and not listed, GH #595) — " +
        "the model-wide gaps the engagement's slices share (repeated-invariant, event-without-tag, shared-trigger, " +
        "doc-model-mismatch), to put to the human in ONE question round before fan-out. Read-only. " +
        "Tool error when the engagement is missing or has a cycle.",
      inputSchema: { file: fileParam, slug: slugParam },
    },
    async ({ file, slug }) => {
      const compiled = compileWithValidation(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs, source, diagnostics, allDiagnostics } = compiled;
      const result = engagementPlanFor(
        { file, model, refs, baseDir: dirname(file), contract: { file, source, diagnostics }, allDiagnostics },
        slug,
      );
      if (!result.ok) return errorResult(`em engagement plan: ${result.message}`);
      return textResult(buildEngagementPlanJson(result.plan));
    },
  );

  server.registerTool(
    "engagement_status",
    {
      title: "Ledger status of an engagement",
      description:
        "Return the same JSON document `em engagement status <file> <slug> --json` prints " +
        "(MIL-268): each slice's Ledger state (merged inferred for a planned slice whose doc has shipped and has no later version ready to build), " +
        "branch/base/pr, current doc status, per-state counts, and whether the engagement is " +
        "closable (every slice merged or gap). Read-only — the Ledger is written only by " +
        "`em engagement set`.",
      inputSchema: { file: fileParam, slug: slugParam },
    },
    async ({ file, slug }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const result = engagementStatusFor({ file, model: compiled.model, refs: compiled.refs, baseDir: dirname(file) }, slug);
      if (!result.ok) return errorResult(`em engagement status: ${result.message}`);
      return textResult(buildEngagementStatusJson(result.status));
    },
  );

  server.registerTool(
    "engagement_foundation",
    {
      title: "Check the foundation PR is in the code for an engagement's events",
      description:
        "Return the same JSON document `em engagement foundation <file> <slug> --code <dir> --json` prints (GH #240): " +
        "for every event the engagement's slices emit or consume, whether a file under `code` carries an identifier " +
        "derived from its name (OrderPlaced / order_placed / ORDER_PLACED / order-placed) and, in those files, each " +
        "model field and tag field — per event `present` | `incomplete` (missingFields / missingTagFields named) | " +
        "`missing-event`, so the lead can tell \"foundation absent\" from \"foundation incomplete\" before fan-out. " +
        "A text scan, not a type check. Read-only.",
      inputSchema: {
        file: fileParam,
        slug: slugParam,
        code: z.string().describe("the target repository directory to scan"),
        repo: z.string().optional().describe("the repo id `code` is a checkout of, for a model with a code map (GH #598): only the events an element placed in that repository emits or reads are checked"),
      },
    },
    async ({ file, slug, code, repo }) => {
      if (!existsSync(code) || !statSync(code).isDirectory()) return errorResult(`em engagement foundation: --code ${code} is not a directory`);
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const members = engagementMembersFor({ file, model: compiled.model, refs: compiled.refs, baseDir: dirname(file) }, slug);
      if (!members.ok) return errorResult(`em engagement foundation: ${members.message}`);
      let inRepo: Parameters<typeof checkFoundation>[4];
      if (repo !== undefined) {
        const filter = foundationRepoFilter(file, compiled.model, compiled.refs, repo);
        if (!filter.ok) return errorResult(`em engagement foundation: ${filter.message}`);
        inRepo = filter.inRepo;
      }
      return textResult(buildEngagementFoundationJson(file, slug, checkFoundation(compiled.model, members.members, members.idx, code, inRepo)));
    },
  );

  server.registerTool(
    "engagement_brief",
    {
      title: "Self-contained per-slice work brief for an engagement",
      description:
        "Return the same JSON document `em engagement brief <file> <slug> --json` prints (GH #454): a " +
        "deterministic, self-contained work brief for implementers em does not control (a ticket-driven " +
        "cloud agent) — the bound slice doc verbatim, or the model's own elements when there is none; " +
        "model context (events/elements consumed and produced, neighbor units, repeated view instances) " +
        "folded from model.edges the same way the build plan is; the public-contract surface " +
        "(slicePublicTouching, the contract file path, public elements); a definition-of-done " +
        "(INV-*/scenario ids to test, a filled bindings-manifest skeleton plus the exact `em conform " +
        "bindings check` verify line, the slice-isolation rule, the resolved PR title); and the " +
        "engagement's context: documents (GH #455) — pointers, or full text with `inlineContext`. One " +
        "brief per engagement slice unless `slice` narrows it to one. Read-only. Tool error when the " +
        "engagement is missing, the model no longer has one of its slices, or `slice` names a key not " +
        "in the engagement.",
      inputSchema: {
        file: fileParam,
        slug: slugParam,
        slice: z.string().optional().describe("only this slice's brief (export key, display name, or unique prefix)"),
        unit: z.string().optional().describe("only the work units in this repo id — for a model with a code map there is one brief per work unit (slice x repository)"),
        inlineContext: z.boolean().optional().describe("embed each context document's full text instead of just its path"),
      },
    },
    async ({ file, slug, slice, unit, inlineContext }) => {
      const compiled = compileFile(file);
      if ("error" in compiled) return errorResult(compiled.error);
      const { model, refs } = compiled;
      // GH #237: an input that resolves to no slice goes through as typed, so the engagement's own
      // "is not in engagement" refusal (which names what the Ledger holds) still speaks.
      let sliceKey: string | null = null;
      if (slice !== undefined) {
        const resolved = resolveSliceKey(model, refs, slice);
        sliceKey = resolved.ok ? resolved.key : slice;
      }
      const result = engagementBriefFor({ file, model, refs, baseDir: dirname(file) }, slug, { sliceKey, inlineContext: inlineContext === true, unitRepo: unit ?? null });
      if (!result.ok) return errorResult(`em engagement brief: ${result.message}`);
      return textResult(buildEngagementBriefJson(result.brief));
    },
  );

  return server;
}
