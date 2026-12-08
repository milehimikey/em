// SPDX-License-Identifier: MIT
// Generated regions of a slice doc (MIL-266): the parts of `slices/<key>.md` that restate the
// model — each command's field table, each event's payload table, each read model's field table,
// and the slice's model-declared invariants — become marker-delimited regions whose bodies `em`
// writes from the `.em` and keeps in step (`em slice new` fills them, `em slice sync` refreshes
// them in place). Every other section stays authored and is never touched.
//
//   <!-- GENERATED:em-slice-command:start — … -->
//   **Command:** `Submit Order`
//
//   | Field | Type | Required | Rules / Validation |
//   …
//   <!-- GENERATED:em-slice-command:end -->
//
// Region names: `em-slice-command`, `em-slice-event`, `em-slice-view`, `em-slice-invariants`.
// When a slice (or the union of slices a doc is bound to) has several elements of one kind, each
// gets its own region, suffixed with the element's kebab slug (`em-slice-event-order-placed`).
// A kind with no element still gets its one un-suffixed region, holding a one-line "none" note,
// so adding the first element to the model later is a plain `em slice sync`.
//
// The `**Command:**` / `**Event:**` / `- **View:**` marker lines sit INSIDE the regions, so
// catalog/docModelConsistencyValidate.ts keeps reading them exactly as before.
//
// Pure: model in, region bodies (as line arrays, EOL-free) out; doc text in, regions/problems
// out. The CLI (`em slice new`, cli/sliceSync.ts) owns every read and write.

import { Element, NormalizedModel, normalizeName, recordingCommandsOf, resolveTypeRef, sharedCellGroup } from "../model/model.js";
import { againInstancesOf, continuationOf, viewSourceNames } from "../model/continuation.js";
import { RefsResult, computeRefs } from "../model/refs.js";
import { composedRank, storylineOfSlice } from "../model/storylines.js";
import { classifySlicePattern, slicePatternLabel } from "./classify.js";
import { alternativesOf, sharedCellOf } from "../layout/grid.js";
import { kebabSlug } from "../util/slug.js";
import { LenientScenario, parseScenariosLenient } from "./scenarios.js";
import { parseScenarios } from "./scenarios.js";

export const SLICE_REGION_PREFIX = "em-slice-";

export type RegionKind = "story" | "command" | "event" | "view" | "invariants";

/** The template's table header for each element kind's generated field table — the exact
 *  header `slice-doc/structured-section-malformed` compares a region's table against. */
export const REGION_TABLE_HEADERS: Record<"command" | "event" | "view", readonly string[]> = {
  command: ["Field", "Type", "Required", "Rules / Validation"],
  event: ["Field", "Type", "Immutable Fact?", "Source / Notes"],
  view: ["Field", "Type", "Source / Notes"],
};

/** Trailing prose on every region's start marker line — preserved verbatim by `em slice sync`. */
export const REGION_START_NOTE = "generated from the model by `em slice sync`; do not hand-edit";

/** The comment `em slice new` and the template put right after the Invariants region. */
export const INVARIANTS_ELABORATE_COMMENT = "<!-- elaborate below this list; IDs are declared in the model -->";

export interface GeneratedRegion {
  name: string;
  kind: RegionKind;
  /** Body lines, without the marker lines and without EOLs. */
  body: string[];
}

export function regionStartLine(name: string): string {
  return `<!-- GENERATED:${name}:start — ${REGION_START_NOTE} -->`;
}

export function regionEndLine(name: string): string {
  return `<!-- GENERATED:${name}:end -->`;
}

