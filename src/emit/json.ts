// SPDX-License-Identifier: MIT
// Builds the `em export` JSON document: a versioned, deterministic snapshot of
// the normalized model with stable public refs (see design/export-schema.md
// under internal/engagements/tier1-intent-capture/ for the approved shape).
//
// Internal `Element.id` is document-order-deduped `slug(name)` — edit-unstable,
// and never exposed here. Export refs are computed separately, keyed off
// `<sliceKey>/<kind>.<slug(name)>`, so inserting or reordering slices never
// changes an existing element's public identity.

import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { againInstancesOf } from "../model/continuation.js";
import {
  collectTags,
  Element,
  EnumDecl,
  NormalizedModel,
  ScalarDecl,
  TypeDecl,
  normalizeName,
  resolveByName,
  resolveEnumRef,
  resolveScalarRef,
  resolveTypeRef,
} from "../model/model.js";
import { loadModelPlaces } from "../codemap/modelPlaces.js";
import type { Place } from "../codemap/codeMap.js";
import type { PlacedBy } from "../codemap/places.js";
import { Field } from "../parser/ast.js";
import { Diagnostic, serializeDiagnostic } from "../model/validate.js";
import { RefsResult } from "../model/refs.js";
import { computeModelKey } from "../model/qualifiedRef.js";
import { EdgeSource, resolveLoopsToTarget, semanticEdges } from "../model/edges.js";
import { storylineMap } from "../model/storylineMap.js";
import { classifySlicePattern } from "../catalog/classify.js";
import { resolveSliceDocJoin } from "../catalog/docJoin.js";
import { validateNoteBindings } from "../catalog/noteBindingValidate.js";
import { findCertifiedVersion, latestModelVersionNumber } from "../cli/modelVersion.js";

// Read once from package.json (two levels up from src/emit/ and dist/emit/
// alike) so `generator.version` can never drift from the released version.
// tsconfig targets NodeNext without resolveJsonModule, hence fs over import.
export const GENERATOR_NAME = "@milehimikey/em";
export const GENERATOR_VERSION: string = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json"), "utf8"),
).version;

