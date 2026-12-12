#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, renameSync, rmSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { CompileOptions, CompileResult, compileModelFile, compileModelText } from "./pipeline.js";
import { ModelLoadError, SourceReader, attributeDiagnosticFiles, diskReader } from "./model/loadModel.js";
import { isMainModule } from "./util/isMainModule.js";
import { localIsoDate } from "./util/localDate.js";
import { NormalizedModel } from "./model/model.js";
import { RefsResult } from "./model/refs.js";
import { continuationOf } from "./model/continuation.js";
import { ParseError } from "./parser/parser.js";
import { renderDot, layoutDot, composeSvg, writeRendered, formatFromPath, DrawOptions } from "./render/render.js";
import { buildSliceDiagram } from "./render/sliceDiagram.js";
import { resolveSliceArg, defaultSliceOut, defaultStorylineOut } from "./cli/render-inputs.js";
import { buildStorylineDiagram, resolveStorylineArg } from "./render/storylineDiagram.js";
import { StorylineFrame, buildStorylineMapHtml } from "./render/storylineMap.js";
import { storylineMap } from "./model/storylineMap.js";
import { FULL_MODEL_PAGE, MapSiteStoryline, buildMapSite } from "./cli/mapSite.js";
import { embedStorylinePicker } from "./render/storylinePicker.js";
import { liveViewUrl, resolveWatchStoryline, storylineFileFor, storylineVariants } from "./cli/watchStoryline.js";
import { resolveSliceKey } from "./model/resolveSlice.js";
import { serializeBuilds, watchFile } from "./render/watch.js";
import { startLiveServer, LiveServer } from "./render/serve.js";
import { formatDiagnostic, hasErrors, Diagnostic, publicViewsWithoutInModelReader, formatDiagnosticWithFile } from "./model/validate.js";
import { buildExport, buildSliceExport, GENERATOR_VERSION } from "./emit/json.js";
import { buildDocJsonExport } from "./emit/docJson.js";
import { generateContract, runApiCheck, formatApiCheckText, runApiSurface, formatApiSurfaceText } from "./cli/api.js";
import { buildApiCheckJson } from "./emit/apiCheckJson.js";
import { buildApiSurfaceJson } from "./emit/apiSurfaceJson.js";
import { buildValidateJson, buildShapeJson, buildSliceReadyJson, buildValidateListJson, collectMarkers } from "./emit/validateJson.js";
import { buildDiffJson } from "./emit/diffJson.js";
import { diffModels, formatModelDiff, hasChanges, LineageResolvers } from "./model/diff.js";
import { planDiffArgs, realGit, resolveRevision, resolveDocAtRevision } from "./cli/diff-inputs.js";
import { readSliceDoc } from "./catalog/readSliceDoc.js";
import { validateLineage } from "./catalog/lineageValidate.js";
import { validateFrontmatterCoherence } from "./catalog/frontmatterCoherenceValidate.js";
import { validateSignedBodies } from "./catalog/signedBodyValidate.js";
import { validateNoteBindings } from "./catalog/noteBindingValidate.js";
import { validateDocModelConsistency } from "./catalog/docModelConsistencyValidate.js";
import { validateOrphanedSliceDocs } from "./catalog/orphanedSliceDocValidate.js";
import { validateCodeMap } from "./codemap/codeMapValidate.js";
import { loadDeclaredRepos, loadReposOfManifest } from "./system/systemRepos.js";
import { findRepoRoot, parseRepoArgs, REPOS_LOCAL_FILE, resolveRepos } from "./system/repoResolver.js";
import { buildReposCheckJson, renderReposCheckText, reposCheckOk, ReposCheckReport } from "./emit/reposCheckJson.js";
import { validateModelVersionStale } from "./catalog/modelVersionValidate.js";
import { validateInvariants } from "./catalog/invariantsValidate.js";
import { computeSliceReadiness } from "./catalog/sliceReadyValidate.js";
import { checkRosterForWrite, findRosterAbove, loadRoster, POLICY_FILE } from "./roster/roster.js";
import { effectivePolicy, policyRefusal, statusPolicyEntry, validatePolicyFile } from "./policy/policy.js";
import { effectiveNoRef, reviewByPullRequestSource, reviewRecordedNotices } from "./cli/policyGlue.js";
import { observeSigners, renderRoster } from "./roster/init.js";
import { rosterContextFor } from "./roster/context.js";
import { computeModelKey } from "./model/qualifiedRef.js";
import { checkRoster, formatRosterCheck, buildRosterCheckJson, grandfatheredNotice } from "./roster/check.js";
import {
  EngagementModelInput,
  Selector,
  applyEngagementClose,
  applyEngagementSet,
  applyEngagementSetContext,
  buildNewEngagement,
  buildUnitIndex,
  effectiveTracking,
  engagementMembersFor,
  engagementPlanFor,
  engagementStatusFor,
  formatEngagementPlanText,
  formatEngagementStatusText,
  workUnitsOf,
} from "./cli/engagement.js";
import { LEDGER_STATES, engagementPath, loadEngagement, openEngagementSlices, readOpenEngagements } from "./cli/engagementFile.js";
import { buildEngagementBriefJson, buildEngagementFoundationJson, buildEngagementPlanJson, buildEngagementStatusJson } from "./emit/engagementJson.js";
import { checkFoundation, formatFoundationText, foundationRepoFilter } from "./cli/engagementFoundation.js";
import { engagementBriefFor, formatEngagementBriefText } from "./cli/engagementBrief.js";
import { detectSliceDocCollisions } from "./catalog/modelCollisionValidate.js";
import { checkLedger, readLedgerWaiverTrailers, applyLedgerWaivers, LedgerWaiveSource } from "./cli/ledgerCheck.js";
import { planMigration, verifyMigration } from "./cli/migrateReactionShape.js";
import { buildLedgerJson } from "./emit/ledgerJson.js";
import { buildRefsJson } from "./emit/refsJson.js";
import { buildShapeReport, formatShapeText } from "./cli/shape.js";
import { acceptFindings, formatAcceptedLines, notesConcerning, type AcceptedFinding, type AcceptedNote } from "./catalog/acceptedFindings.js";
import { checkInlineRatification } from "./cli/inlineCheck.js";
import { buildInlineJson } from "./emit/inlineJson.js";
import { applyRefWaivers, checkRatificationOrder, checkRefs, readWaiveFile } from "./cli/refsCheck.js";
import { buildCoverageReport, resolveScopedSlices, resolveCoverageSliceKey, CoverageReport } from "./cli/coverage.js";
import { buildCoverageJson } from "./emit/coverageJson.js";
import {
  resolveSliceStatusFacts,
  countOpenIssues,
  resolveConformanceEntry,
  aggregateInvariantTotals,
  buildStatusReport,
  formatStatusText,
  formatStatusMarkdown,
  buildStatusBadge,
  formatConformancePart,
  findSpecifyRoot,
  resolveModelVersionStatusEntry,
  resolveEmVersionStatusEntry,
  EmVersionStatusEntry,
  SliceStatusFact,
  StatusDiagnostic,
} from "./cli/status.js";
import { buildStatusJson } from "./emit/statusJson.js";
import { buildFreshnessJson } from "./emit/freshnessJson.js";
import { computeMetrics, formatMetricsText } from "./cli/metrics.js";
import { runSystemScope } from "./cli/scopeInputs.js";
import { buildScopeJson } from "./emit/scopeJson.js";
import { buildMetricsJson } from "./emit/metricsJson.js";
import { planSkillSyncBundle, applySkillSyncBundle, planAgentSync, applySkillSync } from "./cli/skillSync.js";
import { checkSkillSyncBundle, checkAgentFiles } from "./cli/skillCheck.js";
import { buildSkillCheckJson } from "./emit/skillCheckJson.js";
import { checkMisePin } from "./cli/misePin.js";
import { checkPlugin, claudePluginsDir, detectPlugin, pluginInstallCommands } from "./cli/pluginPin.js";
import { readContract } from "./cli/contract.js";
import { resolveDispatch, dispatchToPinnedVersion, checkVersionPin, findOwnEmPins, findVersionPin, VERSION_PIN_FILENAME } from "./cli/versionPin.js";
import { isRepoId, SELF_REPO_ID } from "./system/manifest.js";
import { EM_SKILL_DIR_NAMES, EM_SHARED_DIR_NAMES, EM_ALL_SKILL_BUNDLE_DIRS, EM_SKILL_ANCHOR_DIR, EM_AGENT_FILES, resolveVendoredDirs, VendoredDirs } from "./cli/skillDirs.js";
import { createServer as createMcpServer } from "./mcp/server.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { syncAgentsMd, AgentsMdResult } from "./cli/agentsMd.js";
import {
  buildGlossary,
  detectKindConflicts,
  detectFieldTypeConflicts,
  hasConflicts,
  applyGlossaryWaivers,
  formatGlossarySummary,
  formatConflictLine,
  GlossaryModelInput,
} from "./model/glossary.js";
import { buildGlossaryJson, GlossaryFileSide } from "./emit/glossaryJson.js";
import { planGlossaryArgs } from "./cli/glossary-inputs.js";
import { buildCatalog, CatalogModelInput } from "./catalog/build.js";
import { planCatalogArgs } from "./cli/catalog-inputs.js";
import { runSliceIndex } from "./cli/sliceIndex.js";
import { formatNextDraftNotice, runMarkImplemented } from "./cli/markImplemented.js";
import { runAmend } from "./cli/amend.js";
import { runRatify, parseMeaningFlags, meaningConfirmationLine, MeaningConfirmation } from "./cli/ratify.js";
import { runReview } from "./cli/review.js";
import { runBatch, BatchInput } from "./cli/batchSign.js";
import { certifyRuledSlices, runConformSupersede } from "./cli/conformSupersede.js";
import { buildConformScope, changedPathsSince, ConformScopeJson, resolveSliceDocFacts, seedAsisModel, SliceDocFacts } from "./cli/conformScope.js";
import { buildConformScopeAcrossRepos, planRepoConformance } from "./cli/conformRepos.js";
import { buildSliceDocContent, buildStubDocContent, isSlicePattern, sliceDocKey, SLICE_PATTERNS } from "./cli/sliceNew.js";
import { buildSliceSyncJson, formatSliceSync, runSliceSync, sliceSyncFailed } from "./cli/sliceSync.js";
import { buildSliceRegions, GeneratedRegion } from "./catalog/sliceSections.js";
import { wireSliceNote } from "./cli/sliceLink.js";
import { isStubStatus, runStubAll, STUB_STATUSES } from "./cli/sliceStubAll.js";
import { changelogBaseline, listModelCommits } from "./cli/changelog-git.js";
import { buildChangelogDoc } from "./cli/changelogBuild.js";
import { runRevise } from "./cli/revise.js";
import { runDefer, runDeferFromIssue } from "./cli/defer.js";
import {
  runSliceConform,
  runSliceConformPreview,
  writePreviewFindings,
  resolveFindingsForReport,
  findingsFilesOf,
  unruledAcrossFiles,
} from "./cli/sliceConform.js";
import { checkPrdTriage, buildCheckPrdTriageJson, renderPrdTriageMarkdown, validatePrdTriage } from "./cli/prdTriage.js";
import { checkFindingsFile, buildCheckFindingsJson, FindingLocus, FINDING_LOCI } from "./cli/findings.js";
import { runBindingsCheck, buildBindingsCheckJson, renderBindingsCheckText } from "./cli/bindings.js";
import { buildBindingRepos } from "./cli/bindingRepos.js";
import { checkRevisionArg } from "./cli/repoRevisions.js";
import {
  STATE_FILE_NAME,
  PHASES,
  isPhase,
  loadStateFile,
  parseState,
  setPhase,
  setConformance,
  setModelVersion,
  setCertified,
  setEmVersion,
  setReview,
  isValidDateString,
  modelPathMismatch,
  PatchResult,
} from "./cli/stateFile.js";
import {
  findCertifiedVersion,
  latestModelVersionNumber,
  modelVersionDrift,
  modelVersionManifestPath,
  runCertifyModelVersion,
  runModelVersionBump,
} from "./cli/modelVersion.js";
import {
  STARTER_EM,
  starterEmFor,
  scaffoldReadme,
  scaffoldStateFile,
  scaffoldConstitution,
  SLICES_DIR_README,
  CONTRACTS_DIR_README,
  MODEL_VERSIONS_DIR_README,
  CONFORMANCE_BINDINGS_DIR_README,
} from "./templates.js";
import { kebabSlug } from "./util/slug.js";
import {
  ciWorkflowPath,
  conformWorkflowPath,
  buildCiWorkflowFile,
  buildConformWorkflowFile,
  buildCiWorkflowFileMulti,
  buildConformWorkflowFileMulti,
  ciManagedBody,
  ciManagedBodyMulti,
  conformManagedBody,
  conformManagedBodyMulti,
  ciModelsFromManifest,
  describeOtherModels,
  describeSetChange,
  fileBlockModels,
  planCiFile,
  refreshCiPullRequestPaths,
  applyCiPullRequestPathsRefresh,
  applyCiFile,
  findUnsafeCiInitArg,
  CI_WORKFLOW_MARKER,
  CONFORM_WORKFLOW_MARKER,
  CiFileStatus,
  BINDINGS_WORKFLOW_MARKER,
  bindingsManagedBody,
  bindingsWorkflowPath,
  buildBindingsWorkflowFile,
  CodeRepoWorkflow,
} from "./cli/ciInit.js";
import { codeRepoBindingsPlan, conformRepoCheckouts, isGithubRemote, modelRemoteWarning, nonGithubRemoteWarning, RepoCheckout } from "./cli/ciCheckouts.js";
import { UpgradeContext, resolveRepoRoot, detectUpgrade, applyUpgrade, checkUpgrade } from "./cli/upgrade.js";
import { buildStorylineSuggestion } from "./cli/storylineSuggest.js";
import { planStorylineSplit } from "./cli/storylineSplit.js";
import { buildUpgradeJson } from "./emit/upgradeJson.js";
import { isOlder } from "./util/semver.js";
import { RULES, RuleCode } from "./model/rules.js";
import {
  USAGE_PHASES,
  isUsagePhase,
  sortUsagePhases,
  appendUsageLogEntry,
  findStateFiles,
  aggregateUsageReport,
  formatUsageReportText,
} from "./cli/usageLog.js";
import { buildUsageReportJson } from "./emit/usageReportJson.js";
import { compileForQuery } from "./query/pipeline.js";
import { buildQuerySystem, QuerySystem } from "./query/system.js";
import {
  queryConsumers,
  queryProducers,
  queryDownstream,
  queryUpstream,
  querySlices,
  queryInvariant,
  queryField,
  queryPath,
  VerbResult,
} from "./query/verbs.js";
import {
  formatConsumers,
  formatProducers,
  formatClosure,
  formatSlices,
  formatInvariant,
  formatField,
  formatPath,
} from "./query/format.js";
import { buildQueryJson } from "./emit/queryJson.js";
import { gitProducerCommit, loadSystem, statusSystemBlock, SYSTEM_MANIFEST_FILE } from "./cli/systemInputs.js";
import { runCodeowners } from "./system/codeowners.js";
import { buildCodeownersJson } from "./emit/codeownersJson.js";
import { verifySystem, SystemDiagnostic } from "./system/verify.js";
import { buildSystemJson } from "./emit/systemJson.js";
import { docDirOf } from "./model/sliceDocPath.js";
import { docDirs, locateDoc } from "./catalog/docLocate.js";

/** GH #253: the trailing note `em slice defer` prints after `deferred: …` on a ratified/shipped
 *  doc — the item went into the signed body, outside `ratifiedHash`, and when the stamp was still
 *  in an older scope (pre-1.17 whole-body, or 1.17–1.18) it was re-stamped in the same edit (body unchanged). */
function deferSignedNote(result: { signed: boolean; restamped: boolean }): string {
  if (!result.signed) return "";
  return result.restamped
    ? " — appended to the signed doc's Open Questions, outside ratifiedHash; ratifiedHash re-stamped to the current scope (body unchanged)"
    : " — appended to the signed doc's Open Questions, outside ratifiedHash";
}

const program = new Command();

// Single source of truth for the version (also read by src/emit/json.ts for
// `generator.version` in `em export`): package.json, one level up from both
// src/ and dist/.
const PKG_VERSION: string = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"),
).version;

program
  .name("em")
  .description("Event Modeling CLI — slice-first DSL rendered as a strict Graphviz grid")
  .version(PKG_VERSION)
  // Program options (`--version`) only before the subcommand name: `em system codeowners --json`
  // must reach the subcommand (MIL-234), and `em system` has its own `--json`.
  .enablePositionalOptions();

program
  .command("init")
  .description("scaffold a starter .em model")
  .argument("[file]", "output file", "model.em")
  .option("-f, --force", "overwrite if the file exists")
  .action((file: string, opts: { force?: boolean }) => {
    if (existsSync(file) && !opts.force) {
      console.error(`refusing to overwrite ${file} (use --force)`);
      process.exit(1);
    }
    writeFileSync(file, STARTER_EM);
    console.log(`wrote ${file}`);
  });

program
  .command("scaffold")
  .description(
    "scaffold a full project: <slug>/<slug>.em, README.md, .event-modeling.md, and " +
      "constitution.md (the implementation constitution — skipped, with a note, in a spec-kit " +
      "project, where `.specify/memory/constitution.md` IS that document), plus the standard " +
      "slices/, contracts/, model-versions/ and conformance/bindings/ directories (each seeded " +
      "with a one-line README naming what lands there and which command writes it, instead of " +
      "a .gitkeep) " +
      "(see docs/cli.md — for just a starter .em, use `em init`; for a multi-model project, " +
      "pass --under to nest it under a shared parent directory)",
  )
  .argument("<name>", "model display name — kebab-cased for the directory and file names, used as-is for titles/prose")
  .option("-f, --force", "overwrite the directory's contents if it already exists")
  .option(
    "--under <dir>",
    "parent directory to scaffold into — writes <dir>/<slug>/ instead of ./<slug>/, the " +
      "supported multi-model layout (docs/cli.md, \"Multi-model projects\"): one directory per " +
      "model, so each model's slices/ never collides with a sibling model's",
  )
  .action(async (name: string, opts: { force?: boolean; under?: string }) => {
    if (name.includes('"') || name.includes("{{")) {
      console.error(
        `em scaffold: name must not contain '"' or '{{' (breaks the generated .em/README/state files): ${name}`,
      );
      process.exit(1);
    }
    const slugName = kebabSlug(name);
    const dirPath = opts.under ? join(opts.under, slugName) : slugName;
    if (existsSync(dirPath) && !opts.force) {
      console.error(`refusing to overwrite ${dirPath}/ (use --force)`);
      process.exit(1);
    }
    await mkdir(dirPath, { recursive: true });
    const today = localIsoDate();
    writeFileSync(join(dirPath, `${slugName}.em`), starterEmFor(name));
    writeFileSync(join(dirPath, "README.md"), scaffoldReadme(name, slugName));
    writeFileSync(join(dirPath, STATE_FILE_NAME), scaffoldStateFile(name, slugName, today, PKG_VERSION));
    // GH #453: the full standardized model-directory family, not just the four files above —
    // every doc-aware command eventually writes into one of these. Git doesn't track empty
    // directories, so each gets a one-line README (never a .gitkeep) naming what lands there
    // and which command writes it.
    await mkdir(join(dirPath, "slices"), { recursive: true });
    writeFileSync(join(dirPath, "slices", "README.md"), SLICES_DIR_README);
    await mkdir(join(dirPath, "contracts"), { recursive: true });
    writeFileSync(join(dirPath, "contracts", "README.md"), CONTRACTS_DIR_README);
    await mkdir(join(dirPath, "model-versions"), { recursive: true });
    writeFileSync(join(dirPath, "model-versions", "README.md"), MODEL_VERSIONS_DIR_README);
    // conformance/bindings/ (GH #449) — creating it also creates its conformance/ parent, which
    // otherwise only appears once the conform phase writes its first report/findings file.
    await mkdir(join(dirPath, "conformance", "bindings"), { recursive: true });
    writeFileSync(join(dirPath, "conformance", "bindings", "README.md"), CONFORMANCE_BINDINGS_DIR_README);
    // MIL-202: the implementation constitution. One document per project, never two — in a
    // spec-kit project `.specify/memory/constitution.md` already IS that slot, so em defers to it
    // and writes nothing rather than seeding a second, competing copy beside the model. Same
    // walk-up resolution `em status` reports with (src/cli/status.ts's resolveConstitution).
    const specifyRoot = findSpecifyRoot(dirPath);
    if (!specifyRoot) writeFileSync(join(dirPath, "constitution.md"), scaffoldConstitution(name));
    console.log(`scaffolded ${dirPath}/`);
    if (specifyRoot) {
      console.log(
        "note: .specify/ found — the implementation constitution is .specify/memory/constitution.md " +
          "(spec-kit's file); em writes no second copy",
      );
    }
  });

program
  .command("render")
  .description("transpile a model and render it (or emit DOT)")
  .argument("<file>", "input .em file")
  .option("-o, --out <path>", "output path (extension picks the format)")
  .option("-T, --format <fmt>", "output format (svg, png, pdf, ...)")
  .option(
    "--slice <name>",
    "render only this slice, redrawn in its own canonical pattern shape " +
      "(default out: slices/<kebab-slug>.svg)",
  )
  .option(
    "--storyline <name>",
    "render only this storyline: its own slices in order, nothing from outside it " +
      "(default out: storylines/<kebab-slug>.svg)",
  )
  .option(
    "--map",
    "render the storylines as a static site: a draggable canvas of them all, with the flow between " +
      "storylines, at storylines/map.html (-o picks the html path), and beside it each storyline's " +
      "<kebab-slug>.svg and <kebab-slug>.html — the page a canvas frame opens, where clicking a slice " +
      "shows its slice doc. No server needed",
  )
  .option("--full-model", "with --map: also write the full model's page (_full-model.html) and list it in each page's picker")
  .option("--emit-dot", "print the generated DOT instead of rendering")
  .option("--keep-empty-lanes", "keep the API lane even when empty")
  .option(
    "--hide-updates-from",
    "leave `updates from` links out of the picture (drawn dashed by default since 1.25.0); the " +
      "\"Kept current by\" legend still lists them. In a storyline render it also leaves out the " +
      "stub and legend section of a view fed from outside the storyline (GH #625). Gives the " +
      "picture em 1.21.0 to 1.24.0 drew",
  )
  .action(async (file: string, opts) => {
    const draw: DrawOptions = { hideUpdatesFrom: !!opts.hideUpdatesFrom };
    if (opts.map && (opts.slice !== undefined || opts.storyline !== undefined || opts.emitDot)) {
      console.error("em render: --map cannot be combined with --slice, --storyline or --emit-dot");
      process.exit(1);
    }
    if (opts.fullModel && !opts.map) {
      console.error("em render: --full-model applies only with --map");
      process.exit(1);
    }
    if (opts.slice !== undefined && opts.emitDot) {
      console.error("em render: --slice cannot be combined with --emit-dot");
      process.exit(1);
    }
    if (opts.storyline !== undefined && (opts.slice !== undefined || opts.emitDot)) {
      console.error(`em render: --storyline cannot be combined with ${opts.slice !== undefined ? "--slice" : "--emit-dot"}`);
      process.exit(1);
    }

    const { dot, model, grid, diagnostics, refs } = compileFile(file, {
      keepEmptyLanes: opts.keepEmptyLanes,
    });
    // MIL-126: note-binding mismatches read slices/*.md alongside the model, so (like
    // validateLineage/validateFrontmatterCoherence in `em validate`) they're computed here
    // rather than living in compile()'s pure diagnostics. Always warning-severity — folding
    // them in never changes whether rendering proceeds below.
    const allDiagnostics = [...diagnostics, ...validateNoteBindings(model, refs, dirname(file))];
    printDiagnostics(allDiagnostics);
    warnMissingNotes(file, model);

    if (opts.emitDot) {
      if (opts.out) {
        writeFileSync(opts.out, dot);
        console.log(`wrote ${opts.out}`);
      } else {
        process.stdout.write(dot + "\n");
      }
      return;
    }

    if (hasErrors(allDiagnostics)) {
      console.error("not rendering: fix the errors above");
      process.exit(1);
    }

    if (opts.map) {
      const storylines = model.storylines ?? [];
      if (storylines.length === 0) {
        console.error("em render --map: this model declares no storylines");
        process.exit(1);
      }
      const out = opts.out ?? join(dirname(file), "storylines", "map.html");
      const outDir = dirname(out);
      await mkdir(outDir, { recursive: true });
      const rendered: MapSiteStoryline[] = [];
      for (const st of storylines) {
        const sub = buildStorylineDiagram(model, st, { keepEmptyLanes: opts.keepEmptyLanes });
        const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, dirname(file), outDir, draw);
        rendered.push({ name: st.name, slug: kebabSlug(st.name), sliceCount: st.sliceIndexes.length, svg });
      }
      const site = buildMapSite({
        model,
        map: storylineMap(model),
        storylines: rendered,
        mapFile: basename(out),
        fullModelSvg: opts.fullModel ? composeSvg(await layoutDot(dot), model, grid, dirname(file), outDir, draw) : undefined,
      });
      if ("error" in site) {
        console.error(site.error);
        process.exit(1);
      }
      for (const s of rendered) await writeRendered(s.svg, join(outDir, `${s.slug}.svg`), "svg");
      for (const [name, html] of site.files) await writeFile(join(outDir, name), html, "utf8");
      console.log(
        `rendered ${out} (+ ${rendered.length} storyline page${rendered.length === 1 ? "" : "s"} and svg${rendered.length === 1 ? "" : "s"}` +
          `${opts.fullModel ? `, ${FULL_MODEL_PAGE}` : ""})`,
      );
      return;
    }

    if (opts.storyline !== undefined) {
      const found = resolveStorylineArg(model, opts.storyline);
      if ("error" in found) {
        console.error(found.error);
        process.exit(1);
      }
      const out = opts.out ?? defaultStorylineOut(file, found.storyline.name);
      const fmt = opts.format ?? formatFromPath(out);
      await mkdir(dirname(out), { recursive: true }); // storylines/ may not exist yet
      const sub = buildStorylineDiagram(model, found.storyline, { keepEmptyLanes: opts.keepEmptyLanes });
      const raw = await layoutDot(sub.dot);
      const svg = composeSvg(raw, sub.model, sub.grid, dirname(file), dirname(out), draw);
      await writeRendered(svg, out, fmt);
      console.log(`rendered ${out}`);
      return;
    }

    if (opts.slice !== undefined) {
      const lookup = resolveSliceArg(opts.slice, model.slices);
      if ("error" in lookup) {
        console.error(lookup.error);
        process.exit(1);
      }
      const out = opts.out ?? defaultSliceOut(file, opts.slice, docDirOf(model.slices[lookup.index]));
      const fmt = opts.format ?? formatFromPath(out);
      await mkdir(dirname(out), { recursive: true }); // slices/ may not exist yet
      const { model: sliceModel, grid: sliceGrid, dot: sliceDot } = buildSliceDiagram(model, lookup.index, {
        keepEmptyLanes: opts.keepEmptyLanes,
        ...draw,
      });
      const raw = await layoutDot(sliceDot);
      const svg = composeSvg(raw, sliceModel, sliceGrid, dirname(file), dirname(out), draw);
      await writeRendered(svg, out, fmt);
      console.log(`rendered ${out}`);
      return;
    }

    const out = opts.out ?? defaultOut(file, opts.format ?? "svg");
    const fmt = opts.format ?? formatFromPath(out);
    await renderDot(dot, model, grid, out, fmt, dirname(file), draw);
    console.log(`rendered ${out}`);
  });

program
  .command("export")
  .description("export a versioned JSON snapshot of the normalized model")
  .argument("<file>", "input .em file")
  .option("-o, --out <path>", "write to a file instead of stdout")
  .option(
    "--slice <key>",
    "export only this slice's object (pattern/fields/doc) instead of the whole model (export " +
      "key, MIL-128) — refuses only if THIS slice has an error; an unrelated slice's breakage " +
      "elsewhere in the model doesn't block it (see docs/cli.md)",
  )
  .option(
    "--doc-json",
    "emit the structured slice-doc export (GH #401) instead of the model snapshot: per slice the " +
      "frontmatter join plus the parsed sections as data (fields, invariants, scenarios, error " +
      "flows, open questions) and a model-level invariant catalog. Own schema version; whole " +
      "model only (does not combine with --slice)",
  )
  .option(
    "--include-html",
    "with --doc-json, include each slice doc's rendered HTML body (excluded by default; the " +
      "authored body never appears in a plain export)",
  )
  .action((file: string, opts: { out?: string; slice?: string; docJson?: boolean; includeHtml?: boolean }) => {
    const { model, refs, diagnostics, source } = compileFile(file);
    printDiagnostics(diagnostics);

    if (opts.docJson) {
      if (opts.slice) {
        console.error("em export --doc-json: exports the whole model and does not combine with --slice");
        process.exit(1);
      }
      if (hasErrors(diagnostics)) {
        console.error("not exporting: fix the errors above");
        process.exit(1);
      }
      const exportedDoc = buildDocJsonExport(model, refs, diagnostics, source, file, { includeHtml: opts.includeHtml });
      printDiagnostics(newDiagnostics(exportedDoc.diagnostics, diagnostics));
      if (opts.out) {
        writeFileSync(opts.out, exportedDoc.text + "\n");
        console.log(`wrote ${opts.out}`);
      } else {
        process.stdout.write(exportedDoc.text + "\n");
      }
      return;
    }

    if (opts.slice) {
      // Scoped export deliberately does NOT reuse the whole-model error guard below: the
      // ticket's own motivation for `--slice` is an agent implementing one already-ratified
      // slice while the rest of a large, still-WIP model has unrelated errors — the same
      // "don't gate on breakage elsewhere" call `--slice-ready` already made (see its own
      // scoping comment above). Only an error that concerns THIS slice (bare key, or an
      // element ref prefixed `<key>/`) refuses.
      const key = resolveSliceOrExit("em export --slice", model, refs, opts.slice);
      const scopedErrors = diagnostics.filter(
        (d) => d.severity === "error" && d.refs?.some((r) => r === key || r.startsWith(`${key}/`)),
      );
      if (scopedErrors.length > 0) {
        console.error(`not exporting: slice "${key}" has errors — fix them first`);
        process.exit(1);
      }

      const sliceExport = buildSliceExport(model, refs, diagnostics, source, file, key);
      if (!sliceExport.found) {
        console.error(`em export --slice: no slice with export key "${key}" in this model`);
        process.exit(1);
      }
      printDiagnostics(newDiagnostics(sliceExport.diagnostics, diagnostics));

      if (opts.out) {
        writeFileSync(opts.out, sliceExport.text! + "\n");
        console.log(`wrote ${opts.out}`);
      } else {
        process.stdout.write(sliceExport.text! + "\n");
      }
      return;
    }

    if (hasErrors(diagnostics)) {
      console.error("not exporting: fix the errors above");
      process.exit(1);
    }

    const exported = buildExport(model, refs, diagnostics, source, file);
    printDiagnostics(newDiagnostics(exported.diagnostics, diagnostics));

    if (opts.out) {
      writeFileSync(opts.out, exported.text + "\n");
      console.log(`wrote ${opts.out}`);
    } else {
      process.stdout.write(exported.text + "\n");
    }
  });

/** `em api generate` (and its deprecated `em typespec` alias): compile, refuse on errors,
 *  write `<modelDir>/contracts/<modelKey>.tsp` (R6) — or `-o`, or stdout. */
function runApiGenerate(file: string, opts: { out?: string; stdout?: boolean }): void {
  const compiled = compileFile(file);
  const { source } = compiled;
  printDiagnostics(compiled.diagnostics);
  if (hasErrors(compiled.diagnostics)) {
    console.error("not generating: fix the errors above");
    process.exit(1);
  }
  const generated = generateContract(file, source, compiled, opts.out);
  printDiagnostics(newDiagnostics(generated.diagnostics, compiled.diagnostics));
  if (opts.stdout) {
    process.stdout.write(generated.text);
    return;
  }
  mkdirSync(dirname(generated.contractPath), { recursive: true });
  writeFileSync(generated.contractPath, generated.text);
  console.log(`wrote ${generated.contractPath}`);
}

const api = program
  .command("api")
  .description("the model-owned TypeSpec contract for its `public` surface (MIL-237, see docs/cli.md)");

api
  .command("generate")
  .description(
    "write the TypeSpec contract for the model's public commands, events and views to " +
      "<model dir>/contracts/<model key>.tsp",
  )
  .argument("<file>", "input .em file")
  .option("-o, --out <path>", "write to this path instead of <model dir>/contracts/<model key>.tsp")
  .option("--stdout", "print the contract instead of writing it")
  .action((file: string, opts: { out?: string; stdout?: boolean }) => runApiGenerate(file, opts));

api
  .command("check")
  .description(
    "is the committed contract current? With --base, annotate each public-surface change since " +
      "that revision additive or breaking (annotation only — exits 1 only when stale)",
  )
  .argument("<file>", "input .em file")
  .option("--base <rev>", "git revision to diff the public surface against")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { base?: string; json?: boolean }) => {
    const outcome = runApiCheck(file, opts.base);
    printDiagnostics(outcome.diagnostics);
    if (!outcome.ok) {
      console.error(outcome.message);
      process.exit(1);
    }
    if (opts.json) process.stdout.write(buildApiCheckJson(outcome.report) + "\n");
    else for (const line of formatApiCheckText(outcome.report)) console.log(line);
    if (!outcome.report.current) process.exitCode = 1;
  });