/** The region kind a region name belongs to, or null for a name outside the vocabulary. */
export function regionKindOf(name: string): RegionKind | null {
  const m = /^em-slice-(story|command|event|view|invariants)(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.exec(name);
  if (!m) return null;
  if (m[1] === "invariants" && name !== "em-slice-invariants") return null;
  if (m[1] === "story" && name !== "em-slice-story") return null;
  return m[1] as RegionKind;
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|");
}

function tableHeader(kind: "command" | "event" | "view"): string[] {
  const cols = REGION_TABLE_HEADERS[kind];
  return [`| ${cols.join(" | ")} |`, `|${cols.map((c) => "-".repeat(c.length + 2)).join("|")}|`];
}

const NO_FIELDS = "_No fields declared in the model._";

function commandBody(_model: NormalizedModel, el: Element): string[] {
  const out = [`**Command:** \`${el.name}\``, ""];
  if (!el.fields || el.fields.length === 0) return [...out, NO_FIELDS];
  out.push(...tableHeader("command"));
  for (const f of el.fields) {
    const notes: string[] = [];
    if (f.renamedFrom && f.renamedFrom.length > 0) notes.push(`renamed from ${f.renamedFrom.map((n) => `"${n}"`).join(", ")}`);
    out.push(
      `| ${cell(f.name)} | ${cell(f.type ?? "—")} | ${f.optional === true ? "no" : "yes"} | ${cell(notes.join("; ") || "—")} |`,
    );
  }
  return out;
}

function eventBody(model: NormalizedModel, el: Element): string[] {
  const head = el.context ? `**Event:** \`${el.name}\` → context \`${el.context}\`` : `**Event:** \`${el.name}\``;
  const out = [head, ""];
  if (!el.fields || el.fields.length === 0) return [...out, NO_FIELDS];
  out.push(...tableHeader("event"));
  const commands = model.slices[el.sliceIndex].elements.filter((e) => e.kind === "command");
  for (const f of el.fields) {
    const notes: string[] = [];
    if (f.assigned === true) {
      notes.push("assigned (set by the handler)");
    } else {
      const provides = (c: Element) => (c.fields ?? []).some((cf) => normalizeName(cf.name) === normalizeName(f.name));
      const src = commands.find(provides);
      // GH #344: a field this slice's command lacks may come from another command that records
      // the same logical event (the same union the lint checks); name that command's slice.
      // GH #362: word it as a statement about THIS slice ("not supplied by this command"), so the
      // repeat's doc never reads as if its own command supplied the field.
      const other = src ? undefined : recordingCommandsOf(model, el.logicalId).find(provides);
      notes.push(
        src
          ? `from command \`${src.name}\``
          : other
            ? `not supplied by this command (from \`${other.name}\`, slice "${model.slices[other.sliceIndex].name}")`
            : "{{ }}",
      );
    }
    if (f.tag === true) notes.push("identity tag");
    if (f.optional === true) notes.push("optional");
    if (f.renamedFrom && f.renamedFrom.length > 0) notes.push(`renamed from ${f.renamedFrom.map((n) => `"${n}"`).join(", ")}`);
    out.push(`| ${cell(f.name)} | ${cell(f.type ?? "—")} | yes | ${cell(notes.join("; "))} |`);
  }
  return out;
}

const COLLECTION_VERBS: Record<string, string> = {
  created: "contains", added: "contains", attached: "contains",
  deleted: "omits", removed: "omits", detached: "omits",
  updated: "updates", renamed: "updates", changed: "updates",
};
/** The verb a collection event's trailing word implies, or undefined when it is not in the list. */
function collectionVerb(eventName: string): string | undefined {
  const words = eventName.trim().split(/[\s_-]+|(?=[A-Z])/).filter(Boolean);
  return COLLECTION_VERBS[(words[words.length - 1] ?? "").toLowerCase()];
}

/** An `event A | B @Ctx` line's event region (GH #278): one "records one of" heading, then each
 *  alternative as its own `**Event:**` marker with its own field table. */
function alternativesBody(model: NormalizedModel, lead: Element): string[] {
  const out = ["**Records one of:**", ""];
  alternativesOf(model, lead).forEach((alt, i) => {
    if (i > 0) out.push("");
    out.push(...eventBody(model, alt));
  });
  return out;
}

/** An `event A & B @Ctx` line's or `allof { … }` block's event region (GH #596): one "records
 *  all of" heading, then each event as its own `**Event:**` marker with its own field table —
 *  the alternatives region's layout, so `em-slice` readers split it the same way. */
function allOfBody(model: NormalizedModel, lead: Element): string[] {
  const out = ["**Records all of:**", ""];
  sharedCellOf(model, lead).forEach((ev, i) => {
    if (i > 0) out.push("");
    out.push(...eventBody(model, ev));
  });
  return out;
}

export interface RegionBuildOptions {
  /** The slice the doc belongs to (its own `slices/<key>.md`), for the `em-slice-story` line:
   *  where that slice sits in its storyline. Defaults to the lowest index in `sliceIndices`. */
  storyOwner?: number;
  /** Precomputed refs (slice keys for the story line's prev/next links); computed when absent. */
  refs?: RefsResult;
  /** GH #368: the text of the doc being synced. Its authored scenario blocks retire the collection
   *  scenario stubs they cover (`coversCollectionStub`), so a stub is a prompt only until it is
   *  answered. Omitted for a doc that does not exist yet (`em slice new --wire`). */
  authoredDoc?: string;
}

const squashText = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** `docText` with the interior of every generated region blanked out — the authored text only.
 *  Unbalanced markers (`structured-section-malformed`) leave the text as it is. */
export function authoredTextOf(docText: string): string {
  const scan = scanSliceRegions(docText);
  if (scan.problems.length > 0) return docText;
  const parts: string[] = [];
  let at = 0;
  for (const r of scan.regions) {
    parts.push(docText.slice(at, r.innerStart));
    at = r.innerEnd;
  }
  parts.push(docText.slice(at));
  return parts.join("");
}

/** GH #368: the doc's authored scenario blocks (`## Scenarios…` and `## Delta`, lenient grammar),
 *  read with the generated regions' interiors blanked out — a stub sync itself wrote under the
 *  view's table never counts as covering itself. */
export function authoredScenarios(docText: string): LenientScenario[] {
  return parseScenariosLenient(authoredTextOf(docText));
}

/** GH #368: does an authored scenario cover the stub for `field` after `event`? By title — the
 *  stub's own heading `<field> after <Event>`, compared with case, spacing and punctuation
 *  stripped — or by content: a Given that names the event and the field named anywhere in the
 *  block (title, Given, When or Then). */
export function coversCollectionStub(authored: LenientScenario[], field: string, event: string): boolean {
  const stubTitle = squashText(`${field} after ${event}`);
  const f = squashText(field);
  const e = squashText(event);
  return authored.some((s) => {
    if (squashText(s.title) === stubTitle) return true;
    const givenNamesEvent = s.given.some((g) => squashText(g).includes(e));
    const namesField = [s.title, ...s.given, ...s.when, ...s.then].some((t) => squashText(t).includes(f));
    return givenNamesEvent && namesField;
  });
}

function viewBody(model: NormalizedModel, el: Element, authored?: LenientScenario[]): string[] {
  // The union across every `again` instance (GH #280): each instance lists only the NEW events.
  const sources = viewSourceNames(model, el);
  // Each later event is annotated with the slice of the `again` instance that adds it; the
  // originating instance's events carry no annotation.
  const origin = model.byId.get(el.logicalId) ?? el;
  const via = new Map<string, string>();
  const originNames = new Set((origin.from ?? []).map(normalizeName));
  for (const inst of againInstancesOf(model, origin)) {
    for (const n of inst.from ?? []) {
      const k = normalizeName(n);
      if (!originNames.has(k) && !via.has(k)) via.set(k, model.slices[inst.sliceIndex].name);
    }
  }
  const built =
    sources.length > 0
      ? sources
          .map((s) => {
            const slice = via.get(normalizeName(s));
            return slice === undefined ? `"${s}"` : `"${s}" (via "${slice}")`;
          })
          .join(", ")
      : "—";
  const out = [`- **View:** \`${el.name}\` built from events: ${built}`, ""];
  if (!el.fields || el.fields.length === 0) return [...out, NO_FIELDS];
  out.push(...tableHeader("view"));
  const sourceEvents: Element[] = [];
  for (const s of sources) {
    const ev = (model.byName.get(normalizeName(s)) ?? []).find((e) => e.kind === "event");
    if (ev) sourceEvents.push(ev);
  }
  const collections: { field: string; events: string[] }[] = [];
  for (const f of el.fields) {
    let note: string;
    const resolved = resolveTypeRef(f.type, model.typesByName);
    if (f.derived === true && resolved?.array === true && f.derivedFrom && f.derivedFrom.length > 0) {
      // Collection of a declared type, fed by child events (GH #288).
      note = `Collection of \`${resolved.typeDecl.name}\`, fed by ${f.derivedFrom.map((n) => `\`${n}\``).join(", ")}`;
      collections.push({ field: f.name, events: f.derivedFrom });
    } else if (f.derived === true) {
      note = f.derivedFrom && f.derivedFrom.length > 0 ? `Derived from ${f.derivedFrom.map((n) => `"${n}"`).join(", ")}` : "Derived";
    } else {
      const src = sourceEvents.find((ev) => (ev.fields ?? []).some((ef) => normalizeName(ef.name) === normalizeName(f.name)));
      note = src ? `from event \`${src.name}\`` : "{{ }}";
    }
    // GH #585: an optional field says so, as the event table does — whether a field can be
    // absent is what the screen's implementer has to match.
    if (f.optional === true) note += "; optional";
    out.push(`| ${cell(f.name)} | ${cell(f.type ?? "—")} | ${cell(note)} |`);
  }
  // Behaviour of a collection lives in scenarios, not the model (GH #288): one NEUTRAL stub per
  // named event (order is not significant). The verb is pre-filled only when the event name ends
  // in a known word; otherwise the placeholder stays. The region is generated and read-only, so
  // the author copies the stubs into `## Scenarios` and completes them there — and once a stub
  // is covered there, sync retires it (GH #368): a stub is a prompt, not content, and a prompt
  // that has been answered is noise (and a `{{ }}` the placeholder warning keeps reporting).
  for (const c of collections) {
    const pending = authored ? c.events.filter((e) => !coversCollectionStub(authored, c.field, e)) : c.events;
    if (pending.length === 0) continue;
    out.push("", `Scenario stubs for \`${c.field}\` (copy into \`## Scenarios\` and complete them there):`, "");
    for (const e of pending) {
      const verb = collectionVerb(e) ?? "{{ contains / omits / updates }}";
      out.push(
        `### Scenario: ${c.field} after ${e}`,
        `- **Given:** \`${e}\` {{ }}`,
        "- **When:** {{ the view is queried }}",
        `- **Then:** \`${c.field}\` ${verb} {{ }}`,
        "",
      );
    }
  }
  return out;
}