// 1.4 (MIL-91): each slice gains `pattern` (model-derived, classifySlicePattern — same
// function `em catalog` already uses) and `doc` (the slice-doc frontmatter join, always a
// non-null object; see catalog/docJoin.ts). Diagnostics gain `code`/`refs`. Additive-only per
// the versioning policy below — a minor bump.
// 1.5 (MIL-85): `slice.doc` gains `driftSignal` — the status/implementedIn coherence
// classification (catalog/driftSignal.ts), computed from the same doc parse as `doc.status`/
// `doc.version`/`doc.implementedIn`. Additive-only.
// 1.6 (MIL-66): field `tag: boolean` (identity tag marker, always present, `=== true`
// convention like `public`), and element `tags: [{ key, kind, fields, description }] | null`
// (identity/composite/external DCB tag metadata — events only; `null` when the element has
// none). See `model/model.ts`'s `collectTags`. Additive-only.
// Also 1.6 (MIL-68, same unreleased cycle as MIL-66 — no separate bump): field
// `renamedFrom: string[] | null` (the prior name(s) a field was known as, most-recent-first;
// `null` — not the `tag`-style boolean-default convention — when the field carries no
// `renamed from` clause, which includes every field of a declared `type`, since the clause
// can't parse there), and element `renamedFrom: string[] | null` (same shape, on the
// element's own name; events and commands only — `null` on every other kind and on an
// event/command that declares none). Both are purely codegen/export metadata: `em diff`
// does not read either and keeps reporting a rename as remove+add. Additive-only.
// 1.7 (MIL-148): field `assigned: boolean` (system-assigned marker, always present, `=== true`
// convention like `tag`) — event fields only; a trailing `assigned` clause records that the
// server/handler sets the field rather than the triggering command supplying it, and exempts
// it from `fields-completeness/event-field-no-source`. See `model/validate.ts`. Additive-only.
// 1.8 (MIL-165): `slice.doc` gains `ratifiedBy`/`ratifiedOn` — who ratified this doc's current
// `status`/`version`, and when (frontmatter `ratifiedBy:`/`ratifiedOn:`), written only by
// `em slice ratify`. Both null when absent, same as every other optional doc-join field. See
// catalog/docJoin.ts. Additive-only.
// 1.9 (MIL-171): `slice.doc` gains `owner`/`tracking` — who (a person or team) holds this slice,
// and a URL into an external tracker mirroring it (frontmatter `owner:`/`tracking:`), both
// hand-filled (no `em` command writes them). Both null when absent. `tracking` in particular is
// the exact field em-tracker-bridge reads to find the mirrored ticket — its name/shape here is a
// cross-tool contract. See catalog/docJoin.ts. Additive-only.
// 1.10 (MIL-191): `model.edges` — the complete, deduped semantic edge list, `{ from, to, source }`
// keyed by export refs, straight from `semanticEdges()` (model/edges.ts): the SAME derivation the
// renderer draws and `em query` traverses. Before this, export carried only two of the three
// edge sources (`element.from` with resolved refs, `model.arrows` with `fromRef`/`toRef`); the
// intra-slice pattern-inferred edges (ui->command, command->event, reaction->command, view->ui,
// event->view) were implicit in slice membership, so every consumer re-derived them — and got
// the guards (misplaced-ui rule, same-slice-only event->view, pair dedup) subtly wrong. `edges`
// is the canonical graph; `element.from`/`model.arrows` stay as provenance detail. `source` is
// first-wins on a duplicate (from, to) pair in pattern -> from -> arrow order. `em diff` does
// NOT read `edges` — an edge change is always a consequence of an element/from/arrow change it
// already reports. Additive-only.
// Also 1.10 (MIL-193, same unreleased cycle as MIL-191 — no separate bump): `model.key` — the
// model's own key in the one cross-model addressing scheme (model/qualifiedRef.ts): the
// kebab-slug of the declared `model "Name"`, falling back to the source file's kebab-slugged
// basename when no name was declared. A consumer that holds several exports (em-portal,
// em-tracker-bridge, MIL-194's seam manifest) qualifies any ref as `<model.key>:<ref>` with
// `@milehimikey/em/refs`' `formatQualifiedRef()` instead of inventing its own key. Refs inside
// the document stay model-unqualified. Never deduped here — one export is one model; key
// collisions are a multi-model-invocation concern (`duplicate-model-key`, `em query`/`em
// system`). The `--slice` envelope carries the same value as top-level `modelKey`. Additive-only.
// 1.11 (em 1.11.0 "the human gate", one bump for the whole release):
//  - MIL-201: `slice.doc` gains `reviewedBy`/`reviewedOn` — who recorded the review session
//    this doc passed through, and when (frontmatter `reviewedBy:`/`reviewedOn:`), written only
//    by `em slice review`. Both null when absent, same as every other optional doc-join field.
//    The review gate is the FIRST of the two human gates; `ratifiedBy`/`ratifiedOn` (schema
//    1.8) record the second. See catalog/docJoin.ts.
//  - MIL-199: element `loopsTo: { name, ref }[] | null` (same shape as `from`) — an event's
//    `loops-to "View"` clause(s), resolved to the earlier view instance each names (`null`
//    ref only on a model with unresolved diagnostics; validation makes it an error). New
//    `model.edges[].source` enum value `"loops-to"` (model/edges.ts's `EdgeSource`) for the
//    corresponding edge, straight from `semanticEdges()` — no new key, same `source` field
//    every other edge already carries.
//  - MIL-200: field `derived: boolean` (computed-from-events marker, view fields and `type` fields, GH #382) — same
//    `=== true` convention as `tag`/`assigned` — and `derivedFrom: string[] | null` (the traced
//    form's event name(s), `renamedFrom`-style nullable). A trailing `derived` (or `derived
//    from "Event A", "Event B"`) clause exempts the field from
//    `fields-completeness/view-field-no-source`; the traced form's names must resolve among
//    the view's actual sources (`derived-from-unresolved` otherwise). See model/validate.ts.
// Additive-only.
// 1.12 (MIL-208, "an `again` view instance is a continuation of its originating slice"):
//  - `slice.continuationOf: string | null` — non-null when this slice is a continuation (an
//    again-view-only slice with no legacy doc of its own): the originating slice's export key.
//    `slice.doc` is byte-identical to the originating slice's own `doc` in that case (see
//    `catalog/docJoin.ts`'s `resolveSliceDocJoin`) — `continuationOf` is what says why. Null
//    for every ordinary slice, and for a continuation slice that still carries its own legacy
//    doc (migration path — a `continuation-has-own-doc` warning fires instead, model/rules.ts).
//  - `slice.alsoReads: { event, atSlice }[]` — for the slice holding a view's ORIGINATING
//    declaration, the union of events every later `again` instance of that view reads via
//    `from`, in timeline order, deduped by `(event, atSlice)`. `[]` for every other slice
//    (including an again-slice's own entry — only the origin carries the union). See
//    `model/continuation.ts` for the shared predicate/resolution both fields are built on.
// Additive-only.
// 1.13 (MIL-214, "certification is per slice per version"): `slice.doc` gains
// `conformedVersion`/`conformedAt`/`conformedOn` — the version, target-repo revision, and local
// date a conform sweep last certified this slice (frontmatter `conformedVersion:`/
// `conformedAt:`/`conformedOn:`), written only by `em slice conform`. All three null when never
// certified. Also: `slice.doc.driftSignal` gains a new possible value, `"uncertified"` (status:
// implemented, implementedIn set, but `conformedVersion` is absent or doesn't match the current
// `version`) — see catalog/driftSignal.ts. Additive-only (new optional fields, new enum member
// on an existing string field).
// 1.14 (MIL-218, "model-level version"): `model.version` — `{ design: N|null, certified: {
// version, at, on } | null }`. `design` is the highest `em model version bump`-written
// `model-versions/v<N>.json` beside the `.em` file (null if never bumped); `certified` names
// the most recently CERTIFIED design version (from that manifest's own `certified` field,
// written by a full, non-`--partial` `em state set-conformance`) — which need not equal
// `design` itself, since a later bump can outrun certification. See src/cli/modelVersion.ts.
// Additive-only.
// 1.15 (1.14.0 release): ONE bump for the whole release — later 1.14.0 tickets append their
// additions to this paragraph instead of bumping again.
//  - MIL-235: `slice.elements[].consumes: string[] | null` — a translation's `consumes` contract
//    refs (`<modelKey>:<kind>.<slug>`, kind event|view), as written, in declaration order;
//    `null` on every other kind and on a translation with none. Never resolved here (compile
//    isolation) — `em system` resolves them. `model.owner: string[]` — the header's `owner
//    "Team"[, …]` entries as written, `[]` when none (free text; MIL-234 adds a handle shape).
//  - MIL-237: `fields[].optional: boolean` (types' fields too) — `true` when the field is written
//    `name?: Type` (may be absent), `false` otherwise; always present. `elements[].public` may
//    now be `true` on a command (`public` is legal on commands).
//  - MIL-265: `elements[].invariants: { id, rule }[] | null` — the element's model-declared
//    `invariant INV-<MNEMONIC>-<n> "rule"` lines (command/event only), in declaration order;
//    `rule` is null when the line gives none. `null` on every element without one.
//  - MIL-238: `slice.doc.meaningConfirmed: boolean` (frontmatter `meaningConfirmed: true`,
//    `false` when absent) and `slice.doc.contractChange: string | null` (frontmatter
//    `contractChange:`) — the API-first sign-off `em slice ratify`/`reratify` record on a
//    public-touching slice; both always present.
//  - MIL-266: `slice.doc.scenarios: { title, given: string[], when: string[], then: string[] }[]
//    | null` — the doc's authored `### Scenario:` blocks (constrained Given/When/Then grammar,
//    catalog/scenarios.ts), in document order; `null` when the doc has no well-formed block or
//    no usable doc is bound.
//  - MIL-284 (1.16): `slice.doc.ratifiedRef: string | null` and `slice.doc.ratifiedHash: string |
//    null` (frontmatter `ratifiedRef:`/`ratifiedHash:`, written by `em slice ratify` — the exact
//    commit and body hash that were ratified) and `slice.doc.shipped: { version, ratifiedRef,
//    implementedIn, on } | null` (frontmatter `shippedVersion:`/`shippedRef:`/`shippedOn:` +
//    `implementedIn:`, written by `em slice mark-implemented`) — `null` on a doc written before
//    1.15 or outside git (`ratifiedRef` only). `slice.doc.status`/`implementedIn` are unchanged.
//  - MIL-283 (still 1.16 — no shape change): `slice.doc.shipped` is derived by `shippedRecordOf`,
//    so a doc shipped before 1.15 (`status: implemented`, no `shippedVersion:`) now reports
//    `shipped: { version: <its version>, ratifiedRef, implementedIn, on: null }` instead of null.
//    `shipped` — not `status` — is the fact that means "in production": since 1.15.0 a shipped
//    slice can be `status: draft` again (its next version open) while `shipped` names v<N>.
//    `driftSignal` reads the same record (`unpropagated-delta` = `version` past `shipped.version`).
// Additive-only.
// 1.17 (GH #236): `slice.doc.queuedForNext: number` — the questions `em slice defer` queued in
// `.event-modeling.md` for `<key>@v<version + 1>` because the doc is ratified/shipped and its body
// must not change (always present; 0 when none, no state file, or no doc). Additive-only.
// 1.18 (GH #260): `slice.doc.reviewSkipped: string | null` — the status `em slice ratify
// --skip-review` ratified from, when that bypass is what let the ratification through; null for a
// ratification that passed the review gate, a doc predating 1.17, or no doc. Additive-only.
// 1.19 (GH #277): `storyline "Name" [source "url"] [after "Other"] { slice … }` blocks.
// `slice.storyline: string | null` — the name of the storyline block the slice is declared in
// (null for a slice outside any); `model.storylines: { name, source, after, sliceKeys }[]` — the
// blocks in document order (`source`/`after` null when absent, `sliceKeys` the member slices'
// export keys in order). Additive-only.
// Also 1.19 (GH #288): `field.collection: boolean` — true on a view field typed `Type[]` (a declared
// type) traced with `derived from "E1", "E2"` (a collection fed by child events); always present,
// false elsewhere. Additive-only.
// Also 1.19 (GH #279): `element.logicalRef` is also set on an event recorded again in a later slice
// (same name and context) — it points at the first declaration. Additive-only; this one 1.19 bump covers every 1.18.0 export change.
// 1.19 (GH #278), same schema version: `element.alternativeGroup: string | null` — for the events
// of one `event A | B @Ctx` line or one `oneof { … }` block, the ref of the group's first alternative (shared by all of them,
// so a consumer groups by equal value); null on every other element. Additive-only.
// 1.21 (GH #477, "identity scalars"): `model.scalars: { ref, name, base, line }[]` — declared
// `scalar Name: base` identity-alias declarations, in document order; `base` is the matched
// `PUBLIC_SCALAR_TYPES` key, normalized lowercase (never the as-written casing — a consumer
// never has to re-normalize it). Also: field `scalarRef: { name, ref, base, array } | null` —
// `typeRef`-style nullable, non-null only when the field's type (bare or `[]`-suffixed) names a
// declared scalar; `base` on the field's own resolution is the same normalized table key. A
// field's type resolves to at most one of `typeRef`/`scalarRef` (a scalar and a declared `type`
// can never share a name — `scalar-type-name-collision` is a validate error precisely so this
// never has to pick a winner). Additive-only; a model declaring no `scalar` emits byte-identical
// `scalars: []` and `scalarRef: null` everywhere, same "zero behavior change" posture `types`
// already gives a model with no `type` blocks.
// Also 1.21 (GH #478, "enums"), same schema version: `model.enums: { ref, name, members, line }[]`
// — declared `enum Name { member, … }` declarations, in document order; `members` are the raw
// (unquoted) member strings, in declaration order. Also: field `enumRef: { name, ref, array } |
// null` — `typeRef`/`scalarRef`-style nullable, non-null only when the field's type (bare or
// `[]`-suffixed) names a declared enum. A field's type resolves to at most one of
// `typeRef`/`scalarRef`/`enumRef` (an enum, a scalar and a declared `type` can never share a
// name — `enum-name-collision`/`scalar-type-name-collision` are validate errors precisely so
// this never has to pick a winner). Additive-only; a model declaring no `enum` emits byte-
// identical `enums: []` and `enumRef: null` everywhere, same "zero behavior change" posture
// `scalars`/`types` already give a model with no `scalar`/`type` blocks.
// 1.22 (GH #487 / GH #488, em 1.23.0): `slice.doc.amendedBy: string | null` and
// `slice.doc.amendedOn: string | null` — who re-signed a prose-only change in place (`em slice
// amend`) and when (the latest amendment; null when never amended or no doc is bound); and
// `slice.doc.sections: { heading, class, changed }[] | null` — the doc's authored sections, each
// classed `prose` or `behaviour` (the project's `amendment.prose-sections`, else em's default
// list) with whether it changed since sign-off (`true`/`false`, or `null` when the doc records no
// section hashes), `null` when no usable doc is bound. The same values `em export --doc-json`
// has carried since doc-json 1.1 / 1.2. Additive-only.
// 1.23 (GH #529, em 1.24.0): derived places, published only for a model that has a
// `code-map.yaml` beside it (docs/code-map-schema.md). A place is `{ repo, root }`: a repo id
// (`self` = the model's own repository) and a root path inside it (`""` = the repository root).
//  - `model.places: Place[]` — every place the model's elements live in, each once, in
//    first-appearance order.
//  - `slice.places: Place[]` — the places of that slice's elements, same ordering.
//  - `element.places: Place[]` and `element.placedBy` — where the element lives and which rule
//    placed it (`"element"` | `"persona"` | `"context"` | `"reads"` | `"default"` | `"code-roots"`, the last since GH #530:
//    the state file's `Code roots:` as the default in `self`), or `[]`
//    and `null` for an element the map does not place (`em validate` reports it as
//    `code-map-element-unplaced`).
// Unlike every earlier addition these four keys are ABSENT, not null, for a model with no code
// map: a project whose model and code share one repository must export byte-identical output
// apart from this version string. A code map that cannot be read or parsed adds its
// `code-map-invalid` diagnostics to `diagnostics` and publishes no places; like the doc-join
// diagnostics it does not block the export (`em validate` is the gate). Additive-only.
// 1.24 (em 1.25.0): ONE bump for the whole release — later 1.25.0 changes append their additions
// to this paragraph instead of bumping again.
//  - GH #611: `model.namespace: string | null` — the header's `namespace "Name"` clause as
//    written (one TypeSpec namespace name, dots allowed: `"OperationsApi"`, `"Acme.Operations"`),
//    `null` when the header has none. It is the namespace `em api generate` writes; with `null`
//    the generator derives the namespace from `model.name` exactly as before. Always present.
//  - GH #612: `model.api: "per-resource" | null` — the header's `api per-resource` clause, `null`
//    when the header has none (the contract then keeps `interface Commands`/`interface Views`).
//    Every element gains `resource: string | null` — a view's `resource <Context>` clause as
//    written, `null` on a view without one and on every other kind. The resolved resource of a
//    command or view (clause or default) is `em api surface`'s to report, not the export's.
//    Both always present.
//  - GH #596: every element gains `allOfGroup: string | null` — for the events of one
//    `event A & B @Ctx` line or one `allof { … }` block, the ref of the group's first event
//    (shared by all of them, so a consumer groups by equal value); `null` on every other
//    element. The slice's command records EVERY event of the group, where `alternativeGroup`
//    says it records one; an event never carries both. `model.edges` is unchanged (command →
//    each event, as for any two events of one command). Always present.
// Additive-only.
export const SCHEMA_VERSION = "1.24";