api
  .command("surface")
  .description(
    "the model's public commands, events, views and reachable declared types as a versioned " +
      "JSON document for companion tools (GH #448, see docs/cli.md)",
  )
  .argument("<file>", "input .em file")
  .option("--json", "print a JSON document instead of the text listing (see docs/cli.md)")
  .action((file: string, opts: { json?: boolean }) => {
    const outcome = runApiSurface(file);
    printDiagnostics(outcome.diagnostics);
    if (!outcome.ok) {
      console.error(outcome.message);
      process.exit(1);
    }
    if (opts.json) process.stdout.write(buildApiSurfaceJson(outcome.report) + "\n");
    else for (const line of formatApiSurfaceText(outcome.report)) console.log(line);
  });

program
  .command("typespec")
  .description("DEPRECATED alias of `em api generate --stdout` (use em api generate)")
  .argument("<file>", "input .em file")
  .option("-o, --out <path>", "write to a file instead of stdout")
  .action((file: string, opts: { out?: string }) => {
    console.error("warn: em typespec is deprecated — use em api generate");
    runApiGenerate(file, opts.out ? { out: opts.out } : { stdout: true });
  });

program
  .command("diff")
  .description("compare two models structurally (two files, or one file across git revisions)")
  .argument("<old>", "old model file — or the file to diff, when using --from")
  .argument("[new]", "new model file (omit when using --from/--to)")
  .option("--from <rev>", "diff <old> against this git revision instead of a second file")
  .option("--to <rev>", "diff against this git revision instead of the current file (requires --from)")
  .option("--exit-code", "exit 1 if the models differ, 0 if identical (git-diff convention)")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action(
    (
      oldFile: string,
      newFile: string | undefined,
      opts: { from?: string; to?: string; exitCode?: boolean; json?: boolean },
    ) => {
      const plan = planDiffArgs(oldFile, newFile, opts);
      if ("error" in plan) {
        console.error(plan.error);
        process.exit(1);
      }
      if (plan.form === "files") {
        const oldSource = readFileOrExit(plan.oldFile);
        const newSource = readFileOrExit(plan.newFile);
        const lineage: LineageResolvers = {
          oldDoc: (key) => readSliceDoc(dirname(plan.oldFile), key),
          newDoc: (key) => readSliceDoc(dirname(plan.newFile), key),
        };
        runDiff(oldSource, plan.oldFile, newSource, plan.newFile, opts.exitCode, opts.json, lineage, {
          old: diskReader(dirname(plan.oldFile)),
          new: diskReader(dirname(plan.newFile)),
        });
        return;
      }
      const oldSource = readAtRevision(plan.file, plan.from);
      const oldLabel = `${plan.file}@${plan.from}`;
      const newSource = plan.to ? readAtRevision(plan.file, plan.to) : readFileOrExit(plan.file);
      const newLabel = plan.to ? `${plan.file}@${plan.to}` : plan.file;
      const lineage: LineageResolvers = {
        oldDoc: (key) => resolveDocAtRevision(plan.file, key, plan.from),
        newDoc: (key) =>
          plan.to ? resolveDocAtRevision(plan.file, key, plan.to) : readSliceDoc(dirname(plan.file), key),
      };
      runDiff(oldSource, oldLabel, newSource, newLabel, opts.exitCode, opts.json, lineage, {
        old: gitReader(plan.file, plan.from),
        new: plan.to ? gitReader(plan.file, plan.to) : diskReader(dirname(plan.file)),
      });
    },
  );

program
  .command("glossary")
  .description("cross-model glossary of terms, with consistency checks across models (see docs/cli.md)")
  .argument("<files...>", "input .em files")
  .option("--json", "print the full glossary document instead of the text report")
  .option("-o, --out <path>", "write the JSON document to a file instead of stdout (requires --json)")
  .option("--list-conflicts", "print only the conflict lines, no summary")
  .option(
    "--fail-on-conflicts",
    "exit non-zero if any cross-model term conflicts were found (opt-in — conflicts are warnings and don't block by default)",
  )
  .option(
    "--waive-file <path>",
    "a baseline file of field names whose field-type-conflict is deliberate, one per line (`#` comments allowed); " +
      "waived terms are reported separately and ignored by --fail-on-conflicts; kind-conflict is never waived; missing file = no waivers",
  )
  .action(
    (
      files: string[],
      opts: { json?: boolean; out?: string; listConflicts?: boolean; failOnConflicts?: boolean; waiveFile?: string },
    ) => {
      const plan = planGlossaryArgs(opts);
      if ("error" in plan) {
        console.error(plan.error);
        process.exit(1);
      }

      const inputs: GlossaryModelInput[] = [];
      const sources: GlossaryFileSide[] = [];
      let anyErrors = false;
      for (const file of files) {
        const source = readFileOrExit(file);
        const result = compileSource(source, file, diskReader(dirname(file)));
        printDiagnosticsFor(file, result.diagnostics);
        if (hasErrors(result.diagnostics)) anyErrors = true;
        inputs.push({ label: file, model: result.model });
        sources.push({ label: file, source });
      }
      if (anyErrors) {
        console.error("not building glossary: fix the errors above");
        process.exit(1);
      }

      const glossary = buildGlossary(inputs);
      const allConflicts = [...detectKindConflicts(glossary), ...detectFieldTypeConflicts(glossary)];
      const applied = applyGlossaryWaivers(allConflicts, opts.waiveFile ? readWaiveFile(opts.waiveFile) : []);
      const conflicts = applied.conflicts;
      const waived = applied.waived;
      for (const n of applied.unusedWaivers) console.error(`note: waiver "${n}" (${opts.waiveFile}) excuses no field-type conflict - ignored`);

      if (opts.json) {
        const json = buildGlossaryJson(glossary, conflicts, sources, opts.waiveFile ? waived : undefined);
        if (opts.out) {
          writeFileSync(opts.out, json + "\n");
          console.log(`wrote ${opts.out}`);
        } else {
          process.stdout.write(json + "\n");
        }
      } else if (opts.listConflicts) {
        if (conflicts.length === 0) console.log("no conflicts");
        else for (const c of conflicts) console.log(`  ${formatConflictLine(c)}`);
        for (const c of waived) console.log(`  waived ${formatConflictLine(c)}`);
      } else {
        console.log(formatGlossarySummary(glossary, conflicts, waived));
      }

      // Same rationale as em diff's --exit-code: set the code rather than
      // process.exit() so stdout to a pipe (a large --json -o document) can't
      // be truncated.
      if (opts.failOnConflicts && hasConflicts(conflicts)) process.exitCode = 1;
    },
  );

program
  .command("catalog")
  .description("generate a browsable static HTML catalog site over one or more .em models (see docs/cli.md)")
  .argument("<files...>", "input .em files")
  .option("-o, --out <dir>", "output directory", "catalog")
  .option("-T, --format <fmt>", "diagram format embedded in the catalog (svg or png)", "svg")
  .option("--title <text>", "catalog site title", "Event Model Catalog")
  .option("--keep-empty-lanes", "keep the API lane even when empty")
  .option(
    "--hide-updates-from",
    "leave `updates from` links out of the picture (drawn dashed by default since 1.25.0); the " +
      "\"Kept current by\" legend still lists them. Gives the picture em 1.21.0 to 1.24.0 drew",
  )
  .action(
    async (
      files: string[],
      opts: { out: string; format: string; title: string; keepEmptyLanes?: boolean; hideUpdatesFrom?: boolean },
    ) => {
      const plan = planCatalogArgs(opts);
      if ("error" in plan) {
        console.error(plan.error);
        process.exit(1);
      }

      const inputs: CatalogModelInput[] = [];
      // Tracked so the post-buildCatalog print below can skip diagnostics already printed
      // here (ref-collision warnings now live in compileFile()'s own `diagnostics`, and
      // buildCatalog() forwards those same, reference-identical objects rather than
      // recomputing them — printing both lists unfiltered would double-print them).
      const diagnosticsByFile = new Map<string, Diagnostic[]>();
      let anyErrors = false;
      for (const file of files) {
        const { dot, model, grid, diagnostics, refs } = compileFile(file, { keepEmptyLanes: opts.keepEmptyLanes });
        printDiagnosticsFor(file, diagnostics);
        diagnosticsByFile.set(file, diagnostics);
        warnMissingNotes(file, model);
        if (hasErrors(diagnostics)) anyErrors = true;
        inputs.push({ file, model, grid, dot, refs });
      }
      if (anyErrors) {
        console.error("not building catalog: fix the errors above");
        process.exit(1);
      }

      const result = await buildCatalog(inputs, {
        outDir: opts.out,
        format: plan.format,
        title: opts.title,
        keepEmptyLanes: opts.keepEmptyLanes,
        hideUpdatesFrom: !!opts.hideUpdatesFrom,
      });
      for (const d of result.diagnostics) {
        const already = diagnosticsByFile.get(d.file) ?? [];
        printDiagnosticsFor(d.file, newDiagnostics(d.diagnostics, already));
      }
      const modelWord = result.models === 1 ? "model" : "models";
      const sliceWord = result.slices === 1 ? "slice" : "slices";
      console.log(`wrote ${opts.out}/ (${result.models} ${modelWord}, ${result.slices} ${sliceWord})`);
    },
  );

// Namespace for slice-doc authoring/maintenance subcommands: `new` (MIL-97, scaffolds a fresh
// slice doc's frontmatter) and `index` (MIL-98, regenerates the model README's Slices table)
// share the `em slice <verb>` shape rather than living as separate top-level commands.
const slice = program.command("slice").description("author and maintain slice docs");

slice
  .command("new")
  .description(
    "scaffold a fresh slices/<key>.md doc — the 5 frontmatter keys required at `status: draft`, " +
      "the `# Slice:` heading and diagram-image stub, then every template section: the generated " +
      "regions (command/event/view field tables, Invariants) filled from the model with --wire " +
      "(template placeholders otherwise — `em slice sync` fills them), the authored sections " +
      "(Intent, Scenarios, Open Questions, ...) with placeholder bullets (see " +
      ".claude/skills/event-modeling-shared/reference/slice-doc-schema.md, templates/slice.md)",
  )
  .argument("<name>", "slice display name (e.g. \"Request Payment\") — kebab-cased for the filename")
  .requiredOption("--pattern <pattern>", `slice pattern: ${SLICE_PATTERNS.join(" | ")}`)
  .requiredOption("--swimlane <swimlane>", 'swimlane, e.g. "Persona → Context"')
  .option("-f, --force", "overwrite the file if it already exists")
  .option(
    "--wire <model-file>",
    "also insert the `note \"slices/<key>.md\"` line onto the slice's primary element in this " +
      ".em file (matched by export key), instead of just printing it to paste by hand (MIL-161)",
  )
  .option(
    "--stub",
    "write a near-free stub instead: same 5 frontmatter keys, but a one-line placeholder body " +
      "instead of the diagram-image stub and every judgment section (MIL-184) — deepen it later " +
      "by re-running without --stub and -f",
  )
  .action((name: string, opts: { pattern: string; swimlane: string; force?: boolean; wire?: string; stub?: boolean }) => {
    if (!isSlicePattern(opts.pattern)) {
      console.error(
        `em slice new: invalid --pattern "${opts.pattern}" — expected one of: ${SLICE_PATTERNS.join(", ")}`,
      );
      process.exit(1);
    }

    const key = sliceDocKey(name);
    // The note clause written into the model is always `slices/<key>.md`, relative to the file
    // that declares the slice (GH #421). Where the FILE goes: `slices/` under the cwd, or — with
    // --wire naming a model whose slice sits in a storyline folder — that folder's `slices/`.
    const notePath = `slices/${key}.md`;
    let dir = "slices";
    let path = join(dir, `${key}.md`);
    if (existsSync(path) && !opts.force) {
      console.error(`refusing to overwrite ${path} (use --force)`);
      process.exit(1);
    }

    // Resolve (never write anything yet) BEFORE touching the doc file, so a --wire failure
    // (no matching slice, ambiguous primary element, already wired) leaves nothing written at
    // all rather than a doc with no wiring and a non-zero exit.
    let wired: { content: string; sliceName: string; elementName: string; target: string } | null = null;
    // MIL-266: with a model in hand (--wire), the doc's generated regions are filled from it;
    // without one they carry the template's placeholders until `em slice sync` fills them.
    let regions: GeneratedRegion[] | undefined;
    let alternatives: string[] = [];
    let allOf: string[] = [];
    if (opts.wire) {
      const { model, refs, diagnostics, source } = compileFile(opts.wire);
      printDiagnostics(diagnostics);
      if (hasErrors(diagnostics)) {
        console.error(`em slice new --wire: not wiring — fix the errors in ${opts.wire} above`);
        process.exit(1);
      }
      // GH #421: a slice declared in a storyline model file is wired in THAT file (its line
      // numbers count there); a root slice in the root as before.
      const sliceFile = model.slices[refs.sliceKeys.indexOf(key)]?.file;
      const wireTarget = sliceFile ? resolve(dirname(opts.wire), sliceFile) : opts.wire;
      const wireSource = sliceFile ? readFileSync(wireTarget, "utf8") : source;
      if (sliceFile) {
        dir = join(dirname(opts.wire), docDirOf(model.slices[refs.sliceKeys.indexOf(key)]), "slices");
        path = join(dir, `${key}.md`);
        if (existsSync(path) && !opts.force) {
          console.error(`refusing to overwrite ${path} (use --force)`);
          process.exit(1);
        }
      }
      const result = wireSliceNote(wireSource, model, refs, key, opts.pattern, notePath);
      if (!result.ok) {
        console.error(`em slice new --wire: ${result.message}`);
        process.exit(1);
      }
      wired = { ...result, target: wireTarget };
      regions = buildSliceRegions(model, [refs.sliceKeys.indexOf(key)]);
      const sliceEvents = model.slices[refs.sliceKeys.indexOf(key)].elements.filter((e) => e.kind === "event");
      alternatives = sliceEvents.filter((e) => e.alternativeGroup !== undefined).map((e) => e.name);
      allOf = sliceEvents.filter((e) => e.allOfGroup !== undefined).map((e) => e.name);
    }

    mkdirSync(dir, { recursive: true });
    const content = opts.stub
      ? buildStubDocContent(name, opts.pattern, opts.swimlane)
      : buildSliceDocContent(name, key, opts.pattern, opts.swimlane, regions, alternatives, allOf);
    writeFileSync(path, content);
    console.log(`wrote ${path}`);

    if (wired) {
      writeFileSync(wired.target, wired.content);
      console.log(`wired ${path} onto ${wired.elementName} in slice "${wired.sliceName}" (${wired.target})`);
    } else {
      console.log(`add this to the slice's primary element in the .em file:`);
      console.log(`  note "${path}"`);
    }
  });

slice
  .command("sync")
  .description(
    "regenerate the GENERATED regions (command/event/view field tables, the Invariants list) of " +
      "existing slice docs in place from the model, authored sections untouched (MIL-266); docs " +
      "without regions are skipped with a note. --check never writes and exits 1 when a doc is stale. " +
      "A ratified or shipped doc is synced too and keeps its signature (GH #347): `ratifiedHash` covers the " +
      "authored text only, and an intact hash still in an older scope is re-stamped in the same write; a " +
      "`note:` line says so",
  )
  .argument("<model-file>", "the .em model whose bound slice docs to sync")
  .argument("[key]", "only the doc this slice's export key resolves to")
  .option("--check", "report ok / stale / no-regions per doc without writing; exit 1 when any is stale")
  .option("--json", "print the machine-readable report (sliceSyncSchemaVersion 1.0)")
  .action((file: string, key: string | undefined, opts: { check?: boolean; json?: boolean }) => {
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics.filter((d) => d.severity === "error"));
    if (hasErrors(diagnostics)) {
      console.error(`em slice sync: not syncing — fix the errors in ${file} above`);
      process.exit(1);
    }
    const check = opts.check === true;
    if (key !== undefined) key = resolveSliceOrExit("em slice sync", model, refs, key);
    const outcome = runSliceSync(model, refs, dirname(file), key, check);
    if (!outcome.ok) {
      console.error(`em slice sync: ${outcome.message}`);
      process.exit(1);
    }
    const { out, err } = formatSliceSync(outcome.docs, check);
    for (const line of err) console.error(line);
    if (opts.json) process.stdout.write(buildSliceSyncJson(file, outcome.docs) + "\n");
    else for (const line of out) console.log(line);
    if (sliceSyncFailed(outcome.docs, check)) process.exit(1);
  });

slice
  .command("stub-all")
  .description(
    "scaffold + wire a near-free stub (`em slice new --stub`'s content, MIL-184) for every " +
      "slice in <file> with no resolvable doc — the fast path to status coloring for an " +
      "exploratory/backbone model without hand-running `slice new` per slice. Skips a " +
      "continuation slice (MIL-208, it has no doc of its own), an already-documented slice, and " +
      "a slice whose pattern can't be classified",
  )
  .argument("<file>", "input .em file")
  .option("--status <status>", `target status for every stub: ${STUB_STATUSES.join(" | ")}`, "draft")
  .option("--by <name>", "identity for reviewedBy/ratifiedBy — required unless --status draft")
  .option("--implemented-in <url>", "PR/commit URL for implementedIn — required with --status implemented")
  .option("--dry-run", "list what would be stubbed/wired without writing anything")
  .action((file: string, opts: { status: string; by?: string; implementedIn?: string; dryRun?: boolean }) => {
    if (!isStubStatus(opts.status)) {
      console.error(`em slice stub-all: invalid --status "${opts.status}" — expected one of: ${STUB_STATUSES.join(", ")}`);
      process.exit(1);
    }
    if (opts.status !== "draft" && !opts.by) {
      console.error(`em slice stub-all: --status ${opts.status} requires --by <name>`);
      process.exit(1);
    }
    if (opts.status === "implemented" && !opts.implementedIn) {
      console.error("em slice stub-all: --status implemented requires --implemented-in <url>");
      process.exit(1);
    }

    const { model, refs, diagnostics, source } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("em slice stub-all: not stubbing — fix the errors above");
      process.exit(1);
    }

    mkdirSync(join(dirname(file), "slices"), { recursive: true });
    const result = runStubAll(model, refs, dirname(file), source, {
      status: opts.status,
      by: opts.by ?? null,
      on: localIsoDate(),
      implementedInUrl: opts.implementedIn ?? null,
      dryRun: opts.dryRun === true,
    });

    for (const outcome of result.outcomes) {
      if (outcome.kind === "skip") {
        console.log(`skip ${outcome.sliceKey} — ${outcome.reason}`);
        continue;
      }
      const verb = opts.dryRun ? "would stub" : "stubbed";
      const wireNote = outcome.wired ? `wired onto ${outcome.elementName}` : "already wired";
      console.log(
        `${verb} ${outcome.path} (${outcome.sliceKey}, pattern: ${outcome.pattern}, swimlane: "${outcome.swimlane}", ` +
          `status: ${outcome.status}, ${wireNote})`,
      );
    }

    if (!opts.dryRun && result.source !== source) {
      writeFileSync(file, result.source);
    }
  });

slice
  .command("index")
  .description(
    "rewrite the model's sibling README.md's GENERATED Slices table from `em export`'s slice " +
      "facts (key, pattern, doc status/implementedIn) — the hand-maintained table is deprecated",
  )
  .argument("<file>", "input .em file")
  .option("--check", "verify the table is current; exit non-zero on drift without writing (CI)")
  .option("--full", "every lifecycle column (reviewed/ratified/owner/tracking/implemented/conformed) instead of the reader's five")
  .action((file: string, opts: { check?: boolean; full?: boolean }) => {
    const { model, diagnostics, refs } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("not indexing: fix the errors above");
      process.exit(1);
    }

    const result = runSliceIndex(model, refs, file, !!opts.check, { full: !!opts.full });
    printDiagnostics(newDiagnostics(result.table.diagnostics, diagnostics));

    if (!result.ok) {
      console.error(result.message);
      process.exit(1);
    }
    if (result.wrote) {
      console.log(`wrote ${result.readmePath}`);
    } else {
      console.log(`ok — ${result.readmePath}'s Slices table is already up to date`);
    }
    if (result.storylines === "absent") {
      console.log(
        `note: ${result.readmePath} has no <!-- GENERATED:storylines:start --> / :end markers, so the storyline table ` +
          "was not written — add the ## Storylines section from templates/model-readme.md to get it",
      );
    }
  });

slice
  .command("mark-implemented")
  .description(
    "flip a slice doc's frontmatter to `status: implemented` / `implementedIn: <pr-url>` — the " +
      "one edit an implementing agent makes to a ratified doc at merge (MIL-103, replaces the " +
      "em-sdd-bridge `em-sdd-mark-implemented` script; see reference/implement.md §6). " +
      "Applies only to a `ready-to-implement` doc (MIL-277: a `draft`/`reviewed` doc refuses — " +
      "ratify first). Also records the shipped version beside the link (MIL-284): `shippedVersion:`, " +
      "`shippedRef:` (the doc's `ratifiedRef:`, when it has one) and `shippedOn:`, and opens the next " +
      "version as a `draft` when an Open Question was deferred to it (MIL-283). Idempotent on " +
      "the same URL — also after that draft opened; refuses to overwrite a different one; never touches " +
      "the doc body except to re-open those deferred questions",
  )
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .argument("<pr-url>", "merged PR (or commit) URL")
  .option("--on <date>", "merge date recorded as `shippedOn:`, YYYY-MM-DD (default: today, local date; MIL-284)")
  .option(
    "--unit <repo>",
    "record this URL for one work unit of the slice — the unit's repo id (GH #539). Required for a slice whose code is in more than one repository: each unit's pull request is recorded on its own, and the doc flips when every unit has one",
  )
  .option("--json", "print a JSON document instead of text: { path, changed, implementedIn, nextDraft: { version, reopened[] } | null } (GH #285); with --unit also { unit, complete, waiting }")
  .action((file: string, sliceKey: string, prUrl: string, opts: { on?: string; unit?: string; json?: boolean }) => {
    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em slice mark-implemented: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    sliceKey = resolveSliceOrExit("em slice mark-implemented", model, refs, sliceKey);

    // Scoped the same way `em export --slice`/`em validate --slice-ready` are: only an error
    // concerning THIS slice (bare key, or an element ref prefixed `<key>/`) refuses — an
    // unrelated slice's breakage elsewhere in a large, still-WIP model doesn't block marking
    // this one implemented.
    const scopedErrors = diagnostics.filter(
      (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    );
    if (scopedErrors.length > 0) {
      console.error(`em slice mark-implemented: slice "${sliceKey}" has errors — fix them first`);
      process.exit(1);
    }

    // GH #539: a slice whose code is in more than one repository is recorded unit by unit.
    // GH #587: a unit in a repository marked `deferred: true` is not owed. The doc flips when
    // every owed unit has its pull request, and its record names the repositories that were built.
    const sliceUnits = workUnitsOf({ file, model, refs }, buildUnitIndex(model, refs, dirname(file)), sliceKey);
    const unitRepos = sliceUnits?.owed ?? null;
    const deferredRepos = sliceUnits?.deferred ?? [];
    const failUnit = (m: string): never => {
      console.error(`em slice mark-implemented: ${m}`);
      process.exit(1);
    };
    if (opts.unit !== undefined) {
      if (unitRepos === null) failUnit(`--unit ${opts.unit}: the model has no code-map.yaml, so slice "${sliceKey}" ships as one pull request — drop --unit`);
      else if (deferredRepos.includes(opts.unit)) failUnit(`--unit ${opts.unit}: repo "${opts.unit}" is marked \`deferred: true\` in system.yaml, so slice "${sliceKey}" owes no unit there — remove the mark when that repository is being built`);
      else if (!unitRepos.includes(opts.unit)) failUnit(`--unit ${opts.unit}: slice "${sliceKey}" has no work unit in repo "${opts.unit}" — its units are in: ${unitRepos.join(", ") || "(none)"}`);
    } else if (unitRepos !== null && unitRepos.length > 1) {
      failUnit(`slice "${sliceKey}" has ${unitRepos.length} work units (${unitRepos.join(", ")}) — record each pull request with --unit <repo>; the doc flips when every unit has one`);
    } else if (unitRepos !== null && unitRepos.length === 0 && deferredRepos.length > 0) {
      failUnit(`slice "${sliceKey}" owes no work unit: every repository its code is in (${deferredRepos.join(", ")}) is marked \`deferred: true\` in system.yaml — nothing was built to record`);
    }
    // Per-unit record whenever the slice's code is in more than one repository, deferred ones
    // included: with one owed unit and one deferred, the record still says which was built.
    let perUnit: { repo: string; all: string[]; deferred: string[] } | undefined;
    if (unitRepos !== null && unitRepos.length + deferredRepos.length > 1) {
      perUnit = { repo: opts.unit ?? unitRepos[0], all: unitRepos, deferred: deferredRepos };
    }

    const result = runMarkImplemented(model, refs, dirname(file), sliceKey, prUrl, opts.on ?? localIsoDate(), perUnit);
    if (!result.ok) {
      console.error(`em slice mark-implemented: ${result.message}`);
      process.exit(1);
    }
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            path: result.path,
            changed: result.changed,
            implementedIn: result.implementedIn ?? prUrl,
            nextDraft: result.openedDraft ? { version: result.openedDraft.version, reopened: result.openedDraft.titles } : null,
            ...(perUnit ? { unit: `${sliceKey}@${perUnit.repo}`, complete: result.complete === true, waiting: result.waiting ?? [] } : {}),
          },
          null,
          2,
        ),
      );
      return;
    }
    if (perUnit && result.complete !== true) {
      const waiting = result.waiting ?? [];
      console.log(
        `${result.changed ? "recorded" : "already recorded (no-op)"}: ${sliceKey}@${perUnit.repo} (${prUrl}) — ${perUnit.all.length - waiting.length} of ${perUnit.all.length} units; ` +
          `${result.path} stays ready-to-implement until ${waiting.join(", ")} ${waiting.length === 1 ? "is" : "are"} recorded`,
      );
      return;
    }
    console.log(
      result.changed
        ? `marked implemented: ${result.path} (implementedIn: ${result.implementedIn ?? prUrl})`
        : `already implemented (no-op): ${result.path}`,
    );
    if (result.openedDraft) {
      console.log("");
      console.log(formatNextDraftNotice(result.path, result.openedDraft, prUrl));
    }
  });

slice
  .command("review")
  .description(
    "flip a slice doc's frontmatter to `status: reviewed` and record `reviewedBy:`/`reviewedOn:` " +
      "— the FIRST of the two human gates (MIL-201, docs/process.md#the-slice-lifecycle-gates): " +
      "the room walked this slice and every open question it raised is resolved. Ratification is " +
      "a separate, later gate (`em slice ratify`). Legal from `status: draft`; idempotent on the " +
      "same --by/--on pair; refuses to overwrite a different one already recorded (--again re-records " +
      "it); refuses a doc with an unchecked `## Open Questions` item unless --allow-open (GH #333); " +
      "refuses a doc already `ready-to-implement`/`implemented`; never touches `version:` or the doc body",
  )
  .argument("<file>", "input .em file")
  .argument("[slice-key...]", "slice export key (kebab-case); two or more keys review them as one all-or-nothing batch (GH #491)")
  .option("--storyline <name>", "review this storyline's own slices that are not yet ratified as one all-or-nothing batch (GH #491); a slice whose doc belongs to another storyline, or that shipped with no version open, is left out and named; not with slice keys")
  .requiredOption("--by <name>", "the reviewer's (or facilitator's) name")
  .option("--on <date>", "review date, YYYY-MM-DD (default: today, local date)")
  .option("--roster <path>", "optional ratifier roster to check --by against (GH #259; default: the nearest em-policy.yaml with a roster above the model, else a legacy ratifiers.yaml; none = no check, the git host decides who may approve; either file may be named)")
  .option("--again", "re-record reviewedBy/reviewedOn on a doc already `status: reviewed` (prints old -> new); still refused on ready-to-implement/implemented")
  .option("--allow-open", "record the review although `## Open Questions` has unchecked items (a deliberately partial walk); prints a notice with the open count")
  .action((file: string, sliceKeys: string[], opts: { by: string; on?: string; roster?: string; again?: boolean; allowOpen?: boolean; storyline?: string }) => {
    if (isBatchRequest("em slice review", sliceKeys, opts.storyline, undefined)) {
      return batchAction({ kind: "review", file, keys: sliceKeys, storyline: opts.storyline, by: opts.by, on: opts.on, roster: opts.roster, again: opts.again, allowOpen: opts.allowOpen });
    }
    let sliceKey = sliceKeys[0];
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    sliceKey = resolveSliceOrExit("em slice review", model, refs, sliceKey);

    // Scoped the same way `em slice ratify`/`em slice mark-implemented`/`em export --slice`/
    // `em validate --slice-ready` are: only an error concerning THIS slice refuses.
    const scopedErrors = diagnostics.filter(
      (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    );
    if (scopedErrors.length > 0) {
      console.error(`em slice review: slice "${sliceKey}" has errors — fix them first`);
      process.exit(1);
    }

    const rosterRefused = checkRosterForWrite(loadRoster(dirname(file), opts.roster, rosterContextFor(model, file)), "reviewers", opts.by, model, refs.sliceKeys.indexOf(sliceKey), computeModelKey(model, file));
    if (rosterRefused !== null) {
      console.error(`em slice review: ${rosterRefused}`);
      process.exit(1);
    }

    const today = localIsoDate();
    const reviewedOn = opts.on ?? today;
    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em slice review: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }

    const result = runReview(model, refs, dirname(file), sliceKey, opts.by, reviewedOn, {
      again: opts.again === true,
      allowOpen: opts.allowOpen === true,
    });
    if (!result.ok) {
      console.error(`em slice review: ${result.message}`);
      process.exit(1);
    }
    if (result.allowedOpen !== undefined) {
      console.error(`notice: --allow-open — reviewing "${sliceKey}" with ${result.allowedOpen} unchecked Open Questions item(s)`);
    }
    console.log(
      result.changed
        ? result.previous
          ? `re-reviewed: ${result.path} (reviewedBy: ${result.previous.by} -> ${opts.by}, reviewedOn: ${result.previous.on} -> ${reviewedOn})`
          : `reviewed: ${result.path} (reviewedBy: ${opts.by}, reviewedOn: ${reviewedOn})`
        : `already reviewed (no-op): ${result.path}`,
    );
  });

/** GH #491: is this `em slice review|ratify` a batch (two or more keys, or --storyline)? Exits 1 on
 *  a misuse: no key and no --storyline, keys together with --storyline, or (ratify) the per-slice
 *  --meaning-unchanged/--contract-change with a batch. A single key is not a batch: it keeps today's path. */
function isBatchRequest(
  command: string,
  keys: string[],
  storyline: string | undefined,
  ratifyFlags: { meaningUnchanged?: boolean; contractChange?: string } | undefined,
): boolean {
  if (keys.length === 0 && storyline === undefined) {
    console.error("error: missing required argument 'slice-key' (or pass --storyline <name>)");
    process.exit(1);
  }
  if (keys.length > 0 && storyline !== undefined) {
    console.error(`${command}: --storyline cannot be combined with slice keys`);
    process.exit(1);
  }
  const batch = storyline !== undefined || keys.length > 1;
  if (batch && ratifyFlags && (ratifyFlags.meaningUnchanged || ratifyFlags.contractChange !== undefined)) {
    console.error(
      `${command}: --meaning-unchanged/--contract-change answer for one slice and cannot be used with a batch — ` +
        "ratify the public-touching slice singly",
    );
    process.exit(1);
  }
  return batch;
}

/** GH #491: the shared body of a batch review/ratify — compile, plan every slice, write only if all pass. */
function batchAction(a: Omit<BatchInput, "model" | "refs" | "diagnostics" | "on"> & { on?: string }): void {
  const command = `em slice ${a.kind}`;
  const { model, refs, diagnostics } = compileFile(a.file);
  printDiagnostics(diagnostics);
  if (a.on !== undefined && !isValidDateString(a.on)) {
    console.error(`${command}: invalid --on date "${a.on}" — expected YYYY-MM-DD`);
    process.exit(1);
  }
  const result = runBatch({ ...a, model, refs, diagnostics, on: a.on ?? localIsoDate() });
  if (!result.ok) {
    for (const line of result.errors) console.error(line);
    process.exit(1);
  }
  for (const line of result.stderr) console.error(line);
  for (const line of result.stdout) console.log(line);
}

/** MIL-238: `, meaningConfirmed: true` /`, contractChange: "<why>"` for a success line, or "". */
function confirmationSuffix(c: MeaningConfirmation | null): string {
  return c ? `, ${meaningConfirmationLine(c)}` : "";
}

