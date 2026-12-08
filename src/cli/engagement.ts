// SPDX-License-Identifier: MIT
// `em engagement` (MIL-268): the pure logic behind `new | plan | set | status | close` — unit
// folding, selection, the dependency graph, the levelled plan, and the Ledger join. The file
// format and its splices live in `./engagementFile.ts`; the JSON envelopes in
// `../emit/engagementJson.ts`; the CLI action and the MCP tools only read files and print.
//
// The graph (R22) is the model's own semantic edges (`model/edges.ts`, serialized by `em export`
// as `model.edges`) with `source !== "loops-to"`: a `loops-to` edge re-feeds an EARLIER read
// model and would turn every to-do-list/reaction pair into a cycle. For ORDERING (the plan's
// levels and holds) an edge INTO a `view … again` instance is dropped for the same reason
// (GH #378): the instance is a later point on its logical view's timeline with no doc or PR of
// its own (MIL-208), and its inputs say how a later fact changes the list — a to-do view's
// continuation reading an event recorded downstream of the view's own automation is the usual
// way a row drops — so they never order a build; every slice PR is cut from main and the
// foundation check already confirms the events exist. Selection (`--downstream-of`, the
// unconnected-components warning) keeps those edges: a continuation does relate its origin to
// the slice it reads (#348). Edges are lifted from elements to UNITS — the slice that owns a doc: a continuation slice (an again-view-only slice,
// MIL-208) and an `again` view instance fold into the originating slice, and a slice whose doc
// is a ratified `covers:` cross-binding (MIL-121) folds into the slice owning that doc. One
// unit = one doc = one PR = one Ledger row.
//
// Determinism: units and every list derived from them are in model (slice) order; no sort by
// anything but that order and plain string order for stable tie-breaks.

import { existsSync } from "node:fs";
import { Element, NormalizedModel, collectModelInvariants, collectTags } from "../model/model.js";
import { RefsResult } from "../model/refs.js";
import { resolveSliceKey } from "../model/resolveSlice.js";
import { Diagnostic, serializeDiagnostic } from "../model/validate.js";
import { semanticEdges } from "../model/edges.js";
import { findStoryline, storylineOfSlice } from "../model/storylines.js";
import { classifySlicePattern } from "../catalog/classify.js";
import { loadSliceDocsOnce, joinSliceDocFast } from "../model/sliceDocIndex.js";
import { computeSliceReadiness, ContractCheckInput } from "../catalog/sliceReadyValidate.js";
import { readSliceDoc } from "../catalog/readSliceDoc.js";
import { parseUnitLinks, readUnitsDeferred } from "./markImplemented.js";
import { extractInvariantIds } from "./coverage.js";
import { buildModelIndex } from "../model/queryIndex.js";
import { buildQuerySystem, resolveElement } from "../query/system.js";
import {
  EngagementFile,
  EngagementSliceEntry,
  EngagementUnitEntry,
  deriveSliceState,
  spliceSchemaVersion,
  LedgerState,
  LEDGER_STATES,
  LEDGER_MARKER,
  LedgerRowFacts,
  SLUG_RE,
  buildLedgerLines,
  formatSliceEntryLine,
  isLedgerState,
  loadEngagement,
  modelRefFor,
  engagementPath,
  renderEngagementFile,
  spliceContextList,
  spliceLedger,
  spliceSliceEntry,
  spliceStatus,
  validateContextPaths,
} from "./engagementFile.js";
import { shapeRuleCodes } from "./shape.js";
import { acceptFindings, type Acceptance } from "../catalog/acceptedFindings.js";
import { isPublicTouchingSlice } from "../catalog/apiFirst.js";
import { ENGAGEMENT_SCHEMA_VERSION, ENGAGEMENT_UNITS_SCHEMA_VERSION } from "../emit/engagementJson.js";
import { loadModelPlaces } from "../codemap/modelPlaces.js";
import { deriveUnits, EngagementPlanUnit } from "./engagementUnits.js";

/** Everything a plan/status needs about one compiled model — what both the CLI action and the
 *  MCP tool already hold after compiling (MCP parity: same input, same builder). */
export interface EngagementModelInput {
  file: string;
  model: NormalizedModel;
  refs: RefsResult;
  baseDir: string;
  /** For the `--slice-ready` contract gate (MIL-238). */
  contract: ContractCheckInput;
  /** The unconditional `em validate` diagnostic set (compile + fs-aware checks). */
  allDiagnostics: Diagnostic[];
}

/** GH #595: the model's diagnostics after its accepted findings are taken out — what pre-flight and
 *  each slice's readiness verdict count. The bullets are read from the state file beside
 *  `input.file` here, not by whoever built the input, so the CLI, the MCP tool and a test that
 *  builds its own input all get the same answer. Read once per input. */
const acceptanceByInput = new WeakMap<EngagementModelInput, Acceptance>();
function acceptanceOf(input: EngagementModelInput): Acceptance {
  let a = acceptanceByInput.get(input);
  if (!a) {
    a = acceptFindings(input.file, input.allDiagnostics);
    acceptanceByInput.set(input, a);
  }
  return a;
}

// ---- units ----

export interface UnitIndex {
  /** Per `model.slices` index: the unit (doc-owning slice) key it folds into. */
  unitOfSlice: string[];
  /** Unit keys in model order. */
  units: string[];
  /** Unit key -> slice index of the unit's own slice. */
  sliceIndexOf: Map<string, number>;
  pattern: Map<string, string>;
  /** The unit doc's current `status:` (null: no doc / unusable frontmatter). */
  docStatus: Map<string, string | null>;
  /** MIL-283: whether a version of the unit's doc has shipped (`shippedRecordOf`) — the fact the
   *  Ledger's inferred `merged` and the outside-upstream hold read, in place of
   *  `docStatus === "implemented"` (a shipped slice can be `draft` again). */
  docShipped: Map<string, boolean>;
  /** GH #519: the unit's doc is `ready-to-implement` at a version above its shipped one — a
   *  ratified revision waiting to be built, so the Ledger does not infer `merged` for it. */
  docOpenRevision: Map<string, boolean>;
  /** GH #241: the unit doc's own `tracking:` (null: absent / no doc). */
  docTracking: Map<string, string | null>;
}