export interface ExportResult {
  /** Pretty-printed JSON, no trailing newline. */
  text: string;
  /** validate()'s diagnostics, refs' ref-collision warnings, the doc-join's
   *  binding-missing-file/frontmatter-invalid warnings, and (MIL-126) any note-binding-mismatch
   *  warnings, raised while exporting. */
  diagnostics: Diagnostic[];
}

/** One declared `type` block's exported shape (`model.types[]`). */
export interface TypeExport {
  ref: string;
  name: string;
  line: number;
  fields: FieldExport[];
}

/** One declared `scalar Name: base` identity-alias's exported shape (`model.scalars[]`, schema
 *  1.21, GH #477). `base` is the matched `PUBLIC_SCALAR_TYPES` key, normalized lowercase. */
export interface ScalarExport {
  ref: string;
  name: string;
  base: string;
  line: number;
}

/** One declared `enum Name { member, … }`'s exported shape (`model.enums[]`, schema 1.21, GH
 *  #478). `members` are the raw (unquoted) member strings, in declaration order. */
export interface EnumExport {
  ref: string;
  name: string;
  members: string[];
  line: number;
}

/** One slice element's exported shape (`model.slices[].elements[]`). Exported (MIL-159)
 *  alongside `TypeExport`/`SliceExport` so `emit/typespec.ts` gets real property types instead
 *  of the `[k: string]: unknown` catch-all this interface used to fall back to — every field
 *  here is exactly what `buildExportDoc`'s own `slices.map(...)` below constructs. */
