// SPDX-License-Identifier: MIT
// Normalizes a parsed AST into a resolved model: stable ids, resolved
// persona/context lanes, and lookup indexes used by layout and validation.

import { AUTOMATION_KINDS, ElementKind, Field, InvariantDecl, ModelNode, TagClause } from "../parser/ast.js";
import { dedupe, slug } from "../util/slug.js";
import { relationOnTimeline } from "./storylines.js";
import { expandAgainSugar } from "../parser/againSugar.js";

/** A declared named type (`type Name { … }`) — its own top-level namespace, separate from
 *  elements (a type and an element may share a name without colliding). */
export interface TypeDecl {
  id: string;
  name: string;
  fields: Field[];
  line: number;
}

/** A field's type string resolved to a declared type, when it names one. */
export interface TypeRef {
  typeDecl: TypeDecl;
  /** True when the field's type is `Name[]` (an array of the referenced type) rather than bare. */
  array: boolean;
}

/** A declared identity scalar (`scalar Name: base`, GH #477) — its own top-level namespace,
 *  same tier as `type` (a scalar and a declared `type` may NOT share a name — see
 *  `scalar-type-name-collision` — but a scalar and an ELEMENT may, same as `type` today).
 *  `base` is kept exactly as written; it is matched against `PUBLIC_SCALAR_TYPES` case-
 *  insensitively wherever it's resolved (`scalar-unknown-base` is the validate error for a
 *  base that doesn't match any entry). */
export interface ScalarDecl {
  id: string;
  name: string;
  base: string;
  line: number;
}

/** A field's type string resolved to a declared scalar, when it names one — bare or `[]`-
 *  suffixed, the same shape `TypeRef` gives declared types. */
export interface ScalarRef {
  scalarDecl: ScalarDecl;
  array: boolean;
}

/** A declared `enum Name { member, … }` (GH #478) — its own top-level namespace, same tier as
 *  `type`/`scalar` (a declared enum may NOT share a name with either — see
 *  `enum-name-collision` — but an enum and an ELEMENT may, same as `type`/`scalar` today).
 *  `members` are kept exactly as written (unquoted, case preserved), in declaration order;
 *  duplicate-member/empty-enum checks live in `em validate`. */
export interface EnumDecl {
  id: string;
  name: string;
  members: string[];
  line: number;
}

/** A field's type string resolved to a declared enum, when it names one — bare or `[]`-
 *  suffixed, the same shape `TypeRef`/`ScalarRef` give declared types/scalars. */
export interface EnumRef {
  enumDecl: EnumDecl;
  array: boolean;
}

export const DEFAULT_PERSONA = "User";
export const DEFAULT_CONTEXT = "Domain";