function noneBody(kind: "command" | "event" | "view"): string[] {
  const word = kind === "view" ? "read model" : kind;
  return [`_This slice has no ${word} in the model._`];
}

/**
 * The generated regions a doc bound to `sliceIndices` (one slice, or the union a MIL-121
 * cross-covered doc / a MIL-208 continuation resolves to) should carry, in template order:
 * commands, events, views, invariants. Elements are taken in slice order then declaration
 * order; the first instance of a repeated view (`again`) owns the row (its sources are the
 * union across instances, GH #280), and two elements of one kind with the same slug only the
 * first.
 */
export function buildSliceRegions(model: NormalizedModel, sliceIndices: number[], opts: RegionBuildOptions = {}): GeneratedRegion[] {
  const ordered = [...sliceIndices].sort((a, b) => a - b);
  const authored = opts.authoredDoc === undefined ? undefined : authoredScenarios(opts.authoredDoc);
  const elements: Element[] = [];
  for (const i of ordered) elements.push(...model.slices[i].elements);

  const regions: GeneratedRegion[] = [
    { name: `${SLICE_REGION_PREFIX}story`, kind: "story", body: [storyLine(model, opts.storyOwner ?? ordered[0], opts.refs)] },
  ];
  for (const kind of ["command", "event", "view"] as const) {
    const seenLogical = new Set<string>();
    const seenSlug = new Set<string>();
    const els: Element[] = [];
    for (const el of elements) {
      if (el.kind !== kind) continue;
      // A non-first alternative is rendered inside its lead's region (alternativesBody).
      if (el.alternativeGroup !== undefined && el.alternativeGroup !== el.id) continue;
      // GH #596: likewise a non-first event of an all-of group (allOfBody).
      if (el.allOfGroup !== undefined && el.allOfGroup !== el.id) continue;
      if (seenLogical.has(el.logicalId)) continue;
      seenLogical.add(el.logicalId);
      const s = kebabSlug(el.name);
      if (seenSlug.has(s)) continue;
      seenSlug.add(s);
      els.push(el);
    }
    const eventRegion = (m: NormalizedModel, e: Element): string[] =>
      e.alternativeGroup !== undefined ? alternativesBody(m, e) : e.allOfGroup !== undefined ? allOfBody(m, e) : eventBody(m, e);
    const build = kind === "command" ? commandBody : kind === "event" ? eventRegion : (m: NormalizedModel, e: Element) => viewBody(m, e, authored);
    if (els.length === 0) {
      regions.push({ name: `${SLICE_REGION_PREFIX}${kind}`, kind, body: noneBody(kind) });
    } else if (els.length === 1) {
      regions.push({ name: `${SLICE_REGION_PREFIX}${kind}`, kind, body: build(model, els[0]) });
    } else {
      for (const el of els) regions.push({ name: `${SLICE_REGION_PREFIX}${kind}-${kebabSlug(el.name)}`, kind, body: build(model, el) });
    }
  }

  const invEntries: { slice: number; line: number; text: string }[] = [];
  const seenAltInv = new Set<string>();
  for (const el of elements) {
    if (el.kind !== "command" && el.kind !== "event") continue;
    for (const inv of el.invariants ?? []) {
      let suffix = "";
      const group = sharedCellGroup(el);
      if (group !== undefined) {
        // GH #278: a rule every alternative carries is one rule (listed once); one declared inside
        // a `oneof` binds to its own alternative only, and the list says so. GH #596: the same
        // for the events of an all-of group and a rule declared inside `allof`.
        const alts = elements.filter((e) => e.sliceIndex === el.sliceIndex && sharedCellGroup(e) === group);
        if (alts.every((e) => (e.invariants ?? []).some((i) => i.id === inv.id))) {
          const k = `${el.sliceIndex}|${group}|${inv.id}`;
          if (seenAltInv.has(k)) continue;
          seenAltInv.add(k);
        } else {
          suffix = ` — binds to \`${el.name}\` only`;
        }
      }
      // `**INV-X**` + an em-dash — deliberately NOT the `**INV-X:**` declaring label
      // (invariants/declared-in-both): the model declares the ID, this list only restates it.
      invEntries.push({
        slice: el.sliceIndex,
        line: inv.line,
        text: (inv.rule ? `- **${inv.id}** — ${inv.rule}` : `- **${inv.id}**`) + suffix,
      });
    }
  }
  // Source order (the alternatives' shared rules are cloned onto each alternative, so element
  // order alone would put them out of place).
  invEntries.sort((x, y) => x.slice - y.slice || x.line - y.line);
  const invLines = invEntries.map((e) => e.text);
  regions.push({
    name: `${SLICE_REGION_PREFIX}invariants`,
    kind: "invariants",
    body: invLines.length > 0 ? invLines : ["_No invariants declared in the model._"],
  });
  return regions;
}