export function buildUnitIndex(model: NormalizedModel, refs: RefsResult, baseDir: string): UnitIndex {
  const docsByKey = loadSliceDocsOnce(baseDir);
  const keys = refs.sliceKeys;
  const unitOfSlice: string[] = keys.map((key, i) => {
    const join = joinSliceDocFast(model, refs, model.slices[i], key, docsByKey);
    if (join.continuationOf) return join.continuationOf;
    const own = `slices/${key}.md`;
    if (join.found && join.reason === null && join.path !== own) {
      const other = join.path.replace(/^slices\//, "").replace(/\.md$/, "");
      if (keys.includes(other)) return other;
    }
    return key;
  });
  // A continuation of a covered slice resolves one more hop (rare; the chain is at most 2).
  for (let i = 0; i < unitOfSlice.length; i++) {
    const j = keys.indexOf(unitOfSlice[i]);
    if (j !== -1 && unitOfSlice[j] !== unitOfSlice[i]) unitOfSlice[i] = unitOfSlice[j];
  }
  const units: string[] = [];
  const sliceIndexOf = new Map<string, number>();
  const pattern = new Map<string, string>();
  const docStatus = new Map<string, string | null>();
  const docShipped = new Map<string, boolean>();
  const docOpenRevision = new Map<string, boolean>();
  const docTracking = new Map<string, string | null>();
  for (let i = 0; i < keys.length; i++) {
    if (unitOfSlice[i] !== keys[i]) continue;
    units.push(keys[i]);
    sliceIndexOf.set(keys[i], i);
    pattern.set(keys[i], classifySlicePattern(model.slices[i]));
    const join = joinSliceDocFast(model, refs, model.slices[i], keys[i], docsByKey);
    docStatus.set(keys[i], join.found && join.reason === null ? join.status : null);
    docShipped.set(keys[i], join.found && join.reason === null && join.shipped);
    docOpenRevision.set(keys[i], join.found && join.reason === null && join.openRevision);
    docTracking.set(keys[i], join.found && join.reason === null ? join.tracking : null);
  }
  return { unitOfSlice, units, sliceIndexOf, pattern, docStatus, docShipped, docOpenRevision, docTracking };
}

/** Unit of one element: an `again` view instance belongs to its originating declaration. Exported
 *  for `engagementBrief.ts` (GH #454), which needs the same fold to attribute a cross-slice edge's
 *  endpoints to engagement units when building a slice's "model context" section. */
export function unitOfElement(model: NormalizedModel, idx: UnitIndex, id: string): string | null {
  const el = model.byId.get(id);
  if (!el) return null;
  const origin = el.again ? model.byId.get(el.logicalId) ?? el : el;
  return idx.unitOfSlice[origin.sliceIndex] ?? null;
}

/** Direct unit-level predecessors over the non-`loops-to` edges (self-edges dropped). With
 *  `ordering`, edges into `again` view instances are dropped too (GH #378): a continuation's input
 *  never orders a build. The plan uses the ordering graph; selection keeps the full one. */
export function unitPredecessors(model: NormalizedModel, idx: UnitIndex, opts: { ordering?: boolean } = {}): Map<string, Set<string>> {
  const preds = new Map<string, Set<string>>(idx.units.map((u) => [u, new Set<string>()]));
  for (const e of semanticEdges(model)) {
    if (e.source === "loops-to") continue;
    if (opts.ordering && model.byId.get(e.to)?.again === true) continue;
    const from = unitOfElement(model, idx, e.from);
    const to = unitOfElement(model, idx, e.to);
    if (!from || !to || from === to) continue;
    preds.get(to)?.add(from);
  }
  return preds;
}

const byOrder = (idx: UnitIndex) => (a: string, b: string) => (idx.sliceIndexOf.get(a) ?? 0) - (idx.sliceIndexOf.get(b) ?? 0);

// ---- selection (`new`) ----

export type Selector = { kind: "slices"; keys: string[] } | { kind: "context"; context: string } | { kind: "storyline"; name: string } | { kind: "downstream-of"; ref: string };

export type SelectionResult = { ok: true; units: string[] } | { ok: false; message: string };

export function resolveSelection(input: { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string }, idx: UnitIndex, sel: Selector): SelectionResult {
  const { model, refs } = input;
  const picked = new Set<string>();
  if (sel.kind === "slices") {
    // GH #237: `--slices` takes export keys, display names or unique prefixes (resolveSliceKey).
    const resolved = sel.keys.map((k) => resolveSliceKey(model, refs, k));
    const bad = resolved.flatMap((r) => (r.ok ? [] : [r.message]));
    if (bad.length > 0) return { ok: false, message: bad.join("; ") };
    for (const r of resolved) if (r.ok) picked.add(idx.unitOfSlice[r.index]);
  } else if (sel.kind === "context") {
    const want = sel.context.toLowerCase();
    model.slices.forEach((slice, i) => {
      if (slice.elements.some((el) => el.kind === "event" && (el.context ?? "").toLowerCase() === want)) picked.add(idx.unitOfSlice[i]);
    });
  } else if (sel.kind === "storyline") {
    // GH #348: resolved from the model (`findStoryline`, as `em render --storyline` and
    // `em query slices --storyline` do); a continued storyline is one storyline; `after` is ignored.
    const found = findStoryline(model, sel.name);
    if (!found) {
      const declared = (model.storylines ?? []).map((s) => s.name);
      return {
        ok: false,
        message:
          declared.length === 0
            ? `--storyline "${sel.name}": no storylines are declared in this model`
            : `--storyline: no storyline "${sel.name}" (declared: ${[...new Set(declared)].map((n) => `"${n}"`).join(", ")})`,
      };
    }
    model.slices.forEach((_slice, i) => {
      if (storylineOfSlice(model, i) === found) picked.add(idx.unitOfSlice[i]);
    });
  } else {
    // Starting elements: every element of a named slice, or the one element a ref/display name
    // resolves to (`em query`'s own resolver, so the same inputs work and fail the same way).
    let start: string[];
    const sliceIdx = refs.sliceKeys.indexOf(sel.ref);
    if (sliceIdx !== -1) {
      start = model.slices[sliceIdx].elements.map((el) => el.id);
    } else {
      const system = buildQuerySystem([{ file: input.file, model, refs, index: buildModelIndex(model, refs, input.baseDir) }]);
      const resolved = resolveElement(system, sel.ref);
      if (!resolved.ok) return { ok: false, message: `--downstream-of: ${resolved.error.replace(/^em query: /, "")}` };
      const el = resolved.match.entry.index.byRef.get(resolved.match.ref)!;
      start = [el.id];
    }
    // `em query downstream`'s closure (instances of one read model are one node), minus
    // `loops-to` edges (R22) — a loop back re-feeds an EARLIER view and is not "downstream".
    const out = new Map<string, string[]>();
    for (const e of semanticEdges(model)) {
      if (e.source === "loops-to") continue;
      (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e.to);
    }
    const instances = new Map<string, string[]>();
    for (const el of model.elements) {
      if (el.kind !== "view") continue;
      (instances.get(el.logicalId) ?? instances.set(el.logicalId, []).get(el.logicalId)!).push(el.id);
    }
    const visited = new Set<string>();
    const queue: string[] = [];
    const visit = (id: string) => {
      const el = model.byId.get(id);
      const group = el && el.kind === "view" ? instances.get(el.logicalId) ?? [id] : [id];
      for (const g of group) {
        if (visited.has(g)) continue;
        visited.add(g);
        queue.push(g);
      }
    };
    start.forEach(visit);
    while (queue.length > 0) for (const next of out.get(queue.shift()!) ?? []) visit(next);
    for (const id of visited) {
      const u = unitOfElement(model, idx, id);
      if (u) picked.add(u);
    }
  }
  return { ok: true, units: [...picked].sort(byOrder(idx)) };
}

/** Connected components of the selection, judged over the WHOLE model's non-`loops-to` unit
 *  graph (undirected): two selected slices that share an upstream (e.g. two views over one
 *  foundation event) are related; three lifecycles that never touch are three components. */
export function selectionComponents(units: string[], idx: UnitIndex, preds: Map<string, Set<string>>): string[][] {
  const parent = new Map<string, string>(idx.units.map((u) => [u, u]));
  const find = (u: string): string => {
    let r = u;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(u, r);
    return r;
  };
  for (const [to, froms] of preds) for (const from of froms) {
    const a = find(to);
    const b = find(from);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map<string, string[]>();
  for (const u of units) {
    const r = find(u);
    (groups.get(r) ?? groups.set(r, []).get(r)!).push(u);
  }
  return [...groups.values()];
}

export function formatComponentsWarning(components: string[][]): string {
  const lines = [
    `warn: em engagement new: the selection has ${components.length} unconnected components in the dependency graph — consider ${components.length} engagements:`,
  ];
  components.forEach((c, i) => lines.push(`  ${i + 1}: ${c.join(", ")}`));
  return lines.join("\n");
}

/** Ledger facts (pattern, doc status) for the derived table. */
export function ledgerFacts(idx: UnitIndex, keys: string[]): Map<string, LedgerRowFacts> {
  return new Map(keys.map((k) => [k, { pattern: idx.pattern.get(k) ?? "unknown", docStatus: idx.docStatus.get(k) ?? null }]));
}

// ---- the Ledger join (status, plan) ----

/** GH #241: the ticket key a slice's PR cites — the slice doc's own `tracking:` when present,
 *  else the engagement's; null when neither is set. */
export function effectiveTracking(sliceTracking: string | null, engagementTracking: string | null): string | null {
  return sliceTracking ?? engagementTracking;
}

/** GH #334: the PR title for one slice. `{sliceKey}` is the slice key as written in the model. The default is `{key}: {slice}` with a tracking key and
 *  `{slice}` without. A custom template substitutes `{key}` and `{slice}`; a template that uses
 *  `{key}` on a slice with no tracking key falls back to the default without a key. */
export const DEFAULT_PR_TITLE = "{key}: {slice}";
export function resolvePrTitle(template: string | null, tracking: string | null, slice: string, sliceKey: string = slice): string {
  const fill = (t: string) => t.split("{sliceKey}").join(sliceKey).split("{slice}").join(slice);
  if (tracking === null) return template === null || template.includes("{key}") ? slice : fill(template);
  return fill((template ?? DEFAULT_PR_TITLE).split("{key}").join(tracking));
}

/** R23: the state `plan` and `status` report for one Ledger entry. `merged` is inferred, never
 *  written, for a slice the engagement has not touched (`planned`) whose doc records a shipped
 *  version (MIL-283: the shipped record, not `status`, since a shipped slice can be `draft` again). GH #519: any other recorded state wins over the
 *  inference, and nothing is inferred while a later version is ratified and waiting to be built
 *  (`openRevision`) — that version has not been built. */
export function effectiveState(entry: EngagementSliceEntry, docShipped: boolean, openRevision: boolean): { state: LedgerState; stateInferred: boolean } {
  if (entry.state === "planned" && docShipped && !openRevision) return { state: "merged", stateInferred: true };
  return { state: entry.state, stateInferred: false };
}

export interface EngagementStatusSlice {
  key: string;
  pattern: string;
  docStatus: string | null;
  state: LedgerState;
  stateInferred: boolean;
  heldBy: "human" | null;
  branch: string | null;
  base: string | null;
  pr: string | null;
  /** GH #241: the ticket key this slice's PR cites (slice doc `tracking:` wins over the engagement's). */
  tracking: string | null;
  /** GH #537 (status schema 1.2): the slice's per-unit Ledger records; absent for a slice with none. */
  units?: EngagementUnitEntry[];
}

export interface EngagementStatus {
  file: string;
  engagement: string;
  slug: string;
  status: "open" | "closed";
  created: string;
  createdBy: string | null;
  tracking: string | null;
  parallel: number;
  slices: EngagementStatusSlice[];
  counts: Record<LedgerState, number>;
  /** R25: every slice is `merged` (recorded or inferred) or `gap`. */
  closable: boolean;
}

type ModelInput = { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string };

/** GH #587: what a shipped slice's doc records per repository. `links` is its shipped record
 *  (`implementedIn: <repo>=<url>,…`); `outstanding` are the owed repositories it left for later
 *  and has not built since. */
export interface ShippedUnits {
  links: { repo: string; url: string }[];
  outstanding: string[];
}

/**
 * GH #587: the per-repository record of a slice that is SHIPPED AND CURRENT: `status:
 * implemented` with `implementedIn: <repo>=<url>,…`. `null` for anything else — not shipped,
 * shipped as one pull request, or with a next version under way (a draft, reviewed or ratified
 * next version builds every unit afresh, so the old record says nothing about it).
 *
 * `outstanding` comes from the doc alone: `unitsDeferred:` lists the repositories that were
 * marked `deferred: true` when the slice shipped (`em slice mark-implemented` writes it). A unit
 * is still to build when its repository is listed there, is owed today (the mark was removed)
 * and is not in the record. A repository the code map adds after a slice shipped is never one.
 */
export function shippedUnitsOf(input: ModelInput, idx: UnitIndex, key: string): ShippedUnits | null {
  if (!(idx.docShipped.get(key) ?? false) || (idx.docStatus.get(key) ?? "").toLowerCase() !== "implemented") return null;
  const doc = readSliceDoc(input.baseDir, key);
  const links = doc ? parseUnitLinks(doc.implementedIn ?? null) : null;
  if (!doc || links === null) return null;
  const owed = workUnitsOf(input, idx, key)?.owed ?? [];
  return { links, outstanding: readUnitsDeferred(doc.raw).filter((r) => owed.includes(r) && !links.some((l) => l.repo === r)) };
}

/** A shipped slice with a unit still to build, or `null`. */
export function lateUnitsOf(input: ModelInput, idx: UnitIndex, key: string): ShippedUnits | null {
  const shipped = shippedUnitsOf(input, idx, key);
  return shipped !== null && shipped.outstanding.length > 0 ? shipped : null;
}

/** A one-line entry recorded `merged`: this engagement finished the slice. A unit that was
 *  deferred when it did belongs to a later engagement. */
function finishedHere(entry: EngagementSliceEntry): boolean {
  return entry.state === "merged" && entry.units === undefined;
}

/** GH #587: an entry with per-unit records, its state re-derived from the units owed TODAY. A
 *  record for a repository that was deferred (or that the code map dropped) after it was written
 *  is kept, and no longer holds the slice back. Other entries are returned as they are. */
export function liveEntryOf(input: ModelInput, idx: UnitIndex, entry: EngagementSliceEntry): EngagementSliceEntry {
  if (entry.units === undefined) return entry;
  const owed = workUnitsOf(input, idx, entry.key)?.owed;
  if (owed === undefined) return entry;
  const live = entry.units.filter((u) => owed.includes(u.repo));
  const state = deriveSliceState(live.length > 0 ? live : entry.units);
  if (state === entry.state) return entry;
  const { heldBy: _heldBy, ...rest } = entry;
  return state === "held" ? { ...rest, state, heldBy: "human" } : { ...rest, state };
}

export function buildEngagementStatus(
  file: string,
  engagementFile: string,
  eng: EngagementFile,
  idx: UnitIndex,
  /** GH #587: the entry as it stands today, and whether the slice has a unit still to build. */
  view: (entry: EngagementSliceEntry) => { entry: EngagementSliceEntry; unitToBuild: boolean } = (entry) => ({ entry, unitToBuild: false }),
): EngagementStatus {
  const counts = Object.fromEntries(LEDGER_STATES.map((s) => [s, 0])) as Record<LedgerState, number>;
  const slices = eng.slices.map((stored) => {
    const { entry: e, unitToBuild } = view(stored);
    const docStatus = idx.docStatus.get(e.key) ?? null;
    // GH #587: a shipped slice with a unit still to build is not done.
    const { state, stateInferred } = effectiveState(e, (idx.docShipped.get(e.key) ?? false) && !unitToBuild, idx.docOpenRevision.get(e.key) ?? false);
    counts[state]++;
    return {
      key: e.key,
      pattern: idx.pattern.get(e.key) ?? "unknown",
      docStatus,
      state,
      stateInferred,
      heldBy: e.heldBy ?? null,
      branch: e.branch,
      base: e.base,
      pr: e.pr,
      tracking: effectiveTracking(idx.docTracking.get(e.key) ?? null, eng.tracking),
      ...(e.units ? { units: e.units } : {}),
    };
  });
  const closable = slices.every((s) => s.state === "merged" || s.state === "gap");
  return {
    file,
    engagement: engagementFile,
    slug: eng.slug,
    status: eng.status,
    created: eng.created,
    createdBy: eng.createdBy,
    tracking: eng.tracking,
    parallel: eng.parallel,
    slices,
    counts,
    closable,
  };
}

export function formatEngagementStatusText(s: EngagementStatus): string {
  const by = s.createdBy ? ` by ${s.createdBy}` : "";
  const track = s.tracking ? ` · tracking ${s.tracking}` : "";
  const lines = [`engagement "${s.slug}" (${s.status}) — ${s.slices.length} slice(s), parallel ${s.parallel}, created ${s.created}${by}${track}`];
  for (const x of s.slices) {
    const state = `${x.state}${x.stateInferred ? " (inferred: doc implemented)" : ""}${x.heldBy ? ` (${x.heldBy})` : ""}`;
    const extra = [x.branch ? `branch ${x.branch}` : null, x.base ? `base ${x.base}` : null, x.pr ? `pr ${x.pr}` : null, x.tracking ? `tracking ${x.tracking}` : null].filter(Boolean).join(" · ");
    lines.push(`  ${x.key} [${x.pattern}] doc: ${x.docStatus ?? "(no doc)"} · state: ${state}${extra ? ` · ${extra}` : ""}`);
  }
  const open = s.slices.filter((x) => x.state !== "merged" && x.state !== "gap").length;
  lines.push(s.closable ? "closable: yes — every slice is merged or gap" : `closable: no — ${open} slice(s) not merged or gap`);
  return lines.join("\n");
}

// ---- the plan ----

// MIL-280: every slice PR targets `main`. Until 1.15.0 the plan stacked PRs — `base` was
// `impl/<upstream>` when exactly one in-engagement upstream was unmerged, and a slice with two
// or more was held (`multiple-unmerged-upstreams`) because a branch cannot be cut from two bases.
// That topology was never needed: implement.md §8 rule 2 lands the foundation (the events)
// before any slice branch is cut, and rule 3 forbids a slice from reaching into a sibling's code,
// so no slice has a compile-time dependency on another slice's branch. Stacking only added
// merge-commit ceremony and retargeting, and made an engagement read as one big landing instead
// of N isolated slices. Levels stay: they are the human's review order and the dispatch order,
// not a branch topology.
export const HOLD_REASONS = ["not-ready", "upstream-outside-engagement-unmerged"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/** The base every slice branch is cut from and every slice PR targets (MIL-280). */
export const SLICE_BASE = "main";

export interface EngagementPlanSlice {
  key: string;
  pattern: string;
  docStatus: string | null;
  ready: boolean;
  readyDiagnostics: ReturnType<typeof serializeDiagnostic>[];
  level: number;
  /** Direct upstreams inside the engagement (model order). */
  upstreams: string[];
  branch: string;
  /** Always `main` (MIL-280) — kept as a field so the Ledger's recorded `base` has something to agree with. */
  base: string;
  /** The plan's own computed hold (R23) — never written to the Ledger. */
  planHeld: HoldReason | null;
  /** `planHeld`, else `"human"` when the Ledger records a human hold, else null. */
  held: HoldReason | "human" | null;
  state: LedgerState;
  stateInferred: boolean;
  /** GH #241: the ticket key this slice's PR cites (slice doc `tracking:` wins over the engagement's). */
  tracking: string | null;
  /** GH #334: the exact PR title the implementer is handed (the engagement's `prTitle` template, or the default, resolved). */
  prTitle: string;
}

export interface EngagementPlanLevel {
  level: number;
  width: number;
  ceiling: number;
  slices: string[];
}

/** GH #239: a model-wide gap the engagement's slices share — the kind of thing every parallel
 *  implementer would otherwise rediscover and report on its own. Advisory: never a hold, never
 *  written to the Ledger; the lead puts the whole list to the human in ONE question round before
 *  fan-out (skill §2). Each finding names the slices it spans so the answer lands once. */
export type PreflightKind =
  | "repeated-invariant"
  | "event-without-tag"
  | "shared-trigger"
  | "doc-model-mismatch"
  | "shape"
  | "pr-title-fallback"
  | "context-missing"
  /** GH #536: an element of an engagement slice the code map does not place, so it is in no work unit. */
  | "element-unplaced"
  | "unit-waits-on-deferred";

export interface PreflightFinding {
  kind: PreflightKind;
  /** What the finding is about: the invariant id, the event name, the `ui` name, or the slice key. */
  subject: string;
  /** Engagement slices involved, model order. */
  slices: string[];
  message: string;
}

export interface EngagementPlan {
  file: string;
  engagement: string;
  slug: string;
  status: "open" | "closed";
  tracking: string | null;
  /** GH #334: the engagement's `prTitle` template; null when absent. */
  prTitle: string | null;
  /** GH #455: the engagement's `context:` document paths, `[]` when absent. */
  context: string[];
  parallel: number;
  levels: EngagementPlanLevel[];
  slices: EngagementPlanSlice[];
  /** GH #239 (plan schema 1.2; `shape` kind added in 1.3, GH #282). `[]` when the engagement's slices share no gap. */
  preflight: PreflightFinding[];
  /** GH #492 (plan schema 1.6): the slices whose doc is `reviewed` (reviewed, not yet ratified) and
   *  the exact command(s) that ratify them — one batch for the non-public-touching ones, one single
   *  command per public-touching one. Information only: never a hold. `[]` when none. */
  ratifyAtHandoff: RatifyAtHandoffEntry[];
  /** GH #536 (plan schema 1.7): the unit graph — one node per work unit (slice × repo) and one
   *  closing step per slice, with `dependsOn` and `partOf` (engagementUnits.ts). Present only
   *  when the model has a code map; absent otherwise, where every slice is its own single unit
   *  and the document is what it was. */
  units?: EngagementPlanUnit[];
}

export interface RatifyAtHandoffEntry {
  /** `batch`: several keys in one `em slice ratify` run; `single`: one public-touching slice. */
  kind: "batch" | "single";
  slices: string[];
  /** `<name>` is a literal placeholder — the plan never guesses who ratifies. */
  command: string;
  /** True for a public-touching slice: `--meaning-unchanged` or `--contract-change "<why>"` is required. */
  meaningFlagRequired: boolean;
}

/** GH #492: the reviewed-but-unratified slices of the engagement and the commands that ratify them. */
export function computeRatifyAtHandoff(input: EngagementModelInput, slices: EngagementPlanSlice[]): RatifyAtHandoffEntry[] {
  const reviewed = slices.filter((s) => s.docStatus === "reviewed").map((s) => s.key);
  const isPublic = (k: string) => isPublicTouchingSlice(input.model, input.refs, k);
  const out: RatifyAtHandoffEntry[] = [];
  const batch = reviewed.filter((k) => !isPublic(k));
  if (batch.length > 0) out.push({ kind: "batch", slices: batch, command: `em slice ratify ${input.file} ${batch.join(" ")} --by <name>`, meaningFlagRequired: false });
  for (const k of reviewed.filter(isPublic)) {
    out.push({ kind: "single", slices: [k], command: `em slice ratify ${input.file} ${k} --by <name> --meaning-unchanged`, meaningFlagRequired: true });
  }
  return out;
}

/** The doc↔model diagnostics (MIL-124) a pre-flight rolls up per slice: an event table listing a
 *  field or element the model lacks is the "events missing fields the slice tables list" gap. */
const DOC_MODEL_CODES = new Set(["doc-model-element-not-in-doc", "doc-model-element-not-in-model", "doc-model-field-mismatch", "doc-model-pattern-mismatch", "doc-names-unfed-event"]);

/**
 * GH #239: the four gaps an engagement run surfaced seven times over (one per implementer).
 * Pure over the model, the unit index and the caller's unconditional diagnostics:
 *  - `repeated-invariant`: one `invariant INV-…` id declared in two or more of the engagement's
 *    slices (MIL-265) — which slice enforces it is a single decision, not N.
 *  - `event-without-tag`: an event owned by an engagement slice with no tag at all
 *    (`collectTags` empty — no inline identity tag, no `tag` clause): the entity's consistency
 *    boundary is undeclared, and the foundation PR (implement.md §8) is where it must be fixed.
 *  - `shared-trigger`: one `ui` name in two or more engagement slices. em has no endpoint syntax;
 *    under MIL-212 a `ui` IS the endpoint obligation, so a screen that triggers commands in two
 *    slices is one endpoint with no single owner.
 *  - `doc-model-mismatch`: the slice's doc↔model consistency warnings (MIL-124) — the tables an
 *    implementer reads disagree with the model it builds against.
 * Slices are the engagement's UNITS (continuations fold into their originator's key).
 */
export function computePreflight(input: EngagementModelInput, members: string[], idx: UnitIndex): PreflightFinding[] {
  const memberSet = new Set(members);
  const order = byOrder(idx);
  const unitOf = (sliceIndex: number) => idx.unitOfSlice[sliceIndex];
  const findings: PreflightFinding[] = [];
  const sortKeys = (keys: Iterable<string>) => [...new Set(keys)].sort(order);

  // repeated-invariant: an id the model declares on one slice's element OR a slice doc cites (its
  // Invariants table, a scenario) — per unit, then counted across units. Declaring one id twice
  // in the MODEL is already `invariants/duplicate-id` (an error, so those slices are `not-ready`
  // too); the case nothing flagged before is the doc-side one — two slices' docs each listing
  // "the order has at least one line" under the same id, each implementer deciding alone.
  const byInvariant = new Map<string, Set<string>>();
  const note = (id: string, unit: string) => byInvariant.set(id, (byInvariant.get(id) ?? new Set()).add(unit));
  for (const inv of collectModelInvariants(input.model)) {
    const unit = unitOf(inv.element.sliceIndex);
    if (memberSet.has(unit)) note(inv.id, unit);
  }
  for (const unit of members) {
    const doc = readSliceDoc(input.baseDir, unit);
    if (!doc) continue;
    for (const id of extractInvariantIds(doc.body)) note(id, unit);
  }
  for (const [id, units] of [...byInvariant].sort(([a], [b]) => a.localeCompare(b))) {
    if (units.size < 2) continue;
    const slices = sortKeys(units);
    findings.push({
      kind: "repeated-invariant",
      subject: id,
      slices,
      message: `invariant ${id} appears in ${slices.length} of the engagement's slices (${slices.join(", ")}) — declared in the model or cited in the slice docs; decide once which slice enforces it and how it is verified`,
    });
  }

  // event-without-tag
  for (const el of input.model.elements) {
    if (el.kind !== "event") continue;
    const unit = unitOf(el.sliceIndex);
    if (!memberSet.has(unit) || collectTags(el).length > 0) continue;
    findings.push({
      kind: "event-without-tag",
      subject: el.name,
      slices: [unit],
      message: `event "${el.name}" (${unit}) carries no tag — its entity's consistency boundary is undeclared; fix it in the foundation (an inline \`tag\` field or an element-level \`tag\` clause) before any implementer needs it`,
    });
  }

  // shared-trigger
  const byUi = new Map<string, Set<string>>();
  for (const el of input.model.elements) {
    if (el.kind !== "ui") continue;
    const unit = unitOf(el.sliceIndex);
    if (!memberSet.has(unit)) continue;
    byUi.set(el.name, (byUi.get(el.name) ?? new Set()).add(unit));
  }
  for (const [name, units] of [...byUi].sort(([a], [b]) => a.localeCompare(b))) {
    if (units.size < 2) continue;
    const slices = sortKeys(units);
    findings.push({
      kind: "shared-trigger",
      subject: name,
      slices,
      message: `ui "${name}" triggers commands in ${slices.length} slices (${slices.join(", ")}) — one endpoint obligation with no single owner; name the owning slice (or split the screen) before fan-out`,
    });
  }

  // doc-model-mismatch: one finding per slice, every mismatch message folded in
  const byUnit = new Map<string, string[]>();
  for (const d of acceptanceOf(input).diagnostics) {
    if (!DOC_MODEL_CODES.has(d.code)) continue;
    const unit = members.find((k) => d.refs?.some((r) => r === k || r.startsWith(`${k}/`)));
    if (!unit) continue;
    byUnit.set(unit, [...(byUnit.get(unit) ?? []), d.message]);
  }
  for (const unit of sortKeys(byUnit.keys())) {
    const msgs = byUnit.get(unit)!;
    findings.push({
      kind: "doc-model-mismatch",
      subject: unit,
      slices: [unit],
      message: `slice "${unit}": its doc and the model disagree (${msgs.length} doc↔model finding(s)) — ${msgs.join("; ")}`,
    });
  }

  // shape (GH #282): the advisory shape-family lints (RULES `family: "shape"`) whose refs touch an
  // engagement slice — one finding per rule, naming the engagement slices it spans. A run that
  // straddles the engagement boundary still counts for the member slices it names. GH #595: a
  // finding accepted by a Decisions-log bullet is not in the set, so it raises nothing here.
  for (const code of shapeRuleCodes()) {
    const spanned = new Set<string>();
    for (const d of acceptanceOf(input).diagnostics.filter((x) => x.code === code)) {
      for (const r of d.refs ?? []) {
        const unit = members.find((k) => r === k || r.startsWith(`${k}/`));
        if (unit) spanned.add(unit);
      }
    }
    if (spanned.size === 0) continue;
    const slices = sortKeys(spanned);
    findings.push({
      kind: "shape",
      subject: code,
      slices,
      message: `shape lint ${code} fires on ${slices.length} of the engagement's slices (${slices.join(", ")}) — fix it, or accept it (\`shape-accepted: ${code} <refs> — <reason>\` in .event-modeling.md \`## Decisions log\`; pre-flight reads the log, and an accepted finding is not listed), before fan-out`,
    });
  }

  return findings;
}

export type PlanResult = { ok: true; plan: EngagementPlan } | { ok: false; message: string };

/** Names the engagement keys the current model no longer has as units, or null. */
export function missingKeys(eng: EngagementFile, idx: UnitIndex): string[] {
  return eng.slices.map((e) => e.key).filter((k) => !idx.sliceIndexOf.has(k));
}

export function buildEngagementPlan(input: EngagementModelInput, engagementFile: string, eng: EngagementFile, idx: UnitIndex): PlanResult {
  const preds = unitPredecessors(input.model, idx, { ordering: true });
  const members = eng.slices.map((e) => e.key);
  const memberSet = new Set(members);
  const order = byOrder(idx);
  const inPreds = new Map(members.map((k) => [k, [...(preds.get(k) ?? [])].filter((p) => memberSet.has(p)).sort(order)]));

  // Levels: longest path from an in-engagement root (Kahn's algorithm).
  const level = new Map<string, number>();
  let remaining = [...members];
  while (remaining.length > 0) {
    const next = remaining.filter((k) => inPreds.get(k)!.every((p) => level.has(p)));
    if (next.length === 0) return { ok: false, message: `the engagement's dependency graph has a cycle (loops-to and again-continuation edges already excluded): ${describeCycle(remaining, inPreds)}` };
    for (const k of next) level.set(k, Math.max(-1, ...inPreds.get(k)!.map((p) => level.get(p)!)) + 1);
    remaining = remaining.filter((k) => !level.has(k));
  }

  const entryOf = new Map(eng.slices.map((e) => [e.key, e]));

  const slices: EngagementPlanSlice[] = members.map((key) => {
    const entry = liveEntryOf(input, idx, entryOf.get(key)!);
    const docStatus = idx.docStatus.get(key) ?? null;
    // GH #587: a shipped slice with a unit still to build (its repository was deferred, and is
    // being built now) is not done, so its state is not inferred from the doc.
    const late = finishedHere(entry) ? null : lateUnitsOf(input, idx, key);
    const { state, stateInferred } = effectiveState(entry, (idx.docShipped.get(key) ?? false) && late === null, idx.docOpenRevision.get(key) ?? false);
    const acceptance = acceptanceOf(input);
    const readiness = computeSliceReadiness(input.model, input.refs, input.baseDir, key, input.contract, acceptance.diagnostics, {}, acceptance.accepted);
    const scoped = readiness.scoped;
    // GH #587: a shipped slice is "not ready" only because its doc says `implemented`. With a
    // unit still to build that is no reason to hold it: the spec it builds from was ratified.
    const ready = readiness.ready || (late !== null && readiness.blockedBy.every((c) => c === "slice-ready-status-not-ready"));
    const upstreams = inPreds.get(key)!;
    // In-engagement upstreams impose no hold and no base (MIL-280): they only set the level.
    const unmergedOut = [...(preds.get(key) ?? [])].filter((p) => !memberSet.has(p) && !(idx.docShipped.get(p) ?? false));
    let planHeld: HoldReason | null = null;
    if (state !== "merged") {
      if (!ready) planHeld = "not-ready";
      else if (unmergedOut.length > 0) planHeld = "upstream-outside-engagement-unmerged";
    }
    const tracking = effectiveTracking(idx.docTracking.get(key) ?? null, eng.tracking);
    const sliceName = input.model.slices[idx.sliceIndexOf.get(key) ?? -1]?.name ?? key;
    return {
      key,
      pattern: idx.pattern.get(key) ?? "unknown",
      docStatus,
      ready,
      readyDiagnostics: scoped.map(serializeDiagnostic),
      level: level.get(key)!,
      upstreams,
      branch: `impl/${key}`,
      base: SLICE_BASE,
      planHeld,
      held: planHeld ?? (entry.heldBy === "human" && state === "held" ? "human" : null),
      state,
      stateInferred,
      tracking,
      prTitle: resolvePrTitle(eng.prTitle, tracking, sliceName, key),
    };
  });

  const maxLevel = Math.max(-1, ...slices.map((s) => s.level));
  const levels: EngagementPlanLevel[] = [];
  for (let l = 0; l <= maxLevel; l++) {
    const at = slices.filter((s) => s.level === l).map((s) => s.key);
    levels.push({ level: l, width: at.length, ceiling: eng.parallel, slices: at });
  }
  // Slices listed level by level, model order within a level.
  slices.sort((a, b) => a.level - b.level || order(a.key, b.key));
  const preflight = computePreflight(input, members, idx);
  // GH #334: advisory — a `{key}` template on a keyless slice fell back to the bare default title.
  if (eng.prTitle !== null && eng.prTitle.includes("{key}")) {
    for (const s of slices.filter((x) => x.tracking === null)) {
      preflight.push({
        kind: "pr-title-fallback",
        subject: s.key,
        slices: [s.key],
        message: `slice ${s.key} has no tracking key, so its PR title falls back to "${s.prTitle}" instead of the engagement's prTitle template "${eng.prTitle}"`,
      });
    }
  }
  // GH #455: a context document the engagement names but which does not exist on disk, resolved
  // relative to the current working directory (the same assumption every other em invocation
  // makes about a repo-relative path). Advisory — never a hold, never written to the Ledger.
  for (const path of eng.context) {
    if (existsSync(path)) continue;
    preflight.push({
      kind: "context-missing",
      subject: path,
      slices: members.slice().sort(order),
      message: `context document "${path}" does not exist — add it before fan-out, or remove it from the engagement's context: list`,
    });
  }
  // GH #536: the unit graph, for a model whose code map says where its code lives.
  const places = loadModelPlaces(input.file, input.model, input.refs);
  let units: EngagementPlanUnit[] | undefined;
  if (places.kind === "ok") {
    const elementsOf = (key: string): Element[] => input.model.elements.filter((el) => unitOfElement(input.model, idx, el.id) === key);
    const derived = deriveUnits(input.model, input.refs, input.file, places, slices, elementsOf);
    // GH #537: each node's state. A work unit's is its own Ledger record; a one-unit slice's unit
    // is the slice's. A closing step is done once the slice doc carries a shipped record.
    units = derived.units.map((u) => {
      const slice = slices.find((s) => s.key === u.partOf)!;
      const entry = entryOf.get(u.partOf)!;
      const shippedUnits = shippedUnitsOf(input, idx, u.partOf);
      const late = shippedUnits !== null && shippedUnits.outstanding.length > 0 ? shippedUnits : null;
      const done = finishedHere(entry);
      // GH #587: with a unit still to build, the record is not complete and the step is due
      // again — in a later engagement, not in the one that already finished the slice.
      if (u.kind === "close") {
        const shipped = (idx.docShipped.get(u.partOf) ?? false) && !(idx.docOpenRevision.get(u.partOf) ?? false);
        return { ...u, state: shipped && (late === null || done) ? ("merged" as LedgerState) : ("planned" as LedgerState), pr: null };
      }
      const recorded = entry.units?.find((x) => x.repo === u.repo);
      if (recorded) return { ...u, state: recorded.state, pr: recorded.pr };
      if (shippedUnits !== null) {
        // Still to build. To the engagement that finished the slice it was a deferred unit.
        if (shippedUnits.outstanding.includes(u.repo)) return { ...u, ...(done ? { deferred: true as const } : {}), state: "planned" as LedgerState, pr: null };
        // Named by the shipped record: built and merged, under its own link.
        const link = shippedUnits.links.find((l) => l.repo === u.repo);
        if (link) return { ...u, state: "merged" as LedgerState, pr: link.url };
      }
      // GH #587: a deferred unit is not what the slice's one-line entry records.
      if (u.deferred) return { ...u, state: "planned" as LedgerState, pr: null };
      return entry.units ? { ...u, state: "planned" as LedgerState, pr: null } : { ...u, state: slice.state, pr: entry.pr };
    });
    // GH #587: a unit that waits for a unit in a deferred repository cannot start.
    const deferredIds = new Set(units.filter((u) => u.deferred).map((u) => u.id));
    for (const u of units.filter((x) => x.kind === "unit" && !x.deferred)) {
      const blockedBy = u.dependsOn.filter((d) => deferredIds.has(d));
      if (blockedBy.length === 0) continue;
      preflight.push({
        kind: "unit-waits-on-deferred",
        subject: u.id,
        slices: [u.partOf],
        message: `unit ${u.id} waits for ${blockedBy.join(", ")}, which ${blockedBy.length === 1 ? "is" : "are"} in a repository marked \`deferred: true\` in system.yaml — it cannot start until that repository is built; the slice has no \`public\` element to build against`,
      });
    }
    for (const u of derived.unplaced) {
      preflight.push({
        kind: "element-unplaced",
        subject: u.slice,
        slices: [u.slice],
        message: `slice ${u.slice}: ${u.refs.join(", ")} ${u.refs.length === 1 ? "has" : "have"} no place in code-map.yaml, so ${u.refs.length === 1 ? "it is" : "they are"} in no work unit — run \`em validate\` and place ${u.refs.length === 1 ? "it" : "them"} before dispatch`,
      });
    }
  }
  return { ok: true, plan: { ...(units === undefined ? {} : { units }), file: input.file, engagement: engagementFile, slug: eng.slug, status: eng.status, tracking: eng.tracking, prTitle: eng.prTitle, context: eng.context, parallel: eng.parallel, levels, slices, preflight, ratifyAtHandoff: computeRatifyAtHandoff(input, slices) } };
}

/** Walk predecessors among the unlevelled nodes until one repeats: `a -> b -> a` (upstream
 *  first). Every unlevelled node has an unlevelled predecessor, so the walk always closes. */
function describeCycle(remaining: string[], inPreds: Map<string, string[]>): string {
  const left = new Set(remaining);
  const path: string[] = [];
  let cur = remaining[0];
  while (!path.includes(cur)) {
    path.push(cur);
    cur = inPreds.get(cur)!.find((p) => left.has(p))!;
  }
  const cycle = path.slice(path.indexOf(cur));
  cycle.reverse();
  return [...cycle, cycle[0]].join(" -> ");
}

/** GH #598: the plan nodes that can start now — still `planned`, on a slice that is not held,
 *  with every node they wait for `merged`. */
export function startableUnits<U extends { id: string; partOf: string; state?: string; dependsOn: string[]; deferred?: true }>(units: readonly U[], heldSlices: ReadonlySet<string>): U[] {
  const stateOf = new Map(units.map((u) => [u.id, u.state]));
  return units.filter((u) => u.state === "planned" && !u.deferred && !heldSlices.has(u.partOf) && u.dependsOn.every((d) => stateOf.get(d) === "merged"));
}

export function formatEngagementPlanText(p: EngagementPlan): string {
  const lines = [`engagement "${p.slug}" (${p.status}) — ${p.slices.length} slice(s) in ${p.levels.length} level(s), parallel ${p.parallel}${p.tracking ? `, tracking ${p.tracking}` : ""}`];
  if (p.context.length > 0) lines.push(`context: ${p.context.join(", ")}`);
  for (const lvl of p.levels) {
    lines.push(`level ${lvl.level}: ${lvl.width} slice${lvl.width === 1 ? "" : "s"} (ceiling ${lvl.ceiling})`);
    for (const s of p.slices.filter((x) => x.level === lvl.level)) {
      const held = s.held ? ` · held: ${s.held}` : "";
      const inferred = s.stateInferred ? " (inferred)" : "";
      const track = s.tracking ? ` · tracking: ${s.tracking}` : "";
      lines.push(`  ${s.key} [${s.pattern}] ${s.branch} on ${s.base} · state: ${s.state}${inferred}${held}${track}`);
      // GH #536: the slice's work units (one per repository its code is in), then its closing step.
      for (const u of (p.units ?? []).filter((x) => x.partOf === s.key)) {
        const after = u.dependsOn.length > 0 ? ` · after ${u.dependsOn.join(", ")}` : "";
        // GH #587: not owed — the repository is marked `deferred: true` in system.yaml.
        const deferred = u.deferred ? (u.kind === "close" ? " · deferred: every unit of the slice is" : " · deferred: this repository is not built yet") : "";
        lines.push(
          u.kind === "close"
            ? `    ${u.id} — closing step in the model's repository, ${u.branch}${after}${deferred}`
            : `    ${u.id} — ${u.roots.map((r) => (r === "" ? u.repo : `${u.repo}:${r}`)).join(", ")} · ${u.elements.length} element${u.elements.length === 1 ? "" : "s"}${after}${deferred}`,
        );
      }
    }
  }
  // GH #598 (field proof): levels read as a gate, and a lead held level 1 until level 0 had
  // merged. A node is startable when everything it is "after" has merged; say which those are.
  if (p.units !== undefined) {
    const startable = startableUnits(p.units, new Set(p.slices.filter((x) => x.held).map((x) => x.key)));
    lines.push(
      `startable now: ${startable.length > 0 ? startable.map((u) => u.id).join(", ") : "none"}`,
      `  (a unit or closing step is startable when everything it is "after" has merged. Levels order the reading; they do not gate.)`,
    );
  }
  // GH #239: the one question round before fan-out. Advisory — nothing above is held by it.
  if (p.preflight.length > 0) {
    const perSlice = p.preflight.filter((f) => f.kind === "pr-title-fallback").length;
    const modelWide = p.preflight.length - perSlice;
    const parts = [modelWide > 0 ? `${modelWide} model-wide gap(s) the engagement's slices share — answer once, before dispatch` : null, perSlice > 0 ? `${perSlice} per-slice PR-title advisory(ies)` : null].filter(Boolean);
    lines.push(`pre-flight: ${parts.join("; ")}`);
    for (const f of p.preflight) lines.push(`  ${f.kind}: ${f.message}`);
  }
  // GH #492: ratification is the handoff gate — information, never a hold.
  if (p.ratifyAtHandoff.length > 0) {
    lines.push("reviewed, not yet ratified — ratify together when the storyline is shaped or the slices are about to be dispatched (ratification is the handoff gate; `<name>` is whoever signs off):");
    for (const e of p.ratifyAtHandoff) {
      lines.push(`  ${e.command}${e.meaningFlagRequired ? ' (public-touching: a meaning flag is required — --meaning-unchanged, or --contract-change "<why>")' : ""}`);
    }
  }
  return lines.join("\n");
}

// ---- load + build (shared by the CLI actions and the MCP tools) ----

export function engagementPlanFor(input: EngagementModelInput, slug: string): PlanResult {
  const loaded = loadEngagement(input.file, slug);
  if (!loaded.ok) return loaded;
  const idx = buildUnitIndex(input.model, input.refs, input.baseDir);
  const missing = missingKeys(loaded.file, idx);
  if (missing.length > 0) return { ok: false, message: missingMessage(slug, missing) };
  return buildEngagementPlan(input, loaded.path, loaded.file, idx);
}

/** GH #240: the engagement's member keys plus the unit index, for the foundation check (shared by
 *  the CLI and the MCP tool). Refuses a missing engagement or one naming slices the model lost. */
export function engagementMembersFor(input: { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string }, slug: string): { ok: true; members: string[]; idx: UnitIndex } | { ok: false; message: string } {
  const loaded = loadEngagement(input.file, slug);
  if (!loaded.ok) return loaded;
  const idx = buildUnitIndex(input.model, input.refs, input.baseDir);
  const missing = missingKeys(loaded.file, idx);
  if (missing.length > 0) return { ok: false, message: missingMessage(slug, missing) };
  return { ok: true, members: loaded.file.slices.map((e) => e.key), idx };
}

export type StatusResult = { ok: true; status: EngagementStatus } | { ok: false; message: string };

export function engagementStatusFor(input: { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string }, slug: string): StatusResult {
  const loaded = loadEngagement(input.file, slug);
  if (!loaded.ok) return loaded;
  const idx = buildUnitIndex(input.model, input.refs, input.baseDir);
  const missing = missingKeys(loaded.file, idx);
  if (missing.length > 0) return { ok: false, message: missingMessage(slug, missing) };
  return { ok: true, status: buildEngagementStatus(input.file, loaded.path, loaded.file, idx, (stored) => {
      const entry = liveEntryOf(input, idx, stored);
      return { entry, unitToBuild: !finishedHere(entry) && lateUnitsOf(input, idx, entry.key) !== null };
    }) };
}

export function missingMessage(slug: string, missing: string[]): string {
  return `engagement "${slug}" names slice(s) the model no longer has as a doc-owning slice: ${missing.join(", ")}`;
}

// ---- writes (`new`, `set`, `close`): pure text in, text out; the CLI owns the fs ----

export interface NewEngagementOptions {
  slug: string;
  selector: Selector;
  parallel: number;
  createdBy: string | null;
  /** GH #241: `--tracking` — a ticket key or URL; null/absent when not given. */
  tracking?: string | null;
  /** GH #334: `--pr-title` — a PR title template using `{key}` and `{slice}`; null/absent when not given. */
  prTitle?: string | null;
  /** GH #455: `--context-doc` (repeatable) — repo-relative document paths; `[]`/absent when not given. */
  context?: string[] | null;
  created: string;
}

/** GH #348: `--storyline` pulls in the originating unit of a continuation (`view X again`) slice even
 *  when that unit is declared outside the storyline; say so, one note per (continuation, unit). */
function continuationNotes(model: NormalizedModel, refs: RefsResult, idx: UnitIndex, name: string): string[] {
  const found = findStoryline(model, name);
  if (!found) return [];
  const notes: string[] = [];
  model.slices.forEach((slice, i) => {
    if (storylineOfSlice(model, i) !== found) return;
    for (const el of slice.elements) {
      if (el.kind !== "view" || !el.again) continue;
      const origin = model.byId.get(el.logicalId);
      if (!origin || origin.again || storylineOfSlice(model, origin.sliceIndex) === found) continue;
      const unit = idx.unitOfSlice[origin.sliceIndex];
      const other = storylineOfSlice(model, origin.sliceIndex);
      const from = other ? `storyline "${other.name}"` : "outside any storyline";
      const note = `note: em engagement new: ${refs.sliceKeys[i]} continues ${el.name} from ${from}; its unit ${unit} is selected`;
      if (!notes.includes(note)) notes.push(note);
    }
  });
  return notes;
}

export type NewResult = { ok: true; text: string; units: string[]; warning: string | null } | { ok: false; message: string };

export function buildNewEngagement(input: { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string }, opts: NewEngagementOptions): NewResult {
  if (!SLUG_RE.test(opts.slug)) return { ok: false, message: `invalid slug "${opts.slug}" — expected kebab-case (a-z, 0-9, -)` };
  if (!Number.isInteger(opts.parallel) || opts.parallel < 1) return { ok: false, message: "--parallel must be a positive integer" };
  const tracking = opts.tracking === undefined || opts.tracking === null ? null : opts.tracking.trim();
  if (tracking !== null && (tracking === "" || /[\r\n]/.test(tracking))) return { ok: false, message: "--tracking must be a non-empty single line (a ticket key or URL)" };
  const prTitle = opts.prTitle === undefined || opts.prTitle === null ? null : opts.prTitle.trim();
  if (prTitle !== null && (prTitle === "" || /[\r\n]/.test(prTitle))) return { ok: false, message: "--pr-title must be a non-empty single line (a template using {key} and {slice})" };
  const context = (opts.context ?? []).map((p) => p.trim());
  const badContext = validateContextPaths(context);
  if (badContext) return { ok: false, message: badContext };
  const idx = buildUnitIndex(input.model, input.refs, input.baseDir);
  const sel = resolveSelection(input, idx, opts.selector);
  if (!sel.ok) return sel;
  if (sel.units.length === 0) return { ok: false, message: "the selection is empty — nothing to engage" };
  const preds = unitPredecessors(input.model, idx);
  const components = selectionComponents(sel.units, idx, preds);
  const notes = opts.selector.kind === "storyline" ? continuationNotes(input.model, input.refs, idx, opts.selector.name) : [];
  const warnings = [...notes, ...(components.length > 1 ? [formatComponentsWarning(components)] : [])];
  const fm: EngagementFile = {
    // A file that does not use a feature stays at the version before it, so a teammate or CI on
    // an older em still reads it. Each feature's presence is additive on top of the one before.
    engagementSchemaVersion: context.length > 0 ? ENGAGEMENT_SCHEMA_VERSION : prTitle === null ? "1.1" : "1.2",
    slug: opts.slug,
    model: modelRefFor(engagementPath(input.file, opts.slug), input.file),
    created: opts.created,
    createdBy: opts.createdBy,
    tracking,
    prTitle,
    context,
    parallel: opts.parallel,
    status: "open",
    slices: sel.units.map((key) => ({ key, state: "planned", branch: null, base: null, pr: null })),
  };
  return {
    ok: true,
    text: renderEngagementFile(fm, buildLedgerLines(fm.slices, ledgerFacts(idx, sel.units))),
    units: sel.units,
    warning: warnings.length > 0 ? warnings.join("\n") : null,
  };
}

export interface SetOptions {
  key: string;
  state: string;
  branch?: string;
  base?: string;
  pr?: string;
  /** GH #537: the repo id of the work unit to record (`--unit`). */
  unit?: string;
}

/** GH #537: the repo ids of a slice's work units, from the code map, in the plan's order; `null`
 *  when the model has no code map (every slice is then one unit, and there is no `--unit`).
 *  GH #587: `owed` are the units to build now; `deferred` are in a repository `system.yaml`
 *  marks `deferred: true`, which the Ledger does not record and a slice closes without. */
export function workUnitsOf(input: { file: string; model: NormalizedModel; refs: RefsResult }, idx: UnitIndex, key: string): { owed: string[]; deferred: string[] } | null {
  const places = loadModelPlaces(input.file, input.model, input.refs);
  if (places.kind !== "ok") return null;
  const elementsOf = (k: string): Element[] => input.model.elements.filter((el) => unitOfElement(input.model, idx, el.id) === k);
  const { units } = deriveUnits(input.model, input.refs, input.file, places, [{ key, level: 0, branch: "", base: "", prTitle: "" }], elementsOf);
  const work = units.filter((u) => u.kind === "unit");
  return { owed: work.filter((u) => !u.deferred).map((u) => u.repo), deferred: work.filter((u) => u.deferred).map((u) => u.repo) };
}

/** The repo ids of the work units a slice owes now (see `workUnitsOf`). */
export function workUnitReposOf(input: { file: string; model: NormalizedModel; refs: RefsResult }, idx: UnitIndex, key: string): string[] | null {
  return workUnitsOf(input, idx, key)?.owed ?? null;
}

export type SetResult = { ok: true; changed: boolean; text: string; entry: EngagementSliceEntry } | { ok: false; message: string };

/** R23: any state is settable, same-state-and-fields is a no-op, `merged` is terminal, `held`
 *  records `heldBy: human`. Splices the one entry line and regenerates the Ledger region. */
export function applyEngagementSet(
  input: { file: string; model: NormalizedModel; refs: RefsResult; baseDir: string },
  slug: string,
  text: string,
  eng: EngagementFile,
  opts: SetOptions,
): SetResult {
  if (!isLedgerState(opts.state)) return { ok: false, message: `invalid --state "${opts.state}" — expected one of: ${LEDGER_STATES.join(", ")}` };
  if (eng.status === "closed") return { ok: false, message: `engagement "${slug}" is closed` };
  const current = eng.slices.find((e) => e.key === opts.key);
  if (!current) return { ok: false, message: `slice "${opts.key}" is not in engagement "${slug}"` };
  const idx = buildUnitIndex(input.model, input.refs, input.baseDir);
  // GH #537: a slice whose code is in more than one repository is recorded unit by unit, and its
  // own state follows from its units — so it can only be `merged` when every unit is.
  const repos = workUnitReposOf(input, idx, opts.key);
  // Recorded units make the slice a per-unit one for good, whatever the code map says today:
  // they are never silently folded back into a one-line entry.
  const multi = (repos !== null && repos.length > 1) || current.units !== undefined;
  const recordedRepos = (current.units ?? []).map((u) => u.repo);
  let next: EngagementSliceEntry;
  let raiseVersion = false;
  if (opts.unit !== undefined) {
    // A unit recorded earlier stays settable after the code map moved its code elsewhere, or went away.
    if (repos === null && !recordedRepos.includes(opts.unit)) {
      return { ok: false, message: `--unit ${opts.unit}: the model has no code-map.yaml, so slice "${opts.key}" is one unit — drop --unit` };
    }
    if (repos !== null && workUnitsOf(input, idx, opts.key)?.deferred.includes(opts.unit)) {
      return { ok: false, message: `--unit ${opts.unit}: repo "${opts.unit}" is marked \`deferred: true\` in system.yaml, so slice "${opts.key}" owes no unit there — remove the mark when that repository is being built` };
    }
    if (repos !== null && !repos.includes(opts.unit) && !recordedRepos.includes(opts.unit)) {
      return { ok: false, message: `--unit ${opts.unit}: slice "${opts.key}" has no work unit in repo "${opts.unit}" — its units are in: ${repos.join(", ") || "(none: its elements are unplaced)"}` };
    }
  } else if (!multi && repos !== null && repos.length === 0 && (workUnitsOf(input, idx, opts.key)?.deferred.length ?? 0) > 0) {
    return { ok: false, message: `slice "${opts.key}" owes no work unit: every repository its code is in is marked \`deferred: true\` in system.yaml — there is nothing to record` };
  } else if (multi || current.units) {
    const names = current.units?.map((u) => u.repo) ?? repos ?? [];
    return { ok: false, message: `slice "${opts.key}" has ${names.length} work units (${names.join(", ")}) — record each with --unit <repo>; the slice's state follows from them` };
  }
  if (opts.unit !== undefined && multi) {
    const recorded = new Map((current.units ?? []).map((u) => [u.repo, u]));
    // Every unit the code map gives the slice has a record; one the map no longer gives it is kept.
    const now = repos ?? [];
    const units: EngagementUnitEntry[] = [
      // GH #587: a unit the shipped record already names starts out merged, with its link.
      ...now.map((r) => {
        const shippedLink = shippedUnitsOf(input, idx, opts.key)?.links.find((l) => l.repo === r);
        return recorded.get(r) ?? (shippedLink ? { repo: r, state: "merged" as LedgerState, branch: null, base: null, pr: shippedLink.url } : { repo: r, state: "planned" as LedgerState, branch: null, base: null, pr: null });
      }),
      ...(current.units ?? []).filter((u) => !now.includes(u.repo)),
    ];
    const i = units.findIndex((u) => u.repo === opts.unit);
    const before = units[i];
    const after: EngagementUnitEntry = { repo: before.repo, state: opts.state, branch: opts.branch ?? before.branch, base: opts.base ?? before.base, pr: opts.pr ?? before.pr };
    const sameUnit = JSON.stringify(after) === JSON.stringify(before);
    if (before.state === "merged" && !sameUnit) return { ok: false, message: `unit "${opts.key}@${opts.unit}" is merged — merged is terminal` };
    units[i] = after;
    // The slice follows the units the code map gives it TODAY. A record for a repo the map no
    // longer places the slice in, or one that was deferred since, is kept as history but cannot
    // hold the slice back.
    const live = units.filter((u) => now.includes(u.repo));
    const state = deriveSliceState(live.length > 0 ? live : units);
    // Nothing to write only when the unit AND the slice's derived state are what is recorded.
    if (current.units !== undefined && sameUnit && state === current.state) return { ok: true, changed: false, text, entry: current };
    next = { key: current.key, state, branch: current.branch, base: current.base, pr: current.pr, units };
    if (state === "held") next.heldBy = "human";
    raiseVersion = true;
  } else {
    // One unit (with or without a code map): the entry is the slice's one line, as always.
    next = {
      key: current.key,
      state: opts.state,
      branch: opts.branch ?? current.branch,
      base: opts.base ?? current.base,
      pr: opts.pr ?? current.pr,
    };
    if (opts.state === "held") next.heldBy = "human";
  }
  const same = formatSliceEntryLine(next) === formatSliceEntryLine(current);
  // Per unit, `merged` is terminal on the unit (checked above); the slice's own state is derived.
  if (current.state === "merged" && !same && next.units === undefined) return { ok: false, message: `slice "${opts.key}" is merged — merged is terminal` };
  if (same) return { ok: true, changed: false, text, entry: current };
  const spliced = spliceSliceEntry(text, next);
  if (spliced === null) return { ok: false, message: `slice "${opts.key}"'s slices entry is not on one line — the file was hand-edited; restore the one-line entry shape` };
  const versioned = raiseVersion ? spliceSchemaVersion(spliced, ENGAGEMENT_UNITS_SCHEMA_VERSION) : spliced;
  if (versioned === null) return { ok: false, message: "the engagementSchemaVersion line is missing — the file was hand-edited" };
  const slices = eng.slices.map((e) => (e.key === next.key ? next : e));
  const withLedger = spliceLedger(versioned, buildLedgerLines(slices, ledgerFacts(idx, slices.map((e) => e.key))));
  if (withLedger === null) return { ok: false, message: `the Ledger markers (<!-- GENERATED:${LEDGER_MARKER}:start/end -->) are missing — the file was hand-edited` };
  return { ok: true, changed: true, text: withLedger, entry: next };
}

export type SetContextResult = { ok: true; changed: boolean; text: string; context: string[] } | { ok: false; message: string };

/** GH #455: `set --context-doc` replaces the engagement-level `context:` list wholesale — the
 *  same "a given value replaces" semantics every other `set` input uses. Paths are stored
 *  exactly as given (trimmed only); never checked against the filesystem (`plan`'s pre-flight
 *  does that). A separate write path from `applyEngagementSet`: `context:` lives on the document,
 *  not on one slice's Ledger entry, so it takes no slice key and never touches the Ledger region. */
export function applyEngagementSetContext(slug: string, text: string, eng: EngagementFile, rawPaths: string[]): SetContextResult {
  if (eng.status === "closed") return { ok: false, message: `engagement "${slug}" is closed` };
  const paths = rawPaths.map((p) => p.trim());
  const bad = validateContextPaths(paths);
  if (bad) return { ok: false, message: bad };
  if (paths.length === eng.context.length && paths.every((p, i) => p === eng.context[i])) {
    return { ok: true, changed: false, text, context: eng.context };
  }
  const spliced = spliceContextList(text, paths);
  if (spliced === null) return { ok: false, message: "the engagement file's frontmatter has no parallel: line to anchor on — the file was hand-edited" };
  return { ok: true, changed: true, text: spliced, context: paths };
}

export type CloseResult = { ok: true; changed: boolean; text: string } | { ok: false; message: string };

/** R25: closes only when every slice is merged (recorded or inferred) or gap. */
export function applyEngagementClose(slug: string, text: string, status: EngagementStatus): CloseResult {
  if (status.status === "closed") return { ok: true, changed: false, text };
  if (!status.closable) {
    const open = status.slices.filter((s) => s.state !== "merged" && s.state !== "gap").map((s) => `${s.key} (${s.state})`);
    return { ok: false, message: `engagement "${slug}" is not closable — every slice must be merged or gap; still open: ${open.join(", ")}` };
  }
  const spliced = spliceStatus(text, "closed");
  if (spliced === null) return { ok: false, message: "no status: line in the frontmatter — the file was hand-edited" };
  return { ok: true, changed: true, text: spliced };
}