export interface Element {
  /** GH #421: see `Slice.file`. */
  file?: string;
  id: string;
  kind: ElementKind;
  name: string;
  /** Resolved persona lane (ui only). */
  persona?: string;
  /** Resolved context lane (event only). */
  context?: string;
  /** `resource <Context>` as written (view only, GH #612) — see `model/resources.ts` for the
   *  resource a command or view resolves to. */
  resource?: string;
  /** Source event names (view only). */
  from?: string[];
  /** See ast.ts: the `updates from` subset of `from` (view only). */
  updatesFrom?: string[];
  /** Markdown file holding this element's notes, relative to the .em file. */
  note?: string;
  /** Open question text, flagged red on the diagram until resolved. */
  issue?: string;
  /** Reasoned, ratified deviation between this element and its implementation — the
   *  resolved sibling of `issue` (lint-suppression-with-rationale for conformance). */
  divergence?: string;
  /** Data attributes declared on the element. */
  fields?: Field[];
  sliceIndex: number;
  line: number;
  /** view-only: marks a later timeline instance of an already-declared read model. */
  again?: boolean;
  /** command, event or view: marks this element as part of the published integration surface. */
  public?: boolean;
  /** Element-level `tag` clauses (composite/external) — events only. Inline field identity
   *  tags live on `Field.tag` instead (see `collectTags` for the merged view). */
  tags?: TagClause[];
  /** `renamed from "Old1", "Old2"` on the element's own name — event or command only
   *  (MIL-68). `undefined` when absent. Purely export/codegen metadata: `em diff` never reads
   *  this, and continues reporting a rename as remove+add. */
  renamedFrom?: string[];
  /** `loops-to "View"` clause(s) — event only (MIL-199): the name(s) of an earlier read model
   *  this event re-feeds. `undefined` when absent. See `model/edges.ts`'s
   *  `resolveLoopsToTarget` for resolution and `model/validate.ts` for the earlier-only rule. */
  loopsTo?: string[];
  /** `consumes <modelKey>:<kind>.<slug>[, …]` — translation only (MIL-235): contract refs to
   *  other models' public surface, as written. Never resolved here (compile isolation); `em
   *  system` resolves them. `undefined` when absent. */
  consumes?: string[];
  /** Model-declared `invariant INV-… "rule"` lines — command or event only (MIL-265).
   *  `undefined` when absent. See `collectModelInvariants` for the model-wide list. */
  invariants?: InvariantDecl[];
  /** event-only (GH #278): shared by every alternative of one `event A | B @Ctx` line — the id
   *  of the group's first alternative. The alternatives share one event-lane cell. */
  alternativeGroup?: string;
  /** event-only (GH #596): shared by every event of one `event A & B @Ctx` line or
   *  `allof { … }` block — the id of the group's first event. One command records ALL of them;
   *  they share one event-lane cell. Never set together with `alternativeGroup`. */
  allOfGroup?: string;
  /** GH #287: for a view in a synthesized continuation column, the id of the one `ui` in that
   *  column that displays it (edges wire only to it). Absent everywhere else. */
  consumerId?: string;
  /** id of the first instance of this logical element (== id for everything except later view instances). */
  logicalId: string;
}

export type TagEntryKind = "identity" | "composite" | "external";

/** One tag key in an event's merged tag set, as both `emit/json.ts` (the `tags` export array)
 *  and `validate.ts` (duplicate-key / composite-field-exists rules) need to see it. */
export interface TagEntry {
  key: string;
  kind: TagEntryKind;
  /** identity: `[fieldName]`. composite: the listed field names. external: `null`. */
  fields: string[] | null;
  /** external: the documentation string. identity/composite: `null`. */
  description: string | null;
}

/**
 * Every tag key an element carries, merged from its two sources and ordered per the export
 * contract: inline field identity tags first (`Field.tag === true`, in field declaration
 * order), then element-level `tag` clauses — composite and external — in declaration order
 * (`Element.tags`). Returns `[]` for an element with no tags at all (never null — callers
 * decide their own "no tags" representation, e.g. `emit/json.ts` exports `null` instead).
 * Shared by `emit/json.ts` and `validate.ts` so both see the identical merged view; in
 * practice only ever meaningful for `kind === "event"` (the only kind `tag` clauses can attach
 * to — enforced at parse time), but takes no kind dependency itself.
 */
export function collectTags(element: Element): TagEntry[] {
  const entries: TagEntry[] = [];
  for (const f of element.fields ?? []) {
    if (f.tag === true) entries.push({ key: f.name, kind: "identity", fields: [f.name], description: null });
  }
  for (const t of element.tags ?? []) {
    if (t.kind === "composite") entries.push({ key: t.key, kind: "composite", fields: t.fields ?? [], description: null });
    else entries.push({ key: t.key, kind: "external", fields: null, description: t.description ?? null });
  }
  return entries;
}

export interface Slice {
  name: string;
  index: number;
  /** `source "url"` — link to the ticket/conversation this slice traces back to. */
  source?: string;
  /** Name of the `storyline "…" { … }` block the slice was declared in (GH #277); absent for a
   *  slice outside any storyline. */
  storyline?: string;
  /** GH #287: set on a continuation column synthesized from a `view X again` line written inside
   *  another slice (`host` = index of that slice). Such a slice has no source text of its own, no
   *  doc, and is not listed by `em slice index`; its export key is `<host-key>--again`. */
  synthesized?: { host: number };
  /** GH #421: the storyline model file this slice came from (posix path relative to the root
   *  model's directory); undefined for a slice in the root file. */
  file?: string;
  elements: Element[];
  line: number;
}

