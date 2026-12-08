# The story, not the schema

An event model is a **story**, not a data model. Models drafted from a spec tend to come out as one block
per entity (create, update, archive) with a read model trailing each. That is CRUD laid on a timeline.
This page states the rules that keep a model a story, and the reshaping checklist for models that already
aren't. The same rules ship to agents as "The story, not the schema" in the skill bundle's
`methodology.md`, and the discover and design skills gate on them.

Which rule is whose: statements quoted from the canon are cited; rulings marked **(em ruling)** are em's
own. Neither Dymitruk nor Dilger states a child-entity rule or bans "Update" or "Set" by name.

## The canon

- Adam Dymitruk, [*What is Event Modeling*](https://eventmodeling.org/posts/what-is-event-modeling/): a
  model tells "a story of what success looks like", "on a time line and with no branching". "Intentions to
  change the system are encapsulated in a command… As opposed to simply saving form data to a table."
  "All information has to have an origin and a destination." Failure is shown with "a few of these stories
  to show how a command can and cannot succeed" - a Given/When/Then scenario first; "alternate workflows"
  are added to the blueprint only if core.
- Martin Dilger, [cheatsheet](https://eventmodelers.ai/cheatsheet): "Model behavior, not structure." "Name
  by intent." "Every command has a reason." "Every Read Model answers a question. No question, no Read
  Model." "Every slice is built from exactly one of the four patterns." "A wide blue arrow spanning several
  slices groups them into a named chapter."
- Dilger, *Modeling branches*: "have one linear flow from left to right. No exceptions… Linearize it!"
  A failure outcome starts a later **chapter** linked back to the originating event. *The protocol*: write
  the "movie script", start at the ending, "Model one process at a time, each with its own clear ending."
- Dilger, *Command handler simplicity* and *anti-patterns*: "One decision. One event. One state change."
  (the "Left Chair": Register Customer emitting four events). One business action with two possible
  outcomes (PaymentIssued / PaymentFailed) is the legitimate exception. The "Right Chair" is a view that
  knows everything.
- Dilger, *Seven insights*: "If your Event Model doesn't reflect terms used by business experts -
  especially in the recorded Events - that's a red flag."

## Rules

### 1. One journey per process, start to finish

The timeline is one business journey per process, ending in an outcome. The **main storyline** is the
end-to-end happy path; retire, extend and reorganize are **secondary storylines** (chapters). Never one
lifecycle block per entity. A `storyline "Name" { ... }` block names the slices that belong to one story
([dsl.md](dsl.md#storylines)); name the main storyline and every secondary one even when the model uses no
`storyline` blocks yet. Reference-only PRD groups (#327) sit outside storylines.

A storyline rendered alone (`em render --storyline "Name"`, a frame of `--map`, `em watch --serve`) draws
its own slices and nothing from outside it. A view fed by an event of another storyline is not unfed: it
carries a stub (a short arrow rising into its bottom edge from an open ring, with a number), and the
legend's "Fed from outside this storyline" section names the events and the storyline each is in
([cli.md](cli.md#em-render-file)). Read a stub as "this story depends on that one": it should come
`after` it, or the two are parallel on purpose.

### 2. The story already exists: build from walkthroughs first

A spec's walkthroughs, use cases and user journeys are where the story is. Build the timeline from those.
The resource or API reference (OpenAPI, endpoint tables, migrations) fills in only the operations no
walkthrough touches, and is read last. A headless system still has callers: a persona per API caller, and
that caller's journey is the story.

### 3. The CRUD shape, named

N entities, each with create / update / archive, one trailing view per entity, and no read across contexts.
Both models below validate. The first reads as a schema (and trips the `timeline-entity-clustered` lint), the second as a story.

```em
model "Catalog (CRUD shape)"

persona Merchandiser

context Category
context Product

slice "Create Category" {
  ui Category Form @Merchandiser
  command Create Category
  event Category Created @Category
}

slice "Update Category" {
  ui Category Form @Merchandiser
  command Update Category
  event Category Updated @Category
}

slice "Archive Category" {
  ui Category Form @Merchandiser
  command Archive Category
  event Category Archived @Category
}

slice "Categories" {
  view Categories from "Category Created", "Category Updated", "Category Archived"
  ui Category List @Merchandiser
}

slice "Create Product" {
  ui Product Form @Merchandiser
  command Create Product
  event Product Created @Product
}

slice "Update Product" {
  ui Product Form @Merchandiser
  command Update Product
  event Product Updated @Product
}

slice "Archive Product" {
  ui Product Form @Merchandiser
  command Archive Product
  event Product Archived @Product
}

slice "Products" {
  view Products from "Product Created", "Product Updated", "Product Archived"
  ui Product List @Merchandiser
}
```

Storyline-ordered: the main story first, the secondary story after it, each command an intent, and each
view repeated right after the command that changes it. This model demonstrates rules 1, 3 and 7; rules 4-6
and 8 have no worked example here.

```em
model "Catalog (storyline shape)"

persona Merchandiser
persona Shopper

context Category
context Product

storyline "Bring a product to market" {
  slice "Define Category" {
    ui Category Form @Merchandiser
    command Define Category
    event Category Defined @Category
  }

  slice "Catalog Tree" {
    view Catalog Tree from "Category Defined"
    ui Browse Catalog @Merchandiser
  }

  slice "Create Product" {
    ui Product Form @Merchandiser
    command Create Product
    event Product Created @Product
  }

  slice "Catalog Tree with Product" {
    view Catalog Tree again from "Product Created"
    ui Browse Catalog @Merchandiser
  }

  slice "Product Page" {
    view Product Page from "Product Created"
    ui Read Product Page @Shopper
  }

  slice "Set Price" {
    ui Pricing Panel @Merchandiser
    command Set Price
    event Price Set @Product
  }

  slice "Product Page with Price" {
    view Product Page again from "Price Set"
    ui Read Product Page @Shopper
  }
}

storyline "Retire a product" after "Bring a product to market" {
  slice "Retire Product" {
    ui Pricing Panel @Merchandiser
    command Retire Product
    event Product Retired @Product
  }

  slice "Catalog Tree without Product" {
    view Catalog Tree again from "Product Retired"
    ui Browse Catalog @Merchandiser
  }
}
```

The mechanical halves of rule 1 are the `timeline-entity-clustered` lint and, once any storyline exists,
`slice-outside-storyline` ([validation.md](validation.md#shape)). Where
`timeline-entity-clustered` is exempt (a model with one context) the same shape still trips
`write-far-from-read` (rule 7): each `Create …` is first read 3 slices later.

### 4. Commands name intent, not endpoints

One endpoint may carry several intents (a mutation facade routing one POST to more than one command). Two
intents in one command show up as invariants or field rules that apply only "if `<field>` is set": split
the command. Both commands may record the same event (precedent: `CreateProduct` and
`CreateProductVariant`, the same `POST /products`, the same `ProductCreated`). The storyline check: if a
step reads awkwardly with the command's name, the command is named after the endpoint. The mechanical
half is the `command-second-intent` lint.

### 5. A read model is one information need

Dilger's question test: every read model answers a question, and you add one only when no existing view
answers the query. A nested route hints that the child belongs in the parent's view; the real test is
whether the query needs information the parent view lacks. **(em ruling)**

- Child with references only: the parent view carries the ids.
- Child with its own data: embedded in the parent view. The embedded collection is written as
  `values: ValueType[] derived from "Child Created", "Child Deleted"`; see
  [dsl.md](dsl.md#collection-fields-fed-by-child-events).
- Child queried without the parent id: its own view.

Aggregate rules decide write-side consistency, never the shape of a read model.

### 6. Children belong in the parent's context on the write side

When a child's invariants are checks against the parent, the child's events live on the parent's context.
A sub-resource schema shared across parent types is one event per parent, on that parent's context, not a
shared aggregate: check the spec's event reference, not its resource section. Where two slices do record the
same fact, repeat the event bare (same name, same context) rather than inventing a second name. **(em
ruling)**

**What counts as a check against the parent** *(draft, GH #612)*. A rule the child's command can decide
only by reading the parent's recorded state, and that must hold at the moment it decides: the parent is in
a state that allows the change (no line is added to a submitted order), a limit counted across the parent's
children (at most five lines), or uniqueness among siblings (no two values with the same name). A rule
about the child's own fields (quantity is positive) is not one. Neither is a reference that only has to
exist (the order names a customer): that can be read from a view.

**One aggregate, or wider** *(draft, GH #612)*. A context is one consistency boundary: the events one
decision may need to read together. It is one aggregate when every command in it decides from one entity's
own events. It is wider, a parent and its parts, when a part's command needs a check against the parent;
the parts then have no context of their own. Two entities whose commands never read each other's state to
decide are two contexts, even when one refers to the other or the spec nests one under the other's path.

### 7. Repeat the view after every command that changes it

Use `view X again` right after the event that updates it (span-1), so the reader sees the information
arrive instead of one view at the end. See [dsl.md](dsl.md) and the repeat-read-models rules in
`methodology.md`. Instances of one view are never connected by an arrow.

**Place the primary view straight after each write.** The view a write's event lands in (the
screen the user sees next) goes in the next slice, never at the end of a run of commands. A
**batch continuation**, one `view X again from "A", "B", "C"` after several writes, is only for a
secondary view: one the story does not stop to look at after each step. A storyline of sixteen
commands followed by three `again` slices validates (every event has a reader) and shows nothing
write by write. The mechanical halves are two lints ([validation.md](validation.md#shape)):
`write-far-from-read` fires on a State Change slice whose nearest reader, in its own storyline,
is more than 2 slices to its right, and reports the distance; `again-batches-writes` fires on an
`again` instance that reads events from 3 or more separate writes.

### 8. Outcomes are events of one slice

One decision, one event. Outcomes are events of one slice: a business action with two possible outcomes
(PaymentIssued / PaymentFailed) records both as alternative events on one context in one slice, written
`event A | B @Ctx` (GH #278), instead of splitting the action into one slice per outcome. Write the failure
as a Given/When/Then scenario first; it becomes a chapter (a secondary storyline) only when it is core. The
automation form of the rule is in [patterns.md](patterns.md#automation); the lints `automation-split-by-outcome`,
`retry-slice-of` (a `Retry <X>` slice) and `command-repeated-across-slices` (one command repeated in a
column per event) are its mechanical half; see
[validation.md](validation.md#shape).

## Judgement calls

- **Several processes:** one storyline per process, ordered by the sequence a customer first meets them.
  Secondary storylines follow the main one (file order or `after`).
- **Failure: chapter or scenario?** A failure is core, and gets its own chapter, when it changes what the
  user does next or has its own actor or SLA. Otherwise it is a scenario of the slice.
- **A generic update endpoint with no conditional invariants:** look for the intent in each walkthrough
  step that calls the endpoint, and name or split the command per step ("Reprice Product", "Correct
  Description"). Keep the generic name only when no walkthrough calls it.

## Reshaping an existing model

### Suggesting storylines

Start with `em storyline suggest <model>.em`: it proposes `storyline` blocks (from slice `source` URLs and
`view ... again` chains) as a unified diff and never writes the model; you choose the main story
([cli.md](cli.md#em-storyline-suggest-file)). `em upgrade` also offers the `collapse-alternative-events`
step and the opt-in `fold-continuations` step ([upgrading.md](upgrading.md)).

### Checklist

The upgrade path for a model that is already CRUD-shaped. Work top to bottom; run `em validate` after each
step.

1. **Name the processes.** List each spec's walkthroughs (or journeys) and the business journeys the model
   serves (from walkthroughs, use cases, journeys, not from endpoints). Pick the main storyline; name each secondary one.
2. **Reorder the slices into those stories.** Move slices so each storyline's slices run in the order the
   journey happens. A slice that fits no story is a candidate for deletion. Wrap each story in a
   `storyline "..." { ... }` block, adding `after "..."` where one story follows another.
3. **Intent test per command.** Rename each command to the intent a business person would say. Split any
   command whose invariants or fields apply only "if X is set" (rule 4).
4. **Information-need test per read model.** Apply the information-need test to each read model (write the
   question it answers) and fold children into parents. Merge views that answer the same question; add a
   view only for a question nothing answers (rule 5).
5. **Place children.** Move child-entity events onto the parent's context when the child's invariants check
   the parent; repeat shared events bare (rule 6).
6. **Repeat views span-1.** Put a `view X again` after every command that changes `X` and drop the one
   trailing view (rule 7). Split a batch continuation of a primary view into one instance per write;
   `write-far-from-read` and `again-batches-writes` list what is left.
7. **Fold outcomes.** Collapse success/failure slice pairs into one slice with alternative events;
   keep a failure as a chapter only when it is core (rule 8).
8. **Tooling, last.** Run `em validate` (and `em validate --shape`, the 1.18.0 design exit gate), then
   `em slice sync --check` and `em slice sync`, then `em slice index`, and regenerate the TypeSpec and
   contracts last.