/**
 * The `em-slice-story` line (owner ruling 2026-11-03, "In the story"): where this slice sits in
 * its storyline, with prev/next links, so a reader opening the doc knows what came before and
 * what comes next. `Step 3 of 12 in **Borrow and return a tool** · after [Check Out Tool](./check-out-tool.md)
 * · before [Return Tool](./return-tool.md) · State Change`. The steps are the storyline's slices
 * on the composed timeline (continuation columns synthesized from an inline `again` excluded); a
 * neighbour that is a continuation slice (no doc of its own) is named, not linked. A model with
 * no storylines counts the whole timeline. No lifecycle status here: that is frontmatter, and a
 * status flip must never make this generated line stale.
 */
export function storyLine(model: NormalizedModel, ownerIdx: number, refs: RefsResult = computeRefs(model)): string {
  const slice = model.slices[ownerIdx];
  const storyline = storylineOfSlice(model, ownerIdx);
  const members = (storyline ? [...storyline.sliceIndexes] : model.slices.map((_, i) => i))
    .filter((i) => !model.slices[i].synthesized)
    .sort((a, b) => composedRank(model, a) - composedRank(model, b));
  const pos = members.indexOf(ownerIdx);
  const mention = (i: number): string =>
    continuationOf(model, refs, i) ? model.slices[i].name : `[${model.slices[i].name}](./${refs.sliceKeys[i]}.md)`;
  const parts = [`Step ${pos + 1} of ${members.length}${storyline ? ` in **${storyline.name}**` : ""}`];
  parts.push(pos > 0 ? `after ${mention(members[pos - 1])}` : "the story starts here");
  parts.push(pos < members.length - 1 ? `before ${mention(members[pos + 1])}` : "the story ends here");
  parts.push(slicePatternLabel(classifySlicePattern(slice)));
  return parts.join(" · ");
}