export interface ElementExport {
  ref: string;
  kind: Element["kind"];
  name: string;
  line: number;
  fields: FieldExport[] | null;
  note: string | null;
  issue: string | null;
  divergence: string | null;
  from: { name: string; ref: string | null }[] | null;
  /** The `updates from` subset of `from` (schema 1.20, view only): events that keep rows current
   *  or remove them; `from` still carries every source. `null` when the view declares none. */
  updatesFrom: { name: string; ref: string | null }[] | null;
  persona: string | null;
  context: string | null;
  /** GH #612, schema 1.24: a view's `resource <Context>` clause as written; `null` on a view
   *  without one and on every other kind. */
  resource: string | null;
  again: boolean;
  public: boolean;
  tags: TagExport[] | null;
  renamedFrom: string[] | null;
  logicalRef: string | null;
  /** Alternative events (GH #278, schema 1.19): the ref of the first alternative of the
   *  `event A | B @Ctx` line or `oneof { … }` block this event belongs to — identical on every alternative; `null` on
   *  any other element. */
  alternativeGroup: string | null;
  /** All-of events (GH #596, schema 1.24): the ref of the first event of the `event A & B @Ctx`
   *  line or `allof { … }` block this event belongs to — identical on every event of the group,
   *  all of which the slice's command records; `null` on any other element. Never set together
   *  with `alternativeGroup`. */
  allOfGroup: string | null;
  /** `loops-to "View"` clause(s) (MIL-199, schema 1.11) — event only, `null` on every other
   *  kind and on an event with none. Same shape as `from`: each target's declared `name` plus
   *  its resolved `ref` (the earlier `view` instance it re-feeds). `ref` is `null` only when
   *  the target doesn't resolve to an earlier view — validation makes that a compile error
   *  (`loops-to-unresolved`/`loops-to-forward`), so in practice `ref` is always non-null on an
   *  export built from an error-free model; the null case exists for the same robustness/
   *  parity reason `from`'s does. */
  loopsTo: { name: string; ref: string | null }[] | null;
  /** `consumes` contract refs (MIL-235, schema 1.15) — translation only, `null` on every other
   *  kind and on a translation with none. As written: never resolved against another model at
   *  export time (`em system` does that, src/system/verify.ts). */
  consumes: string[] | null;
  /** Model-declared invariants (MIL-265, schema 1.15) — command/event only, `null` on every
   *  other kind and on an element with none. Declaration order; `rule` is `null` when the
   *  `invariant` line gives no quoted rule. */
  invariants: { id: string; rule: string | null }[] | null;
  /** Schema 1.23, GH #529: present only when the model has a code map. */
  places?: Place[];
  placedBy?: PlacedBy | null;
}

/** One semantic edge's exported shape (`model.edges[]`, schema 1.10 / MIL-191): both endpoints
 *  are export-stable element refs (`<sliceKey>/<kind>.<slug>` — so each endpoint's kind is
 *  embedded, and the connection type is a pure function of the two kinds, see
 *  `model/edges.ts`'s `connectionKind`), plus where the edge came from. Edges point at
 *  *instance* refs: a `view X again` instance is its own node here, never wired to its other
 *  instances (follow `logicalRef` to group them — a query-engine rule, not an edge). */
export interface EdgeExport {
  from: string;
  to: string;
  source: EdgeSource;
}

/** One later `again` instance's event, from `alsoReads` (schema 1.12, MIL-208): the event ref
 *  a continuation instance of this view reads via `from`, and which slice that instance lives
 *  in — see `SliceExport.alsoReads`. */
export interface AlsoReadsExport {
  event: string;
  atSlice: string;
}

/** One slice's exported shape (`model.slices[]`). `doc`/`pattern` are left loosely typed
 *  (`unknown`/`string`) here — no current consumer of this type reads either field through it,
 *  and giving `doc` its full doc-join shape would mean re-declaring `resolveSliceDocJoin`'s
 *  return type a second time for no reader. */
/** One `storyline` block of the export (GH #277, schema 1.19). */
export interface StorylineExport {
  name: string;
  source: string | null;
  /** The storyline this one is declared `after`, as written; null when it declares none. */
  after: string | null;
  sliceKeys: string[];
  /** GH #421 (schema 1.20): the storyline model file holding this storyline's slices, posix and
   *  relative to the root model's directory; `null` for an inline block. */
  file: string | null;
}

