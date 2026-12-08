// SPDX-License-Identifier: MIT
// Abstract syntax tree produced by the parser.

export type ElementKind =
  | "ui"
  | "command"
  | "view"
  | "event"
  | "automation"
  | "processor"
  | "saga"
  | "translation";

/** Element keywords that live in the automation band (top). */
export const AUTOMATION_KINDS: ReadonlySet<ElementKind> = new Set([
  "automation",
  "processor",
  "saga",
  "translation",
]);

/** A data attribute on an element, e.g. `total: Money`. */
export interface Field {
  name: string;
  /** Optional type annotation after a `:`. */
  type?: string;
  /** Trailing `?` on the field name (`name?: Type`, MIL-237): the field may be absent. Fields
   *  are required by default; `undefined` when not marked. Drives `em api generate`'s
   *  `name?: T` and `em api check`'s required↔optional breaking rules. */
  optional?: boolean;
  /** Trailing `tag` clause on the field line (event fields only): marks this field as an
   *  identity tag — the tag key defaults to the field's own name. Merged with any
   *  element-level `tag` clauses (`ElementNode.tags`) at export time via `model/model.ts`'s
   *  `collectTags`, rather than normalized into that array here — keeps the field's own
   *  `tag` flag visible right next to the field it marks. */
  tag?: boolean;
  /** Trailing `renamed from "Old1", "Old2"` clause on the field line (event/command fields
   *  only, MIL-68): the prior name(s) this field was known as, most-recent-first, for
   *  payload-conversion codegen at handling time. `undefined` when absent — a declared
   *  type's fields can never carry this clause (it can't parse there), so they always export
   *  it as `null` (see `emit/json.ts`'s `fieldExport`). Purely export/codegen metadata —
   *  `em diff` still reports a rename as remove+add (see `ElementNode.renamedFrom`). */
  renamedFrom?: string[];
  /** Trailing `assigned` clause on the field line (event fields only, MIL-148): marks this
   *  field as system-assigned — set by the server/handler, never supplied by a triggering
   *  command — so `fields-completeness/event-field-no-source` never checks it against the
   *  slice's commands. Still visible to view↔event field tracing; the marker only narrows
   *  the event↔command completeness check, not the view-facing one. */
  assigned?: boolean;
  /** Trailing `derived` clause on the field line (view fields, and `type` fields used as collection elements, MIL-200 / GH #382): marks this
   *  field as computed from which events have landed, rather than copied from a single
   *  source event's payload — so `fields-completeness/view-field-no-source` never checks it
   *  against the view's source events. Optionally traced: `derivedFrom` names the event(s)
   *  whose arrival the value depends on (`derived from "Event A", "Event B"`); when given,
   *  `em validate` still checks something — every named event must resolve among the view's
   *  actual sources (see `model/validate.ts`'s `derived-from-unresolved`). `undefined` when
   *  absent. */
  derived?: boolean;
  /** The event name(s) a `derived from "Event A", "Event B"` clause traces to, in declaration
   *  order — `undefined` on a bare `derived` (no traced source) or when the field carries no
   *  `derived` clause at all. See `Field.derived`. */
  derivedFrom?: string[];
  /** The source path a `derived from values[].attributeValueId` clause names (GH #383): a
   *  dotted path, each segment an identifier optionally suffixed `[]`, into the collection
   *  field's named source event(s). Set only on a `type` field used as a collection element,
   *  and only on the UNQUOTED path form — the quoted `derivedFrom` form and this one are
   *  mutually exclusive. When set, `derived` is also `true`, and `model/validate.ts` resolves
   *  the path against the view's named source events (the path must exist on an event and the
   *  leaf field's type must match this field's). `undefined` otherwise. */
  derivedPath?: string;
}

/** Kind of an element-level `tag` clause (`ElementNode.tags`) — the inline field `tag` (identity)
 *  isn't one of these; it lives on `Field.tag` instead and is merged in only at export/validate
 *  time (see `model/model.ts`'s `collectTags`). */
export type TagClauseKind = "composite" | "external";