/** The template's placeholder regions — what `em slice new` writes when it has no model to fill
 *  them from (no `--wire`). `em slice sync` fills them once the doc is bound. */
export function placeholderRegions(): GeneratedRegion[] {
  return [
    { name: "em-slice-story", kind: "story", body: ["_Run `em slice sync` to place this slice in its story._"] },
    {
      name: "em-slice-command",
      kind: "command",
      body: [
        "**Command:** `{{Command Name}}`",
        "",
        ...tableHeader("command"),
        "| {{field}} | {{Type}} | {{yes/no}} | {{constraints, formats, ranges}} |",
      ],
    },
    {
      name: "em-slice-event",
      kind: "event",
      body: [
        "**Event:** `{{Event Name}}` → context `{{Context}}`",
        "",
        ...tableHeader("event"),
        "| {{field}} | {{Type}} | {{yes/no}} | {{where the value comes from}} |",
      ],
    },
    {
      name: "em-slice-view",
      kind: "view",
      body: [
        '- **View:** `{{View Name}}` built from events: {{"Event A", "Event B"}}',
        "",
        ...tableHeader("view"),
        "| {{field}} | {{Type}} | {{which event field it's copied from, or `Derived: <rule>`}} |",
      ],
    },
    {
      name: "em-slice-invariants",
      kind: "invariants",
      body: ['- **INV-{{MNEMONIC}}-1** — {{rule, as declared by `invariant INV-{{MNEMONIC}}-1 "rule"` in the model}}'],
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Reading regions back out of a doc.

export interface RegionSpan {
  name: string;
  /** Offset of the first byte AFTER the start marker line's text (its EOL starts here). */
  innerStart: number;
  /** Offset of the first byte of the end marker line. */
  innerEnd: number;
  /** The text between the two marker lines, without the EOL that ends the start line and the
   *  EOL before the end line — the region's body. */
  body: string;
}

export interface RegionScan {
  regions: RegionSpan[];
  /** Balance problems; when non-empty, `regions` must not be rewritten. */
  problems: string[];
}

const MARKER_LINE_RE = /^<!-- GENERATED:(em-slice-[A-Za-z0-9-]+):(start|end)\b[^\r\n]*$/gm;

/** Find every `em-slice-*` region in `text` (a whole doc or its body), checking that markers are
 *  balanced: every start has its end, no region opens inside another, and no name repeats. */
export function scanSliceRegions(text: string): RegionScan {
  const regions: RegionSpan[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let open: { name: string; innerStart: number } | null = null;
  for (const m of text.matchAll(MARKER_LINE_RE)) {
    const name = m[1];
    const which = m[2];
    const lineStart = m.index!;
    if (which === "start") {
      if (open) {
        problems.push(`region "${name}" starts inside region "${open.name}" (no end marker for "${open.name}" before it)`);
        open = null;
      }
      if (seen.has(name)) problems.push(`region "${name}" appears more than once`);
      seen.add(name);
      if (regionKindOf(name) === null) problems.push(`region "${name}" is not a known generated region (em-slice-story, em-slice-command|event|view[-<slug>], em-slice-invariants)`);
      open = { name, innerStart: lineStart + m[0].length };
    } else {
      if (!open) {
        problems.push(`end marker for region "${name}" has no start marker`);
        continue;
      }
      if (open.name !== name) {
        problems.push(`region "${open.name}" is closed by the end marker of "${name}"`);
        open = null;
        continue;
      }
      const raw = text.slice(open.innerStart, lineStart);
      const body = raw.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      regions.push({ name, innerStart: open.innerStart, innerEnd: lineStart, body });
      open = null;
    }
  }
  if (open) problems.push(`region "${open.name}" has no end marker`);
  return { regions, problems };
}

const PLACEHOLDER_RE = /\{\{[\s\S]*?\}\}/g;

/** GH #347: every generated region whose body holds an unresolved `{{ … }}` placeholder, with the
 *  count of placeholders in it, in doc order — the facts behind
 *  `slice-doc/generated-region-placeholder`. Empty for a doc with no regions or with unbalanced
 *  markers (`slice-doc/structured-section-malformed` reports those). A nested placeholder such as
 *  `{{rule … {{MNEMONIC}} …}}` counts by its outermost-first non-overlapping matches. */
export function generatedRegionPlaceholders(text: string): Array<{ region: string; count: number }> {
  const scan = scanSliceRegions(text);
  if (scan.problems.length > 0) return [];
  const out: Array<{ region: string; count: number }> = [];
  for (const r of scan.regions) {
    const count = (r.body.match(PLACEHOLDER_RE) ?? []).length;
    if (count > 0) out.push({ region: r.name, count });
  }
  return out;
}

/** Splits a markdown table row into trimmed cells on unescaped pipes only, then unescapes `\|`
 *  in each cell — the inverse of `cell()`, so a union type like `"a" | "b"` that sync wrote as
 *  `"a" \| "b"` reads back as the one cell it is. The shared row splitter for every doc-table
 *  reader (MIL-285). */
export function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, "|").trim());
}

/** A field-table region's header problem, or null when its first table's header matches the
 *  template's (or the region holds no table at all — an element with no fields). */
function tableHeaderProblem(region: RegionSpan): string | null {
  const kind = regionKindOf(region.name);
  if (kind === null || kind === "invariants") return null;
  const lines = region.body.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|/.test(lines[i + 1])) continue;
    if (!splitCells(lines[i + 1]).every((c) => /^:?-+:?$/.test(c))) continue;
    const got = splitCells(lines[i]);
    if (kind === "story") return null; // no table in the story region
    const want = REGION_TABLE_HEADERS[kind];
    if (got.length === want.length && got.every((c, j) => c === want[j])) return null;
    return `region "${region.name}"'s table header is "| ${got.join(" | ")} |" — expected "| ${want.join(" | ")} |"`;
  }
  return null;
}

/**
 * Every structural problem in a slice doc's generated regions and authored scenarios — the facts
 * behind `slice-doc/structured-section-malformed` and its `--slice-ready` twin. Empty for a doc
 * with no `em-slice-*` markers and no `### Scenario:` blocks (every 1.13-style doc).
 */
export function findStructuredSectionProblems(body: string): string[] {
  const scan = scanSliceRegions(body);
  const problems = [...scan.problems];
  if (scan.problems.length === 0) {
    for (const region of scan.regions) {
      const p = tableHeaderProblem(region);
      if (p) problems.push(p);
    }
  }
  problems.push(...parseScenarios(body).problems);
  return problems;
}