export interface SliceExport {
  key: string;
  name: string;
  index: number;
  source: string | null;
  /** GH #277, schema 1.19: the `storyline` block this slice is declared in, or null. */
  storyline: string | null;
  line: number;
  pattern: string;
  doc: unknown;
  /** MIL-208, schema 1.12: non-null when this slice is a CONTINUATION of another slice — an
   *  again-view-only slice with no legacy doc of its own — naming that originating slice's
   *  export key. `doc` above is byte-identical to the originating slice's own `doc` in that
   *  case (see `catalog/docJoin.ts`'s `resolveSliceDocJoin`); this field says why. Null for
   *  every ordinary slice, and for a continuation slice that still carries its own legacy doc
   *  (a `continuation-has-own-doc` warning fires instead — see `model/rules.ts`). */
  continuationOf: string | null;
  /** MIL-208, schema 1.12: for the slice holding the ORIGINATING (first) declaration of a
   *  repeated view, the union of events every later `again` instance of that view reads via
   *  `from`, in timeline order (by the instance's position in the model), deduped by
   *  `(event, atSlice)`. Always `[]` for a slice whose view has no later `again` instance, for
   *  an `again` instance itself (only the origin carries the union), and for any slice with no
   *  view element at all. `em export --slice <originating-key>` is therefore the one place that
   *  lists every event a read model consumes across its whole timeline, without walking each
   *  `again` slice's own doc by hand. */
  alsoReads: AlsoReadsExport[];
  elements: ElementExport[];
  /** Schema 1.23, GH #529: present only when the model has a code map. */
  places?: Place[];
}

/** The `em export` document's shape, pre-stringify — what `buildExportDoc` returns and
 *  `buildExport` serializes. Exported so `buildSliceExport` (MIL-128) can pick one slice's
 *  object back out without re-parsing JSON text or re-deriving the doc join, and so
 *  `emit/typespec.ts` (MIL-159) can walk `types`/`slices[].elements` with real types. */
export interface ExportDoc {
  schemaVersion: string;
  generator: { name: string; version: string };
  source: { path: string; sha256: string };
  model: {
    name: string | null;
    /** The model's own cross-model key (MIL-193, `computeModelKey()`). */
    key: string;
    /** MIL-235, schema 1.15: the header's `owner "Team"[, …]` entries as written; `[]` when none. */
    owner: string[];
    /** GH #611, schema 1.24: the header's `namespace "Name"` clause as written; `null` when none. */
    namespace: string | null;
    /** GH #612, schema 1.24: the header's `api per-resource` clause; `null` when none. */
    api: "per-resource" | null;
    personas: string[];
    contexts: string[];
    hasAutomation: boolean;
    /** MIL-218, schema 1.14: the model-level design/certified version — see `SCHEMA_VERSION`'s
     *  own doc comment above. */
    version: { design: number | null; certified: { version: number; at: string; on: string } | null };
    types: TypeExport[];
    /** Schema 1.21, GH #477: declared `scalar Name: base` identity aliases, in document order. */
    scalars: ScalarExport[];
    /** Schema 1.21, GH #478: declared `enum Name { member, … }` declarations, in document order. */
    enums: EnumExport[];
    slices: SliceExport[];
    /** GH #277, schema 1.19: the `storyline` blocks in document order. */
    storylines: StorylineExport[];
    /** Schema 1.20: the flow between storylines (model/storylineMap.ts) — a declared `after`
     *  ("after", no elements) or elements of one storyline feeding another ("reads", the
     *  crossing source elements as `{ name, ref }`). Empty for a model without storylines. */
    storylineEdges: { from: string; to: string; kind: "after" | "reads"; elements: { name: string; ref: string }[] }[];
    arrows: unknown[];
    edges: EdgeExport[];
    /** Schema 1.23, GH #529: present only when the model has a code map. */
    places?: Place[];
  };
  diagnostics: ReturnType<typeof serializeDiagnostic>[];
}

export interface SliceExportResult {
  /** Pretty-printed JSON, no trailing newline — `null` when `sliceKey` names no slice
   *  (`found` is `false`). */
  text: string | null;
  /** Whether `sliceKey` matched a slice in the model. */
  found: boolean;
  /** Same diagnostics `buildExport` would have raised for the whole model — the caller
   *  decides how to gate/print these; `buildSliceExport` never refuses on them itself
   *  (see cli.ts's `--slice` handling for the scoping decision, MIL-128). */
  diagnostics: Diagnostic[];
}

export interface FieldExport {
  name: string;
  type: string | null;
  typeRef: { name: string; ref: string; array: boolean } | null;
  /** Schema 1.21 (GH #477): non-null only when `type` (bare or `[]`-suffixed) names a declared
   *  `scalar Name: base` identity alias, `null` otherwise — same nullable convention as
   *  `typeRef`, and mutually exclusive with it (a scalar and a declared `type` can never share
   *  a name). `base` is the matched `PUBLIC_SCALAR_TYPES` key, normalized lowercase — the same
   *  value `model.scalars[]`'s own `base` carries for this scalar, so a consumer never has to
   *  cross-reference `model.scalars` just to learn what the alias extends. */
  scalarRef: { name: string; ref: string; base: string; array: boolean } | null;
  /** Schema 1.21 (GH #478): non-null only when `type` (bare or `[]`-suffixed) names a declared
   *  `enum Name { member, … }`, `null` otherwise — same nullable convention as `typeRef`/
   *  `scalarRef`, and mutually exclusive with both (an enum, a scalar and a declared `type` can
   *  never share a name). */
  enumRef: { name: string; ref: string; array: boolean } | null;
  /** `true` when the field carries a trailing `tag` clause (identity tag) — same `=== true`
   *  convention as `public`. Always present; `false` on every field that isn't one, including
   *  every field of a declared type (MIL-66). */
  tag: boolean;
  /** The prior name(s) this field was known as, most-recent-first, from a trailing
   *  `renamed from "Old1", "Old2"` clause (event/command fields only, MIL-68) — `typeRef`-style
   *  nullable, not the `tag` boolean-default convention. `null` when the field carries no such
   *  clause, which includes every field of a declared `type` (the clause can't parse there). */
  renamedFrom: string[] | null;
  /** `true` when the field carries a trailing `assigned` clause (system-assigned — the
   *  server/handler sets it, not the triggering command; event fields only, MIL-148) — same
   *  `=== true` convention as `tag`. Always present; `false` on every field that isn't one,
   *  including every field of a declared type. */
  assigned: boolean;
  /** `true` when the field carries a trailing `derived` clause, bare or traced (computed from
   *  which events have landed — view fields only, MIL-200) — same `=== true` convention as
   *  `tag`/`assigned`. Always present; `false` on every field that isn't one, including every
   *  field of a declared type. */
  derived: boolean;
  /** The event name(s) a traced `derived from "Event A", "Event B"` clause names, in
   *  declaration order — `renamedFrom`-style nullable, not the `derived` boolean-default
   *  convention. `null` on a bare `derived` field, a non-derived field, and every field of a
   *  declared type (the clause can't parse there). */
  derivedFrom: string[] | null;
  /** `true` when the field is a collection fed by child events (GH #288): its type is `T[]` for a
   *  declared `type T` and it carries a traced `derived from "E1", ...` clause. Always present;
   *  `false` on every other field. The element type is `typeRef`. */
  collection: boolean;
  /** `true` when the field is written `name?: Type` (MIL-237) — it may be absent. Same
   *  `=== true` convention as `tag`; always present, `false` on every required field. */
  optional: boolean;
}

