<!-- DSL behavior change? Update BOTH docs/dsl.md and .claude/skills/event-modeling-shared/reference/em-dsl.md -->

# DSL reference

A `.em` file is a model title, a set of row declarations, and a list of slices. Each slice
is one vertical time step on the diagram; the elements inside it land in swimlane rows.

```
model "Name" [owner "@org/team"] [namespace "ApiName"] [api per-resource]
                                 # diagram title; optional owning team(s), as CODEOWNERS handles;
                                 # optional TypeSpec namespace of the generated contract;
                                 # optional: one contract interface per resource

persona Name                     # a UI swimlane row (one per actor)
context Name                     # an event swimlane row: one consistency boundary
                                 # (one aggregate, or a parent and its parts)

storyline "Name" [source "url"] [after "Other"] {   # optional chapter grouping slices (see Storylines)
  slice "Name" { ... }
}

slice "Name" [source "url"] {    # one column; time runs left -> right; source is optional
  ui   Free Text @Persona        # screen; @Persona picks its row
  command Free Text              # state-changing request
  invariant INV-ORD-1 "Rule"     # a rule guarding the command/event just above (MIL-265)
  view Free Text from "Event A", "Event B"    # read model fed by event(s)
  view Free Text from "Event A" resource Context   # the resource it belongs to, when not its first source's
  event Free Text @Context       # recorded fact; @Context picks its row
  event Free Text @Context public   # marks it part of the public integration surface
  processor Free Text from "View"             # automation reacting to a read model
  translation Free Text consumes other-model:event.slug   # binds another model's public event/view
}

arrow From Element -> To Element    # explicit extra edge

type Name { field: Type, ... }      # named structured type, reusable from any field (see Named types)
scalar Name: base                   # identity alias over a public scalar table entry (see Identity scalars)
enum Name { member, ... }           # closed named value set, reusable from any field (see Enums)
```

Comments are `#` to end of line, anywhere outside quotes.

### Quoted strings

Everything between a `"` and its matching `"` is literal content — `{`, `}`, and `#`
included — never re-interpreted as a field block or a comment. That makes REST
path-template placeholders safe to write exactly as OpenAPI/READMEs do:

```
command Suspend Widget issue "PUT v3/widgets/{widgetId}/suspend"
```

To put a literal `"` or `\` inside a quoted string, escape it: `\"` and `\\`. No other
backslash sequence is special, so ordinary backslashes (e.g. in a Windows-style path)
pass through untouched:

```
event Order Placed issue "does \"pending\" include cancelled orders?"
note "C:\paths\work.md"    # not an escape sequence — \p and \w aren't recognized
```

A string left unterminated by end of line (a missing closing `"`) is a parse error
naming the clause it broke in, not a downstream "unrecognized trailing text" error.

## Element keywords

There are 8 keywords and nothing else. Four of the automation spellings are aliases for the
same element kind.

| Keyword | Band | Meaning | Tag | Clauses |
|---|---|---|---|---|
| `ui` | persona rows | screen / interface | `@Persona` | `note`, `issue`, `divergence`, `{ fields }` |
| `command` | API | state-changing request (imperative name) | — | `note`, `issue`, `divergence`, `{ fields }` |
| `view` | API | read model / projection | — | `from`, `again`, `public`, `resource`, `note`, `issue`, `divergence`, `{ fields }` |
| `event` | context rows | recorded fact (past-tense name); `A \| B` lists alternatives, `A & B` events recorded together | `@Context` | `note`, `issue`, `divergence`, `public`, `loops-to`, `{ fields }` |
| `processor` / `automation` / `saga` / `translation` | automation | system reaction / boundary adapter | — | `from`, `note`, `issue`, `divergence`, `{ fields }` |

### Swimlane bands, top to bottom

1. Header row — each slice name renders as a title cell.
2. Automation band — only present if the model uses a reaction keyword.
3. Persona rows — one per `persona`, in declared order.
4. API row — commands and read models share this single lane, so a slice holds either a
   command or a read model, not both. When a model has neither, the empty lane is dropped;
   pass `--keep-empty-lanes` to keep it.
5. Context rows — one per `context`, in declared order.

