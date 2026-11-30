// SPDX-License-Identifier: MIT
// `em engagement` (MIL-268) schema constants and the two JSON documents: `em engagement plan
// --json` and `em engagement status --json`. Both are also EXACTLY what the MCP
// `engagement_plan`/`engagement_status` tools return — one builder per surface, so the CLI and
// MCP can never drift (MCP parity). Pretty-printed (2-space), no trailing newline (the CLI adds
// it), no timestamps: byte-identical for the same model, docs and engagement file.

import type { EngagementPlan, EngagementStatus } from "../cli/engagement.js";
import type { FoundationCheck } from "../cli/engagementFoundation.js";
import type { EngagementBrief } from "../cli/engagementBrief.js";
import { GENERATOR_NAME, GENERATOR_VERSION } from "./json.js";

/** The engagement FILE's frontmatter contract (`engagementSchemaVersion`, docs/engagement-schema.md).
 *  1.0 (MIL-268): slug, created, createdBy, parallel, status, slices[{key, state, branch, base, pr, heldBy?}].
 *  1.1 (GH #241): optional `tracking` — the engagement-level ticket key or URL. A 1.0 file still reads.
 *  1.2 (GH #334): optional `prTitle` — the PR title template (`{key}`, `{slice}`). 1.0 and 1.1 files still read.
 *  1.3 (GH #455): optional `context` — a list of repo-relative paths to documents an implementer
 *    needs beyond the slice doc (constitution, NFR docs, ADRs). 1.0, 1.1 and 1.2 files still read. */
export const ENGAGEMENT_SCHEMA_VERSION = "1.3";
/** 1.4 (GH #537): a slice entry may carry `units: [{repo, state, branch, base, pr}]` — one Ledger
 *  record per work unit (slice x repository) of a slice whose code is in more than one
 *  repository. The entry's own `state` is then derived from its units. A slice with one unit
 *  keeps its one-line entry with no `units:`. Written (the version line is raised to it) only
 *  the first time `em engagement set --unit` records a unit; 1.0–1.3 files still read. */
export const ENGAGEMENT_UNITS_SCHEMA_VERSION = "1.4";

/** Every `engagementSchemaVersion` this em reads. `new` writes at most {@link ENGAGEMENT_SCHEMA_VERSION}. */
export const ENGAGEMENT_READABLE_VERSIONS: readonly string[] = ["1.0", "1.1", "1.2", "1.3", "1.4"];

// 1.0 (MIL-268): initial shape.
// 1.1 (GH #241): additive `tracking` on the document and on each slice.
// 1.2 (GH #239): additive `preflight: [{ kind, subject, slices, message }]` — the model-wide gaps
//   the engagement's slices share (repeated-invariant, event-without-tag, shared-trigger,
//   doc-model-mismatch); advisory, never a hold. `[]` when there are none.
// 1.3 (GH #282): additive `preflight[].kind: "shape"` — one entry per shape-family lint
//   (`em validate --shape`) that fires on the engagement's slices; `subject` is the rule code.
// 1.4 (GH #334): additive `prTitle` on the document (the engagement's template, or `null`) and on
//   each slice (the resolved PR title the implementer is handed), and a `preflight[].kind:
//   "pr-title-fallback"` per keyless slice whose `{key}` template fell back to the default.
// 1.5 (GH #455): additive `context` on the document — the engagement's repo-relative document
//   paths, `[]` when absent — and a `preflight[].kind: "context-missing"` per context path that
//   does not exist on disk at plan time.
// 1.6 (GH #492): additive `ratifyAtHandoff: [{ kind, slices, command, meaningFlagRequired }]` — the
//   engagement's `reviewed` (not yet ratified) slices and the exact ratify command(s); `[]` when none.
//   Information only, never a hold.
// 1.7 (GH #536, em 1.24.0): additive `units: [{ id, kind, partOf, repo, roots, elements, level,
//   branch, base, prTitle, marker, dependsOn }]` — the unit graph for a model whose code is in
//   more than one place: one `kind: "unit"` node per slice × repo (`id` `<sliceKey>@<repo>`) and
//   one `kind: "close"` node per slice (`id` `close:<sliceKey>`, in the model's repository,
//   depending on all the slice's units). `partOf` and `dependsOn` are the only relations. The key
//   is present only when the model has a `code-map.yaml`; absent, every slice is its own single
//   unit and the document is byte-identical to 1.6's apart from this version. A new `preflight`
//   kind, `element-unplaced`, names an engagement slice's elements the code map does not place.
export const ENGAGEMENT_PLAN_SCHEMA_VERSION = "1.7";