slice
  .command("ratify")
  .description(
    "flip a slice doc's frontmatter to `status: ready-to-implement` and record `ratifiedBy:`/" +
      "`ratifiedOn:` — the handoff sign-off (MIL-165, docs/process.md#the-slice-lifecycle-gates) " +
      "that makes who ratified, and when, a first-class recorded fact. The review gate is a check " +
      "on the doc's current `status:`, not on whether `reviewedBy:`/`reviewedOn:` are populated: " +
      "a doc at `reviewed` passes; a `ready-to-implement` doc only when the same signer is " +
      "completing their own record (a changed spec is reopened with " +
      "`em slice revise`, a prose-only change re-signed with `em slice amend`); any other status " +
      "— a `draft` that never went through `em slice review` — is refused unless --skip-review " +
      "is passed, or `review: pull-request` is declared in em-policy.yaml (GH #494), which records the review " +
      "with the sign-off instead. Idempotent on " +
      "the same --by/--on pair; refuses to overwrite a different one already recorded, and (MIL-284) a " +
      "same-pair re-run on a doc whose body moved after sign-off; never " +
      "touches `version:` or the doc body. Inside a git work tree also records `ratifiedRef:` (HEAD, " +
      "refusing a doc with uncommitted changes) and always `ratifiedHash:` (over the authored text only — generated regions and Open Questions deferrals excluded, GH #347/#253); with --no-ref (GH #255) " +
      "only the hash — for a repo whose squash/rebase merges would leave the ref unreachable — and " +
      "git is not consulted",
  )
  .argument("<file>", "input .em file")
  .argument("[slice-key...]", "slice export key (kebab-case); two or more keys ratify them as one all-or-nothing batch (GH #491)")
  .option("--storyline <name>", "ratify this storyline's own slices that are not yet ratified as one all-or-nothing batch (GH #491); a slice whose doc belongs to another storyline, or that has nothing to sign, is left out and named; not with slice keys; a public-touching slice is refused from a batch")
  .requiredOption("--by <name>", "the ratifier's name")
  .option(
    "--no-ref",
    "record ratifiedHash: only, no ratifiedRef: (GH #255) — the signed content keeps its identity, nothing " +
      "points at a commit a squash or rebase merge would orphan; the uncommitted-changes check does not apply",
  )
  .option("--on <date>", "ratification date, YYYY-MM-DD (default: today, local date)")
  .option("--roster <path>", "optional ratifier roster to check --by against (GH #259; default: the nearest em-policy.yaml with a roster above the model, else a legacy ratifiers.yaml; none = no check, the git host decides who may approve; either file may be named)")
  .option(
    "--skip-review",
    "ratify without a recorded review — prints a loud notice on stderr and records `reviewSkipped: <status>` on the doc " +
      "(GH #260) so the bypass is visible to later readers, `em export` and `--slice-ready --json`; cleared by `em slice revise`. Unnecessary under `review: pull-request` in em-policy.yaml (GH #494): a draft then records " +
      "`reviewedBy:`/`reviewedOn:` with the sign-off and no marker",
  )
  .option(
    "--meaning-unchanged",
    "API-first sign-off (MIL-238): this version does not change what the public contract means — " +
      "records `meaningConfirmed: true`; required (or --contract-change) on a slice touching a `public` element",
  )
  .option(
    "--contract-change <why>",
    "API-first sign-off (MIL-238): a consumer must read this change differently, and why — records " +
      "`contractChange: \"<why>\"`",
  )
  .action(
    (
      file: string,
      sliceKeys: string[],
      opts: { by: string; on?: string; skipReview?: boolean; meaningUnchanged?: boolean; contractChange?: string; ref?: boolean; roster?: string; storyline?: string },
    ) => {
      const batch = isBatchRequest("em slice ratify", sliceKeys, opts.storyline, opts);
      // commander: `--no-ref` sets `opts.ref === false`; unset leaves it undefined (ref recorded).
      // GH #493: `merge: squash|rebase` in em-policy.yaml means hash only, as if --no-ref were passed —
      // computed once, for the single-key path and the batch (GH #491) alike.
      const noRef = effectiveNoRef("em slice ratify", dirname(file), opts.ref === false);
      // GH #494: `review: pull-request` in em-policy.yaml makes a draft's ratify record the review.
      const prReviewSource = reviewByPullRequestSource("em slice ratify", dirname(file));
      if (batch) {
        return batchAction({ kind: "ratify", file, keys: sliceKeys, storyline: opts.storyline, by: opts.by, on: opts.on, roster: opts.roster, skipReview: opts.skipReview, noRef, reviewByPullRequest: prReviewSource });
      }
      let sliceKey = sliceKeys[0];
      const flags = parseMeaningFlags(opts.meaningUnchanged, opts.contractChange);
      if (!flags.ok) {
        console.error(`em slice ratify: ${flags.message}`);
        process.exit(1);
      }
      const { model, refs, diagnostics } = compileFile(file);
      printDiagnostics(diagnostics);
      sliceKey = resolveSliceOrExit("em slice ratify", model, refs, sliceKey);

      // Scoped the same way `em slice mark-implemented`/`em export --slice`/`em validate
      // --slice-ready` are: only an error concerning THIS slice refuses.
      const scopedErrors = diagnostics.filter(
        (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
      );
      if (scopedErrors.length > 0) {
        console.error(`em slice ratify: slice "${sliceKey}" has errors — fix them first`);
        process.exit(1);
      }

      const rosterRefused = checkRosterForWrite(loadRoster(dirname(file), opts.roster, rosterContextFor(model, file)), "ratifiers", opts.by, model, refs.sliceKeys.indexOf(sliceKey), computeModelKey(model, file));
      if (rosterRefused !== null) {
        console.error(`em slice ratify: ${rosterRefused}`);
        process.exit(1);
      }

      const today = localIsoDate();
      const ratifiedOn = opts.on ?? today;
      if (opts.on !== undefined && !isValidDateString(opts.on)) {
        console.error(`em slice ratify: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
        process.exit(1);
      }

      const result = runRatify(
        model,
        refs,
        dirname(file),
        sliceKey,
        opts.by,
        ratifiedOn,
        opts.skipReview === true,
        flags.confirmation,
        undefined,
        noRef,
        false,
        prReviewSource === null
          ? null
          : { checkReviewer: () => checkRosterForWrite(loadRoster(dirname(file), opts.roster, rosterContextFor(model, file)), "reviewers", opts.by, model, refs.sliceKeys.indexOf(sliceKey), computeModelKey(model, file)) },
      );
      if (!result.ok) {
        console.error(`em slice ratify: ${result.message}`);
        process.exit(1);
      }
      if (result.reviewRecorded && prReviewSource !== null) {
        for (const line of reviewRecordedNotices(prReviewSource, sliceKey, opts.skipReview === true)) console.error(line);
      }
      // Loud, on stderr, exactly when --skip-review is what let this through — the skip is a
      // visible act in the terminal and in CI logs, and deliberately leaves no trace in the doc.
      if (result.skippedReviewFrom !== null) {
        console.error(
          `notice: --skip-review — ratifying "${sliceKey}" without a recorded review ` +
            `(status was ${result.skippedReviewFrom})`,
        );
      }
      // MIL-198: advisory only, never refuses — ratifying ahead of an upstream slice the model's
      // own timeline puts before this one (query index `in` adjacency, one hop, other slices only)
      // is sometimes deliberate; this just makes it visible in the terminal and CI logs.
      for (const upstream of result.upstreamWarnings) {
        console.error(
          `warn: ratifying "${sliceKey}" ahead of upstream slice "${upstream.sliceKey}" (status: ${upstream.status})`,
        );
      }
      console.log(
        result.changed
          ? `ratified: ${result.path} (ratifiedBy: ${opts.by}, ratifiedOn: ${ratifiedOn}${confirmationSuffix(flags.confirmation)})` +
              (noRef ? " — ratifiedHash only, no ratifiedRef (--no-ref)" : "")
          : `already ratified (no-op): ${result.path}`,
      );
    },
  );

slice
  .command("amend")
  .description(
    "re-sign a PROSE-ONLY change to a signed slice doc in place (GH #488) — the confined-change " +
      "path that spares `em slice revise`, review and ratification. Legal on a `ready-to-implement` doc " +
      "with a recorded sign-off, or a shipped (`implemented`) one, whose body no longer matches " +
      "`ratifiedHash:`; a body that still matches is a no-op. Succeeds only when every changed section is " +
      "prose (`Intent`, `Trigger & Actor`, `Dependencies & Read Models Affected`, `Consumed by`) and, for a " +
      "public-touching slice, the committed contract is current; any changed behaviour section is refused " +
      "(exit 1, nothing written) with the headings named. Re-stamps `ratifiedHash:`/`ratifiedSections:` " +
      "(and `ratifiedRef:` as `ratify` does — HEAD inside git, refusing an uncommitted doc; hash only with " +
      "--no-ref) and records `amendedBy:`/`amendedOn:`; `version:`, `status:`, the sign-off, review and " +
      "shipped records and the body are untouched, so the slice stays `--slice-ready` and a shipped one " +
      "opens no draft. `--by` names a human, never an agent",
  )
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .requiredOption("--by <name>", "the amender's name (a human, as for ratify)")
  .option("--on <date>", "amendment date, YYYY-MM-DD (default: today, local date)")
  .option("--no-ref", "record ratifiedHash: only, no ratifiedRef: (as `em slice ratify --no-ref`, GH #255); a stale ratifiedRef: is dropped")
  .option("--roster <path>", "optional ratifier roster to check --by against (default: the nearest em-policy.yaml with a roster above the model, else a legacy ratifiers.yaml; none = no check, the git host decides who may approve)")
  .action((file: string, sliceKey: string, opts: { by: string; on?: string; ref?: boolean; roster?: string }) => {
    // GH #493: the policy's merge setting applies to an amendment as it does to ratify, and an invalid
    // em-policy.yaml refuses the write (the prose list would otherwise fall back to the default).
    const noRef = effectiveNoRef("em slice amend", dirname(file), opts.ref === false);
    const { model, refs, diagnostics, source } = compileFile(file);
    printDiagnostics(diagnostics);
    sliceKey = resolveSliceOrExit("em slice amend", model, refs, sliceKey);

    const scopedErrors = diagnostics.filter(
      (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    );
    if (scopedErrors.length > 0) {
      console.error(`em slice amend: slice "${sliceKey}" has errors — fix them first`);
      process.exit(1);
    }

    const rosterRefused = checkRosterForWrite(loadRoster(dirname(file), opts.roster, rosterContextFor(model, file)), "ratifiers", opts.by, model, refs.sliceKeys.indexOf(sliceKey), computeModelKey(model, file));
    if (rosterRefused !== null) {
      console.error(`em slice amend: ${rosterRefused}`);
      process.exit(1);
    }

    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em slice amend: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }
    const amendedOn = opts.on ?? localIsoDate();

    const result = runAmend(model, refs, dirname(file), sliceKey, opts.by, amendedOn, { file, source, diagnostics }, undefined, noRef);
    if (!result.ok) {
      console.error(`em slice amend: ${result.message}`);
      process.exit(1);
    }
    console.log(
      result.changed
        ? `amended: ${result.path} (amendedBy: ${opts.by}, amendedOn: ${amendedOn}; prose changed: ${result.changedProse.join(", ") || "none (text moved only)"})` +
            (noRef ? " — ratifiedHash only, no ratifiedRef (--no-ref)" : "")
        : `body matches ratifiedHash — nothing to amend (no-op): ${result.path}`,
    );
  });

/** MIL-283: `em slice revise` and its deprecated alias `em slice reratify` share one action. */
function reviseAction(commandName: "revise" | "reratify") {
  return (file: string, sliceKey: string, opts: { meaningUnchanged?: boolean; contractChange?: string; withdraw?: boolean; keepVersion?: boolean }) => {
    if (commandName === "reratify") {
      console.error(
        "notice: `em slice reratify` is deprecated since 1.15.0 — it is `em slice revise`, and the result is a " +
          "`draft` of the next version (not an unsigned `ready-to-implement`). Review and ratify it like v1.",
      );
    }
    if (opts.meaningUnchanged || opts.contractChange !== undefined) {
      console.error(
        `notice: --meaning-unchanged/--contract-change are not taken by \`em slice ${commandName}\` since 1.15.0 — the ` +
          "API-first confirmation belongs to the ratification of the new version (`em slice ratify --by ... --meaning-unchanged`)",
      );
    }
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    sliceKey = resolveSliceOrExit(`em slice ${commandName}`, model, refs, sliceKey);

    // Scoped the same way `em slice ratify`/`em slice mark-implemented`/`em export --slice`/
    // `em validate --slice-ready` are: only an error concerning THIS slice refuses.
    const scopedErrors = diagnostics.filter(
      (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    );
    if (scopedErrors.length > 0) {
      console.error(`em slice ${commandName}: slice "${sliceKey}" has errors — fix them first`);
      process.exit(1);
    }

    const result = runRevise(model, refs, dirname(file), sliceKey, opts.withdraw === true, opts.keepVersion === true);
    if (!result.ok) {
      console.error(`em slice ${commandName}: ${result.message}`);
      process.exit(1);
    }
    // MIL-214: advisory only, never refuses — see revise.ts's reviseAdvisory. Both warnings can
    // fire together (a shipped version that was never certified AND still carries unruled findings).
    if (result.advisory?.neverCertified) {
      console.error(`warn: revising "${sliceKey}" whose shipped v${result.newVersion - 1} was never certified`);
    }
    if (result.advisory && result.advisory.unruledFindingsCount > 0) {
      console.error(`warn: revising "${sliceKey}" with ${result.advisory.unruledFindingsCount} unruled conformance finding(s) on the shipped version`);
    }
    if (result.advisory && result.advisory.findingsFilesScanned === 0) {
      console.error(
        `note: no conformance findings file (conformance/<date>[-<name>]-findings.json) was found beside the model — unruled findings on "${sliceKey}" could not be checked`,
      );
    }
    if (opts.keepVersion === true && result.kind === "unshipped-kept") {
      console.error("notice: --keep-version is the default since 1.23.0 for a ratified version that has not shipped — a version number moves only once that version has shipped; the flag is a no-op here");
    }
    const what =
      result.kind === "shipped"
        ? `v${result.newVersion - 1} stays shipped; v${result.newVersion} opened as draft`
        : result.kind === "unshipped"
          ? result.shippedVersion !== null
            ? `ratification of v${result.newVersion - 1} withdrawn; v${result.shippedVersion} stays shipped; v${result.newVersion} opened as draft`
            : `ratification of v${result.newVersion - 1} withdrawn (never shipped); v${result.newVersion} opened as draft`
          : result.kind === "unshipped-kept"
            ? result.shippedVersion !== null
              ? `ratification of v${result.newVersion} withdrawn; v${result.shippedVersion} stays shipped; reopened as draft at the same version`
              : `ratification of v${result.newVersion} withdrawn (never shipped); reopened as draft at the same version`
            : `v${result.newVersion} was never signed; reopened as draft at the same version`;
    console.log(`revised: ${result.path} (status: draft, version: ${result.newVersion} — ${what})`);
    if (result.reopened > 0) console.log(`re-opened ${result.reopened} deferred question(s)`);
    if (result.injected > 0) console.log(`injected ${result.injected} queued question(s) into Open Questions (queue cleared)`);
  };
}

const REVISE_DESCRIPTION =
  "open the next version of a slice doc as a `draft` (MIL-283): bumps `version:`, flips `status:` to " +
  "`draft`, clears the prior version's review and sign-off (`reviewedBy/On`, `ratifiedBy/On/Ref/Hash`, " +
  "`meaningConfirmed`/`contractChange`) and re-opens the questions deferred to the new version. The " +
  "shipped version stays shipped: `implementedIn:` and the `shipped*` keys are untouched (written first on " +
  "a doc shipped before 1.15). Applies to `status: implemented` (the shipped case) and to a ratified " +
  "`ready-to-implement` doc (ratification withdrawn, never shipped — since 1.23.0 that case keeps `version:`, GH #486); a `ready-to-implement` doc with no " +
  "`ratifiedBy:` reopens as draft at the same version; `draft`/`reviewed` refuse — the next version is " +
  "already open. The new version then takes the normal road: `em slice review --by`, `em slice ratify --by`. " +
  "A ratified, never-shipped doc REFUSES without --withdraw (revising withdraws the only implementable version; " +
  "record a question with `em slice defer` instead — it sits outside the hash, GH #253). " +
  "Since 1.23.0 (GH #486) a ratified version that has not shipped reopens as a draft at the SAME `version:` (a number " +
  "moves only once that version has shipped) — a never-shipped doc and a later version ratified over a shipped one " +
  "alike; --keep-version is a no-op there; refused on a shipped doc";

slice
  .command("revise")
  .description(REVISE_DESCRIPTION)
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .option("--withdraw", "GH #236: required on a ratified, never-shipped doc — confirms withdrawing the ratification of the only implementable version")
  .option(
    "--keep-version",
    "GH #262: reopen at the same `version:` (no bump). The default since 1.23.0 for a ratified, never-shipped doc (a no-op with a " +
      "notice there), and for a later version ratified over a shipped one; refused on a shipped doc",
  )
  .action(reviseAction("revise"));

slice
  .command("reratify")
  .description(
    "DEPRECATED alias of `em slice revise` (MIL-283, since 1.15.0; removed in a later minor). Until 1.14 this " +
      "left the doc at an unsigned `ready-to-implement`; it now opens a `draft` of the next version like `revise`. " +
      "The --meaning-unchanged/--contract-change flags are accepted and ignored with a notice — the API-first " +
      "confirmation is taken by `em slice ratify` on the new version",
  )
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .option("--meaning-unchanged", "ignored since 1.15.0 (see above)")
  .option("--contract-change <why>", "ignored since 1.15.0 (see above)")
  .option("--withdraw", "see `em slice revise --withdraw`")
  .action(reviseAction("reratify"));

slice
  .command("defer")
  .description(
    "record a question this version will not answer as deferred to a later version (MIL-275): " +
      "rewrites the single unchecked `## Open Questions` item containing <question> as `- [x] <item> — " +
      "v<current>: <decision>; deferred to v<n> (<date>[, <by>])` so `--slice-ready` passes without a " +
      "guess, and mirrors it into `.event-modeling.md` (the parking lot and a dated Decisions-log " +
      "bullet; the file must exist, it is never created). Idempotent; `em slice reratify` re-opens " +
      "the item when it bumps to v<n>. With --from-issue <text> instead of <question> (MIL-281): " +
      "promotes the single open `issue \"...\"` on the slice's own elements containing <text> into " +
      "the doc's Open Questions as that same deferred item, mirrors it, and removes the `issue` " +
      "clause from the .em — the one-command path for a question raised in a review session. " +
      "On a RATIFIED (`ready-to-implement` + `ratifiedBy:`) or shipped (`implemented`) doc (GH #253) the " +
      "already-deferred `[x]` item is APPENDED to the doc's Open Questions — `ratifiedHash` excludes the " +
      "section heading and its `deferred to v<n>` items, so the signature, `--slice-ready` and ratify's " +
      "re-run stay valid, and the question is visible in the ratified doc; a hash in an older scope (pre-1.17, 1.17–1.18) is " +
      "re-stamped in the same edit. Refuses a doc whose body already fails its hash, and refuses to rewrite an item that " +
      "was already there unchecked when the doc was signed (GH #607): that item is inside the hash, so reopen the doc with " +
      "`em slice revise` first",
  )
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .argument("[question]", "text identifying the unchecked Open Question (case-sensitive substring); omit when using --from-issue")
  .requiredOption("--until <version>", "the version that must answer it, v<n> (greater than the doc's version)")
  .requiredOption("--decision <text>", "what this version does instead")
  .option("--from-issue <text>", "defer a captured `issue \"...\"` on this slice instead of a doc Open Question (case-sensitive substring of its text)")
  .option("--by <name>", "who deferred it")
  .option("--on <date>", "deferral date, YYYY-MM-DD (default: today, local date)")
  .action(
    (
      file: string,
      sliceKey: string,
      question: string | undefined,
      opts: { until: string; decision: string; fromIssue?: string; by?: string; on?: string },
    ) => {
      if (opts.on !== undefined && !isValidDateString(opts.on)) {
        console.error(`em slice defer: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
        process.exit(1);
      }
      if ((question === undefined) === (opts.fromIssue === undefined)) {
        console.error('em slice defer: pass either "<question>" or --from-issue <text>, not both and not neither');
        process.exit(1);
      }
      const { model, refs, diagnostics } = compileFile(file);
      printDiagnostics(diagnostics);
      sliceKey = resolveSliceOrExit("em slice defer", model, refs, sliceKey);
      const scopedErrors = diagnostics.filter(
        (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
      );
      if (scopedErrors.length > 0) {
        console.error(`em slice defer: slice "${sliceKey}" has errors — fix them first`);
        process.exit(1);
      }
      const common = { until: opts.until, decision: opts.decision, by: opts.by, on: opts.on ?? localIsoDate() };
      if (opts.fromIssue !== undefined) {
        const result = runDeferFromIssue(model, refs, dirname(file), file, sliceKey, opts.fromIssue, common);
        if (!result.ok) {
          console.error(`em slice defer: ${result.message}`);
          process.exit(1);
        }
        console.log(
          result.changed
            ? `deferred: ${result.path} (issue "${result.issue}" → ${opts.until}; issue clause removed from ${result.storylineFile ? relative(process.cwd(), result.storylineFile) || result.storylineFile : file}:${result.modelLine})${deferSignedNote(result)}`
            : `already deferred (no-op): ${result.path}`,
        );
        return;
      }
      const result = runDefer(model, refs, dirname(file), sliceKey, { question: question!, ...common });
      if (!result.ok) {
        console.error(`em slice defer: ${result.message}`);
        process.exit(1);
      }
      console.log(
        result.changed
          ? `deferred: ${result.path} (${question} → ${opts.until})${deferSignedNote(result)}`
          : `already deferred (no-op): ${result.path}`,
      );
    },
  );

slice
  .command("conform")
  .description(
    "record per-slice-per-version conformance certification: sets `conformedVersion:`/" +
      "`conformedAt:`/`conformedOn:` on a slice doc (MIL-214) — the fact `driftSignal: in-sync` " +
      "now depends on. Legal only for a shipped slice (`status: implemented`, or any status with " +
      "a `shippedVersion:` — MIL-283) with an `implementedIn:` link; `conformedVersion:` is the shipped version. " +
      "Idempotent on the same (version, --at) pair; a different --at simply overwrites (a " +
      "later re-certification is normal — there's no way for em to tell 'later' from 'earlier' " +
      "for an arbitrary revision string, so there's no --force to reach for). Refuses when the " +
      "conformance/<date>[-<name>]-findings.json file matching --at still has an unruled finding in scope " +
      "for this slice; --skip-findings-check overrides with a loud notice. GH #400: --preview runs the " +
      "same doc-resolution and findings-check read for a slice that hasn't shipped yet — the shipped/" +
      "implementedIn gates are waived and NOTHING is ever written to the doc; output is ephemeral " +
      "(text or --json) unless --write-findings opts into persisting a normal findings file.",
  )
  .argument("<file>", "input .em file")
  .argument("<slice-key>", "slice export key (kebab-case)")
  .requiredOption(
    "--at <rev>",
    "the target-repo revision this certification sweep diffed against — or, when what was exercised is not a commit " +
      "that stays reachable (a per-PR environment under squash/rebase merges, a build or image), an opaque " +
      "`<kind>:<id>` such as build:1234 or deploy:eu-1-2026-10-15 (GH #261); recorded verbatim, skipped by git-reachability checks",
  )
  .option("--on <date>", "certification date, YYYY-MM-DD (default: today, local date)")
  .option("--skip-findings-check", "certify even with unruled findings in scope — prints a loud notice on stderr")
  .option(
    "--preview",
    "GH #400: pre-ship advisory mode — waives the shipped-status/`implementedIn:` gates, writes NOTHING to the " +
      "doc (no conformedVersion/conformedAt/conformedOn, ever); ephemeral by default, --write-findings opts " +
      "into persisting a normal findings file. --skip-findings-check has no effect in this mode (preview " +
      "never refuses on findings)",
  )
  .option("--write-findings", "with --preview: persist the preview's own unruled findings as conformance/<on>-<slice-key>-preview-findings.json")
  .option("--json", "with --preview: print a JSON document instead of the text report")
  .action((file: string, sliceKey: string, opts: { at: string; on?: string; skipFindingsCheck?: boolean; preview?: boolean; writeFindings?: boolean; json?: boolean }) => {
    if (opts.writeFindings === true && opts.preview !== true) {
      console.error("em slice conform: --write-findings only applies with --preview");
      process.exit(1);
    }
    if (opts.json === true && opts.preview !== true) {
      console.error("em slice conform: --json only applies with --preview");
      process.exit(1);
    }
    if (opts.preview === true && opts.skipFindingsCheck === true) {
      console.error("em slice conform: --skip-findings-check has no effect with --preview (preview never blocks on findings)");
      process.exit(1);
    }

    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    sliceKey = resolveSliceOrExit("em slice conform", model, refs, sliceKey);

    // Scoped the same way `em slice ratify`/`em slice revise`/`em slice mark-implemented` are:
    // only an error concerning THIS slice refuses. Not waived by --preview — an erroring model
    // isn't a fact worth previewing against either.
    const scopedErrors = diagnostics.filter(
      (d) => d.severity === "error" && d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    );
    if (scopedErrors.length > 0) {
      console.error(`em slice conform: slice "${sliceKey}" has errors — fix them first`);
      process.exit(1);
    }

    const today = localIsoDate();
    const on = opts.on ?? today;
    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em slice conform: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }

    if (opts.preview === true) {
      const baseDir = dirname(file);
      const result = runSliceConformPreview(model, refs, baseDir, sliceKey, opts.at);
      if (!result.ok) {
        if (opts.json) {
          console.log(JSON.stringify({ ok: false, message: result.message }, null, 2));
        } else {
          console.error(`em slice conform --preview: ${result.message}`);
        }
        process.exit(1);
      }
      const writtenTo = opts.writeFindings === true ? writePreviewFindings(baseDir, file, sliceKey, result.at, on, result.unruledFindings) : null;
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              preview: true,
              slice: sliceKey,
              path: result.path,
              status: result.status,
              version: result.version,
              at: result.at,
              findingsFiles: result.findingsFiles,
              unruledFindings: result.unruledFindings,
              writtenTo,
            },
            null,
            2,
          ),
        );
      } else {
        const findingsNote =
          result.unruledFindings.length === 0
            ? result.findingsFiles.length === 0
              ? `no conformance findings file matches --at ${result.at} (conformance/<date>[-<name>]-findings.json with that revision)`
              : `no unruled conformance findings in scope (checked: ${result.findingsFiles.join(", ")})`
            : `${result.unruledFindings.length} unruled conformance finding(s) in scope (id ${result.unruledFindings.map((f) => f.id).join(", ")}) in ${result.findingsFiles.join(", ")}`;
        console.log(`preview: ${result.path} (status: ${result.status ?? "(empty)"}) @ ${result.at} — ${findingsNote}`);
        console.log(writtenTo !== null ? `wrote: ${writtenTo}` : "ephemeral — nothing written; pass --write-findings to persist a snapshot");
      }
      return;
    }

    const result = runSliceConform(model, refs, dirname(file), sliceKey, opts.at, on, opts.skipFindingsCheck === true);
    if (!result.ok) {
      console.error(`em slice conform: ${result.message}`);
      process.exit(1);
    }
    if (result.skippedFindingsCheck !== null) {
      console.error(
        `notice: --skip-findings-check — certifying "${sliceKey}" with ${result.skippedFindingsCheck.length} ` +
          `unruled conformance finding(s) still in scope (id ${result.skippedFindingsCheck.join(", ")})`,
      );
    }
    const noFindingsNote =
      result.findingsFiles.length === 0
        ? ` — note: no conformance findings file matches --at ${opts.at} (conformance/<date>[-<name>]-findings.json with that revision), so the findings check had nothing to read`
        : ` — findings: ${result.findingsFiles.join(", ")}`;
    console.log(
      (result.changed
        ? `certified: ${result.path} (conformedVersion: ${result.version}, conformedAt: ${opts.at}, conformedOn: ${on})`
        : `already certified (no-op): ${result.path}`) + noFindingsNote,
    );
  });

program
  .command("changelog")
  .description("render a model's git history as a business-readable ledger (see docs/cli.md)")
  .argument("<file>", "input .em file (must be tracked in git)")
  .option("--from <rev>", "start the walk at this revision (inclusive)")
  .option("--to <rev>", "end the walk at this revision (inclusive; default HEAD)")
  .option("-o, --out <path>", "write to a file instead of stdout")
  .action((file: string, opts: { from?: string; to?: string; out?: string }) => {
    const commitsResult = listModelCommits(file, { from: opts.from, to: opts.to });
    if (!commitsResult.ok) {
      console.error(commitsResult.message);
      process.exit(1);
    }
    const baseline = changelogBaseline(commitsResult.repoRoot, opts.from, commitsResult.commits);
    const markdown = buildChangelogDoc(file, commitsResult.repoRoot, commitsResult.commits, undefined, baseline);

    if (opts.out) {
      writeFileSync(opts.out, markdown + "\n");
      console.log(`wrote ${opts.out}`);
    } else {
      process.stdout.write(markdown + "\n");
    }
  });

const STATE_DIR_HELP =
  "model directory containing .event-modeling.md, or a direct path to that file (default: current directory)";

/** Shared by every `em state` writer: load, apply the pure patch, stamp `Em version:` to the
 *  running em (MIL-219 ruling A — every state-file writer refreshes it, since each is already
 *  rewriting the file), write, report — the only difference between set-phase/set-conformance/
 *  set-review/set-model-version is which `mutate` closure they pass. `today` defaults to
 *  `localIsoDate()`; a caller that also needs to stamp a SECOND artifact (MIL-218: `em state
 *  set-conformance`'s model-version certify step) with the exact same date passes it in
 *  explicitly, computed once, rather than each call independently reading the clock and risking
 *  a midnight-rollover mismatch between the two. The `Em version:` stamp is best-effort — a
 *  failure there (should never happen: `Model file:` is one of the six bullets a successful
 *  `loadStateFile`+`mutate` already proves is present) falls back to `mutate`'s own output rather
 *  than losing the write the caller actually asked for. */
function writeStateUpdate(dirOrFile: string, cmdLabel: string, mutate: (text: string, today: string) => PatchResult, today: string = localIsoDate()): void {
  const loaded = loadStateFile(dirOrFile);
  if (!loaded.ok) {
    console.error(loaded.message);
    process.exit(1);
  }
  const result = mutate(loaded.text, today);
  if (!result.ok) {
    console.error(`${cmdLabel}: ${result.message}`);
    process.exit(1);
  }
  const stamped = setEmVersion(result.text, PKG_VERSION, today);
  writeFileSync(loaded.path, stamped.ok ? stamped.text : result.text);
  console.log(`wrote ${loaded.path}`);
}

const state = program
  .command("state")
  .description("read/write the state file's mechanical fields deterministically (see docs/cli.md)");

state
  .command("read")
  .description("print the state file's mechanical fields as JSON")
  .argument("[dir]", STATE_DIR_HELP, ".")
  .action((dir: string) => {
    const loaded = loadStateFile(dir);
    if (!loaded.ok) {
      console.error(loaded.message);
      process.exit(1);
    }
    const parsed = parseState(loaded.text);
    if (!parsed.ok) {
      console.error(`em state read: ${parsed.message}`);
      process.exit(1);
    }
    console.log(JSON.stringify(parsed.state, null, 2));
  });

state
  .command("set-phase")
  .description("rewrite Current phase: (and Last updated:); --step also rewrites Current step:")
  .argument("<phase>", `phase: ${PHASES.join(" | ")}`)
  .argument("[dir]", STATE_DIR_HELP, ".")
  .option("--step <n>", "also set Current step: to this value")
  .action((phase: string, dir: string, opts: { step?: string }) => {
    if (!isPhase(phase)) {
      console.error(`em state set-phase: invalid phase "${phase}" — expected one of: ${PHASES.join(", ")}`);
      process.exit(1);
    }
    writeStateUpdate(dir, "em state set-phase", (text, today) => setPhase(text, phase, today, opts.step));
  });

state
  .command("set-conformance")
  .description(
    "rewrite Last conformance: (and Last updated:) in the exact format reference/conform.md " +
      "parses. Refuses (MIL-214) while any `implemented` slice has an unruled conformance " +
      "finding in the findings JSON beside --report, or, when that is absent, in every findings " +
      "file at the report's own revision (a `slice: null` finding blocks every " +
      "slice); --partial records the marker with a ` (partial)` suffix instead, with a loud " +
      "notice. Without a findings JSON beside --report and none at the report's revision: warns once and records the marker as " +
      "given (migration path for a report predating `em conform-findings`)",
  )
  .argument("<revision>", "target-repo revision just diffed against; for code in several repositories, one per repo as <repo id>=<rev>,… in repo-id order (GH #534)")
  .argument("[dir]", STATE_DIR_HELP, ".")
  .requiredOption("--report <path>", "path to the conformance report just written")
  .option("--partial", "record the marker as PARTIAL even though some in-scope findings are still unruled")
  .option(
    "--by <name>",
    "the bumper's name — required only when a full run must bump the design version first (none yet, or the model moved since); ignored when the current version is fresh",
  )
  .action((revision: string, dir: string, opts: { report: string; partial?: boolean; by?: string }) => {
    const revisionOk = checkRevisionArg(revision, "<revision>");
    if (!revisionOk.ok) {
      console.error(`em state set-conformance: ${revisionOk.message}`);
      process.exit(1);
    }
    const loaded = loadStateFile(dir);
    if (!loaded.ok) {
      console.error(loaded.message);
      process.exit(1);
    }
    const parsed = parseState(loaded.text);
    if (!parsed.ok) {
      console.error(`em state set-conformance: ${parsed.message}`);
      process.exit(1);
    }
    const modelDir = dirname(loaded.path);
    const modelFile = join(modelDir, parsed.state.modelPath);

    // The "in scope" set for the findings gate below — every `implemented` slice, per the
    // ruling. Best-effort: a model that doesn't exist or doesn't compile cleanly can't tell us
    // its implemented slices, so the gate is skipped (not refused) in that case rather than
    // blocking a state-file operation on an unrelated model problem — `em validate` is where
    // that problem gets its own diagnostic. Also the compiled model MIL-218's certify step
    // needs below (kept, not just the derived `inScope` set, since certify needs the model/refs
    // themselves — never re-compiled a second time).
    let inScope = new Set<string>();
    let compiledForCertify: { model: NormalizedModel; refs: RefsResult; source: string } | null = null;
    if (existsSync(modelFile)) {
      const compiled = compileFile(modelFile);
      if (!hasErrors(compiled.diagnostics)) {
        const { facts } = resolveSliceDocFacts(compiled.model, compiled.refs, modelDir);
        inScope = new Set(facts.filter((f) => f.shipped).map((f) => f.key));
        compiledForCertify = { model: compiled.model, refs: compiled.refs, source: compiled.hashSource };
      }
    }

    let unruledTotal = 0;
    let unruledDescribe = "";
    const resolved = resolveFindingsForReport(modelDir, opts.report, revision);
    if (resolved.kind === "invalid") {
      console.error(`em state set-conformance: ${resolved.message}`);
      process.exit(1);
    } else if (resolved.kind === "none") {
      console.error(
        `warn: no findings JSON found beside ${opts.report} (and no same-revision file) — recording the marker without verifying every ` +
          "finding is ruled (migration path for a report written before `em conform-findings`)",
      );
    } else {
      const counted = unruledAcrossFiles(findingsFilesOf(resolved)!, inScope);
      unruledTotal = counted.total;
      unruledDescribe = counted.describe;
    }

    const partialFlag = opts.partial === true;
    if (unruledTotal > 0 && !partialFlag) {
      console.error(
        `em state set-conformance: ${unruledTotal} unruled conformance finding(s) among implemented slices ` +
          `in ${unruledDescribe} — rule on them (\`em conform-supersede --locus --by\`) or pass --partial`,
      );
      process.exit(1);
    }
    const recordPartial = partialFlag && unruledTotal > 0;
    if (recordPartial) {
      console.error(`notice: conformance marker recorded as PARTIAL — ${unruledTotal} finding(s) unruled`);
    }

    const today = localIsoDate();

    // MIL-218 ruling D: a FULL (non-`--partial`) marker also certifies the current design
    // version's model-versions/*.json manifest. Checked (and, on success, WRITTEN) before the
    // `Last conformance:` bullet below — a refusal here (no manifest yet, or the vector has
    // drifted since it was bumped) must leave the state file untouched, same "refuse before any
    // write" discipline every other em command holds; never leaves `Last conformance:` updated
    // with no matching `Certified:` to show for it. Best-effort, same posture as the `inScope`
    // computation above, for exactly one case: a model that doesn't compile cleanly can't be
    // certified against, so certification is silently SKIPPED (not a `set-conformance` failure)
    // rather than blocking the conformance marker on an unrelated model problem — `em validate`
    // is where that problem gets its own diagnostic.
    let certifiedVersion: number | null = null;
    let bumpedVersion: number | null = null;
    if (!recordPartial && compiledForCertify) {
      // GH #498: a missing or stale design version is bumped here, through the same
      // `runModelVersionBump` `em model version bump` uses, then certified. Needs --by; refuses
      // (nothing written) without it. A fresh current version never needs --by.
      const drift = modelVersionDrift(modelDir, compiledForCertify.model, compiledForCertify.refs, compiledForCertify.source);
      const needsBump = drift.current === null || drift.hashChanged || drift.slicesChanged.length > 0;
      if (needsBump) {
        const by = opts.by?.trim() ?? "";
        if (!by) {
          console.error(
            `em state set-conformance: ${drift.current === null ? "no design version exists yet" : `the model moved past v${drift.current}`} — ` +
              "pass --by <name> so this run can bump the design version before certifying it",
          );
          process.exit(1);
        }
        const bumped = runModelVersionBump(
          modelDir,
          basename(modelFile),
          compiledForCertify.model,
          compiledForCertify.refs,
          compiledForCertify.source,
          by,
          today,
          GENERATOR_VERSION,
          false,
        );
        if (!bumped.ok) {
          console.error(`em state set-conformance: ${bumped.message}`);
          process.exit(1);
        }
        bumpedVersion = bumped.version;
        console.log(`bumped: ${bumped.path} (v${bumped.version})`);
      }
      const readFiles = findingsFilesOf(resolved);
      const findingsPath = readFiles ? readFiles.map((f) => f.path).join(", ") : null;
      const certifyResult = runCertifyModelVersion(
        modelDir,
        compiledForCertify.model,
        compiledForCertify.refs,
        compiledForCertify.source,
        revision,
        today,
        opts.report,
        findingsPath,
      );
      if (!certifyResult.ok) {
        // No half state: take back the manifest this run just bumped.
        if (bumpedVersion !== null) rmSync(modelVersionManifestPath(modelDir, bumpedVersion), { force: true });
        console.error(`em state set-conformance: ${certifyResult.message}`);
        process.exit(1);
      }
      certifiedVersion = certifyResult.version;
      console.log(`certified: ${certifyResult.path} (v${certifyResult.version} @ ${revision})`);
    }

    // One state-file write: `Model version:` (only when bumped), `Last conformance:`, `Certified:`.
    writeStateUpdate(
      dir,
      "em state set-conformance",
      (text, t) => {
        let r: PatchResult = { ok: true, text };
        if (bumpedVersion !== null) r = setModelVersion(text, bumpedVersion, t);
        if (r.ok) r = setConformance(r.text, revision, opts.report, t, recordPartial);
        if (r.ok && certifiedVersion !== null) r = setCertified(r.text, certifiedVersion, revision, t, t);
        return r;
      },
      today,
    );
  });

state
  .command("set-review")
  .description("rewrite Last stakeholder review: (and Last updated:)")
  .argument("<date>", "review date, YYYY-MM-DD")
  .argument("[dir]", STATE_DIR_HELP, ".")
  .action((date: string, dir: string) => {
    if (!isValidDateString(date)) {
      console.error(`em state set-review: invalid date "${date}" — expected YYYY-MM-DD`);
      process.exit(1);
    }
    writeStateUpdate(dir, "em state set-review", (text, today) => setReview(text, date, today));
  });

state
  .command("log-usage")
  .description(
    "append one Usage log line — phase(s) touched + em validate's diagnostic categories hit, " +
      "deduped and canonically formatted (MIL-161, docs/usage-data.md) — the mechanical half of " +
      "'save state at the end of every session' that used to be run-validate-then-hand-format; " +
      "state file resolved next to <file>, same convention as em conform-scope",
  )
  .argument("<file>", "input .em file")
  .requiredOption("--phases <list>", `comma-separated phase(s) touched this session: ${USAGE_PHASES.join(", ")}`)
  .action((file: string, opts: { phases: string }) => {
    const rawPhases = opts.phases
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (rawPhases.length === 0) {
      console.error("em state log-usage: --phases must name at least one phase");
      process.exit(1);
    }
    const invalid = rawPhases.filter((p) => !isUsagePhase(p));
    if (invalid.length > 0) {
      console.error(
        `em state log-usage: invalid phase(s) ${invalid.map((p) => `"${p}"`).join(", ")} — expected one of: ${USAGE_PHASES.join(", ")}`,
      );
      process.exit(1);
    }
    const phases = sortUsagePhases(rawPhases);

    const { model, diagnostics, refs, hashSource } = compileFile(file);
    const allDiagnostics = computeAllDiagnostics(file, model, refs, diagnostics, hashSource);
    const categorySet = new Set(allDiagnostics.map((d) => RULES[d.code as RuleCode].usageCategory));
    const categories = categorySet.size > 0 ? [...categorySet].sort() : ["none"];

    const loaded = loadStateFile(dirname(file));
    if (!loaded.ok) {
      console.error(loaded.message);
      process.exit(1);
    }
    const today = localIsoDate();
    const result = appendUsageLogEntry(loaded.text, today, phases, categories);
    if (!result.ok) {
      console.error(`em state log-usage: ${result.message}`);
      process.exit(1);
    }
    writeFileSync(loaded.path, result.text);
    console.log(`wrote ${loaded.path} — phases: ${phases.join(", ")} — validate: ${categories.join(", ")}`);
  });

const model = program.command("model").description("model-level version: design version + certified version (see docs/model-versions.md)");
const modelVersionCmd = model.command("version").description("bump/inspect the model's design version (MIL-218)");

modelVersionCmd
  .command("bump")
  .description(
    "bump the model's design version: write model-versions/v<N+1>.json (sibling of slices/, " +
      "conformance/) and rewrite the state file's `Model version:` bullet (MIL-218). Refuses " +
      "when the state file is missing (run `em scaffold` first), when --by is empty, and when " +
      "nothing has changed since the current version (same model content hash AND same " +
      "slice-version vector) unless --force — a no-op bump is the one case --force is right for.",
  )
  .argument("<file>", "input .em file")
  .requiredOption("--by <name>", "the bumper's name")
  .option("--on <date>", "bump date, YYYY-MM-DD (default: today, local date)")
  .option("--force", "bump even though nothing has changed since the current version")
  .action((file: string, opts: { by: string; on?: string; force?: boolean }) => {
    const baseDir = dirname(file);
    const loaded = loadStateFile(baseDir);
    if (!loaded.ok) {
      console.error(`em model version bump: no state file — run \`em scaffold\` first (${loaded.message})`);
      process.exit(1);
    }
    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em model version bump: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }
    const today = localIsoDate();
    const on = opts.on ?? today;

    const { model: compiledModel, refs, diagnostics, hashSource } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error(`em model version bump: "${file}" has errors — fix them first`);
      process.exit(1);
    }

    const result = runModelVersionBump(baseDir, basename(file), compiledModel, refs, hashSource, opts.by, on, GENERATOR_VERSION, opts.force === true);
    if (!result.ok) {
      console.error(`em model version bump: ${result.message}`);
      process.exit(1);
    }
    writeStateUpdate(baseDir, "em model version bump", (text, t) => setModelVersion(text, result.version, t), today);
    console.log(`bumped: ${result.path} (v${result.version})`);
  });

modelVersionCmd
  .command("show")
  .description(
    "print the model's current design version and the most recently certified version, if any " +
      "(model-versions/*.json — MIL-218)",
  )
  .argument("<file>", "input .em file")
  .option("--json", "print a JSON document instead of text")
  .action((file: string, opts: { json?: boolean }) => {
    const baseDir = dirname(file);
    const design = latestModelVersionNumber(baseDir);
    const certifiedFound = findCertifiedVersion(baseDir);
    const certified = certifiedFound
      ? { version: certifiedFound.version, at: certifiedFound.certified.at, on: certifiedFound.certified.on }
      : null;
    if (opts.json) {
      console.log(JSON.stringify({ file, design, certified }, null, 2));
    } else {
      console.log(`design version: ${design ?? "none"}`);
      console.log(`certified: ${certified ? `v${certified.version} @ ${certified.at} (${certified.on})` : "never"}`);
    }
  });

program
  .command("usage-report")
  .description(
    "aggregate every .event-modeling.md's Usage log under [root] into phase/diagnostic-category " +
      "tallies (MIL-161) — replaces docs/usage-data.md's hand-rolled grep/awk/sort pipeline; a " +
      "logged line that doesn't match the canonical em state log-usage format is reported under " +
      "unparseableLines rather than silently mistallied or dropped",
  )
  .argument("[root]", "directory to search recursively for .event-modeling.md files", ".")
  .option("--json", "print a JSON document instead of the text report")
  .action((root: string, opts: { json?: boolean }) => {
    const files = findStateFiles(root);
    const entries = files.map((relPath) => ({
      file: relPath,
      text: readFileSync(join(root, relPath), "utf8"),
    }));
    const report = aggregateUsageReport(root, entries);

    if (opts.json) {
      process.stdout.write(buildUsageReportJson(report) + "\n");
    } else {
      console.log(formatUsageReportText(report));
    }
  });

program
  .command("conform-scope")
  .description(
    "mechanize conform phase step 1 (reference/conform.md): map the target repo's changed paths " +
      "since Last conformance: to slices via each slice doc's implementedIn, JSON to stdout — " +
      "--seed-asis also seeds the <model>-asis.em scratch model (see docs/cli.md)",
  )
  .argument("<file>", "input .em file")
  .option(
    "--repo <path|id=path>",
    "path to (or inside) the target codebase's git repository (default: the model's own repository). Repeatable as <id>=<path> when the model's code is in several repositories; other repo ids resolve through .em/repos.local.yaml, then a sibling directory named after the id",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--full", "ignore Last conformance:/changed paths; scope every implemented slice")
  .option("--seed-asis", "write <model>-asis.em as a byte copy of the canonical model and ensure it's gitignored")
  .action((file: string, opts: { repo: string[]; full?: boolean; seedAsis?: boolean }) => {
    const { model, diagnostics, refs } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("not scoping: fix the errors above");
      process.exit(1);
    }

    const loaded = loadStateFile(dirname(file));
    if (!loaded.ok) {
      console.error(loaded.message);
      process.exit(1);
    }
    const parsed = parseState(loaded.text);
    if (!parsed.ok) {
      console.error(`em conform-scope: ${parsed.message}`);
      process.exit(1);
    }
    // MIL-179: the state file names exactly one model in `Model file:`; a sibling this run
    // isn't describing (e.g. a `--seed-asis` scratch copy) must not inherit its conformance
    // record. Same check `em status`'s resolveConformanceEntry runs (PR #116).
    const stateFileMismatch = modelPathMismatch(parsed.state.modelPath, file);
    if (stateFileMismatch) {
      console.error(stateFileMismatch);
    }
    const lastConformance = stateFileMismatch ? null : parsed.state.lastConformance;

    const { facts, diagnostics: docDiags } = resolveSliceDocFacts(model, refs, dirname(file));
    printDiagnostics(newDiagnostics(docDiags, diagnostics));

    // GH #533: one repository (as always), or one comparison per repository the code is in.
    const plan = planRepoConformance({ modelFile: file, model, refs, repoValues: opts.repo, recordedRevision: lastConformance?.revision ?? null });
    if (plan.mode === "error") {
      console.error(`em conform-scope: ${plan.message}`);
      process.exit(1);
    }
    let scope: ConformScopeJson;
    if (plan.mode === "multi") {
      scope = buildConformScopeAcrossRepos(facts, lastConformance, !!opts.full, plan, file);
    } else {
      const skipGit = !!opts.full || lastConformance === null;
      let changedPaths: string[] = [];
      let boundPrefix = "";
      if (!skipGit) {
        const result = changedPathsSince(plan.dir ?? findRepoRoot(dirname(file)) ?? dirname(file), lastConformance!.revision);
        if (!result.ok) {
          console.error(result.message);
          process.exit(1);
        }
        changedPaths = result.paths;
        boundPrefix = result.boundPrefix;
      }
      scope = buildConformScope(facts, lastConformance, changedPaths, !!opts.full, boundPrefix);
    }
    const output: Record<string, unknown> = { ...scope };
    if (stateFileMismatch) {
      output.stateFile = { error: stateFileMismatch };
    }
    if (opts.seedAsis) {
      output.seeded = seedAsisModel(file);
    }
    console.log(JSON.stringify(output, null, 2));
  });

program
  .command("conform-supersede")
  .description(
    "stamp a conformance report with a \"superseded as of <rev>\" banner once its findings have " +
      "been ruled on (MIL-164, docs/process.md#what-ratified-means) — the companion step to run " +
      "at ratification time so a reader following the report's file:line citations knows they " +
      "describe an ancestor of the current model. Additive-only splice, never a rewrite of the " +
      "report; idempotent on the same --as-of/--findings/--on stamp; refuses if the report " +
      "doesn't exist. --locus/--by (MIL-214, both required together) additionally record the " +
      "ruling itself — locus/resolvedBy/resolvedOn — on the findings named by --findings in the " +
      "sibling conformance/<date>-findings.json, when one exists (refuses, naming them, when only " +
      "other findings files exist at the report's revision; warns once and stamps the " +
      "banner only when it doesn't — the migration path for a report predating em conform-findings). " +
      "GH #497: when a ruling leaves a shipped slice with no unruled in-scope finding, that slice is " +
      "certified in the same run (conformedVersion/conformedAt/conformedOn, at --as-of) — one " +
      "`certified:` line per slice; em slice conform stays for the no-findings case and re-runs",
  )
  .argument("<file>", "input .em file (used only to resolve the report path's base directory)")
  .argument("<report-path>", "path to the conformance report, relative to the model's directory")
  .requiredOption("--as-of <rev>", "the revision this ruling was made against — same value passed to `em state set-conformance`")
  .requiredOption("--findings <spec>", 'which finding number(s) this stamps as ruled, e.g. "1-3" or "1,2,4"')
  .option("--on <date>", "ruling date, YYYY-MM-DD (default: today, local date)")
  .option("--locus <locus>", `who/what the named finding(s) say is wrong: ${FINDING_LOCI.join(" | ")} (requires --by)`)
  .option("--by <name>", "who ruled on the named finding(s) (requires --locus)")
  .action((file: string, reportPath: string, opts: { asOf: string; findings: string; on?: string; locus?: string; by?: string }) => {
    const today = localIsoDate();
    const on = opts.on ?? today;
    if (opts.on !== undefined && !isValidDateString(opts.on)) {
      console.error(`em conform-supersede: invalid --on date "${opts.on}" — expected YYYY-MM-DD`);
      process.exit(1);
    }
    if ((opts.locus !== undefined) !== (opts.by !== undefined)) {
      console.error("em conform-supersede: --locus and --by must be given together");
      process.exit(1);
    }
    if (opts.locus !== undefined && !(FINDING_LOCI as readonly string[]).includes(opts.locus)) {
      console.error(`em conform-supersede: invalid --locus "${opts.locus}" — expected one of: ${FINDING_LOCI.join(", ")}`);
      process.exit(1);
    }
    const ruling = opts.locus !== undefined && opts.by !== undefined ? { locus: opts.locus as FindingLocus, by: opts.by } : undefined;
    const asOfOk = checkRevisionArg(opts.asOf, "--as-of");
    if (!asOfOk.ok) {
      console.error(`em conform-supersede: ${asOfOk.message}`);
      process.exit(1);
    }

    const result = runConformSupersede(dirname(file), reportPath, opts.asOf, opts.findings, on, ruling);
    if (!result.ok) {
      console.error(`em conform-supersede: ${result.message}`);
      process.exit(1);
    }
    if (result.findingsRuling.kind === "no-findings-file") {
      console.error(`warn: ${result.findingsRuling.warning}`);
    } else if (result.findingsRuling.kind === "applied") {
      console.log(
        result.findingsRuling.changed
          ? `ruled: ${result.findingsRuling.path} (finding(s) ${result.findingsRuling.ids.join(", ")} -> locus: ${opts.locus}, by: ${opts.by})`
          : `already ruled (no-op): ${result.findingsRuling.path}`,
      );
    }
    console.log(
      result.changed
        ? `stamped superseded: ${result.path} (as of ${opts.asOf}, findings ${opts.findings}, on ${on})`
        : `already stamped (no-op): ${result.path}`,
    );

    // GH #497: ruling the last in-scope finding of a shipped slice certifies it in the same run —
    // `em slice conform`'s own gate decides, so nothing is certified while findings remain unruled.
    if (result.findingsRuling.kind === "applied" && result.findingsRuling.slices.length > 0) {
      let compiled: ReturnType<typeof compileFile> | null = null;
      try {
        compiled = compileFile(file, {}, { survive: true });
      } catch (e) {
        console.error(`warn: not auto-certifying — ${(e as Error).message}; run \`em slice conform\` once the model compiles`);
      }
      if (compiled) {
        const { model, refs, diagnostics } = compiled;
        const ruledSlices = {
          ...result.findingsRuling,
          slices: result.findingsRuling.slices.filter(
            (s) => !diagnostics.some((d) => d.severity === "error" && d.refs?.some((r) => r === s || r.startsWith(`${s}/`))),
          ),
        };
        for (const c of certifyRuledSlices(model, refs, dirname(file), ruledSlices, opts.asOf, on)) {
          console.log(`certified: ${c.path} (conformedVersion: ${c.version}, conformedAt: ${c.at}, conformedOn: ${c.on}) — last in-scope finding ruled`);
        }
      }
    }
  });

const conformFindings = program.command("conform-findings").description("read-only checks for the conformance findings record (MIL-214)");

conformFindings
  .command("check")
  .description(
    "shape-validate a conformance/<date>-findings.json file (findingsSchemaVersion, required " +
      "fields, enum values, ids sorted+unique, a ruled finding carries resolvedBy+resolvedOn) — " +
      "exit 1 on shape errors. The conform skill writes this file directly alongside its report; " +
      "this is how a headless run verifies what it just wrote.",
  )
  .argument("<path>", "path to a conformance/<date>-findings.json file")
  .option("--json", "print a JSON document instead of the text report")
  .action((path: string, opts: { json?: boolean }) => {
    const result = checkFindingsFile(path);
    if (opts.json) {
      console.log(buildCheckFindingsJson(result));
    } else if (result.ok) {
      console.log(`ok — ${result.path}: ${result.findingsCount} finding(s), shape valid`);
    } else {
      console.error(`em conform-findings check: ${result.path} — shape errors:`);
      for (const e of result.errors) console.error(`  - ${e}`);
    }
    if (!result.ok) process.exit(1);
  });

const conform = program.command("conform").description("file-contract conformance checks (advisory only, GH #449 — never wired into validate/--slice-ready)");
const conformBindings = conform.command("bindings").description("per-slice bindings manifests (conformance/bindings/<slice-key>.yaml, see docs/bindings.md)");

conformBindings
  .command("check")
  .description(
    "verify every per-slice bindings manifest (conformance/bindings/<slice-key>.yaml, see " +
      "docs/bindings.md): each bound element's `ref` resolves against the compiled model, and " +
      "each bound `file` exists under --repo and contains its `identifier` as a plain substring " +
      "(grep-level only, never code-parsed — language-agnostic). Distinct failure kinds: an " +
      "unknown `--slice` key, a missing bindings file, malformed YAML, an unknown slice named " +
      "inside a file, and an unknown element ref. Advisory only — exit code stays 0 unless " +
      "--exit-code is given and a binding failed (the opt-in CI gate, same posture as `em refs " +
      "--reachable-from`).",
  )
  .argument("<file>", "input .em file")
  .option(
    "--repo <path|id=path>",
    "where bound `file`s are looked for (repeatable). A bare <path> is the target codebase, as before; <id>=<path> maps one repo id to a checkout when the bindings span repositories. Default: the model's own repository, and for other repo ids .em/repos.local.yaml, then a sibling directory named after the id. Never required to be a git repository",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--slice <key>", "check only this slice's bindings file (default: every conformance/bindings/*.yaml)")
  .option(
    "--only-repo <id>",
    "check only the bindings in this repository (a repo id from system.yaml `repos:`, or `self`): a binding in another repository is left out and needs no checkout. What a code repository's own CI runs (`em ci init --for-repo`, GH #615)",
  )
  .option("--json", "print a JSON document instead of the text report")
  .option("--exit-code", "exit 1 if any binding failed (git-diff convention) — the opt-in CI gate")
  .action((file: string, opts: { repo: string[]; slice?: string; onlyRepo?: string; json?: boolean; exitCode?: boolean }) => {
    const { model, diagnostics, refs } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("em conform bindings check: fix the model's errors above first");
      process.exit(1);
    }
    const sliceKey = opts.slice !== undefined ? resolveSliceOrExit("em conform bindings check", model, refs, opts.slice) : undefined;
    const where = buildBindingRepos({ modelFile: file, model, refs, repoValues: opts.repo, sliceKey, onlyRepo: opts.onlyRepo });
    if (!where.ok) {
      console.error(`em conform bindings check: ${where.message}`);
      process.exit(1);
    }
    const result = runBindingsCheck(refs, dirname(file), where.repos, sliceKey);
    if (opts.json) {
      console.log(buildBindingsCheckJson(result));
    } else {
      console.log(renderBindingsCheckText(result));
    }
    // Same rationale as `em diff`/`em api check`'s --exit-code: set the code rather than
    // process.exit() so a large --json document piped downstream isn't truncated, and so this
    // advisory check NEVER fails a run by default (GH #449 — opt-in CI gate only).
    if (opts.exitCode && !result.ok) process.exitCode = 1;
  });

const repos = program
  .command("repos")
  .description("the repositories a system's code lives in (system.yaml `repos:`), and where each is checked out on this machine (GH #528)");

repos
  .command("check")
  .description(
    "report every repo id as resolved, missing or not a git repo: `self` (the model's own " +
      "repository) plus each id under `repos:` in the system.yaml governing [target]. A repo id " +
      "resolves through, in order: `--repo <id>=<path>`; the uncommitted per-machine file " +
      "`.em/repos.local.yaml` at the model repository's root (`repos: {<id>: <path>}`); a " +
      "sibling directory named after the id, next to the model's repository. Also warns when a " +
      "checkout's `origin` is not the remote the manifest records, and when the per-machine " +
      "file is not gitignored. em never clones, pulls or pushes: a missing repo is reported, " +
      "not fetched. Advisory — exit code stays 0 unless --exit-code is given and a repo did not " +
      "resolve. Bad arguments exit 1.",
  )
  .argument("[target]", "a .em file, a directory, or a system.yaml (default: the working directory)")
  .option(
    "--repo <id=path>",
    "map a repo id to a checkout for this run (repeatable); a bare <path> is accepted when the manifest declares exactly one repo",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--json", "print a JSON document instead of the text report (reposCheckSchemaVersion 1.0; carries absolute paths — a local report, not one to commit)")
  .option("--exit-code", "exit 1 if any repo did not resolve — the opt-in gate")
  .action((target: string | undefined, opts: { repo: string[]; json?: boolean; exitCode?: boolean }) => {
    const fail = (message: string): never => {
      console.error(`em repos check: ${message}`);
      process.exit(1);
    };
    const given = target ?? ".";
    let isDir = false;
    try {
      isDir = statSync(given).isDirectory();
    } catch {
      fail(`cannot read ${given}`);
    }
    const startDir = isDir ? given : dirname(given);
    // An explicit manifest path is used as given; anything else finds the manifest above it.
    const explicitManifest = !isDir && /\.ya?ml$/i.test(given) ? given : null;
    const declared = explicitManifest !== null ? loadReposOfManifest(explicitManifest) : loadDeclaredRepos(startDir);

    const args = parseRepoArgs(opts.repo);
    if (!args.ok) return fail(args.message);
    const declaredRepos = declared.kind === "ok" ? declared.repos : [];
    const flagPaths = new Map(args.byId);
    for (const id of flagPaths.keys()) {
      if (!declaredRepos.some((r) => r.id === id)) fail(`--repo ${id}=…: no repo "${id}" is declared under \`repos:\`${declared.kind === "none" ? " (no system.yaml governs this directory)" : ""}`);
    }
    if (args.bare !== null) {
      if (declaredRepos.length !== 1) {
        fail(
          declaredRepos.length === 0
            ? `--repo ${args.bare}: there is no declared repo to map a bare path to`
            : `--repo ${args.bare}: ${declaredRepos.length} repos are declared, so a bare path is ambiguous — write --repo <id>=<path>`,
        );
      }
      const only = declaredRepos[0].id;
      if (flagPaths.has(only)) fail(`--repo: repo "${only}" is given twice`);
      flagPaths.set(only, args.bare);
    }

    const resolved = resolveRepos({ startDir, repos: declaredRepos.map((r) => ({ id: r.id, remote: r.remote })), flagPaths });
    let localFileIgnored: boolean | null = null;
    if (resolved.localFile !== null && resolved.modelRepoRoot !== null) {
      const ignored = realGit(["-C", resolved.modelRepoRoot, "check-ignore", "-q", resolved.localFile]);
      localFileIgnored = ignored.status === 0 ? true : ignored.status === 1 ? false : null;
    }
    const report: ReposCheckReport = {
      manifest: declared.kind === "none" ? null : resolve(declared.manifestPath),
      manifestProblem: declared.kind === "invalid" ? declared.message : null,
      modelRepoRoot: resolved.modelRepoRoot,
      localFile: resolved.localFile,
      localFileProblems: resolved.localFileProblems,
      localFileIgnored,
      repos: resolved.resolutions,
      deferred: declaredRepos.filter((r) => r.deferred).map((r) => r.id),
      // GH #546: the model repository's pin, and any code repository that fixes its own.
      emPin: (() => {
        const anchor = resolved.modelRepoRoot ?? startDir;
        const pin = findVersionPin(startDir, anchor);
        return pin ? { version: pin.version, file: relative(anchor, pin.source).split(sep).join("/") || VERSION_PIN_FILENAME } : null;
      })(),
      ownEmPins: resolved.resolutions
        .filter((r) => r.id !== SELF_REPO_ID && r.status === "resolved" && r.path !== null)
        .flatMap((r) => findOwnEmPins(r.path!).map((p) => ({ repo: r.id, file: p.file, version: p.version }))),
    };
    console.log(opts.json ? buildReposCheckJson(report) : renderReposCheckText(report));
    if (opts.exitCode && !reposCheckOk(report)) process.exitCode = 1;
  });

const discover = program.command("discover").description("checks for the discover skill's records (GH #295)");

discover
  .command("triage-check")
  .description(
    "validate a discovery/prd-triage.json (prdTriageSchemaVersion 1.0): shape, the shipped rubric " +
      "version, every statement/storyline quote appearing verbatim in the input document, and every " +
      "statement carrying a category, an outcome and (modeled/rewritten) a group + storyline — exit 1 " +
      "on errors. The discover skill writes this file directly; this is how a headless run verifies it.",
  )
  .argument("<file>", "path to a discovery/prd-triage.json file")
  .option("--source <path>", "the input PRD/spec to check quotes against (default: the file's own `source`, relative to it)")
  .option("--markdown", "after a passing check, print the Markdown view of the record instead of the summary")
  .option("--json", "print a JSON document instead of the text report")
  .action((file: string, opts: { source?: string; markdown?: boolean; json?: boolean }) => {
    const result = checkPrdTriage(file, { source: opts.source });
    if (opts.json) {
      console.log(buildCheckPrdTriageJson(result));
    } else if (result.ok) {
      if (opts.markdown) {
        const shape = validatePrdTriage(JSON.parse(readFileSync(file, "utf8")));
        if (shape.ok) process.stdout.write(renderPrdTriageMarkdown(shape.doc, shape.referenceOnlyGroups));
      } else {
        console.log(
          `ok — ${result.path}: ${result.storylines} storyline(s), ${result.groups} group(s), ${result.statements} statement(s), quotes verbatim in ${relative(process.cwd(), result.source) || result.source}`,
        );
        if (result.referenceOnlyGroups.length > 0) {
          console.log("reference-only groups — operations no walkthrough touches; check these are not CRUD fill:");
          for (const g of result.referenceOnlyGroups) console.log(`  - ${g}`);
        }
      }
    } else {
      console.error(`em discover triage-check: ${result.path} — errors:`);
      for (const e of result.errors) console.error(`  - ${e}`);
    }
    if (!result.ok) process.exit(1);
  });

program
  .command("watch")
  .description("re-render on every save")
  .argument("<file>", "input .em file")
  .option("-o, --out <path>", "output path (extension picks the format)")
  .option("-T, --format <fmt>", "output format (svg, png, pdf, ...)")
  .option("--keep-empty-lanes", "keep the API lane even when empty")
  .option("--serve", "serve a live viewer with instant push-reload (no polling)")
  .option("--port <n>", "port for --serve (default 5173)", (v) => parseInt(v, 10))
  .option(
    "--storyline <name>",
    "GH #309 (deferred from #277): filter the live view to one storyline's subset — the same " +
      "subset `em render --storyline` draws (its own slices in order and nothing from outside " +
      "it; a view fed from outside the storyline carries a stub, and the legend names the " +
      "outside events and their storylines). Whenever the model " +
      "declares any storylines the viewer also offers a picker to switch to the full model or " +
      "another declared storyline, live, without restarting. An unknown name errors, listing " +
      "the declared storylines; requires --serve",
  )
  .option(
    "--hide-updates-from",
    "leave `updates from` links out of the picture (drawn dashed by default since 1.25.0); the " +
      "\"Kept current by\" legend still lists them. In a storyline render it also leaves out the " +
      "stub and legend section of a view fed from outside the storyline (GH #625). Gives the " +
      "picture em 1.21.0 to 1.24.0 drew",
  )
  .action(async (file: string, opts) => {
    const draw: DrawOptions = { hideUpdatesFrom: !!opts.hideUpdatesFrom };
    const out = opts.out ?? defaultOut(file, opts.format ?? "svg");
    const fmt = opts.format ?? formatFromPath(out);
    if (opts.storyline !== undefined && !opts.serve) {
      console.error("em watch: --storyline applies only with --serve");
      process.exit(1);
    }

    let server: LiveServer | undefined;
    // The file the printed live-view URL points at — basename(out) (the full model) unless
    // --storyline resolves, in which case build() below points it at that storyline's own
    // subset file instead (GH #309).
    let liveFile = basename(out);
    // GH #422: the storyline canvas (the page `em render --map` writes), rebuilt on every build
    // and served live at /map — undefined while the model declares no storylines, so /map 404s.
    let canvas: string | undefined;
    let hasStorylines = false;

    // serializeBuilds: chokidar can fire several events for one save (and an
    // editor's write can land while a slow png/pdf render is still in flight) —
    // overlapping builds would race each other writing the same output file.
    const build = serializeBuilds(async () => {
      const started = Date.now();
      try {
        const { dot, model, grid, diagnostics } = compileFile(
          file,
          { keepEmptyLanes: opts.keepEmptyLanes },
          // A bad save must not kill the watcher: the error is reported below
          // and pushed to the live view's banner instead.
          { survive: true },
        );
        printDiagnostics(diagnostics);
        warnMissingNotes(file, model);
        if (hasErrors(diagnostics)) {
          console.error("skipped render (errors above)");
          // The shared screen must say WHY it's stale, not silently show an
          // outdated model — push the first error into the viewer's banner.
          const first = diagnostics.find((d) => d.severity === "error");
          server?.notifyError(first ? formatDiagnostic(first).trim() : "model has errors — see terminal");
          return;
        }

        // GH #309: --storyline is validated on every build, same as `em render --storyline`
        // (resolveWatchStoryline shares findStoryline's resolution) — a save that renames or
        // drops the storyline must not kill the watcher.
        const resolved = resolveWatchStoryline(model, opts.storyline);
        if ("error" in resolved) {
          console.error(resolved.error);
          server?.notifyError(resolved.error);
          return;
        }

        if (opts.serve && fmt === "svg") {
          const baseDir = dirname(file);
          const outDir = dirname(out);
          const outFile = basename(out);
          liveFile = "storyline" in resolved ? storylineFileFor(resolved.storyline.name) : outFile;

          // The full model, always rendered to `out` (unchanged default) — carries the
          // storyline-picker metadata (a no-op when the model declares none) so the viewer can
          // offer it regardless of whether --storyline was passed.
          const fullRaw = await layoutDot(dot);
          const fullSvg = embedStorylinePicker(
            composeSvg(fullRaw, model, grid, baseDir, outDir, draw),
            storylineVariants(model, outFile, liveFile),
          );
          await writeRendered(fullSvg, out, "svg");

          // Every declared storyline's own subset (GH #277's `em render --storyline` subset,
          // reused verbatim) — rendered alongside the full model on every build, independent of
          // --storyline, so the viewer's picker always has somewhere to navigate to. The same
          // subsets fill the live canvas's frames (GH #422), each frame opening into its
          // storyline's viewer page.
          const frames: StorylineFrame[] = [];
          for (const st of model.storylines ?? []) {
            const sub = buildStorylineDiagram(model, st, { keepEmptyLanes: opts.keepEmptyLanes });
            const subFile = storylineFileFor(st.name);
            const subRaw = await layoutDot(sub.dot);
            const subSvg = embedStorylinePicker(
              composeSvg(subRaw, sub.model, sub.grid, baseDir, outDir, draw),
              storylineVariants(model, outFile, subFile),
            );
            await writeRendered(subSvg, join(outDir, subFile), "svg");
            frames.push({
              name: st.name,
              slug: kebabSlug(st.name),
              sliceCount: st.sliceIndexes.length,
              svg: subSvg,
              href: `/?svg=${encodeURIComponent(subFile)}`,
            });
          }
          hasStorylines = frames.length > 0;
          canvas = hasStorylines ? buildStorylineMapHtml(model, frames, storylineMap(model), { live: true }) : undefined;
        } else {
          await renderDot(dot, model, grid, out, fmt, dirname(file), draw);
        }
        console.log(`rendered ${out} (${Date.now() - started}ms)`);
        server?.notify();
      } catch (e) {
        reportError(e);
        server?.notifyError(e instanceof Error ? e.message : String(e));
      }
    });

    await build();

    if (opts.serve) {
      try {
        // Serve the directory the SVG is written to — that's what the browser
        // fetches, and note "..." links inside the SVG resolve relative to it.
        server = await startLiveServer({ dir: dirname(resolve(out)), port: opts.port, canvas: () => canvas });
        // The viewer inlines SVG only — for png/pdf watches there's nothing
        // live to embed, so don't print a ?svg= URL that can't work.
        if (fmt === "svg") {
          const pinned = opts.storyline !== undefined;
          console.log(`→ live view: ${liveViewUrl(server.url, liveFile, hasStorylines, pinned)}`);
          if (hasStorylines && !pinned) {
            console.log("  the storyline canvas — click a storyline's “open ›” to step through it;");
            console.log(`  the full timeline: ${server.url}/?svg=${encodeURIComponent(liveFile)}`);
          }
          console.log("  open it in a browser and share your screen");
        } else {
          console.log(`→ serving ${dirname(resolve(out))} at ${server.url}`);
          console.log("  (the live viewer needs an .svg output — add -o <name>.svg to use it)");
        }
      } catch (e) {
        reportError(e);
      }
    }

    // Also watch slice design docs (slices/*.md): editing just a doc's Status
    // line should live-update the diagram's header colors without touching
    // the .em file. Watching the directory (not a glob — chokidar 4 has none)
    // still fires for docs authored after watch starts; the filter keeps it to .md.
    const slicesDir = join(dirname(file), "slices");
    // GH #421: a storyline model file is part of the model — watch each one the root declares
    // (resolved once at start; a storyline added to the root mid-session needs a restart).
    const storylineFiles = (() => {
      try {
        return compileModelFile(file).files.map((f) => resolve(dirname(file), f));
      } catch {
        return [] as string[];
      }
    })();
    const watched = new Set([resolve(file), ...storylineFiles]);
    // GH #421 step 2: docs live beside their declaring file — watch every existing doc folder
    const docFoldersNow = docDirs(dirname(file));
    watchFile([file, ...storylineFiles, slicesDir, ...docFoldersNow.filter((d) => resolve(d) !== resolve(slicesDir))], build, 80, (p) => watched.has(resolve(p)) || p.endsWith(".md"));
    console.log(`watching ${file} … (ctrl-c to stop)`);
    if (!opts.serve) console.log("tip: add --serve for the live browser view");
  });

program
  .command("validate")
  .description("check a model against event-modeling rules")
  .argument("<file>", "input .em file")
  // MIL-123: Commander accepts excess positional args by default, silently dropping
  // everything past <file> — `em validate a.em b.em c.em` looked like it validated all
  // three but only ever checked a.em. Fail loudly instead of under-checking silently.
  .allowExcessArguments(false)
  .option("--list-issues", "print only open `issue` diagnostics (slice, element, line, text)")
  .option(
    "--list-divergences",
    "print only accepted-divergence annotations (slice, element, line, text) — never fails the build",
  )
  .option(
    "--list-public",
    "print only commands, events and views marked `public` (slice, kind, name, line) — an integration-surface audit, never fails the build",
  )
  .option(
    "--fail-on-issues",
    "exit non-zero if the model has any open `issue`s (opt-in — issues are warnings and don't block by default)",
  )
  .option(
    "--slice-ready <key>",
    "readiness gate for one slice (export key): status ready-to-implement, doc resolvable via " +
      "note binding, zero unchecked Open Questions, a recorded ratifiedBy, and — for a slice " +
      "touching a `public` element — a current contracts/<model key>.tsp; exits non-zero if not " +
      "ready (MIL-87, MIL-259, MIL-238)",
  )
  .option(
    "--require-ratified-hash",
    "with --slice-ready (GH #256): strict mode — a ready-to-implement doc with no `ratifiedHash:` is NOT ready " +
      "(`slice-ready-missing-ratified-hash`, error; `ready: false` in --json). Off by default so docs ratified " +
      "before em 1.15 keep passing; turn it on once legacy docs are re-ratified",
  )
  .option(
    "--strict",
    "promote advisory lints (GH #293: scenario-quality warnings) to errors: they fail the run and, with --slice-ready, block readiness",
  )
  .option(
    "--roster <path>",
    "with --slice-ready (GH #259): the optional ratifier roster to check `ratifiedBy` against (default: the nearest " +
      "em-policy.yaml (or legacy ratifiers.yaml) above the model; none = no check, the git host decides who may approve). A name the roster does not permit for the slice's " +
      "context is `ratified-by-not-in-roster` (error)",
  )
  .option(
    "--check-signed-bodies",
    "opt-in (GH #257): compare every slice doc that records a `ratifiedHash:` — ready, implemented, any status — " +
      "to its body; a mismatch is `slice-body-changed-since-ratification` (error). A hash in an older scope (pre-1.17 whole-body, 1.17–1.18) with an " +
      "intact body passes; a deferral written by `em slice defer` is outside the hash. The one check that still " +
      "watches a shipped doc's signed content",
  )
  .option(
    "--shape",
    "GH #282: run only the advisory shape-family lints (storyline shape) and print rule / count / first ref / docs " +
      "anchor; exit 0 always. A finding accepted by a `shape-accepted:` bullet in `.event-modeling.md` is listed " +
      "apart and not counted (GH #595). With --json: `shapeSchemaVersion` 1.1 with per-rule finding arrays",
  )
  .option(
    "--waive-file <path>",
    "with --shape: a baseline file (`<rule-code> <slice-key>` per line, or a bare slice key for every shape rule; `#` comments) whose shape findings are listed " +
      "as waived and not counted; missing file = no waivers",
  )
  .option(
    "--json",
    "print a JSON document instead of text — works on a model WITH errors, unlike `em export` " +
      "(MIL-128, see docs/cli.md); exit codes are unchanged",
  )
  .action(
    (
      file: string,
      opts: {
        shape?: boolean;
        waiveFile?: string;
        listIssues?: boolean;
        listDivergences?: boolean;
        listPublic?: boolean;
        failOnIssues?: boolean;
        sliceReady?: string;
        requireRatifiedHash?: boolean;
        strict?: boolean;
        roster?: string;
        checkSignedBodies?: boolean;
        json?: boolean;
      },
    ) => {
      if (opts.roster !== undefined && !opts.sliceReady) {
        console.error("em validate: --roster applies only with --slice-ready <key>");
        process.exit(1);
      }
      if (opts.requireRatifiedHash && !opts.sliceReady) {
        console.error("em validate: --require-ratified-hash applies only with --slice-ready <key>");
        process.exit(1);
      }
      if (opts.waiveFile && !opts.shape) {
        console.error("em validate: --waive-file applies only with --shape");
        process.exit(1);
      }
      if (opts.shape && opts.strict) {
        console.error("em validate: --strict applies only without --shape (shape findings never gate)");
        process.exit(1);
      }
      if (opts.shape && (opts.sliceReady || opts.listIssues || opts.listDivergences || opts.listPublic || opts.failOnIssues || opts.checkSignedBodies)) {
        console.error("em validate: --shape cannot be combined with --slice-ready, --list-*, --fail-on-issues or --check-signed-bodies");
        process.exit(1);
      }
      const { model, diagnostics, refs, source, hashSource } = compileFile(file);
      if (opts.shape) {
        const all = computeAllDiagnostics(file, model, refs, diagnostics, hashSource);
        // GH #595: the accepted bullets of the state file beside the model.
        const acceptance = acceptFindings(file, all);
        const report = buildShapeReport(all, opts.waiveFile ? readWaiveFile(opts.waiveFile) : [], acceptance.accepted);
        const modelErrors = all.filter((d) => d.severity === "error").length;
        for (const k of report.staleWaivers) console.error(`note: waiver "${k}" (${opts.waiveFile}) excuses no shape finding — ignored`);
        printAcceptedNotes(acceptance.notes);
        if (opts.json) process.stdout.write(buildShapeJson(file, report, modelErrors, acceptance.notes) + "\n");
        else console.log(formatShapeText(report, modelErrors));
        return;
      }
      // GH #257: an opt-in addition to the unconditional set, so --json, the text report and the
      // exit code all see it the same way every other diagnostic is seen.
      const everyDiagnostic = [
        ...computeAllDiagnostics(file, model, refs, diagnostics, hashSource),
        // An invalid em-policy.yaml refuses every write that reads it (ratify, amend, review), so
        // validate reports it too rather than leaving it to surface at sign-off.
        ...validatePolicyFile(dirname(file)),
        ...(opts.checkSignedBodies ? validateSignedBodies(model, refs, dirname(file)) : []),
      ];
      // GH #595: findings accepted by a `shape-accepted:` / `accepted:` bullet in the state file
      // beside the model leave the set here, before --strict promotes anything, so every mode
      // below — the count, the exit code, the slice-ready gate — sees only what still counts.
      const acceptance = acceptFindings(file, everyDiagnostic);
      const allDiagnostics = acceptance.diagnostics;
      // GH #293: --strict promotes advisory lints to errors (the --slice-ready branch below does
      // its own promotion inside computeSliceReadiness, from the unpromoted set).
      const reported = opts.strict && !opts.sliceReady
        ? allDiagnostics.map((d) =>
            (RULES as Record<string, { advisory?: true }>)[d.code]?.advisory ? { ...d, severity: "error" as const } : d)
        : allDiagnostics;
      if (opts.sliceReady) {
        // MIL-87: a targeted, single-slice readiness gate, not part of the unconditional
        // diagnostic set above (see sliceReadyValidate.ts's header for why). Folds in MIL-85's
        // frontmatter-coherence findings, MIL-126's note-binding-mismatch findings, AND MIL-124's
        // doc-model-consistency findings for free by filtering allDiagnostics' own refs, rather
        // than re-deriving any of those classifications here.
        //
        // "Concerns this slice" means a ref that either IS the bare slice key (lineage,
        // frontmatter-coherence, note-binding, and this module's own diagnostics all tag that
        // way) OR starts with `<sliceKey>/` (every element-level ref from computeRefs()/model/validate.ts,
        // e.g. an unknown-event error on a view inside this slice). An earlier version gated on
        // "any error anywhere in the model," which silently failed the check — with zero
        // diagnostics printed — on an unrelated slice's breakage; scoping to this slice alone
        // matches the ticket's own scenario (check one slice while the rest of a large model is
        // still WIP) and this module's own "single-slice" framing.
        // MIL-238: the API-first gate needs the model path as given (the contract path is built
        // from it, as `em api generate` does), its source, and the compile diagnostics.
        // R34 (MIL-268): one shared verdict helper for this flag, the MCP `slice_ready` tool, and
        // `em engagement plan`.
        const contractInput = { file, source, diagnostics };
        // GH #237: an unresolvable input goes through as typed so the gate reports its own
        // `slice-ready-unknown-slice` error (carrying the resolver's message).
        const resolved = resolveSliceKey(model, refs, opts.sliceReady);
        const key = resolved.ok ? resolved.key : opts.sliceReady;
        const { scoped, advisories, ready, blockedBy, accepted, result } = computeSliceReadiness(model, refs, dirname(file), key, contractInput, allDiagnostics, {
          requireRatifiedHash: opts.requireRatifiedHash === true,
          strict: opts.strict === true,
          rosterPath: opts.roster,
        }, acceptance.accepted);
        // GH #595: only the notes about a bullet naming this slice — plain `em validate` reports all.
        const sliceNotes = notesConcerning(acceptance.notes, key);
        printDiagnostics([...scoped, ...advisories]);
        printAcceptedNotes(sliceNotes);
        if (opts.json) {
          // MIL-128: the named gates (see computeSliceReadyGates) plus the same `scoped`
          // diagnostics and `ready` verdict driving the exit code below — replaces both the
          // scraped warning prose and the two hand-parsed English sentences.
          process.stdout.write(
            buildSliceReadyJson(file, key, result?.gates ?? null, scoped, ready, result?.continuationOf ?? null, result?.reviewSkipped ?? null, advisories, blockedBy, accepted, sliceNotes) + "\n",
          );
        } else {
          printAcceptedBlock(accepted);
          // GH #377: name the blocker in text mode too — `ready` can be false with every gate
          // true (a gating warning on one of the slice's own elements), and the codes say why.
          console.log(ready ? `slice "${key}" is ready-to-implement` : `slice "${key}" is NOT ready-to-implement — blocked by: ${blockedBy.join(", ")}`);
          // MIL-208: `--slice-ready` on a continuation key transparently reports the
          // originating slice's own verdict (the doc join resolves straight through) — name
          // that slice so the text mode doesn't look like this key has a doc of its own.
          const sliceIdx = refs.sliceKeys.indexOf(key);
          const continuation = sliceIdx === -1 ? null : continuationOf(model, refs, sliceIdx);
          if (continuation) console.log(`  (continuation of "${continuation.sliceKey}")`);
        }
        if (!ready) process.exit(1);
        return;
      }
      if (opts.listIssues || opts.listDivergences || opts.listPublic) {
        // Errors still fail the run below — surface them rather than exiting
        // non-zero with nothing but the list on screen.
        const errorsOnly = reported.filter((d) => d.severity === "error");
        if (opts.json) {
          const markers = collectMarkers(model, refs, {
            issues: opts.listIssues,
            divergences: opts.listDivergences,
            public: opts.listPublic,
          });
          printDiagnostics(errorsOnly);
          process.stdout.write(buildValidateListJson(file, markers, errorsOnly) + "\n");
        } else {
          if (opts.listIssues) printIssues(model);
          if (opts.listDivergences) printDivergences(model);
          if (opts.listPublic) printPublicElements(model);
          printDiagnostics(errorsOnly);
        }
      } else if (opts.json) {
        printDiagnostics(reported);
        printAcceptedNotes(acceptance.notes);
        process.stdout.write(buildValidateJson(file, reported, acceptance.accepted, acceptance.notes) + "\n");
      } else {
        printDiagnostics(reported);
        printAcceptedNotes(acceptance.notes);
        printAcceptedBlock(acceptance.accepted);
        if (reported.length === 0) console.log("ok — no issues");
      }
      if (hasErrors(reported)) process.exit(1);
      if (opts.failOnIssues && model.elements.some((el) => el.issue)) process.exit(1);
    },
  );

program
  .command("migrate")
  .description(
    "rewrite the old two-slice Automation/Translation shape into the merged single-slice " +
      "shape MIL-120 made canonical (see docs/cli.md)",
  )
  .argument("<file>", "input .em file")
  .option("--write", "apply the rewrite to the file (default: dry run — report only, write nothing)")
  .action((file: string, opts: { write?: boolean }) => {
    const source = readFileOrExit(file);
    let plan;
    try {
      plan = planMigration(source);
    } catch (e) {
      if (e instanceof ParseError) {
        console.error(`parse error in ${file} ${e.message}`);
        process.exit(1);
      }
      throw e;
    }

    if (plan.changes.length === 0 && plan.refusals.length === 0) {
      console.log(`nothing to migrate — ${file} has no old two-slice Automation/Translation shape`);
      return;
    }

    if (plan.changes.length > 0) {
      const verify = verifyMigration(source, plan.rewritten!);
      if (!verify.ok) {
        console.error(
          `em migrate: aborting — the rewrite would introduce ${verify.newErrors.length} new error(s):`,
        );
        for (const d of verify.newErrors) console.error(`  ${formatDiagnostic(d)}`);
        console.error(`${file} left untouched`);
        process.exit(1);
      }
    }

    for (const c of plan.changes) console.log(c.message);
    for (const r of plan.refusals) console.log(r.message);

    if (plan.changes.length === 0) {
      console.log(`0 site(s) migrated, ${plan.refusals.length} refused`);
    } else if (opts.write) {
      writeFileSync(file, plan.rewritten!);
      const refusedNote = plan.refusals.length > 0 ? `, ${plan.refusals.length} refused` : "";
      console.log(`wrote ${file} — ${plan.changes.length} site(s) migrated${refusedNote}`);
    } else {
      const refusedNote = plan.refusals.length > 0 ? `; ${plan.refusals.length} refused` : "";
      console.log(
        `${plan.changes.length} site(s) would migrate (dry run — re-run with --write to apply)${refusedNote}`,
      );
    }

    // A refusal always means the file still needs a human, whether or not other sites in the
    // same run migrated cleanly — same "set exitCode, don't truncate stdout" rationale as
    // em ledger/em diff, even though migrate's own output is never large.
    if (plan.refusals.length > 0) process.exitCode = 1;
  });

function describeLedgerWaiveSource(source: LedgerWaiveSource): string {
  return source.source === "flag" ? "--waive" : `trailer ${source.commit.slice(0, 7)}`;
}

program
  .command("refs")
  .description(
    "check that every commit a slice doc records — `ratifiedRef:`, `shippedRef:`, a bare `conformedAt:` — still " +
      "resolves and is reachable from a branch (GH #258): per doc, per field, `ancestor` / `not-ancestor` / " +
      "`unresolved` / `undecidable` (a shallow clone never passes). Squash and rebase merges orphan the PR-branch HEAD " +
      "ratify recorded; nothing else in em resolves a ref. Opt-in CI check, like `em ledger` — never part of `em validate`. " +
      "Local object store only, no network. Kinded `conformedAt` values (build:…) are skipped; docs with no ref fields are not reported",
  )
  .argument("<file>", "model .em file (compiled for its slice keys; its directory locates slices/ and the repository)")
  .requiredOption("--reachable-from <rev>", "the branch or commit every ref must be an ancestor of (e.g. origin/main)")
  .option(
    "--waive <slice-key>",
    "excuse this slice's non-ancestor/unresolved/undecidable results from the exit code (repeatable); still reported",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--waive-file <path>", "a baseline file of slice keys to waive, one per line (`#` comments allowed); missing file = no waivers")
  .option(
    "--check-order",
    "advisory-only (GH #399): for every slice doc with a ratifiedRef, report whether a commit between the branch's " +
      "fork point and ratifiedRef already touched code other than the doc itself — a retrofit signal for inline " +
      "ratification (spec written to describe code that already exists). History is rewritable, so this NEVER " +
      "affects the exit code or `ok`, and is never a validate gate — see docs/process.md's inline-ratification section",
  )
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { reachableFrom: string; waive: string[]; waiveFile?: string; checkOrder?: boolean; json?: boolean }) => {
    const { model, refs } = compileFile(file);
    const outcome = checkRefs(model, refs, dirname(file), opts.reachableFrom);
    if (!outcome.ok) {
      console.error(`em refs: ${outcome.message}`);
      process.exit(1);
    }
    const fileKeys = opts.waiveFile ? readWaiveFile(opts.waiveFile) : [];
    const { result, unknownWaivers } = applyRefWaivers(outcome.result, opts.waive, fileKeys, opts.waiveFile ?? null);
    for (const note of unknownWaivers) {
      console.error(`note: waiver for slice "${note.sliceKey}" (${note.source.source === "flag" ? "--waive" : note.source.path}) has nothing to excuse — ignored`);
    }
    if (result.shallow) console.error("warn: shallow clone — every ref is undecidable; check out with fetch-depth: 0");

    // GH #399: computed only with --check-order, and never folded into `result`/`result.ok` —
    // it is a sibling report, not a new ref field, and must never move the exit code (R5).
    const orderResults = opts.checkOrder ? checkRatificationOrder(model, refs, dirname(file), result.target, result.shallow) : null;

    if (opts.json) {
      process.stdout.write(buildRefsJson(result, file, orderResults) + "\n");
    } else {
      for (const r of result.results) {
        console.log(`  ${r.status.padEnd(12)} ${r.sliceKey} ${r.field}: ${r.ref}${r.detail ? ` — ${r.detail}` : ""}`);
      }
      for (const w of result.waived) {
        console.log(`  waived       ${w.sliceKey} ${w.field}: ${w.ref} (${w.status}; waived by ${w.waivedBy.source === "flag" ? "--waive" : w.waivedBy.path})`);
      }
      const bad = result.results.filter((r) => r.status !== "ancestor").length;
      const waivedNote = result.waived.length > 0 ? `, ${result.waived.length} waived` : "";
      if (bad === 0) {
        console.log(`ok — every recorded ref is reachable from ${opts.reachableFrom} (${result.checkedRefs} ref(s) on ${result.checkedDocs} doc(s)${waivedNote})`);
      } else {
        console.log(`${bad} ref(s) not reachable from ${opts.reachableFrom} (${result.checkedRefs} checked on ${result.checkedDocs} doc(s)${waivedNote})`);
      }
      if (orderResults) {
        console.log("");
        console.log("ratification order (advisory — never affects exit code):");
        if (orderResults.length === 0) {
          console.log("  no slice doc carries a ratifiedRef to check");
        }
        for (const o of orderResults) {
          console.log(`  ${o.status.padEnd(23)} ${o.sliceKey} ratifiedRef: ${o.ratifiedRef}${o.detail ? ` — ${o.detail}` : ""}`);
        }
      }
    }
    // Set the code rather than process.exit(): stdout to a pipe shouldn't risk truncation.
    // `orderResults` never participates — advisory only, per R5.
    if (!result.ok) process.exitCode = 1;
  });

program
  .command("inline-check")
  .description(
    "report slices ratified INLINE against the policy (GH #496): a slice whose doc was ratified (`ratifiedHash:` recorded or " +
      "changed) in the same `<base>...HEAD` change set that touched implementation code. `ratification.inline` in em-policy.yaml " +
      "decides which: `internal` (default) reports public-touching slices and slices an open engagement lists, `never` any slice, `always` none. Advisory by default " +
      "(printed, exit 0); `ratification.inline-violation: error` makes a finding exit non-zero. PR-time check — never part of " +
      "validate/--slice-ready/ratify",
  )
  .argument("<file>", "model .em file (compiled for its slices; its directory locates the docs, the policy and the repository)")
  .requiredOption("--base <rev>", "the branch or commit the change set is measured from (e.g. origin/main)")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { base: string; json?: boolean }) => {
    const { model, refs } = compileFile(file);
    const policy = effectivePolicy(dirname(file));
    if (!policy.ok) {
      console.error(`em inline-check: ${policyRefusal(policy)}`);
      process.exit(1);
    }
    const outcome = checkInlineRatification(model, refs, dirname(file), opts.base, policy.policy, undefined, openEngagementSlices(file));
    if (!outcome.ok) {
      console.error(`em inline-check: ${outcome.message}`);
      process.exit(1);
    }
    const r = outcome.result;
    if (opts.json) {
      process.stdout.write(buildInlineJson(r, file) + "\n");
    } else {
      for (const f of r.findings) {
        console.log(`${r.inlineViolation.value === "error" ? "error" : "warn"}: ${f.code} ${f.message}`);
      }
      if (r.findings.length === 0) {
        console.log(`ok -- no slice ratified inline against policy (${r.ratified.length} ratified in ${r.base}...HEAD, ${r.codePaths.length} code path(s) changed)`);
      }
    }
    if (!r.ok) process.exitCode = 1;
  });