export interface TagExport {
  key: string;
  kind: "identity" | "composite" | "external";
  fields: string[] | null;
  description: string | null;
}

/**
 * Export a single field, additively: `name`/`type` are exactly what today's consumers already
 * see. `typeRef` is the new, purely-additive key — non-null only when `type` (bare or `[]`-
 * suffixed) names a declared `type`, else `null`, same as every field in a model that declares
 * no `type` blocks at all. Shared by both a declared type's own fields (`model.types[].fields`)
 * and ordinary element fields (`model.slices[].elements[].fields`) so both get identical
 * resolution.
 */
function fieldExport(
  f: Field,
  typesByName: Map<string, TypeDecl>,
  refByTypeId: Map<string, string>,
  scalarsByName: Map<string, ScalarDecl>,
  refByScalarId: Map<string, string>,
  enumsByName: Map<string, EnumDecl>,
  refByEnumId: Map<string, string>,
): FieldExport {
  const resolved = resolveTypeRef(f.type, typesByName);
  // A declared type and a declared scalar can never both match (scalar-type-name-collision is a
  // validate error precisely so this never has to pick a winner) — declared type checked first,
  // same precedence `resolvePublicType` gives.
  const scalarResolved = resolved ? null : resolveScalarRef(f.type, scalarsByName);
  // Same reasoning for an enum (enum-name-collision rules out a declared type or scalar ever
  // matching the same name too) — checked last, after both.
  const enumResolved = resolved || scalarResolved ? null : resolveEnumRef(f.type, enumsByName);
  return {
    name: f.name,
    type: f.type ?? null,
    typeRef: resolved
      ? { name: resolved.typeDecl.name, ref: refByTypeId.get(resolved.typeDecl.id)!, array: resolved.array }
      : null,
    scalarRef: scalarResolved
      ? {
          name: scalarResolved.scalarDecl.name,
          ref: refByScalarId.get(scalarResolved.scalarDecl.id)!,
          base: normalizeName(scalarResolved.scalarDecl.base),
          array: scalarResolved.array,
        }
      : null,
    enumRef: enumResolved
      ? {
          name: enumResolved.enumDecl.name,
          ref: refByEnumId.get(enumResolved.enumDecl.id)!,
          array: enumResolved.array,
        }
      : null,
    tag: f.tag === true,
    renamedFrom: f.renamedFrom ?? null,
    assigned: f.assigned === true,
    derived: f.derived === true,
    derivedFrom: f.derivedFrom ?? null,
    collection: resolved?.array === true && f.derived === true && (f.derivedFrom ?? []).length > 0,
    optional: f.optional === true,
  };
}

/** Build the `em export` document for an already-validated (error-free) model. `refs` is
 *  `compile()`'s already-computed `RefsResult` (MIL-91) — never recomputed here, so its
 *  ref-collision diagnostics (already folded into `diagnostics` by `compile()`) aren't
 *  emitted a second time. `path` is the `.em` file's own path — the doc join resolves
 *  `slices/*.md` relative to its directory, same convention `em catalog`'s doc lookup uses. */
export function buildExport(
  model: NormalizedModel,
  refs: RefsResult,
  diagnostics: Diagnostic[],
  source: string,
  path: string,
): ExportResult {
  const { doc, diagnostics: allDiagnostics } = buildExportDoc(model, refs, diagnostics, source, path);
  return { text: JSON.stringify(doc, null, 2), diagnostics: allDiagnostics };
}

/** Build one slice's `em export` object, scoped (MIL-128): same `pattern`/`fields`/`doc` shape
 *  as that slice's entry in the full `em export` document (`ExportDoc.model.slices[i]`), plus
 *  the envelope fields (`schemaVersion`, `generator`, `source`) every em JSON surface carries.
 *  Reuses `buildExportDoc` wholesale rather than re-deriving the doc join for one slice — the
 *  cost of computing every slice's join even though only one is returned is the same tradeoff
 *  `validateSliceReady` already accepts for a single-slice check, and keeps this function from
 *  drifting from the full export's own slice shape. `diagnostics` in the result is the same
 *  scan `buildExport` would have raised for the whole model (unfiltered) — deciding whether an
 *  error elsewhere in the model should block a *scoped* export is the caller's call (cli.ts
 *  scopes the refusal to diagnostics that concern this slice, so an unrelated slice's breakage
 *  never closes the structured path for one that's fine — the whole point of MIL-128). Returns
 *  `found: false` (and a `null` `text`) when `sliceKey` matches no slice — the caller reports
 *  that as a CLI error. */
export function buildSliceExport(
  model: NormalizedModel,
  refs: RefsResult,
  diagnostics: Diagnostic[],
  source: string,
  path: string,
  sliceKey: string,
): SliceExportResult {
  const { doc, diagnostics: allDiagnostics } = buildExportDoc(model, refs, diagnostics, source, path);
  const slice = doc.model.slices.find((s) => s.key === sliceKey);
  if (!slice) return { text: null, found: false, diagnostics: allDiagnostics };

  const sliceDoc = {
    schemaVersion: doc.schemaVersion,
    generator: doc.generator,
    source: doc.source,
    // The owning model's key (MIL-193) — this envelope has no `model` object, so it sits beside
    // `sliceKey` at top level; same value as the full document's `model.key`.
    modelKey: doc.model.key,
    sliceKey,
    slice,
    // Same scoping predicate as `em validate --slice-ready`'s own filter (cli.ts): a bare
    // sliceKey ref (slice-level facts) or an element ref prefixed `<sliceKey>/` — never a
    // second identifier scheme, always the refs the `slice` object above already uses.
    diagnostics: doc.diagnostics.filter(
      (d) => d.refs?.some((r) => r === sliceKey || r.startsWith(`${sliceKey}/`)),
    ),
  };
  return { text: JSON.stringify(sliceDoc, null, 2), found: true, diagnostics: allDiagnostics };
}