/** An element-level `tag` clause — `tag <key> from a, b` (composite) or
 *  `tag <key> external "text"` (external). Events only (MIL-66). Declared either as a
 *  trailing clause on the element (same family as `note`/`issue`, via `extractClauses`) or as
 *  one or more standalone `tag ...` lines immediately following the event inside a slice body.
 *  Multiple accumulate, in declaration order. */
export interface TagClause {
  /** The declared tag key (bare identifier, unquoted). */
  key: string;
  kind: TagClauseKind;
  /** composite only: the ≥2 field names forming this tag key, in declaration order. */
  fields?: string[];
  /** external only: free-text documentation of how this tag would be computed — never parsed. */
  description?: string;
  line: number;
}

export interface ElementNode {
  /** GH #421: see `SliceNode.file`. Set by the loader. */
  file?: string;
  kind: ElementKind;
  name: string;
  /** `event A | B @Ctx` (GH #278), parse-time only: the names after the first alternative,
   *  until the slice closes and the parser expands them into sibling events. Never present in
   *  a finished AST. */
  alternativeNames?: string[];
  /** Alternative events (GH #278): the lead alternative's name, shared by every alternative of
   *  one `event A | B @Ctx` line — one command, one of several facts. */
  alternativeGroup?: string;
  /** `event A & B @Ctx` (GH #596), parse-time only: the names after the first event of an
   *  all-of line, until the slice closes and the parser expands them into sibling events. Never
   *  present in a finished AST. */
  allOfNames?: string[];
  /** All-of events (GH #596): the lead event's name, shared by every event of one
   *  `event A & B @Ctx` line or `allof { … }` block — one command records every one of them.
   *  Never set together with `alternativeGroup`. */
  allOfGroup?: string;
  /** @Persona tag — only meaningful for `ui`. */
  persona?: string;
  /** @Context tag — only meaningful for `event`. */
  context?: string;
  /** `resource Orders` / `resource "Order Management"` — view only (GH #612): the context whose
   *  resource this read model belongs to, overriding the default (the context of its first
   *  source). As written; `em validate` checks it names a context (`view-resource-unknown-context`). */
  resource?: string;
  /** `from "Event", "Event2"` — only meaningful for `view`. */
  from?: string[];
  /** `updates from "Event A", "Event B"` (view only): the subset of `from` that keeps rows
   *  current or removes them rather than putting work on the list. The parser folds these
   *  names into `from` too, so every source-reading consumer sees them unchanged; only the
   *  renderer (dashed link, legend row) and the export (`updatesFrom`) tell them apart. */
  updatesFrom?: string[];
  /** `note "path.md"` — markdown file holding this element's notes. */
  note?: string;
  /** `issue "text"` — an open question, flagged red on the diagram until resolved. */
  issue?: string;
  /** `divergence "text"` — a reasoned, ratified deviation between this element and its
   *  implementation. Distinct from `issue`: this is the *resolved* state (lint-suppression-
   *  with-rationale for conformance), not an open question. */
  divergence?: string;
  /** Data attributes declared in a `{ … }` block on the element. */
  fields?: Field[];
  /** view-only: a later timeline instance of an already-declared read model. */
  again?: boolean;
  /** `shown on "Screen"` — `view … again` only (GH #287): the consumer screen of the continuation
   *  column synthesized from an `again` line written inside an ordinary slice. */
  shownOn?: string;
  /** Set by the again-sugar expansion on a view of a synthesized continuation column: the NAME of
   *  the `ui` in that column that displays it (GH #287). Never written by the parser. */
  consumer?: string;
  /** `public` — command, event or view: marks this element as part of the published
   *  integration surface (a command as the write API — MIL-237 — an event as a contract, a
   *  view as a public read API's response shape), as opposed to an internal-only element. */
  public?: boolean;
  /** Element-level `tag` clauses (composite/external) — events only. `undefined`/absent when
   *  none are declared; inline field identity tags live on `Field.tag` instead, not here. */
  tags?: TagClause[];
  /** `renamed from "Old1", "Old2"` on the element's own name — event or command only (MIL-68):
   *  the prior name(s) this element was known as, most-recent-first. Codegen/export metadata
   *  for payload conversion — `em diff` deliberately does NOT infer a rename from this (stays
   *  remove+add, no-inference philosophy); this is purely additive metadata a consumer opts
   *  into reading. `undefined` when absent. */
  renamedFrom?: string[];
  /** `loops-to "View"` clause(s) — event only (MIL-199): the name(s) of an earlier read model
   *  this event re-feeds, e.g. a poll/retry loop where a later fact must re-trigger an
   *  automation that already ran. Repeatable (`loops-to "A" loops-to "B"`), in declaration
   *  order. Deliberately not drawn as an arrow — the timeline's forward-only laws stay intact;
   *  this is a labeled legend entry instead (see `render/drawNotes.ts`). `undefined` when
   *  absent. See `model/validate.ts` for the "target must be strictly earlier" rule and
   *  `model/edges.ts`'s `resolveLoopsToTarget`. */
  loopsTo?: string[];
  /** `consumes <modelKey>:<kind>.<slug>[, …]` — translation only (MIL-235): the other models'
   *  `public` event/view this boundary-crossing reaction binds to, as unquoted contract refs
   *  (`model/qualifiedRef.ts`'s `parseContractRef` grammar), in declaration order. Versionless
   *  and consumer-side: the producer never names its consumers. Resolved ONLY by `em system`
   *  (src/system/verify.ts) — compiling this model never reads the producer (MIL-194 compile
   *  isolation), so `em validate` checks the grammar and nothing else. `undefined` when absent. */
  consumes?: string[];
  /** Standalone `invariant INV-ORD-1 "rule"` lines — command or event only (MIL-265): the
   *  business rules guarding the decision this element records, declared in the model rather
   *  than only in a slice doc's prose. Multiple lines accumulate in declaration order. The ID
   *  is kept verbatim (its `INV-<MNEMONIC>-<n>` shape is `em validate`'s
   *  `invariants/malformed-id` check, not a parse error); `rule` is `null` when the line gives
   *  no quoted rule. `undefined` when absent. */
  invariants?: InvariantDecl[];
  line: number;
}