program
  .command("ledger")
  .description(
    "check slice docs' version: field agrees with their content across two git revisions " +
      "(opt-in CI check, MIL-89 — never part of `em validate`, see docs/ci.md)",
  )
  .argument("<file>", "anchor .em file — locates slices/ relative to it; never parsed")
  .option("--from <rev>", "baseline revision")
  .option("--to <rev>", "compare revision (default: current working tree)")
  .option(
    "--waive <slice-key>",
    "excuse a doc-content-without-version-bump finding for this slice key (repeatable; MIL-185, " +
      "see docs/cli.md) — never waives a version regression or bump-without-content-change",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { from?: string; to?: string; waive: string[]; json?: boolean }) => {
    if (!opts.from) {
      console.error("em ledger: --from <rev> is required");
      process.exit(1);
    }
    const to = opts.to ?? null;
    const rawResult = checkLedger(file, opts.from, to);
    // Commit trailers apply only to CI/manual runs against a real range — the working-tree
    // comparison itself (`to === null`) still resolves the trailer range as `from..HEAD`, since
    // an uncommitted change has no commit to carry a trailer; that gap is `--waive`'s job (see
    // docs/cli.md).
    const trailerWaivers = readLedgerWaiverTrailers(file, opts.from, to);
    const { result, unknownWaivers } = applyLedgerWaivers(rawResult, opts.waive, trailerWaivers);

    for (const note of unknownWaivers) {
      console.error(`note: waiver for unknown slice "${note.sliceKey}" ignored`);
    }

    if (opts.json) {
      process.stdout.write(buildLedgerJson(result, opts.from, to) + "\n");
    } else {
      for (const f of result.findings) console.log(f.message);
      for (const w of result.waived) console.log(`waived: ${w.message} (waived by ${describeLedgerWaiveSource(w.waivedBy)})`);

      const waivedNote = result.waived.length > 0 ? `, ${result.waived.length} waived` : "";
      if (result.findings.length === 0) {
        console.log(`ok — ledger agrees (${result.checkedCount} slice doc(s) checked${waivedNote})`);
      } else {
        console.log(`${result.findings.length} ledger mismatch(es)${waivedNote}`);
      }
    }

    // Set the code rather than process.exit(): same rationale as em diff/em glossary — stdout
    // to a pipe (a --json document) shouldn't risk truncation.
    if (result.findings.length > 0) process.exitCode = 1;
  });