/** MIL-218, schema 1.14: `model.version` — read straight from `model-versions/*.json` beside
 *  the `.em` file (never from the model/refs themselves; a design version is a human-bumped
 *  fact, not derived from the model's own content). `design` is the highest bumped version, or
 *  `null` if `em model version bump` has never run here. `certified` names the most recently
 *  CERTIFIED design version — `findCertifiedVersion`'s own "newest certified wins, not
 *  necessarily newest bumped" contract — which need not equal `design` itself. */
function modelVersionExport(baseDir: string): ExportDoc["model"]["version"] {
  const design = latestModelVersionNumber(baseDir);
  const certifiedFound = findCertifiedVersion(baseDir);
  return {
    design,
    certified: certifiedFound
      ? { version: certifiedFound.version, at: certifiedFound.certified.at, on: certifiedFound.certified.on }
      : null,
  };
}

/** The shared body of `buildExport`/`buildSliceExport`: builds the full export document as a
 *  JS object (pre-stringify) so a scoped export can pick one slice back out without
 *  re-parsing JSON text or re-deriving the doc join. See `buildExport`'s own docstring for the
 *  parameter contract — unchanged here, just split out. Exported (MIL-159) so `emit/typespec.ts`
 *  can walk the same already-resolved `ExportDoc` object (typeRef/tags/renamedFrom/assigned/
 *  public, all in one place) instead of re-deriving any of it from the raw model a second time. */