/** A `storyline` block (GH #277): a named chapter over a set of slices. */
export interface Storyline {
  name: string;
  /** `source "url"` — the document/ticket this storyline traces back to. */
  source?: string;
  /** `after "Other"` as written — the storyline whose end state this one is read as following. */
  after?: string;
  /** Indexes (into `NormalizedModel.slices`) of the slices declared inside the block, in order. */
  sliceIndexes: number[];
  /** GH #421: the storyline model file holding this storyline's slices; undefined for an inline block. */
  file?: string;
  line: number;
}

export interface ResolvedArrow {
  from: string;
  to: string;
  fromId?: string;
  toId?: string;
  line: number;
}

/** One event a view reads that has no box in a storyline render (GH #625): the event's name and
 *  the storyline its recording slice is in (`undefined` for a slice outside every storyline). */
export interface OutsideSource {
  name: string;
  storyline?: string;
}

export interface NormalizedModel {
  name: string;
  /** Whether `name` came from a `model "Name"` declaration (see `ModelNode.nameDeclared`). */
  nameDeclared: boolean;
  /** `model "Name" owner "Team"[, …]` (MIL-235) — owning team(s) as written; `[]`/absent when
   *  none. Optional so hand-built models (e.g. render/sliceDiagram.ts's extraction) need not
   *  carry it; readers treat absent as `[]`. */
  owner?: string[];
  /** `model "Name" namespace "OperationsApi"` (GH #611) — the contract's TypeSpec namespace as
   *  written; `null`/absent when the header has no clause (the namespace is then the PascalCase
   *  model name). Optional for the same reason `owner` is. */
  namespace?: string | null;
  /** `model "Name" api per-resource` (GH #612) — `"per-resource"` makes `em api generate` emit
   *  one interface per resource; `null`/absent keeps `interface Commands` / `interface Views`. */
  api?: "per-resource" | null;
  personas: string[];
  contexts: string[];
  hasAutomation: boolean;
  slices: Slice[];
  /** `storyline` blocks in document order (GH #277); `[]` for a model that declares none.
   *  Optional so hand-built models (render/sliceDiagram.ts's extraction) need not carry it. */
  storylines?: Storyline[];
  /** Set only on the subset model of a storyline render (render/storylineDiagram.ts, GH #625):
   *  per view id, the `from` / `updates from` sources recorded outside the storyline, in `from`
   *  order. The renderer marks those views and lists the sources in the legend
   *  (render/drawNotes.ts). Absent on a compiled model and on a `--slice` subset. */
  outsideSources?: Map<string, OutsideSource[]>;
  elements: Element[];
  byId: Map<string, Element>;
  /** Normalized display name -> elements with that name (across slices). */
  byName: Map<string, Element[]>;
  arrows: ResolvedArrow[];
  /** Declared named types (`type Name { … }`), in document order. */
  types: TypeDecl[];
  /** Normalized name -> first-declared TypeDecl (references resolve to the first occurrence,
   *  same convention as `byName`). */
  typesByName: Map<string, TypeDecl>;
  /** Declared identity scalars (`scalar Name: base`, GH #477), in document order. */
  scalars: ScalarDecl[];
  /** Normalized name -> first-declared ScalarDecl (same first-wins convention as `typesByName`). */
  scalarsByName: Map<string, ScalarDecl>;
  /** Declared enums (`enum Name { member, … }`, GH #478), in document order. */
  enums: EnumDecl[];
  /** Normalized name -> first-declared EnumDecl (same first-wins convention as `typesByName`). */
  enumsByName: Map<string, EnumDecl>;
}

/** One model-declared invariant with the element that declares it (MIL-265). */
export interface ModelInvariant {
  id: string;
  rule: string | null;
  line: number;
  element: Element;
}

/** The ID shape a model-declared invariant must have (MIL-265, `invariants/malformed-id`): the
 *  documented `INV-<MNEMONIC>-<n>` convention — a 2-4 character uppercase/digit mnemonic and a
 *  number. Deliberately stricter than the doc-body reader's `INV_TOKEN_RE` (cli/coverage.ts),
 *  which keeps accepting a 1.13 doc's bare `INV-1`. */