program
  .command("coverage")
  .description(
    "check that every INV-* invariant ID cited in an implemented slice doc is cited by a test " +
      "under --tests <dir> (MIL-130/MIL-207) — mechanizes reference/implement.md's " +
      "definition-of-done citation check; advisory by default, --strict for CI; " +
      "--include-ready also counts ready-to-implement docs (forward-looking report); a " +
      "continuation slice (an `again` view instance with no doc of its own, MIL-208) is excluded " +
      "from the report — its invariants, if any, live in the originating slice's own doc; " +
      "--slice <key> scopes the report to one slice whatever its status (MIL-255), the " +
      "pre-merge definition-of-done check",
  )
  .argument("<file>", "input .em file")
  .requiredOption("--tests <dir>", "directory to scan recursively for test files citing invariant IDs")
  .option(
    "--slice <key>",
    "only this slice (export key), whether ready-to-implement or implemented — no --include-ready needed; " +
      "--strict then fails on this slice's uncited invariants, or if the slice is not in scope (draft/reviewed/unbound: nothing checked) (MIL-255)",
  )
  .option("--strict", "exit non-zero if any invariant ID has zero citations (CI)")
  .option("--include-ready", "also count ready-to-implement docs, not just implemented (MIL-207)")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { tests: string; slice?: string; strict?: boolean; includeReady?: boolean; json?: boolean }) => {
    const { model, diagnostics, refs } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("em coverage: model has errors — fix them first");
      process.exit(1);
    }

    const baseDir = dirname(file);
    const includeReady = !!opts.includeReady;
    // MIL-255: resolve --slice before anything else — an unknown key is an error (never a
    // vacuously passing empty report), and a continuation key (MIL-208) scopes to its
    // originating slice, which the output names (matching `em validate --slice-ready`).
    let onlyKey: string | undefined;
    let continuationOfKey: string | null = null;
    if (opts.slice !== undefined) {
      const resolved = resolveSliceOrExit("em coverage --slice", model, refs, opts.slice);
      const target = resolveCoverageSliceKey(model, refs, resolved)!;
      onlyKey = target.key;
      continuationOfKey = target.continuationOf;
    }
    // MIL-207: a missing --tests dir is only a defect when something is actually in scope to
    // check — cheap to know without touching the test tree (resolveScopedSlices never reads
    // --tests). A fresh scaffold (or a doc-only ratification PR, with the MIL-207 default scope)
    // has zero implemented docs, so there's nothing yet for a test to cite.
    const anyInScope = resolveScopedSlices(model, refs, baseDir, includeReady, onlyKey).some((s) => s.inScope);
    if (!existsSync(opts.tests)) {
      if (anyInScope) {
        console.error(`em coverage: --tests directory not found: ${opts.tests}`);
        process.exit(1);
      }
      console.error(`warn: em coverage: --tests directory not found: ${opts.tests} — nothing in scope yet`);
    } else if (!statSync(opts.tests).isDirectory()) {
      console.error(`em coverage: --tests is not a directory: ${opts.tests}`);
      process.exit(1);
    }

    const report = buildCoverageReport(model, refs, baseDir, opts.tests, includeReady, onlyKey);

    // MIL-255: a scoped slice whose doc is draft/reviewed/unbound/unusable is out of scope — the
    // same way the unscoped report treats it — but under --strict "nothing was checked" must not
    // exit 0, or the pre-merge check passes vacuously (the very bug --slice exists to fix). So:
    // advisory (no --strict) prints the note on stdout and exits 0; --strict prints it on stderr
    // and exits 1 (also in --json mode, whose document shape is unchanged — consumers read the
    // slice's `inScope` alongside `ok`). An in-scope doc with zero invariants stays a pass.
    const unchecked = onlyKey === undefined ? undefined : report.slices.find((sl) => !sl.inScope);
    const uncheckedNote = unchecked
      ? `slice "${unchecked.key}" is not in scope (${unchecked.status ?? unchecked.docReason ?? "no doc"}) — nothing checked; only ready-to-implement/implemented docs are checked`
      : null;
    if (uncheckedNote !== null && (opts.strict || !opts.json)) {
      (opts.strict ? console.error : console.log)(uncheckedNote);
    }

    if (opts.json) {
      const sliceScope = opts.slice === undefined ? null : { requested: opts.slice, continuationOf: continuationOfKey };
      process.stdout.write(buildCoverageJson(file, opts.tests, report, includeReady, sliceScope) + "\n");
    } else {
      if (continuationOfKey !== null) {
        console.log(`slice "${opts.slice}" is a continuation of "${continuationOfKey}" — checking "${continuationOfKey}"`);
      }
      for (const slice of report.slices) {
        if (!slice.inScope) continue;
        // A later version open over the shipped one: say which version's invariants were checked.
        const from = slice.invariantsFrom ? `; invariants of shipped v${slice.invariantsFrom.version}, read at ${slice.invariantsFrom.commit.slice(0, 7)}` : "";
        console.log(`slice "${slice.key}" (${slice.status}${from}):`);
        if (slice.invariantsNote !== null) console.error(`warn: em coverage: slice "${slice.key}": ${slice.invariantsNote}`);
        if (slice.invariants.length === 0) {
          // MIL-255: said as "checked" so an in-scope doc defining zero invariants (a legitimate
          // pass) is distinguishable from the "not in scope — nothing checked" case above.
          console.log(`  (checked — the doc defines 0 INV-* invariant IDs)`);
          continue;
        }
        for (const inv of slice.invariants) {
          if (inv.cited) {
            console.log(`  cited     ${inv.id}`);
            for (const c of inv.citations) console.log(`              ${c.file}:${c.line}`);
          } else {
            console.log(`  uncovered ${inv.id}`);
          }
        }
      }
      console.log(`${report.totalInvariants} invariant(s) checked, ${report.uncoveredCount} uncovered`);
    }

    // Advisory by default (exit 0 even with uncovered IDs) — --strict is the opt-in CI gate,
    // same "set exitCode, don't truncate stdout" rationale as em ledger/em diff for the --json
    // form, and consistent for the text form too.
    if (opts.strict && (report.uncoveredCount > 0 || uncheckedNote !== null)) process.exitCode = 1;
  });