`@Persona` is valid only on `ui`; `@Context` only on `event`. An undeclared tag creates a
new row on first use. An untagged `ui` defaults to the first persona (or "User"); an
untagged `event` defaults to a "Domain" context. Multi-word tags need no quoting — the tag
captures everything after `@` to the end of the line (`ui Ticket Queue @Customer Service`
matches `persona Customer Service`), since every other trailing clause is stripped before
the tag is read. Tagging an event into an external vendor's own context row is how an
external-system call is modeled — see [patterns.md](patterns.md#calling-an-external-system).

### Alternative events — `event A | B @Context`

One command under one rule set may record **one of several facts**. Write them as alternatives in
one slice instead of repeating the command in a slice per event. There are two forms.

**Inline shorthand — identical payloads.** One `event` line, names separated by `|`; the line's `@Context`,
clauses and `{ fields }` are copied to every alternative:

```em
slice "Create External ID" {
  ui Create External ID @API
  command CreateExternalId note "slices/pim-0040-create-external-id.md"
  event ProductExternalIdCreated | VariantExternalIdCreated @Product public { externalId: String }
}
```

**Block form — each alternative keeps its own payload and clauses.** Use it when the facts differ in fields,
`public`, `loops-to` or `note`:

```em
slice "Create External ID" {
  command CreateExternalId
  oneof {
    event ProductExternalIdCreated @Product public { productId: UUID, externalId: String }
    event VariantExternalIdCreated @Product { variantId: UUID, externalId: String }
  }
  invariant INV-PIM-1 "an external id is unique per system"
}
```

Rules for both forms:

- Each alternative is a **full event**: `from`, `again`, `loops-to`, `arrow`, tags, `public` and `note`
  reference it by its own name. In the block form each alternative carries its own clauses and field list;
  a standalone `tag` line applies to the alternative above it.
- **All alternatives share one context.** Alternatives on different contexts are a parse error — use
  separate `event` lines instead (a fan, [timeline.md](timeline.md) Law 1). `event A @Alpha | B @Beta` is
  therefore also a parse error.
- A standalone `invariant` line after an alternatives line or a closed `oneof { … }` binds to **every**
  alternative (one rule set, only the fact differs) and is declared once. Inside a `oneof` it binds to the
  alternative above it.
- The alternatives **share one cell** in the context's event lane — no `grid-collision`. `em render` draws them
  as one box, the names separated by an *or* line, with one arrow from the command. Each alternative's
  outgoing arrows leave that box from **its own row** (GH #324), so the diagram shows which alternative
  feeds which read model, and an alternative's ↩ `loops-to` badge sits on its row, its tooltip naming it.
- `model.edges` is unchanged: the command has an edge to each alternative. `em export` marks them with
  `alternativeGroup` (schema `1.19`).
- `em slice sync` writes **one** event region headed `**Records one of:**` with an `**Event:**` marker and field
  table per alternative; `em slice new --wire` seeds one Given/When/Then scenario per alternative.
- A slice with alternatives but no `command` is the error `alternative-events-no-command`. The same command
  name declared in several slices is the warning `command-repeated-across-slices` — the old one-column-per-
  event shape this form replaces.
- **Shared repeats (#279):** when an alternative is also recorded by another command elsewhere, write it
  bare (`event A @Ctx`) so it inherits the first declaration's fields. An inline line's `{ fields }` are
  copied onto every alternative and would trip `shared-event-field-mismatch`, so use a `oneof` when only one
  alternative is a shared repeat.
- A quoted name keeps a literal `|` (`event "A | B"`). A `oneof` needs at least two `event`s and holds
  nothing else.
- In the render the alternatives are one box; an arrow into a later read model leaves it at the row of the
  alternative that feeds it (the box's right edge), so a view fed by both alternatives takes two arrows. When
  that direct curve would cross an unrelated box, the arrow falls back to leaving the shared box as a whole.

### All-of events — `event A & B @Context`

One command may record **several facts on one context, all of them** (since 1.25.0, GH #596). Starting a
timer stops the timer that is already running and starts the new one, in one transaction: both events are
recorded, neither is an alternative. Write them as one all-of group instead of inventing a second command.
There are two forms, the same two as alternatives.

**Inline shorthand — identical payloads.** One `event` line, names separated by `&`; the line's `@Context`,
clauses and `{ fields }` are copied to every event:

```em
slice "Start Timer" {
  ui Sheet @Maker
  command Start Timer { name: String }
  event Timer Stopped & Timer Started @Time { name: String }
}
```

**Block form — each event keeps its own payload and clauses.**

```em
slice "Start Timer" {
  ui Sheet @Maker
  command Start Timer { name: String }
  allof {
    event Timer Stopped @Time { stoppedAt: DateTime }
    event Timer Started @Time public { name: String }
  }
  invariant INV-TMR-1 "at most one timer runs at a time"
}
```

Rules for both forms:

- The command records **every** event of the group. Events of one command on **different** contexts need
  no group: they are separate `event` lines in separate lanes (a fan, [timeline.md](timeline.md) Law 1),
  as before. `&` and `allof` are for events that share a lane.
- **All events of the group share one context**, so they share one lane cell. `event A @Alpha & B @Beta`
  and an `allof` block whose events name different contexts are parse errors.
- Two events, or more: `event A & B & C @Ctx` and an `allof` block of three are fine. Listing the same
  event twice in one group is a parse error.
- **`|` and `&` cannot be mixed on one line**, and `oneof` and `allof` do not nest in each other or in
  themselves; an inline `A | B` line inside `allof`, or `A & B` inside `oneof`, is refused too. A group is
  either alternatives or all-of. A slice may hold one group of each kind on different contexts.
- **An unquoted event name cannot contain `&`** from 1.25.0 on: `event Terms & Conditions Accepted` now
  declares two events. Quote the name to keep the character: `event "Terms & Conditions Accepted"`. Only
  `event` lines are affected; `ui`, `command`, `view` and reaction names, and a context's own name
  (`@Sales & Marketing`), keep an unquoted `&`. When a `from`, or an `arrow`, names the old one-event name
  and the model has an all-of line with exactly those parts, `em validate` says so on the unresolved-name
  error and prints the quoted form.
- Each event is a **full event**: `from`, `again`, `loops-to`, `arrow`, tags, `public` and `note` reference
  it by its own name. In the block form a standalone `tag` line applies to the event above it.
- A standalone `invariant` line after an all-of line or a closed `allof { … }` binds to **every** event of
  the group and is declared once. Inside an `allof` it binds to the event above it.
- The events **share one cell** in the context's event lane — no `grid-collision`. `em render` draws them as
  one box, the names stacked and separated by an *and* line, with one arrow from the command, in the full
  render and in `--slice` and `--storyline` diagrams (SVG, PNG, PDF). Each event's outgoing arrows leave
  the box from its own row, exactly as for alternatives. A third event on the same context outside the
  group still collides.
- `model.edges` is unchanged: the command has an edge to each event. `em export` marks them with
  `allOfGroup` (schema `1.24`); `alternativeGroup` stays `null` on them.
- `em slice sync` writes **one** event region headed `**Records all of:**` with an `**Event:**` marker and
  field table per event; `em slice new --wire` seeds one happy-path scenario whose Then names every event.
- A slice with an all-of group but no `command` is the error `all-of-events-no-command`.
- Every rule that looks at "the events a command records" treats the group as what it is, several recorded
  events: a scenario's Then may name any of them, each must be read by a view (or be `public`) like any
  other event, and `em upgrade`'s `collapse-alternative-events` never merges such a slice.
- **Shared repeats (#279):** when one event of the group is also recorded by another command elsewhere,
  use the block form and write that event bare so it inherits the first declaration's fields.

## Wiring data flow

Arrows within a slice are inferred from the pattern (see [patterns.md](patterns.md)), so
most models never write an explicit arrow. Three clauses control cross-slice flow:

### `from`

`view X from "Event A", "Event B"` declares which events feed a read model and draws the
data-flow arrows. On a reaction (`processor`/`automation`/`saga`/`translation`),
`from "View"` names the read model it watches. Names are quoted and comma-separated;
matching is case-insensitive and whitespace-normalized. A `from` may only point backward or
sideways in time — sourcing an event or view that first appears in a later slice is a
validation error (see [timeline.md](timeline.md)).

The two directions never cross: a view's `from` resolves only to **events**, and a
reaction's `from` resolves only to **read models**. Naming an event on a reaction is a
validation error even when the event exists — reactions don't watch the event stream
directly. To feed an event into a reaction, project it into a view first
(`view Payments To Process from "Payment Requested"`) and point the reaction at that view:
the view is the automation's to-do list, and it lives in the slice *before* the reaction's own
— the reaction shares its slice with the command it triggers instead (see the Automation
pattern in [patterns.md](patterns.md)).

### `updates from`

`view X from "Event A" updates from "Event B", "Event C"` splits a read model's sources into
the events that **put work on the list** (`from`) and the events that **keep rows current or
remove them** (`updates from`). A to-do list such as `Overdue Loans To Notify` gets a row when a
tool is checked out; a loan extension moves the row's due date, an address change updates where
the notice goes, and a return takes the row off the list. Only the first of those is the story
(Dilger: show the line from the event that triggers the automation, not every event that
touches its read model); the other three are housekeeping.

```
view Overdue Loans To Notify
  from "Tool Checked Out"
  updates from "Loan Extended", "Neighbor Email Changed", "Tool Returned" { … }
```

- View only — a parse error on any other kind. Either order relative to `from`; before or after
  an inline `{ fields }` block's closing `}`. Works on a `view … again` instance too.
- The author chooses which sources are triggers; it is not "the first source". `Holds To
  Fulfill` keeps `from "Hold Placed", "Tool Returned"` (a hold placed, and a tool coming back,
  both make a hold fulfillable) and `updates from "Hold Collected", "Hold Cancelled", "Tool Checked Out"`.
- **The model still knows every source.** `updates from` names are folded into the view's
  `from` list (after the `from` names), so `derived from`, the fields-completeness checks,
  [both-ends-of-a-flow](validation.md#both-ends-of-a-flow), `em slice sync`'s built-from list,
  `em query` and drift all see them exactly as before. A model with no `updates from` is unchanged.
- **An `updates from` link is drawn dashed** (since 1.25.0, GH #589): thinner and paler than a
  `from` link, so the trigger still reads as the story and no event looks unread. The diagram's
  legend has a "Kept current by" section: `<View> — Event B, Event C`. `em render --slice` gives
  a State View one source column per `updates from` event; a `--storyline` render draws the link
  when the source is in the storyline. `--hide-updates-from` (on `em render`, `em watch` and
  `em catalog`) leaves the links out and gives the 1.21.0 picture back, legend only.
- `em export` (schema `1.20`): the element gains `updatesFrom: { name, ref }[] | null`, the
  same shape as `from`; `from` keeps the union. The resolved connection is in `model.edges`
  with `source: "updates-from"`.

`updates from` only takes events that happen **before** the view's slice. An automation's own
outcome event happens after the to-do list the processor watches, so the list reads it on a later
`view <List> again from "<Outcome>"` instance instead; naming it in `updates from` on the first
instance is a `time flows left to right` error. See
[patterns.md](patterns.md#clearing-the-list).

### One event recorded by several commands

Two commands may record the same event. Declare the event in each slice, bare, with the same
name and context: the repeats are one logical event (`em export` sets `logicalRef` on each
repeat, pointing at the first). No marker is needed — `again` stays view-only. A later
declaration with no `{ fields }` block, `tag` clauses or `public` inherits the first
declaration's; one that declares different ones is the error `shared-event-field-mismatch`.
Every recording site needs a reader at or after it (`event-unread`, per site). A view reading the event
(`from "Event"`) gets an arrow from the recording sites it reads: each site feeds the nearest
instance of the reading view at or after it, so a `view X again from "Event"` draws arrows only
from the sites recorded since the previous instance of X that also reads the event (the first
instance keeps every site at or before it; an `again` with no new site keeps all of them). The same name in a
different context is still a `duplicate-name` warning when referenced.

```
slice "Place order" {
  ui Checkout
  command Place Order
  event Order Placed @Sales { orderId: string }
}

slice "Reorder" {
  ui Reorder Button
  command Reorder
  event Order Placed @Sales      # bare repeat: same logical event, inherits { orderId }
}
```

### `view … again`

`view <Name> again [from "Event", …]` declares a later instance of an already-declared read
model. This is the Event Modeling device for a view that keeps evolving as the timeline
advances: instead of pointing a late event backward at an early view (forbidden), the view
reappears where the event lands.

Instances are one logical view. The first declaration owns the `note` doc; each later
instance lists only the new events that reach it at that point; and a reaction reading the
view connects to the nearest instance at or before its own slice. A view's field sources
(`em validate`'s View ← events check, and a traced `derived from`) are the union of the
events across every instance. `again` on a name with no
earlier declaration is a validation error, and `again` on anything but a `view` is a parse
error.

Instances are never connected to one another — continuity is implied by the shared name, and
the events reaching each instance are what show the view changing over time. See
[timeline.md](timeline.md).

A later instance is also a **continuation** for the doc lifecycle (MIL-208): it stays a slice on
the timeline but is not a spec unit — no doc, no status, no ratification, no PR of its own. The
originating slice's doc carries its behavior, and `em export`'s `alsoReads` field carries the
union of events read across every instance. See
[slice-doc-schema.md](slice-doc-schema.md#continuations).

#### Continuations without ceremony (GH #287)

Three conveniences remove the ceremony of repeating a view after every command that feeds it.
They change no rule: instances still never connect, every instance still needs both ends of a
flow, and the forward-only law still reads the composed timeline.

- **Several `again` lines in one continuation slice.** A slice whose non-`ui` elements are all
  `view … again` lines may hold more than one of them; the views stack in the slice's `api`
  cell (the api lane grows by one row for the stack) instead of colliding. Each instance keeps its
  own `from`, and the slice's `ui` is the consumer of each. In the render each stacked view takes its own
  arrow to its own screen, routed past the boxes between them in its own gutter lane (GH #324), never a shared trunk. With several views over several `ui`s, every view must say which screen shows it with `view X again from "E" shown on "Screen"` (naming a `ui` of that slice; a parse error otherwise) — the view then wires only to that screen. A single-`ui` continuation needs nothing.
- **`view X again` inside a command's own slice is sugar.** Written in a slice that also holds a
  `command` or a plain `view` (the cases where the line would otherwise collide in the api cell), the line is lifted out into ONE **synthesized
  continuation column** immediately after that slice — all the slice's lifted lines stack in it — with the stable key
  `<slice-key>--again` (e.g. `rename-class--again`). It is a continuation of
  the view's originating slice (`continuationOf`, `alsoReads` exactly as for a hand-written one), has
  no doc, and is **not listed by `em slice index`**. Each line's consumer is, per line, a copy of the host slice's first
  `ui` (same name and persona) — or, with `view X again from "E" shown on "Screen"`, that screen: it must be declared as a `ui` somewhere in the model (its own declaration supplies the persona, so screens on different personas stack in their own ui lanes; omitting it is a parse error) and the view wires only to it. A line without `shown on` keeps the host ui default even when another line names a screen. Screens of one persona in a continuation column stack in that persona's ui lane (extra rows), exactly as its views stack in the api lane. `shown on` is the only way to give the column a consumer when the host slice has no `ui`. In a reaction slice (a `processor`/`automation`/`saga`/`translation` and no `ui`) `shown on` is **required**: omitting it is a parse error naming the clause. A line is lifted when its `from` names an event the slice records (the follow-on update of a to-do-list view); a view a reaction in the slice reads that is NOT fed by this slice's events is that reaction's input and stays in place. A slice holding neither a `command` nor a view (an event-only webhook slice, say) keeps its shape — nothing is lifted.
- **An unnamed continuation slice is auto-named.** `slice { view X again from "E" … }` (no
  name) is called `"X View: E"` (several events joined with `, `; several stacked views joined with
  ` + `); the slice key derives from it, so it is stable. A slice that is not a continuation still
  needs a name, and a stack of more than two views is named `"<n> views after <Event>"` (events joined with `, `) so the column header stays short; two unnamed continuations for the same view + event are a parse error (`two unnamed continuations for `View` after `Event` — name one`).

A `ui` only ever wires to a `command` (the State Change pattern) — no pattern has a `ui`
triggering a `processor`/`automation`/`saga`/`translation`; reactions are triggered by reading a
read model, or by an external input, never by a person on a screen. A `ui` sharing a reaction's
slice renders with no outgoing edge at all — a floating box — whether or not that slice also
has the reaction's own command; the `ui`/command pairing that would normally wire it is
suppressed there, since a `ui` and a reaction never legitimately share one trigger. And
[`em validate` warns](validation.md#warnings) on it.

### `arrow`

`arrow A -> B` draws an explicit edge for anything the patterns don't infer, such as a read
model feeding a second screen. Both endpoints must match an element name, and the arrow must
point forward in time.

An arrow is the one place an illegal connection can be written down, so the kinds it joins
are checked against the four patterns: `ui → command`, `command → event`,
`event → read model`, `read model → ui`, `read model → reaction`, `reaction → command`.
Anything else — a command straight to a read model, an event straight to a command — is a
[validation error](validation.md#connection-legality).

### `loops-to`

`event Name loops-to "View"` marks an event as re-feeding an earlier read model — a poll/retry
loop where a later fact must re-trigger an automation that already ran, the one shape
`from`/`arrow`'s forward-only rule can't express (a lapsed reservation re-notifying the next
person waiting in line, and similar re-triggers). Event only — a parse
error on any other kind. Written after the event's name and any `@Context` tag, either on the
header line or trailing an inline `{ fields }` block's closing `}`. Repeatable: `loops-to "A"
loops-to "B"` (or the comma-joined `loops-to "A", "B"`) names more than one target, in
declaration order.

The keyword is case-sensitive and its operand must open with a quote, same discipline as
`from` — a title-cased free-text event name (`event Widget Loops To Cabinet`) is never
mistaken for the clause.

The named view must resolve to a `view` instance **strictly earlier** on the timeline
(`sliceIndex < event.sliceIndex`) — the opposite of `from`'s "nearest at-or-before" rule for a
reaction. Pointing at the same slice or a later one is a validation error naming `from` on a
later `view … again` instance as the correct, forward-flowing alternative; naming a view that
doesn't exist at all is a separate, unresolved-target error. See
[validation.md](validation.md#errors).

A resolved `loops-to` counts as the event being read, for
[both-ends-of-a-flow](validation.md#both-ends-of-a-flow) completeness — the loop is a real
consumer, even though it isn't a new projection.

**No arrow is ever drawn for a `loops-to` edge** — drawing one backward would violate the
timeline laws the [forward-only rule](validation.md#connection-legality) exists to enforce.
Instead the event gets a small ↩ corner marker (bottom-left, indigo, with a footnote number)
and the diagram's legend gains a "Loops" section listing each target: `↩ 1  <Event> re-feeds
"<View>"`. The number identifies the EVENT, not the target — an event with several `loops-to`
clauses gets one marker but one legend row per target, all sharing that number.

`em export`'s element object gains `loopsTo: { name, ref }[] | null` (`null` when the event
declares none), the same shape `from` already exports. `model.edges` gains an entry
`{ from: <event ref>, to: <view ref>, source: "loops-to" }` for each resolved target — the
same array `from`/`arrow`-derived edges live in, distinguished by `source` rather than a
separate list. `em query`'s adjacency labels the connection kind `"loops-to"` too, so
`em query downstream <event>` follows the loop into the view and everything reading it,
cycle-safely.

## Fields

Any element can declare data fields in a `{ … }` block: the data a command accepts, an event
records, a read model projects, or a UI shows. Each field is a `name` with an optional
`: Type`. On internal elements types are free text with no semantic checking; on `public`
elements they are strict (see [Strict public types](#strict-public-types)). Write fields one
per line or inline, comma-separated (whitespace alone between inline fields is a parse error, not
one field with a long type). A comma *inside* a type's own brackets — `Map<string, int>`,
`(string, int)`, `[int, int]`, `{ x: int, y: int }` — belongs to the type and does not split the
field (GH #249; the split treats `<…>`, `[…]`, `(…)` and `{…}` as nesting, exactly as the
two-fields check does). One limit: an *inline* block ends at its first `}`, so a type that
itself uses braces (`{ x: int, y: int }`) goes on its own line in a multi-line block:

```
command Place Order {            # one per line
  customerId
  items: List<LineItem>
  total: Money
}

event Payment Requested @Payment { orderId, amount: Money }   # inline
```

**Optional fields.** A trailing `?` on the name marks the field optional — it may be absent
(MIL-237). Fields are required by default. `note?` (no type) and `"display name"?: text`
(quoted) both work; the `?` is never part of the name.

```
event Order Submitted @Order public {
  orderId: uuid
  note?: text                    # optional
}
```

`em export` carries `optional: true|false` on every field, `em api generate` emits `name?: T`,
`em diff` reports a required↔optional flip (`changed required -> optional`), and `em api check`
classifies it (see [cli.md](cli.md#em-api-generate-file--em-api-check-file)).

Fields render inside the box, UML-style: the name, a divider rule, then the field rows. The
box grows vertically to fit (width stays fixed, so columns stay aligned) and arrows re-anchor
to the real box edges. A field block coexists with `note` and `from` clauses on the same
element.

Once two connected elements both declare fields, `em validate` traces them — a view field
with no matching source-event field, or an event field no same-slice command provides, gets
a warning (unless the event field is marked `assigned` — see [below](#assigned-fields) — or,
for a view field, marked `derived` — see [below](#derived-fields)). See
[validation.md](validation.md).

## Event tags

**Events only.** A `tag` declares a DCB (Dynamic Consistency Boundary) tag key on an event —
metadata a consistency-boundary-aware event store (Axon Framework's `@EventTag`, etc.) uses to
decide which events belong to one consistency check. Writing `tag` on a command, view, `ui`, or
`type` field — or an element-level `tag` clause on a non-event element — is a parse error.

There are three forms:

```
event Selling Price Designated {
  priceId: UUID tag                          # identity: inline field clause
  productId: UUID
  currency: string
}
tag productCurrency from productId, currency  # composite: element-level, standalone line
tag productRuleTriple external "hash of kind+source+target, order-independent"  # external
```

- **Identity** — a trailing `tag` keyword on a field line inside the event's `{ … }` block
  (`priceId: UUID tag`, or on a typeless field, `priceId tag`) marks that field itself as a tag
  key; the key defaults to the field's own name. A field whose entire text is just `tag` (no
  type, nothing before it) is a field literally NAMED `tag`, not a clause — the keyword only
  counts as a clause when something trails behind it.
- **Composite** — `tag <key> from <field1>, <field2>, ...` declares a new tag key formed from
  ≥2 of the event's own fields, named bare (unquoted, unlike a view's `from "Event"`). The key
  itself must be a bare identifier too (letters, digits, underscore) — a quoted or punctuated
  key is a parse error, not silently folded into the exported key.
- **External** — `tag <key> external "text"` declares a tag key that's computed some other way;
  the string is documentation only, describing the intended computation, and is never parsed.

An event may carry any combination — an inline identity tag plus one or more composite/external
clauses — and multiple element-level `tag` clauses accumulate.

Element-level `tag` clauses (composite/external) can be written two ways: as a trailing clause
on the event (its header line, after an inline `{ … }` block, or on a multi-line block's closing
`}` line — same family as `note`/`issue`), or as one or more **standalone `tag ...` lines**
immediately following the event inside the slice body (the form shown above) — the latter
attaches to the most recently declared element in the slice, which must be an event. A `tag ...`
line written INSIDE the event's still-open `{ … }` block — before its closing `}` — is a parse
error naming where it belongs, not a silently-swallowed field.

`em export` carries every tag key forward under each event's `tags` array — see
[cli.md](cli.md). `em validate` catches a composite tag naming a field the event doesn't
declare, and a duplicate tag key on one event (inline identity and element-level keys share one
namespace) — see [validation.md](validation.md).

## Renames

**Event and command only.** A `renamed from "Old1", "Old2"` clause records the prior name(s) an
element, or one of its fields, was known as — metadata a codegen tool uses to convert
already-stored payloads written under the old name(s) to the current shape, without an
upcaster chain. Writing it on a `ui`, `view`, an automation kind, or a `type` field is a parse
error, the same posture as `tag`.

```
event PaymentRecorded renamed from "PaymentRegistered" @Payment {
  paymentId: UUID
  amountCents: long renamed from "amount"          # a field renamed too
}

command PlaceOrder renamed from "SubmitOrder"
```

- **Element-level** — `renamed from "Old1", "Old2"` trails the element's own name (its header
  line, or wherever another trailing clause like `@Context`/`public` may go): the element
  itself was renamed one or more times. Valid on `event` and `command` only — the two kinds
  with a wire/API identity a consumer decodes against.
- **Field-level** — `renamed from "Old1", "Old2"` trails a single field spec, after its type
  (`amountCents: long renamed from "amount"`) or after the bare name of a typeless field
  (`total renamed from "amount"`). Valid only on fields of an `event` or `command` — a parse
  error inside a `view`/`ui`/automation-kind field block or a `type` declaration.
- The list is quoted and comma-separated, most-recent-old-name first when a name changed more
  than once, the same convention as a view's `from "A", "B"` list.
- **Inline lists and field ambiguity.** On one LINE — whether that's an inline `{ … }` field
  block or a single line inside a multi-line one — a fragment right after a `renamed from`
  field's list that starts with a quoted string, and isn't immediately followed by `:`, is read
  as a CONTINUATION of that list rather than a new field, whatever else trails the quote —
  `{ a: X renamed from "A", "B", c: Y }` is two fields (`a`, renamed from both `"A"` and `"B"`,
  then `c`), not three, and `{ paymentId: UUID renamed from "id", "pid" tag }` is ONE field
  (`paymentId`, renamed from both `"id"` and `"pid"`, also tagged), not a real field plus a
  fabricated `pid`. To declare an actual field with a quoted name right after a renamed field,
  either give it a type (`"B": Type` — a bare quoted string is only read as a continuation) or
  put it on its OWN line in a multi-line block: continuation-folding only ever happens between
  fragments that shared a single line to begin with, so a field on its own separate line is
  never a candidate for it — but a single line still carries the full list-continuation rule
  for its own trailing commas, multi-line block or not.

`em export` carries every renamed-from list forward as `renamedFrom: string[] | null` — on
each element and on each field — see [cli.md](cli.md). **`em diff` does not read this clause at
all**: a rename is still reported as a removal plus an addition, same as before this clause
existed. `renamed from` is codegen/export metadata for payload conversion, not diff input —
diff's no-inference philosophy is unchanged; a consumer that wants "this old name became this
new name" reads it from the export, not from a diff run.

## Assigned fields

**Event fields only.** A trailing `assigned` clause marks a field as system-assigned — set by
the server or handler that turns the command into the event, never supplied by the triggering
command itself. An identifier the server mints, a `…At` timestamp taken at decision time: these
legitimately appear on the event with no matching command field, and `assigned` records that as
a modeling fact instead of leaving `em validate` to guess. Writing it on a `command`, `view`,
`ui`, or `type` field — or an element-level clause on a non-event element — is a parse error,
the same posture as `tag`.

```
event Order Placed {
  orderId assigned
  customerId
  total: Money
  placedAt: Instant assigned
}
```

- Trails a single field spec, after its type (`placedAt: Instant assigned`) or after the bare
  name of a typeless field (`orderId assigned`) — same trailing-clause family as `tag` and
  `renamed from`, and composes with either in any order.
- A field whose entire text is just `assigned` (no type, nothing before it) is a field literally
  NAMED `assigned`, not a clause — same anchoring rule `tag` uses.
- Excludes the field from `em validate`'s event ← command fields-completeness check (see
  [validation.md](validation.md)) — no warning, and it no longer counts against
  `em validate --slice-ready` either, since the diagnostic never fires. It stays fully visible
  to view ← event field tracing: the marker narrows only what the command is expected to
  supply, not what a downstream view is allowed to read.

`em export` carries the marker forward as `assigned: boolean` on each field (`true`/`false`,
always present, same convention as `tag`) — see [cli.md](cli.md).

## Derived fields

**View fields, and `type` fields used as collection elements.** A trailing `derived` clause marks a field as computed from which events
have landed, rather than copied straight from a single source event's payload — a `status`
that steps through `queued` → `notified` → `fulfilled` as different events arrive, a `position`
recomputed as an ordinal over existing rows, an `availability` flag flipped by whichever of two
events landed last. These fields are real and belong in the model, but by construction they
fail the ordinary [view field ↔ source event field trace](#fields) — `derived` records that as
a modeling fact instead of leaving `em validate` to warn forever, or forcing the field out of
the `.em` and into doc-only prose where `em export` can no longer see it. Writing it on a
`command`, `event`, or `ui` field — or an element-level clause on a non-view element —
is a parse error, the same posture as `assigned`. On a `type` field it is accepted for the
[collection element](#collection-fields-fed-by-child-events) case below.

There are two forms: bare `derived` (no traced source — the value is computed some other way,
like a row's rank), and traced `derived from "Event A", "Event B"` (the value's arrival depends
on specific named events landing, even though it isn't copied from any single one of their
fields):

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

- Trails a single field spec, after its type (`availability: String derived from "…"`) or after
  the bare name of a typeless field (`position derived`) — same trailing-clause family as `tag`,
  `renamed from`, and `assigned`, though in practice a view field never carries those other
  three (they're event/command-only), so `derived` doesn't compose with them so much as occupy
  their spot on a different element kind.
- The two-word `derived from "Event A", "Event B"` form is parsed before the bare `derived`
  check, the same "two-word form first" discipline `renamed from` uses ahead of plain `from` —
  in practice the two never collide, since the bare form's regex only matches text ending in
  the literal word "derived", and a traced clause's text ends in a quoted list instead.
- A field whose entire text is just `derived` (no type, nothing before it) is a field literally
  NAMED `derived`, not a clause — same anchoring rule `tag`/`assigned` use.
- Excludes the field from `fields-completeness/view-field-no-source` entirely (see
  [validation.md](validation.md)) — no warning, and it no longer counts against
  `em validate --slice-ready` either, since the diagnostic never fires.
- The traced form still checks something: every named event must resolve among the view's
  ACTUAL sources — the union of `from` across its originating and every `view … again`
  instance, or (for a `from`-less view) the events in its own slice. A name that doesn't resolve there is a validation error, `derived-from-unresolved`,
  naming the field, the view, the bad name, and the view's real sources — a typo or a stale
  reference doesn't get to hide behind the marker.

`em export` carries the marker forward as `derived: boolean` on each field (`true`/`false`,
always present, same convention as `tag`/`assigned`) and `derivedFrom: string[] | null` (the
traced form's event name(s), `null` on a bare `derived` field, a non-derived field, and every
field of a declared type that doesn't carry the clause) — see [cli.md](cli.md). This is the actual payoff: a computed field
declared with `derived` shows up in `em export`'s model again, instead of living only in a
slice doc's prose where nothing machine-readable knows it exists.

### Collection fields fed by child events

A view field typed `Type[]` (a declared [`type`](#named-types)) with a traced `derived from`
embeds a child entity in the view. Use it when the screen's question needs the child's data and
the child's events (`AttributeValueCreated`, `AttributeValueDeleted`) are on the parent's context:

```
type AttributeValue {
  valueId: UUID
  value: String
}

view Attributes from "Attribute Created", "Attribute Value Created", "Attribute Value Deleted" {
  attributeId: UUID
  values: AttributeValue[] derived from "Attribute Value Created", "Attribute Value Deleted"
}
```

- The field is exempt from `view-field-no-source` (it is `derived`), but each field of the
  element type must trace to a field on at least one named event; one that does not gets
  `fields-completeness/view-field-no-source` naming the collection field and the element field.
  Skipped while a named event declares no `{ fields }`. A field also traces one level through
  the declared element type of an array field on the event (`optionValues: VariantOptionValue[]`
  makes `VariantOptionValue`'s fields sources); deeper same-name nesting does not — reach it with
  a path source instead (next bullet).
- When the event renamed or flattened the field, so same-name tracing can't reach it, an element
  field may declare its source by **path** into the named source event, as the unquoted form of
  the same `derived from` clause (GH #383):

  ```
  type ValueRef { attributeValueId: string }
  type Option {
    id: string
    attributeValueIds: string[] derived from values[].attributeValueId
  }

  view Shop from "OptionAdded" {
    options: Option[] derived from "OptionAdded"
  }
  // event OptionAdded @Shop { id: string, values: ValueRef[] }
  ```

  The path is a `.`-joined chain of identifiers, each suffixed `[]` when — and only when — it
  steps through an array field (`values[].attributeValueId`): the marker is enforced, a
  `[]`-marked segment must resolve to an array-typed field and an unmarked segment to a
  non-array one. The path is resolved against the collection field's named source event(s) —
  every named event is tried: every non-leaf segment must name a field whose declared type is a
  `type` the next segment can descend into, the whole path must resolve on at least one named
  event, and the **leaf field's type must match this element field's type** (array markers
  stripped on both sides). A path that does not resolve (including a wrong `[]` marker), or that
  resolves only with a mismatched leaf type, is a `fields-completeness/view-field-no-source`
  warning naming the collection field, the element field and the path. The quoted event-list form
  and the unquoted path form are mutually exclusive on one field — writing both is a parse error.
  On a plain (non-collection) view field the same path form is accepted and checked the same way
  against the view's source events — a path-derived view field is never silently exempt the way a
  bare `derived` one is. Note the explicit path form checks its leaf TYPE, while implicit
  same-name nested tracing (GH #345 above) matches names only — an explicit source declaration
  earns the stronger check, so the same mapping can pass implicitly yet warn when declared with a
  mismatched type. `em export` carries a path-derived
  field as `derived: true` (with `derivedFrom: null`, the same shape as a bare `derived`); the path
  itself is a validation-time source declaration and is not a separate export field.
- Named events must be among the view's sources (`derived-from-unresolved`), as for any traced
  `derived`.
- An element field whose value the projection computes rather than copies from an event payload
  (an audit stamp taken from event metadata, say) is marked `derived` on the `type` field itself,
  with the same syntax as on a view field, bare or `derived from "<events>"`. It is then skipped by
  `view-field-no-source`; a traced form's event names must be among the view's sources
  (`derived-from-unresolved`), as at the top level:

  ```
  type Loan {
    loanId: UUID
    created: Instant derived from "Loan Opened"
    updated: Instant derived
  }
  ```
- There is no add/remove/key clause: projection behaviour is not model structure. `em slice sync`
  writes a ``Collection of `T`, fed by …`` note under the field and one `### Scenario:` stub (Given/When/Then, in the `parseScenarios` grammar)
  per named event below the table; a view scenario's When is the query, in the generated (read-only) view region. Order of the named
  events is not significant. The verb is pre-filled from the event name's last word (Created/
  Added/Attached: `contains`; Deleted/Removed/Detached: `omits`; Updated/Renamed/Changed:
  `updates`), otherwise left as `{{ contains / omits / updates }}`. Copy the stubs into
  `## Scenarios` and complete them there; the region is rewritten on every sync. `em export`
  marks the field `collection: true` (schema `1.19`).

## Named types

A top-level `type Name { field: Type, ... }` declaration names a reusable structured shape —
the one exception to "types are free text with no semantic checking" above. Declare it once,
then reference it from any field anywhere in the model, bare for a single nested object or
`Name[]` for an array of it:

```
type QuoteAcceptedLine {
  lineId: UUID
  productId: UUID
  quantity: int
  unitPrice: Money
  discountIds: UUID[]
}

slice "Accept Quote" {
  command Accept Quote
  event Quote Accepted {
    quoteId: UUID
    lines: QuoteAcceptedLine[]
  }
}
```

`type` declarations take no clauses in v1 — just a name and a `{ fields }` block — and may
appear anywhere at the top level, in any order relative to `persona`/`context`/`slice`.

**Resolution is opportunistic, not a closed world.** A field's type string resolves to a
structured reference only when it names a declared type (bare or `[]`-suffixed), matched
case- and whitespace-insensitively the same way element names are. Every other type string —
`Money`, `UUID`, `List<LineItem>`, anything undeclared — stays exactly as free-text and
unchecked as it always has been. There's no primitive whitelist and no "unknown type" error:
a model that declares no `type` blocks sees zero behavior change.

**Recursion is allowed as a DAG; a bare cycle is rejected.** A declared type may reference
another declared type, including transitively (`Order` referencing `Address` twice is a
legitimate diamond, not a problem). But a type nesting itself with no array to terminate it —
`type Node { child: Node }` — can never be satisfied and is a validation error. The same shape
through an array, `type Node { children: Node[] }`, is legal: the array can terminate at
runtime (empty array), which is exactly how tree-shaped data (categories, org charts, comment
threads, bills of materials) gets expressed. See [validation.md](validation.md).

`em export` carries every declared type under `model.types[]`, each with its own stable `ref`
(`types/<slug>`), and adds an additive `typeRef` key to every field — on both a declared
type's own fields and ordinary element fields — resolving to `{ name, ref, array }` when the
field's type names a declared type, `null` otherwise. `em diff` tracks types being
added/removed and their fields changing, the same shape as element field changes. See
[cli.md](cli.md).

## Identity scalars

A top-level `scalar Name: base` declaration (GH #477) names an identity alias over ONE entry of
the [public scalar table](#strict-public-types) — so a field can carry a domain name on the wire
(`orderId: OrderId`) instead of degrading to the bare table type (`orderId: uuid`) just to
satisfy the strict public-types rule:

```
scalar OrderId: uuid
scalar Sku: string

event Order Submitted @Order public {
  orderId: OrderId
  sku: Sku[]
}
```

`base` must be a public scalar table entry (`string`, `text`, `int`, `long`, `decimal`,
`boolean`, `uuid`, `date`, `datetime`, `duration`, `bytes`), matched case-insensitively — there
is no chaining a scalar off another scalar. Declare it once, then reference it from any field
anywhere — bare or `Name[]` for an array — the same way a declared `type` is referenced. `em
validate` errors on an unknown base (`scalar-unknown-base`), a name declared twice
(`scalar-duplicate-name`), or a name that collides with a declared `type`
(`scalar-type-name-collision`, checked both directions — a `type` can't shadow a scalar either).
See [validation.md](validation.md#strict-public-types).

**On a `public` element, a scalar name satisfies the strict table directly** — no `[]`-of-table
workaround needed. **On an internal element, a scalar name resolves opportunistically**, the
same "no primitive whitelist, just whatever's declared" rule a `type` reference already gets.

`em api generate` declares a used identity scalar once, after the table scalars, in declaration
order — extending the formatted table scalar when its base has one (`scalar OrderId extends
Uuid;`, which also pulls the `Uuid` declaration itself into the file even if no field uses bare
`uuid`) or the core type otherwise (`scalar Sku extends string;`). A model declaring no `scalar`
emits byte-identical contract text to before GH #477.

`em export` carries every declared scalar under `model.scalars[]` (`{ ref, name, base, line }`,
`base` normalized lowercase), and adds an additive `scalarRef` key to every field — `{ name,
ref, base, array }` when the field's type names a declared scalar, `null` otherwise, mutually
exclusive with `typeRef` (a scalar and a declared `type` can never share a name). `em api check
--base`/`em diff` both treat a field's scalar changing names, or a scalar's own `base` changing,
as a breaking/structural change — see [cli.md](cli.md).

## Enums

A top-level `enum Name { member, member, … }` declaration (GH #478) names a closed, ordered
value set — so a status/kind field can carry its real values on the wire instead of degrading
to a bare `string`:

```
enum OrderStatus { placed, shipped, "out-of-stock" }

event Order Submitted @Order public {
  status: OrderStatus
  history: OrderStatus[]
}
```

Members are bare identifiers or quoted strings, in declaration order; both the one-line inline
form above and a multi-line block (one or more comma-separated members per line, no comma
required between lines) parse the same way a `type { … }` block does. `em validate` errors on
an empty enum (`enum-empty`), a case-insensitive duplicate member within one enum
(`enum-duplicate-member`), a name declared twice (`enum-duplicate-name`), or a name that
collides with a declared `type` or `scalar` (`enum-name-collision`, checked every direction — a
`type`/`scalar` can't shadow an enum either). See
[validation.md](validation.md#strict-public-types).

**On a `public` element, an enum name satisfies the strict table directly** — no `[]`-of-table
workaround needed. **On an internal element, an enum name resolves opportunistically**, the
same "no primitive whitelist, just whatever's declared" rule a `type`/`scalar` reference
already gets.

`em api generate` declares a reachable enum once, members in declaration order
(`enum OrderStatus { placed, shipped }`) — a member that isn't itself a bare TypeSpec identifier
(a dash, a space, a leading digit) emits as a quoted string literal instead, TypeSpec's own
enum string-member form (`enum X { "out-of-stock", c }`). Placement: after the scalar
declarations, before the type blocks. A model declaring no `enum` emits byte-identical contract
text to before GH #478.

`em export` carries every declared enum under `model.enums[]` (`{ ref, name, members, line }`,
`members` raw/unquoted, in declaration order), and adds an additive `enumRef` key to every
field — `{ name, ref, array }` when the field's type names a declared enum, `null` otherwise,
mutually exclusive with both `typeRef` and `scalarRef` (an enum, a declared `type` and a
declared `scalar` can never share a name). `em api check --base` treats a field switching to or
from an enum as a breaking type change (same name-identity posture `typeIdentity` already gives
a declared `type`/`scalar`); a surviving enum's own MEMBER changes are judged by which role(s)
reach it: a member removed or renamed is breaking wherever the enum reaches an output (an
existing receiver may still expect that known value); a member added is breaking wherever it
reaches an input (existing senders are unaffected, but a strict receiver built against the old
member set rejects the new value) and additive on a pure output. `em diff` tracks enums being
added/removed and their members being added/removed, the same shape scalar/type changes get —
see [cli.md](cli.md).

## Notes

Any element can carry `note "path.md"`. The prose lives in the markdown file, keeping the
diagram uncluttered; the box gets a small numbered folded-corner marker in its top-right
corner, and a legend below the diagram maps each number to its element and note file. Paths
are relative to the `.em` file.

In SVG output the markers and legend rows are hyperlinks that open the markdown file. Links
resolve relative to the output SVG's location, so they keep working when the SVG is rendered
into another folder, as long as the notes travel with it. Open the SVG in a web browser to
use them; image viewers like macOS Preview show the markers but ignore SVG hyperlinks.
Raster output (PNG/PDF) can't carry links, which is what the numbered legend is for.

## Issues

Any element can carry `issue "text"` — a short, inline open question, the diagram-visible
equivalent of a red sticky note in a physical Event Modeling session. Unlike `note`, there's
no separate file: write the question directly in the DSL. The box gets a small numbered
folded-corner marker in its top-left corner, red instead of the note marker's amber, with a
tooltip carrying the full text; the legend below the diagram lists every open issue in its own
"Issues" section. An element can carry both `note` and `issue` at once — the two markers sit on
opposite top corners, so they never overlap.

Use `note` for durable documentation you want linked from the diagram; use `issue` for a
question that's still open. `em validate` emits a warning for every element with an open issue
(see [validation.md](validation.md)), and `em validate --list-issues` lists just those, which is
useful for a quick open-questions sweep or a CI check (`--fail-on-issues`, opt-in — see
[cli.md](cli.md)).

## Accepted divergence

Any element can also carry `divergence "text"` — a reasoned, ratified deviation between this
element and its implementation, recorded on the model instead of only in prose. It's the
*resolved* sibling of `issue`: where `issue` flags a question still open, `divergence` records
one that's already been answered and accepted (lint-suppression-with-rationale for the
conformance loop — see [ai-workflow.md](ai-workflow.md) for the `conform` phase). The box gets
a small numbered folded-corner marker in its bottom-right corner, teal instead of `issue`'s red
or `note`'s amber, with a tooltip carrying the full text; the legend below the diagram lists
every accepted divergence in its own "Accepted Divergences" section. An element can carry a
note, an issue, and a divergence all at once — the markers occupy three different corners, so
none of them overlap.

Unlike `issue`, `divergence` raises **no** warning from `em validate` — recording it is the
point of not having it re-reported as drift on every run (see
[validation.md](validation.md)). `em validate --list-divergences` lists every accepted
divergence for auditing (slice, element, line, text); there's no `--fail-on` counterpart since
an accepted divergence should never block a build. `em diff --json` also carries the
annotation forward: a structural change or removal involving an annotated element's
`acceptedDivergence` field is non-null, citing the reason rather than hiding the finding — see
[cli.md](cli.md).

## Slice provenance

A slice can carry `source "url"` on its header line, before or after the quoted name:

```
slice "Checkout" source "https://linear.app/team/issue/MIL-60" {
  ui   Checkout Page @Customer
  command Submit Order
  event Order Submitted
}
```

This is the only slice-level clause — everything above (`note`, `issue`, `divergence`, `from`,
`{ fields }`, `@Tag`, `again`) is per-element. `source` links a slice back to the ticket or
conversation it traces to, so an intake loop (requirement → model → slice → spec → PR) stays
machine-traversable through `em export` (`model.slices[].source`) instead of relying on prose
in slice docs. It's purely metadata: no visual marker, no legend entry, and `em validate`
doesn't require or check it. Optional — omit it and the field exports as `null`.

Don't confuse this with an element's `note "path.md"`, which links a markdown file, not a URL.

## Storylines

A model usually holds one **main storyline** (the end-to-end journey) and several **secondary** ones
(retire a product, extend an attribute, reorganize the hierarchy). A `storyline` block names the
slices that belong to one of them (GH #277):

```
storyline "Bring a product to market" source "docs/pim.md#walkthrough-1" {
  slice "Create Product Class" { ... }
  slice "Product Classes" { ... }
}

storyline "Retire a product" after "Bring a product to market" {
  slice "Archive Product" { ... }
}
```

- **Grammar:** `storyline "Name" [source "url"] [after "Other"] {`, then `slice` blocks, then `}`. `source`
  reuses the slice header's `source "url"` clause (a link to the document or ticket the story traces to);
  `source` and `after` may come in either order after the name. A storyline holds only slices, and
  storylines don't nest.
- **File order is still the timeline.** A storyline is a label over its slices, not a second timeline: a
  slice keeps its column, a slice outside any storyline is allowed, and the storylines need not be
  contiguous: a second `storyline "Name" { … }` block with an already-declared name (case-insensitive)
  **continues** that storyline — its slices join it, file order preserved. `source` and `after` belong to
  the first block; a continuation may repeat the same value but adding or changing one is a parse error
  (`storyline-clause-on-continuation`).
- **Render:** the full-model diagram draws a labelled band above the slice-header row spanning each run of
  a storyline's columns (a storyline interrupted by another gets one band segment per run). A model with
  no storylines renders exactly as before. `em render model.em --storyline "Name"` draws one story alone (its own slices, nothing from outside it; a view fed from outside the story carries a stub and the legend names the outside events and their storylines), and `em render model.em --map` puts every story's diagram on one draggable canvas with the flow between them (see [cli.md](cli.md#em-render-file))
  — see [cli.md](cli.md#em-render-file).
- **Validation:** once any storyline exists, a slice outside every storyline is the advisory warning
  `slice-outside-storyline` (so a model can adopt storylines incrementally). `after` is checked as below. See [validation.md](validation.md#storylines).
- **Export/query:** `em export` carries `slice.storyline` and `model.storylines[]` (schema `1.19`);
  `em query slices --storyline "Name"` lists one story's slices; `em slice index` adds a Storyline column.

### `after "<storyline>"` — a story's own timeline

Law 2 (arrows never point right-to-left, [timeline.md](timeline.md)) is a rule about the *story*: you
cannot go backward in a story. So a secondary storyline may declare which story it follows, and is then read
as if its slices came after the referenced storyline's last slice:

- **Resolution.** Inside a storyline with `after`, `from`, `again` and a reaction's `from` may name events
  and views of the referenced storyline — its end state — whatever the file position of either block. A
  `view X again` or a reaction's `from "X"` resolves to the latest instance of `X` on the composed timeline
  **referenced storyline → this storyline**, never to a view a sibling storyline happened to leave between
  them in file order. `after` chains (`C after B`, `B after A`) compose.
- **The composed timeline is one total order.** em computes a *composed rank* for every slice: a
  deterministic topological sort in which the only hard constraints are the `after` relations (every slice
  of the referenced storyline — all its blocks — comes before every slice of the storyline that follows it,
  transitively) and file order is the tiebreak (always the lowest-numbered ready slice next). A model with
  no `after` ranks every slice at its file position. Every question about "earlier" or "later" — the checks
  below, `from`/`again` resolution, and the column order of `em render --storyline` — compares these ranks,
  so they always agree.
- **Forward-only checks** (`view-from-future-event`, `reaction-from-future-view`, `arrow-backward`,
  `loops-to-forward`) are evaluated on that composed timeline for slices of storylines related by `after`;
  every other pair still compares file order.
- **Still errors:** an event of a storyline feeding a view of the storyline it comes `after` (a backward
  feed — `view-from-future-event`); two storylines `after` each other, or one `after` itself
  (`storyline-after-cycle`); an `after` naming no storyline (`storyline-after-unknown`); and a flow the
  composed timeline reads forward but the full-model render would draw right-to-left because the storyline
  is declared *above* the one it comes after (`storyline-after-out-of-order`) — move the blocks into
  timeline order. There is no special render for that case; it is an error.
- **Render:** the full-model render keeps file order (one timeline on the page).
  `em render --storyline "<secondary>"` draws the secondary story's own slices only; what it continues
  from the referenced storyline is not drawn in it.
- `after` is optional. Without it, file order is the only timeline, exactly as before.

### Storyline models — one file per storyline (GH #421)

A storyline is the unit a reader consumes, and it can be the unit an author edits too. A root
model may declare a storyline **without a body**, and its slices then live in their own file:

```
# toolshed.em — the ROOT model: vocabulary, the storyline list and the flow between stories
model "Toolshed"
persona Neighbor
context Loans

storyline "Join the shed"
storyline "Borrow and return a tool" after "Join the shed"
storyline "Chase an overdue loan" after "Borrow and return a tool"
```

```
# chase-an-overdue-loan/chase-an-overdue-loan.em — a STORYLINE model
storyline "Chase an overdue loan" source "docs/toolshed.md#walkthrough-4"

slice "Overdue Loans To Notify" {
  …
}
```

- **Declaration.** `storyline "Name" [after "Other"] [in "path.em"]` with no `{` names a storyline
  model. Its file is `<kebab-slug>/<kebab-slug>.em` under the root's directory unless `in "…"` says
  otherwise (a path outside the root's directory is refused). Declaring the same name again, as a
  block or a declaration, is a parse error.
- **The storyline file** starts with `storyline "Name" [source "url"]` — the name must agree with the
  root's declaration — and holds slice blocks, nothing else: `after` (the flow) and `in` belong on the
  root's declaration; personas, contexts, types and arrows are the root's vocabulary. `source` may sit
  on either side; the file's wins when the root has none.
- **The root is the compile unit.** Every em command given the root reads it and every storyline file
  it declares and compiles them as **one model**: the file's slices take the timeline position of the
  declaration, so file order and `after` compose exactly as with inline blocks, and `from`/`again`
  resolve across files as they do across blocks. A storyline file never compiles on its own — give em
  the root. Inline blocks and storyline models may mix, so a model migrates one story at a time.
- **Where lines point.** A diagnostic about an element in a storyline file prints as
  `warn :<file>:<line>`, and `em slice new --wire` writes the note into the file that declares the
  slice. `em watch` watches the root, its storyline files and `slices/`.
- **Docs live beside the file that declares the slice.** A storyline model's slice doc is
  `<dir>/slices/<key>.md`, and `note "slices/<key>.md"` in that file means exactly that: the path is
  relative to the declaring file, so the clause, the export's `doc.path` and every check read the
  same `slices/<key>.md` they always did. em finds a doc by its key across the root's `slices/` and
  every storyline folder's (root first; a key is unique per model), so `em slice sync`, `ratify`,
  `mark-implemented`, `defer`, `review`, `conform`, the catalog, the README index and the renders
  all work on a split model without being told where a doc went. `em slice new --wire` writes a new
  doc into the slice's own folder; the root README links through the folder
  (`<dir>/slices/<key>.md`). A folder counts as a storyline folder only when it holds a storyline
  model file, so a sibling model's directory is never mistaken for one.
- **Upgrade path.** `em storyline split <root>.em` moves every inline block into its file, byte for
  byte, leaves the declaration behind, and moves each story's docs and per-slice diagrams into the
  folder's `slices/` ([cli.md](cli.md#em-storyline-split-file)). The model reads the same before
  and after (`em export` differs only in each storyline's `file`).
- **Export:** `model.storylines[].file` (schema 1.20; `null` for an inline block).

## Invariants

A `command` or `event` can declare the business rules that guard it, each on its own standalone
`invariant` line directly after the element (MIL-265) — the same continuation-line shape as a
standalone `tag` line:

```
slice "Place Order" {
  ui Checkout @Customer
  command Place Order { orderId: UUID, total: Money }
  invariant INV-ORD-1 "Order total must be positive"
  invariant INV-ORD-2 "A cart with no line items cannot be placed"
  event Order Placed { orderId: UUID, total: Money } @Order
  invariant INV-ORD-3 "An order is placed at most once per cart"
}
```

- **ID, then an optional quoted rule.** The ID follows the `INV-<MNEMONIC>-<n>` convention: a
  2-4 character uppercase/digit mnemonic and a number (`INV-ORD-1`). `em validate` errors on a
  model-declared ID that doesn't (`invariants/malformed-id`) and on the same ID declared twice
  anywhere in the model (`invariants/duplicate-id`). The rule sentence is for humans and
  generators — there is no expression language and nothing evaluates it. Write one anyway: the
  design skill always does.
- **Commands and events only.** An `invariant` line after a `view`, `ui`, or reaction — or
  before any element in the slice — is a parse error: a rule guards the decision that records a
  fact. Multiple lines accumulate in order. It never goes inside a `{ … }` field block (the block
  is comma-split; the parser refuses it there).
- **The model declares; the slice doc elaborates.** The doc's `## Invariants / Business Rules`
  section cites the ID and carries the detail — why the rule exists, edge cases, the error a
  violation returns — instead of re-declaring it (see
  [slice-doc-schema.md](slice-doc-schema.md#invariants)). A model-declared ID belongs to the
  slice of the element that declares it: `em coverage`, `em query invariant`, and the query
  index read it first, and a mention in another slice's doc never moves it.
- **Docs still work.** A doc that declares its own invariants (the 1.13 style, bare `INV-1`
  included) is the fallback for every ID the model does not declare — its `em coverage` and
  `em query invariant` output is unchanged. Move the invariants into the model to get the
  validation above.

`em export` carries them as `invariants: [{ id, rule }]` on each element (`null` when it has
none; `rule` is `null` when the line gives none).

On a `public` command or event the invariants are part of the contract: `em api generate` writes
each as a `/** INV-X: rule */` line in the element's TypeSpec declaration, and `em api check
--base` annotates an invariant added or its rule changed as **breaking** (tighter) and one
removed as **additive** (looser) — see [cli.md](cli.md#em-api-check). An internal element's
invariants never touch the contract.

**Migrating a doc-declared invariant.** Move the ID and its rule sentence into the model as an
`invariant` line after the command or event it guards; in the doc, keep the elaboration and turn
the declaring bullet into a citation — `- **INV-ORD-1:** Order total must be positive` becomes
`- INV-ORD-1 — a zero-total cart is rejected before payment is attempted`. Until you do, `em
validate` prints `invariants/declared-in-both` for an ID the model declares and a doc still
restates with the `**INV-…:**` label (a warning; it never blocks `--slice-ready`). Doc-only IDs
in the bare `INV-n` form can stay as they are, or be renamed to the mnemonic form on the way
into the model.

## Integration surface

A `command`, `event` or `view` can carry a `public` clause, marking it as part of the model's
published integration surface — for a command, the write API another team or service calls;
for an event, a recorded fact meant for consumers (AsyncAPI contract style); for a view, a
published read API or webhook response shape another service consumes — as opposed to
internal-only commands, facts and read models local to this context.
It carries no free text and no diagram marker (unlike `note`/`issue`): it's a plain structural
flag, the same posture as `again`, not an annotation.

```
command Submit Order public { total: decimal }   # the write API (MIL-237)
event Order Placed public @Order          # event public before the tag
event Order Placed @Order public          # event public after the tag — also valid
event Internal Retry Scheduled @Order      # no `public` — internal-only fact

view Order Summary public                 # view public (no consumers in this model)
view Order History public from "Order Placed"  # public before from — required order
view Public Orders public again           # both public and again allowed
```

`public` is valid on `command`, `event` or `view` only; writing it on other element kinds is a
parse error (`` `public` is only valid on command, event or view — only the write API, recorded
facts and read models are promoted to the integration surface ``). For an event, it's written flexibly: before or after any trailing `@Context` tag, or
as the line's final token. For a view, `public` must come before `from` (writing `public`
after a quoted list causes it to be swallowed into the tail and mangled — use
`view Name public from "Event"`, not `view Name from "Event" public`). With `again`, both
orders work: `view Name public again` and `view Name again public` are equivalent. Written
anywhere else on the line, a bare `public` isn't recognized as the clause and folds into the
free-text name instead, the same as any other unrecognized trailing word.

`em export` carries the flag forward as `public: true`/`false` on every element — the field a
downstream contract generator filters on to promote only the commands, events and views
actually meant for consumers. `em api generate` is that generator, built into `em`: it writes
the model's TypeSpec contract, scoped to this flag, to `<model dir>/contracts/<model key>.tsp`
(see [cli.md](cli.md#em-api-generate-file--em-api-check-file)). `em diff` tracks a flagged
element flipping public↔private as its own change (`event marked public` / `view marked
public` / etc.), so a promotion or demotion to the integration surface is a visible, diffable
event. `em validate` exempts public elements from warnings about unread events and unconsumed
views, since their readers/consumers exist outside this model (see
[validation.md](validation.md)). See [cli.md](cli.md) for all three.

Reachability drawn in the model carries implementation obligations: a `ui` trigger on a command,
or a `ui` consumer on a view, means that slice ships an endpoint; no `ui` means internal-only;
`public` means the shape is a ratified contract. The
[implementation agent guide](../.claude/skills/event-modeling-implement/reference/implement.md)'s
"Interface obligations" paragraph (§2) spells out what each case requires from the code.

### Strict public types

Every field of a `public` element — and every field of a declared `type` reachable from one —
must have a type from the fixed **public type table**, `X[]` of a table entry or of a declared
`type`, a declared `type` name, a declared [identity scalar](#identity-scalars) name, a declared
[enum](#enums) name, or `X[]` of one. Matching is case-insensitive. Anything else (including a
field with no type) is an `em validate` error, `public-field-type-unresolved`
([validation.md](validation.md#strict-public-types)). Internal elements keep free-text types.

| Type | Meaning | TypeSpec (`em api generate`) |
|---|---|---|
| `string` | short text | `string` |
| `text` | long text | `string` |
| `int` | 32-bit integer | `int32` |
| `long` | 64-bit integer | `int64` |
| `decimal` | exact decimal (money, quantities) | `decimal` |
| `boolean` | true/false | `boolean` |
| `uuid` | identifier | `Uuid` (`@format("uuid") scalar Uuid extends string;`) |
| `date` | calendar date | `plainDate` |
| `datetime` | instant in time (UTC) | `utcDateTime` |
| `duration` | length of time | `duration` |
| `bytes` | binary | `bytes` |

The table is closed on purpose: em is not a type mapper. A domain type (`Money`, `Address`)
is a declared `type` block whose fields use the table; `List<X>` is written `X[]`.

`uuid`'s TypeSpec type is a scalar declaration, not a core type: `em api generate` prepends
`@format("uuid") scalar Uuid extends string;` to the namespace, once, the first time any field
in the public surface resolves to `uuid` — never when a model has no `uuid` field (GH #444).
`@format` is a TypeSpec built-in decorator, so the generated file stays dependency-free (no
imports, no decorator library); the openapi3 emitter turns it into `type: string, format: uuid`
natively.

```
type Money { amount: decimal, currency: string }

event Order Submitted @Order public {
  orderId: uuid
  total: Money
  lines: OrderLine[]
  note?: text
}
```

### Exposure of a read model (MIL-215)

A `view`'s exposure — whether it ships a query endpoint — follows from who reads it in the
model, not from a dedicated keyword; the DSL already has the two signals it needs:

1. **A person or client reads it** — draw the `ui` that reads it. That `ui` consumer is the
   obligation to ship the query endpoint (see above).
2. **Another model or system reads it** — mark it `public`. Its reader is outside this model
   (possibly outside this system entirely) and declares itself with
   [`consumes`](#consuming-another-models-public-surface); `em system` verifies the
   cross-model claim, not `em validate`.
3. **Only an automation reads it** — nothing. No `ui`, no `public`: this is the read operation
   an Automation/Translation reaction is required to make, drawn to say "the automation must
   read this," not "this is an endpoint." Internal by design.

A third `internal`/`published` marker would give a view three overlapping exposure controls and
a precedence table for no gain — the owner ruled against adding one (2026-09-08).

### Consuming another model's public surface

A `translation` — the boundary-crossing reaction — names the other models' `public` events or
views it reacts to with a `consumes` clause (MIL-235). The binding is declared on the
**consumer**, and it is **versionless**: the producer never lists its consumers, and nothing
pins a contract version.

```
translation Order Intake consumes checkout:event.order-submitted
translation Billing Feed consumes checkout:event.order-submitted, checkout:view.open-orders
translation Intake consumes checkout:event.order-submitted { orderId: uuid }   # before a field block
```

Each ref is a **contract ref**, `<modelKey>:<kind>.<slug>`:

- `modelKey` — the producer's model key, the kebab-slug of its `model "Name"` (`checkout`); a
  `~2`-suffixed key from a key collision is accepted.
- `kind` — `event` or `view`. Commands are not consumable.
- `slug` — the kebab-slug of the producer element's name (`Order Submitted` → `order-submitted`).

There is no slice segment, so the producer can move the element between slices without
breaking its consumers. For that to be unambiguous, two `public` elements of the same kind in one
model may not share a slug — `public-name-not-unique` (an `em validate` error, see
[validation.md](validation.md#errors)).

Rules:

- `consumes` is valid **only on `translation`**. On any other element it is a parse error:
  ``line N: `consumes` is only valid on translation — only a boundary-crossing reaction binds to
  another model's public surface``. An automation that reads another model's data should be a
  translation.
- Refs are unquoted and comma-separated. Repeating the clause adds to the list. `consumes` can go
  before or after a `from "…"` clause, and before or after a `{ … }` field block, but never inside
  the braces.
- A word `consumes` with no `:` after it stays part of the name
  (`automation Billing consumes credits` is just a name), so models that parsed before 1.14
  parse the same way now.
- `em validate` checks the **grammar only**. It never opens the other model: compiling one model
  never reads another (compile isolation, MIL-194). [`em system`](cli.md#em-system-manifest)
  resolves every ref against the models it loads. It reports `consumes-unknown-model` when no
  model has that key, and `consumes-unknown-element` when the model has no `public` element of
  that kind and slug.

`em export` carries the refs as written on the translation (`consumes: string[] | null`).
What a `consumes` ref sets in motion (the contract, CODEOWNERS routing and the gates) is the
seam lifecycle in [process.md](process.md#seams-between-models-who-does-what).

### Model owner

The model header can name the team(s) that own the model:

```
model "Checkout" owner "@shop/storefront"
model "Checkout" owner "@shop/storefront", "@shop/payments"
```

Each owner is a CODEOWNERS handle: a GitHub user (`@alice`), a team (`@org/team`), or an email
address. Anything else (the free text `"Storefront team"`, which the 1.0-manifest migration
writes as-is) still parses and exports as written, but `em validate` warns `owner-not-a-handle`
and [`em system codeowners`](cli.md#em-system-codeowners) skips it. `em export` carries them as `model.owner`
(`[]` when the header names none), and `em system` shows them on each model and context-map node.
In 1.14, `owner` replaces the per-model `owner:` key of a 1.0 `system.yaml`. A model's owner now
travels with the model, and `em upgrade` moves it there.

### Model namespace

The model header can set the TypeSpec namespace of the model's generated contract
([`em api generate`](cli.md#em-api-generate)):

```
model "Operations" namespace "OperationsApi"
model "Operations" namespace "Acme.Operations"
model "Operations" owner "@acme/ops" namespace "OperationsApi"
```

Without the clause the namespace is the model name in PascalCase (`model "Operations"` gives
`namespace Operations`), which collides with any other global TypeSpec declaration of that name
in a program that imports the contract. The clause changes the namespace and nothing else: the
model's name, its key and the contract file name (`contracts/<model key>.tsp`) stay as they are.

- The value is one TypeSpec namespace name, used exactly as written (it is never re-cased):
  one or more identifiers joined by dots. An identifier is ASCII letters, digits and `_`, does
  not start with a digit, and is not a word TypeSpec reserves (`model`, `namespace`, `interface`
  and the like; TypeSpec is case-sensitive, so `Model` is fine). Anything else is a parse error
  that names the value, so `em validate` and every other command refuse the model.
- The clause takes one name. `owner` and `namespace` may come in either order, each once, after
  the model name. A quoted name that only contains the word (`model "Namespace Tools"`) is not
  a clause.
- Everything that reads the contract takes the namespace from the model, so there is no flag to
  pass and nothing to keep in step: `em api generate`, `em api check`, the `--slice-ready`
  contract gate, the MCP tools and `em engagement plan` all agree. Adding, changing or removing
  the clause makes the committed contract stale until `em api generate` is run again.
- Changing the namespace changes the name every importer of the contract uses
  (`using Operations;` becomes `using OperationsApi;`), so tell the teams that import it.
  `em api check --base` reports the change as `breaking` (GH #638). Renaming a model that has no
  clause changes the namespace the same way; add the clause with the old name to keep it.

`em export` carries it as `model.namespace` (`null` when the header has no clause).

### One interface per resource

By default [`em api generate`](cli.md#em-api-generate) puts every public command in
`interface Commands` and every public view in `interface Views`. The header clause
`api per-resource` (GH #612) groups them by resource instead: one interface per resource, holding
that resource's public commands and views together. A resource is a context.

```
model "Shop" api per-resource
model "Shop" owner "@acme/shop" namespace "ShopApi" api per-resource

context Orders
context Billing

slice "Submit Order" {
  command Submit Order public { orderId: uuid }
  event Order Submitted @Orders public { orderId: uuid }
}
slice "Open Orders" {
  view Open Orders public from "Order Submitted" { orderId: uuid }
}
slice "Ledger" {
  view Ledger resource Billing public from "Order Submitted" { orderId: uuid }
}
```

```tsp
interface Events { op onOrderSubmitted(payload: OrderSubmitted): void; }
interface Orders {
  op submitOrder(payload: SubmitOrder): void;
  op getOpenOrders(): OpenOrders;
}
interface Billing { op getLedger(): Ledger; }
```

- **The header clause.** `api` takes one bare word and the only value is `per-resource`; any
  other value is a parse error. It may come in any order with `owner` and `namespace`, once,
  after the model name. A quoted name that only contains the word (`model "Public api"`) is not a
  clause; after an unquoted name, `api` is a clause only when its value starts with `per-`
  (`model Payments api gateway` keeps its name). With no clause the contract is byte-identical to
  the one em 1.24 generates.
- **A command's resource is its context**, and it has no override. A command carries no
  `@Context` of its own: its context is the context of the first event its slice records.
- **A view's resource** is the context of its first source: the first event in its `from` list,
  or, for a view with no `from`, the first event of its own slice. A **`resource <Context>`
  clause** on the view overrides that. Write one word bare (`resource Billing`) and a name of
  several words quoted (`resource "Order Management"`). The clause may stand before or after
  `from "…"`, `public` or a `{ … }` block. The name must be a context of the model, spelled as
  the model spells it, or `em validate` reports `view-resource-unknown-context`. That check runs
  on every model, with or without the header clause. A repeated view (`view X again`) is one
  read model: write the clause on one instance and it holds for all of them.
- **Interface names** are the context name in PascalCase (`context Order Management` gives
  `interface OrderManagement`). Interfaces come in the model's context order, and inside one the
  commands come first, then the views, each in timeline order. A context with no public command
  or view gets no interface. Op names are as before (`submitOrder`, `get<View>`).
- **Public events stay in `interface Events`**, in both shapes.
- **What `em validate` refuses under the clause** (both are errors, so `em api generate` writes
  nothing): a public command or view with no resource (`api-resource-unresolved`: a command
  whose slice records no event, or a view with no source event and no `resource` clause), and an
  interface name that is already taken (`api-resource-name-collision`: the context is named
  `Events`, two contexts with a public operation have names that PascalCase alike, or the name
  equals a `model`, `scalar` or `enum` the contract declares, such as a context `Order` beside a
  public view `Order`). em refuses the collision and never renames: an interface name is what a
  binding file writes, so it is always the name the model gives.
- **Adding or removing the clause** makes the committed contract stale until `em api generate`
  runs again, and moves every command and view op to another interface. A binding file that
  names an op (`Shop.Commands.submitOrder`) must follow; `em api check --base` lists each move
  as `breaking`. A lowercase `resource` followed by one last word on a view line is now the
  clause, so a view whose name ends that way (`view Shared resource pool`) needs another name.

`em export` carries the header clause as `model.api` (`"per-resource"` or `null`) and a view's
clause as the element's `resource` (as written; `null` without one).
[`em api surface`](cli.md#em-api-surface) reports the resolved `context` and `resource` of every
public command and view, on every model.

## Colors

For orientation when reading a render: UI boxes are white, commands blue, events
amber/orange, read models green, automations gray.
