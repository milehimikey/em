// SPDX-License-Identifier: MIT
// The single declarative registry of every diagnostic `code` `em validate` (and its fs-aware
// siblings in src/catalog/) can emit — severity, a short human title, a static "fix" hint, and
// a usage-log category string, separate from the dynamic per-instance `message` each call site
// still writes inline (MIL-92).
//
// This exists so the skill's own reference docs can be *generated* from the same source the
// tool executes (scripts/generate-skill-docs.ts) instead of hand-copied and left to drift —
// the failure mode MIL-86 hit once already. `pushDiag`/`makeDiag` are the enforcement
// mechanism: severity is looked up here, never hand-typed a second time at the call site, so a
// code and its severity can't silently disagree, and a code used but never registered throws
// immediately rather than shipping an undocumented rule. `usageCategory` is generated into
// docs/usage-data.md's Categories tables the same way (MIL-97) — the fixed vocabulary a
// `.event-modeling.md` Usage log line picks from, so it can't drift from RULES either.
//
// `optIn: true` marks the codes a flag adds — `em validate --slice-ready <key>` (MIL-87) and
// `--check-signed-bodies` (GH #257) — never part of a plain `em validate` run, excluded from the
// generated base rule reference (but still included in the usage-log Categories tables — a
// session can hit them too).

import type { Diagnostic, Severity } from "./validate.js";

export interface RuleDef {
  severity: Severity;
  /** Short human title for a generated table row — not the dynamic per-instance `message`. */
  title: string;
  /** Static, generation-ready fix hint (e.g. "Split them into separate slices."). */
  fix: string;
  /** Fixed-vocabulary string for a `.event-modeling.md` Usage log line (docs/usage-data.md) —
   *  lowercase, terse, log-line-friendly. Deliberately not required to match `title` verbatim:
   *  these strings predate `title` in several cases and are load-bearing in already-committed
   *  usage-log lines, so changing one silently splits one count into two in the aggregation
   *  recipe (docs/usage-data.md). Never reword an existing value for that reason. */
  usageCategory: string;
  /** docs/validation.md H3 anchor this rule nests under, when one exists and covers >1 rule. */
  docAnchor?: string;
  /** True for a flag-gated code: the `--slice-ready`-only codes (src/catalog/sliceReadyValidate.ts,
   *  MIL-87) and `--check-signed-bodies`' (src/catalog/signedBodyValidate.ts, GH #257). */
  optIn?: true;
  /** Rule family selected by `em validate --shape` (GH #282): the advisory storyline-shape lints.
   *  Registering `family: "shape"` is all a new shape lint needs to join that view. */
  family?: "shape";
  /** True for an advisory lint (GH #293): it never gates `--slice-ready` / `em engagement plan` /
   *  the MCP `slice_ready` tool — it is listed under `advisories[]` instead — unless the run is
   *  `--strict`, which promotes it to an error. */
  advisory?: true;
  /** True for a rule outside the shape family whose findings a `.event-modeling.md` Decisions-log
   *  bullet may accept (GH #595, `shape-accepted:` / `accepted:`; src/catalog/acceptedFindings.ts).
   *  Shape-family rules are acceptable without it. Only for warnings a model's owners can decide to
   *  keep: an accepted finding is listed separately, is not counted, and gates nothing. Never set it
   *  on an error-severity rule (an error is never accepted, whatever this says). */
  acceptable?: true;
}

