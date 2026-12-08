# Validation rules

`em validate` checks a model against the rules of Event Modeling. Errors block rendering
(`em render` refuses, `em watch` skips the save); warnings print but don't. The same checks
run on every command that reads a model.

Every rule below has a stable `code` in `em export`/`em diff --json`'s `diagnostics[]` (added
in schema `1.4`/`1.5`, MIL-91) — e.g. the "read model with no consumer" row is
`both-ends-of-a-flow/view-unconsumed`. Terminal output (what's shown here in prose) never
changes; `code` is the CI-matchable contract for consumers that want to gate or bucket
findings without parsing message text. See [cli.md](cli.md#em-export-file).

## Errors

| Rule | Fix |
|---|---|
| Two elements of the same band in one slice (a collision — e.g. two commands, or two `ui`s in the same persona row) | Split them into separate slices — or, when both are `event`s that are two outcomes of one command on one context, write `event A \| B @Context` (or a `oneof { … }` block, [dsl.md](dsl.md#alternative-events--event-a--b-context)); when the one command records both, write `event A & B @Context` (or an `allof { … }` block, [dsl.md](dsl.md#all-of-events--event-a--b-context)) |
| `event A \| B @Context` alternatives in a slice with no command (`alternative-events-no-command`, GH #278) | Add the command whose decision records one of them, in the same slice |
| `event A & B @Context` all-of events in a slice with no command (`all-of-events-no-command`, GH #596) | Add the command that records every one of them, in the same slice |
| `view X from "Event"` where no such event exists | Fix the name, or add the missing event |
| An event feeding a view instance that sits earlier on the timeline | Add `view X again` at the point where the event lands, and move the source there (see [timeline.md](timeline.md)) |
| A reaction's `from "View"` where no such read model exists | Fix the name, or add the missing view |
| A reaction reading a view before any instance of it exists | Declare the view in or before the reaction's slice |
| An event's `loops-to "View"` naming a view at the same slice or later (`loops-to-forward`) | Point `loops-to` at an earlier view, or use `from` on a later `view … again` instance instead |
| An event's `loops-to "View"` naming a view that doesn't exist, or a name that resolves to a non-view (`loops-to-unresolved`) | Fix the name, or declare the view before this event |
| `view X again` with no earlier declaration of `X` | Declare the view plainly the first time it appears |
| An `arrow` endpoint that matches no element | Fix the name |
| An `arrow` that points backward in time | Restructure so the target comes later |
| An `arrow` between element kinds the four patterns don't connect | Add the missing step — the message names it |
| A declared `type` nesting itself with no array to terminate it (directly or through other declared types) | Break the cycle, or route the self/mutual reference through an array (`children: Node[]`) if the data is genuinely tree-shaped — see [dsl.md](dsl.md#named-types) |
| An inline field whose type contains a second `name:` — fields separated by whitespace instead of commas, e.g. `{ orderId: string  total: number }` (GH #245). A parse error with no diagnostic `code`: it stops the parse at that line, and the message suggests the comma form | Separate inline fields with commas (`{ orderId: string, total: number }`), or put one field per line — see [dsl.md](dsl.md#fields) |
| A composite `tag` naming a field the event doesn't declare (`tag-composite-unknown-field`) | Fix the field name, or add it to the event's fields — see [dsl.md](dsl.md#event-tags) |
| An event declaring the same tag key twice — inline identity and element-level keys share one namespace (`tag-duplicate-key`) | Rename one of the tags so every key on the event is unique — see [dsl.md](dsl.md#event-tags) |
| A lineage ref (`split-from`/`merged-from`/`superseded-by`) that doesn't match the `<slice-key>@v<N>` grammar (`lineage-ref-malformed`) | Fix the value to `<slice-key>@v<N>`, or remove it |
| A lineage ref that names its own slice, or that closes a cycle with another slice's lineage ref (`lineage-ref-cycle`) | Break the cycle — a slice can't be its own ancestor |
| `superseded-by` naming a slice absent from the current model (`lineage-forward-dangling`) | Fix the key, or remove the stale successor |
| A lineage ref naming a version higher than the target slice's own current `version:` (`lineage-version-impossible`) | Fix the version number, or ratify the pending delta on the target slice first (bumping its `version:`) |
| A view field's traced `derived from "Event A", "Event B"` naming an event that isn't among the view's actual sources (`derived-from-unresolved`) | Name one of the view's actual sources — the `from` events of any of its instances (including `view X again`), or the same-slice events for a `from`-less view — or drop the traced event |
| Two `public` elements of the same kind whose names slug alike (`Order Placed` / `Order-Placed`) — a consumer's `consumes <model>:<kind>.<slug>` names no slice, so it couldn't tell them apart (`public-name-not-unique`, MIL-235). A `view … again` instance is the same read model, not a second name | Rename one, or drop `public` from one — see [dsl.md](dsl.md#consuming-another-models-public-surface) |
| A view's `resource <Context>` naming no context of the model (`view-resource-unknown-context`, GH #612). Checked on every model | Name one of the model's contexts, spelled as the model spells it (quote a name of several words: `resource "Order Management"`), or declare the context — see [dsl.md](dsl.md#one-interface-per-resource) |
| Under `api per-resource`: a public command whose slice records no event, or a public view with no source event and no `resource` clause (`api-resource-unresolved`, GH #612). It has no context, so no interface can hold its op | Record the command's event in its slice; add `resource <Context>` to the view |
| Under `api per-resource`: a context whose interface name is taken (`api-resource-name-collision`, GH #612) — the context is named `Events`, two contexts with a public command or view have names that PascalCase alike, or the name equals a `model`, `scalar` or `enum` the contract declares (context `Order` beside a public view `Order`) | Rename the context or the declaration it collides with. em refuses and does not rename, because a binding file writes the interface name |
| A storyline declared `after` a storyline that doesn't exist (`storyline-after-unknown`, GH #277) | Fix the name, or drop the `after` clause — see [Storylines](#storylines) |
| Two storylines declared `after` each other, directly or through a chain, or a storyline `after` itself (`storyline-after-cycle`) | Remove an `after` clause — a story cannot follow itself |
| A flow between two storylines related by `after` that the composed timeline reads forward but the full-model render would draw right-to-left, because the storyline is declared above the one it comes after (`storyline-after-out-of-order`) | Move the storyline blocks into timeline order (the referenced storyline first) |
| A field of a `public` command/event/view (or of a declared `type` reachable from one) whose type is not in the public type table, not `X[]`, and not a declared `type` — including an untyped one (`public-field-type-unresolved`) | Use a table type, `X[]`, or a declared `type` — see [Strict public types](#strict-public-types) |

The timeline rules ("time flows left to right") are the Two Laws in action;
[timeline.md](timeline.md) explains them with examples.

### Connection legality

em infers a slice's arrows from its shape, and only ever infers legal ones, so a
hand-written `arrow` is the single way an illegal connection can get into a model. Those are
checked against the [four patterns](patterns.md): the only pairs allowed are
`ui → command`, `command → event`, `event → read model`, `read model → ui`,
`read model → reaction`, and `reaction → command`.

Everything else is an error, reported with the step that's missing:

```
error:39 arrow "Open Ticket" -> "Ticket Queue" connects a command directly to a read
         model: an event has to sit between them (command -> event -> read model)
```

That one is the CQRS violation — a write is only ever visible to a reader through the event
it recorded. The same check catches `read model → command` (a reaction belongs between
them), `event → command`, `event → event` (Law 1), and an arrow between two instances of one
read model (see [timeline.md](timeline.md)).
[examples/timeline-rules-invalid.em](../examples/timeline-rules-invalid.em) collects one of
each; run `em validate` on it to see all five.

### Lineage

This is one place this table's checks aren't a pure function of the `.em` source: resolving a
`split-from`/`merged-from`/`superseded-by` ref means also reading `slices/*.md` frontmatter
(see [slice-doc-schema.md](slice-doc-schema.md#lineage-grammar-and-cardinality)). It is one of
three fs-aware rule families in `em validate`, alongside
[frontmatter coherence](#frontmatter-coherence) and the opt-in
[slice readiness](#slice-readiness) gate; every other rule reads only the `.em`.

The rigor boundary is deliberate (ratified MIL-84, 2026-08-13): **validate checks what the
current tree can falsify, and stays silent about what it can't.** `split-from`/`merged-from`
are claims about history — for a rename, merge, or removal, the predecessor is *supposed* to
be absent from the current tree afterward. `merged-from: cart@v3` on a doc whose predecessor
was legitimately removed references an absent key **forever**; that's the steady state a real
merge leaves behind, not a defect, so it gets no diagnostic at all — not even a warning. Only
what's actually checkable against the present gets flagged: malformed grammar, a
self-reference or cycle, a `superseded-by` pointing at nothing (a *forward* ref — it names the
present, so absence there is a real broken link), and version arithmetic that names a future
that hasn't happened when the target does resolve.

Deep historical verification — did `slice@vN` really, once, exist? — never happens in core
validate; a same-commit authoring convention substitutes for it instead. The lineage ref is
written in the same ratification commit that performs the operation it records, so the PR diff
already contains both sides of the claim, and the reviewer's read of that diff *is* the history
check, at the moment history was still the present. If a deeper audit (walk git, prove every
ref) is ever wanted, that's a separate CI-recipe-tier or conformance-walker concern — never
this fast, current-tree-only rule.

That "separate CI-recipe-tier" concern is exactly what `em ledger` (MIL-89) is: a two-revision
check of a different invariant (does a slice doc's `version:` field agree with its content?),
opt-in and never folded into `em validate` for the same reason — it needs git history this
command deliberately never touches. See [cli.md#em-ledger-file](cli.md#em-ledger-file) and
[ci.md#em-ledger-opt-in](ci.md#em-ledger-opt-in).

## Warnings

| Rule | Fix |
|---|---|
| A `processor`/`translation` triggers no command | Add the command it issues, in this same slice, or an explicit `arrow` to one elsewhere |
| A `ui` shares a slice with a `processor`/`translation` | `ui` only wires to a `command` a person issues; move it to the slice that displays the read model, or drop it |
| Reaction slices split by outcome (`automation-split-by-outcome`) or a `Retry <X>` slice (`retry-slice-of`) — see [Shape](#shape) | Merge the outcomes into one slice; model a retry as another trigger of `<X>` |
| A command nothing triggers | Add the screen it's issued from, or the reaction that issues it, both in this slice |
| A command that records no event | Add the event, or reconsider the command |
| An event with no producing command | Add the command that records it, or an explicit `arrow` from one |
| An event no read model reads | Project it into a view, or reconsider recording it |
| A read model with no source | Add `from "Event"`, or place it in a slice with an event |
| A read model nothing consumes | Add the screen that displays it or the reaction that watches it, or drop the instance |
| A `ui` with no read model backing it and no command it issues | Add a `view` it displays, or the command it triggers, or reconsider the screen |
| Two `translation`s sharing a name but reading from different producers | Rename one; a shared name for two unrelated external messages reads as one and confuses whoever reads the model next |
| A name defined more than once and referenced by a `from` or `arrow` (not a same-context event repeat — see [Shared events](#shared-events)) | Rename; references resolve to the first occurrence |
| An event marked `public` that no read model reads (unconditional variant of "An event no read model reads") | Mark it `public` only if its consumer is outside this model; otherwise add the view |
| A view marked `public` with no consumer (unconditional variant of "A read model nothing consumes") | Mark it `public` only if its consumer is outside this model; otherwise add the screen or reaction |
| A declared `type` name defined more than once — unconditional, unlike the element check above (there's no legitimate unreferenced-duplicate case for a named type) | Rename; references resolve to the first occurrence |
| A model `owner` that is not a CODEOWNERS handle (`owner-not-a-handle`, MIL-234): not `@user`, `@org/team` or an email, e.g. the free text `"Storefront team"` | Write `owner "@org/team"`; `em system codeowners` skips a non-handle owner |
| A slice outside every storyline, once the model declares any `storyline` block (`slice-outside-storyline`, GH #277 — advisory so a model can adopt storylines incrementally) | Move the slice inside one of the storylines — see [Storylines](#storylines) |
| A run of 3 or more consecutive State Change slices that all write one context, with the next view reading only that context (`timeline-entity-clustered`, GH #281) | If they are create/update/archive operations on one entity, order the slices by the business journey, interleaving contexts; if they are steps of one journey, show a screen after each step — see [Shape](#shape) |
| A view reads another context's event only to fill a column, not because that event changes a row it owns (`view-lookup-source`, GH #398) — see [Shape](#shape) | Carry the field on the event that creates this view's own row instead, or accept a genuine cross-context row change on the shape exit gate |
| A storyline reads another storyline's events (a `from`, `arrow` or `loops-to` crossing the boundary) without an `after` chain reaching it (`storyline-reads-without-after`, GH #420) — see [Shape](#shape) | Add `after "<that storyline>"` to the reading storyline, or accept the parallel stories on the shape exit gate |
| A `view … again` instance restates an event an earlier instance already read, with that event not recorded again between them (`again-restates-sources`, GH #424) — see [Shape](#shape) | Name only the events that changed the view since the previous instance; field sources are the union across instances |
| A State Change slice whose nearest reader, in its own storyline, sits more than 2 slices to its right (`write-far-from-read`, GH #590) — see [Shape](#shape) | Place the view the event lands in straight after the write (`view X again from "Event"`) |
| A `view … again` instance reads events from 3 or more separate writes (`again-batches-writes`, GH #590) — see [Shape](#shape) | One `again` instance per write for the primary view; keep a batch continuation for secondary views only |
| An element carries an open `issue "text"` | Resolve the question, then remove the clause |
| A `view` field with no matching field on any source event, and not marked `derived` — or, for a collection field `T[] derived from "E1", …`, an element-type field of `T` that no named event carries and that is not itself marked `derived` on the `type`, as a top-level field or as a field of the declared element type of an array field on the event (one level, e.g. `optionValues: VariantOptionValue[]`); or a view field (plain, or a collection element) whose `derived from values[].attributeValueId` path source (GH #383) does not resolve on a source event (each segment's `[]` marker must match the event field's arrayness) or resolves only with a leaf type that does not match the field's | Add the field to the event, drop it from the view, mark it `derived` if it's genuinely computed, or give it a `derived from <path>` source if the event renamed/flattened it |
| An `event` field not provided by any command in its slice | Add the field to the command, or drop it from the event |
| A slice doc's `status: implemented` with no `implementedIn` link (`frontmatter-coherence-implemented-without-link`) | Add the `implementedIn` link, or move `status` back if it hasn't actually shipped |
| A slice doc's `status:` that is not one of `draft`, `reviewed`, `ready-to-implement`, `implemented` (`frontmatter-status-unrecognized`, GH #411) | Set `status:` to one of the four — a legacy label or a typo reads as "unknown" to every status-driven reader and as not shipped to CI |

Rendering also warns (without failing) when a `note "path.md"` points at a file that
doesn't exist.

### Storylines

`storyline "Name" [source "url"] [after "Other"] { slice … }` blocks (GH #277, [dsl.md](dsl.md#storylines))
group slices. A repeated storyline name continues the storyline; a continuation block that adds or
changes `source`/`after` is a parse error (`storyline-clause-on-continuation`, reported as a syntax
error with no diagnostic `code`).

- `slice-outside-storyline` (warning) fires once for every slice declared outside all storylines, as soon as
  the model declares at least one. A model with no storyline never sees it.
- `after "<storyline>"` composes the timeline of the storyline that declares it: its slices are read as if
  they followed the referenced storyline's last slice. The forward-only rules — `view-from-future-event`,
  `reaction-from-future-view`, `arrow-backward` and `loops-to-forward` — and `from`/`again` resolution use
  that composed timeline (referenced storyline → this storyline) for slices of storylines related by
  `after`; every other pair keeps comparing file order. A view of the referenced storyline reading an event
  of the storyline that comes after it is therefore still `view-from-future-event`.
- `storyline-after-unknown` and `storyline-after-cycle` (errors) reject an `after` that names no storyline
  or that closes a loop.
- `storyline-after-out-of-order` (error): the composed timeline would let an arrow point left in the
  full-model render (file order), which is an error rather than a special render. Declare the referenced
  storyline above the one that comes after it.

### Both ends of a flow

Seven warnings guard the chain that runs screen/reaction → command → event → read model →
screen/reaction. Read in order they say: something starts the write, the write records
something, someone projects it, and someone looks at the projection. Every element in that
chain has a link in and a link out, and each warning is one link missing.

Put another way: they enforce that every slice is a **complete** instance of one of the
[four patterns](patterns.md), not a half-slice. A State Change is `ui → command → event`; a State
View is `event → read model → ui`. A slice holding only part of one is unfinished.

- **A command nothing triggers** is a write nobody can start. A command is issued by a person
  on a screen or by a reaction acting on their behalf — it doesn't fire itself. It counts as
  triggered when a `ui` sits in its slice, when an automation/processor/saga/translation sits
  in that **same** slice, or when an explicit `arrow` points to it from a screen or reaction
  elsewhere.
- **A reaction that triggers no command** is the mirror case: a decision the system never acts
  on. A `processor`/`automation`/`saga`/`translation` never records an event itself — it counts
  as triggering when a `command` sits in its own slice, or via an explicit `arrow` from it to a
  command elsewhere.
- **A command that records no event** is a write that changes nothing.
- **An event with no producing command** is a fact with no traceable cause — the record side
  can't happen on its own. It counts as produced when a `command` sits in its slice (either
  order), or via an explicit `arrow` into it from a command.
- **An event no read model reads** is a write nobody can see. There is no point recording a
  fact nothing projects. It counts as read when a `view` names it in `from`, when a `view` with
  no `from` sits in its slice, or when an explicit `arrow` points from it to a read model. Any
  instance of a repeated read model counts, so `view X again from "Event"` satisfies it.
  The other way round, a bare `view X again` (no `from`, in a slice with no event) is not a view
  with no source when another instance of `X` has one: it says a later screen reads a view that
  is already fed, and `view-no-source` stays quiet (GH #597).
  **Shared events (one event recorded by several commands) are checked per recording site:** each
  site needs a reader at or after it — a `view` (an `again` instance counts) whose `from` names
  the event, a `loops-to`, or an explicit `arrow` to a read model — so a site placed after every
  reader warns (`this recording of "X" (slice "S") has no reader after it`). Time flows forward
  for reading as it does for `from` (see [timeline.md](timeline.md#law-2--forward-only)).
  A reaction consuming it does **not** count — reactions read read models, not events.
  **Exemption:** An event marked `public` is part of the published integration surface — its
  reader is outside this model, possibly outside this system. The warning is suppressed; record
  the fact and let downstream contracts govern consumption.
- **A read model nothing consumes** is information projected out of the system and then dropped.
  It counts as consumed when a `ui` sits in its slice (State View), when a reaction sits in its
  slice or reads it by name from a later slice (Automation/Translation), or via an explicit
  `arrow` out of it. In a headless model the consumer is the `ui` tagged to the API-caller
  persona — same rule, no special case. Each instance of a repeated read model needs its own
  consumer, but a reaction's isn't limited to the single instance nearest it: em's
  span-1/wire-once DSL rules force an accumulating read model across several instances, each
  re-declaring it with `from` naming only the newly adjacent event, and the consuming reaction
  legitimately sits only at the last one (MIL-75) — or earlier than the follow-on updates of a
  to-do list, since `view X again from "E"` must sit after the event E that happens later in the
  story while the processor that works the list is drawn once, where the list is first worked
  (GH #365). A reaction therefore watches the logical read model as a whole: every instance of a
  view a reaction reads by name, before or after it, counts as consumed. (Rendering still draws
  the reaction's arrow to the nearest instance at-or-before it — that resolution is unchanged;
  only which instances count as *consumed* broadens.) A `ui` reader is not broadened: a screen
  shows one instance, so a continuation in a slice with no `ui` and no reaction anywhere still
  needs `shown on "Screen"` or should not be added.
  **Exemption:** A view marked `public` is a published read API or webhook response shape for
  an external consumer — its reader is outside this model. The warning is suppressed; document
  it as part of the integration surface.
- **A `ui` with no read model backing it and no command it issues** is a screen with nothing
  driving it — often a GET endpoint quietly dropped during extraction, since it doesn't fit the
  "each endpoint is a command" framing that fits the write side. It counts as backed when a
  `view` sits in its slice (State View), it issues a command when one sits in its slice (State
  Change), or via an explicit `arrow` in either direction. A `ui` sharing a reaction's slice
  with no view present gets the more specific "renders disconnected here" warning instead
  (above), not this one — whether or not that slice also has the reaction's own command. When the
  reaction has a `from`, the stacked `ui` also blocks its usual bottom entry, so the renderer
  enters a reaction that shares a slice with a `ui` from the side facing its source column (a
  short path through the gutters between columns) rather than looping over the whole diagram.

**Loop-backs.** A resolved [`loops-to "View"`](dsl.md#loops-to) clause also counts as an
event being read — the loop re-feeds an earlier read model instead of projecting into a new
one, but it's still a real consumer, so the event-unread warning stays quiet. An *unresolved*
or *forward* `loops-to` does **not** count: the event still warns as unread, on top of its own
`loops-to-forward`/`loops-to-unresolved` error — a broken loop is not a silent pass.

All seven are warnings rather than errors on purpose. A model under construction spends most of
its life with one end of a flow ahead of the other, and errors block rendering — `em watch`
would stop redrawing mid-session exactly when you most want to see the diagram.

### Shape

`timeline-entity-clustered` (GH #281) is an advisory lint for the lifecycle-per-entity shape: a
model written as CRUD on a timeline instead of in business-journey order. It fires on a run of
at least 3 consecutive State Change slices whose events all sit on **one** context, when the
next view-bearing slice reads only that context and no view fed by another context sits inside
the run. It fires once per run; `--json` carries `refs` to every slice key in the run, and the
message names the first and last slice and the context. The threshold is a constant
(`TIMELINE_ENTITY_CLUSTER_MIN_RUN`), not configurable: for 1.18.0 the thresholds of the shape
lints are constants, with a rules-config knob tracked as Backlog.

The message gives two outcomes, because the shape alone cannot tell them apart. If the slices
are create/update/archive operations on one entity, reorder them by the business journey,
interleaving contexts as the story does. If they are consecutive steps of one journey (for
example place order, add line, confirm order), the hit points at a missing intermediate
screen: show what the user sees between the steps, a view after each step.

The lint is exempt for a model with fewer than 2 distinct event contexts (no `@Context` at all,
or every event on one): there is nothing to interleave. A trailing `view ... again` instance is
judged by its logical view's union of sources across all instances, consistent with the
`slice sync` view region.

`command-repeated-across-slices` (GH #278) is an advisory lint for the one-column-per-outcome shape: the
same command name declared in several slices. One command with several possible outcomes is **one** slice —
merge them and write the outcomes as alternatives, `event A | B @Context` or a `oneof { … }` block
([dsl.md](dsl.md#alternative-events--event-a--b-context)). It fires once per command name; `refs` point at
every declaration. (`alternative-events-no-command`, an error, fires on a slice with alternatives but no
command.)

`automation-split-by-outcome` (GH #292) is an advisory lint for a reaction split into one slice per
outcome. It fires once per group when two or more `automation`/`processor`/`saga`/`translation`
slices in one context are fed by the same read model (or the same source event through it), their
commands share a stem (verb included, outcome words removed), and their events differ only by an
outcome word: `Fulfil Order` / `Order Fulfilled` beside `Fail Order Fulfilment` / `Order Fulfilment
Failed`. The plain past-tense success sibling joins the group once another sibling carries an
unambiguous outcome word (`Succeeded`, `Failed`, `Rejected`, `Retried`, `Timed Out`, `Declined`);
verb forms match loosely (fulfilled, fulfilment, fulfil). `Completed`, `Cancelled` and `Expired` are
domain verbs and never form a group alone (`Cancel Order` beside `Complete Order` is quiet), and a
`translation` that merely shares a view with processors has no matching command stem. `refs` are
every sibling slice key plus each reaction and command. Fix: one Automation slice recording the
outcomes as alternative events, `event A | B @Context`, see [patterns.md](patterns.md#automation). The
outcome vocabulary is a constant list. `retry-slice-of` is its milder companion: a State Change
slice (no reaction) whose only command is `Retry <X>`, where `<X>` is another slice's command;
`refs` are both commands. Fix: re-fire the same reaction via `view … again from` the retry-scheduled event; a different actor's override is its own slice with its own command. Both carry the
`shape` family and may appear on existing models.

`view-lookup-source` (GH #398) is an advisory lint for the views-as-lookups shape: a view reading
another event only as a lookup rather than because that event changes a row the view owns — see
the generation rule in the methodology reference
(`.claude/skills/event-modeling-shared/reference/methodology.md`, next to "a read model is one
information need") and [patterns.md](patterns.md#state-view). It fires once per (view, source)
pair when a view's source event, other than the view's own first (row-creating) source, is
declared `@Context`-different from that first source **and** is itself the first (row-creating)
source of some *other* view — the cheap signal: that event really does create rows somewhere, just
not in this view, so reading it here is probably only to copy a column onto the row the first
source created. `refs` are the flagged view, the lookup event, and every other view it genuinely
feeds as a row-creating source. A within-context lookup (same context as the view's first source)
never fires — the heuristic can't see it; the generation rule is the only guard there, and false
positives are expected on a real cross-context state change (two genuine sibling causes of the
same row, e.g. a checkout ending a hold on the same item): fix by moving the lookup field onto the
row-creating event, or accept the finding on the shape exit gate like any other shape finding — no
new DSL clause, the same `--waive-file`/Decisions-log mechanism every shape lint already uses.
Carries the `shape` family.

`storyline-reads-without-after` (GH #420) is an advisory lint for the flow between stories: a
storyline that reads another storyline's events (any `from`, `arrow` or `loops-to` whose source
sits in storyline A and target in storyline B) is, in story terms, after it, and the storyline
canvas (`em render --map`) draws that read as a connector between the two frames. It fires once
per (A, B) pair when B declares no `after` chain reaching A, naming the crossing events; `refs`
are the crossing source elements then the reading elements. A pair related the other way round
(A comes after B yet B reads A) is a backward feed the forward-only rules already report, so it
is skipped. Fix: `storyline "B" after "A"` (or on a storyline between them); two stories that are
parallel on purpose stay so — accept the finding on the shape exit gate. Carries the `shape`
family.
`again-restates-sources` (GH #424) is an advisory lint for continuations: a `view X again from
…` instance names only the events that changed the view since the previous instance. It fires
once per instance that restates a source an earlier instance of the same view already read, when
that event is not recorded again between the two instances on the composed timeline (an event
recorded in between is a genuine new change and never fires). `refs` are the instance, the
previous instance, then the restated events. Restating is never needed for completeness: a view's
field sources are the union of `from` across all its instances (GH #235), and the generated
"built from" list says so. Carries the `shape` family.

`write-far-from-read` (GH #590) is an advisory lint for a write the picture never shows landing:
every event can have a reader (so `both-ends-of-a-flow/event-unread` is quiet) while the reader
sits at the far end of a run of commands. For each State Change slice (a command that records at
least one event) it finds the nearest view instance **in the same storyline** that reads one of
the slice's events, counting slices of that storyline only: a reader in the write's own slice is
distance 0, one in the storyline's next slice is distance 1. It fires when the nearest reader is
more than 2 slices to the right (`WRITE_READ_MAX_DISTANCE`, a constant), once per write; the
message names the command, the event, the reading view and its slice, and the distance. "Reads"
is what `event-unread` means by it: the instance's own `from` (which includes its `updates from`
names), a view with no `from` in the event's own slice, or an explicit `arrow "Event" -> "View"`.
A write that records several events (alternatives, `event A | B @Ctx`, included) is fine when
any one of them has a reader within distance. Skipped, per event: a `public` event (its reader
is outside the model) and an event consumed by a resolved `loops-to`; an event read only in
another storyline, or by nothing, counts no reader, so a write whose only readers are in another
storyline is quiet in this version (an unread event is `event-unread`'s). Each recording of a
shared event (GH #279) is judged by the nearest reader at or after that recording. A model with
no `storyline` block is measured as one storyline, the whole timeline; in a model that has
storylines, a slice outside all of them is left to `slice-outside-storyline`. A write inside a
run that `timeline-entity-clustered` reports is not reported again: that finding names the same
slices and asks for the same fix, and the first write of such a run is always more than 2 slices
from the trailing view. `refs` are the
write's command then its events, all under the write's slice key, and nothing from the reading
slice, so an accepted finding is listed by the write alone. Fix: place the view the event lands
in straight after the write, a continuation slice `view X again from "Event"`. Carries the
`shape` family.

`again-batches-writes` (GH #590) is its companion, the usual cause: one `view X again`
instance that reads events from 3 or more separate writes (`AGAIN_BATCH_MIN_WRITES`, a
constant), where a write is a State Change slice (a reaction's events do not count). An event
is traced to the State Change slices that recorded it before the instance and since the
previous instance of the same view that read that event, so a shared event (GH #279) recorded
by three commands in between counts three writes, and a recording an earlier instance already
took is not counted again. Two events of one write are one write. It fires once per instance,
in any storyline, and never on a view's first declaration; the message lists the writes; `refs`
are the `again` instance alone. Fix: place the primary view straight after each write (one
`again` instance per write, naming only that write's event) and keep a batch continuation only
for secondary views. Carries the `shape` family.

Reorder by the story ("create a class, then its attributes, then a product that uses them") and
the run breaks up; the lint goes quiet without any suppression. It is a warning like every other
here — it never blocks a render — and it carries the `shape` family, which `em validate --shape` selects. See [storyline.md](storyline.md) for the ordering method.

### The shape exit gate

`em validate <model>.em --shape` ([cli.md](cli.md#--shape-gh-282)) runs only the shape-family lints and
exits 0. The design skill's **model phase ends on it** (GH #282): every finding is either fixed in the
model or accepted by one bullet in `.event-modeling.md` `## Decisions log`,

```
- 2026-10-18: shape-accepted: <rule> <refs> — <reason>
```

`em validate` reads these bullets ([Accepted findings](#accepted-findings), GH #595): an accepted
finding is listed in an `accepted` block, apart from the findings, and is not counted, so the gate's
re-run reports `ok — no shape findings` once every finding is fixed or accepted.

The gate passes only when **every remaining finding, waived or not,** has such a bullet: a
`--waive-file <path>` baseline (lines `<rule-code> <slice-key>`, or a bare `<slice-key>` for all shape rules
on that key) only silences the CLI count for an estate that carries shapes it has decided to keep; it is
never a substitute for the record. A finding that is both waived and accepted stays under `waived`, and
`--json` marks it `accepted: true` there, so the gate can check the record for waived findings too.
The skill refuses to move to the slice phase otherwise. `em engagement plan` lists the findings that are
not accepted on the engagement's slices in its pre-flight.
A rule joins the family by registering `family: "shape"`; today that includes `timeline-entity-clustered`,
`slice-outside-storyline`, `automation-split-by-outcome`, `retry-slice-of`, `view-lookup-source`,
`storyline-reads-without-after`, `again-restates-sources`, `write-far-from-read` and
`again-batches-writes`.

### Accepted findings

A finding the model's owners decide to keep is recorded as one bullet in the `## Decisions log`
section of the model's `.event-modeling.md` (GH #595):

```
- 2026-10-18: shape-accepted: timeline-entity-clustered create-class rename-class retire-class — one entity, CRUD on purpose
- 2026-10-18: accepted: slice-outside-storyline nightly-import — a utility slice, not part of a story
```

`em validate` (plain, `--shape` and `--slice-ready`), the MCP `validate` and `slice_ready` tools
and the `em engagement plan` pre-flight read these bullets. An accepted finding is still listed,
in its own `accepted` block, but it is not a warning any more: it is not printed with the
diagnostics, not counted in any total, does not make `--shape` unclean, raises no pre-flight
`shape` finding and never gates `--slice-ready`.

**The bullet.** Only bullets under `## Decisions log` (up to the next heading) are read. After the
`- ` of the bullet:

```
<YYYY-MM-DD>: shape-accepted: <rule> <ref> [<ref> …] — <reason>
<YYYY-MM-DD>: accepted: <rule> <ref> [<ref> …] — <reason>
```

| Part | Rule |
|---|---|
| date | `YYYY-MM-DD` followed by `:`. Required (it is what makes the bullet a Decisions-log entry `em changelog` reads). |
| keyword | `shape-accepted:` or `accepted:`. The two mean the same. Any letter case; the keyword may be bold or in backticks (`**shape-accepted:**`). A bullet whose text does not start with one of them is an ordinary decision and is ignored. |
| `<rule>` | The rule code, exactly as `em validate --json` prints it in `code` (case included). |
| `<ref>` | One or more refs, separated by spaces and/or commas. Each is a ref of the finding (`refs` in `--json`) or a slice key above it. Matched exactly, case included. |
| separator | An em dash `—` or en dash `–` (spaces around it optional), or ` - ` / ` -- ` with a space on both sides. The first one ends the refs. |
| `<reason>` | Everything after the separator. Required. Indented continuation lines below the bullet belong to it. |

`<rule>` and each `<ref>` may be wrapped in backticks or quotes; a trailing comma is dropped.

**The match** is the `--waive-file` match. A finding is accepted when a bullet names its rule
code and **every** one of the finding's refs is a listed ref or lies under one (`create-class`
covers `create-class` and `create-class/command.create-class`, never `create-classes`). Several
bullets of the same rule can cover one finding between them. A finding with no refs is never
accepted. Listing more refs than the finding has is harmless.

**Which rules can be accepted.** The shape family (every rule that `em validate --shape` lists),
plus any rule whose registry entry is marked `acceptable`. Two are (GH #591): `view-no-source` and
`both-ends-of-a-flow/event-unread`. Both gate `--slice-ready` ([slice readiness](#slice-readiness)),
so accepting such a finding un-blocks its slice: use it for a real exception, such as a view filled
by a system outside the model or an event only another system reads, and say so in the reason. No
other rule can be accepted, and an error never can: a bullet naming such a rule has no effect and
is reported.

**Bullets that do nothing** are printed on stderr as `note:` lines and listed in `--json` under
`acceptedNotes`. They are notes, not diagnostics: they are not warnings, are not counted and never
change an exit code.

| `kind` | Meaning | What to do |
|---|---|---|
| `stale` | The bullet is well formed but covers no current finding: the finding was fixed, a slice was renamed, or the refs do not cover every ref of the finding. | Remove the bullet, or correct its refs (copy them from the finding's `refs`). |
| `unknown-rule` | `<rule>` is not a rule code. | Correct the code. |
| `rule-not-acceptable` | `<rule>` is a rule that cannot be accepted. | Fix the finding; remove the bullet. |
| `unparseable` | The bullet starts with the keyword but has no date, no rule, no refs or no reason. | Rewrite it in the form above. |

`--slice-ready` reports only the notes of bullets that list a ref under that slice; plain
`em validate` and `--shape` report all of them.

**Where the file is.** `.event-modeling.md` in the directory of the model file given to the
command; a split model's storyline files belong to their root model file and share its state file.
When the state file's `Model file:` names a different `.em` file in that directory (a scratch copy
beside the model), its bullets are not read for that other file. With no state file, or no
accepted bullet, the text output is what it was before 1.25.0 and the JSON documents differ only by
empty `accepted` / `acceptedNotes` arrays and an `accepted` count of 0.

`--strict` does not un-accept a finding: acceptance is applied first, and what is left is promoted.

`command-second-intent` (GH #286) is an advisory lint for a command carrying a second intent:
it fires when a command has at least 2 invariants (model-declared, or from its bound slice doc
when the slice has one command) whose rule text opens with a conditional on the same field,
`If|When|Only if|Unless <field> is|are set|present|provided|non-null|not null|given|supplied`
(field bare or backticked, grouped case-insensitively; the tail is required for every opener, so
plain guards like "Unless quantity is positive" never fire). It fires once per command and field;
`refs` is the command ref followed by each invariant ID. The pattern list is a constant, like the
other shape lints. Fix: split the conditional rule set into its own command. Both commands may
record the same event: a bare repeat of the event inherits the first declaration's fields and is legal
(`shared-event-field-mismatch` is the only error, for a repeat whose fields differ). It carries the `shape` family.

### Translation naming

A `translation` reading from two different producers under the same name is a different kind
of duplicate than the "name defined more than once" check above: that check only fires when
something else references the ambiguous name via `from` or `arrow`, since the confusion it
guards against is *which* declaration a reference resolves to. A translation is itself a
producer, not typically something else's target, so two same-named translations reading from
different sources would otherwise pass silently — this check fires unconditionally, because
the confusion is in reading the model, not in resolving a reference. Two translations that
read from the *same* producer (e.g. repeated next to it for clarity) are not a collision and
stay quiet.

### Shared events

An event declared in more than one slice with the same name **and** the same context is one
logical event — two commands recording the same fact — and draws no `duplicate-name` warning.
Declare it bare in the later slice; it inherits the first declaration's fields, element-level
`tag` clauses and `public` (same fact, same consistency boundary, same publication status). A
view's `from "Event"` draws an arrow from the recording sites it reads: each site feeds the
nearest instance of the reading view at or after it, so `view X again from "Event"` draws arrows
only from the sites recorded since the previous instance of X that also reads the event (the first
instance keeps every site at or before it; with no new site the edge set is unchanged). Same name
in a different context still warns `duplicate-name`. `public-name-not-unique` skips the repeats
(they are the same public event, not a second one).

| Check | Fix |
|---|---|
| `shared-event-field-mismatch` (error): a later declaration of a shared event declares fields, tags or `public` that differ from the first declaration's | Drop them to inherit the first's, or make them identical |
| `both-ends-of-a-flow/event-unread` (warning), per site: a recording site of a shared event has no reader at or after it | Add `view V again from "Event"` after it (see [both-ends-of-a-flow](#both-ends-of-a-flow)) |

### Fields completeness

This is the payoff of the `{ fields }` block for slicing rigor: once you bother writing down
what data an element actually carries, `em validate` can check that data flows forward
consistently instead of trusting it by eye.

- **View ← events** — every field on a `view` should trace back to a field on one of its
  source events (any instance of each named event, unioned; a `view X again` instance's `from`
  events count toward the same view). A view field with no matching
  event field gets a warning — unless the field carries a trailing `derived` clause (below).
- **Event ← command** — every field on an `event` should trace back to a field on **one of
  the commands that record it**, unioned across every slice the event appears in (GH #344).
  A bare repeat of the event inherits the first definition's fields, so two commands may
  record the same event (the shape lint's "separate command for the `p` case" advice): a field
  that either command provides is fine, whichever slice it sits in. A field *no* recording
  command provides gets a warning — reported once per event, not once per repeat — unless the
  field carries a trailing `assigned` clause (below). No new syntax: there is no per-field
  "which command provides this" form.
  A fieldless recording command anywhere silences the event's check (it may be the provider).
  A bare repeat inherits the first definition only when it is the same logical event: the same
  name and context (a bare repeat without `@Ctx` in a multi-context model takes the model's
  first context).

Both checks only fire when **both sides declare `{ fields }`** — the view/event being
checked, and *every* element on the contributing side (every source event of the view;
every command recording the event). A model that never uses fields produces zero completeness
warnings, a view/event that hasn't gotten a fields block yet is silently skipped rather
than flagged, and a mixed contributing side (say, `from "A", "B"` where only `A` declares
fields) is also skipped — a fieldless `B` may well be the field's provider, so a warning
there could flag a legitimate field. Field names are matched with the same
normalization as `from`/`arrow` references (trim, lowercase, collapse whitespace); types are
not compared. UI fields, cross-slice/automation tracing, and rename detection are out of
scope for now.

**`assigned` — mark a system-assigned event field (MIL-148).** An identifier the server
mints, an `…At` timestamp taken at decision time — these legitimately appear on an event
without appearing on the command that triggered it, because the client never supplied them;
the handler did. Mark such a field with a trailing `assigned` clause (event fields only,
same trailing-clause family as `tag` and `renamed from`) and it's excluded from the event ←
command check entirely — no warning, and (unlike a warning) it no longer counts against
`em validate --slice-ready` either:

```
event Order Placed {
  orderId assigned
  customerId
  total: Money
  placedAt: Instant assigned
}
```

An `assigned` field stays fully visible to view ← event tracing — the marker narrows only
the event ← command check, not what a downstream view is allowed to read.

**`derived` — mark a view field computed from which events have landed (MIL-200).** A status
that steps through states as different events arrive, a position recomputed as an ordinal
over existing rows, an availability flag two events can flip: these are real view fields, but
by construction they aren't copied from any single source event's payload, so the View ←
events check above can never match them on name. Mark such a field with a trailing `derived`
clause (view fields only, its own trailing-clause family — it doesn't share `tag`/`renamed
from`'s event/command-only posture) and it's excluded from the View ← events check entirely —
no warning, and it no longer counts against `em validate --slice-ready` either. Optionally
trace it — `derived from "Event A", "Event B"` — naming the event(s) whose arrival the value
actually depends on; the traced form still checks something, since every named event must
resolve among the view's actual sources (the union of `from` across the view's originating and every `again` instance, or the same-slice events for a
`from`-less view), an error (`derived-from-unresolved`) otherwise:

```
view Room Catalog from "Room Booked", "Room Delisted" {
  roomId: UUID
  bookedAt: Instant
  availability: String derived from "Room Booked", "Room Delisted"
}

view Waitlist Queue from "Waitlist Entry Added" {
  entryId: UUID
  position: Integer derived
}
```

Before `derived` existed, the only choices for a field like this were a permanent, un-fixable
warning, or dropping the field out of the `.em` entirely and describing it only in the slice
doc's prose — the latter being the usual workaround before this marker existed, at the cost of `em
export` no longer knowing the field exists. **Everything else in this section is still just a
warning, and some of it will be correct and permanent** — these warnings never block a render
or a merge, but note that (like an un-marked field before `derived` existed) an un-marked
warning does **not** block `--slice-ready` unless its code is on the
[gating list](#slice-readiness) (see [cli.md](cli.md)).

An `issue` warning never blocks by default, same as every other warning — `em render`,
`em watch`, and `em validate` all still succeed on a model with open issues. Use
`em validate --list-issues` to print just the open issues (slice, element, line, text), and
`em validate --fail-on-issues` (opt-in) to make CI fail while any remain — see
[cli.md](cli.md).

`divergence "text"` (see [dsl.md](dsl.md#accepted-divergence)) deliberately raises **no**
warning — unlike `issue`, it records a deviation that's already been reasoned about and
ratified, and the entire point of the annotation is that it stops re-firing on every run. Use
`em validate --list-divergences` to audit them on demand; there's no `--fail-on` flag for it
since an accepted divergence should never fail a build.

### Frontmatter coherence

`em validate`'s second fs-aware rule (MIL-85), alongside lineage above: it reads a slice doc's
shipped record (MIL-283: `shippedVersion:`, or a pre-1.15 `status: implemented`) and
`implementedIn` frontmatter and flags exactly one combination as broken — a **shipped** slice with
no `implementedIn` link at all. Everything else is silent, including the one combination that
looks the most like drift at a glance: a `draft`/`reviewed`/`ready-to-implement` doc whose
`version` is past its shipped version (`unpropagated-delta` — the next version is open over a
shipped one, which is exactly what `em slice revise` and `mark-implemented`'s auto-open produce).

Requires usable frontmatter — a closed fence with every required key present
(`hasUsableFrontmatter()`, `src/catalog/sliceDoc.ts`), the exact same predicate `em export`'s
`frontmatter-invalid` gate uses, so the two can't silently disagree on what counts as a readable
doc. A legacy body-label-dialect doc (MIL-86's accepted-input form, no `---` fence) never
carries `implementedIn` at all, since that key has no legacy form; a doc with a fence but a
missing required key (e.g. no `version`) is equally unreadable for this purpose. Either way this
rule stays silent rather than flag an unreadable doc as incoherent.

**Unrecognized status (`frontmatter-status-unrecognized`, GH #411).** The same pass warns when a
bound doc's `status:` is not one of the four canonical values (`draft`, `reviewed`,
`ready-to-implement`, `implemented` — case-insensitive, as every reader of `status` is). The
reader stays lenient on purpose: `em export` still reports the value as written
(`slice.doc.status: "active"`), `em status` buckets it as `unknown`, `em slice index` shows it
as-is — nothing is dropped or rewritten. The warning exists because those readers, and any CI
that decides what is built from `status`, treat an unknown value as not shipped, and `em
validate` is often the only gate: a legacy label (`active`, `done`) or a typo (`implemnted`)
used to pass silently. The message names the value and the four it could be. When this fires,
the implemented-without-link check is skipped for that doc (an unrecognized status has no
shipped record to be incoherent with), so a doc gets one warning, the one that names the fix.
Warning severity keeps it non-breaking, as the report asked; there is no strict flag because the
four values are the whole enum and every `em slice …` command writes one of them.

**The non-obvious case, and the one this rule must never flag:** re-ratifying a shipped slice
(bumping `version`, drafting a new delta) correctly flips `status` back off `implemented` —
typically to `ready-to-implement` — while `implementedIn` keeps naming the *prior* version's PR
until the new version ships. That mismatch (`status` no longer `implemented`, `implementedIn`
still set) is the expected signature of a ratified-but-unshipped delta, not incoherence — see
[slice-doc-schema.md#status-under-re-ratification](slice-doc-schema.md#status-under-re-ratification).
Flagging it would train people to ignore the warning, which is worse than not having the rule at
all. `em export`'s `slice.doc.driftSignal` (schema `1.5`, extended in schema `1.13`/MIL-214)
carries the same classification (`in-sync` / `never-implemented` / `unpropagated-delta` /
`implemented-without-link` / `uncertified`) for consumers — like the event-modeling skill's
`conform` phase — that need to distinguish "known, unpropagated delta" from "real drift" without
re-deriving this rule's logic themselves. `uncertified` (MIL-214 — `status: implemented` with a
link, but `conformedVersion` absent or not matching the current `version`) is the same "expected,
not a defect" shape as `unpropagated-delta`: this rule never flags it either — it's the normal
post-ship-before-first-conform state, not incoherence.

### Signed bodies

`em validate --check-signed-bodies` (GH #257, 1.17.0) is opt-in and status-independent: every
slice doc that records a `ratifiedHash:` is compared to its body, whatever its `status`. It
closes the gap `--slice-ready` leaves open — that check runs for one named slice and only while
it is `ready-to-implement`; after `em slice mark-implemented` nothing compared the hash to the
body again, so a shipped doc's signed content could drift with no diagnostic anywhere (`em
ledger` watches `version:` against content, not the hash). The history-aware twin is `em ledger`'s
`ledger-body-changed-without-reratification` ([cli.md](cli.md#em-ledger-file)).

| Code | Severity | Meaning |
|---|---|---|
| `slice-body-changed-since-ratification` | error | A doc with a `ratifiedHash` whose body no longer matches it in any scope — the message names the doc's `status` and `version`. Compared through `ratifiedHashScope` (GH #253, GH #347): the hash covers the authored text only, so a generated region `em slice sync` rewrote never trips this (since 1.19.0), nor does a deferral written by `em slice defer`; a hash recorded by 1.17.0–1.18.x (`v1.17`, regions inside) or before 1.17.0 (`legacy`, whole body) with an intact body passes; a hand edit of authored text does, whatever scope the hash was recorded in. Docs with no hash are not reported — that is `--slice-ready --require-ratified-hash` (GH #256). Fix: revert the edit, or open the next version (`em slice revise`, review, `em slice ratify --by`) so the change is signed |

### Slice readiness

`em validate --slice-ready <key>` (MIL-87) is the one rule family that never runs
unconditionally — it's opt-in, scoped to a single named slice, and exists to answer one
question: is this slice safe to hand to an implementer? Native `em` form of the check that used
to live only in em-sdd-bridge's `assertReadyToImplement`. See
[cli.md#--slice-ready-key-mil-87](cli.md#--slice-ready-key-mil-87) for usage and exit-code
semantics. Add `--json` (MIL-128) for a machine verdict naming each of the 6 gates below
individually (`docBound`/`frontmatterUsable`/`statusReady`/`noUncheckedOpenQuestions`/`ratified`/`contractCurrent`) plus the
overall `ready` boolean, instead of scraping this table's codes out of stderr prose — see
[cli.md#--json-mil-128](cli.md#--json-mil-128).

| Code | Severity | Meaning |
|---|---|---|
| `slice-ready-unknown-slice` | error | The given key names no slice in this model — a bad argument, not a model-quality finding |
| `slice-ready-no-doc-bound` | warning | No element declares `note "slices/<key>.md"` (or a ratified `covers` cross-binding to a different slice's doc, MIL-121 — see below) — the note-binding gate `em export`'s doc join (MIL-91) also uses |
| `binding-missing-file` / `frontmatter-invalid` | warning | Reused verbatim from `em export`'s doc join (see [slice-doc-schema.md](slice-doc-schema.md)) — the note names a path with no file there, or the file exists but its frontmatter isn't usable |
| `slice-ready-status-not-ready` | warning | The doc's `status` isn't `ready-to-implement` |
| `slice-ready-open-questions-unchecked` | warning | The doc's `## Open Questions` section has one or more unchecked (`- [ ]`) items |
| `slice-ready-not-ratified` | error | The doc is `ready-to-implement` but carries no `ratifiedBy` — e.g. right after `em slice reratify` cleared it (MIL-259). Fix: `em slice ratify --by <name>` |
| `slice-ready-body-changed-since-ratification` | error | The doc is `ready-to-implement` and carries a `ratifiedHash`, but its body no longer hashes to it — the spec was edited after sign-off, so the ratification stands on content that is gone (MIL-284). Silent on a doc ratified before 1.15 (no hash), and on a hash in an older scope whose body is still intact (recorded by 1.17.0–1.18.x or before 1.17.0; `em upgrade` re-stamps it). The text between generated region markers (GH #347, 1.19.0) and the `## Open Questions` heading with its `deferred to v<n>` items (GH #253) are outside the hash, so `em slice sync` refreshing a region or `em slice defer` recording a deferral after sign-off never trips this; a `- [ ]` added by hand does. Fix: revert the edit; for a **prose-only** change (the default prose sections: Intent, Trigger & Actor, Dependencies & Read Models Affected, Consumed by) re-sign in place with `em slice amend <file> <key> --by <name>` (GH #488, [cli.md](cli.md#em-slice-amend-file-slice-key---by-name)); otherwise re-ratify the new content (`em slice revise --withdraw`, review, `em slice ratify --by`) |
| `ratified-by-not-in-roster` | error | **Roster present only** (GH #259): the `ready-to-implement` doc's `ratifiedBy` is not permitted by the roster (`em-policy.yaml`, or a legacy `ratifiers.yaml`) for the slice's context — typically a hand-edited frontmatter, since `em slice ratify` refuses such a name up front. `ready` is `false` in `--json`; `gates` gain no boolean. Fix: re-ratify with a permitted name (`em slice revise --withdraw`, review, `em slice ratify --by`), or update the roster. See [slice-doc-schema.md](slice-doc-schema.md#who-may-ratify) |
| `reviewed-by-not-in-roster` | error | **`em roster check` only** (GH #259): a doc's `reviewedBy` is not permitted by the roster's `reviewers:` for the slice's contexts. `ratified-by-not-in-roster` is also raised by `em roster check` for `implemented` docs, which `--slice-ready` never examines. `grandfathered ...` signers are exempt |
| `roster-invalid` | error | **`--slice-ready` with a roster file only** (GH #259): the roster file (`em-policy.yaml`, a legacy `ratifiers.yaml`, or the `--roster` path) is missing, not valid YAML, breaks the schema (`rosterSchemaVersion: "1.0"`, non-empty `ratifiers:`/`reviewers:` of `{ name, contexts?, models? }`, no unknown keys), or names a `contexts:` entry the model does not declare / a `models:` key the system does not have. `ratify` and `review` refuse for the same reason. Fix the file |
| `policy-invalid` | error | **Raised by `em validate`, through the roster and by writes** (GH #493; `em validate` reports it since 1.23.0, one error per problem, naming the file and line): `em-policy.yaml` is not valid YAML, lacks `policySchemaVersion: "1.0"`, has an unknown key, or a value outside its allowed set (`merge`: `squash \| rebase \| merge-commit`; `review`: `session \| pull-request`; `ratification.inline`: `internal \| never \| always`; `ratification.inline-violation`: `advisory \| error`; `amendment.prose-sections`: a non-empty list of headings; `ratifiers`/`reviewers` as in a roster). `em slice ratify` refuses with it; `em status` reports it per model without failing. See [policy.md](policy.md). Fix the file |
| `slice-ready-missing-ratified-hash` | error | **Strict mode only** (`--require-ratified-hash`, GH #256): the doc is `ready-to-implement` and records no `ratifiedHash` — ratified before em 1.15, grandfathered by `em upgrade`'s `ratified-signoff`, or a frontmatter hand-edited to `ready-to-implement` with `ratifiedBy`/`ratifiedOn` typed in. Without the flag such a doc passes readiness with no integrity check at all (the body-changed check needs a hash to compare against), which is the hole strict mode closes. Default behaviour is unchanged; a repo opts in once its legacy docs are re-ratified. `ready` is `false` in `--json`; `gates` gain no boolean. Fix: re-ratify (`em slice revise --withdraw`, review, `em slice ratify --by`) |
| `slice-ready-contract-stale` | error | The API-first gate (MIL-238): the slice is public-touching (owns a `public` command, event or view) and the model's `<model dir>/contracts/<model key>.tsp` is missing, or its text differs from what `em api generate` would write now. Message: `slice "<key>" touches the public surface but the contract <path> is <missing\|stale> — run: em api generate <model>`. Fix: run that command and commit the contract. Slices with no `public` element never get it; an internal-only model edit never makes the contract stale (no source hash) |
| `slice-ready-structured-section-malformed` | error | The doc's generated regions or `### Scenario:` blocks don't parse — the [structured sections](#structured-sections) warning, as a blocker (MIL-266). Diagnostic-only: `gates` has no boolean for it, the scoped diagnostic is what makes `ready` false |

**Cross-slice binding (MIL-121):** since the two-slice Automation/Translation shape means a
bare `view` slice can have nothing of its own to document, an element in it may instead
`note "slices/<other-key>.md"` — a *different* slice's canonical doc path — and that other
doc's frontmatter `covers` list can ratify the borrow by naming this slice's key back. When
ratified, every check above (status, Open Questions) reads the **covering** doc, exactly as if
it were this slice's own; when NOT ratified (missing file, unusable frontmatter, or no matching
`covers` entry), the slice is silently `slice-ready-no-doc-bound` — same as no note at all, from
*this* check's point of view. The mismatch itself — why that cross-note didn't ratify, or an
extra note doing nothing in an already-bound slice — gets its own diagnostic below
([Note-binding mismatch](#note-binding-mismatch), MIL-126), and folds into `--slice-ready`'s
output the same way frontmatter coherence does (next paragraph), since it's part of the same
unconditional `allDiagnostics` set the scoped filter draws from. See
[slice-doc-schema.md#cross-slice-coverage-covers](slice-doc-schema.md#cross-slice-coverage-covers).

Also folds in any [frontmatter coherence](#frontmatter-coherence) and
[note-binding mismatch](#note-binding-mismatch) finding already scoped to the same slice — not
re-derived, just surfaced alongside the above when present. `--slice-ready` exits non-zero if
any error, or any warning on the gating list (see "Which warnings gate" at the end of this section), concerns this slice — either the bare slice key (every code
above, plus frontmatter coherence and note-binding mismatch) or an element ref inside it
(`<key>/<kind>.<name>`, e.g. an unrelated model rule tripping on an element within the slice
itself). Diagnostics from **other** slices never block this check — the gate is deliberately
single-slice-scoped, matching the ticket's own scenario of checking one slice while the rest of
a large, actively-evolving model is still WIP.

**Which warnings gate `--slice-ready`** (GH #332): `ready` is the named gates, plus error-severity diagnostics scoped to the slice, plus the warnings below. A warning whose code is in this list blocks; any other warning never does (it stays listed in `diagnostics`):

- `slice-ready-no-doc-bound`, `slice-ready-status-not-ready`, `slice-ready-open-questions-unchecked`: the gates themselves.
- `binding-missing-file`, `frontmatter-invalid`: the `frontmatterUsable` gate.
- `both-ends-of-a-flow/*`: a dangling slice is not a complete pattern.
- `fields-completeness/event-field-no-source`: the `assigned` marker contract (MIL-148).
- `invariants/public-command-without-invariants`: the API-first readiness requirement ([process.md](process.md)).
- `view-no-source`: a read slice needs an event feeding its view (GH #591).

Two of these can be [accepted](#accepted-findings): `view-no-source` and `both-ends-of-a-flow/event-unread`. An accepted finding is not in `diagnostics` and does not block. Both stay plain warnings in `em validate` without `--slice-ready`.

Every other warning (`command-repeated-across-slices`, `timeline-entity-clustered`, `fields-completeness/view-field-no-source`, `open-issue`, `doc-model-*`, `note-binding-*`, shape lints, …) never gates. `--strict` promotes advisory rules only; it is not a way to make other warnings gate. Since `ready` can be `false` with every named gate `true` (a gating warning on one of the slice's own elements), `--json` carries `blockedBy` (GH #377, schema `1.5`): the distinct codes that flipped `ready`, `[]` when it is `true`; the text mode prints the same codes after `is NOT ready-to-implement — blocked by:`. See [cli.md](cli.md#em-validate-file) for the document.

### Note-binding mismatch

`em validate`'s third fs-aware rule (MIL-126), alongside lineage and frontmatter coherence
above: a `note` shaped like `slices/<key>.md` (the doc-binding convention, case-insensitively)
that doesn't actually participate in the slice's resolved doc binding no longer vanishes
silently. Follow-on to [cross-slice binding](#slice-readiness) above — MIL-121
deliberately left every non-ratifying cross-note silent; this is where that silence ends. A
`note` pointing at anything else — a freeform annotation, a path outside `slices/`, any file at
all — is never this rule's business; `note` remains a general-purpose annotation mechanism
rendered on diagrams (see [dsl.md](dsl.md)), not exclusively a doc-binding declaration.

| Code | Meaning |
|---|---|
| `note-binding-extra` | The slice is already bound (canonically, or via a ratified MIL-121 cross-binding) and this note names a *different* doc path — ignored. Also covers a second, later cross-note that would itself have ratified, losing to an earlier one under MIL-121's "first wins" rule — from that note's own point of view, the slice is simply already bound elsewhere. |
| `note-binding-dangling` | The slice is unbound, and this cross-note names a `slices/<key>.md` path with no file there. |
| `note-binding-unusable` | The slice is unbound, and this cross-note's target doc exists but its frontmatter isn't usable (same gate as `frontmatter-invalid`), so it can't ratify anything. |
| `note-binding-unratified` | The slice is unbound, and this cross-note's target doc exists and is usable, but its `covers:` list doesn't name this slice — add `covers: <this-key>` to that doc, or correct the note's path. |

Never warns on: a canonical note (`note "slices/<own-key>.md"`) whose file is missing or whose
frontmatter is unusable — `binding-missing-file`/`frontmatter-invalid` already cover that, and
duplicating them here would be noise; multiple elements carrying the same winning note (canonical
or cross); or a note whose `slices/<key>.md`-shaped target happens to name this slice's own key
in the wrong case — an existing, unrelated case-sensitivity quirk of the exact-match canonical
check, not something this ticket set out to police.

### Doc-model consistency

`em validate`'s fourth fs-aware rule (MIL-124), alongside lineage, frontmatter coherence, and
note-binding mismatch above: the conform phase's "internal surface" check — does a bound slice
doc's structured claims still agree with the `.em` model? — used to be entirely a matter of
agent judgment. This rule makes the mechanically-checkable core of that judgment deterministic.
It only looks at a slice's **resolved** doc binding (`docJoin.ts`'s `resolveSliceDocJoin`, the
same MIL-91/MIL-121-aware resolution `em export` and `--slice-ready` use) with usable
frontmatter — an unbound slice, a dangling/unratified note, or a doc with unusable frontmatter
are all silent here (already covered by `binding-missing-file`/`frontmatter-invalid`/note-binding
mismatch above).

Every check is **declare-gated**: a doc that says nothing structured about a given kind or field
stays silent for it. Partial/draft docs are the normal case; disagreement between what a doc
*does* declare and what the model actually has is the genuine anomaly this rule exists to catch.

| Code | Meaning |
|---|---|
| `doc-model-pattern-mismatch` | The doc's frontmatter `pattern:` doesn't match `classify.ts`'s `classifySlicePattern()` for the doc's owning slice — the same classification `em export` publishes as `slice.pattern`. Silent when the slice classifies as unclassified (nothing to compare against). |
| `doc-model-element-not-in-model` | The doc declares a `**Command:**`/`**Event:**`/`- **View:**` marker naming a command/event/view the model doesn't have — checked only for kinds the doc declares at least one marker of. |
| `doc-model-element-not-in-doc` | The model has a command/event/view the doc never mentions — checked only for kinds the doc declares at least one marker of (a kind with zero markers is silent entirely, not "the doc is missing everything"). |
| `doc-model-field-mismatch` | A matched Command/Event's field table (first column = field name) disagrees with the model element's `{ fields }` block — a field name on one side but not the other, or a type declared on both sides that differs (case-insensitive). Checked only when *both* sides declare at least one field. |
| `doc-names-unfed-event` | A State View doc names an event that exists in the model but is not among the view's `from` sources (the union across `again` instances) — **or** reaches the view via a resolved `loops-to "<View>"` edge on any instance of it (GH #397): an event that re-feeds the view that way counts as read, same as an ordinary `from`. Checked only when the doc's own slice is the State View that holds the view. Scanned: the view marker's built-from paragraph (including a "Later instances add …" tail), the field table's Source column, and Given/Then lines of every scenario — both the `### Scenario:` blocks and the older bullet format, `## Delta` included (scenarios only when the doc has exactly one matched view; wrapped continuation lines count). The toolshed case: a doc anticipating `Tool Returned` for a view the model never wired. Refs: the view's slice and the view; the message carries the doc line of the mention. Limit: claims in a reaction doc's (automation/translation) prose, and in a doc that merely `covers:` a view slice, are not scanned. A sentence that says the view does **not** read the event ("is not read by this view", "does not read", "never reads", "not a source", "not fed by") is not a claim and is skipped, one sentence at a time (GH #594). |
| `doc-omits-fed-event` | The symmetric, milder hint: an event in the `from` of the instance the doc is bound to (not the `again` union — a continuation doc names only its own events) that the slice doc body never mentions. |

**Name comparison** uses `model.ts`'s own `normalizeName()` — the same case/spacing-insensitive
comparison the DSL itself uses to resolve names — for element names and field names alike, never
a second, independently-invented comparison.

**Body markers** are the slice.md template's own stable shapes:
`` **Command:** `Name` ``, `` **Event:** `Name` `` (optionally followed by `` → context `Ctx` ``),
and `` - **View:** `Name` ... ``. A field table is the markdown table (`| Field | Type | ... |`)
found between a Command/Event marker and the next `##` heading or marker. Parsing is tolerant by
construction: only these exact shapes are recognized at all — prose, a differently-shaped table,
an unfilled `{{field}}` placeholder row — is simply not matched, never a parse error.

**Out of scope, deliberately:** GWT scenarios, invariants (`INV-*`), status coherence (already
[frontmatter coherence](#frontmatter-coherence)), swimlane, the `Read by:`/`Consumed by:` prose
lines, and comparing a doc's `` → context `Ctx` `` against the model's `@Context` tag — all of
these need judgment (or, for `@Context`, were judged not worth a first cut) rather than a
mechanical name/shape comparison, and stay part of the agent-judgment side of the conform phase.

**MIL-121 cross-covered docs:** a doc bound to more than one slice (its own canonical slice, plus
any slice whose ratified `covers:` cross-note points at it) is checked **once**, against the
union of elements across every slice it's the resolved binding for — not once per slice, which
would double-report the same disagreement. A finding with a specific model element to point at
(`doc-model-element-not-in-doc`, field mismatches) anchors there; a finding with nothing model-side
to point at (`doc-model-pattern-mismatch`, `doc-model-element-not-in-model`) anchors at the doc's
*owning* slice — the one canonically bound to the doc's own path.

`--slice-ready` folds these findings in for free, same as frontmatter coherence and note-binding
mismatch — every diagnostic here tags `refs` with the bare slice key (or `<sliceKey>/<kind>.<name>`
element refs), so the existing ref filter picks them up without this module re-deriving anything.

### Structured sections

`slice-doc/structured-section-malformed` (warning, MIL-266) fires on a bound slice doc whose
[generated regions or scenarios](slice-doc-schema.md#generated-regions-and-authored-sections) no
longer parse:

- a region's markers are unbalanced — a `<!-- GENERATED:em-slice-…:start -->` with no matching
  `:end -->`, an end with no start, a region opened inside another, a name used twice, or a name
  outside `em-slice-command|event|view[-<slug>]` / `em-slice-invariants`;
- a generated field table's header row differs from the template's
  (`| Field | Type | Required | Rules / Validation |` for commands,
  `| Field | Type | Immutable Fact? | Source / Notes |` for events,
  `| Field | Type | Source / Notes |` for views);
- a `### Scenario:` block in the Scenarios section lacks a non-empty `**Given:**`, `**When:**` or
  `**Then:**` bullet.

The message names the doc, its slice, and the problem. The warning carries no slice ref, so it
never blocks `--slice-ready` by itself; the gate adds its own twin,
`slice-ready-structured-section-malformed` (see [Slice readiness](#slice-readiness)). A doc with
no region markers and no `### Scenario:` heading — every doc written before 1.14 — is never
flagged. A stale region (the model changed, the doc didn't) is not malformed: `em slice sync
--check` reports that.

### Generated region placeholders

`slice-doc/generated-region-placeholder` (warning, GH #347, 1.19.0) fires on a bound slice doc that
is **signed** — `status: ready-to-implement` with a `ratifiedBy:`, or `status: implemented` — when
one of its [generated regions](slice-doc-schema.md#generated-regions-and-authored-sections) still
holds an unresolved `{{ … }}` placeholder. One warning per region, naming the doc, its slice and
status, the region and how many placeholders it holds. Since 1.19.0 `em slice sync` rewrites a
signed doc's regions under the signature (`ratifiedHash` covers the authored text only), so what
sync writes there would otherwise go unreported: the `Scenario stubs for <field>` blocks under a
collection field's table (GH #288) and a `{{ }}` Source cell (a field no command or event
provides).

- Fix a `{{ }}` Source cell in the model — give the field a source, or mark it `derived` — and
  run `em slice sync`.
- A scenario stub is a prompt, not content: write the scenario it describes in `## Scenarios`
  and run `em slice sync` — sync retires a stub once an authored scenario covers it (GH #368,
  1.19.4): by title (the stub's own `<field> after <Event>` heading, compared with case, spacing
  and punctuation stripped) or by content (a Given naming the event and the field named anywhere
  in the block). On a signed doc the scenario is authored text, so it is the next version
  (`em slice revise`, review, `em slice ratify`); the sync that follows keeps the signature.

A `draft` or `reviewed` doc is still being written, and its stubs are expected, so it is never
flagged; neither is a doc whose markers don't balance (that is
`slice-doc/structured-section-malformed`). The warning refs the doc's slice, so `--slice-ready`
lists it among the slice's diagnostics. It does **not** gate readiness: it is not on the gating
warning list (see [Slice readiness](#slice-readiness)), because a stub restates the model's shape
and does not change what was signed.

### Duplicate scenario titles

`slice-doc/scenario-title-duplicate` (warning, GH #368, 1.19.4) fires on a bound slice doc whose
`## Scenarios` section holds two or more `### Scenario:` blocks with one title (compared with
case, spacing and punctuation stripped). One warning per title, naming the doc, its slice, the
title and how many times it appears. A scenario is a specification tied to one title; two blocks
under one title read as one and whichever a reader or test generator takes first wins silently.

Only the authored text counts: the interior of every generated region is left out, so the
collection scenario stubs `em slice sync` writes under a view's field table (GH #288) are never
the second copy — and since 1.19.4 sync retires a stub once `## Scenarios` covers it, copying a
stub in and completing it is exactly the intended move. Not on the gating warning list.

- Merge the two blocks into one, or rename one so each title names one scenario.

### Scenario quality

Three advisory warnings (GH #293) over a bound slice doc's authored `### Scenario:` blocks
([grammar](slice-doc-schema.md#generated-regions-and-authored-sections)), checked against the
model alongside the doc-model consistency rules (a cross-covered doc is checked once, against the
union of its slices). They follow the canon that each specification is tied to exactly one command
(or view) and has the Given-events / When-command / Then-events-or-error shape.

| Code | Meaning |
|---|---|
| `scenario-when-not-command` | A scenario's When names none of the slice's commands. For a reaction slice (one with a processor/automation/saga/translation) it may instead name the reaction element or a view of the slice, e.g. "Order Sweeper runs". A Translation whose When names only the external input ("the provider's webhook reports ...") still fires: name the translation element (e.g. "the Payment Adapter maps the webhook ...") to satisfy it. Names compare ignoring case, spacing and punctuation (`PlaceOrder` matches `Place Order`). Not checked on a slice with no command (State View). |
| `scenario-then-not-outcome` | A scenario's Then names none of the slice's events (any alternative or shared event counts) and no rejection/error phrase (`rejected`, `error`, `fails`, `invalid`, `denied`, …). A stated no-op is an outcome too: `nothing`, `no-op`, `no second event`, `no … command is issued`, `not dispatched/issued/recorded`. |
| `invariant-without-scenario` | An `INV-…` declared for the slice is cited by no scenario. Declared means a model `invariant` line on the slice, the first `INV-…` id of each top-level bullet in the doc's Invariants section (a later id on that bullet cites another rule), and the ids a `## Delta` `### Added`/`### Modified` requirement introduces; ids under `### Removed`/`### Renamed` are not declared. **Convention:** a scenario cites the ids it exercises, anywhere in its block (title, Given, When or Then). |

Scenarios are read leniently (`parseScenariosLenient`, `src/catalog/scenarios.ts`): the strict `### Scenario:` blocks, the older bullet shape (`- **Title**` with nested `**Given:**`/`**When:**`/`**Then:**` items), and `##### Scenario:` blocks under `## Delta`. Silent on a doc with none of these. Each diagnostic
names the doc line of the scenario and refs the slice plus its command (or the invariant's
element). On a doc cross-covering several commands, the When/Then diagnostics anchor to the
first command.

**Advisory.** These rules are marked `advisory` in the registry: they do not affect
`--slice-ready` (nor `em engagement plan` and the MCP `slice_ready` tool) unless `--strict`. The
`--slice-ready --json` output lists them under `advisories[]` (schema `1.4`). `em validate
--strict` promotes them to errors: the run exits non-zero, and under `--slice-ready` they block
readiness. `em coverage` is unchanged — tests to invariants is a different axis.

### Orphaned slice doc

`em validate`'s fifth fs-aware rule (MIL-183, the fragility half of
[GitHub #128](https://github.com/milehimikey/em/issues/128)), alongside lineage, frontmatter
coherence, note-binding mismatch, and doc-model consistency above: every one of those four rules
starts from a *slice* and asks "is its doc/note okay?" — none of them ever looked the other way
and asked "does every file in `slices/` still belong to something?" A doc left behind after its
slice is renamed or removed used to just quietly stop applying, with nothing pointing at the
orphaned file itself.

Two doc-join mechanisms coexist in `em`: `docJoin.ts`'s `resolveSliceDocJoin`, gated on an
explicit `note "slices/<key>.md"` binding, drives `em export`/`em status`/the MCP tools; `em
catalog` instead reads `slices/<sliceKey>.md` by bare filename convention, ignoring `note`
entirely (a deliberate, tested invariant — see `src/catalog/build.ts`). The "matched by name,
silently stops applying" experience GH #128 described is `em catalog`'s convention path, so this
rule judges orphan-ness the same way: by filename key (and, for a MIL-121 covering doc, by its
`covers:` list) — never by whether some element happens to carry a `note`.

Only files with **usable frontmatter** (`hasUsableFrontmatter()`, the same gate every fs-aware
rule above uses) are considered slice docs at all — this is what keeps a README, a scratch note,
or an unfinished draft in `slices/` from ever being flagged.

| Code | Meaning |
|---|---|
| `orphaned-slice-doc` | A `slices/*.md` file with usable frontmatter whose own key names no current slice, and whose `covers:` list (if any) doesn't ratify a current slice either. |

**Never warns on:** a file whose key matches a current slice by name, whether or not any note
currently binds it (matching `em catalog`'s own filename-convention lookup); a file with no
usable frontmatter at all (a README, a scratch note, an unfinished draft missing a required
frontmatter key); or a MIL-121 covering doc whose own canonical slice is gone but whose
`covers:` still names a slice currently in the model — the two-slice Automation/Translation
shape's shared-doc case. The `covers:` check only requires the *declaration* to still name a
live slice, not that some note currently wins the binding race for it — a stricter check would
reintroduce exactly the false positive this rule exists to avoid.

### Model version stale

MIL-218's model-level counterpart to `em slice conform`'s per-slice certification: a warning that
the `.em` file's own content hash, or its slice-version vector, has moved since the last `em
model version bump` — the same `modelVersionDrift` predicate `em status` reads
(`src/cli/modelVersion.ts`).

**Silent when no `model-versions/*.json` manifest exists at all** — a project that has never
opted into `em model version bump` isn't nagged; this rule only ever fires once at least one
version has been bumped.

| Code | Meaning |
|---|---|
| `model-version-stale` | The current design version's manifest (`model-versions/v<N>.json`) no longer matches the model: either the `.em` file's own bytes changed, or one or more slices' `version:` moved, since it was bumped. |

Fix: run `em model version bump --by <name>` to record the current state as a new design
version, or let the next full `em state set-conformance --by <name>` bump and certify in one step. See [model-versions.md](model-versions.md) for the manifest shape and
[process.md](process.md#model-versions) for when to bump.

### Code map

Raised by `em validate` when the model has a [`code-map.yaml`](code-map-schema.md) beside it
(GH #527). **Silent when there is no code map**: a project whose model and code share one
repository never sees these.

| Code | Severity | Rule | Fix |
|---|---|---|---|
| `code-map-invalid` | error | `code-map.yaml` is not valid YAML or its shape is wrong: a missing or unsupported `codeMapSchemaVersion`, an unknown key, a place that is not `{ repo, root }`, a `root` that leaves the repository, or a map that places nothing | Fix the file ([code-map-schema.md](code-map-schema.md)) |
| `code-map-unknown-repo` | error | A place names a repo id that is neither `self` nor declared under `repos:` in the `system.yaml` governing the model. Reported once per id | Declare the repo in `system.yaml` (`systemSchemaVersion: "2.1"`), or use `self` |
| `code-map-unknown-persona` | error | A `personas:` key is not a persona the model declares | Spell it as the model does, or remove the entry |
| `code-map-persona-unmapped` | warning | The map has a `personas:` section and a persona used by a `ui` has no entry in it, so those `ui` elements fall to the default place (GH #613). Reported once per persona, with the count and the place. Silent for a map with no `personas:` section and for a `ui` placed by its own `elements:` entry | Add the persona under `personas:`, naming the default place if that is where its screens belong |
| `code-map-unknown-context` | error | A `contexts:` key is not a context the model declares | Spell it as the model does, or remove the entry |
| `code-map-unknown-element` | error | An `elements:` key is not an element ref of the model | Key it by the export ref (`<slice-key>/<kind>.<slug>`), or remove it |
| `code-map-element-unplaced` | error | An element has no place: no rule covers it and there is neither a `default:` in the map nor a `Code roots:` bullet in the state file, or the contexts it routes by lead to different places | Add the element under `elements:`, map its persona or context, or give the map a `default:` |
| `code-map-reaction-apart` | warning | A translation, processor or other reaction is placed in a different repository from the command it issues, the command in its slice (GH #614). A reaction is placed with what it reads and its command with the events the slice records, so the slice becomes two work units: right for a processor that runs beside the list it watches, wrong for a connector that reads the list from another service and runs beside its command. Reported at the reaction, naming both places. Silent when the reaction has its own `elements:` entry, whichever place it names, when the two places are in one repository, and when either element is unplaced | Add the reaction under `elements:`, naming the place where it runs: the place it has now, or its command's |

A diagnostic about the file itself names `code-map.yaml` at the start of its message, and its
`line` counts in that file. `code-map-element-unplaced` and `code-map-reaction-apart` point at
the element's own line in the model and carry its ref.

### Strict public types

MIL-237: a `public` element is a contract (see [dsl.md](dsl.md#strict-public-types)), so its
field types must be ones `em api generate` can map without guessing. Every field of a `public`
command, event or view — and every field of a declared `type` reachable from one, transitively —
must be one of `string`, `text`, `int`, `long`, `decimal`, `boolean`, `uuid`, `date`,
`datetime`, `duration`, `bytes` (case-insensitive), `X[]` of one of those or of a declared
`type`, declared [identity scalar](dsl.md#identity-scalars) or declared [enum](dsl.md#enums), a
declared `type` name, a declared identity scalar name, or a declared enum name. Internal
elements are never checked.

| Code | Meaning |
|---|---|
| `public-field-type-unresolved` | A public field has a type outside the table, or no type at all. One error per field; a reachable type's finding names the public element that first reached it. |

```
error:3 public command "Submit Order" field "total" has type "Money", which is not a public type — use string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes (case-insensitive), X[] of one of these or of a declared type, or a declared type
error:4 public event "Order Submitted" field "orderId" has no type — use string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes (case-insensitive), X[] of one of these or of a declared type, or a declared type
```

Fix: write a table type (`total: decimal`), declare a domain type (`type Money { amount:
decimal, currency: string }` and `total: Money`), declare an identity scalar (`scalar OrderId:
uuid` and `orderId: OrderId`), spell a list `X[]` rather than `List<X>`, or drop `public` if the
element is not part of the integration surface. `em upgrade` lists every offending field as the
human item `public-field-types-unresolved`.

**Identity scalars** (`scalar Name: base`, GH #477, [dsl.md](dsl.md#identity-scalars)) are their
own declaration tier, checked independently of the field-level table above:

| Code | Meaning |
|---|---|
| `scalar-unknown-base` | A `scalar`'s `base` doesn't match any public scalar table entry (case-insensitive). |
| `scalar-duplicate-name` | The same scalar name is declared more than once. |
| `scalar-type-name-collision` | A `scalar` and a declared `type` share a name — checked both directions, so a `type` can't shadow a scalar either. |

Unlike a duplicate `type` name (a warning — references resolve unambiguously to the first
declaration), all three are errors: a scalar is a wire-identity declaration, so getting it wrong
is a contract defect, not a cosmetic duplicate.

**Enums** (`enum Name { member, … }`, GH #478, [dsl.md](dsl.md#enums)) are their own
declaration tier too, checked independently of the field-level table above:

| Code | Meaning |
|---|---|
| `enum-empty` | An `enum` declares no members. |
| `enum-duplicate-member` | The same enum has a case-insensitive duplicate member. |
| `enum-duplicate-name` | The same enum name is declared more than once. |
| `enum-name-collision` | An `enum` and a declared `type` or `scalar` share a name — checked every direction, so a `type`/`scalar` can't shadow an enum either. |

All four are errors, same house-style posture `scalar`'s three checks take: an enum is a
wire-identity value-set declaration, so getting it wrong is a contract defect, not a cosmetic
duplicate.

### Invariants

MIL-265: checks on first-class invariants — `invariant INV-<MNEMONIC>-<n> "rule"` lines after a
`command` or `event` (see [dsl.md](dsl.md#invariants)). The model is the preferred declaring
place; a slice doc's `## Invariants / Business Rules` section elaborates and cites the ID. A doc
that still declares its own invariants (the 1.13 style, bare `INV-1` included) keeps working —
the doc-body reader is the fallback for every ID the model does not declare.

| Code | Severity | Rule | Fix |
|---|---|---|---|
| `invariants/malformed-id` | error | A model-declared ID does not match `INV-<MNEMONIC>-<n>` (`^INV-[A-Z0-9]{2,4}-[0-9]+$`). Model side only: slice-doc bodies keep accepting any `INV-…` token, so a 1.13 doc's `INV-1` stays clean | Rename the ID, e.g. `INV-ORD-1` |
| `invariants/duplicate-id` | error | The same ID is declared twice in the model (on any elements) | Give each rule its own ID; declare it once, on the element it guards |
| `invariants/public-command-without-invariants` | warning | A `public` command has no `invariant` line AND its slice doc's Invariants section declares none | Add an `invariant` line after the command (or declare the rules in the doc) |
| `invariants/doc-cites-undeclared` | warning | A slice doc (any status, anywhere in its body) mentions an `INV-…` token that neither the model nor any slice doc's Invariants/Delta section declares | Declare the ID, or fix the citation |
| `invariants/declared-in-both` | warning | An ID declared in the model is also restated as a rule in a doc — written with the declaring label `**INV-X:**` (or `**INV-X**:`) on an Invariants/Delta bullet | Keep the model line; in the doc, cite the ID (`- INV-ORD-1 — why / edge cases`) and elaborate |

`declared-in-both` is the ticket's "hint": em's diagnostics have only `error` and `warning`
severities, so it is a warning. It and `doc-cites-undeclared` carry no slice ref, so neither ever
blocks [`--slice-ready`](#slice-readiness) — a 1.13 doc that passed the gate still passes, and a
half-finished migration is never a blocker. On a model with no `invariant` line only
`doc-cites-undeclared` can fire.

### Ref and key collisions

`em export`'s identities are slugs of declared names (see [cli.md](cli.md#model-qualified-refs)),
so two same-kind declarations with the same name would mint the same identity. Each collision is
resolved the same way — the first declaration keeps the bare key/ref, the later one is suffixed
`~2`, `~3`, … in document (or file-list) order — and warned about, since a suffixed identity is
only stable until someone renames or reorders the earlier one:

| Code | Meaning |
|---|---|
| `duplicate-slice-name` | Two slices in one model share a name (export `key`). |
| `duplicate-element-ref` | Two same-kind elements in one slice share a name (export `ref`). |
| `duplicate-type-ref` | Two declared `type`s share a name (export `ref`). |
| `duplicate-scalar-ref` | Two declared `scalar`s share a name (export `ref`). |
| `duplicate-enum-ref` | Two declared `enum`s share a name (export `ref`). |
| `duplicate-model-key` | Two models in one multi-model invocation (`em query a.em b.em`, `em system`) derive the same `modelKey` — the kebab-slug of the declared `model "Name"`, or of the file basename when none is declared (MIL-193). Never raised by a single-model command. |

The fix is always to rename: for `duplicate-model-key`, give each model a unique `model "Name"`.

### Seam manifest

Raised by [`em system`](cli.md#em-system-manifest) (MIL-194, MIL-235), never by `em validate`.
This is the cross-model half of [Both ends of a flow](#both-ends-of-a-flow), checked over the
models' export documents. The bindings are the consuming translations' `consumes` refs, and the
models come from `system.yaml` or from discovery. A legacy 1.0 manifest's `seams:` are still
verified as well.

| Code | Severity | Rule | Fix |
|---|---|---|---|
| `consumes-unknown-model` | error | A translation's `consumes <modelKey>:<kind>.<slug>` names a model key the system doesn't have | Fix the key (the kebab-slug of the producer's `model "Name"`), or add that model to the system |
| `consumes-unknown-element` | error | The model exists but has no `public` element of that kind and slug. The message says when the element exists but isn't `public` | Point the ref at a public element (`em export` lists them), or ask the producer to publish it |
| `consumer-not-adapted` | error | A consuming translation declares a field its producer's `public` element no longer has (removed or renamed) or types differently. Additive producer changes never raise it. The message names both sides, the fields and the producer commit | Update the translation's field block to the producer's current fields (a renamed field names its new name in the message) |
| `system-manifest-invalid` | error | The manifest's shape is wrong: missing/unknown keys, an unsupported `systemSchemaVersion`, `seams:`/`owner:` in a 2.0 or 2.1 manifest (the message points at `em upgrade`), `repos:` in a 2.0 manifest or a malformed `repos:` entry (schema 2.1), an unreadable/unparseable `source`, or (discovery) no models found | Fix the manifest. `source` must be a `.em` file or an `em export --json` document (schema ≥ 1.10) |
| `system-manifest-outdated` | warning | The manifest is schema 1.0 (seams and owners in `system.yaml`). It still verifies | Run `em upgrade <model>.em --apply` once ([upgrading.md](upgrading.md#1140)) |
| `system-model-key-mismatch` | error | A `models:` key differs from that export's `model.key` | Rename the manifest entry to the computed key the message prints |
| `seam-duplicate` | warning | The same `(from, to)` binding is declared twice: a ref repeated in `consumes`, or a 1.0 seam that a `consumes` clause already declares | Remove the repeat |
| `dangling-public-event` | warning | A `public` event/view that nothing in the system consumes | Add `consumes <model>:<kind>.<slug>` to the translation that reads it, or drop `public` if nothing outside the model does |
| `unbound-translation` | warning | An externally fed reaction (no incoming edge inside its own model) that nothing binds | Add `consumes` to the translation, or give the reaction an in-model `from` |
| `undeclared-seam-candidate` | warning | A `public` event/view in one model shares its name with a reaction or event in another, with no binding between them. This is the old name-matching heuristic, demoted to a lint | Add the `consumes` ref, or rename one side so the match stops looking like a link |
| `seam-endpoint-unresolved` | error | 1.0 manifests only: a seam's `from`/`to` doesn't resolve in the named model | Fix the ref, or migrate with `em upgrade` |
| `seam-source-not-public` | error | 1.0 manifests only: the `from` element exists but isn't a `public` event/view | Mark it `public`, or point the seam at the element that is |
| `seam-consumer-not-reaction` | error | 1.0 manifests only: the `to` element isn't a reaction, or a bare slice ref holds zero or several | Point `to` at the reaction element (or a slice containing exactly one) |

`em validate` deliberately says nothing about either half of a seam. A `public` event with no
reader in its own model, and a reaction with no `from`, are each a legitimate single-model shape
(the reader or producer is outside the model). `em validate` checks only the `consumes` grammar,
and never opens the producer (compile isolation). `em system` is where the system-level claim is
checked.

### Seam scope

Raised by [`em system scope`](cli.md#em-system-scope) (MIL-240) over a git change set, never by
`em validate`. Only `seam-crossing` fails the run, and there is no override: review on the
contract file is the gate ([ci.md](ci.md#em-system-scope-the-seam-crossing-gate)).

| Code | Severity | Rule | Fix |
|---|---|---|---|
| `seam-crossing` | error | One change set alters a producer's `public` surface (or its contract file) and a model that `consumes` it | Land the contract change first, review it with the consumers, then adapt the consumer in a later change set |
| `seam-crossing-greenfield` | warning | The surface change is new (or newly `public`) surface that nothing was bound to at the base revision | None: later changes to it are crossings |
| `multi-model-change-set` | warning | The change set touches two or more model directories and crosses no contract | Prefer one model per change set |
| `code-spans-seam` | warning | Advisory: code under two seam-joined models' declared `Code roots:` changed together | One code module per model; change the two sides in separate change sets |

### Inline ratification

Not a validate rule: `em inline-check` (GH #496) is a PR-time command that reads git, and no validate
or `--slice-ready` run raises it. Its one diagnostic code is listed here so a CI log line is findable.

| Code | Severity | Rule | Fix |
|---|---|---|---|
| `slice-ratified-inline` | warning (error with `ratification.inline-violation: error`) | A slice's doc was ratified in the same change set as implementation code, and `ratification.inline` forbids it for that slice (public-touching under `internal`; any slice under `never`) | Ratify the doc in a separate doc PR, or declare `ratification.inline: always` if the team accepts it. See [cli.md](cli.md#em-inline-check-file---base-rev) |

## What the validator can't catch

Connection legality is checked on `arrow` statements, which is where an illegal connection
can be written down — it can't be checked on slice *shape*, because shape is what em reads to
infer arrows in the first place. A `translation` or `processor` sharing a slice with an `event`
but no `command` — a reaction wired straight to an event — is exactly what the "a reaction that
triggers no command" warning above catches: any reaction with no `command` in its own slice,
and no explicit arrow to one, is flagged. Still route every reaction through a real command by
construction (`reaction → command → event`, all in one slice) rather than an explicit
`arrow "Reaction" -> "Event"` — that shape is its own connection-legality error (a reaction
never records an event itself). The [patterns](patterns.md) doc covers why.

`em validate` is also single-model by design: a name reused across kinds *within* one file is
flagged ("ambiguous names", above), but the same term used inconsistently *across* files is
not — that's `em glossary`'s job, not the validator's (see [cli.md](cli.md#em-glossary-files)).
One specific cross-model case — two `.em` files sharing a directory whose slice keys collide,
so both would read/write the same `slices/<key>.md` doc (MIL-160) — isn't caught by `em
validate` either, but IS caught by `em status`/`em catalog` (the `cross-model-slice-doc-collision`
warning), the only two commands that ever compile more than one model in the same run; see
[cli.md, "Multi-model projects"](cli.md#multi-model-projects).