export const MODEL_INVARIANT_ID_RE = /^INV-[A-Z0-9]{2,4}-[0-9]+$/;

/** Every model-declared invariant, in document order (slice, element, line). */
export function collectModelInvariants(model: NormalizedModel): ModelInvariant[] {
  const out: ModelInvariant[] = [];
  // GH #278: a standalone `invariant` after an alternatives line binds to every alternative — one
  // declaration, so it is collected once per alternative group, not once per alternative.
  const seenInGroup = new Set<string>();
  for (const element of model.elements) {
    for (const inv of element.invariants ?? []) {
      // GH #596: the same for the events of an all-of group.
      const group = sharedCellGroup(element);
      if (group !== undefined) {
        const k = `${element.sliceIndex}|${group}|${inv.id}`;
        if (seenInGroup.has(k)) continue;
        seenInGroup.add(k);
      }
      out.push({ id: inv.id, rule: inv.rule, line: inv.line, element });
    }
  }
  return out;
}

/** The group an event shares its event-lane cell with, or `undefined` for an element with a
 *  cell of its own: an alternatives group (GH #278, one of them is recorded) or an all-of group
 *  (GH #596, every one of them is recorded). The value is the id of the group's first event, so
 *  it is unique to one group; an event is never in both. Layout and drawing treat the two
 *  alike — only the joining word differs (`sharedCellJoin`). */
export function sharedCellGroup(el: Element): string | undefined {
  return el.alternativeGroup ?? el.allOfGroup;
}