export const RULES = {
  "grid-collision": {
    severity: "error",
    title: "Band collision",
    fix: "Split the colliding elements into separate slices.",
    usageCategory: "same-band collision",
  },
  "command-repeated-across-slices": {
    severity: "warning",
    title: "Command repeated across slices",
    fix: "Merge the slices: one command with several outcomes is one slice — `event A | B @Context`.",
    usageCategory: "command repeated across slices",
    docAnchor: "shape",
    family: "shape",
  },
  "automation-split-by-outcome": {
    severity: "warning",
    title: "Reaction split into one slice per outcome",
    fix: "Model one Automation slice recording the outcomes as alternative events — `event A | B @Context` (docs/patterns.md#automation).",
    usageCategory: "reaction split by outcome",
    docAnchor: "shape",
    family: "shape",
  },
  "retry-slice-of": {
    severity: "warning",
    title: "Slice only retries another command",
    fix: "Re-fire the same reaction via `view … again from` the retry-scheduled event; a different actor's override is its own slice with its own command (docs/patterns.md#automation).",
    usageCategory: "retry slice of another command",
    docAnchor: "shape",
    family: "shape",
  },
  "storyline-reads-without-after": {
    severity: "warning",
    title: "Storyline reads another without declaring `after` it",
    fix: "Add `after \"<the storyline it reads>\"` to the reading storyline (or to one between them); if the two stories are parallel on purpose, accept it on the shape exit gate (docs/storyline.md).",
    usageCategory: "storyline reads another without after",
    docAnchor: "shape",
    family: "shape",
  },
  "again-restates-sources": {
    severity: "warning",
    title: "Continuation restates sources an earlier instance already read",
    fix: "Name only the events that changed the view since the previous instance on the `again` line; the view's field sources are the union across instances, so nothing is lost (docs/dsl.md#view--again).",
    usageCategory: "continuation restates sources",
    docAnchor: "shape",
    family: "shape",
  },
  "write-far-from-read": {
    severity: "warning",
    title: "Write with no read slice near its right",
    fix: "Place the view the write's event lands in straight after the write (a continuation slice, `view X again from \"<Event>\"`); keep a batch continuation for secondary views only (docs/storyline.md).",
    usageCategory: "write far from its read",
    docAnchor: "shape",
    family: "shape",
  },
  "again-batches-writes": {
    severity: "warning",
    title: "Continuation batches several writes",
    fix: "Place the primary view straight after each write (one `again` instance per write, naming only that write's event); keep a batch continuation for secondary views only (docs/storyline.md).",
    usageCategory: "continuation batches several writes",
    docAnchor: "shape",
    family: "shape",
  },
  "view-lookup-source": {
    severity: "warning",
    title: "View reads an event only as a lookup",
    fix: "Carry the field on the event that creates this view's own row instead; if this is a genuine cross-context row change, accept it on the shape exit gate (docs/validation.md#the-shape-exit-gate) rather than fixing it (docs/patterns.md#state-view).",
    usageCategory: "view reads event as lookup",
    docAnchor: "shape",
    family: "shape",
  },
  "alternative-events-no-command": {
    severity: "error",
    title: "Alternative events without a command",
    fix: "Add the command whose decision records one of the alternatives, in the same slice.",
    usageCategory: "alternative events without command",
  },
  "all-of-events-no-command": {
    severity: "error",
    title: "All-of events without a command",
    fix: "Add the command that records every event of the `&` / `allof` group, in the same slice.",
    usageCategory: "all-of events without command",
  },
  "ui-shares-slice-with-automation": {
    severity: "warning",
    title: "`ui` shares slice with a reaction",
    fix: "Move the `ui` to the slice that displays the read model, or drop it.",
    usageCategory: "ui shares slice with reaction",
  },
  "both-ends-of-a-flow/command-no-event": {
    severity: "warning",
    title: "Command without event",
    fix: "Add the event this command records.",
    usageCategory: "command produces no event",
    docAnchor: "both-ends-of-a-flow",
  },
  "timeline-entity-clustered": {
    severity: "warning",
    title: "Lifecycle-per-entity shape (storyline order)",
    fix: "If these are create/update/archive steps on one entity, order the slices by the business journey, interleaving contexts as the story does; if they are steps of one journey, show a screen (a view) after each step. See docs/storyline.md.",
    usageCategory: "consecutive same-context state changes",
    docAnchor: "shape",
    family: "shape",
  },
  "view-no-source": {
    severity: "warning",
    title: "Read model without source",
    fix: 'Add `from "Event"`, or place the view in a slice with an event.',
    usageCategory: "read model has no source",
    acceptable: true,
  },
  "view-from-unresolved": {
    severity: "error",
    title: "Unknown event source",
    fix: "Fix the `from` reference to name an existing event.",
    usageCategory: "view references unknown event",
  },
  "view-from-future-event": {
    severity: "error",
    title: "Backward timeline (view reads a future event)",
    fix: "Move the source to a later `view X again` instance.",
    usageCategory: "event feeds earlier view instance",
  },
  "fields-completeness/view-field-no-source": {
    severity: "warning",
    title: "View field with no source",
    fix: "Add the field to a source event, or remove it from the view.",
    usageCategory: "view field no source",
    docAnchor: "fields-completeness",
  },
  "fields-completeness/event-field-no-source": {
    severity: "warning",
    title: "Event field not from a command",
    fix: "Add the field to a command that records the event (in any slice), mark it assigned if the handler sets it, or remove it from the event.",
    usageCategory: "event field not provided by command",
    docAnchor: "fields-completeness",
  },
  "derived-from-unresolved": {
    severity: "error",
    title: "`derived from` names an unknown event",
    fix: "Name one of the view's actual sources, or drop the traced event from `derived from`.",
    usageCategory: "derived from names unresolved event",
    docAnchor: "fields-completeness",
  },
  "reaction-from-unresolved": {
    severity: "error",
    title: "Unknown read-model source",
    fix: "Project the event into a view first, or fix the `from` reference.",
    usageCategory: "reaction references unknown read model",
  },
  "reaction-from-future-view": {
    severity: "error",
    title: "Backward timeline (reaction reads a future view)",
    fix: "Declare the view in or before the reaction's slice.",
    usageCategory: "reaction reads view before it exists",
  },
  "slice-outside-storyline": {
    severity: "warning",
    title: "Slice outside every storyline",
    fix: "Move the slice inside one of the model's `storyline` blocks (advisory: storylines can be adopted incrementally).",
    usageCategory: "slice outside storyline",
    docAnchor: "storylines",
    family: "shape",
  },
  "storyline-after-unknown": {
    severity: "error",
    title: "`after` names an unknown storyline",
    fix: "Name a storyline declared in this model, or drop the `after` clause.",
    usageCategory: "storyline after names unknown storyline",
  },
  "storyline-after-cycle": {
    severity: "error",
    title: "Storyline `after` cycle",
    fix: "Remove an `after` clause so no storyline comes after itself.",
    usageCategory: "storyline after cycle",
  },
  "storyline-after-out-of-order": {
    severity: "error",
    title: "Backward timeline (storyline declared above the one it comes after)",
    fix: "Move the storyline block below the storyline it comes `after`, or restructure the feed.",
    usageCategory: "storyline declared before its after target",
  },
  "view-again-without-earlier": {
    severity: "error",
    title: "`again` without an earlier declaration",
    fix: "Declare the view plainly the first time it appears.",
    usageCategory: "view again with no earlier declaration",
  },
  "both-ends-of-a-flow/command-untriggered": {
    severity: "warning",
    title: "Command with no trigger",
    fix: "Add a `ui` or the reaction that issues it, both in this slice.",
    usageCategory: "command nothing triggers",
    docAnchor: "both-ends-of-a-flow",
  },
  "both-ends-of-a-flow/reaction-no-command": {
    severity: "warning",
    title: "Reaction with no command",
    fix: "Add the command it triggers, in this slice, or an explicit arrow to one.",
    usageCategory: "reaction triggers no command",
    docAnchor: "both-ends-of-a-flow",
  },
  "both-ends-of-a-flow/view-unconsumed": {
    severity: "warning",
    title: "Read model with no consumer",
    fix: "Add a `ui` or reaction that consumes it, or drop this instance.",
    usageCategory: "read model has no consumer",
    docAnchor: "both-ends-of-a-flow",
  },
  "both-ends-of-a-flow/event-unread": {
    severity: "warning",
    title: "Event nobody reads",
    fix: "Project it into a view, or reconsider recording it.",
    usageCategory: "event not read by any read model",
    docAnchor: "both-ends-of-a-flow",
    acceptable: true,
  },
  "both-ends-of-a-flow/event-unproduced": {
    severity: "warning",
    title: "Event with no producing command",
    fix: "Add the command that records it, or an explicit arrow from one.",
    usageCategory: "event has no producing command",
    docAnchor: "both-ends-of-a-flow",
  },
  "both-ends-of-a-flow/ui-unbacked": {
    severity: "warning",
    title: "`ui` with no read model or command",
    fix: "Add a `view` it displays, or the command it triggers.",
    usageCategory: "ui with no view or command",
    docAnchor: "both-ends-of-a-flow",
  },
  "arrow-backward": {
    severity: "error",
    title: "Backward arrow",
    fix: "Restructure so the target comes later.",
    usageCategory: "arrow points backward",
  },
  "loops-to-forward": {
    severity: "error",
    title: "`loops-to` target not earlier on the timeline",
    fix: "Point `loops-to` at an earlier view, or use `from` on a later `view … again` instance instead.",
    usageCategory: "loops-to points forward",
  },
  "loops-to-unresolved": {
    severity: "error",
    title: "`loops-to` target unresolved",
    fix: "Name a view that exists, or declare it before this event.",
    usageCategory: "loops-to target unresolved",
  },
  "connection-legality/illegal-pair": {
    severity: "error",
    title: "Illegal connection",
    fix: "Only ui→command→event→view→ui and view→reaction→command are legal — the message names the missing step.",
    usageCategory: "illegal connection",
    docAnchor: "connection-legality",
  },
  "arrow-unresolved-source": {
    severity: "error",
    title: "Arrow source unresolved",
    fix: "Fix the arrow's source name.",
    usageCategory: "arrow endpoint unresolved",
  },
  "arrow-unresolved-target": {
    severity: "error",
    title: "Arrow target unresolved",
    fix: "Fix the arrow's target name.",
    usageCategory: "arrow endpoint unresolved",
  },
  "open-issue": {
    severity: "warning",
    title: "Open issue",
    fix: "Resolve the question, then remove the `issue` clause.",
    usageCategory: "open issue",
  },
  "duplicate-name": {
    severity: "warning",
    title: "Duplicate name",
    fix: "Rename one of the duplicates.",
    usageCategory: "duplicate name referenced",
  },
  "shared-event-field-mismatch": {
    severity: "error",
    title: "Shared event declared with different fields, tags or public",
    fix: "Repeat the event bare to inherit the first declaration's fields, tags and public, or make them identical.",
    usageCategory: "shared event field mismatch",
  },
  "translation-name-collision": {
    severity: "warning",
    title: "Translation name reused for different producers",
    fix: "Use a distinct name per producer to avoid confusion.",
    usageCategory: "translation name collision",
  },
  "duplicate-type-name": {
    severity: "warning",
    title: "Duplicate type name",
    fix: "Rename one of the duplicate `type` declarations.",
    usageCategory: "duplicate type name",
  },
  "tag-composite-unknown-field": {
    severity: "error",
    title: "Composite tag names an unknown field",
    fix: "Fix the field name, or add it to the event's fields.",
    usageCategory: "composite tag references unknown field",
  },
  "tag-duplicate-key": {
    severity: "error",
    title: "Duplicate tag key",
    fix: "Rename one of the tags so every key on the event is unique.",
    usageCategory: "duplicate tag key",
  },
  "type-cycle": {
    severity: "error",
    title: "Cyclic type reference",
    fix: "Break the cycle, or route the self/mutual reference through an array.",
    usageCategory: "type cycle",
  },
  "public-field-type-unresolved": {
    severity: "error",
    title: "Public field type unresolved",
    fix: "Give the field a type from the public type table (string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes), `X[]` of one, or a declared `type` — or drop `public`.",
    usageCategory: "public field type unresolved",
    docAnchor: "strict-public-types",
  },
  // GH #477: `scalar Name: base` declarations. Unlike `duplicate-type-name` (a warning — a
  // declared type's references always resolve unambiguously to the first occurrence), these
  // three are errors in the house style: a scalar is a wire-identity declaration, so a
  // redeclaration, an unresolvable base, or a name that silently means two different things
  // (a scalar here, a type there) is a contract defect, not a cosmetic duplicate.
  "scalar-unknown-base": {
    severity: "error",
    title: "Scalar unknown base",
    fix: "Point `base` at one of the public scalar table's names (string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes), case-insensitive.",
    usageCategory: "scalar unknown base",
    docAnchor: "strict-public-types",
  },
  "scalar-duplicate-name": {
    severity: "error",
    title: "Scalar duplicate name",
    fix: "Declare the scalar once; rename or remove the duplicate `scalar` line.",
    usageCategory: "scalar duplicate name",
    docAnchor: "strict-public-types",
  },
  "scalar-type-name-collision": {
    severity: "error",
    title: "Scalar/type name collision",
    fix: "Rename the `scalar` or the `type` so the two names no longer collide — a name can't mean both at once.",
    usageCategory: "scalar type name collision",
    docAnchor: "strict-public-types",
  },
  // GH #478: `enum Name { member, … }` declarations. Same house-style posture as #477's
  // scalar errors (above) — an enum is a wire-identity value set, so getting it wrong is a
  // contract defect, not a cosmetic duplicate. `enum-duplicate-name` extends the scalar
  // precedent (two declarations under one name silently picking first-wins is a worse defect
  // for a value-set identity than it is for a `type`'s shape) even though the issue's own list
  // named only three checks — see REPORT.md.
  "enum-empty": {
    severity: "error",
    title: "Empty enum",
    fix: "Give the enum at least one member, or remove the declaration.",
    usageCategory: "enum empty",
    docAnchor: "strict-public-types",
  },
  "enum-duplicate-member": {
    severity: "error",
    title: "Enum duplicate member",
    fix: "Remove or rename the duplicate member — members are compared case-insensitively.",
    usageCategory: "enum duplicate member",
    docAnchor: "strict-public-types",
  },
  "enum-duplicate-name": {
    severity: "error",
    title: "Enum duplicate name",
    fix: "Declare the enum once; rename or remove the duplicate `enum` block.",
    usageCategory: "enum duplicate name",
    docAnchor: "strict-public-types",
  },
  "enum-name-collision": {
    severity: "error",
    title: "Enum/type/scalar name collision",
    fix: "Rename the `enum` or the colliding `type`/`scalar` so the names no longer collide — a name can't mean both at once.",
    usageCategory: "enum name collision",
    docAnchor: "strict-public-types",
  },
  "lineage-ref-malformed": {
    severity: "error",
    title: "Malformed lineage ref",
    fix: "Fix the value to `<slice-key>@v<N>`, or remove it.",
    usageCategory: "lineage ref malformed",
    docAnchor: "lineage",
  },
  "lineage-ref-cycle": {
    severity: "error",
    title: "Lineage cycle",
    fix: "Break the cycle — a slice can't be its own ancestor.",
    usageCategory: "lineage ref cycle",
    docAnchor: "lineage",
  },
  "lineage-forward-dangling": {
    severity: "error",
    title: "Dangling forward lineage ref",
    fix: "Fix the key, or remove the stale successor.",
    usageCategory: "lineage forward dangling",
    docAnchor: "lineage",
  },
  "lineage-version-impossible": {
    severity: "error",
    title: "Impossible lineage version",
    fix: "Fix the referenced version, or ratify the target slice first.",
    usageCategory: "lineage version impossible",
    docAnchor: "lineage",
  },
  "frontmatter-coherence-implemented-without-link": {
    severity: "warning",
    title: "Implemented without a link",
    fix: "Add `implementedIn` once the slice ships.",
    usageCategory: "implemented without link",
    docAnchor: "frontmatter-coherence",
  },
  "frontmatter-status-unrecognized": {
    severity: "warning",
    title: "Unrecognized slice status",
    fix: "Set `status:` to one of draft, reviewed, ready-to-implement, implemented.",
    usageCategory: "unrecognized slice status",
    docAnchor: "frontmatter-coherence",
  },
  "binding-missing-file": {
    severity: "warning",
    title: "Doc binding points at a missing file",
    fix: "Create the slice doc, or fix the `note` path.",
    usageCategory: "doc binding points at missing file",
  },
  "frontmatter-invalid": {
    severity: "warning",
    title: "Invalid or missing frontmatter",
    fix: "Add the required frontmatter keys, or add a frontmatter block.",
    usageCategory: "invalid or missing frontmatter",
  },
  "note-binding-extra": {
    severity: "warning",
    title: "Extra doc-binding note, ignored",
    fix: "Remove the note, or point it at the slice's actual bound doc.",
    usageCategory: "extra doc-binding note ignored",
    docAnchor: "note-binding-mismatch",
  },
  "note-binding-dangling": {
    severity: "warning",
    title: "Dangling cross-slice note",
    fix: "Create the doc at that path, or fix/remove the note.",
    usageCategory: "cross-slice note points nowhere",
    docAnchor: "note-binding-mismatch",
  },
  "note-binding-unusable": {
    severity: "warning",
    title: "Cross-slice note to a doc with unusable frontmatter",
    fix: "Fix that doc's frontmatter, or fix/remove the note.",
    usageCategory: "cross-slice note targets unusable doc",
    docAnchor: "note-binding-mismatch",
  },
  "note-binding-unratified": {
    severity: "warning",
    title: "Unratified cross-slice note",
    fix: "Add `covers: <this-slice-key>` to that doc's frontmatter, or correct the note's path.",
    usageCategory: "cross-slice note not ratified by target doc",
    docAnchor: "note-binding-mismatch",
  },
  "doc-model-pattern-mismatch": {
    severity: "warning",
    title: "Doc/model pattern mismatch",
    fix: "Fix the doc's `pattern:` frontmatter to match the model, or restructure the slice to match the doc.",
    usageCategory: "doc pattern disagrees with model",
    docAnchor: "doc-model-consistency",
  },
  "doc-model-element-not-in-model": {
    severity: "warning",
    title: "Doc names an element the model doesn't have",
    fix: "Add the element to the model, or fix/remove it in the doc.",
    usageCategory: "doc element missing from model",
    docAnchor: "doc-model-consistency",
  },
  "doc-model-element-not-in-doc": {
    severity: "warning",
    title: "Model element the doc doesn't mention",
    fix: "Add the matching marker to the doc, or remove the element from the model.",
    usageCategory: "model element missing from doc",
    docAnchor: "doc-model-consistency",
  },
  "doc-model-field-mismatch": {
    severity: "warning",
    title: "Doc/model field mismatch",
    fix: "Reconcile the field table with the model's fields — names and types.",
    usageCategory: "doc field table disagrees with model",
    docAnchor: "doc-model-consistency",
  },
  "scenario-when-not-command": {
    severity: "warning",
    advisory: true,
    title: "Scenario's When does not name the slice's command",
    fix: "Make the When bullet name the slice's command (for a reaction slice: the command, the reaction element, or a view of the slice) — each scenario exercises exactly one command. For a Translation, naming the translation element satisfies it.",
    usageCategory: "scenario When names no command",
    docAnchor: "scenario-quality",
  },
  "scenario-then-not-outcome": {
    severity: "warning",
    advisory: true,
    title: "Scenario's Then names no event or rejection",
    fix: "Make the Then bullets name the event(s) the command records, or the rejection/error it returns.",
    usageCategory: "scenario Then names no outcome",
    docAnchor: "scenario-quality",
  },
  "invariant-without-scenario": {
    severity: "warning",
    advisory: true,
    title: "Invariant cited by no scenario",
    fix: "Cite the INV id in the Given/When/Then (or title) of the scenario that exercises it, or add one.",
    usageCategory: "invariant has no scenario",
    docAnchor: "scenario-quality",
  },
  "doc-names-unfed-event": {
    severity: "warning",
    advisory: true,
    title: "Doc names an event its view does not read",
    fix: "Add the event to the view's `from` in the model (if the edge is real), or fix the doc's Source column / scenario.",
    usageCategory: "doc names event view does not read",
    docAnchor: "doc-model-consistency",
  },
  "doc-omits-fed-event": {
    severity: "warning",
    advisory: true,
    title: "Doc omits an event its view reads",
    fix: "Mention the event in the view's Source column (run `em slice sync`), or drop it from the view's `from`.",
    usageCategory: "doc omits event view reads",
    docAnchor: "doc-model-consistency",
  },
  "slice-doc/structured-section-malformed": {
    severity: "warning",
    title: "Malformed structured section",
    fix: "Balance the `<!-- GENERATED:em-slice-…:start -->`/`:end -->` markers (re-create the doc with `em slice new --force` if they are lost), restore the template's table header and run `em slice sync`, and give every `### Scenario:` block a Given, When and Then bullet.",
    usageCategory: "slice doc structured section malformed",
    docAnchor: "structured-sections",
  },
  "slice-doc/generated-region-placeholder": {
    severity: "warning",
    title: "Unresolved placeholder in a signed doc's generated region",
    fix: "A `{{ }}` in a generated region is a prompt, not content: fill the model gap it marks (a field with no source) and run `em slice sync`, or write the scenario a stub describes in `## Scenarios` and run `em slice sync` — the covered stub is retired (on a signed doc the scenario is the next version: `em slice revise`).",
    usageCategory: "signed doc generated region placeholder",
    docAnchor: "generated-region-placeholders",
  },
  "slice-doc/scenario-title-duplicate": {
    severity: "warning",
    title: "Two scenarios in a slice doc share a title",
    fix: "One scenario per title under `## Scenarios`: merge the blocks or rename one. A stub `em slice sync` wrote under a collection field is retired once `## Scenarios` covers it, so it never needs a second copy.",
    usageCategory: "slice doc duplicate scenario title",
    docAnchor: "duplicate-scenario-titles",
  },
  "orphaned-slice-doc": {
    severity: "warning",
    title: "Orphaned slice doc",
    fix: "Rename it to a current slice's key, add `covers:` (plus a `note` binding) to attach it to a live slice, or delete it.",
    usageCategory: "orphaned slice doc left behind by a rename or removal",
    docAnchor: "orphaned-slice-doc",
  },
  "continuation-has-own-doc": {
    severity: "warning",
    title: "Continuation slice has its own doc",
    fix: "Fold this doc's scenarios into slices/<originating-key>.md and delete it; a later `view X again` instance is documented by the view's originating slice.",
    usageCategory: "continuation slice has its own doc",
  },
  "duplicate-slice-name": {
    severity: "warning",
    title: "Duplicate slice name",
    fix: "Rename the slice so its export key is unique.",
    usageCategory: "duplicate slice name",
  },
  "duplicate-element-ref": {
    severity: "warning",
    title: "Duplicate element ref",
    fix: "Rename the element so its export ref is unique.",
    usageCategory: "duplicate element ref",
  },
  "duplicate-type-ref": {
    severity: "warning",
    title: "Duplicate type ref",
    fix: "Rename the type so its export ref is unique.",
    usageCategory: "duplicate type ref",
  },
  "duplicate-scalar-ref": {
    severity: "warning",
    title: "Duplicate scalar ref",
    fix: "Rename the scalar so its export ref is unique.",
    usageCategory: "duplicate scalar ref",
  },
  "duplicate-enum-ref": {
    severity: "warning",
    title: "Duplicate enum ref",
    fix: "Rename the enum so its export ref is unique.",
    usageCategory: "duplicate enum ref",
  },
  // MIL-193: two models in one multi-model invocation whose model keys (kebab-slugged declared
  // names, model/qualifiedRef.ts) collide — the later one takes a `~n` suffix, exactly as
  // `duplicate-slice-name` handles a slice-key collision. Raised by computeModelKeys(), which
  // only ever runs where more than one model is in play (`em query`, MIL-194's `em system`);
  // a single-model compile can never see it.
  "duplicate-model-key": {
    severity: "warning",
    title: "Duplicate model key",
    fix: "Give each model a unique `model \"Name\"` so its key (and every cross-model ref) is stable.",
    usageCategory: "duplicate model key",
  },
  // MIL-160: two input models sharing a directory (so both resolve slice docs at
  // `<that-directory>/slices/<key>.md`) whose compiled slice keys overlap — nothing before this
  // caught it, since computeRefs() dedupes slice keys only within one model's own compile. Raised
  // by src/catalog/modelCollisionValidate.ts, the only cross-model check in the codebase — every
  // other rule is a single-model concern, so this one lives outside model/validate.ts's pipeline
  // and is instead wired directly into the two commands that ever compile more than one model in
  // the same run (`em status`, `em catalog`).
  "cross-model-slice-doc-collision": {
    severity: "warning",
    title: "Colliding slice doc path across models",
    fix: "Give each model its own directory (see docs/cli.md, \"Multi-model projects\").",
    usageCategory: "colliding slice doc path across models",
  },
  // MIL-235: the model-local half of `consumes` — a contract ref (`<modelKey>:<kind>.<slug>`)
  // names a public element by kind + slug with no slice segment, so two public elements of one
  // kind whose names slug alike would make every consumer's ref ambiguous. Raised by `em
  // validate` (model/validate.ts) — it needs nothing outside this model.
  "public-name-not-unique": {
    severity: "error",
    title: "Two public elements of one kind share a name",
    fix: "Rename one of them (or drop `public` from one): a consumer's `consumes <model>:<kind>.<slug>` must name exactly one element.",
    usageCategory: "public name not unique",
  },
  // GH #612: resources. A view's `resource <Context>` clause must name a context of the model
  // (checked on every model). The other two fire only under the header's `api per-resource`,
  // where `em api generate` emits one interface per resource: every public command and view
  // needs a resource, and no two declarations in the contract may share an interface's name.
  "view-resource-unknown-context": {
    severity: "error",
    title: "`resource` names no context",
    fix: "Name one of the model's contexts in the view's `resource` clause (quote a name of several words), or declare the context.",
    usageCategory: "view resource names unknown context",
  },
  "api-resource-unresolved": {
    severity: "error",
    title: "Public command or view has no resource",
    fix: "Add `resource <Context>` to the view, or record an event in the command's slice; `api per-resource` needs a context to choose the interface.",
    usageCategory: "public operation has no resource",
  },
  "api-resource-name-collision": {
    severity: "error",
    title: "Resource interface name collides",
    fix: "Rename the context or the declaration it collides with: `api per-resource` names each interface after its context, and `Events` is taken.",
    usageCategory: "resource interface name collision",
  },
  // MIL-234: an `owner "..."` entry on the model header that is not a CODEOWNERS handle. A
  // warning, not an error: MIL-235's manifest migration writes the 1.0 manifest's free-text
  // owner onto the header as-is, and a 1.13 estate must keep validating clean. `em system
  // codeowners` skips such an owner (it can only route a handle or an email).
  "owner-not-a-handle": {
    severity: "warning",
    title: "Model owner is not a CODEOWNERS handle",
    fix: "Write the owner as a GitHub user (`@alice`), a team (`@org/team`), or an email address, so `em system codeowners` can route review to it.",
    usageCategory: "owner not a handle",
  },
  // MIL-194: the codes `em system [<manifest>|<dir>]` raises while verifying a seam manifest
  // (docs/cli.md "em system") against each model's export document — the cross-model half of
  // "both ends of a flow": every `public` event/view needs a declared reader somewhere in the
  // system, every externally-fed reaction needs a declared producer. Raised by
  // src/system/verify.ts (pure, over export JSON only — never a compiled model) and
  // src/system/manifest.ts (the manifest's own shape). Registered here, like
  // `cross-model-slice-doc-collision`, so severity/title/fix generate into the same reference
  // tables every other code does; none of them is ever raised by `em validate` itself.
  "system-manifest-invalid": {
    severity: "error",
    title: "Seam manifest invalid",
    fix: "Fix the manifest: `systemSchemaVersion: \"2.0\"` (or `\"2.1\"` to declare `repos:`), `models:` with a readable `source` per model, and nothing else (`seams:`/`owner:` moved into the models — run `em upgrade`).",
    usageCategory: "seam manifest invalid",
    docAnchor: "seam-manifest",
  },
  "system-model-key-mismatch": {
    severity: "error",
    title: "Manifest model key differs from the export's `model.key`",
    fix: "Rename the manifest's `models:` key to the computed key the message prints.",
    usageCategory: "seam manifest model key mismatch",
    docAnchor: "seam-manifest",
  },
  // MIL-235: a 1.0 manifest (seams + owners in system.yaml) still verifies, with this warning.
  "system-manifest-outdated": {
    severity: "warning",
    title: "Seam manifest is schema 1.0",
    fix: "Run `em upgrade <model>.em --apply` once: it moves `seams:` into `consumes` clauses and `owner:` onto each model header, and rewrites the manifest to 2.0.",
    usageCategory: "seam manifest outdated",
    docAnchor: "seam-manifest",
  },
  // MIL-235: a translation's `consumes` ref, resolved against the loaded models' exports.
  "consumes-unknown-model": {
    severity: "error",
    title: "`consumes` names a model the system does not have",
    fix: "Fix the model key (the kebab-slug of the producer's `model \"Name\"`), or add that model to the system.",
    usageCategory: "consumes unknown model",
    docAnchor: "seam-manifest",
  },
  "consumes-unknown-element": {
    severity: "error",
    title: "`consumes` names no public element of that model",
    fix: "Point the ref at an element the producer marks `public` (`em export` lists them), or ask the producer to publish it.",
    usageCategory: "consumes unknown element",
    docAnchor: "seam-manifest",
  },
  // MIL-239: the consumer-adaptation check — a `consumes` binding whose consuming translation
  // still declares a field the producer's public element no longer has (or types differently).
  "consumer-not-adapted": {
    severity: "error",
    title: "Consuming translation no longer matches the producer's public element",
    fix: "Update the translation's field block to the producer's current fields (a renamed field names its new name in the message). Additive producer changes never raise this — consumers tolerate unknown fields.",
    usageCategory: "consumer not adapted",
    docAnchor: "seam-manifest",
  },
  "seam-endpoint-unresolved": {
    severity: "error",
    title: "Seam endpoint does not resolve",
    fix: "Fix the ref to an element the named model actually exports (`em export` lists every ref), or re-declare the seam after a rename.",
    usageCategory: "seam endpoint unresolved",
    docAnchor: "seam-manifest",
  },
  "seam-source-not-public": {
    severity: "error",
    title: "Seam source is not `public`",
    fix: "Mark the event/view `public` in its model, or point the seam at the element that is.",
    usageCategory: "seam source not public",
    docAnchor: "seam-manifest",
  },
  "seam-consumer-not-reaction": {
    severity: "error",
    title: "Seam consumer is not a reaction",
    fix: "Point `to` at a translation/automation element (or a slice containing exactly one).",
    usageCategory: "seam consumer not a reaction",
    docAnchor: "seam-manifest",
  },
  "seam-duplicate": {
    severity: "warning",
    title: "Duplicate seam",
    fix: "Remove the repeated `from`/`to` pair.",
    usageCategory: "duplicate seam",
    docAnchor: "seam-manifest",
  },
  "dangling-public-event": {
    severity: "warning",
    title: "Public event/view no seam consumes",
    fix: "Declare the seam that reads it, or drop `public` if nothing outside the model does.",
    usageCategory: "public event not consumed by any seam",
    docAnchor: "seam-manifest",
  },
  "unbound-translation": {
    severity: "warning",
    title: "Externally-fed reaction no seam feeds",
    fix: "Declare the seam whose `to` is this reaction, or give it an in-model `from`.",
    usageCategory: "externally-fed reaction not bound by any seam",
    docAnchor: "seam-manifest",
  },
  "undeclared-seam-candidate": {
    severity: "warning",
    title: "Looks connected across models, no seam declared",
    fix: "Declare the seam, or rename one side so the name match stops looking like a link.",
    usageCategory: "undeclared seam candidate",
    docAnchor: "seam-manifest",
  },
  // MIL-240: raised only by `em system scope` (a change-set check over git), never by `em validate`.
  "seam-crossing": {
    severity: "error",
    title: "Change set alters a contract and its consumer together",
    fix: "Split the change set: land the producer's public-surface change first, then adapt the consuming model in a later change. Review on the contract file is the only override.",
    usageCategory: "seam crossing",
    docAnchor: "seam-scope",
  },
  "seam-crossing-greenfield": {
    severity: "warning",
    title: "New public surface lands with its first consumer",
    fix: "Nothing to fix: a public element no consumer was bound to at the base revision is new surface, not a crossing. Later changes to it are crossings.",
    usageCategory: "seam crossing greenfield",
    docAnchor: "seam-scope",
  },
  "multi-model-change-set": {
    severity: "warning",
    title: "Change set touches more than one model",
    fix: "Prefer one model per change set. Unrelated models in one change set are fine; models joined by a seam are not, once a contract changes.",
    usageCategory: "multi-model change set",
    docAnchor: "seam-scope",
  },
  "code-spans-seam": {
    severity: "warning",
    title: "Code change spans a seam",
    fix: "Keep one code module per model and change the two sides of a seam in separate change sets.",
    usageCategory: "code spans seam",
    docAnchor: "seam-scope",
  },
  // GH #527: the code map (`code-map.yaml` beside the model, codemap/codeMapValidate.ts). None can
  // fire on a model with no code map.
  "code-map-invalid": {
    severity: "error",
    title: "Code map invalid",
    fix: "Fix `code-map.yaml`: `codeMapSchemaVersion: \"1.0\"` and at least one of `default`, `personas`, `contexts`, `elements`, each entry a `{ repo, root }` place (docs/code-map-schema.md).",
    usageCategory: "code map invalid",
    docAnchor: "code-map",
  },
  "code-map-unknown-repo": {
    severity: "error",
    title: "Code map names an undeclared repo",
    fix: "Declare the repo under `repos:` in `system.yaml` (`systemSchemaVersion: \"2.1\"`), or use `self` for the model's own repository.",
    usageCategory: "code map unknown repo",
    docAnchor: "code-map",
  },
  "code-map-unknown-persona": {
    severity: "error",
    title: "Code map names an unknown persona",
    fix: "Use a persona the model declares, spelled as in the model, or remove the entry.",
    usageCategory: "code map unknown persona",
    docAnchor: "code-map",
  },
  "code-map-persona-unmapped": {
    severity: "warning",
    title: "A persona's ui falls to the default place",
    fix: "Add the persona under `personas:` in code-map.yaml, naming the default place if that is where its screens belong.",
    usageCategory: "code map persona unmapped",
    docAnchor: "code-map",
  },
  "code-map-reaction-apart": {
    severity: "warning",
    title: "A reaction is placed apart from the command it issues",
    fix: "Add the translation or processor under `elements:` in code-map.yaml, naming the place where it runs: the place it has now, or its command's.",
    usageCategory: "code map reaction apart",
    docAnchor: "code-map",
  },
  "code-map-unknown-context": {
    severity: "error",
    title: "Code map names an unknown context",
    fix: "Use a context the model declares, spelled as in the model, or remove the entry.",
    usageCategory: "code map unknown context",
    docAnchor: "code-map",
  },
  "code-map-unknown-element": {
    severity: "error",
    title: "Code map override names a missing element",
    fix: "Key the override by the element's export ref (`<slice-key>/<kind>.<slug>`, as `em refs` prints it), or remove it.",
    usageCategory: "code map unknown element",
    docAnchor: "code-map",
  },
  "code-map-element-unplaced": {
    severity: "error",
    title: "Element has no place",
    fix: "Add the element under `elements:` in `code-map.yaml`, map its persona or context, or give the map a `default:` (the state file's `Code roots:` also serves as one).",
    usageCategory: "code map element unplaced",
    docAnchor: "code-map",
  },
  // MIL-218: the model-level counterpart to `em slice conform`'s per-slice certification — warns
  // when the `.em` content hash or the slice-version vector has moved since the last `em model
  // version bump` (src/catalog/modelVersionValidate.ts, modelVersion.ts's `modelVersionDrift`
  // predicate). Silent when no `model-versions/*.json` manifest exists at all — a repo that
  // never bumped a design version isn't nagged.
  "model-version-stale": {
    severity: "warning",
    title: "Model version stale",
    fix: "Run `em model version bump` to record the current model content/slice-version vector.",
    usageCategory: "model version stale",
    docAnchor: "model-version-stale",
  },
  // MIL-265: model-declared invariants (`invariant INV-<MNEMONIC>-<n> "rule"` after a command or
  // event). The two ID errors are model-only (model/validate.ts) and can only fire on a model that
  // has an `invariant` line; the three advisories compare the model with the slice docs'
  // Invariants sections (catalog/invariantsValidate.ts). `declared-in-both` is the "hint" the
  // ticket names — `Diagnostic` has no severity below warning, so it is a warning.
  "invariants/malformed-id": {
    severity: "error",
    title: "Malformed invariant ID",
    fix: "Rename the ID to the `INV-<MNEMONIC>-<n>` shape, e.g. `INV-ORD-1` (2-4 uppercase letters/digits, then a number).",
    usageCategory: "invariant id malformed",
    docAnchor: "invariants",
  },
  "invariants/duplicate-id": {
    severity: "error",
    title: "Duplicate invariant ID",
    fix: "Give each model-declared invariant its own ID — a rule is declared once, on the element it guards.",
    usageCategory: "invariant id declared twice",
    docAnchor: "invariants",
  },
  "invariants/public-command-without-invariants": {
    severity: "warning",
    title: "Public command declares no invariants",
    fix: "Add an `invariant INV-<MNEMONIC>-<n> \"rule\"` line after the command, or declare its rules in the slice doc's Invariants section.",
    usageCategory: "public command without invariants",
    docAnchor: "invariants",
  },
  "invariants/doc-cites-undeclared": {
    severity: "warning",
    title: "Slice doc cites an undeclared invariant",
    fix: "Declare the ID in the model (or in a slice doc's Invariants section), or fix the citation.",
    usageCategory: "slice doc cites undeclared invariant",
    docAnchor: "invariants",
  },
  "invariants/declared-in-both": {
    severity: "warning",
    title: "Invariant declared in the model and in a slice doc",
    fix: "Keep the model's `invariant` line; in the doc, cite the ID and elaborate instead of restating it as a `**INV-…:**` rule.",
    usageCategory: "invariant declared in model and doc",
    docAnchor: "invariants",
  },
  // GH #286: advisory shape lint over a command's invariants (model-declared, plus its bound
  // doc's when the slice has one command). Emitted by catalog/invariantsValidate.ts.
  "command-second-intent": {
    severity: "warning",
    title: "Command carries a second intent",
    fix: "Split the conditional rule set into its own command; both commands may record the same event (a bare repeat of the event is legal).",
    usageCategory: "command carries second intent",
    docAnchor: "shape",
    family: "shape",
  },
  "slice-ready-unknown-slice": {
    severity: "error",
    title: "Unknown --slice-ready key",
    fix: "Pass a valid export key that exists in this model.",
    usageCategory: "slice-ready key does not exist",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-no-doc-bound": {
    severity: "warning",
    title: "No doc bound",
    fix: 'Bind a slice doc via `note "slices/<key>.md"`.',
    usageCategory: "slice-ready slice has no doc bound",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-status-not-ready": {
    severity: "warning",
    title: "Not ready-to-implement",
    fix: "Set `status: ready-to-implement`.",
    usageCategory: "slice-ready slice not ready-to-implement",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-open-questions-unchecked": {
    severity: "warning",
    title: "Unchecked Open Questions",
    fix: "Check off the remaining Open Questions.",
    usageCategory: "slice-ready slice has unchecked open questions",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-not-ratified": {
    severity: "error",
    title: "Not ratified",
    fix: "Record the sign-off with `em slice ratify --by <name>`.",
    usageCategory: "slice-ready slice not ratified",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "ratified-by-not-in-roster": {
    severity: "error",
    title: "ratifiedBy is not on the ratifier roster",
    fix: "The doc's `ratifiedBy:` names someone the roster (`em-policy.yaml`'s `ratifiers:`, or a legacy `ratifiers.yaml`) does not permit for this slice's context — re-ratify it with a permitted name (`em slice revise --withdraw`, review, `em slice ratify --by <name>`), or update the roster.",
    usageCategory: "ratifiedBy not in roster",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "reviewed-by-not-in-roster": {
    severity: "error",
    title: "reviewedBy is not on the reviewer roster",
    fix: "The doc's `reviewedBy:` names someone the roster's `reviewers:` list does not permit for this slice's context -- re-review it with a permitted name, or update the roster.",
    usageCategory: "reviewedBy not in roster",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "roster-invalid": {
    severity: "error",
    title: "Ratifier roster invalid",
    fix: "Fix the roster file (`em-policy.yaml`, or a legacy `ratifiers.yaml` with `rosterSchemaVersion: \"1.0\"`): `ratifiers:` and/or `reviewers:` as non-empty lists of `{ name, contexts? }`.",
    usageCategory: "ratifier roster invalid",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "policy-invalid": {
    severity: "error",
    title: "Process policy invalid",
    fix: "Fix `em-policy.yaml`: `policySchemaVersion: \"1.0\"`, then any of `merge`, `review`, `ratification` (`inline`, `inline-violation`), `amendment` (`prose-sections`), `ratifiers`, `reviewers` -- unknown keys and out-of-range values are errors.",
    usageCategory: "policy file invalid",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-body-changed-since-ratification": {
    severity: "error",
    title: "Body changed since ratification",
    fix: "The doc body no longer matches the `ratifiedHash:` recorded at sign-off — either revert the edit; or, when only prose sections changed (Intent, Trigger & Actor, Dependencies, Consumed by) and the public surface is untouched, re-sign it in place with `em slice amend <file> <key> --by <name>`; or re-ratify the new content (`em slice revise --withdraw`, then review and `em slice ratify --by`). A deferral after sign-off (`em slice defer` rewrites a body line) is the usual cause: defer before ratifying.",
    usageCategory: "slice-ready body changed since ratification",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-missing-ratified-hash": {
    severity: "error",
    title: "No ratifiedHash (strict mode)",
    fix: "`--require-ratified-hash` is on and this ready-to-implement doc records no `ratifiedHash:` (ratified before em 1.15, grandfathered by `em upgrade`, or hand-edited). Re-ratify it so the signed body has an identity: `em slice revise --withdraw`, review, `em slice ratify --by`.",
    usageCategory: "slice-ready ready doc has no ratifiedHash (strict)",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-body-changed-since-ratification": {
    severity: "error",
    title: "Signed body changed (any status)",
    fix: "`em validate --check-signed-bodies` (GH #257) found a doc — ready, implemented, or otherwise — whose body no longer matches the `ratifiedHash:` recorded at sign-off. Revert the edit, or open the next version (`em slice revise`, review, `em slice ratify --by`) so the change is signed. A deferral written by `em slice defer` never trips this; a hand edit does.",
    usageCategory: "signed body changed since ratification",
    docAnchor: "signed-bodies",
    optIn: true,
  },
  "slice-ready-contract-stale": {
    severity: "error",
    title: "Contract missing or stale",
    fix: "Regenerate the model's contract with `em api generate <model>` and commit it.",
    usageCategory: "slice-ready public slice contract not current",
    docAnchor: "slice-readiness",
    optIn: true,
  },
  "slice-ready-structured-section-malformed": {
    severity: "error",
    title: "Structured section malformed",
    fix: "Fix the generated regions / `### Scenario:` blocks `slice-doc/structured-section-malformed` names, then re-run the gate.",
    usageCategory: "slice-ready structured section malformed",
    docAnchor: "slice-readiness",
    optIn: true,
  },
} as const satisfies Record<string, RuleDef>;

export type RuleCode = keyof typeof RULES;

/** Build one diagnostic, severity looked up from the registry — the per-instance `message`
 *  (and optional `line`/`refs`) is all a call site supplies. Throws on an unregistered code:
 *  a typo here is a bug in the validator itself, not a model-quality finding, so it fails loud
 *  rather than shipping a diagnostic with no matching rule doc. */
export function makeDiag(code: RuleCode, extra: { message: string; line?: number; refs?: string[] }): Diagnostic {
  const rule = RULES[code];
  if (!rule) throw new Error(`makeDiag: unknown rule code "${code}" — register it in src/model/rules.ts`);
  return { severity: rule.severity, code, ...extra };
}

/** `diags.push(makeDiag(...))`, spelled as one call — the common case at every validator site. */
export function pushDiag(diags: Diagnostic[], code: RuleCode, extra: { message: string; line?: number; refs?: string[] }): void {
  diags.push(makeDiag(code, extra));
}