/** One model-declared invariant (MIL-265) — see `ElementNode.invariants`. */
export interface InvariantDecl {
  id: string;
  rule: string | null;
  line: number;
}

export interface SliceNode {
  name: string;
  /** GH #421: the storyline model file this slice was read from (posix path relative to the
   *  root model's directory); undefined for a slice declared in the root file itself. Set by
   *  the loader, never by the parser. */
  file?: string;
  /** `source "url"` — link to the ticket/conversation this slice traces back to. */
  source?: string;
  /** The enclosing `storyline "Name" { … }` block's name, when the slice is declared inside one
   *  (GH #277); `undefined` for a slice outside any storyline. */
  storyline?: string;
  elements: ElementNode[];
  line: number;
}

/** A `storyline "Name" [source "url"] [after "Other"] { slice … }` block (GH #277): a named
 *  chapter grouping slices. Slices keep their file-order timeline position; a storyline is a
 *  label over them, never a second timeline — except through the optional `after` clause. */
export interface StorylineNode {
  name: string;
  /** `source "url"` — the document/ticket this storyline traces back to. */
  source?: string;
  /** `after "Other"` — read as if this storyline's slices followed the named storyline's last
   *  slice on the timeline. The name is as written; unknown/cyclic references are `em validate`
   *  errors, not parse errors. */
  after?: string;
  /** GH #421 (storyline models): a declaration with no `{ … }` body — `storyline "Name" [after
   *  "Other"] [in "path.em"]` — whose slices live in their own file. `file` is the path as
   *  written (or the default `<kebab-slug>/<kebab-slug>.em`), relative to the root model's
   *  directory; the loader (model/loadModel.ts) reads it. `insertAt` is the position among the
   *  root's slices where the declaration sits, so the file's slices keep that timeline position. */
  external?: boolean;
  file?: string;
  insertAt?: number;
  /** Names of the slices declared inside the block, in order. */
  sliceNames: string[];
  line: number;
}