program
  .command("status")
  .description(
    "deterministic state-of-the-system rollup over one or more .em models: slices by " +
      "lifecycle status, driftSignal breakdown, invariant coverage totals (with --tests), " +
      "open issue markers + unchecked Open Questions, and last-conformance commits-behind-HEAD " +
      "(MIL-163, see docs/cli.md)",
  )
  .argument("<files...>", "input .em files")
  .option("--tests <dir>", "directory to scan for INV-* test citations — enables invariant coverage totals")
  .option(
    "--repo <path|id=path>",
    "git repo to compute commits-behind-HEAD in (default: each model's own directory). Repeatable as <id>=<path> for a model whose code is in several repositories; other repo ids resolve through .em/repos.local.yaml, then a sibling directory",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .option("--md", "print a markdown block suited for README embedding")
  .option("--badge", "print a generated SVG badge")
  .option("-o, --out <path>", "write output to a file instead of stdout")
  .action(
    (
      files: string[],
      opts: { tests?: string; repo: string[]; json?: boolean; md?: boolean; badge?: boolean; out?: string },
    ) => {
      const modesSelected = [opts.json, opts.md, opts.badge].filter(Boolean).length;
      if (modesSelected > 1) {
        console.error("em status: --json, --md, and --badge are mutually exclusive");
        process.exit(1);
      }
      // The "directory not found" half of the --tests check is deferred until after compiling
      // (below) — MIL-207: whether that's an error depends on whether anything is actually in
      // scope across the given models, which needs the compiled model+refs to answer.
      if (opts.tests && existsSync(opts.tests) && !statSync(opts.tests).isDirectory()) {
        console.error(`em status: --tests is not a directory: ${opts.tests}`);
        process.exit(1);
      }

      const compiled: Array<{ file: string; model: NormalizedModel; refs: RefsResult; source: string; hashSource: string }> = [];
      let anyErrors = false;
      for (const file of files) {
        const { model, refs, diagnostics, source, hashSource } = compileFile(file);
        printDiagnosticsFor(file, diagnostics);
        if (hasErrors(diagnostics)) anyErrors = true;
        compiled.push({ file, model, refs, source, hashSource });
      }
      if (anyErrors) {
        console.error("em status: not reporting status — fix the errors above");
        process.exit(1);
      }

      if (opts.tests && !existsSync(opts.tests)) {
        // MIL-207: same leniency as `em coverage` — a missing --tests dir is only a defect when
        // at least one model has something in scope (`implemented`) to check.
        const anyInScope = compiled.some(({ model, refs, file }) => resolveScopedSlices(model, refs, dirname(file), false).some((s) => s.inScope));
        if (anyInScope) {
          console.error(`em status: --tests directory not found: ${opts.tests}`);
          process.exit(1);
        }
        console.error(`warn: em status: --tests directory not found: ${opts.tests} — nothing in scope yet`);
      }

      const sliceFacts: SliceStatusFact[] = [];
      const factsByFile = new Map<string, SliceStatusFact[]>();
      const statusDiagnostics: StatusDiagnostic[] = [];

      // MIL-160: a multi-model run is exactly the case where two `.em` files could share a
      // directory and collide on a slice key — checked once, up front, over every compiled
      // input (never fatal, same "warn, don't block" posture as the doc-join diagnostics below).
      const collisions = detectSliceDocCollisions(compiled.map(({ file, refs }) => ({ file, sliceKeys: refs.sliceKeys })));
      for (const d of collisions) {
        const file = d.refs?.[2] ?? files[0];
        printDiagnosticsFor(file, [d]);
        statusDiagnostics.push({ file, ...d });
      }

      let openIssuesCount = 0;
      const coverageReports: CoverageReport[] = [];
      for (const { file, model, refs } of compiled) {
        const baseDir = dirname(file);
        const { facts, diagnostics: docDiags } = resolveSliceStatusFacts(file, model, refs, baseDir);
        printDiagnosticsFor(file, docDiags);
        sliceFacts.push(...facts);
        factsByFile.set(file, facts);
        for (const d of docDiags) statusDiagnostics.push({ file, ...d });
        // MIL-183: a slices/*.md file left behind by a rename/removal, matching no current
        // slice's key or `covers:` declaration — same "fold into status's diagnostics list" as
        // every other doc-join warning above.
        const orphanDiags = validateOrphanedSliceDocs(model, refs, baseDir);
        printDiagnosticsFor(file, orphanDiags);
        for (const d of orphanDiags) statusDiagnostics.push({ file, ...d });
        openIssuesCount += countOpenIssues(model);
        if (opts.tests) coverageReports.push(buildCoverageReport(model, refs, baseDir, opts.tests));
      }
      const invariants = opts.tests ? aggregateInvariantTotals(opts.tests, coverageReports) : null;

      // MIL-164: slice-PRs-behind-HEAD is scoped per model — THIS model's own facts, not the
      // merged `sliceFacts` above (which spans every input file when several are given).
      const conformance = compiled.map(({ file, model, refs }) => {
        const facts = factsByFile.get(file) ?? [];
        const sliceDocFacts: SliceDocFacts[] = facts.map((f) => ({ key: f.key, status: f.rawStatus, implementedIn: f.implementedIn, shipped: f.shipped, file: f.sliceFile, boundFiles: f.boundFiles }));
        return resolveConformanceEntry(file, opts.repo, sliceDocFacts, undefined, { model, refs });
      });
      // MIL-218: one model-version entry per input file.
      const modelVersion = compiled.map(({ file, model, refs, hashSource }) => resolveModelVersionStatusEntry(file, model, refs, hashSource));
      // MIL-219: one em-version entry per input file whose state file resolved.
      const emVersion = compiled
        .map(({ file }) => resolveEmVersionStatusEntry(file, PKG_VERSION))
        .filter((e): e is EmVersionStatusEntry => e !== null);

      // MIL-239 (R11): the nearest system.yaml above the first input file, consumer-adaptation counted.
      const system = statusSystemBlock(files[0], realGit, (m) => console.error(`warn: em status: ${m}`));
      const report = buildStatusReport(files, sliceFacts, openIssuesCount, invariants, conformance, statusDiagnostics, modelVersion, emVersion, system, readOpenEngagements(files), loadRoster(dirname(files[0])).state, files.map((f) => statusPolicyEntry(f, dirname(f))));

      let output: string;
      if (opts.json) output = buildStatusJson(report);
      else if (opts.md) output = formatStatusMarkdown(report);
      else if (opts.badge) output = buildStatusBadge(report);
      else output = formatStatusText(report);

      if (opts.out) {
        writeFileSync(opts.out, output + "\n");
        console.log(`wrote ${opts.out}`);
      } else {
        process.stdout.write(output + "\n");
      }
    },
  );

program
  .command("freshness")
  .description(
    "standalone freshness signal for one model's conformance record (MIL-164): \"last conformed " +
      "<rev> — N commits and M slice-PRs behind HEAD\", computed from the same conform-scope " +
      "machinery `em status`'s conformance clause uses — for when you want just this fact, no " +
      "full state-of-the-system rollup (see docs/cli.md)",
  )
  .argument("<file>", "input .em file")
  .option(
    "--repo <path|id=path>",
    "git repo to compute behind-HEAD in (default: the model's own directory). Repeatable as <id>=<path> for a model whose code is in several repositories; other repo ids resolve through .em/repos.local.yaml, then a sibling directory",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--json", "print a JSON document instead of the text line")
  .action((file: string, opts: { repo: string[]; json?: boolean }) => {
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    if (hasErrors(diagnostics)) {
      console.error("em freshness: not reporting freshness — fix the errors above");
      process.exit(1);
    }

    const baseDir = dirname(file);
    const { facts, diagnostics: docDiags } = resolveSliceDocFacts(model, refs, baseDir);
    printDiagnostics(docDiags);

    const entry = resolveConformanceEntry(file, opts.repo, facts, undefined, { model, refs });

    if (opts.json) {
      process.stdout.write(buildFreshnessJson(entry) + "\n");
    } else {
      console.log(formatConformancePart(entry));
    }
  });

program
  .command("metrics")
  .description(
    "the pilot metrics named in advance by the register, computed from git history alone " +
      "(MIL-170): ratification turnaround (reviewed -> ratified -> implemented), conform-cycle " +
      "cadence + finding counts, and status-vs-reality disagreement over time — plus a fourth, " +
      "reported as not computable from history (see docs/usage-data.md). `<file>` is an anchor " +
      ".em file, used only to locate slices/, conformance/, and .event-modeling.md relative to " +
      "it — same convention as em ledger; never parsed or compiled",
  )
  .argument("<file>", "anchor .em file")
  .requiredOption("--from <rev>", "baseline revision")
  .option("--to <rev>", "compare revision (default: HEAD)")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((file: string, opts: { from: string; to?: string; json?: boolean }) => {
    const to = opts.to ?? "HEAD";
    const computed = computeMetrics(file, opts.from, to);
    if (!computed.ok) {
      console.error(computed.message);
      process.exit(1);
    }
    if (opts.json) {
      process.stdout.write(buildMetricsJson(computed.result) + "\n");
    } else {
      console.log(formatMetricsText(computed.result));
    }
  });

// `em query` (MIL-168): deterministic graph queries over the compiled model — scoped, token-
// cheap answers instead of a whole-model `em export`. Compiles every input file through the
// LIGHTER query sub-pipeline (query/pipeline.ts: parse -> normalize -> refs -> validate against
// an empty grid -> ModelIndex — no layout allocation, no DOT emission), same "refuse on compile
// errors" gate every JSON surface uses, then hands the built `QuerySystem` to whichever verb
// function ran (query/verbs.ts) — the exact same functions the MCP `query` tool calls (MCP
// parity, docs/mcp.md). `<files...>` variadic, multi-model, same as `em status`; refs in output
// are `<modelKey>:<sliceKey>/<kind>.<slug>`-qualified whenever more than one file is given (see
// query/system.ts's header for why), bare/unqualified otherwise.
function compileFilesForQuery(files: string[]): QuerySystem {
  const entries = files.map((file) => {
    const source = readFileOrExit(file);
    let compiled;
    try {
      compiled = compileForQuery(source, dirname(file));
    } catch (e) {
      if (e instanceof ParseError) {
        console.error(`parse error in ${file} ${e.message}`);
        process.exit(1);
      }
      if (e instanceof ModelLoadError) {
        console.error(e.message);
        process.exit(1);
      }
      throw e;
    }
    printDiagnosticsFor(file, compiled.diagnostics);
    if (hasErrors(compiled.diagnostics)) {
      console.error(`em query: not querying — "${file}" has errors — fix them first`);
      process.exit(1);
    }
    return { file, model: compiled.model, refs: compiled.refs, index: compiled.index };
  });
  const system = buildQuerySystem(entries);
  // MIL-193: a `duplicate-model-key` collision is attributed to the file that had to take the
  // `~n` suffix (its key is `refs[0]`), printed exactly like that file's own compile warnings.
  for (const d of system.diagnostics) {
    const owner = system.entries.find((e) => e.modelKey === d.refs?.[0]);
    printDiagnosticsFor(owner?.file ?? files.join(", "), [d]);
  }
  return system;
}

/** Runs one verb end to end: compile every file, call `fn`, then print — text by default,
 *  `--json` for `emit/queryJson.ts`'s versioned document. A verb-level error (bad/ambiguous ref,
 *  unknown invariant ID, ...) is `console.error` + exit 1; a legitimately empty result set still
 *  exits 0 (MIL-168's own contract — "an event with no consumers prints 'none' and exits 0"). */
function runQueryVerb<T>(
  files: string[],
  verb: string,
  args: Record<string, unknown>,
  json: boolean | undefined,
  fn: (system: QuerySystem) => VerbResult<T>,
  formatFn: (results: T[]) => string,
): void {
  const system = compileFilesForQuery(files);
  const result = fn(system);
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  if (json) process.stdout.write(buildQueryJson(verb, files, args, result.results) + "\n");
  else console.log(formatFn(result.results));
}

function parseDepthOpt(depth: string | undefined, verb: string): number | undefined {
  if (depth === undefined) return undefined;
  // Decimal digits only — `Number()` would also accept "1e1", "0x10", " 5", which are not what
  // a hop count looks like on a command line.
  if (!/^[1-9][0-9]*$/.test(depth)) {
    console.error(`em query ${verb}: --depth must be a positive integer`);
    process.exit(1);
  }
  return Number(depth);
}

const query = program.command("query").description("deterministic graph queries over the compiled model (MIL-168, see docs/cli.md)");

query
  .command("consumers")
  .description("views/reactions consuming an event, plus their slices")
  .argument("<files...>", "input .em files")
  .requiredOption("--event <ref-or-name>", "the event's export ref or display name")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { event: string; json?: boolean }) => {
    runQueryVerb(files, "consumers", { event: opts.event }, opts.json, (s) => queryConsumers(s, opts.event), formatConsumers);
  });

query
  .command("producers")
  .description("commands producing an event, plus their slices and ui triggers")
  .argument("<files...>", "input .em files")
  .requiredOption("--event <ref-or-name>", "the event's export ref or display name")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { event: string; json?: boolean }) => {
    runQueryVerb(files, "producers", { event: opts.event }, opts.json, (s) => queryProducers(s, opts.event), formatProducers);
  });

query
  .command("downstream")
  .description("transitive closure along legal edges from an element — impact analysis")
  .argument("<files...>", "input .em files")
  .requiredOption("--of <ref-or-name>", "the starting element's export ref or display name")
  .option("--depth <n>", "limit traversal to n hops (default: unlimited)")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { of: string; depth?: string; json?: boolean }) => {
    const depth = parseDepthOpt(opts.depth, "downstream");
    runQueryVerb(files, "downstream", { of: opts.of, depth: depth ?? null }, opts.json, (s) => queryDownstream(s, opts.of, depth), formatClosure);
  });

query
  .command("upstream")
  .description("transitive closure against legal-edge direction from an element")
  .argument("<files...>", "input .em files")
  .requiredOption("--of <ref-or-name>", "the starting element's export ref or display name")
  .option("--depth <n>", "limit traversal to n hops (default: unlimited)")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { of: string; depth?: string; json?: boolean }) => {
    const depth = parseDepthOpt(opts.depth, "upstream");
    runQueryVerb(files, "upstream", { of: opts.of, depth: depth ?? null }, opts.json, (s) => queryUpstream(s, opts.of, depth), formatClosure);
  });

query
  .command("slices")
  .description("filtered slice list — pattern/status/context/persona/tag filters AND-combine")
  .argument("<files...>", "input .em files")
  .option("--pattern <p>", "state-change | state-view | automation | translation | unclassified")
  .option("--status <s>", "the slice's joined doc status (draft, reviewed, ready-to-implement, implemented, ...)")
  .option("--context <c>", "match a slice with an event in this @Context")
  .option("--persona <p>", "match a slice with a ui in this @Persona")
  .option("--tag <t>", "match a slice with an event carrying this tag key")
  .option("--storyline <name>", "match a slice declared in this `storyline` block")
  .option("--repo <id>", "match a slice with an element placed in this repo id by the model's code-map.yaml (`self` = the model's own repository)")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { pattern?: string; status?: string; context?: string; persona?: string; tag?: string; storyline?: string; repo?: string; json?: boolean }) => {
    const filters = { pattern: opts.pattern, status: opts.status, context: opts.context, persona: opts.persona, tag: opts.tag, storyline: opts.storyline, ...(opts.repo === undefined ? {} : { repo: opts.repo }) };
    runQueryVerb(files, "slices", filters, opts.json, (s) => querySlices(s, filters), formatSlices);
  });

query
  .command("invariant")
  .description("declaring slice + doc facts for one INV-* id, and (with --tests) its test citations")
  .argument("<files...>", "input .em files")
  .requiredOption("--id <inv-id>", "the INV-* id to look up")
  .option("--tests <dir>", "directory to scan for test files citing this id")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { id: string; tests?: string; json?: boolean }) => {
    if (opts.tests) {
      if (!existsSync(opts.tests)) {
        console.error(`em query invariant: --tests directory not found: ${opts.tests}`);
        process.exit(1);
      }
      if (!statSync(opts.tests).isDirectory()) {
        console.error(`em query invariant: --tests is not a directory: ${opts.tests}`);
        process.exit(1);
      }
    }
    runQueryVerb(files, "invariant", { id: opts.id, tests: opts.tests ?? null }, opts.json, (s) => queryInvariant(s, opts.id, opts.tests), formatInvariant);
  });

query
  .command("field")
  .description("one field's facts on an element — type, tag/assigned markers, renamed-from chain")
  .argument("<files...>", "input .em files")
  .requiredOption("--of <element-ref>", "the element's export ref or display name")
  .requiredOption("--name <field>", "the field's name")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { of: string; name: string; json?: boolean }) => {
    runQueryVerb(files, "field", { of: opts.of, name: opts.name }, opts.json, (s) => queryField(s, opts.of, opts.name), formatField);
  });

query
  .command("path")
  .description("shortest path between two elements through the six legal connection types")
  .argument("<files...>", "input .em files")
  .requiredOption("--from <ref-or-name>", "the starting element's export ref or display name")
  .requiredOption("--to <ref-or-name>", "the ending element's export ref or display name")
  .option("--json", "print a JSON document instead of the text report")
  .action((files: string[], opts: { from: string; to: string; json?: boolean }) => {
    runQueryVerb(files, "path", { from: opts.from, to: opts.to }, opts.json, (s) => queryPath(s, opts.from, opts.to), formatPath);
  });

const engagement = program
  .command("engagement")
  .description(
    "a named chunk of the model built as one stack of slice PRs: its levelled build plan and its " +
      "in-flight Ledger (MIL-268, see docs/cli.md and docs/engagement-schema.md)",
  );

engagement
  .command("new")
  .description(
    "write <model dir>/engagements/<slug>.md — frontmatter (slices, parallel ceiling) plus the " +
      "generated Ledger table; selection by --slices, --context, --storyline, or --downstream-of (exactly one)",
  )
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug (kebab-case; the file name)")
  .option("--slices <keys>", "comma-separated slice export keys")
  .option("--context <name>", "every slice with an event in this context")
  .option("--storyline <name>", "every slice declared in this storyline block (resolved from the model)")
  .option("--downstream-of <ref>", "a slice key, element ref, or display name: it and everything downstream of it (loops-to excluded)")
  .option("--parallel <n>", "how many slices of one level may be in flight at once", "3")
  .option("--by <name>", "who created the engagement (createdBy)")
  .option("--tracking <key>", "an issue-tracker key or URL the slice PRs cite (a slice doc's own tracking: wins)")
  .option("--pr-title <template>", "PR title template for the slice PRs; {key} = tracking key, {slice} = slice name, {sliceKey} = slice key (default \"{key}: {slice}\", or \"{slice}\" without a key)")
  .option(
    "--context-doc <path>",
    "repo-relative path to a document implementers need beyond the slice doc — the constitution, an NFR doc, an ADR (repeatable; GH #455)",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .option("--force", "overwrite an existing engagement file with this slug")
  .action(
    (
      file: string,
      slug: string,
      opts: { slices?: string; context?: string; storyline?: string; downstreamOf?: string; parallel: string; by?: string; tracking?: string; prTitle?: string; contextDoc: string[]; force?: boolean },
    ) => {
      const fail = (m: string): never => {
        console.error(`em engagement new: ${m}`);
        process.exit(1);
      };
      const given = [opts.slices, opts.context, opts.storyline, opts.downstreamOf].filter((v) => v !== undefined).length;
      if (given !== 1) fail("pass exactly one of --slices, --context, --storyline, --downstream-of");
      const selector: Selector =
        opts.slices !== undefined
          ? { kind: "slices", keys: opts.slices.split(",").map((k) => k.trim()).filter((k) => k !== "") }
          : opts.context !== undefined
            ? { kind: "context", context: opts.context }
            : opts.storyline !== undefined
              ? { kind: "storyline", name: opts.storyline }
              : { kind: "downstream-of", ref: opts.downstreamOf! };
      const parallel = /^\d+$/.test(opts.parallel) ? Number(opts.parallel) : NaN;
      const { model, refs } = compileFile(file);
      const path = engagementPath(file, slug);
      const result = buildNewEngagement(
        { file, model, refs, baseDir: dirname(file) },
        { slug, selector, parallel, createdBy: opts.by ?? null, tracking: opts.tracking ?? null, prTitle: opts.prTitle ?? null, context: opts.contextDoc, created: localIsoDate() },
      );
      if (!result.ok) return fail(result.message);
      if (existsSync(path) && !opts.force) fail(`engagement "${slug}" already exists (${path}) — pass --force to overwrite`);
      if (result.warning) console.error(result.warning);
      if (opts.prTitle !== undefined && opts.prTitle.includes("{key}")) {
        const uidx = buildUnitIndex(model, refs, dirname(file));
        const keyless = result.units.filter((u) => effectiveTracking(uidx.docTracking.get(u) ?? null, opts.tracking?.trim() || null) === null);
        if (keyless.length > 0) {
          console.error(
            `em engagement new: --pr-title uses {key}; slices without a tracking key fall back to the default title "{slice}" (the slice name): ${keyless.join(", ")} — pass --tracking or set tracking: in the slice docs`,
          );
        }
      }
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, result.text);
      console.log(`wrote ${path} (${result.units.length} slice${result.units.length === 1 ? "" : "s"}: ${result.units.join(", ")})`);
    },
  );

/** GH #237: resolve a `<slice-key>` argument (export key, display name, or unique prefix —
 *  docs/cli.md "Slice keys") to the canonical export key, or print the resolver's error and exit 1. */
function resolveSliceOrExit(command: string, model: NormalizedModel, refs: RefsResult, input: string): string {
  const resolved = resolveSliceKey(model, refs, input);
  if (!resolved.ok) {
    console.error(`${command}: ${resolved.message}`);
    process.exit(1);
  }
  return resolved.key;
}

/** Compile `file` with the full `em validate` diagnostic set — what `engagement plan` needs for
 *  each slice's `--slice-ready` verdict (R34). */
function engagementModelInput(file: string): EngagementModelInput {
  const { model, refs, diagnostics, source, hashSource } = compileFile(file);
  const allDiagnostics = computeAllDiagnostics(file, model, refs, diagnostics, hashSource);
  return { file, model, refs, baseDir: dirname(file), contract: { file, source, diagnostics }, allDiagnostics };
}

engagement
  .command("plan")
  .description(
    "the engagement's build plan: dependency levels over model.edges (loops-to excluded), and per " +
      "slice its readiness, branch impl/<key>, base (always main — MIL-280), and any hold",
  )
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .option("--json", "print a JSON document instead of text (same document as the MCP engagement_plan tool)")
  .action((file: string, slug: string, opts: { json?: boolean }) => {
    const result = engagementPlanFor(engagementModelInput(file), slug);
    if (!result.ok) {
      console.error(`em engagement plan: ${result.message}`);
      process.exit(1);
    }
    process.stdout.write((opts.json ? buildEngagementPlanJson(result.plan) : formatEngagementPlanText(result.plan)) + "\n");
  });

engagement
  .command("foundation")
  .description(
    "GH #240: is the foundation PR (implement.md §8) actually in the code for the events this engagement's slices " +
      "emit and consume? A text scan of --code: an event is present when a file carries an identifier derived from " +
      "its name (OrderPlaced / order_placed / ORDER_PLACED / order-placed), its model fields and tag fields are then " +
      "looked for in those files. Per event: present | incomplete (missing-field / missing-tag, named) | missing-event " +
      "— so \"foundation absent\" and \"foundation incomplete\" are different reports. Exits 1 unless every event is " +
      "present. Proves the contract was written down, not that it type-checks",
  )
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .requiredOption("--code <dir>", "the target repository (or the directory the constitution's \"where a slice's code lives\" rule points at)")
  .option("--repo <id>", "the repo id --code is a checkout of (GH #598), for a model with a code map: only the events an element placed in that repository emits or reads are checked. Without it every event is checked")
  .option("--json", "print a JSON document instead of text (same document as the MCP engagement_foundation tool)")
  .action((file: string, slug: string, opts: { code: string; repo?: string; json?: boolean }) => {
    if (!existsSync(opts.code) || !statSync(opts.code).isDirectory()) {
      console.error(`em engagement foundation: --code ${opts.code} is not a directory`);
      process.exit(1);
    }
    const { model, refs } = compileFile(file);
    const members = engagementMembersFor({ file, model, refs, baseDir: dirname(file) }, slug);
    if (!members.ok) {
      console.error(`em engagement foundation: ${members.message}`);
      process.exit(1);
    }
    let inRepo: Parameters<typeof checkFoundation>[4];
    if (opts.repo !== undefined) {
      const filter = foundationRepoFilter(file, model, refs, opts.repo);
      if (!filter.ok) {
        console.error(`em engagement foundation: ${filter.message}`);
        process.exit(1);
      }
      inRepo = filter.inRepo;
    }
    const check = checkFoundation(model, members.members, members.idx, opts.code, inRepo);
    process.stdout.write((opts.json ? buildEngagementFoundationJson(file, slug, check) : formatFoundationText(slug, check)) + "\n");
    if (!check.ok) process.exitCode = 1;
  });

engagement
  .command("brief")
  .description(
    "GH #454: a deterministic, self-contained per-slice work brief for implementers em does not " +
      "control (a ticket-driven cloud agent) — the bound slice doc verbatim (or the model's own " +
      "elements when there is none), model context from the edge list, the public-contract " +
      "surface, a definition-of-done (bindings manifest skeleton + conform check + isolation + PR " +
      "title), and the engagement's context: documents. One brief per engagement slice unless " +
      "--slice narrows it",
  )
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .option("--slice <key>", "only this slice's brief (export key, display name, or unique prefix)")
  .option("--unit <repo>", "only the work units in this repo id (GH #538) — with --slice, exactly one unit's brief. For a model with a code map there is one brief per work unit (slice x repository)")
  .option("--inline-context", "embed each context document's full text instead of just its path")
  .option("--json", "print a JSON document instead of text (same document as the MCP engagement_brief tool)")
  .action((file: string, slug: string, opts: { slice?: string; unit?: string; inlineContext?: boolean; json?: boolean }) => {
    const { model, refs } = compileFile(file);
    // GH #237: an input that resolves to no slice goes through as typed, so the engagement's own
    // "is not in engagement" refusal (which names what the Ledger holds) still speaks.
    let sliceKey: string | null = null;
    if (opts.slice !== undefined) {
      const resolved = resolveSliceKey(model, refs, opts.slice);
      sliceKey = resolved.ok ? resolved.key : opts.slice;
    }
    const result = engagementBriefFor({ file, model, refs, baseDir: dirname(file) }, slug, { sliceKey, inlineContext: opts.inlineContext === true, unitRepo: opts.unit ?? null });
    if (!result.ok) {
      console.error(`em engagement brief: ${result.message}`);
      process.exit(1);
    }
    process.stdout.write((opts.json ? buildEngagementBriefJson(result.brief) : formatEngagementBriefText(result.brief)) + "\n");
  });

engagement
  .command("set")
  .description(
    "the only write path to the Ledger: set one slice's state (and optionally branch/base/pr); " +
      "idempotent; merged is terminal; --state held records a human hold. Or, on its own (no slice " +
      "key), --context-doc replaces the engagement-level context: list (GH #455)",
  )
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .argument("[key]", "slice export key (omit when using --context-doc alone)")
  .option("--state <state>", `one of: ${LEDGER_STATES.join(" | ")}`)
  .option("--branch <name>", "the slice's branch")
  .option("--base <name>", "the branch the slice's PR targets")
  .option("--pr <url>", "the slice's PR URL")
  .option("--unit <repo>", "record one work unit of the slice — the repo id of the unit (GH #537). Required for a slice whose code is in more than one repository; its own state then follows from its units")
  .option(
    "--context-doc <path>",
    "repo-relative path to a document implementers need beyond the slice doc (repeatable; replaces the whole engagement-level context: list; GH #455)",
    (value: string, previous: string[]) => [...previous, value],
    [] as string[],
  )
  .action((file: string, slug: string, key: string | undefined, opts: { state?: string; branch?: string; base?: string; pr?: string; unit?: string; contextDoc: string[] }) => {
    const fail = (m: string): never => {
      console.error(`em engagement set: ${m}`);
      process.exit(1);
    };
    const sliceFields = opts.state !== undefined || opts.branch !== undefined || opts.base !== undefined || opts.pr !== undefined;
    if (opts.contextDoc.length > 0) {
      if (key !== undefined || sliceFields) {
        return fail("--context-doc sets the engagement-level context: list on its own — pass it without a slice key or --state/--branch/--base/--pr");
      }
      const loaded = loadEngagement(file, slug);
      if (!loaded.ok) return fail(loaded.message);
      const result = applyEngagementSetContext(slug, loaded.text, loaded.file, opts.contextDoc);
      if (!result.ok) return fail(result.message);
      if (!result.changed) {
        console.log(`no change: context is already [${result.context.join(", ")}] (${loaded.path})`);
        return;
      }
      writeFileSync(loaded.path, result.text);
      console.log(`set context: ${result.context.length} path${result.context.length === 1 ? "" : "s"} (${loaded.path})`);
      return;
    }
    if (!key) return fail("a slice export key is required (or pass --context-doc to set the engagement-level context: list)");
    if (!opts.state) return fail("--state is required when setting a slice");
    const loaded = loadEngagement(file, slug);
    if (!loaded.ok) return fail(loaded.message);
    const { model, refs } = compileFile(file);
    // GH #237: an input that resolves to no slice goes through as typed, so the engagement's own
    // "is not in engagement" refusal (which names what the Ledger holds) still speaks.
    const resolved = resolveSliceKey(model, refs, key);
    if (resolved.ok) key = resolved.key;
    const result = applyEngagementSet({ file, model, refs, baseDir: dirname(file) }, slug, loaded.text, loaded.file, { key, state: opts.state, branch: opts.branch, base: opts.base, pr: opts.pr, unit: opts.unit });
    if (!result.ok) return fail(result.message);
    const unitOf = result.entry.units?.find((u) => u.repo === opts.unit);
    if (!result.changed) {
      console.log(`no change: ${unitOf ? `${key}@${unitOf.repo} is already ${unitOf.state}` : `${key} is already ${result.entry.state}`} (${loaded.path})`);
      return;
    }
    writeFileSync(loaded.path, result.text);
    // GH #587: count the units owed today; a record for a repository deferred since is not one.
    const owedNow = workUnitsOf({ file, model, refs }, buildUnitIndex(model, refs, dirname(file)), key)?.owed;
    const allUnits = result.entry.units ?? [];
    const owedUnits = owedNow && allUnits.some((x) => owedNow.includes(x.repo)) ? allUnits.filter((x) => owedNow.includes(x.repo)) : allUnits;
    console.log(unitOf ? `set ${key}@${unitOf.repo}: ${unitOf.state} — slice ${key}: ${result.entry.state}, ${owedUnits.filter((x) => x.state === "merged").length} of ${owedUnits.length} units merged (${loaded.path})` : `set ${key}: ${result.entry.state} (${loaded.path})`);
  });

engagement
  .command("status")
  .description("the Ledger joined with each slice doc's current status, plus whether the engagement is closable")
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .option("--json", "print a JSON document instead of text (same document as the MCP engagement_status tool)")
  .action((file: string, slug: string, opts: { json?: boolean }) => {
    const { model, refs } = compileFile(file);
    const result = engagementStatusFor({ file, model, refs, baseDir: dirname(file) }, slug);
    if (!result.ok) {
      console.error(`em engagement status: ${result.message}`);
      process.exit(1);
    }
    process.stdout.write((opts.json ? buildEngagementStatusJson(result.status) : formatEngagementStatusText(result.status)) + "\n");
  });

engagement
  .command("close")
  .description("set status: closed — refuses unless every slice is merged (recorded or inferred) or gap")
  .argument("<file>", "input .em file")
  .argument("<slug>", "engagement slug")
  .action((file: string, slug: string) => {
    const fail = (m: string): never => {
      console.error(`em engagement close: ${m}`);
      process.exit(1);
    };
    const { model, refs } = compileFile(file);
    const status = engagementStatusFor({ file, model, refs, baseDir: dirname(file) }, slug);
    if (!status.ok) return fail(status.message);
    const loaded = loadEngagement(file, slug);
    if (!loaded.ok) return fail(loaded.message);
    const result = applyEngagementClose(slug, loaded.text, status.status);
    if (!result.ok) return fail(result.message);
    if (!result.changed) {
      console.log(`no change: engagement "${slug}" is already closed (${loaded.path})`);
      return;
    }
    writeFileSync(loaded.path, result.text);
    console.log(`closed engagement "${slug}" (${loaded.path})`);
  });