export function buildExportDoc(
  model: NormalizedModel,
  refs: RefsResult,
  diagnostics: Diagnostic[],
  source: string,
  path: string,
): { doc: ExportDoc; diagnostics: Diagnostic[] } {
  const { sliceKeys, refById, refByTypeId, refByScalarId, refByEnumId } = refs;
  const baseDir = dirname(path);
  const docDiagnostics: Diagnostic[] = [];

  const refOf = (id: string | undefined): string | null =>
    id ? refById.get(id) ?? null : null;

  // GH #529, schema 1.23: derived places — see SCHEMA_VERSION's own comment. `places.kind` is
  // "none" for every model with no code map, and then nothing below adds a key.
  const places = loadModelPlaces(path, model, refs);
  if (places.kind === "invalid") docDiagnostics.push(...places.diagnostics);
  const copyPlaces = (list: Place[]): Place[] => list.map((p) => ({ repo: p.repo, root: p.root }));

  const fromOf = (el: Element): { name: string; ref: string | null }[] | null => {
    if (!el.from || el.from.length === 0) return null;
    return el.from.map((name) => ({ name, ref: refOf(resolveByName(model.byName, name)) }));
  };

  // `loops-to "View"` targets (MIL-199), same `{ name, ref }` shape as `fromOf` above but
  // resolved via `resolveLoopsToTarget` (earlier-instance-only) rather than `resolveByName`
  // (first-bucket-entry) — a loops-to target and a `from` target follow different resolution
  // rules even though both name a view by string.
  const loopsToOf = (el: Element): { name: string; ref: string | null }[] | null => {
    if (!el.loopsTo || el.loopsTo.length === 0) return null;
    return el.loopsTo.map((name) => ({ name, ref: refOf(resolveLoopsToTarget(model, el, name)?.id) }));
  };

  // MIL-208: `slice.alsoReads` — for each view element THIS slice declares that is itself an
  // originating (non-`again`) declaration, the union of events every later `again` instance of
  // that view reads via `from`, across the whole model, merged in origin-view declaration order
  // and then instance timeline order (`sliceIndex` ascending). A slice with no originating view
  // element (an ordinary command/event/processor slice, or an `again`-only continuation slice —
  // only the ORIGIN carries the union, never a later instance) returns `[]`.
  const alsoReadsFor = (slice: NormalizedModel["slices"][number]): AlsoReadsExport[] => {
    const originViews = slice.elements.filter((el) => el.kind === "view" && el.again !== true);
    if (originViews.length === 0) return [];
    const seen = new Set<string>();
    const result: AlsoReadsExport[] = [];
    for (const originEl of originViews) {
      for (const follower of againInstancesOf(model, originEl)) {
        const atSlice = sliceKeys[follower.sliceIndex];
        for (const name of follower.from ?? []) {
          const ref = refOf(resolveByName(model.byName, name));
          if (!ref) continue; // unresolved `from` — validate.ts already errors on this elsewhere
          const dedupeKey = `${ref}|${atSlice}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          result.push({ event: ref, atSlice });
        }
      }
    }
    return result;
  };

  // Identity/composite/external DCB tag metadata (MIL-66) — events only in practice (`tag`
  // clauses are a parse error on any other kind), `null` when the event carries none. Order:
  // inline field identity tags in field order, then element-level composite/external clauses
  // in declaration order (see `model/model.ts`'s `collectTags`).
  const tagsOf = (el: Element): TagExport[] | null => {
    const tags = collectTags(el);
    return tags.length > 0 ? tags : null;
  };

  // Built ahead of exportDoc (rather than inline) so docDiagnostics is fully populated before
  // allDiagnostics is computed once, below — no repeating the [...diagnostics, ...docDiagnostics]
  // concatenation for both the JSON diagnostics field and the returned ExportResult.
  const slices = model.slices.map((slice, sliceIndex) => {
    const sliceKey = sliceKeys[sliceIndex];
    const { doc, diagnostics: sliceDocDiags, continuationOf: continuationOfKey } = resolveSliceDocJoin(
      model,
      refs,
      slice,
      sliceKey,
      baseDir,
      (id) => refById.get(id)!,
    );
    docDiagnostics.push(...sliceDocDiags);
    return {
      key: sliceKey,
      name: slice.name,
      index: slice.index,
      // Link to the ticket/conversation this slice traces back to (MIL-69).
      // Distinct from the document's top-level `source` (the .em file's own
      // path/sha256 provenance) — same key name, different scope.
      source: slice.source ?? null,
      storyline: slice.storyline ?? null,
      line: slice.line,
      // Model-derived (MIL-91) — same classifySlicePattern() `em catalog` already uses.
      // The frontmatter's own authored `pattern:` stays unread (informational only, per
      // docs/slice-doc-schema.md) — this is not that value.
      pattern: classifySlicePattern(slice),
      // The slice-doc frontmatter join (MIL-91) — see catalog/docJoin.ts for the
      // found/reason state machine. Never the markdown body: doc.html/doc.raw never
      // appear here (the hard boundary the ticket requires).
      doc,
      // MIL-208, schema 1.12 — see SliceExport's own field comments.
      continuationOf: continuationOfKey,
      alsoReads: alsoReadsFor(slice),
      elements: slice.elements.map((el) => ({
        ref: refById.get(el.id)!,
        kind: el.kind,
        name: el.name,
        line: el.line,
        fields: el.fields
          ? el.fields.map((f) => fieldExport(f, model.typesByName, refByTypeId, model.scalarsByName, refByScalarId, model.enumsByName, refByEnumId))
          : null,
        note: el.note ?? null,
        issue: el.issue ?? null,
        divergence: el.divergence ?? null,
        from: fromOf(el),
        updatesFrom:
          el.updatesFrom && el.updatesFrom.length > 0
            ? el.updatesFrom.map((name) => ({ name, ref: refOf(resolveByName(model.byName, name)) }))
            : null,
        persona: el.persona ?? null,
        context: el.context ?? null,
        // GH #612, schema 1.24 — see SCHEMA_VERSION's own doc comment.
        resource: el.kind === "view" ? el.resource ?? null : null,
        again: el.again === true,
        public: el.public === true,
        tags: tagsOf(el),
        renamedFrom: el.renamedFrom ?? null,
        logicalRef:
          (el.kind === "view" && el.again === true) || (el.kind === "event" && el.logicalId !== el.id)
            ? refOf(el.logicalId)
            : null,
        alternativeGroup: el.alternativeGroup !== undefined ? refOf(el.alternativeGroup) : null,
        // GH #596, schema 1.24 — see SCHEMA_VERSION's own doc comment.
        allOfGroup: el.allOfGroup !== undefined ? refOf(el.allOfGroup) : null,
        loopsTo: loopsToOf(el),
        consumes: el.consumes && el.consumes.length > 0 ? [...el.consumes] : null,
        invariants:
          el.invariants && el.invariants.length > 0
            ? el.invariants.map((inv) => ({ id: inv.id, rule: inv.rule }))
            : null,
        ...(places.kind === "ok"
          ? (() => {
              const placed = places.placement.byRef.get(refById.get(el.id)!)!;
              return { places: copyPlaces(placed.places), placedBy: placed.placedBy };
            })()
          : {}),
      })),
      ...(places.kind === "ok" ? { places: copyPlaces(places.bySlice[sliceIndex]) } : {}),
    };
  });

  // MIL-126: a note that looks like a doc binding but doesn't actually participate in one
  // (already-bound slice, dangling/unusable/unratified cross-note) — computed once per model,
  // not once per slice like the per-slice docDiagnostics loop above, since it needs to see every
  // element on a slice at once to tell "extra" from "dangling" from "unratified".
  const noteBindingDiagnostics = validateNoteBindings(model, refs, baseDir);

  const allDiagnostics = [...diagnostics, ...docDiagnostics, ...noteBindingDiagnostics];

  const exportDoc = {
    schemaVersion: SCHEMA_VERSION,
    generator: { name: GENERATOR_NAME, version: GENERATOR_VERSION },
    source: { path, sha256: createHash("sha256").update(source, "utf8").digest("hex") },
    model: {
      name: model.name,
      key: computeModelKey(model, path),
      // MIL-235, schema 1.15 — see SCHEMA_VERSION's own doc comment.
      owner: [...(model.owner ?? [])],
      // GH #611, schema 1.24 — see SCHEMA_VERSION's own doc comment.
      namespace: model.namespace ?? null,
      api: model.api ?? null,
      personas: model.personas,
      contexts: model.contexts,
      hasAutomation: model.hasAutomation,
      // MIL-218, schema 1.14 — see SCHEMA_VERSION's own doc comment.
      version: modelVersionExport(baseDir),
      // Declared named types (MIL-64) — independent of the slice timeline, so listed
      // once here rather than nested inside any slice.
      types: model.types.map((t) => ({
        ref: refByTypeId.get(t.id)!,
        name: t.name,
        line: t.line,
        fields: t.fields.map((f) => fieldExport(f, model.typesByName, refByTypeId, model.scalarsByName, refByScalarId, model.enumsByName, refByEnumId)),
      })),
      // Declared identity scalars (GH #477, schema 1.21) — same "independent of the slice
      // timeline" posture as `types` above.
      scalars: model.scalars.map((s) => ({
        ref: refByScalarId.get(s.id)!,
        name: s.name,
        base: normalizeName(s.base),
        line: s.line,
      })),
      // Declared enums (GH #478, schema 1.21) — same "independent of the slice timeline"
      // posture as `types`/`scalars` above.
      enums: model.enums.map((e) => ({
        ref: refByEnumId.get(e.id)!,
        name: e.name,
        members: e.members,
        line: e.line,
      })),
      slices,
      storylines: (model.storylines ?? []).map((st) => ({
        name: st.name,
        source: st.source ?? null,
        after: st.after ?? null,
        sliceKeys: st.sliceIndexes.map((i) => sliceKeys[i]),
        file: st.file ?? null,
      })),
      storylineEdges: storylineMap(model).edges.map((e) => ({
        from: e.from,
        to: e.to,
        kind: e.kind,
        elements: e.elementIds.map((id) => ({ name: model.byId.get(id)?.name ?? id, ref: refOf(id)! })),
      })),
      arrows: model.arrows.map((a) => ({
        from: a.from,
        to: a.to,
        fromRef: refOf(a.fromId),
        toRef: refOf(a.toId),
        line: a.line,
      })),
      // The complete semantic graph (MIL-191, schema 1.10) — every connection the renderer
      // draws and `em query` traverses, from the one derivation (`semanticEdges`), keyed by the
      // same refs the elements above carry. Both endpoints always resolve: `semanticEdges` only
      // emits edges between elements of this model, and every element has a ref.
      edges: semanticEdges(model).map((e) => ({
        from: refById.get(e.from)!,
        to: refById.get(e.to)!,
        source: e.source,
      })),
      ...(places.kind === "ok" ? { places: copyPlaces(places.all) } : {}),
    },
    diagnostics: allDiagnostics.map(serializeDiagnostic),
  };

  return { doc: exportDoc, diagnostics: allDiagnostics };
}