// 1.0 (MIL-268): initial shape.
// 1.1 (GH #241): additive `tracking` on the document and on each slice.
// 1.2 (GH #537, em 1.24.0): a slice with per-unit Ledger records gains `units: [{ repo, state,
//   branch, base, pr }]`; absent for every other slice. Additive.
export const ENGAGEMENT_STATUS_SCHEMA_VERSION = "1.2";

export function buildEngagementPlanJson(plan: EngagementPlan): string {
  const doc = {
    engagementPlanSchemaVersion: ENGAGEMENT_PLAN_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    file: plan.file,
    engagement: plan.engagement,
    slug: plan.slug,
    status: plan.status,
    parallel: plan.parallel,
    tracking: plan.tracking,
    prTitle: plan.prTitle,
    context: plan.context,
    levels: plan.levels,
    slices: plan.slices,
    preflight: plan.preflight,
    ratifyAtHandoff: plan.ratifyAtHandoff,
    ...(plan.units === undefined ? {} : { units: plan.units }),
  };
  return JSON.stringify(doc, null, 2);
}

// 1.0 (GH #240): `{ engagementFoundationSchemaVersion, generator, file, slug, code, scannedFiles,
//   events[{ event, emittedBy, consumedBy, status, files, missingFields, missingTagFields,
//   untaggedInModel, identifiers }], counts { present, incomplete, missingEvent }, ok }` —
//   `status` one of `present | incomplete | missing-event`. The MCP `engagement_foundation` tool
//   returns the same document.
export const ENGAGEMENT_FOUNDATION_SCHEMA_VERSION = "1.0";

export function buildEngagementFoundationJson(file: string, slug: string, check: FoundationCheck): string {
  const doc = {
    engagementFoundationSchemaVersion: ENGAGEMENT_FOUNDATION_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    file,
    slug,
    code: check.code,
    scannedFiles: check.scannedFiles,
    events: check.events,
    counts: check.counts,
    ok: check.ok,
  };
  return JSON.stringify(doc, null, 2);
}

// 1.0 (GH #454): `{ engagementBriefSchemaVersion, generator, file, engagement, slug,
//   inlineContext, slices[{ key, sliceName, pattern, docStatus, tracking, prTitle, branch, base,
//   ledgerState, ledgerBranch, ledgerBase, ledgerPr, doc: { found, path, content }, fallbackElements,
//   modelContext: { consumes, produces, neighborUnits, repeatedViews }, contract: { publicTouching,
//   contractPath, publicElements }, definitionOfDone: { invariantIds, scenarioTitles, bindingsPath,
//   bindingsExample, conformCheckCommand, isolationNote, prTitle }, context[{ path, inline, content,
//   missing }] }] }` — one brief per engagement slice (model/Ledger order), `slices` has exactly one
//   entry when `--slice` narrowed it. The MCP `engagement_brief` tool returns the same document.
// 1.1 (GH #538, em 1.24.0): for a model with a code map, one brief per WORK UNIT (slice x
//   repository) instead of one per slice: each `slices[]` entry gains `unit: { id, repo, roots,
//   elements, marker, dependsOn, siblings[{ id, repo, roots, elements }], closingStep,
//   bindingsHandBack, isolationNote, types, scenarios }` (the last two from the field proof,
//   GH #598), and a slice with two units appears twice. Its
//   `ledgerState`/`ledgerBranch`/`ledgerBase`/`ledgerPr` are then that unit's record. `unit` is
//   absent with no code map, where the document is 1.0's apart from this version.
export const ENGAGEMENT_BRIEF_SCHEMA_VERSION = "1.1";

export function buildEngagementBriefJson(brief: EngagementBrief): string {
  const doc = {
    engagementBriefSchemaVersion: ENGAGEMENT_BRIEF_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    file: brief.file,
    engagement: brief.engagement,
    slug: brief.slug,
    inlineContext: brief.inlineContext,
    slices: brief.slices,
  };
  return JSON.stringify(doc, null, 2);
}

export function buildEngagementStatusJson(status: EngagementStatus): string {
  const doc = {
    engagementStatusSchemaVersion: ENGAGEMENT_STATUS_SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    file: status.file,
    engagement: status.engagement,
    slug: status.slug,
    status: status.status,
    created: status.created,
    createdBy: status.createdBy,
    parallel: status.parallel,
    tracking: status.tracking,
    slices: status.slices,
    counts: status.counts,
    closable: status.closable,
  };
  return JSON.stringify(doc, null, 2);
}