const rosterCommand = program
  .command("roster")
  .description("the optional ratifier roster (em-policy.yaml's ratifiers:/reviewers:, GH #259/#493) -- who may sign slice docs");

rosterCommand
  .command("init")
  .description(
    "OPTIONAL (the git host decides who may approve): write em-policy.yaml beside the model, seeded from the names already recorded in the slice docs' " +
      "`ratifiedBy:`/`reviewedBy:` (whole-model entries; narrow them with `contexts:` by hand). Refuses " +
      "to overwrite an existing file unless --force; `em upgrade`'s grandfathered placeholder is not a name",
  )
  .argument("<file>", "input .em file")
  .option("--roster <path>", "write the roster here instead of <model dir>/em-policy.yaml")
  .option("--force", "overwrite an existing roster file")
  .action((file: string, opts: { roster?: string; force?: boolean }) => {
    const { model, refs, diagnostics } = compileFile(file);
    printDiagnostics(diagnostics);
    const target = opts.roster ?? join(dirname(file), POLICY_FILE);
    if (existsSync(target) && !opts.force) {
      console.error(`em roster init: ${target} already exists -- pass --force to overwrite it`);
      process.exit(1);
    }
    // A roster already governing this model from higher up would be shadowed by a nearer one.
    const governing = findRosterAbove(dirname(file));
    if (governing !== null && resolve(governing) !== resolve(target) && !opts.force) {
      console.error(`em roster init: ${governing} already governs this model -- writing ${target} would shadow it; pass --force to write it anyway`);
      process.exit(1);
    }
    const observed = observeSigners(model, refs, dirname(file));
    if (observed.ratifiers.length === 0 && observed.reviewers.length === 0) {
      const gfNone = grandfatheredNotice(observed.grandfathered);
      if (gfNone) console.log(gfNone);
      console.error("em roster init: no ratifiedBy/reviewedBy names found in the slice docs -- write the ratifiers: list in em-policy.yaml by hand (docs/slice-doc-schema.md#who-may-ratify)");
      process.exit(1);
    }
    writeFileSync(target, renderRoster(observed), "utf8");
    console.log(`wrote ${target} (${observed.ratifiers.length} ratifier(s), ${observed.reviewers.length} reviewer(s))`);
    const gf = grandfatheredNotice(observed.grandfathered);
    if (gf) console.log(gf);
  });

rosterCommand
  .command("check")
  .description(
    "check EVERY slice doc's recorded signers against the ratifier roster (GH #259) - `ratifiedBy` on " +
      "ready-to-implement and implemented docs, `reviewedBy` on any doc - the whole-model CI gate that " +
      "`--slice-ready <key>` (one ready slice) is not. Exit 1 on any violation or an invalid roster; no " +
      "roster file = nothing to check, exit 0. The `grandfathered ...` placeholder is exempt (counted)",
  )
  .argument("<file>", "input .em file")
  .option("--roster <path>", "roster to check against (default: the nearest em-policy.yaml (or legacy ratifiers.yaml) above the model)")
  .option("--json", "print a JSON document (per-doc results, diagnostics with refs); exit codes unchanged")
  .action((file: string, opts: { roster?: string; json?: boolean }) => {
    const { model, refs } = compileFile(file);
    const loaded = loadRoster(dirname(file), opts.roster, rosterContextFor(model, file));
    const report = checkRoster(model, refs, dirname(file), file, loaded);
    printDiagnostics(report.diagnostics);
    if (opts.json) {
      process.stdout.write(buildRosterCheckJson(file, report) + "\n");
    } else {
      for (const line of formatRosterCheck(report)) console.log(line);
    }
    if (!report.ok) process.exitCode = 1;
  });

const systemCommand = program
  .command("system")
  // `--json` exists on both `em system` and `em system codeowners`: parent options are only
  // recognized before the subcommand name, so the subcommand owns the one that follows it.
  .enablePositionalOptions()
  .description(
    "verify a system — every model's `consumes` refs resolved against the other models' `public` " +
      "events/views, the cross-model half of \"both ends of a flow\" (MIL-194/MIL-235, see docs/cli.md). " +
      "Reads system.yaml when given (or found in the directory), else discovers every *.em in the repo",
  )
  .argument(
    "[target]",
    "a system.yaml path, or a directory (its system.yaml if present, else discovery); default: the working directory",
  )
  // Same reasoning as `em validate`'s allowExcessArguments(false) (MIL-123): a second positional
  // would be silently dropped, and "one system per run" is the whole contract here.
  .allowExcessArguments(false)
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((target: string | undefined, opts: { json?: boolean }) => {
    const shown = target ?? ".";
    const loaded = loadSystem(shown);
    if (!loaded.ok) {
      // Same refusal posture as `em export`/`em status`: a manifest that can't be parsed, or a
      // source that can't be read/compiled, is not a system to verify — no document, exit 1.
      printSystemDiagnostics(loaded.diagnostics);
      console.error(`em system: not verifying — ${shown} could not be loaded; fix the above first`);
      process.exit(1);
    }
    const report = verifySystem(loaded.manifest, loaded.models, loaded.manifestPath, loaded.diagnostics, { producerCommit: gitProducerCommit() });
    if (opts.json) {
      // `em validate --json`'s convention: diagnostics still go to stderr in the human format,
      // the document (which carries the same diagnostics) to stdout; exit code unchanged.
      printSystemDiagnostics(report.diagnostics);
      process.stdout.write(buildSystemJson(loaded, report) + "\n");
    } else {
      const verified = report.seams.filter((s) => s.status === "verified").length;
      const failing = report.seams.length - verified;
      const label = report.name === null ? "system" : `system "${report.name}"`;
      const via = loaded.discovery ? ` (discovered under ${loaded.discovery.root} — no ${SYSTEM_MANIFEST_FILE})` : "";
      console.log(
        `${label}: ${report.models.length} model${report.models.length === 1 ? "" : "s"}, ` +
          `${report.seams.length} seam${report.seams.length === 1 ? "" : "s"} (${verified} verified, ${failing} failing)${via}`,
      );
      printSystemDiagnostics(report.diagnostics);
      if (report.diagnostics.length === 0) console.log("ok — no issues");
    }
    // Set the code rather than process.exit(): same rationale as em diff/em ledger — stdout to
    // a pipe (a --json document) shouldn't risk truncation.
    if (hasErrors(report.diagnostics)) process.exitCode = 1;
  });

systemCommand
  .command("codeowners")
  .description(
    "generate (or --check) the managed CODEOWNERS block that routes review: each model's team on its " +
      "design directory, and every team that `consumes` a model's public surface on that model's " +
      "contract file (MIL-234, see docs/ci.md and docs/cli.md)",
  )
  .argument("[target]", "a system.yaml path, or a directory (its system.yaml if present, else discovery); default: the working directory")
  .allowExcessArguments(false)
  .option("-o, --output <path>", "the CODEOWNERS file to splice into (default: the first of CODEOWNERS, .github/CODEOWNERS, docs/CODEOWNERS that exists, else CODEOWNERS at the repo root)")
  .option("--check", "verify the committed file already carries the generated block; never writes, exit 1 on drift (CI)")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((target: string | undefined, opts: { output?: string; check?: boolean; json?: boolean }) => {
    const shown = target ?? ".";
    const result = runCodeowners(shown, { output: opts.output, write: !opts.check });
    if (!result.ok) {
      console.error(`em system codeowners: ${result.message}`);
      process.exitCode = 1;
      return;
    }
    for (const note of result.plan.notes) console.error(`note: ${note}`);
    if (opts.json) {
      process.stdout.write(buildCodeownersJson(result.file, result.plan.entries, result.status) + "\n");
    } else if (opts.check) {
      const hint = `run \`em system codeowners${target ? ` ${target}` : ""}${opts.output ? ` -o ${opts.output}` : ""}\` and commit the result`;
      if (result.status === "ok") console.log(`ok: ${result.file} carries the generated block`);
      else if (result.status === "missing") console.log(`missing: ${result.file} does not exist — ${hint}`);
      else if (result.status === "no-markers") console.log(`no-markers: ${result.file} has no GENERATED:em-codeowners block — ${hint}`);
      else console.log(`stale: ${result.file} differs from the generated block — ${hint}`);
    } else {
      const verb = result.status === "created" ? "installed" : result.status === "updated" ? "updated" : "already up to date:";
      console.log(`${verb} ${result.file} (${result.plan.entries.length} entr${result.plan.entries.length === 1 ? "y" : "ies"})`);
    }
    // --check never writes and fails on anything but ok (same vocabulary as `em ci init --check`).
    if (opts.check && result.status !== "ok") process.exitCode = 1;
  });

const scopeCommand = systemCommand
  .command("scope")
  .description(
    "check a change set against the seams (MIL-240): fail only when it alters a producer's public surface " +
      "(or contract file) AND a consuming model's design dir together (`seam-crossing`); warn on other " +
      "multi-model change sets. Files changed only by `Em-Upgrade:` commits are exempt. There is no " +
      "override - review on the contract file is the gate (see docs/cli.md, docs/ci.md)",
  )
  .argument("[target]", "a system.yaml path, or a directory (its system.yaml if present, else discovery); default: the working directory")
  .allowExcessArguments(false)
  .option("--base <rev>", "the change set committed since <rev> (merge-base form, <rev>...HEAD); CI passes the PR base")
  .option("--staged", "also (or only) check what is staged right now; never exempted")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .action((target: string | undefined, opts: { base?: string; staged?: boolean; json?: boolean }) => {
    const shown = target ?? ".";
    const run = runSystemScope(shown, { base: opts.base, staged: opts.staged });
    if (!run.ok) {
      printSystemDiagnostics(run.diagnostics);
      console.error(run.message);
      process.exit(1);
    }
    const { facts, report } = run;
    // `--json` is also an option of the parent `system` command, which swallows it before this
    // subcommand sees it: read the merged options.
    const json = scopeCommand.optsWithGlobals().json === true;
    const printFindings = () => {
      for (const d of report.diagnostics) {
        const line = `${d.file}: ${d.severity} [${d.code}] ${d.message}`;
        if (d.severity === "error") console.error(line);
        else console.warn(line);
      }
    };
    if (json) {
      printFindings();
      process.stdout.write(buildScopeJson(facts, report) + "\n");
    } else {
      const range = [facts.base !== null ? `since ${facts.base}` : null, facts.staged ? "staged" : null].filter(Boolean).join(" + ");
      console.log(
        `scope ${range}: ${facts.changedPaths.length} changed path${facts.changedPaths.length === 1 ? "" : "s"}, ` +
          `${report.touched.length} model${report.touched.length === 1 ? "" : "s"} touched` +
          (facts.exemptPaths.length > 0 ? `, ${facts.exemptPaths.length} exempt (Em-Upgrade)` : ""),
      );
      printFindings();
      if (report.diagnostics.length === 0) console.log("ok - no issues");
    }
    if (report.crossings > 0) process.exitCode = 1;
  });

// Shared by install/sync/check: the `.claude/skills/` root bundled with whatever em package is
// actually running (works whether em was installed from npm or run from a checkout, and
// regardless of a symlinked global install — see pkgDir's own resolution above for
// PKG_VERSION) and the `.claude/skills/` root a consumer repo vendors it into. The em skill
// itself lives under several named directories inside this root (MIL-157, src/cli/skillDirs.ts)
// rather than being this whole root's only occupant — install/sync/check only ever touch those
// named directories, never the root wholesale, so an unrelated skill already vendored alongside
// em's is never at risk.
function packagedSkillsRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "skills");
}
// GH #412: the consumer side is `.claude/skills/` + `.claude/agents/` by default, `--skills-dir` /
// `--agents-dir` when given, or `.agents/skills/` (+ `.agents/agents/`) when that neutral folder
// exists and `.claude/skills/` does not — see resolveVendoredDirs (src/cli/skillDirs.ts).
// MIL-269 (R32): the four em sub-agent definitions live in the agents dir, a directory shared
// with the consumer's own agents - install/sync/check only ever handle the fixed EM_AGENT_FILES.
function packagedAgentsRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "agents");
}
interface SkillDirOpts {
  skillsDir?: string;
  agentsDir?: string;
}
function vendoredDirs(repoRoot: string, opts: SkillDirOpts): VendoredDirs {
  const dirs = resolveVendoredDirs(repoRoot, opts);
  if (dirs.detected) console.log(`using ${relative(resolve(repoRoot), dirs.skillsRoot)}/ (no .claude/skills/ here; pass --skills-dir to choose)`);
  return dirs;
}
const SKILLS_DIR_HELP =
  "where the vendored skill bundle lives, relative to the repo root (default .claude/skills; " +
  ".agents/skills when that exists and .claude/skills does not — GH #412)";
const AGENTS_DIR_HELP =
  "where the four em sub-agent definitions live, relative to the repo root (default .claude/agents, " +
  "or .agents/agents beside an .agents/skills bundle — GH #412)";

program
  .command("contract")
  .description(
    "print the packaged implementation contract (reference/implement.md) to stdout — the " +
      "agent-neutral discovery path for any agent that can run a shell, not just Claude Code " +
      "(MIL-129); see docs/cli.md",
  )
  .action(() => {
    process.stdout.write(readContract(join(packagedSkillsRoot(), "event-modeling-implement")));
  });

program
  .command("mcp")
  .description(
    "start an MCP (Model Context Protocol) server over stdio (MIL-21) — a structured, agent-" +
      "facing alternative to shelling out to `em`; every tool mirrors a CLI `--json` surface " +
      "byte-for-byte. docs/mcp.md isn't vendored into the skill bundle — for the handshake and " +
      "the full, current tool table (the list changes as commands gain MCP parity, so it's not " +
      "repeated here — MIL-187) see https://github.com/milehimikey/em/blob/main/docs/mcp.md. " +
      "Equivalent to running the `em-mcp` bin directly",
  )
  .action(async () => {
    // A 3-line wrapper only, for discoverability — the server itself (src/mcp/) never imports
    // this file or commander, matching the ticket's "outside the CLI core" constraint. The
    // `em-mcp` bin (package.json) starts the identical server the same way.
    await createMcpServer().connect(new StdioServerTransport());
  });

/** One line reporting what `syncAgentsMd` did, shared by `skill install`/`skill sync` so both
 *  commands describe the AGENTS.md write in the same words. */
function agentsMdMessage(result: AgentsMdResult): string {
  if (result.created) return `created ${result.path} with the agent-contract section (MIL-129)`;
  if (result.wrote) return `updated the agent-contract section in ${result.path}`;
  return `${result.path} already has an up-to-date agent-contract section`;
}

/** MIL-231: `em skill install`/`sync` keep working but the vendored bundle is deprecated in favour of
 *  the em plugin. One stderr line naming the two-command install; the exit code is untouched. */
function warnVendoredDeprecated(): void {
  console.error(
    `warn: the vendored skill bundle is deprecated since em 1.14 — install the em plugin instead: ${pluginInstallCommands(PKG_VERSION).join(" && ")}`,
  );
}

const skill = program
  .command("skill")
  .description("manage Claude Code skills bundled with em");

// MIL-269: reconcile the four `.claude/agents/em-*.md` files (create the directory if absent);
// byte-exact restore, never touches any other file there.
function installAgentFiles(vendored: string): void {
  const packaged = packagedAgentsRoot();
  const plan = planAgentSync(packaged, vendored, EM_AGENT_FILES);
  if (plan.changes.length === 0) return;
  applySkillSync(plan, packaged, vendored);
  for (const c of plan.changes) console.log(`${c.kind}: agents/${c.relPath}`);
  console.log(`installed em sub-agent definitions → ${vendored} (${plan.changes.length} file(s))`);
}

skill
  .command("install")
  .description(
    "copy the event-modeling skill bundle into .claude/skills/ (event-modeling, event-modeling-" +
      "discover/-design/-implement/-conform/-review, event-modeling-shared); across a structural " +
      "bundle change (e.g. the MIL-157 split of the old single event-modeling/ directory into " +
      "this six-directory bundle), `em skill sync` is the migration path — --force now performs " +
      "the same reconcile (MIL-180)",
  )
  .option(
    "-f, --force",
    "overwrite an existing installation, reconciling added/updated/removed files within the " +
      "bundle's own managed directories the same way `em skill sync` does — never touching an " +
      "unrelated sibling skill (MIL-180)",
  )
  .option(
    "--no-agents-md",
    "skip writing/updating the AGENTS.md agent-contract section (on by default, MIL-129)",
  )
  .option("--skills-dir <dir>", SKILLS_DIR_HELP)
  .option("--agents-dir <dir>", AGENTS_DIR_HELP)
  .action(async (opts: { force?: boolean; agentsMd?: boolean } & SkillDirOpts) => {
    warnVendoredDeprecated();
    const srcRoot = packagedSkillsRoot();
    const dirs = vendoredDirs(process.cwd(), opts);
    const destRoot = dirs.skillsRoot;
    const anchor = join(destRoot, EM_SKILL_ANCHOR_DIR);

    if (existsSync(anchor) && !opts.force) {
      console.log(`skill already installed at ${anchor}`);
      console.log("re-run with --force to overwrite");
    } else if (existsSync(anchor)) {
      // --force on an existing installation (MIL-180): reconcile via the same plan/apply
      // `em skill sync` uses instead of a raw recursive copy, so a file that no longer exists
      // in the packaged bundle (e.g. left behind by the MIL-157 6-directory split) is removed
      // from the vendored copy too. Scoped to EM_ALL_SKILL_BUNDLE_DIRS only, exactly like sync
      // — an unrelated sibling skill under .claude/skills/ is never walked, never touched.
      await mkdir(destRoot, { recursive: true });
      const bundlePlan = planSkillSyncBundle(srcRoot, destRoot, EM_ALL_SKILL_BUNDLE_DIRS);
      const totalChanges = bundlePlan.reduce((n, { plan }) => n + plan.changes.length, 0);
      const totalUnchanged = bundlePlan.reduce((n, { plan }) => n + plan.unchangedCount, 0);
      const removedCount = bundlePlan.reduce(
        (n, { plan }) => n + plan.changes.filter((c) => c.kind === "removed").length,
        0,
      );
      applySkillSyncBundle(bundlePlan, srcRoot, destRoot);
      for (const { dirName, plan } of bundlePlan) {
        for (const c of plan.changes) console.log(`${c.kind}: ${dirName}/${c.relPath}`);
      }
      if (totalChanges === 0) {
        console.log(`installed event-modeling skill bundle → ${destRoot} — already up to date (${totalUnchanged} file(s))`);
      } else {
        console.log(
          `installed event-modeling skill bundle → ${destRoot} — ${totalChanges} file(s) changed ` +
            `(${removedCount} removed), ${totalUnchanged} unchanged`,
        );
      }
      console.log("in Claude Code, run /event-modeling to start a guided session");
      installAgentFiles(dirs.agentsRoot);
    } else {
      await mkdir(destRoot, { recursive: true });
      for (const name of EM_ALL_SKILL_BUNDLE_DIRS) {
        await cp(join(srcRoot, name), join(destRoot, name), { recursive: true });
      }
      console.log(`installed event-modeling skill bundle → ${destRoot}`);
      console.log("in Claude Code, run /event-modeling to start a guided session");
      installAgentFiles(dirs.agentsRoot);
    }

    if (opts.agentsMd !== false) {
      console.log(agentsMdMessage(syncAgentsMd(process.cwd())));
    }
  });

skill
  .command("sync")
  .description(
    "update the vendored .claude/skills/ event-modeling skill bundle in [path] to match the " +
      "installed em package (overwrites unconditionally; local edits are never merged, MIL-93)",
  )
  .argument("[path]", "consumer repo root", ".")
  .option(
    "--no-agents-md",
    "skip writing/updating the AGENTS.md agent-contract section (on by default, MIL-129)",
  )
  .option("--skills-dir <dir>", SKILLS_DIR_HELP)
  .option("--agents-dir <dir>", AGENTS_DIR_HELP)
  .action(async (path: string, opts: { agentsMd?: boolean } & SkillDirOpts) => {
    warnVendoredDeprecated();
    const packagedRoot = packagedSkillsRoot();
    const dirs = vendoredDirs(path, opts);
    const vendoredRoot = dirs.skillsRoot;

    const bundlePlan = planSkillSyncBundle(packagedRoot, vendoredRoot, EM_ALL_SKILL_BUNDLE_DIRS);
    const skillChanges = bundlePlan.reduce((n, { plan }) => n + plan.changes.length, 0);
    // MIL-269 (R32): the fixed agent-file list, never the shared .claude/agents/ directory as a whole.
    const packagedAgents = packagedAgentsRoot();
    const vendoredAgents = dirs.agentsRoot;
    const agentPlan = planAgentSync(packagedAgents, vendoredAgents, EM_AGENT_FILES);
    const totalChanges = skillChanges + agentPlan.changes.length;
    const totalUnchanged = bundlePlan.reduce((n, { plan }) => n + plan.unchangedCount, 0) + agentPlan.unchangedCount;

    if (totalChanges === 0) {
      console.log(`up to date — ${vendoredRoot} already matches the installed skill bundle (${totalUnchanged} file(s))`);
    } else {
      applySkillSyncBundle(bundlePlan, packagedRoot, vendoredRoot);
      applySkillSync(agentPlan, packagedAgents, vendoredAgents);
      for (const { dirName, plan } of bundlePlan) {
        for (const c of plan.changes) console.log(`${c.kind}: ${dirName}/${c.relPath}`);
      }
      for (const c of agentPlan.changes) console.log(`${c.kind}: agents/${c.relPath}`);
      console.log(`synced ${vendoredRoot} — ${totalChanges} file(s) changed, ${totalUnchanged} unchanged`);
    }

    if (opts.agentsMd !== false) {
      console.log(agentsMdMessage(syncAgentsMd(resolve(path))));
    }
  });

skill
  .command("check")
  .description(
    "check [path]'s em skills for drift against the installed em package: the em Claude Code plugin's " +
      "pin (settings + this machine's marketplace registry) when the repo declares it, and the vendored " +
      ".claude/skills/ bundle when present; exits non-zero on any mismatch (CI-ready, MIL-93, MIL-231)",
  )
  .argument("[path]", "consumer repo root", ".")
  .option("--json", "print a JSON document instead of the text report (see docs/cli.md)")
  .option(
    "--ci",
    "also fail (exit 1) when the declared plugin is not registered on this machine (implied by CI=true in the environment); " +
      "without it that finding prints the install commands on stderr and exits 0",
  )
  .option("--skills-dir <dir>", SKILLS_DIR_HELP)
  .option("--agents-dir <dir>", AGENTS_DIR_HELP)
  .action((path: string, opts: { json?: boolean; ci?: boolean } & SkillDirOpts) => {
    const packagedRoot = packagedSkillsRoot();
    // Detection is silent here: a check prints findings and one verdict line, nothing else.
    const dirs = resolveVendoredDirs(path, opts);
    const vendoredRoot = dirs.skillsRoot;
    const ciMode = !!opts.ci || process.env.CI === "true";

    // MIL-231: the plugin signal (a pinned marketplace in .claude/settings*.json) sits beside the
    // vendored signal (the anchor directory). Plugin only -> only the plugin is checked; vendored
    // only -> exactly the pre-1.14 behavior; both -> both; neither -> skill-check-not-installed.
    const pluginCheck = checkPlugin(resolve(path), PKG_VERSION, claudePluginsDir());
    const vendoredPresent = existsSync(join(vendoredRoot, EM_SKILL_ANCHOR_DIR));
    const vendored =
      pluginCheck && !vendoredPresent
        ? { findings: [], ok: true }
        : checkSkillSyncBundle(packagedRoot, vendoredRoot, PKG_VERSION, EM_SKILL_DIR_NAMES, EM_SHARED_DIR_NAMES);
    // MIL-269 (R32): the four agent files, only when the vendored bundle is present (a plugin-only
    // repo ships them via the plugin); checked by fixed name, never the shared directory.
    const agents = vendoredPresent
      ? checkAgentFiles(packagedAgentsRoot(), dirs.agentsRoot, EM_AGENT_FILES)
      : { findings: [], ok: true };
    // GH #298: the mise.toml pin of the em CLI, when one is declared (a repo without it is unchanged).
    const miseCheck = checkMisePin(resolve(path), PKG_VERSION, pluginCheck?.plugin ?? null);
    // GH #223: the `.em-version` pin, when one is found. It is held to the same version as the mise
    // pin, so a repo carrying both files is only clean when they agree.
    const versionPinCheck = checkVersionPin(resolve(path), PKG_VERSION, pluginCheck?.plugin ?? null);
    const findings = [
      ...vendored.findings,
      ...agents.findings,
      ...(pluginCheck?.findings ?? []),
      ...(miseCheck?.finding ? [miseCheck.finding] : []),
      ...(versionPinCheck?.finding ? [versionPinCheck.finding] : []),
    ];
    const failing = findings.filter((f) => f.code !== "plugin-not-installed-locally" || ciMode);
    const ok = failing.length === 0;
    const result = { findings, ok };

    if (opts.json) {
      process.stdout.write(buildSkillCheckJson(result, vendoredRoot, PKG_VERSION, pluginCheck?.plugin ?? null) + "\n");
    } else {
      for (const f of findings) {
        if (f.code === "plugin-not-installed-locally" && !ciMode) console.error(f.message);
        else console.log(f.message);
      }
      if (!ok) console.log(`${failing.length} mismatch(es)`);
      else {
        if (!pluginCheck || vendoredPresent) console.log(`ok — vendored skill matches em ${PKG_VERSION}`);
        if (pluginCheck) {
          const unregistered = findings.some((f) => f.code === "plugin-not-installed-locally");
          console.log(
            `ok — em plugin ${pluginCheck.plugin.name} (${pluginCheck.plugin.ref}) matches em ${PKG_VERSION}` +
              (unregistered ? " (not registered on this machine - see the install commands on stderr)" : ""),
          );
        }
        if (miseCheck) console.log(`ok — mise pin (${miseCheck.pin.version}) matches`);
        if (versionPinCheck) console.log(`ok — .em-version pin (${versionPinCheck.pin.version}) matches`);
      }
    }

    // MIL-219 ruling A: `em skill check` also warns when [path]'s own state file records an
    // `Em version:` behind the installed em — best-effort (no state file, or an unparseable
    // one, is silently skipped; that's `em upgrade`'s own hard-incompatibility case to report,
    // not this command's). Always stderr, independent of --json/exit code — advisory only, and
    // this command's own exit code stays about skill-bundle drift, never about this.
    const loaded = loadStateFile(resolve(path));
    if (loaded.ok) {
      const parsed = parseState(loaded.text);
      if (parsed.ok && isOlder(parsed.state.emVersion, PKG_VERSION)) {
        console.error(`warn: recorded Em version (${parsed.state.emVersion}) is behind installed em (${PKG_VERSION}) — run \`em upgrade\``);
      }
    }

    // Set the code rather than process.exit(): same rationale as em ledger/em diff — stdout to
    // a pipe (a --json document) shouldn't risk truncation.
    if (!ok) process.exitCode = 1;
  });

/**
 * GH #615: `em ci init <model or system> --for-repo <id>` - the bindings workflow of one code
 * repository, written into that repository's checkout (or `--out`). Run from the model's
 * repository: the models, `system.yaml` and the model repository's `origin` are all read there.
 */
function ciInitForRepo(target: string, repoId: string, opts: { force?: boolean; check?: boolean; out?: string; modelRemote?: string }): void {
  const fail = (message: string): never => {
    console.error(`em ci init: ${message}`);
    process.exit(1);
  };
  const unsafe = findUnsafeCiInitArg(target) ?? (opts.modelRemote !== undefined ? findUnsafeCiInitArg(opts.modelRemote) : null);
  if (unsafe) fail(`argument must not contain '"', '\`', '$', or a newline (breaks the generated workflow's shell steps): ${unsafe}`);
  if (!isRepoId(repoId)) fail(`--for-repo ${repoId}: not a repo id (letters, digits, \`.\`, \`_\` or \`-\`)`);

  const isDir = existsSync(target) && statSync(target).isDirectory();
  const manifestForm = isDir || /\.ya?ml$/i.test(target);
  const startDir = resolve(isDir ? target : dirname(target));
  const modelRepoRoot = findRepoRoot(startDir) ?? process.cwd();
  let modelFiles: string[];
  if (manifestForm) {
    const loaded = ciModelsFromManifest(target, modelRepoRoot);
    if (!loaded.ok) return fail(loaded.message);
    modelFiles = loaded.models.map((m) => resolve(modelRepoRoot, m.path));
  } else {
    modelFiles = [resolve(target)];
  }

  const plan = codeRepoBindingsPlan(modelFiles, repoId);
  if (!plan.ok) return fail(plan.message);
  const models = plan.modelFiles.map((f) => relative(modelRepoRoot, f).split(sep).join("/"));
  for (const m of models) {
    if (m === "" || m.startsWith("..") || isAbsolute(m)) fail(`${m} is outside the model's repository (${modelRepoRoot})`);
    if (findUnsafeCiInitArg(m)) fail(`model path must not contain '"', '\`', '$', or a newline: ${m}`);
  }
  const badRoot = (plan.roots ?? []).find((r) => /["\n]/.test(r));
  if (badRoot !== undefined) fail(`the code map root ${JSON.stringify(badRoot)} cannot be written as a workflow path filter`);

  // The model repository's own remote is not in system.yaml: it is this checkout's `origin`.
  let modelRemote = opts.modelRemote?.trim() ?? "";
  if (modelRemote === "") {
    const origin = realGit(["-C", modelRepoRoot, "remote", "get-url", "origin"]);
    modelRemote = origin.status === 0 ? origin.stdout.trim() : "";
    if (modelRemote === "" || findUnsafeCiInitArg(modelRemote)) {
      fail(`cannot read the remote of the model's repository (${modelRepoRoot} has no usable \`origin\`) - pass --model-remote <remote>`);
    }
  }

  let path: string;
  if (opts.out !== undefined) {
    path = resolve(opts.out);
  } else {
    const found = resolveRepos({ startDir, repos: [{ id: repoId, remote: plan.remote }] }).resolutions.find((r) => r.id === repoId);
    if (!found || found.status === "missing" || found.path === null) {
      return fail(
        `repo "${repoId}" has no checkout here${found?.path ? ` (looked at ${found.path})` : ""} - check it out beside the model's repository, map it in ${REPOS_LOCAL_FILE} (\`em repos check\`), or pass --out <path> and copy the file in`,
      );
    }
    path = bindingsWorkflowPath(found.path);
  }

  const workflow: CodeRepoWorkflow = { repoId, modelRemote, models, roots: plan.roots };
  const again = `em ci init ${target} --for-repo ${repoId}`;
  if (!isGithubRemote(modelRemote)) console.error(`warn: em ci init: ${modelRemoteWarning(modelRemote, path)}`);

  // A block generated for another repository is not this one gone stale.
  const otherRepo = existsSync(path) ? /--only-repo "([^"]+)"/.exec(readFileSync(path, "utf8"))?.[1] : undefined;
  const forOther = otherRepo !== undefined && otherRepo !== repoId;
  const generated = buildBindingsWorkflowFile(target, workflow, PKG_VERSION);
  let status = planCiFile(path, generated, bindingsManagedBody(workflow), BINDINGS_WORKFLOW_MARKER, !!opts.force, true);
  // --force over another repository's file replaces all of it: its header and path filter are
  // that repository's too.
  if (forOther && opts.force) status = { kind: "would-replace", content: generated };

  if (opts.check) {
    let drift = true;
    if (forOther) console.log(`different repository: ${path} was generated for repo "${otherRepo}", not "${repoId}"`);
    else if (status.kind === "other-models" || status.kind === "replace-models") console.log(`different models: ${describeOtherModels(path, status)}`);
    else if (status.kind === "create") console.log(`missing: ${path} — run \`${again}\` to create it`);
    else if (status.kind === "missing-markers" || status.kind === "would-replace") console.log(`can't verify: ${path} exists without GENERATED markers (re-run with --force to replace it)`);
    else if (status.kind === "stale") console.log(`stale: ${path} — run \`${again}\` and commit the result in ${repoId}`);
    else {
      console.log(`ok: ${path}`);
      drift = false;
    }
    console.log(drift ? "em ci init --check: drift found" : "ok — the workflow file matches the current preset");
    if (drift) process.exitCode = 1;
    return;
  }

  if (forOther && !opts.force) return fail(`${path} was generated for repo "${otherRepo}", not "${repoId}" - re-run with --force to replace it`);
  if (status.kind === "other-models") return fail(describeOtherModels(path, status));
  if (status.kind !== "missing-markers" && status.kind !== "ok") mkdirSync(dirname(path), { recursive: true });
  applyCiFile(path, status);
  if (status.kind === "replace-models") console.log(`replaced ${path} (--force; was generated for ${status.previous.join(", ")})`);
  else if (status.kind === "create") console.log(`installed ${path}`);
  else if (status.kind === "stale") console.log(`updated ${path}`);
  else if (status.kind === "would-replace") console.log(`replaced ${path} (--force)`);
  else if (status.kind === "missing-markers") console.log(`${path} already exists — re-run with --force to overwrite`);
  else console.log(`${path} already up to date`);
  if (status.kind === "create" || status.kind === "would-replace") {
    console.log(`commit it in ${repoId}. A private model repository needs the Actions secret EM_REPOS_TOKEN there (docs/ci.md#the-token-that-reads-the-models-repository)`);
  }
}