export interface ArrowNode {
  from: string;
  to: string;
  line: number;
}

/** A named, reusable structured type, e.g. `type Money { amount: int, currency: String }`.
 *  Declared at top level; referenced from any field's type string elsewhere in the model
 *  (bare = nested object, `Name[]` = array of it). Supports no clauses in v1 — just a name
 *  and a `{ fields }` block. */
export interface TypeDeclNode {
  name: string;
  fields: Field[];
  line: number;
}

/** A top-level `scalar <Name>: <base>` declaration (GH #477) — an identity alias over one entry
 *  of the fixed public scalar table (`model/model.ts`'s `PUBLIC_SCALAR_TYPES`), so a field can
 *  carry a domain name (`OrderId`) on the wire instead of degrading to the bare table type
 *  (`uuid`) to satisfy the strict public-types rule. `base` is kept exactly as written (case as
 *  typed); `model/model.ts`'s `normalize()` is where it gets matched against the table
 *  case-insensitively and where unknown-base/duplicate/type-collision checks live (`em
 *  validate`, house style — parse time stays permissive, same as `type`). Same top-level tier
 *  as `type`, but a one-line declaration: no `{ fields }` block, no clauses. */
export interface ScalarDeclNode {
  name: string;
  base: string;
  line: number;
}

/** A top-level `enum <Name> { member, member, … }` declaration (GH #478) — a closed, named
 *  value set, same top-level tier as `type`/`scalar` (#477). Members are bare identifiers or
 *  quoted strings, kept exactly as written (unquoted, case preserved) and in declaration
 *  order; `model/model.ts`'s `normalize()`/`validate.ts` are where empty-enum/duplicate-
 *  member/name-collision checks live (house style — parse time stays permissive, same as
 *  `type`/`scalar`). Supports both the one-line inline form (`enum X { a, b }`) and a
 *  multi-line block, following exactly how a `type { … }` block parses (one or more members
 *  per line, comma-separated within a line, no comma required between lines). No clauses. */
export interface EnumDeclNode {
  name: string;
  members: string[];
  line: number;
}

export interface ModelNode {
  name: string;
  /** True when the source declared `model "Name"`; false when `name` is the parser's default
   *  title. The distinction matters to `model/qualifiedRef.ts` (MIL-193), whose model key is the
   *  slugged declared name — an undeclared name must not become a key. */
  nameDeclared: boolean;
  /** `model "Name" owner "Team"[, "Team 2"]` (MIL-235): the owning team(s), quoted free text as
   *  written, in declaration order — `[]` when the header names none. No handle-shape check
   *  here (MIL-234 defines one); `em system` reads it from the export as each model's owner. */
  owner: string[];
  /** `model "Name" namespace "OperationsApi"` (GH #611): the TypeSpec namespace `em api generate`
   *  writes instead of the PascalCase model name, as written (already checked to be a legal
   *  TypeSpec namespace name); `null` when the header has no clause. */
  namespace: string | null;
  /** `model "Name" api per-resource` (GH #612): how `em api generate` groups operations.
   *  `"per-resource"` emits one interface per resource (a context) holding its public commands
   *  and views; `null` (no clause) keeps `interface Commands` / `interface Views`. */
  api: "per-resource" | null;
  /** Declared persona lanes, in order. */
  personas: string[];
  /** Declared context/concept lanes, in order. */
  contexts: string[];
  slices: SliceNode[];
  /** `storyline` blocks, in document order (GH #277). */
  storylines: StorylineNode[];
  /** Explicit top-level arrows (e.g. read-model feedback to a UI). */
  arrows: ArrowNode[];
  /** Named structured type declarations, in document order. */
  types: TypeDeclNode[];
  /** `scalar <Name>: <base>` declarations (GH #477), in document order. */
  scalars: ScalarDeclNode[];
  /** `enum <Name> { member, … }` declarations (GH #478), in document order. */
  enums: EnumDeclNode[];
}