/** The word drawn between the events of a shared cell: "or" for alternatives, "and" for all-of. */
export function sharedCellJoin(el: Element): "or" | "and" {
  return el.allOfGroup !== undefined ? "and" : "or";
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalize(ast: ModelNode): NormalizedModel {
  const personas = [...ast.personas];
  const contexts = [...ast.contexts];
  const slices: Slice[] = [];
  const elements: Element[] = [];
  const byId = new Map<string, Element>();
  const byName = new Map<string, Element[]>();
  const usedIds = new Set<string>();
  const firstViewIdByName = new Map<string, string>();
  const firstEventByNameContext = new Map<string, Element>();
  let hasAutomation = false;
  const altLead = new Map<string, string>();

  const makeId = (name: string): string => dedupe(slug(name), usedIds, "_");

  // Types are their own namespace: a separate id set so a type and an element may
  // legitimately share a name/slug without colliding (their ids are never compared
  // against each other, only used as map keys within their own registry).
  const usedTypeIds = new Set<string>();
  const makeTypeId = (name: string): string => dedupe(slug(name), usedTypeIds, "_");
  const types: TypeDecl[] = ast.types.map((t) => ({
    id: makeTypeId(t.name),
    name: t.name,
    fields: t.fields,
    line: t.line,
  }));
  const typesByName = new Map<string, TypeDecl>();
  for (const t of types) {
    const key = normalizeName(t.name);
    if (!typesByName.has(key)) typesByName.set(key, t); // first declaration wins
  }

  // Scalars (GH #477) are their own namespace too, same id-dedup machinery as types — a scalar
  // and a type may legitimately share neither id-registry nor name (that's the
  // scalar-type-name-collision check, validate.ts), but the id itself never collides with a
  // type's just because the slugs match, same isolation types already get from elements.
  const usedScalarIds = new Set<string>();
  const makeScalarId = (name: string): string => dedupe(slug(name), usedScalarIds, "_");
  const scalars: ScalarDecl[] = ast.scalars.map((s) => ({
    id: makeScalarId(s.name),
    name: s.name,
    base: s.base,
    line: s.line,
  }));
  const scalarsByName = new Map<string, ScalarDecl>();
  for (const s of scalars) {
    const key = normalizeName(s.name);
    if (!scalarsByName.has(key)) scalarsByName.set(key, s); // first declaration wins
  }

  // Enums (GH #478) are their own namespace too, same id-dedup machinery as types/scalars — an
  // enum shares neither id-registry nor name with a type or a scalar (that's the
  // enum-name-collision check, validate.ts).
  const usedEnumIds = new Set<string>();
  const makeEnumId = (name: string): string => dedupe(slug(name), usedEnumIds, "_");
  const enums: EnumDecl[] = ast.enums.map((e) => ({
    id: makeEnumId(e.name),
    name: e.name,
    members: e.members,
    line: e.line,
  }));
  const enumsByName = new Map<string, EnumDecl>();
  for (const e of enums) {
    const key = normalizeName(e.name);
    if (!enumsByName.has(key)) enumsByName.set(key, e); // first declaration wins
  }

  expandAgainSugar(ast.slices).forEach((sliceNode, sliceIndex) => {
    const slice: Slice = {
      name: sliceNode.name,
      index: sliceIndex,
      source: sliceNode.source,
      storyline: sliceNode.storyline,
      file: sliceNode.file,
      synthesized: sliceNode.synthesizedFrom !== undefined ? { host: sliceNode.synthesizedFrom } : undefined,
      elements: [],
      line: sliceNode.line,
    };

    for (const el of sliceNode.elements) {
      const element: Element = {
        id: makeId(el.name),
        logicalId: "",
        again: el.again,
        public: el.public,
        kind: el.kind,
        name: el.name,
        sliceIndex,
        line: el.line,
        file: el.file ?? sliceNode.file,
        from: el.from,
        resource: el.resource,
        updatesFrom: el.updatesFrom,
        note: el.note,
        issue: el.issue,
        divergence: el.divergence,
        fields: el.fields,
        tags: el.tags,
        renamedFrom: el.renamedFrom,
        loopsTo: el.loopsTo,
        consumes: el.consumes,
        invariants: el.invariants,
      };
      if (el.alternativeGroup !== undefined) {
        const gk = `${sliceIndex}:${el.alternativeGroup}`;
        element.alternativeGroup = altLead.get(gk) ?? element.id;
        altLead.set(gk, element.alternativeGroup);
      }
      if (el.allOfGroup !== undefined) {
        const gk = `${sliceIndex}:&:${el.allOfGroup}`;
        element.allOfGroup = altLead.get(gk) ?? element.id;
        altLead.set(gk, element.allOfGroup);
      }

      if (el.kind === "ui") {
        const persona = el.persona ?? personas[0] ?? DEFAULT_PERSONA;
        if (!personas.includes(persona)) personas.push(persona);
        element.persona = persona;
      } else if (el.kind === "event") {
        const context = el.context ?? contexts[0] ?? DEFAULT_CONTEXT;
        if (!contexts.includes(context)) contexts.push(context);
        element.context = context;
      } else if (AUTOMATION_KINDS.has(el.kind)) {
        hasAutomation = true;
      }

      if (element.kind === "view") {
        const lkey = normalizeName(element.name);
        const first = firstViewIdByName.get(lkey);
        element.logicalId = first ?? element.id;
        if (!first) firstViewIdByName.set(lkey, element.id);
      } else if (element.kind === "event") {
        // GH #279: the same event recorded by more than one command (same normalised name AND
        // same context) is ONE logical event. Later bare repeats with no field block inherit
        // the first declaration's fields; a differing block stays as declared so validate can
        // report `shared-event-field-mismatch`.
        const ekey = `${element.context ?? ""}\u0000${normalizeName(element.name)}`;
        const first = firstEventByNameContext.get(ekey);
        if (first) {
          element.logicalId = first.id;
          // Inherit the whole declaration (fields, element-level tags, `public`): same fact =
          // same consistency boundary = same publication status.
          if (!element.fields || element.fields.length === 0) element.fields = first.fields;
          if (!element.tags || element.tags.length === 0) element.tags = first.tags;
          if (element.public === undefined) element.public = first.public;
        } else {
          element.logicalId = element.id;
          firstEventByNameContext.set(ekey, element);
        }
      } else {
        element.logicalId = element.id;
      }
      slice.elements.push(element);
      elements.push(element);
      byId.set(element.id, element);
      const key = normalizeName(element.name);
      const bucket = byName.get(key);
      if (bucket) bucket.push(element);
      else byName.set(key, [element]);
    }

    // GH #287: resolve each synthesized view's consumer name to the ui element of this slice.
    for (const el of slice.elements) {
      const want = sliceNode.elements.find((n) => n.kind === "view" && n.name === el.name)?.consumer;
      if (el.kind === "view" && want !== undefined)
        el.consumerId = slice.elements.find((u) => u.kind === "ui" && u.name === want)?.id;
    }

    slices.push(slice);
  });

  if (personas.length === 0) personas.push(DEFAULT_PERSONA);
  if (contexts.length === 0) contexts.push(DEFAULT_CONTEXT);

  const arrows: ResolvedArrow[] = ast.arrows.map((a) => ({
    from: a.from,
    to: a.to,
    fromId: resolveByName(byName, a.from),
    toId: resolveByName(byName, a.to),
    line: a.line,
  }));

  const storylines: Storyline[] = (ast.storylines ?? []).map((st) => ({
    name: st.name,
    source: st.source,
    after: st.after,
    sliceIndexes: slices.filter((sl) => sl.storyline === st.name).map((sl) => sl.index),
    file: st.external ? st.file : undefined,
    line: st.line,
  }));

  const result: NormalizedModel = {
    name: ast.name,
    nameDeclared: ast.nameDeclared,
    owner: [...ast.owner],
    namespace: ast.namespace,
    api: ast.api,
    personas,
    contexts,
    hasAutomation,
    slices,
    storylines,
    elements,
    byId,
    byName,
    arrows,
    types,
    typesByName,
    scalars,
    scalarsByName,
    enums,
    enumsByName,
  };

  // `view X again` continues the instance that is first on the COMPOSED timeline (GH #277): when a
  // storyline declared `after` another sits above it in the file, the referenced storyline's
  // instance still precedes it. Only models with an `after` clause can differ from file order.
  if (storylines.some((st) => st.after !== undefined)) {
    const groups = new Map<string, Element[]>();
    for (const el of elements) {
      if (el.kind !== "view") continue;
      const key = normalizeName(el.name);
      const g = groups.get(key);
      if (g) g.push(el);
      else groups.set(key, [el]);
    }
    for (const group of groups.values()) {
      let first = group[0];
      for (const c of group) {
        if (relationOnTimeline(result, c.sliceIndex, first.sliceIndex) === "before") first = c;
      }
      for (const el of group) el.logicalId = first.id;
    }
  }
  return result;
}

/**
 * Resolve a field's raw type string to a declared type, when it names one — bare (`Name`) or
 * as an array (`Name[]`), matched case/whitespace-insensitively via `normalizeName`. Every
 * other type string (`Money`, `UUID`, `List<LineItem>`, anything undeclared) resolves to
 * `null` and stays exactly as free-text/unchecked as it is today — there is no primitive
 * whitelist, only opportunistic resolution against whatever `type` blocks the model declares.
 * Shared by `validate.ts` (cycle detection) and `emit/json.ts` (`typeRef` export).
 */
export function resolveTypeRef(
  typeStr: string | undefined,
  typesByName: Map<string, TypeDecl>,
): TypeRef | null {
  if (!typeStr) return null;
  const trimmed = typeStr.trim();
  const array = trimmed.endsWith("[]");
  const base = (array ? trimmed.slice(0, -2) : trimmed).trim();
  if (!base) return null;
  const typeDecl = typesByName.get(normalizeName(base));
  return typeDecl ? { typeDecl, array } : null;
}

/**
 * Resolve a field's raw type string to a declared scalar (GH #477's `scalar Name: base`), when
 * it names one — bare or `[]`-suffixed, same matching rule as `resolveTypeRef`. A scalar name
 * and a declared `type` name can never both match (that collision is a validate error,
 * `scalar-type-name-collision`), so this and `resolveTypeRef` are mutually exclusive on any
 * model without that error; callers that need to try both (`resolvePublicType`,
 * `emit/json.ts`'s `fieldExport`) check the declared type first; either order, on a model the
 * error is already red on, is equally well-founded. Shared by `fieldExport` (the `scalarRef`
 * export) and `resolvePublicType` below.
 */
export function resolveScalarRef(
  typeStr: string | undefined,
  scalarsByName: Map<string, ScalarDecl>,
): ScalarRef | null {
  if (!typeStr) return null;
  const trimmed = typeStr.trim();
  const array = trimmed.endsWith("[]");
  const base = (array ? trimmed.slice(0, -2) : trimmed).trim();
  if (!base) return null;
  const scalarDecl = scalarsByName.get(normalizeName(base));
  return scalarDecl ? { scalarDecl, array } : null;
}

/**
 * Resolve a field's raw type string to a declared enum (GH #478's `enum Name { … }`), when it
 * names one — bare or `[]`-suffixed, same matching rule as `resolveTypeRef`/`resolveScalarRef`.
 * An enum name, a declared `type` name and a declared `scalar` name can never all match the
 * same name (that's a validate error, `enum-name-collision`), so this and the other two are
 * mutually exclusive on any model without that error. Shared by `fieldExport` (the `enumRef`
 * export) and `resolvePublicType` below.
 */
export function resolveEnumRef(
  typeStr: string | undefined,
  enumsByName: Map<string, EnumDecl>,
): EnumRef | null {
  if (!typeStr) return null;
  const trimmed = typeStr.trim();
  const array = trimmed.endsWith("[]");
  const base = (array ? trimmed.slice(0, -2) : trimmed).trim();
  if (!base) return null;
  const enumDecl = enumsByName.get(normalizeName(base));
  return enumDecl ? { enumDecl, array } : null;
}

/** One `PUBLIC_SCALAR_TYPES` entry: the TypeSpec type a field of this em type emits as, plus —
 *  when the entry narrows a TypeSpec core type with `@format` (GH #444, #443 ask 1) — the one
 *  scalar declaration `em api generate` must prepend to the namespace, verbatim, before any
 *  field names it. `scalarDecl: null` means the entry maps straight to a TypeSpec core type
 *  with no declaration of its own (the common case). */
export interface PublicScalarEntry {
  /** The TypeSpec type a field of this em type is emitted as (bare, before any `[]`). */
  tsType: string;
  /** The scalar declaration to prepend when this entry is used, or null for a bare core type. */
  scalarDecl: string | null;
}

/**
 * The fixed public-surface scalar table (MIL-237, briefing R7) — exactly these eleven names,
 * matched case-insensitively, each with the one TypeSpec type `em api generate` emits for it
 * (and, for `uuid`, the `@format` scalar declaration that narrows it — GH #444). Deliberately
 * small and closed: this is NOT a type mapper (no aliases, no generics, no configurable
 * entries). A field of a `public` element must name one of these, `X[]` of one of these or of a
 * declared `type`, or a declared `type` — else `em validate` raises
 * `public-field-type-unresolved`. Internal elements keep free-text types.
 */
export const PUBLIC_SCALAR_TYPES: Readonly<Record<string, PublicScalarEntry>> = Object.freeze({
  string: { tsType: "string", scalarDecl: null },
  text: { tsType: "string", scalarDecl: null },
  int: { tsType: "int32", scalarDecl: null },
  long: { tsType: "int64", scalarDecl: null },
  decimal: { tsType: "decimal", scalarDecl: null },
  boolean: { tsType: "boolean", scalarDecl: null },
  uuid: { tsType: "Uuid", scalarDecl: '@format("uuid") scalar Uuid extends string;' },
  date: { tsType: "plainDate", scalarDecl: null },
  datetime: { tsType: "utcDateTime", scalarDecl: null },
  duration: { tsType: "duration", scalarDecl: null },
  bytes: { tsType: "bytes", scalarDecl: null },
});

/** The table's names in declaration order, as printed in diagnostics and docs. */
export const PUBLIC_SCALAR_TYPE_NAMES: readonly string[] = Object.freeze(Object.keys(PUBLIC_SCALAR_TYPES));

/** A public field's type resolved against the fixed table, a declared identity scalar, a
 *  declared enum, or a declared type. `"identity"` (GH #477) carries the matched `ScalarDecl`
 *  plus `base` (the table key it extends, always a `PUBLIC_SCALAR_TYPES` key) and `tsType`
 *  (that table entry's own TypeSpec type, e.g. `"Uuid"` for a `uuid`-based scalar) — the same
 *  pair `em api generate`'s emitter needs to decide what the identity scalar's own
 *  `scalar X extends …;` declaration extends. `"enum"` (GH #478) carries the matched
 *  `EnumDecl` — an enum emits its own `enum X { … }` declaration, nothing to extend. */
export type PublicTypeResolution =
  | { kind: "scalar"; scalar: string; tsType: string; array: boolean }
  | { kind: "declared"; typeDecl: TypeDecl; array: boolean }
  | { kind: "identity"; scalarDecl: ScalarDecl; base: string; tsType: string; array: boolean }
  | { kind: "enum"; enumDecl: EnumDecl; array: boolean };

/**
 * Resolve a field type string under the strict public-surface rule (R7). Declared types win
 * (same precedence `resolveTypeRef` already gives `em export`'s `typeRef`), then a declared
 * identity scalar (GH #477), then a declared enum (GH #478), then the fixed scalar table, bare
 * or `[]`-suffixed. A declared type, a declared scalar and a declared enum can never all match
 * the same name (`scalar-type-name-collision`/`enum-name-collision` are validate errors
 * precisely so this precedence never has to break a real tie). Anything else — including an
 * absent type, or an identity scalar whose own `base` doesn't resolve in the table
 * (`scalar-unknown-base`, itself a validate error) — is `null`.
 */
export function resolvePublicType(
  typeStr: string | undefined,
  typesByName: Map<string, TypeDecl>,
  scalarsByName: Map<string, ScalarDecl>,
  enumsByName: Map<string, EnumDecl>,
): PublicTypeResolution | null {
  if (!typeStr) return null;
  const declared = resolveTypeRef(typeStr, typesByName);
  if (declared) return { kind: "declared", typeDecl: declared.typeDecl, array: declared.array };
  const scalarRef = resolveScalarRef(typeStr, scalarsByName);
  if (scalarRef) {
    const base = normalizeName(scalarRef.scalarDecl.base);
    const baseEntry = Object.prototype.hasOwnProperty.call(PUBLIC_SCALAR_TYPES, base) ? PUBLIC_SCALAR_TYPES[base] : undefined;
    if (!baseEntry) return null; // scalar-unknown-base: already a validate error elsewhere
    return { kind: "identity", scalarDecl: scalarRef.scalarDecl, base, tsType: baseEntry.tsType, array: scalarRef.array };
  }
  const enumRef = resolveEnumRef(typeStr, enumsByName);
  if (enumRef) return { kind: "enum", enumDecl: enumRef.enumDecl, array: enumRef.array };
  const trimmed = typeStr.trim();
  const array = trimmed.endsWith("[]");
  const base = (array ? trimmed.slice(0, -2) : trimmed).trim().toLowerCase();
  const entry = Object.prototype.hasOwnProperty.call(PUBLIC_SCALAR_TYPES, base) ? PUBLIC_SCALAR_TYPES[base] : undefined;
  return entry ? { kind: "scalar", scalar: base, tsType: entry.tsType, array } : null;
}

/** Resolve an arrow endpoint (given by display name) to an element id. */
export function resolveByName(
  byName: Map<string, Element[]>,
  name: string,
): string | undefined {
  const bucket = byName.get(normalizeName(name));
  return bucket && bucket.length > 0 ? bucket[0].id : undefined;
}
/** GH #344: the commands that record a logical event - every command in every slice where an
 *  instance of the event (first declaration or bare repeat) appears, in timeline order. The one
 *  lookup `fields-completeness/event-field-no-source` and the generated `em-slice-event` region
 *  both use, so a lint verdict and a generated "Source" cell cannot disagree. */
export function recordingCommandsOf(model: NormalizedModel, logicalId: string): Element[] {
  const out: Element[] = [];
  for (const slice of model.slices) {
    if (!slice.elements.some((e) => e.kind === "event" && e.logicalId === logicalId)) continue;
    for (const c of slice.elements) if (c.kind === "command" && !out.includes(c)) out.push(c);
  }
  return out;
}