const ci = program.command("ci").description("scaffold/check the CI enforcement preset (MIL-166, see docs/ci.md)");

ci.command("init")
  .description(
    "install .github/workflows/em-ci.yml (PR gates: em validate, em slice index --check, em " +
      "coverage --strict, em ledger, em skill check, em glossary --fail-on-conflicts, plus a " +
      "push-triggered status-badge rebuild) and em-conform.yml (scheduled, advisory-only " +
      "conformance cadence) — same install discipline as `em skill install`: marker-delimited, " +
      "idempotent, --check for CI self-verification (MIL-166, see docs/ci.md). Give it a " +
      "system.yaml (or its directory) instead of a model to cover every model in the system: one " +
      "workflow, per-model jobs, a conform matrix (MIL-233). When the model's code is in other " +
      "repositories (system.yaml `repos:` and a code map), the conformance job also checks out each " +
      "repository the code map resolves to, read with secrets.EM_REPOS_TOKEN or the default token (GH #616). " +
      "With --for-repo <id> it writes one other file instead: .github/workflows/em-bindings.yml in the checkout of " +
      "that code repository, a job that checks the model's repository out beside it and runs `em conform bindings " +
      "check --only-repo <id>` at the em version the model's repository pins in .em-version (GH #615)",
  )
  .argument("<model>", "anchor .em file the coverage/ledger/slice-index/status steps point at, or a system.yaml (or a directory holding one) to cover every model in it")
  .option("--tests <dir>", "test directory the coverage/status steps scan for INV-* citations", "test")
  .option("-f, --force", "replace an existing workflow file that has no GENERATED markers, or a managed block generated for a different set of models")
  .option("--check", "verify both files match the current preset; exit non-zero on drift without writing (CI)")
  .option(
    "--for-repo <id>",
    "generate the workflow of one code repository instead (a repo id under `repos:` in system.yaml): .github/workflows/em-bindings.yml in that repository's checkout. Run from the model's repository. Refuses an unknown or deferred id",
  )
  .option("--out <path>", "with --for-repo: write the workflow to this file instead of .github/workflows/em-bindings.yml in the repository's resolved checkout")
  .option("--model-remote <remote>", "with --for-repo: the remote of the model's repository, for its checkout step (default: the model repository's `origin`)")
  .action((model: string, opts: { tests: string; force?: boolean; check?: boolean; forRepo?: string; out?: string; modelRemote?: string }) => {
    if (opts.forRepo === undefined && (opts.out !== undefined || opts.modelRemote !== undefined)) {
      console.error(`em ci init: ${opts.out !== undefined ? "--out" : "--model-remote"} is only for --for-repo <id>`);
      process.exit(1);
    }
    if (opts.forRepo !== undefined) {
      ciInitForRepo(model, opts.forRepo, opts);
      return;
    }
    const unsafe = findUnsafeCiInitArg(model) ?? findUnsafeCiInitArg(opts.tests);
    if (unsafe) {
      console.error(
        `em ci init: argument must not contain '"', '\`', '$', or a newline (breaks the ` +
          `generated workflow's shell steps): ${unsafe}`,
      );
      process.exit(1);
    }

    const repoRoot = process.cwd();
    const ciPath = ciWorkflowPath(repoRoot);
    const conformPath = conformWorkflowPath(repoRoot);
    // MIL-231: a repo that declares the em plugin gets a conform workflow that installs the plugin
    // and runs /em:conform; any other repo keeps the vendored install lines.
    const usePlugin = detectPlugin(repoRoot) !== null;

    // MIL-233: a system manifest (a .yaml/.yml file, or a directory) covers every model in it;
    // anything else is the single-model form, unchanged.
    const isDir = existsSync(model) && statSync(model).isDirectory();
    const manifestForm = isDir || /\.ya?ml$/i.test(model);
    // GH #616: the conformance job also checks out every repository the code map resolves to.
    // `[]` for a project with no `repos:` or no code map, which leaves its workflow as it was.
    const conformRepos = (modelFiles: string[]): RepoCheckout[] => {
      const found = conformRepoCheckouts(modelFiles);
      if (!found.ok) {
        console.error(`em ci init: ${found.message}`);
        process.exit(1);
      }
      for (const id of found.undeclared) {
        console.error(`warn: em ci init: repo "${id}" is named by a code map but is not declared under \`repos:\` in system.yaml - no checkout generated for it`);
      }
      for (const c of found.checkouts) {
        if (!isGithubRemote(c.remote)) console.error(`warn: em ci init: ${nonGithubRemoteWarning(c, relative(repoRoot, conformPath))}`);
      }
      return found.checkouts;
    };
    let files: Array<[string, CiFileStatus]>;
    if (manifestForm) {
      const loaded = ciModelsFromManifest(model, repoRoot);
      if (!loaded.ok) {
        console.error(`em ci init: ${loaded.message}`);
        process.exit(1);
      }
      const repos = conformRepos(loaded.models.map((m) => resolve(repoRoot, m.path)));
      files = [
        [
          ciPath,
          planCiFile(
            ciPath,
            buildCiWorkflowFileMulti(model, loaded.models, opts.tests, PKG_VERSION),
            ciManagedBodyMulti(loaded.models, opts.tests, PKG_VERSION),
            CI_WORKFLOW_MARKER,
            !!opts.force,
            true,
          ),
        ],
        [
          conformPath,
          planCiFile(
            conformPath,
            buildConformWorkflowFileMulti(model, loaded.models, PKG_VERSION, usePlugin, repos),
            conformManagedBodyMulti(loaded.models, PKG_VERSION, usePlugin, repos),
            CONFORM_WORKFLOW_MARKER,
            !!opts.force,
            true,
          ),
        ],
      ];
    } else {
      const repos = conformRepos([resolve(model)]);
      files = [
        [
          ciPath,
          planCiFile(
            ciPath,
            buildCiWorkflowFile(model, opts.tests, PKG_VERSION, findRosterAbove(dirname(resolve(model))) !== null),
            ciManagedBody(model, opts.tests, PKG_VERSION, findRosterAbove(dirname(resolve(model))) !== null),
            CI_WORKFLOW_MARKER,
            !!opts.force,
          ),
        ],
        [
          conformPath,
          planCiFile(
            conformPath,
            buildConformWorkflowFile(model, PKG_VERSION, usePlugin, repos),
            conformManagedBody(model, PKG_VERSION, usePlugin, repos),
            CONFORM_WORKFLOW_MARKER,
            !!opts.force,
          ),
        ],
      ];
    }

    // MIL-256 (#174) / MIL-233: a managed block is identified by the SET of models it names. A
    // disjoint set - or a single-model argument against a multi-model block - is its own
    // condition: never `stale`, never silently replaced.
    const otherModels = (status: { previous: string[]; requested: string[]; narrowing: boolean }, path: string): string =>
      describeOtherModels(path, status);

    if (opts.check) {
      let drift = false;
      for (const [path, status] of files) {
        if (status.kind === "other-models" || status.kind === "replace-models") {
          console.log(`different models: ${otherModels(status, path)}`);
          drift = true;
        } else if (status.kind === "create") {
          console.log(`missing: ${path} — run \`em ci init ${model}\` to create it`);
          drift = true;
        } else if (status.kind === "missing-markers") {
          console.log(`can't verify: ${path} exists without GENERATED markers (re-run with --force to replace it)`);
          drift = true;
        } else if (status.kind === "stale") {
          const marker = path === ciPath ? CI_WORKFLOW_MARKER : CONFORM_WORKFLOW_MARKER;
          const change = manifestForm
            ? describeSetChange(
                fileBlockModels(status.current, marker),
                fileBlockModels(status.content, marker),
              )
            : null;
          console.log(`stale: ${path} — run \`em ci init ${model}\` and commit the result${change ? ` (${change})` : ""}`);
          drift = true;
        } else if (path === ciPath && status.kind === "ok" && refreshCiPullRequestPaths(readFileSync(ciPath, "utf8")) !== null) {
          // GH #346: the `on:` filter sits outside the managed block; the legacy list is outdated too.
          console.log(`stale: ${path} - pull_request paths filter is a list an earlier em generated; run \`em ci init ${model}\` or \`em upgrade --apply\``);
          drift = true;
        } else {
          console.log(`ok: ${path}`);
        }
      }
      console.log(drift ? "em ci init --check: drift found" : "ok — both workflow files match the current preset");
      if (drift) process.exitCode = 1;
      return;
    }

    // Refuse before writing anything, so a refusal on one file never leaves the other updated.
    const refused = files.filter(([, s]) => s.kind === "other-models");
    if (refused.length > 0) {
      for (const [path, status] of refused) {
        if (status.kind === "other-models") console.error(`em ci init: ${otherModels(status, path)}`);
      }
      process.exitCode = 1;
      return;
    }

    mkdirSync(dirname(ciPath), { recursive: true });
    for (const [path, status] of files) {
      applyCiFile(path, status);
      if (path === ciPath && (status.kind === "ok" || status.kind === "stale") && applyCiPullRequestPathsRefresh(path)) {
        console.log(status.kind === "stale" ? `updated ${path}` : `${path}: pull_request paths filter updated to the current list`);
        continue;
      }
      if (status.kind === "replace-models") console.log(`replaced ${path} (--force; was generated for ${status.previous.join(", ")})`);
      else if (status.kind === "create") console.log(`installed ${path}`);
      else if (status.kind === "stale") console.log(`updated ${path}`);
      else if (status.kind === "would-replace") console.log(`replaced ${path} (--force)`);
      else if (status.kind === "missing-markers") console.log(`${path} already exists — re-run with --force to overwrite`);
      else console.log(`${path} already up to date`);
    }
  });

const storylineCmd = program.command("storyline").description("storylines (GH #277, #421): adopt storyline blocks, split them into storyline model files");

storylineCmd
  .command("split")
  .description(
    "move each inline `storyline \"X\" { … }` block into its own storyline model file <slug>/<slug>.em " +
      "(a `storyline \"X\" [source]` header, then the block's slices) and leave the one-line declaration " +
      "`storyline \"X\" [after \"Y\"]` in the root (GH #421). Slice docs stay under the root's slices/. " +
      "A storyline declared in several blocks is left alone (merge them first)",
  )
  .argument("<file>", "the root .em model")
  .option("--storyline <name>", "split only this storyline")
  .option("--dry-run", "print what would be written without touching anything")
  .option("-f, --force", "overwrite a storyline model file that already exists")
  .action((file: string, opts: { storyline?: string; dryRun?: boolean; force?: boolean }) => {
    const { model, refs, diagnostics, source } = compileFile(file);
    printDiagnostics(diagnostics.filter((d) => d.severity === "error"));
    if (hasErrors(diagnostics)) {
      console.error("em storyline split: not splitting — fix the errors above");
      process.exit(1);
    }
    if (opts.storyline !== undefined && !(model.storylines ?? []).some((s) => s.name.trim().toLowerCase() === opts.storyline!.trim().toLowerCase())) {
      console.error(`em storyline split: no storyline "${opts.storyline}" (declared: ${(model.storylines ?? []).map((s) => `"${s.name}"`).join(", ") || "none"})`);
      process.exit(1);
    }
    const plan = planStorylineSplit(model, source, opts.storyline);
    for (const s of plan.skipped) console.log(`skip "${s.storyline}" — ${s.reason}`);
    if (plan.files.length === 0) {
      console.log("nothing to split");
      return;
    }
    const rootDir = dirname(file);
    for (const f of plan.files) {
      const abs = resolve(rootDir, f.path);
      if (existsSync(abs) && !opts.force) {
        console.error(`em storyline split: ${f.path} already exists (use --force to overwrite)`);
        process.exit(1);
      }
    }
    if (opts.dryRun) {
      for (const f of plan.files) console.log(`would write ${f.path} (storyline "${f.storyline}", ${f.content.split(/\r?\n/).filter((l) => /^slice\b/.test(l)).length} slice(s))`);
      console.log(`would rewrite ${file}`);
      return;
    }
    for (const f of plan.files) {
      const abs = resolve(rootDir, f.path);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, f.content, "utf8");
      console.log(`wrote ${f.path} (storyline "${f.storyline}")`);
      // GH #421 step 2: the story's docs (and per-slice diagrams) move beside its file
      const st = (model.storylines ?? []).find((s) => s.name === f.storyline);
      const folder = dirname(abs);
      let moved = 0;
      for (const i of st?.sliceIndexes ?? []) {
        for (const ext of [".md", ".svg"]) {
          const src = join(rootDir, "slices", `${refs.sliceKeys[i]}${ext}`);
          if (!existsSync(src)) continue;
          mkdirSync(join(folder, "slices"), { recursive: true });
          renameSync(src, join(folder, "slices", `${refs.sliceKeys[i]}${ext}`));
          moved++;
        }
      }
      if (moved > 0) console.log(`  moved ${moved} doc/diagram file(s) into ${relative(rootDir, join(folder, "slices"))}/`);
    }
    writeFileSync(file, plan.rootText, "utf8");
    console.log(`rewrote ${file}: ${plan.files.length} storyline declaration(s) now point at their files`);
  });

storylineCmd
  .command("suggest")
  .description(
    "advisory (GH #290): propose `storyline` blocks for a model that has none — one per distinct slice " +
      "`source \"url\"`, the remaining slices grouped by the view-instance chains (`again`) they feed — " +
      "printed as a unified diff on stdout (apply with `patch -p1` or `git apply`); never writes the model",
  )
  .argument("<file>", "input .em model file")
  .action((file: string) => {
    const { model, diagnostics, source: text } = compileFile(file);
    printDiagnostics(diagnostics);
    const s = buildStorylineSuggestion(model, text, file);
    if (s.patch === "") {
      console.error(`em storyline suggest: nothing to propose for ${file}`);
      return;
    }
    for (const st of s.storylines) {
      console.error(`storyline "${st.name}" — ${st.sliceIndexes.length} slice(s), from ${st.basis === "source" ? `source ${st.source}` : "a view-instance chain"}`);
    }
    if (s.ungrouped.length > 0) {
      console.error(`left outside every storyline (${s.ungrouped.length}): ${s.ungrouped.map((i) => model.slices[i].name).join(", ")}`);
    }
    console.error("review the patch below and apply it by hand — nothing was written");
    process.stdout.write(s.patch);
  });

program
  .command("upgrade")
  .description(
    "bring a model repo authored under an older em (1.6 forward) up to the installed version: " +
      "an ordered list of mechanical steps (skill bundle, reaction shape, state-file bullets, " +
      "generated CI blocks, constitution scaffold) plus a human list of things no command can " +
      "safely decide by itself (MIL-219, see docs/upgrading.md). Dry-run by default; --apply " +
      "makes one git commit per applicable step, refusing on a dirty working tree",
  )
  .argument("<file>", "input .em model file")
  .option("--apply", "apply every applicable mechanical step, one git commit each, then a final `Em version:` commit")
  .option("--check", "exit non-zero only on a hard incompatibility (an existing but unparseable state file, an un-migratable .em shape) — writes nothing; what CI runs; the final line says why")
  .option("--json", "print a JSON document instead of text (dry-run/--check only, never with --apply)")
  .option("--fold-continuations", "also run the opt-in fold-continuations step (stack consecutive continuations of one view into the first; continuationOf, doc join and index rows unchanged)")
  .option("--to-sugar", "(implies --fold-continuations; without --apply it is a dry run listing exactly what would fold): fold continuations into their host command slice as `view X again … shown on` lines — CHANGES continuationOf and the doc join to `<host>--again` and removes the folded slices' index rows")
  .option(
    "--baseline-ratified-hash",
    "also run the opt-in ratified-hash-baseline step: for every signed doc with no `ratifiedHash:` (ratified before em 1.15.0), record the hash of the body " +
      "as it stands, its section hashes, and `ratifiedHashBaseline: <today>` — so `em slice amend` can work on it. A baseline, not proof the body is what was signed",
  )
  .action((file: string, opts: { apply?: boolean; check?: boolean; json?: boolean; foldContinuations?: boolean; toSugar?: boolean; baselineRatifiedHash?: boolean }) => {
    if ((opts.foldContinuations || opts.toSugar || opts.baselineRatifiedHash) && opts.check) {
      console.error("em upgrade: --fold-continuations / --to-sugar / --baseline-ratified-hash do not combine with --check");
      process.exit(1);
    }
    if (opts.apply && opts.check) {
      console.error("em upgrade: --apply and --check are mutually exclusive");
      process.exit(1);
    }
    const { model, refs, diagnostics, source } = compileFile(file);
    printDiagnostics(diagnostics);
    // Deliberately does NOT refuse on hasErrors(diagnostics), unlike every other command that
    // compiles a model first: the old pre-1.7.1 two-slice reaction shape `reaction-shape`
    // migrates is itself a validation ERROR under the current rules (MIL-120 changed what
    // `em validate` accepts) — refusing here would make that step, and the `predates-1.6` human
    // item, unreachable for exactly the repos that need them. Every step/human-detector either
    // reads the raw source directly (reaction-shape/predates-1.6, via planMigration) or a
    // best-effort compiled model that's still structurally usable even with validation errors
    // present (compile() never throws for a semantic error, only a parse error — already
    // handled by compileFile() above).
    if (hasErrors(diagnostics)) {
      console.error(`em upgrade: "${file}" has validation errors — proceeding anyway (this is often exactly what needs upgrading)`);
    }
    void source; // compileFile's own source read; steps re-read from disk themselves (module header)

    const baseDir = dirname(file);
    const repoRootResult = resolveRepoRoot(baseDir);
    if (!repoRootResult.ok) {
      console.error(repoRootResult.message);
      process.exit(1);
    }
    const ctx: UpgradeContext = {
      modelFile: file,
      baseDir,
      repoRoot: repoRootResult.repoRoot,
      installedVersion: PKG_VERSION,
      packagedSkillsRoot: packagedSkillsRoot(),
      packagedAgentsRoot: packagedAgentsRoot(),
      model,
      refs,
      ...(opts.foldContinuations ? { foldContinuations: true } : {}),
      ...(opts.toSugar ? { toSugar: true } : {}),
      ...(opts.baselineRatifiedHash ? { baselineRatifiedHash: true } : {}),
    };

    if (opts.check) {
      const { ok, report, reasons } = checkUpgrade(ctx);
      console.error(`em upgrade --check: from ${report.from.version}${report.from.inferred ? ` (inferred: ${report.from.basis})` : ""} → to ${report.to}`);
      for (const s of report.steps) {
        console.error(`  [${s.optIn ? "~" : s.applicable ? "x" : " "}] ${s.id} (since ${s.sinceVersion}): ${s.reason}`);
      }
      for (const h of report.human) console.error(`  human: ${h.id}: ${h.reason}`);
      // MIL-257: the final line always says why (previously visible only via --json).
      console.error(ok ? "ok — no hard incompatibility" : `em upgrade --check: hard incompatibility found: ${reasons.join("; ")}`);
      if (!ok) process.exitCode = 1;
      return;
    }

    if (opts.apply) {
      const result = applyUpgrade(ctx);
      for (const s of result.applied) {
        if (s.applied) {
          console.log(`applied: ${s.id} — ${s.changedFiles.join(", ")} (${s.commit})`);
          for (const n of s.notes ?? []) console.log(`  note: ${n}`);
        }
        else console.log(`skipped: ${s.id}${result.report.steps.find((x) => x.id === s.id)?.optIn ? " (opt-in: not requested by a flag)" : ""}`);
      }
      if (!result.ok) {
        console.error(result.message);
        process.exit(1);
      }
      if (result.emVersionCommit) console.log(`recorded: ${result.emVersionCommit}`);
      else console.log("Em version: already up to date — no commit needed");
      for (const h of result.report.human) console.log(`human: ${h.id}: ${h.reason}`);
      printUpgradeShapeSection(file);
      return;
    }

    const report = detectUpgrade(ctx);
    if (opts.json) {
      console.log(buildUpgradeJson(file, report));
      return;
    }
    console.log(`em upgrade: from ${report.from.version}${report.from.inferred ? ` (inferred: ${report.from.basis})` : ""} → to ${report.to}`);
    if (report.stateFileError) console.log(`state file: ${report.stateFileError}`);
    console.log("Steps:");
    for (const s of report.steps) {
      console.log(`  [${s.optIn ? "~" : s.applicable ? "x" : " "}] ${s.id} (since ${s.sinceVersion}): ${s.reason}`);
    }
    console.log("Human:");
    if (report.human.length === 0) console.log("  (none)");
    for (const h of report.human) console.log(`  ${h.id}: ${h.reason}`);
    const applicableCount = report.steps.filter((s) => s.applicable && !s.optIn).length;
    const optInCount = report.steps.filter((s) => s.optIn).length;
    console.log(`${applicableCount} step(s) applicable${optInCount > 0 ? ` (+${optInCount} opt-in, marked [~], not applied by --apply)` : ""}, ${report.human.length} human item(s) — re-run with --apply to apply mechanical steps`);
    printUpgradeShapeSection(file);
  });

/** GH #290: the closing section of `em upgrade`'s text report — `em validate --shape` over the model as it
 *  stands, so an estate sees how many advisory shape findings it carries. Never writes a waive file:
 *  baselining shapes you accept is a decision (`--waive-file`, and a `shape-accepted:` Decisions-log bullet). */
function printUpgradeShapeSection(file: string): void {
  const { model, diagnostics, refs, hashSource } = compileFile(file);
  const all = computeAllDiagnostics(file, model, refs, diagnostics, hashSource);
  const report = buildShapeReport(all, [], acceptFindings(file, all).accepted); // GH #595
  console.log("");
  console.log("Shape (em validate --shape, advisory):");
  console.log(formatShapeText(report, all.filter((d) => d.severity === "error").length));
  console.log(
    "Record each shape you accept as `shape-accepted: <rule> <refs> — <reason>` in `.event-modeling.md` `## Decisions log`; " +
      "to baseline an estate, run `em validate " + file + " --shape --waive-file <path>` (em upgrade writes no waive file).",
  );
}

// Exported so dev tooling (e.g. scripts/generate-skill-docs.ts) can introspect the registered
// commands/options without triggering a real CLI run. Guarded the same way Node's CJS
// `require.main === module` used to: only actually parse argv when this file is the process's
// entry module, not merely `import`ed. See util/isMainModule.ts for why this has to
// realpath-resolve argv[1] — a naive path comparison breaks the `npm i -g` symlink case.
export { program };

function runProgram(): void {
  program.parseAsync().catch((e) => {
    reportError(e);
    process.exit(1);
  });
}

if (isMainModule(import.meta.url)) {
  const pin = resolveDispatch(process.cwd(), PKG_VERSION, process.env, process.argv.slice(2));
  if (pin) {
    dispatchToPinnedVersion(pin.version, process.argv.slice(2))
      .then((code) => process.exit(code))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        console.error(
          `em: could not dispatch to version ${pin.version} pinned by ${pin.source} (${message}); ` +
            `continuing with installed ${PKG_VERSION}`,
        );
        runProgram();
      });
  } else {
    runProgram();
  }
}

// ---- helpers ----

function compileFile(
  file: string,
  opts: CompileOptions = {},
  // `em watch` must OUTLIVE a bad save — a mid-edit syntax error killing the
  // watcher (and the --serve live view with it) is a session-ending failure.
  // One-shot commands keep the exit-with-message behavior.
  { survive = false } = {},
) {
  if (!existsSync(file)) {
    if (survive) throw new Error(`cannot read ${file}`);
    console.error(`cannot read ${file}`);
    process.exit(1);
  }
  try {
    // GH #421: the root plus every storyline model file it declares, compiled as one model.
    // `source` is the root text (line-based edits of root entities), `files`/`sources` the
    // storyline files, `hashSource` what a model-level hash covers.
    return compileModelFile(file, opts);
  } catch (e) {
    if (e instanceof ParseError) {
      if (survive) throw new Error(`parse error in ${file} ${e.message}`);
      console.error(`parse error in ${file} ${e.message}`);
      process.exit(1);
    }
    if (e instanceof ModelLoadError) {
      if (survive) throw new Error(e.message);
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

/** Lineage-ref resolution (MIL-84), frontmatter-coherence (MIL-85), note-binding mismatches
 *  (MIL-126), doc↔model consistency (MIL-124), orphaned slice docs (MIL-183), and model-version
 *  staleness (MIL-218) are `em validate`'s fs-aware rules — every other diagnostic in
 *  `diagnostics` (from `compileFile`) is a pure function of the .em source. All six read
 *  `slices/*.md`/`model-versions/*.json` alongside the model. Doc↔model consistency,
 *  orphaned-slice-doc, and model-version-stale are deliberately validate-only (unlike
 *  note-binding, which `em render` also folds in) — all three are conform-phase concerns, not
 *  something every render needs to recheck. Shared by `em validate` and `em state log-usage`
 *  (MIL-161) — the latter needs the exact same diagnostic set `em validate --json` would
 *  report, since its whole job is logging which categories fired. `source` is the `.em` file's
 *  own text — only `validateModelVersionStale` reads it (the modelHash comparison). */
function computeAllDiagnostics(file: string, model: NormalizedModel, refs: RefsResult, diagnostics: Diagnostic[], source: string): Diagnostic[] {
  // GH #421: the fs-aware rules below point at elements too — give each its storyline file.
  return attributeDiagnosticFiles(model, refs, [
    ...diagnostics,
    ...validateLineage(model, refs, dirname(file)),
    ...validateFrontmatterCoherence(model, refs, dirname(file)),
    ...validateNoteBindings(model, refs, dirname(file)),
    ...validateDocModelConsistency(model, refs, dirname(file)),
    ...validateOrphanedSliceDocs(model, refs, dirname(file)),
    ...validateModelVersionStale(model, refs, dirname(file), source),
    ...validateInvariants(model, refs, dirname(file)),
    ...validateCodeMap(model, refs, file),
  ]);
}

/** Read a file's text, or exit with a clear error — shared by `em diff` (both forms) and
 *  `em glossary`, which each read one or more plain `.em` files off disk before compiling. */
function readFileOrExit(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    console.error(`cannot read ${file}`);
    process.exit(1);
  }
}

/** Parse+normalize source text for `em diff`, exiting with a labeled parse error on failure. */
function compileSource(source: string, label: string, read: SourceReader): CompileResult {
  try {
    // GH #421: a split model's storyline files come through `read` (disk, or git at a revision).
    return compileModelText(source, read, label);
  } catch (e) {
    if (e instanceof ParseError) {
      console.error(`parse error in ${label} ${e.message}`);
      process.exit(1);
    }
    if (e instanceof ModelLoadError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

/** GH #421: a reader for a text with no file behind it — a split root cannot be compiled from text alone. */
const noStorylineFiles: SourceReader = (rel) => {
  throw new ModelLoadError(`storyline model file ${rel} is not available for this text`);
};

/** GH #421: storyline model files of `file` as of git revision `rev`. */
function gitReader(file: string, rev: string): SourceReader {
  return (rel) => readAtRevision(join(dirname(file), rel), rev);
}

/** Resolve `file`'s content at a git revision, exiting with a clear error on any git failure. */
function readAtRevision(file: string, rev: string): string {
  const result = resolveRevision(file, rev);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  return result.content;
}

/** Shared body for both `em diff` forms: compile both sides, gate on errors, print, exit-code. */
function runDiff(
  oldSource: string,
  oldLabel: string,
  newSource: string,
  newLabel: string,
  exitCode?: boolean,
  json?: boolean,
  lineage?: LineageResolvers,
  // GH #421: how each side's storyline model files are read (disk, or git at a revision).
  readers: { old: SourceReader; new: SourceReader } = { old: noStorylineFiles, new: noStorylineFiles },
): void {
  const oldResult = compileSource(oldSource, oldLabel, readers.old);
  const newResult = compileSource(newSource, newLabel, readers.new);

  printDiagnostics(oldResult.diagnostics);
  printDiagnostics(newResult.diagnostics);

  if (hasErrors(oldResult.diagnostics) || hasErrors(newResult.diagnostics)) {
    console.error("not diffing: fix the errors above");
    process.exit(1);
  }

  const diff = diffModels(oldResult.model, newResult.model, oldResult.refs, newResult.refs, lineage);
  if (json) {
    const oldSide = { label: oldLabel, source: oldSource, diagnostics: oldResult.diagnostics };
    const newSide = { label: newLabel, source: newSource, diagnostics: newResult.diagnostics };
    process.stdout.write(buildDiffJson(diff, oldSide, newSide) + "\n");
  } else {
    console.log(formatModelDiff(diff));
  }

  // Set the code rather than process.exit(): stdout to a pipe is asynchronous
  // on POSIX, so exiting here would truncate a JSON document larger than the
  // pipe buffer — exactly the `--json --exit-code | ...` case in CI.
  if (exitCode && hasChanges(diff)) process.exitCode = 1;
}

function defaultOut(file: string, fmt: string): string {
  const base = basename(file, extname(file));
  return `${base}.${fmt}`;
}

/** Warn (without failing) when an element's `note` file can't be found. */
function warnMissingNotes(file: string, model: NormalizedModel): void {
  const base = dirname(file);
  for (const el of model.elements) {
    if (el.note && !locateDoc(base, el.note)) {
      console.warn(`  warn  note file not found for "${el.name}": ${el.note}`);
    }
  }
}

/** Print only the open `issue "text"` diagnostics: slice, element, line, text — for CI. */
function printIssues(model: NormalizedModel): void {
  const withIssues = model.elements.filter((el) => el.issue);
  if (withIssues.length === 0) {
    console.log("no open issues");
    return;
  }
  for (const el of withIssues) {
    const slice = model.slices[el.sliceIndex];
    console.log(`  issue :${el.line} slice "${slice.name}" ${el.kind} "${el.name}": ${el.issue}`);
  }
}

/** Print only `divergence "text"` annotations: slice, element, line, text — for auditing.
 *  Unlike `printIssues`, nothing checks this list to decide an exit code — accepted
 *  divergences never fail a build. */
function printDivergences(model: NormalizedModel): void {
  const diverged = model.elements.filter((el) => el.divergence);
  if (diverged.length === 0) {
    console.log("no accepted divergences");
    return;
  }
  for (const el of diverged) {
    const slice = model.slices[el.sliceIndex];
    console.log(`  divergence :${el.line} slice "${slice.name}" ${el.kind} "${el.name}": ${el.divergence}`);
  }
}

/** Print only elements marked `public`: slice, kind, name, line — for an integration-surface
 *  audit. A `public` view also gets a "(no in-model reader)" note (MIL-215) when no `ui`/
 *  reaction anywhere on its timeline reads it — an audit hint, not a warning: a genuinely
 *  cross-model `public` view's reader legitimately lives outside this file (see
 *  `publicViewsWithoutInModelReader`'s own header for why this stays advisory). */
function printPublicElements(model: NormalizedModel): void {
  const pub = model.elements.filter((el) => el.public && (el.kind === "command" || el.kind === "event" || el.kind === "view"));
  if (pub.length === 0) {
    console.log("no public elements");
    return;
  }
  const noReader = publicViewsWithoutInModelReader(model);
  for (const el of pub) {
    const slice = model.slices[el.sliceIndex];
    const note = el.kind === "view" && noReader.has(el.logicalId) ? " (no in-model reader)" : "";
    console.log(`  public :${el.line} slice "${slice.name}" ${el.kind} "${el.name}"${note}`);
  }
}

/** Diagnostics in `all` not already present (by reference identity) in `already` — avoids
 *  double-printing diagnostic objects forwarded unchanged from an earlier compile step (e.g.
 *  ref-collision warnings `buildExport()`/`buildCatalog()` fold in from the same `RefsResult`
 *  `compileFile()` already printed once). */
function newDiagnostics(all: Diagnostic[], already: Diagnostic[]): Diagnostic[] {
  return all.filter((d) => !already.includes(d));
}

function printDiagnostics(diags: Diagnostic[]): void {
  if (diags.length === 0) return;
  for (const d of diags) {
    const line = formatDiagnosticWithFile(d);
    if (d.severity === "error") console.error(line);
    else console.warn(line);
  }
}

/** GH #595: the accepted bullets that did nothing (stale, unknown rule, unparseable), one `note:`
 *  line each on stderr like the stale-waiver note. Never a diagnostic, never an exit code. */
function printAcceptedNotes(notes: AcceptedNote[]): void {
  for (const n of notes) console.error(`note: ${n.message}`);
}

/** GH #595: the findings a Decisions-log bullet accepted, listed apart on stdout. Prints nothing
 *  when there are none, so a project without accepted bullets sees the output it always saw. */
function printAcceptedBlock(accepted: AcceptedFinding[]): void {
  if (accepted.length === 0) return;
  console.log(`accepted (${accepted.length}, not counted):`);
  for (const line of formatAcceptedLines(accepted)) console.log(line);
}

/** `em system`'s diagnostics carry their own `file` (manifest or model source) — print each in
 *  the same `<file>: <severity>:<line> <message>` shape printDiagnosticsFor uses. */
function printSystemDiagnostics(diags: SystemDiagnostic[]): void {
  for (const d of diags) printDiagnosticsFor(d.file, [d]);
}

/** Same as printDiagnostics, prefixed with the file each diagnostic came from —
 *  worth doing once N input files can be more than the two `em diff` compares,
 *  where ambiguity about which side a diagnostic belongs to gets materially worse. */
function printDiagnosticsFor(file: string, diags: Diagnostic[]): void {
  for (const d of diags) {
    const line = `${file}: ${formatDiagnostic(d)}`;
    if (d.severity === "error") console.error(line);
    else console.warn(line);
  }
}

function reportError(e: unknown): void {
  console.error(e instanceof Error ? e.message : String(e));
}
