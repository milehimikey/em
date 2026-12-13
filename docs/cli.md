# CLI reference

| Command | What it does |
|---|---|
| `em init [file]` | Scaffold a starter model (default `model.em`) |
| `em scaffold <name>` | Scaffold a full project directory: `<slug>/<slug>.em`, `README.md`, `.event-modeling.md`, `constitution.md`, plus the standard `slices/`, `contracts/`, `model-versions/`, `conformance/bindings/` directories (each with a short README) |
| `em render <file>` | Render a model to SVG/PNG/PDF, or emit Graphviz DOT |
| `em watch <file>` | Re-render on every save; `--serve` adds a live browser view |
| `em validate <file>` | Check the model against event-modeling rules |
| `em export <file>` | Export a versioned JSON snapshot of the normalized model |
| `em api generate <file>` | Write the model-owned TypeSpec contract for its `public` commands, events and views to `<model dir>/contracts/<model key>.tsp` |
| `em api check <file>` | Is the committed contract current? With `--base <rev>`, annotate each public-surface change additive or breaking |
| `em api surface <file>` | The model's public surface — commands, events, views and reachable declared types — as a versioned JSON document for companion tools (`--json`) |
| `em typespec <file>` | **Deprecated** alias of `em api generate --stdout` |
| `em diff <old> <new>` | Compare two models structurally (or one file across git revisions) |
| `em ledger <file>` | Check slice docs' `version:` field agrees with their content across two git revisions (opt-in CI check) |
| `em refs <file> --reachable-from <rev>` | Check that every commit a slice doc records (`ratifiedRef`, `shippedRef`, a bare `conformedAt`) still resolves and is reachable from a branch — the squash/rebase-merge check (opt-in CI check) |
| `em coverage <file> --tests <dir>` | Check that every `INV-*` invariant ID in an implemented slice doc is cited by a test (advisory by default, `--strict` for CI; `--include-ready` also counts ready-to-implement; `--slice <key>` scopes to one slice for the pre-merge check) |
| `em status <files...>` | Deterministic state-of-the-system rollup over one or more models: lifecycle status, driftSignal, invariant coverage, open issues, and conformance |
| `em freshness <file>` | Standalone "last conformed `<rev>` — N commits/M slice-PRs behind HEAD" for one model |
| `em metrics <file> --from <rev>` | The pilot metrics from git history: ratification turnaround, conform cadence + findings, status-vs-reality disagreement (a fourth is not computable) |
| `em repos check [<target>]` | Report every repo id of a system (`self` plus `system.yaml`'s `repos:`) as resolved, missing or not a git repo on this machine |
| `em system [<manifest>\|<dir>]` | Resolve every translation's `consumes` ref against the other models' `public` events/views. The models come from `system.yaml` or, with no manifest, from every `*.em` the repo tracks. Also emits the org-level context map |
| `em glossary <files...>` | Cross-model glossary of terms, with consistency checks across models |
| `em catalog <files...>` | Generate a browsable static HTML catalog site over one or more models |
| `em changelog <file>` | Render a model's git history as a business-readable ledger |
| `em state read [dir]` | Print the state file's mechanical fields as JSON |
| `em state set-phase <phase> [dir]` | Rewrite `Current phase:` (and `Current step:` with `--step`) |
| `em state set-conformance <revision> [dir]` | Rewrite `Last conformance:` in the exact format `conform` parses |
| `em state set-review <date> [dir]` | Rewrite `Last stakeholder review:` |
| `em contract` | Print the packaged implementation contract (`reference/implement.md`) to stdout |
| `em mcp` | Start an MCP server over stdio, exposing structured model access as tools (also available as the `em-mcp` bin) |
| `em skill install` | Copy the bundled Claude Code skill (and the four `em-*` sub-agent definitions) into the current project |
| `em skill sync [path]` | Update a vendored skill copy to match the installed em package (overwrites unconditionally) |
| `em skill check [path]` | Check the em plugin pin (settings + this machine) and/or a vendored skill copy against the installed em package; exits non-zero on mismatch |
| `em ci init <model>` | Install the CI enforcement preset — two GitHub Actions workflow files, marker-managed and idempotent |
| `em storyline suggest <file>` | Advisory: propose `storyline` blocks (from slice `source` URLs and `again` chains) as a unified diff; never writes the model |
| `em upgrade <file>` | Bring a model repo authored under an older em (1.6 forward) up to the installed version: mechanical steps + a human list |

Every command that reads a model also parses and validates it first, printing any
diagnostics (see [validation.md](validation.md)).

For a project with more than one model, see [Multi-model projects](#multi-model-projects) below
`em scaffold` — the supported directory convention, and how `em status`/`em catalog` detect a
project that doesn't follow it.

## `em init [file]`

Writes a starter model — the same order-fulfillment model the [tutorial](tutorial.md)
builds, minus fields and notes. Defaults to `model.em`.

| Flag | Effect |
|---|---|
| `-f, --force` | Overwrite the file if it already exists |

## `em scaffold <name>`

Scaffolds a full project in one step, rather than just a starter `.em`. Kebab-slugs `<name>`
for the directory and file names (`kebabSlug()` — lowercase, non-alphanumeric runs collapsed to
a single `-`); the display name you passed is used as-is for titles/prose. Creates
`<slug>/` and writes:

| File | Content |
|---|---|
| `<slug>/<slug>.em` | The same starter model `em init` writes, titled `model "<name>"` |
| `<slug>/README.md` | Overview + slice index, `{{Model Name}}`/`{{model-name}}` filled in; the `GENERATED:slices` table stays empty (run `em slice index` once the model has slices) |
| `<slug>/.event-modeling.md` | Resumable session state — mechanical fields filled (`Em version:` = the installed em, `Current phase: discover`, `Current step: 1`, today's date, `Last conformance`/`Last stakeholder review: never`); judgment sections (Session inputs, Participants, Decisions log, Usage log, Open questions) are left as empty headers, not guessed |
| `<slug>/constitution.md` | The implementation constitution (MIL-202) — the project's house rules (stack + pattern→skill routing, code style, testing norms, NFR baselines, review/merge norms). Only the project name is filled: every section keeps the elicitation question it opens with and its `{{...}}` answer block, and `ratifiedBy:`/`ratifiedOn:` ship empty, because an unanswered, unratified constitution must read as one. **Not written in a spec-kit project** — see below |

**The directory family (GH #453).** Alongside those four files, `em scaffold` creates the full
standardized model-directory shape every doc-aware command eventually writes into — the same
layout [Multi-model projects](#multi-model-projects) below documents as the convention, now
created rather than merely described:

| Directory | What lands there |
|---|---|
| `<slug>/slices/` | Slice docs, written by `em slice new` (see below) |
| `<slug>/contracts/` | The generated TypeSpec contract, written by `em api generate` — never hand-edit (see below) |
| `<slug>/model-versions/` | Design-version snapshots, written by `em model version bump` (see below) |
| `<slug>/conformance/bindings/` | Per-slice bindings manifests (GH #449), checked by `em conform bindings check` |

Git doesn't track empty directories, so each one is seeded with a one-line `README.md` rather
than a `.gitkeep` — naming what belongs there and which command writes it is worth the one extra
line, and nothing in this repo's own worked examples
([examples/multi-model/](../examples/multi-model/),
[examples/order-fulfillment/](../examples/order-fulfillment/)) established a `.gitkeep`
convention to follow instead. `--force` rewrites these READMEs exactly like the four files
above; an existing `slices/<key>.md` or `contracts/<model key>.tsp` a prior run already wrote is
untouched (only the README itself is written, never anything else already in the directory).

This is the machinery behind the bundled `event-modeling` Claude Code skill's "scaffold the
project layout" setup step (see [ai-workflow.md](ai-workflow.md)) — the skill runs this
command rather than hand-copying its `templates/*` files.

| Flag | Effect |
|---|---|
| `-f, --force` | Overwrite the directory's contents if it already exists |
| `--under <dir>` | Scaffold into `<dir>/<slug>/` instead of `./<slug>/` — the supported multi-model layout, see [Multi-model projects](#multi-model-projects) below |

```bash
em scaffold "Order Fulfillment"                    # writes order-fulfillment/{order-fulfillment.em,README.md,.event-modeling.md,constitution.md} + slices/,contracts/,model-versions/,conformance/bindings/ (each with a README)
em scaffold "Checkout" --under models               # writes models/checkout/{checkout.em,README.md,.event-modeling.md,constitution.md} + the same directory family
```

**The constitution and spec-kit.** There is exactly one implementation constitution per project,
never two. `em scaffold` walks up from the directory it just created looking for a `.specify/`
directory; when it finds one, the document already exists as spec-kit's own
`.specify/memory/constitution.md`, so `em` writes nothing and prints instead:

```
note: .specify/ found — the implementation constitution is .specify/memory/constitution.md (spec-kit's file); em writes no second copy
```

em's sections then merge into that file under their own headings (see the implement skill's
`reference/implement.md`, "Before the first slice: the constitution" — `em contract` prints it).
`em status` reports the same resolution, so a model always agrees with the scaffold about where
its constitution lives.

Refuses if `<slug>/` (or `<dir>/<slug>/` with `--under`) already exists (`refusing to overwrite
<slug>/ (use --force)`), matching `em init`'s convention. `--under` only changes *where* the
directory is created — every file inside it still uses the bare slug (`checkout.em`, not
`models-checkout.em`), so a model scaffolded under a parent directory looks identical to one
scaffolded standalone once you `cd` into it.

## Multi-model projects

Every doc-aware command (`em catalog`, `em export`, `em diff`, `em validate`, `em status`, `em
slice ratify`/`mark-implemented`, ...) resolves a slice's doc at a fixed, unconfigurable path:
`slices/<kebab-slug-of-slice-name>.md`, always a **sibling of the `.em` file that declares the
slice** (`baseDir` = `dirname(file)` — see `em catalog`'s "Slice docs" section above for the
exact rule). There is no model ID, namespace, or configurable slices-directory field anywhere —
directory placement is the *entire* mechanism, so it's the one thing a multi-model project has
to get right.

**The convention: one directory per model.** Give every model its own directory, and every
model's `slices/` is automatically isolated from every other model's — two models can freely
reuse the same slice name (`"Checkout"` in one model, `"Checkout"` in another) with zero
collision, because `slices/checkout.md` means something different relative to each model's own
directory. This is the same precedent `em catalog`'s own output already establishes for its
generated site (one `<model-key>/` subdirectory per input file, "so slice keys from different
files can never collide, even without a cross-file dedup pass" — `src/catalog/build.ts`); this
section formalizes the matching convention for the **source** layout `em catalog` (and every
other doc-aware command) reads from.

For more than a couple of models, nest their directories under a shared parent — conventionally
`models/` — so the project root stays uncluttered.

### Recommended layout

One directory per model for its design artifacts, one code module per model, contracts under the
model directory, and the system-level files at the repository root:

```
my-project/
  system.yaml                  # optional: systemSchemaVersion "2.0", name + models (else discovery); "2.1" adds repos
  CODEOWNERS                   # managed block from `em system codeowners`
  .claude/settings.json        # the pinned em plugin (see ai-workflow.md)
  .github/workflows/
    em-ci.yml                  # `em ci init system.yaml`: per-model jobs + the multi-model gates
    em-conform.yml             # conform matrix over the model directories
  models/
    checkout/
      checkout.em              # model "Checkout" owner "@example/storefront"
      checkout.svg
      README.md
      .event-modeling.md       # state file; `- **Code roots:** services/checkout`
      code-map.yaml            # optional: where this model's code lives, when not all here (code-map-schema.md)
      slices/
        add-item.md
        checkout.md            # <- this model's own "Checkout" slice
      contracts/
        checkout.tsp           # `em api generate`; never hand-edited
      model-versions/          # `em model version bump`
      conformance/             # conform reports + findings
        bindings/              # per-slice bindings manifests (`em conform bindings check`, GH #449, see bindings.md)
          add-item.yaml
    fulfillment/
      fulfillment.em           # translation Order Intake consumes checkout:event.order-submitted
      README.md
      .event-modeling.md
      slices/
        receive-order.md
        checkout.md            # <- a DIFFERENT model's own "Checkout" slice — no collision
      contracts/
        fulfillment.tsp
  services/
    checkout/                  # Checkout's code module
    fulfillment/               # Fulfillment's code module
```

- **The model directory is `dirname(<model>.em)`, and everything under it belongs to that
  model:** `slices/`, `contracts/`, `model-versions/`, `conformance/`, `.event-modeling.md`,
  `README.md`. This is the unit CODEOWNERS routes (`em system codeowners` puts the model's
  `owner` on the directory) and the unit `em system scope` maps paths to. A changed path belongs
  to the model with the longest matching directory prefix; paths outside every model directory
  are ignored.
- **Contracts live in the model directory.** A model with a `public` surface owns its generated
  contract at `<model dir>/contracts/<model key>.tsp` (`em api generate`, see below), e.g.
  `models/checkout/contracts/checkout.tsp`. Consumers read it; only the producer's model
  regenerates it, and `em system codeowners` lists every consuming team on that file.
- **One code module per model.** Keep each model's implementation in a module of its own and
  declare it in the model's state file with a `- **Code roots:** <path>[, <path>]` bullet
  (repository-root-relative). That is what lets [`em system scope`](#em-system-scope)'s advisory
  code-side check warn (`code-spans-seam`) when one change set reaches into the code of two
  models joined by a seam. `em state` does not write the bullet; add it by hand.
- **`system.yaml` at the root, or none.** Schema 2.0 lists `name` and `models: {key: {source}}`;
  seams live in the models as `consumes`, owners on the model header. Without a manifest,
  `em system`, `em system codeowners` and `em system scope` discover every `*.em` tracked in the
  repository (see [`em system`](#em-system-manifest)). `em ci init` needs a manifest for its
  multi-model form.
- **Generated, not hand-maintained:** the `CODEOWNERS` managed block (`em system codeowners`,
  `--check` in CI), the workflows (`em ci init <system.yaml>`, refreshed by `em upgrade`'s
  `ci-block` step) and each contract (`em api generate`). Everything outside their markers
  stays yours.

Back this with `em scaffold <name> --under models` for each model (writes `models/<slug>/`
directly, rather than requiring a `cd models && em scaffold <name>` two-step) — see above. The
event-modeling skill's discovery step looks for a model in the working directory *or* a
`models/` subfolder, one level down, for exactly this layout (see `SKILL.md`). A worked version,
with the generated contracts, CODEOWNERS and workflows committed, is
[examples/multi-model/](../examples/multi-model/). The seam lifecycle this layout supports is
in [process.md](process.md#seams-between-models-who-does-what).

### Slice keys across models

**No key-namespacing needed.** Slice export keys and doc filenames stay exactly `kebabSlug(slice
name)` — unqualified, no `<model>/<slice>` prefix — regardless of how many models a project has.
Directory isolation is a *complete* guardrail on its own: as long as every model owns its own
directory, two models' slice keys can never collide, because they're never read from the same
`slices/` directory in the first place. Model-qualifying every key would only add ceremony (a
slice's key/doc-filename could no longer be derived from its display name alone) without closing
a gap directory isolation doesn't already close.

**Detection, for when the convention isn't followed.** Nothing stops two `.em` files from
sharing a directory — validate doesn't reject it, and `em status`/`em catalog` still compile
each file that's given to them. If two co-located models *do* produce the same slice key, they'd
silently read/write the same `slices/<key>.md` doc, each attributing the other's content to
itself. `em status <files...>` and `em catalog <files...>` — the only two commands that ever
compile more than one model in a single run — check for this directly and print a
`cross-model-slice-doc-collision` warning naming both files and the colliding key whenever it
happens (never fatal — a warning, same posture as every other doc-join diagnostic). A
single-model project, or a multi-model project laid out one-directory-per-model, never triggers
it.

## Slice keys

Every `<slice-key>` argument (and `--slice <key>`, `--slice-ready <key>`, `--slices a,b`) names a
slice by its **export key** — `kebabSlug` of the display name, `~2`/`~3`-deduped, e.g.
`ord-0001-place-order` for `slice "ORD-0001 Place Order"`. The input is *resolved* to that key (GH #237), in this order:

1. the exact export key;
2. else the slice's display name, exact, case-insensitive, whitespace-normalized
   (`"ORD-0001 Place Order"`);
3. else a **unique prefix** of an export key or of a display name, compared case-insensitively —
   the kebab form of the input counts too, so `ORD-0001` finds `ord-0001-place-order`. A prefix
   that matches several slices is refused, listing them: `slice "ORD" is ambiguous — it matches
   ord-0001-place-order, ord-0002-cancel-order`;
4. else the key is unknown: `no slice with export key "<input>" in this model — valid keys: …`. A
   model with more than 20 slices prints the three nearest by edit distance instead
   (`— did you mean …?`).

Resolution is input-side only: output, state files, engagement files and every stored reference
keep the canonical export key. Verbs on the shared resolver: `em validate --slice-ready`,
`em export --slice`, `em coverage --slice`, `em slice review | ratify | revise | reratify | defer |
mark-implemented | conform | sync`, `em engagement new --slices` and `em engagement set` (an input
that resolves to no slice falls through to its own "not in engagement" refusal there). Not on it:
`em render --slice` (takes a display name), `em slice new`/`link` (create or wire a key), the MCP
tools (exact export keys), and `em engagement new --downstream-of` (its own ref resolver).

## `em render <file>`

Renders the model. The output format is `-T` when given, otherwise it's derived from the
`-o` extension; with neither, the output is `<basename>.svg` next to where you run the
command. SVG, PNG, and PDF are fully in-process; any other format shells out to a system
`rsvg-convert` (see [dependencies.md](dependencies.md)). If validation finds errors, `em render` prints them
and refuses to render. A `note` clause pointing at a missing file gets a warning but still
renders.

| Flag | Effect |
|---|---|
| `-o, --out <path>` | Output path; the extension picks the format |
| `-T, --format <fmt>` | Output format (`svg`, `png`, `pdf`, …); takes precedence over the `-o` extension |
| `--slice <name>` | Render only this slice, redrawn in its own canonical pattern shape (default out: `slices/<kebab-slug>.svg`) |
| `--storyline <name>` | Render only this storyline (GH #277): its own slices in order, nothing from outside it; a view fed from outside it carries a stub the legend explains (GH #625) (default out: `storylines/<kebab-slug>.svg`) |
| `--map` | Render the storylines as a static site: the storyline canvas `storylines/map.html` (each storyline's real diagram in a draggable frame, the flow between storylines drawn between frames; `-o` picks the html path) and, beside it, each storyline's `<kebab-slug>.svg` and `<kebab-slug>.html` — the page a frame opens, where clicking a slice shows its slice doc. No server needed |
| `--full-model` | With `--map`: also write the full model's page (`_full-model.html`) and list it in each page's picker |
| `--emit-dot` | Print the generated Graphviz DOT instead of rendering (or write it with `-o`) |
| `--keep-empty-lanes` | Keep the API lane even when no slice uses it |
| `--hide-updates-from` | Leave [`updates from`](dsl.md#updates-from) links out of the picture (they are drawn dashed by default since 1.25.0); the "Kept current by" legend still lists them. In a storyline render it also leaves out the stub and legend section of a view fed from outside the storyline (GH #625). Gives the picture em 1.21.0 to 1.24.0 drew, byte for byte |

```bash
em render model.em                 # -> model.svg
em render model.em -o out/model.png
em render model.em --emit-dot      # inspect the DOT
em render model.em --slice "Place Order"   # -> slices/place-order.svg
em render model.em --storyline "Retire a product"   # -> storylines/retire-a-product.svg
```

**Storylines (GH #277).** When the model declares `storyline` blocks ([dsl.md](dsl.md#storylines)),
the full diagram gains a labelled band above the slice-header row spanning each run of a storyline's
columns (one segment per run when a storyline is interrupted by another). A model without storylines
renders exactly as before. `--storyline <name>` is not `--slice`: it keeps the normal timeline's columns
but only a subset of them — the storyline's own slices, in order, and **nothing from outside it**: an
element the storyline reads from another storyline (an event feeding its to-do list, the end state of the
storyline it comes `after`) has no box in this picture, so that arrow is not drawn here. The flow between
stories is the storyline map's job, not the storyline's.

**A view fed from outside the storyline (GH #625).** A view whose `from` or `updates from` names an
event recorded outside the storyline would show no arrow in for it and read as unfed. Such a view
carries a stub: a short arrow in the event link colour that rises into the view's bottom edge from
a small open ring, with a number beside the ring. The legend's "Fed from outside this storyline"
section names the events per number, one row per storyline they are recorded in (`1. Overdue Loans
To Notify — Tool Checked Out, Tool Returned (storyline "Lend a tool")`); an event recorded in no
storyline is named without one. The section sits directly above "Kept current by", which goes on
listing every `updates from` source of the view, inside the storyline or not. A source counts as
outside when the full render's arrow into the view starts in a slice the storyline does not hold; an
event the storyline records itself gets its arrow and no stub. No box and no column is added, so
every box and arrow of the storyline is where it was, and a storyline with no such view renders the
same bytes as before. The stub is drawn wherever a storyline is rendered alone: `--storyline` (SVG,
PNG, PDF), each storyline page and frame of `--map`, and `em watch --serve` (the `--storyline`
subset, the picker's subsets and the canvas frames). The full render and `--slice` never carry it.
Only views are marked: a reaction that reads a view of another storyline is not. With
`--hide-updates-from` there is no stub and no legend section.

The name is matched case-insensitively (an unknown
name lists every storyline); `--storyline` can't be combined with `--slice` or `--emit-dot`. `em watch
--serve` takes the same `--storyline` filter — see [`em watch`](#em-watch-file) below — and draws the same
subset.

**The storyline canvas (`--map`).** `em render model.em --map` renders every storyline alone (as
`--storyline` would, to `storylines/<kebab-slug>.svg`) and writes `storylines/map.html`: one
self-contained page, no server and no external assets, with each storyline's real diagram inside a
frame on a canvas. Drag a frame by its title to move it, drag the background to pan, wheel to zoom;
**Fit** frames everything, **Reset layout** returns to the automatic layout (root storylines on the
left, each `after` storyline one column right of the story it follows). Frame positions are
remembered per model in the browser (localStorage), so a rearranged canvas survives a re-render. The
connectors between frames are the storyline map `em export` carries as `model.storylineEdges`: a
thick blue arrow for a declared `after`, a dashed amber arrow labelled with the source events for
elements of one storyline feeding another (a `from`, an `updates from`, an `arrow` or a `loops-to`
crossing the boundary). Refuses on a model with no storylines; can't be combined with `--slice`,
`--storyline` or `--emit-dot`.

**`updates from` links (GH #589).** A view's [`updates from`](dsl.md#updates-from) sources are drawn
by default: a dashed, thinner line in a paler tint of the colour a `from` link has, so the event
that puts a row on the list (solid) reads apart from the events that keep the row current or remove
it (dashed). The legend's "Kept current by" section lists every such source per view, with a dashed
sample beside its heading. This holds for the full render, `--slice` (a State View's diagram gets one
source column per `updates from` event, as it does per `from` event), `--storyline`, `--map`,
`em watch` (with or without `--serve`) and `em catalog`. A link is drawn only when both ends have a
box in the picture: in a `--storyline` render, or a `--map` frame, an `updates from` source that
lives in another storyline has no box, so that link is not drawn there (the same rule as a `from`
source outside the storyline) and the legend still names it. The view carries the outside-source
stub described above (GH #625), whose legend section says which storyline the event is in.
`--hide-updates-from` on any of those commands leaves the links and their source columns out,
drops the legend's dashed sample and, in a storyline render, the outside-source stubs with their
legend section: the output is the picture em 1.21.0 to 1.24.0 drew, byte for byte.

**The canvas is the root of a static site.** Beside `map.html`, `--map` writes one
`<kebab-slug>.html` per storyline: the same viewer `em watch --serve` serves, with that
storyline's diagram baked into the page. Clicking a frame on the canvas (anywhere in its diagram,
or its **open ›**) opens that storyline's page; there, clicking any element of a slice opens that
slice's design doc in a side panel, **Review mode** steps through the storyline's slices one at a
time, the picker switches to another storyline and **‹ Storylines** returns to the canvas. Every
page is self-contained — nothing is fetched, no server runs — so the folder works opened from disk,
committed beside the model, or put on any static host (`-o site/index.html` makes the canvas a
host's landing page). The slice docs are the ones each diagram already carries, so a page shows
the docs as they were when it was rendered: re-run `--map` after a doc changes. The storylines are
the site; the full timeline is left out unless `--full-model` asks for it, and then it is one more
picker entry (`_full-model.html`), never the landing page. A storyline whose page would have the
canvas's own filename is refused — pick another with `-o`.

**Slice headers are links.** In every rendered SVG (full, `--storyline`, `--slice`, the canvas),
a slice's header cell is wrapped in an `<a>` to its design doc (`slices/<key>.md`, relative to
the SVG's own location, the same rewrite note markers get) and its tooltip reads
`<Slice> — <Pattern> · <status>` (`no doc yet` when nothing is bound). A continuation column
links to the originating slice's doc. Links and tooltips work in a browser; raster output and
image viewers ignore them, as with note markers.

`--slice` doesn't crop the full diagram — it classifies the slice into one of the 4 Event
Modeling patterns (State Change, State View, Automation, Translation) and redraws just its
own canonical shape with a fresh layout, matched by an exact, case-sensitive `--slice` name
against the model's slices (an unknown name lists every valid one). Only the minimum real
context the pattern needs is pulled in: a State View's source event(s), or an Automation/
Translation's watched read model — both resolved via `from`, even across slices. Never more
than one hop away, so this can't balloon into showing most of the model. Can't be combined
with `--emit-dot`. This is exactly
the path convention the `event-modeling` skill's `slice` phase writes to, and that
`em catalog` looks for (see below).

**Slice status colors.** Every slice's title cell is colored by its slice doc's status
(`slices/<kebab-slug>.md`, same doc `em catalog` reads — see below), whenever one exists next
to the `.em` file. Status comes from the doc's leading YAML frontmatter (`status: ...`) —
the canonical dialect — or, for docs written before frontmatter existed, a legacy
`- **Status:** ...` bullet line; frontmatter wins if a doc somehow has both:

| Status | Color |
|---|---|
| `reviewed` | blue |
| `ready-to-implement` | amber |
| `implemented` | green |
| `draft`, no doc, or an unrecognized value | default gray (unchanged) |

A "Slice Status" legend is appended below the diagram whenever at least one slice resolves to
a recognized status. This is on by default and non-breaking: a model with no `slices/` docs
at all renders exactly as before. Matching is case-insensitive and free-text otherwise — like
`em catalog`, `em render` doesn't validate the Status value, it just doesn't color slices it
doesn't recognize.

See [slice-doc-schema.md](slice-doc-schema.md) for the complete frontmatter schema, including
`version` and the lineage keys (`split-from`/`merged-from`/`superseded-by`) — neither affects
header coloring.

## `em watch <file>`

Renders once, then re-renders on every save — of the `.em` file, or of any of its slices'
`slices/*.md` slice docs (so flipping a frontmatter `status:` value, or a legacy
`- **Status:** ...` line, live-updates header colors without touching the model). Saves with
validation errors are skipped (the errors print; the previous render stays on disk). Ctrl-C to
stop.

| Flag | Effect |
|---|---|
| `-o, --out <path>` | Output path; the extension picks the format |
| `-T, --format <fmt>` | Output format; takes precedence over the `-o` extension |
| `--keep-empty-lanes` | Keep the API lane even when no slice uses it |
| `--hide-updates-from` | Leave [`updates from`](dsl.md#updates-from) links out of the picture (they are drawn dashed by default since 1.25.0); the "Kept current by" legend still lists them. In a storyline render it also leaves out the stub and legend section of a view fed from outside the storyline (GH #625). Gives the picture em 1.21.0 to 1.24.0 drew, byte for byte |
| `--serve` | Serve a live browser viewer with instant push-reload |
| `--port <n>` | Port for `--serve` (default 5173; falls forward if taken) |
| `--storyline <name>` | (GH #309, deferred from #277) Open the live view inside one storyline's subset — requires `--serve` |

With `--serve`, `em` starts a loopback HTTP server on the output directory and prints a URL
like `http://localhost:5173/?svg=model.svg` — or, when the model declares storylines, the
storyline canvas at `http://localhost:5173/map` (see below). After each successful re-render it pushes a
reload over Server-Sent Events, so the browser updates the moment you save, with no polling
and no flicker. The server serves the directory the SVG is written to, which is what keeps
`note` links inside the SVG clickable. The viewer navigates like a map — drag to pan,
scroll/pinch to zoom, **Fit** to reset — and never goes blank: a save that fails to render
(or a load that breaks mid-transfer) keeps the last good diagram on screen behind an error
banner, and the viewer retries on its own until a render succeeds.

The served viewer's header also carries **Review mode** — a slice-by-slice storyboard
walkthrough for stakeholder sessions: Prev/Next (or the arrow keys) steps through slices in
declaration order, panning/zooming each into view with everything else dimmed. Issues added
to the `.em` mid-session arrive over the same SSE push without leaving review mode; the
event-modeling skill's `review` phase ([ai-workflow.md](ai-workflow.md)) runs a facilitated
session on top of it.

**The live canvas (GH #422).** When the model declares storylines, the live session opens on
the **storyline canvas** — the same page `em render --map` writes (every storyline's own
diagram in a draggable frame, the flow between storylines drawn between frames), served live at
`/map` and rebuilt on every save: the page reloads itself after each successful render, and
frame positions and the camera carry over (they live in the browser). A save that fails to
render shows the error in the canvas's bar and leaves the frames on screen. Each frame's
**open ›** drills into that storyline: the viewer on the storyline's own subset (its slices in
order, nothing from outside it, and a stub on each view fed from outside it, as `em render
--storyline` draws), where **Review mode** walks
exactly that storyline's slices and a **‹ Storylines** breadcrumb in the header returns to the
canvas. The full timeline is never the landing page of a storyline model; it stays one picker
entry (or `?svg=<model>.svg`) away. The canvas is served from memory, not written beside the
model — `em render --map` is the on-disk page. A model without storylines opens on the timeline
as before, and `/map` answers 404.

**Storyline filter (GH #309, deferred from #277).** `--storyline <name>` opens the session
inside that storyline's subset instead of on the canvas — the storyline's own slices, in order,
nothing from outside it — and Review mode steps through exactly those slices. The name is
validated on every rebuild the same way `em render --storyline` validates it: an unknown name
errors, listing the declared storylines, without killing the watcher.

Independent of `--storyline`, whenever the model declares any storylines the viewer's header
grows a **storyline picker** (a dropdown next to Review mode) listing "Full model" plus every
declared storyline — `em watch --serve` writes all of them side by side on every build, so
picking one is a plain navigation to the same page with a new `?svg=`, no restart needed.
`--storyline <name>` just picks which one loads first; the picker (and the breadcrumb back to
the canvas) works the same with or without it.

## `em validate <file>`

Runs every rule in [validation.md](validation.md) and prints the diagnostics. Exits
non-zero if there are errors; exits zero on warnings or a clean model, printing
`ok — no issues` when there is nothing to report. Useful in CI to keep a committed model
honest. Takes exactly one file — passing more (`em validate a.em b.em`) errors out rather
than silently checking only the first one (MIL-123).

Most always-on rules are a pure function of the `.em` source; a handful are fs-aware, reading
alongside the model (the opt-in `--slice-ready` gate below reads the slice doc too, by design):
lineage-ref resolution (MIL-84, `split-from`/`merged-from`/`superseded-by` refs against the
current tree — see [validation.md#lineage](validation.md#lineage)), frontmatter coherence
(MIL-85, a slice doc whose `status: implemented` has no `implementedIn` link — see
[validation.md#frontmatter-coherence](validation.md#frontmatter-coherence) for exactly what's
checked, and, just as deliberately, what's never flagged — a re-ratified slice's stale
`implementedIn` is expected, not incoherent), note-binding mismatches (MIL-126), doc↔model
consistency (MIL-124), orphaned slice docs (MIL-183), model-version staleness (MIL-218,
`model-versions/*.json` against the current model content/slice-version vector — see
[validation.md#model-version-stale](validation.md#model-version-stale); silent when no manifest
exists at all), and the code map (GH #527, `code-map.yaml` beside the model against the model
and the `repos:` of the governing `system.yaml` — see
[validation.md#code-map](validation.md#code-map); silent when the model has no code map).

| Flag | Effect |
|---|---|
| `--list-issues` | Print only the open `issue "text"` diagnostics (slice, element, line, text) instead of the full diagnostic list |
| `--list-divergences` | Print only the `divergence "text"` annotations (slice, element, line, text) — for auditing, never affects the exit code |
| `--list-public` | Print only events and views marked `public` (slice, kind, name, line) — an integration-surface audit, never affects the exit code. A `public` view with no `ui`/reaction reading it anywhere in this model gets a "(no in-model reader)" note (MIL-215) — an audit hint, not a warning: a genuinely cross-model `public` view's reader lives in another model, which `em validate` can't see (`em system <manifest>` checks that claim). |
| `--fail-on-issues` | Exit non-zero if the model has any open issues (opt-in — issues are warnings and don't block by default) |
| `--check-signed-bodies` | (GH #257) Opt-in: compare every slice doc that records a `ratifiedHash:` — any status, `implemented` included — to its body; a mismatch is `slice-body-changed-since-ratification` (error, [validation.md](validation.md#signed-bodies)). Joins the normal diagnostic list, so `--json` and the exit code see it like any other finding |
| `--shape` | (GH #282) Run only the advisory **shape-family** lints and print a table (rule, count, first ref, docs anchor) — see [`--shape`](#--shape-gh-282). Exit 0 always; cannot be combined with `--slice-ready`, `--list-*`, `--fail-on-issues` or `--check-signed-bodies`. A finding accepted in the Decisions log is listed apart and not counted (GH #595) |
| `--waive-file <path>` | With `--shape` only: a baseline file (`#` comments, missing file = no waivers; lines are `<rule-code> <slice-key>`, or a bare `<slice-key>` that waives **all** shape rules on it) whose shape findings are listed as waived and not counted |
| `--slice-ready <key>` | Readiness gate for one slice ([slice key](#slice-keys)) — see below. Takes priority over `--list-*`/`--fail-on-issues` if combined. |
| `--strict` | (GH #293) Promote advisory lints (rules marked advisory in [validation.md](validation.md#scenario-quality), today the scenario-quality warnings) to errors. Plain `em validate` exits non-zero on them; with `--slice-ready` they block readiness. Without `--strict` an advisory lint never gates `--slice-ready`. Refused together with `--shape` (shape findings never gate) |
| `--json` | Print a JSON document instead of text — see below. Composes with every flag above; exit codes are unchanged in every case. |

```bash
em validate model.em                          # full diagnostics; exits non-zero only on errors
em validate model.em --list-issues             # just the open `issue` clauses, for a quick sweep
em validate model.em --list-divergences        # just the accepted `divergence` clauses, for an audit
em validate model.em --list-public             # just the events and views marked `public`, for an audit
em validate model.em --fail-on-issues          # CI gate: fail while any issue remains open
em validate model.em --slice-ready checkout    # is "checkout" safe to hand to an implementer?
em validate model.em --json                    # structured diagnostics — works even with errors
```

### `--json` (MIL-128)

Unlike `em export`, `em validate --json` runs on a model **with errors** — that's the point: it's
the only structured-diagnostics surface open precisely when the model is broken. Diagnostics are
still printed to stderr as usual (text mode's human-readable lines); stdout carries exactly one
JSON document, and the exit code is identical to text mode in every case. `--json` composes with
`--slice-ready`/`--list-*`, changing that mode's own output shape rather than adding a fourth one.
Every diagnostic in all three shapes below carries `usageCategory`, sourced from the `RULES`
registry (the same fixed vocabulary [usage-data.md](usage-data.md)'s Categories tables draw
from) — dedupe that field yourself rather than reaching for a separate flag; there isn't one.

**Plain `em validate model.em --json`** (`validateSchemaVersion: "1.1"`):

```json
{
  "validateSchemaVersion": "1.1",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "model.em",
  "ok": false,
  "summary": { "errors": 1, "warnings": 2, "total": 3, "accepted": 1 },
  "diagnostics": [
    { "severity": "error", "code": "view-from-unresolved", "message": "…", "line": 4, "refs": ["checkout/view.…"], "usageCategory": "view references unknown event" }
  ],
  "accepted": [
    { "severity": "warning", "code": "timeline-entity-clustered", "message": "…", "line": 1, "refs": ["create-class", "rename-class"], "usageCategory": "…",
      "accepted": true, "acceptedBy": [ { "line": 12, "date": "2026-10-18", "reason": "one entity, CRUD on purpose" } ] }
  ],
  "acceptedNotes": [
    { "kind": "stale", "line": 13, "text": "2026-10-18: shape-accepted: retry-slice-of set-price — …", "rule": "retry-slice-of", "refs": ["set-price"], "message": "accepted bullet at .event-modeling.md:13 (retry-slice-of set-price) matches no current finding — stale; remove it, or correct its refs" }
  ]
}
```

`ok` mirrors the exit code (`true` exactly when there are no errors — warnings never flip it).
Each diagnostic is `serializeDiagnostic()`'s shape (same as `em export`/`em diff --json`:
`severity`, `code`, `message`, `line`, `refs`) plus `usageCategory`. `refs` are export refs;
invariant-scoped rules (`command-second-intent`) also list the bare `INV-…` ids they concern.

**Accepted findings** (schema `1.1`, GH #595, [validation.md](validation.md#accepted-findings)).
A finding accepted by a `shape-accepted:` / `accepted:` bullet in `.event-modeling.md`
`## Decisions log` is not in `diagnostics` and not counted in `summary.warnings` / `summary.total`.
It is listed in `accepted[]`: the diagnostic's own fields, `accepted: true`, and `acceptedBy`, the
bullet(s) that cover it (`line` in the state file, `date`, `reason`). `summary.accepted` counts
them. `acceptedNotes[]` lists the accepted bullets that did nothing: `kind` is `stale`,
`unknown-rule`, `rule-not-acceptable` or `unparseable`; `line` and `text` are the bullet; `rule`
is the rule it names (`null` when it names none); `refs` the refs it lists; `message` the sentence
printed on stderr after `note: `. Notes never change `ok` or the exit code. With no state file or
no accepted bullet, `accepted` and `acceptedNotes` are `[]` and `summary.accepted` is `0`.

In text mode the accepted findings are printed on stdout after the diagnostics, and a model with
nothing else left still ends with `ok — no issues`:

```
accepted (1, not counted):
  timeline-entity-clustered: create-class, rename-class, retire-class — one entity, CRUD on purpose
ok — no issues
```

**`--slice-ready <key> --json`** (`validateSliceReadySchemaVersion: "1.6"`) — see the
`--slice-ready` section below for what each gate means:

```json
{
  "validateSliceReadySchemaVersion": "1.6",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "model.em",
  "sliceKey": "checkout",
  "gates": { "docBound": true, "frontmatterUsable": true, "statusReady": false, "noUncheckedOpenQuestions": false, "ratified": false, "contractCurrent": true },
  "continuationOf": null,
  "reviewSkipped": null,
  "ready": false,
  "blockedBy": [ "slice-ready-status-not-ready", "slice-ready-open-questions-unchecked" ],
  "diagnostics": [ … ],
  "advisories": [ … ],
  "accepted": [ … ],
  "acceptedNotes": [ … ]
}
```

`gates` names each of the 6 conditions individually, replacing both the scraped warning prose
and the two hand-parsed English sentences ("is ready-to-implement" / "is NOT ready-to-implement").
It's `null` when `sliceKey` matches no slice in the model (the unknown-key error case — nothing
to gate; check `diagnostics` for `slice-ready-unknown-slice` instead). A gate not reached because
an earlier one failed (e.g. `statusReady` when the doc itself isn't bound) reports `false`, not
`null`. `ready` is the same predicate driving the exit code. It is the named gates, plus every
error-severity diagnostic scoped to the slice, plus a short list of readiness checks that em emits
at warning severity (GH #332; a contract clarification, no schema change). A warning whose code is
in this list blocks; any other warning never does. The list can grow between releases without a
schema change (`view-no-source` joined it in 1.25.0, GH #591), so read `blockedBy`, not the list:

- `slice-ready-no-doc-bound`, `slice-ready-status-not-ready`, `slice-ready-open-questions-unchecked`: the gates themselves.
- `binding-missing-file`, `frontmatter-invalid`: the `frontmatterUsable` gate.
- `both-ends-of-a-flow/*`: a dangling slice is not a complete pattern.
- `fields-completeness/event-field-no-source`: the `assigned` marker contract (MIL-148).
- `invariants/public-command-without-invariants`: the API-first readiness requirement ([process.md](process.md)).
- `view-no-source`: a read slice needs an event feeding its view (GH #591).

`ready` can therefore be `false` with all 6 named gates true, e.g. on a `both-ends-of-a-flow/*`
warning on one of the slice's own elements — by design: an event the slice records that no read
model reads is a modeling gap, and the slice is not built until it is closed. **`blockedBy`**
(top-level, added in schema `1.5`, GH #377) names why: the distinct codes of the `diagnostics`
that flipped `ready` — every error-severity one plus the warnings on the list above — in
first-appearance order, `[]` exactly when `ready` is `true`. Read it instead of intersecting
`diagnostics[].code` with the list by hand; the text mode prints the same codes after `is NOT
ready-to-implement — blocked by:`. Every other warning (`command-repeated-across-slices`,
`timeline-entity-clustered`, `fields-completeness/view-field-no-source`, `open-issue`,
`doc-model-*`, `note-binding-*`, shape lints, ...) stays in `diagnostics`, never appears in
`blockedBy`, and never flips `ready` or the exit code. `--strict` promotes advisory rules only
(see `advisories`); it is not a way to make other warnings gate.

**`accepted`** and **`acceptedNotes`** (top-level, added in schema `1.6`, GH #595) have the shape
they have in the plain document above. `accepted` lists the findings concerning this slice that a
`shape-accepted:` / `accepted:` bullet accepts ([validation.md](validation.md#accepted-findings));
they are not in `diagnostics` or `advisories`, never appear in `blockedBy` and never flip `ready`.
`acceptedNotes` lists only the notes of bullets that list a ref under this slice. Text mode prints
the same `accepted (N, not counted):` block before the verdict line. Two rules on the gating list
above can be accepted (GH #591): `view-no-source` and `both-ends-of-a-flow/event-unread`. Accepting
such a finding removes it from `diagnostics` and `blockedBy`, so the slice can become `ready`. For
every other rule an accepted finding changes what is listed, never the verdict.

`gates.ratified` (added in schema `1.2`, MIL-259) is `true` when the doc carries a non-empty
`ratifiedBy:`. It is informational like the other gates: the blocking verdict is the
`slice-ready-not-ratified` error in `diagnostics`.

`advisories` (top-level, added in schema `1.4`, GH #293) lists the diagnostics of *advisory* rules
(`RuleDef.advisory`: the scenario-quality warnings) that concern this slice. They are shown but
never affect `ready`, the exit code, `em engagement plan` or the MCP `slice_ready` tool. With
`--strict` they are promoted to errors, move into `diagnostics`, and `ready` is `false`;
`advisories` is then empty.

`reviewSkipped` (top-level, added in schema `1.3`, GH #260) is the status
`em slice ratify --skip-review` ratified the doc from when that bypass is what let the
ratification through (the doc's `reviewSkipped:` key), else `null` — a reviewed ratification, a
doc ratified before 1.17.0, an unusable doc, or an unknown slice. Not a gate and never changes
`ready`: a host CI job decides whether an unreviewed ratification passes, and now can.

`gates.contractCurrent` (MIL-238, under the same schema `1.2` — added in the same release) is
`true` when the slice touches no `public` element, or when the model's
`contracts/<model key>.tsp` exists and equals what `em api generate` would write now. It is
computed from the model, not the doc, so it is reported truthfully even when the doc is unusable.
The blocking verdict is the `slice-ready-contract-stale` error in `diagnostics`.

`continuationOf` (added in schema `1.1`, MIL-208) is non-null when `sliceKey` names a
continuation slice (an again-view-only slice with no legacy doc of its own) — the originating
slice's export key. `gates` themselves already resolve straight through to the originating
slice's own doc/status (the same doc join `em export` uses) — this field only explains why; the
text report prints a `(continuation of "<originating-key>")` line alongside the ready/not-ready
verdict in that case.

**`--list-issues`/`--list-divergences`/`--list-public --json`** (`validateListSchemaVersion:
"1.1"`) — each flag independently gates its own marker kind, same as text mode; passing more than
one merges their markers into the same array:

```json
{
  "validateListSchemaVersion": "1.1",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "model.em",
  "markers": [
    { "markerKind": "issue", "sliceKey": "checkout", "sliceName": "Checkout", "elementRef": "checkout/command.place-order", "elementKind": "command", "elementName": "Place Order", "text": "who validates the discount code?", "noInModelReader": null, "line": 2 }
  ],
  "diagnostics": [ … ]
}
```

`elementRef` is the same export-stable ref `em export`/`em diff` use. `text` is the `issue`/
`divergence` annotation's own text; `null` for a `public` marker, which carries no text.
`noInModelReader` (MIL-215, schema 1.1) is the `--list-public` audit note for a `public` `view`
marker — `true` when no `ui`/reaction reads any instance of the logical view anywhere in this
model, `false` when one does; `null` for an `event` marker or any `issue`/`divergence` marker.
`diagnostics` is the same errors-only list text mode still prints — a genuine error still fails
the run regardless of which `--list-*` flag was passed.

### `--shape` (GH #282)

`em validate <file> --shape` runs only the rules whose registry entry carries `family: "shape"` (the
advisory storyline-shape lints: `timeline-entity-clustered`, `slice-outside-storyline`, and every shape
lint that registers the field later — nothing in the command names a rule). It prints one row per rule,
zero-count rules included:

```
rule                        count  first ref     docs
timeline-entity-clustered   1      create-class  docs/validation.md#shape
slice-outside-storyline     0      -             docs/validation.md#storylines
```

It is **advisory: the exit code is 0 whatever it finds** (the design skill's exit gate reads the output,
see [validation.md#the-shape-exit-gate](validation.md#the-shape-exit-gate)). `--json` prints
`shapeSchemaVersion` **`1.1`**:

```
{ shapeSchemaVersion, generator, file, clean, modelErrors,
  summary: { findings, waived, accepted, rules }, staleWaivers: [line],
  acceptedNotes: [{ kind, line, text, rule, refs, message }],
  rules: [{ code, title, docAnchor, count,
            findings: [{ message, line, refs }],                // counted
            waived:   [{ message, line, refs, accepted }],      // excused by --waive-file, never counted
            accepted: [{ message, line, refs, accepted: true,   // accepted in the Decisions log, never counted
                         acceptedBy: [{ line, date, reason }] }] }] }
```

**Accepted findings** (schema `1.1`, GH #595). The command reads the `shape-accepted:` /
`accepted:` bullets of `.event-modeling.md` `## Decisions log` beside the model
([validation.md](validation.md#accepted-findings)). An accepted finding is not in the rule's
`findings` or `count` and does not make `clean` false; it is under the rule's `accepted`, and
`summary.accepted` totals them. The text table counts it out and lists it below:

```
accepted (1, not counted):
  timeline-entity-clustered: create-class, rename-class, retire-class — one entity, CRUD on purpose

ok — no shape findings
```

A finding that a waive file excuses stays under `waived` whether or not a bullet accepts it; its
`accepted` field says which (`true`: a bullet covers it too). Neither the waiver nor the bullet is
then stale. `acceptedNotes` lists the accepted bullets that did nothing (stale, unknown rule, a rule
that cannot be accepted, unparseable); each is also a `note:` line on stderr. Notes change nothing
else.

`clean` is `summary.findings === 0`; `modelErrors` counts error diagnostics elsewhere in the model (the
shape view is incomplete while it is non-zero). `--waive-file <path>` baselines an estate: a finding is
waived when it has refs and **every** ref lies under a slice key the rule's waiver names (the key or `<key>/…`); a rule-scoped line never waives another rule. Lines that excuse nothing (stale key, unknown rule code) are noted on stderr and listed in `staleWaivers`. The MCP `validate` tool accepts `shape: true` (and
`waiveFile`) and returns the same document. Once the `advisory` flag of #316 lands, advisory shape rules
are listed here the same way and never gate.

### `--slice-ready <key>` (MIL-87)

The handoff gate: is this one slice safe to hand to an implementer? Native `em` form of the
check that used to live only in em-sdd-bridge's `assertReadyToImplement` — useful for any
toolchain that reads slice docs directly rather than routing through the bridge. Exits non-zero
unless **all** of the following hold, printing which ones don't and why
(see [validation.md#slice-readiness](validation.md#slice-readiness) for the full code list):

- the slice has a doc bound via `note "slices/<key>.md"` on one of its elements (same
  note-binding gate `em export`'s doc join uses, MIL-91) and the doc's frontmatter is usable
- the doc's `status` is `ready-to-implement`
- the doc carries a recorded sign-off for its current version (`ratifiedBy:` — written by `em slice
  ratify --by <name>`); `em slice reratify` clears it, so a reratified doc is not ready again until
  it is re-signed (MIL-259). Docs ratified before sign-offs were recorded are covered by the
  `ratified-signoff` step of `em upgrade`
- every `## Open Questions` checkbox in the doc is checked (`- [x]`, none left `- [ ]`)
- **API-first (MIL-238):** when the slice is *public-touching* — it owns at least one `public`
  command, event or view — the model's contract `<model dir>/contracts/<model key>.tsp` exists
  and its text equals what `em api generate` would write from the current model (a plain text
  comparison; the contract header carries no source hash, so an internal-only edit never makes
  it stale). Otherwise `slice-ready-contract-stale` (error) names the contract and the command
  to run:
  `slice "<key>" touches the public surface but the contract <path> is <missing|stale> — run: em api generate <model>`
  (`<path>` and `<model>` are built from the model path as you passed it). Slices with no
  `public` element are unaffected
- no version/status/link incoherence is flagged for the slice (folds in the frontmatter-
  coherence check, MIL-85, for free — see [validation.md#frontmatter-coherence](validation.md#frontmatter-coherence))
- **strict mode, `--require-ratified-hash` (GH #256, 1.17.0):** the doc also records a
  `ratifiedHash:`. The body-changed check above can only run when a hash exists, so by default
  a `ready-to-implement` doc whose frontmatter was hand-edited to carry `ratifiedBy`/`ratifiedOn`
  and no hash passes with no integrity check at all — and a host CI gate that only tests those
  two keys for presence has the same hole. With the flag such a doc gets
  `slice-ready-missing-ratified-hash` (error) and `ready: false` in `--json`; `gates` gain no
  boolean (the verdict is the diagnostic, like `slice-ready-not-ratified`). Off by default so
  docs ratified before 1.15 — and sign-offs grandfathered by `em upgrade`'s `ratified-signoff`
  step — keep passing; turn it on once those are re-ratified. The flag is refused without
  `--slice-ready`. The MCP `slice_ready` tool takes the same switch as `requireRatifiedHash`.
  `em engagement plan` runs the default verdict.
- **ratifier roster, `--roster <path>` (GH #259, 1.18.0):** (one `ready-to-implement` slice, ratifier
  only - `em roster check` is the whole-model gate; the `grandfathered ...` placeholder is exempt) when an opt-in
  roster ([`em-policy.yaml`](slice-doc-schema.md#who-may-ratify) lists, or a legacy `ratifiers.yaml`) exists (the nearest one above the model,
  or the given path), a `ready-to-implement` doc whose `ratifiedBy` is not permitted for the
  slice's context gets `ratified-by-not-in-roster` (error, `refs: [<slice key>]`, in `--json`
  `diagnostics`) and `ready: false` — this is what catches a hand-edited frontmatter that
  `em slice ratify`'s own refusal never saw. A schema-invalid roster is a `roster-invalid` error
  on the slice. No roster file (the normal state; the git host decides who may approve): nothing changes. `gates` gain no boolean. The flag is refused
  without `--slice-ready`; the MCP `slice_ready` tool takes it as `roster`.

```bash
$ em validate model.em --slice-ready checkout
  warn :12 slice "checkout" is status: draft, not ready-to-implement
  warn :12 slice "checkout" has 1 of 2 Open Question(s) unchecked
slice "checkout" is NOT ready-to-implement
$ echo $?
1
```

## `em export <file>`

Exports a versioned JSON snapshot of the normalized model — the machine-readable counterpart
to `em render`'s picture. Same validation as every other command: `em export` refuses (exits
non-zero, prints the diagnostics) when the model has errors; warnings never block and are
included in the output's `diagnostics` array instead. Writes pretty-printed JSON to stdout by
default (pipe-friendly); `-o` writes a file.

| Flag | Effect |
|---|---|
| `-o, --out <path>` | Write to a file instead of stdout |
| `--slice <key>` | Export only this slice's object instead of the whole model ([slice key](#slice-keys)) — see below (MIL-128) |
| `--doc-json` | Emit the **structured slice-doc export** (its own schema version) instead of the model snapshot — see below (GH #401) |
| `--include-html` | With `--doc-json`, include each slice doc's rendered HTML body (excluded by default) |

```bash
em export model.em                    # pretty JSON on stdout
em export model.em -o model.json      # write to a file
em export model.em --slice checkout   # just the "checkout" slice's object
em export model.em --doc-json         # the parsed slice-doc structure, as data
```

### `--slice <key>` (MIL-128)

Exports one slice's object (`pattern`/`fields`/`doc`/…, the exact same shape as that slice's
entry in the full document's `model.slices`) instead of building the whole model. Written for an
implementing agent working one ratified slice at a time: piping the entire export just to read
one `slice.doc` is unnecessary I/O, and — more importantly — the whole-model error guard
shouldn't block a slice that's fine just because some *other*, unrelated slice in a large,
still-WIP model has an error. So the guard is scoped differently here: `--slice` refuses only
when an error concerns the **named slice itself** (a bare slice-key ref, or an element ref
prefixed `<key>/` — the same scoping `--slice-ready` uses); an error anywhere else in the model
is printed to stderr as usual but never blocks. A full, unscoped `em export` still refuses on
*any* error in the model, unchanged.

```json
{
  "schemaVersion": "1.14",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "source": { "path": "model.em", "sha256": "…" },
  "modelKey": "order-fulfilment",
  "sliceKey": "checkout",
  "slice": { "key": "checkout", "name": "Checkout", "pattern": "state-change", "doc": { … }, "elements": [ … ], … },
  "diagnostics": [ … ]
}
```

`schemaVersion` is the same `1.14` the full export uses — `slice` is byte-for-byte the same shape
as `model.slices[i]` there, so there's no separate schema to track for it. `diagnostics` is
scoped to this slice's own refs only (same predicate as the refusal check above), not the whole
model's. An unknown `--slice` key is a CLI usage error (non-zero exit, no JSON printed).

### `--doc-json` (GH #401)

A **separate export surface** for renderers (em-portal, the #396 doc-site layer, section-aware
rendering in `em catalog`) that want the slice *docs'* structure without re-reading and
re-parsing `slices/*.md` themselves. It serialises the parse em already does — nothing new is
re-parsed ad hoc. Whole model only; it does not combine with `--slice` (that is a usage error).
Refuses on errors, same gate as a full export.

It carries its **own schema version**, `schemaVersion: "1.2"` (the `DOC_EXPORT_SCHEMA_VERSION`
constant), independent of the model export's `schemaVersion` above: the doc-structure shape
evolves on its own cadence, and a plain `em export` stays byte-for-byte unchanged. The authored
markdown body still never appears in a plain export; here the rendered HTML is opt-in via
`--include-html` (the existing `marked` path).

```json
{
  "schemaVersion": "1.2",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "source": { "path": "model.em", "sha256": "…" },
  "model": {
    "name": "Shop",
    "key": "shop",
    "invariants": [
      { "id": "INV-CHK-1", "owningSlice": "checkout", "source": "model", "referencingSlices": ["cancel"] }
    ],
    "slices": [
      {
        "key": "checkout",
        "name": "Checkout",
        "pattern": "state-change",
        "frontmatter": { "found": true, "status": "ready-to-implement", "version": 2, "driftSignal": "…", "…": "…" },
        "fields": [
          { "element": "Submit Order", "kind": "command", "fields": [ { "name": "total", "type": "decimal", "notes": "yes · —" } ] }
        ],
        "invariants": [ { "id": "INV-CHK-1", "text": "the order total must be positive", "source": "model" } ],
        "scenarios": [ { "title": "Happy path", "given": [ "…" ], "when": [ "…" ], "then": [ "…" ] } ],
        "errorFlows": [ "Submitting the same basket twice records one order." ],
        "openQuestions": [ { "text": "Should tax be included?", "checked": false, "deferredToVersion": null } ],
        "sections": [ { "heading": "Intent", "class": "prose", "changed": false }, { "heading": "Scenarios (Given / When / Then)", "class": "behaviour", "changed": true } ]
      }
    ]
  },
  "diagnostics": [ … ]
}
```

- `model.invariants` — the model-level **invariant catalog**: each declared `INV-*` id, the slice
  that declares it (`owningSlice`, with `source` saying how — see `invariants` below), and every
  OTHER slice whose doc body mentions it (`referencingSlices`, using the same `INV-*` token
  grammar `em coverage` reads), in declaration order.
- `frontmatter` — the same doc-join object the model export's `slice.doc` carries (status, version,
  `driftSignal`, the review/ratification/shipped/conformed keys, scenarios, …); see the schema
  summary above.
- `fields` — the generated field tables (`em slice sync`'s regions) read back as data, grouped by
  element: `element` (its display name), `kind`, and `fields` of `{ name, type, notes }` where
  `notes` is the table's trailing column(s) (Required+Rules for a command, Source/Notes for an
  event or view) joined with `·`, verbatim. An alternatives event (`event A | B` / `oneof`,
  GH #278) yields one group per alternative, each under its own element name; so does an all-of
  group (`event A & B` / `allof`, GH #596), one group per event.
- `invariants` — the slice's declared invariants, `{ id, text, source }` (`text` `null` when the
  declaration gives no rule text), deduped by id in declaration order. `source: "model"` for a
  model `invariant` line (canonical); `source: "doc"` for the doc's own `**INV-X:**` declaring
  label, the fallback for ids the model does not declare — the same model-first precedence
  `em coverage`/`em query invariant` apply, so a 1.13-style estate with doc-only invariants still
  exports them. A doc label restating a model-declared id is never a second entry.
- `scenarios` — the authored `### Scenario:` Given/When/Then blocks (the same `parseScenarios`
  `slice.doc.scenarios` uses).
- `errorFlows` — the top-level bullets under the doc's `## Alternate & Error Flows` section, in
  document order; a soft-wrapped bullet's indented continuation lines are joined into its text
  with single spaces.
- `openQuestions` — each `## Open Questions` item as `{ text, checked, deferredToVersion }` —
  `deferredToVersion` is the `v<n>` an `em slice defer` `deferred to v<n>` marker names, else
  `null`; wrapped items join their continuation lines the same way `errorFlows` does.
- `sections` (schema `1.1`, GH #487) — the doc's authored `##` sections as `{ heading, class,
  changed }`, in document order (a synthetic `Consumed by` section last — the `- **Consumed by:**`
  bullets lifted out of the view section — plus, after the current ones, any section recorded at
  sign-off and since deleted). `class` is `prose` (`Intent`, `Trigger & Actor`, `Dependencies & Read
  Models Affected`, `Consumed by`) or `behaviour` (everything else, any unrecognised heading
  included); since 1.23.0 (GH #493) the prose list is `amendment.prose-sections` from the project's
  [`em-policy.yaml`](policy.md) when it declares one, else that default. `changed` is whether the section's text differs from the hash `em slice ratify`
  recorded in `ratifiedSections:` (same exclusions as `ratifiedHash`: generated regions and Open
  Questions deferrals); `null` for every section when the doc records none — ratified before
  1.23.0 and not yet stamped by `em upgrade`'s `ratified-sections` step. `null` (the whole field)
  when no usable doc is bound. The model export (`em export`) is unchanged.
- `amendedBy`, `amendedOn` (schema `1.2`, GH #488) — the doc's frontmatter `amendedBy:`/`amendedOn:`, the latest
  in-place prose amendment (`em slice amend`); `null` each when never amended or no usable doc is bound.
  Exposed here only — the model export's `slice.doc` does not carry them.
- `html` — present on each slice only with `--include-html` (the rendered doc body, `null` when no
  usable doc is bound).

Two caveats worth knowing as a consumer:

- `frontmatter` reuses the model export's `SliceDocExport` shape verbatim (one source of truth with
  `slice.doc` there), so its **fields track the export `schemaVersion`** (currently `1.19`) while
  the doc-json's own sections track `DOC_EXPORT_SCHEMA_VERSION` — a consumer reading both watches
  two version numbers.
- `scenarios` carries only the strict `### Scenario:` grammar blocks (`parseScenarios`) — a
  pre-1.17 free-prose scenario style exports as `[]`, exactly as `slice.doc.scenarios` reports
  `null` for it in the model export.

**Determinism.** The same source text always exports to byte-identical JSON: no timestamps,
no git data, no absolute paths, no environment-derived values. `source.sha256` is a hash of
the source text, so a consumer can tell whether an export is stale without re-running `em`.

**Schema summary** (`schemaVersion: "1.14"`):

- `generator` — `{ name, version }` of the tool that produced the export.
- `source` — `{ path, sha256 }`; `path` is exactly what was passed on the command line. (This is
  the *document's* provenance — the `.em` file itself. Not to be confused with a slice's own
  `source`, below: same key name, different scope and shape.)
- `model` — `name`, `key`, `owner`, `namespace`, `api`, `personas`, `contexts`, `hasAutomation`, `version`, `types`, `scalars`, `enums`, `slices`, `arrows`, `edges`.
  - `namespace` (added in schema `1.24`, GH #611) is the header's
    [`namespace "Name"` clause](dsl.md#model-namespace) as written: the TypeSpec namespace of the
    generated contract, one name, dots allowed (`"OperationsApi"`, `"Acme.Operations"`). `null`
    when the header has no clause; the contract's namespace is then `name` in PascalCase. Always
    present.
  - `api` (added in schema `1.24`, GH #612) is the header's
    [`api per-resource` clause](dsl.md#one-interface-per-resource): `"per-resource"`, or `null`
    when the header has no clause (the contract then keeps `interface Commands` and
    `interface Views`). Always present. In the same schema every element gains `resource`: a
    view's `resource <Context>` clause as written, `null` on a view without one and on every
    other kind. The export carries what the model says; the resolved resource of each public
    command and view is in [`em api surface`](#em-api-surface).
  - `scalars` (added in schema `1.21`, GH #477) is the model's declared `scalar Name: base`
    identity-alias declarations, in document order: `{ ref, name, base, line }` — `ref` is
    `scalars/<slug(name)>` (its own namespace, never `types/…`), `base` the matched public
    scalar table key, normalized lowercase. See [dsl.md](dsl.md#identity-scalars).
  - `enums` (added in schema `1.21`, GH #478, same release bump as `scalars` above) is the
    model's declared `enum Name { member, … }` declarations, in document order: `{ ref, name,
    members, line }` — `ref` is `enums/<slug(name)>` (its own namespace), `members` the raw
    (unquoted) member strings, in declaration order. See [dsl.md](dsl.md#enums).
  - `storylines[].file` (added in schema `1.20`, GH #421) is the storyline model file holding the storyline's
    slices, posix and relative to the root's directory; `null` for an inline block.
  - `storylines` (added in schema `1.19`, GH #277) is the model's `storyline` blocks in document
    order: `{ name, source, after, sliceKeys }` — `source`/`after` are `null` when the block gives
    none, `sliceKeys` the member slices' export keys in order. Every slice also carries
    `storyline` (`string | null`, the block it is declared in).
  - Each element carries `updatesFrom` (added in schema `1.20`): on a view, the `{ name, ref }[]`
    subset of `from` declared with `updates from` (events that keep rows current or remove them,
    never drawn as arrows); `from` keeps the full source list. `null` on every other element and
    on a view without the clause. See [dsl.md](dsl.md#updates-from).
  - `storylineEdges` (added in schema `1.20`) is the storyline map: `{ from, to, kind, elements }[]`
    where `kind` is `"after"` (a declared `after`, `elements` empty) or `"reads"` (elements of
    storyline `from` feeding storyline `to`, each `{ name, ref }`), `after` edges first, then reads
    sorted by `(from, to)`. Empty for a model without storylines. `em render --map` draws it.
  - Each element carries `alternativeGroup` (added in schema `1.19`, GH #278): for the events of
    one `event A | B @Ctx` line or one `oneof { … }` block, the ref of the group's first alternative (equal on every
    alternative, so group by value); `null` on every other element. `model.edges` is unchanged —
    the command has one edge to each alternative.
  - Each element carries `allOfGroup` (added in schema `1.24`, GH #596): for the events of one
    [`event A & B @Ctx` line or one `allof { … }` block](dsl.md#all-of-events--event-a--b-context),
    the ref of the group's first event (equal on every event of the group, so group by value);
    `null` on every other element. The slice's command records every event of the group, where
    `alternativeGroup` says it records one of them; an event never carries both. `model.edges`
    is unchanged — the command has one edge to each event. Always present.
  - `key` (added in schema `1.10`, MIL-193) is the model's own key in em's one cross-model
    addressing scheme — see **Model-qualified refs** below for how it's derived and used. The
    `--slice` envelope carries the same value as top-level `modelKey`.
  - `version` (added in schema `1.14`, MIL-218) — `{ design: N|null, certified: { version, at,
    on } | null }`, read straight from `model-versions/*.json` beside the `.em` file (never
    from the model's own content — a design version is a human-bumped fact). `design` is the
    highest bumped version, `null` if `em model version bump` has never run here. `certified`
    names the most recently CERTIFIED design version (which need not equal `design` itself — a
    later bump can outrun certification), `null` if nothing has ever been certified. See
    [model-versions.md](model-versions.md).
  - `types` (added in schema `1.3`) lists every declared named type (see
    [dsl.md](dsl.md#named-types)), independent of the slice timeline. Each has a stable `ref`
    (`types/<slug(name)>`, suffixed `~2`, `~3`, … — plus a warning diagnostic — on a name
    collision), `name`, `line`, and `fields` in declaration order.
  - Each **slice** has a stable `key` (`slug(name)`, with a `~2`, `~3`, … suffix — and a
    warning diagnostic — if two slices share a name), plus `name`, `index`, `line`, `source`
    (the slice's `source "url"` clause — a link to the ticket/conversation it traces back to,
    or `null` if absent), `elements`, `pattern`, and `doc` (the latter two added in schema
    `1.4`, MIL-91):
    - `pattern` — `state-change` | `state-view` | `automation` | `translation` | `unclassified`,
      derived from the slice's element kinds (see [patterns.md](patterns.md)) — the same
      classification `em catalog` already shows, not the doc's own authored `pattern:`
      frontmatter value (that stays informational-only, unread by any command — see
      [slice-doc-schema.md](slice-doc-schema.md)).
    - `doc` — the slice-doc frontmatter join: **frontmatter only, never the markdown body**
      (no `.html`/prose ever appears here). Always a non-null object with a `found: boolean`
      and a `reason` distinguishing three states: `no-doc-bound` (no element in the slice
      carries a `note` clause naming the conventional `slices/<key>.md` path — a normal,
      unremarkable state, never a diagnostic), `binding-missing-file` (a note names that path
      but no file exists there — warns), and `frontmatter-invalid` (the file exists but has no
      frontmatter block, or is missing a required key — warns). `reason` is `null` exactly
      when `found` is `true` and the frontmatter parsed cleanly, at which point `status`,
      `version`, `implementedIn`, `splitFrom`, `mergedFrom`, `supersededBy`, `driftSignal`,
      `reviewedBy`, `reviewedOn`, `ratifiedBy`, `ratifiedOn`, `owner`, `tracking`,
      `conformedVersion`, `conformedAt`, `conformedOn`, `meaningConfirmed`, and
      `contractChange` are populated from it (each `null`/`[]`/`false` otherwise).
      `meaningConfirmed` (boolean) / `contractChange` (string or `null`) (added in schema
      `1.15`, MIL-238) are the API-first sign-off `em slice ratify`/`reratify` record on a
      public-touching slice: `meaningConfirmed: true` frontmatter, and the quoted
      `contractChange:` reason with its quotes stripped. Both always present.
      `driftSignal` (added in schema `1.5`,
      MIL-85; gained `"uncertified"` in schema `1.13`, MIL-214) is `"in-sync"` |
      `"never-implemented"` | `"unpropagated-delta"` | `"implemented-without-link"` |
      `"uncertified"` — the status/implementedIn/conformedVersion coherence classification also
      driving `em validate`'s frontmatter-coherence warning (see
      [validation.md#frontmatter-coherence](validation.md#frontmatter-coherence), which never
      warns on `uncertified` — it's the expected post-ship default until the first conform, same
      treatment `unpropagated-delta` gets); it's paired with `version` from the same doc parse, so
      a consumer reporting drift should always cite both together. `reviewedBy`/`reviewedOn`
      (added in schema `1.11`, MIL-201) are the doc's
      `reviewedBy:`/`reviewedOn:` frontmatter, written only by `em slice review` — both `null`
      when absent (a doc that hasn't reached the review gate, one predating this feature, or one
      reviewed by hand). `ratifiedBy`/`ratifiedOn` (added in schema `1.8`, MIL-165) are the doc's
      `ratifiedBy:`/`ratifiedOn:` frontmatter, written only by `em slice ratify` — both `null`
      when absent (a doc predating this feature, or ratified by hand before it existed). The two
      pairs record the two human gates, in that order — see
      [process.md#the-slice-lifecycle-gates](process.md#the-slice-lifecycle-gates).
      `ratifiedRef`/`ratifiedHash` (added in schema `1.16`, MIL-284) are the ratified content's
      address — the commit whose tree holds the signed body (`null` outside git or before 1.15)
      and `sha256:` over that body — and `shipped` (schema `1.16`) is the record
      `em slice mark-implemented` writes beside the link: `{ version, ratifiedRef, implementedIn,
      on }`, or `null` when the doc carries no `shippedVersion:`. `status`/`implementedIn` are
      unchanged and still carry the lifecycle for every reader in 1.15.
      `amendedBy`/`amendedOn` (added in schema `1.22`, GH #488) are the latest in-place prose
      amendment `em slice amend` recorded — both `null` when the doc was never amended. `sections`
      (schema `1.22`, GH #487) is the doc's authored sections, `{ heading, class, changed }[]`:
      `class` is `prose` or `behaviour` (the project's `amendment.prose-sections`, else em's
      default list) and `changed` says whether the section moved since sign-off (`null` when the
      doc records no section hashes — treat as behaviour); `null` when no usable doc is bound.
      The same values `em export --doc-json` carries.
      `queuedForNext` (added in schema `1.17`, GH #236; re-sourced in 1.17.0, GH #253) is a
      number — the doc's `## Open Questions` items `em slice defer` deferred to a version past
      its `version`, plus any question 1.16's defer still has queued in `.event-modeling.md` for
      `<key>@v<version + 1>`; always present, `0` when none or when no doc was found.
      `reviewSkipped` (added in schema `1.18`, GH #260) is the doc's `reviewSkipped:` — the
      status `em slice ratify --skip-review` ratified from when that bypass is what let the
      ratification through — or `null` (a reviewed ratification, a doc ratified before 1.17.0,
      or no doc).
      `owner`/`tracking` (added in schema `1.9`, MIL-171) are the doc's `owner:`/`tracking:`
      frontmatter — hand-filled, no `em` command writes either — both `null` when absent.
      `tracking` in particular is the exact field `em-tracker-bridge` reads to find the ticket
      mirroring this slice: `em` only stores and displays it, it never talks to a tracker
      itself. `conformedVersion`/`conformedAt`/`conformedOn` (added in schema `1.13`, MIL-214)
      are the doc's `conformedVersion:`/`conformedAt:`/`conformedOn:` frontmatter — the version,
      target-repo revision, and local date a conform sweep last certified this slice, written
      only by `em slice conform` (see [`em slice conform`](#em-slice-conform-file-slice-key---at-rev)
      below) — all three `null` when never certified. Full contract:
      [slice-doc-schema.md](slice-doc-schema.md).
    `continuationOf` and `alsoReads` (added in schema `1.12`, MIL-208) — a `view X again`
    instance is a **continuation** of the slice holding `X`'s first declaration, not a spec
    unit of its own: `continuationOf` is that originating slice's export key, or `null` for an
    ordinary slice (including a continuation slice that still keeps its own legacy doc — see
    [slice-doc-schema.md#continuations](slice-doc-schema.md#continuations)). When
    `continuationOf` is non-null, `doc` above is **byte-identical** to the originating slice's
    own `doc` object — `em export --slice <again-key>` reports the real status while
    `continuationOf` says why. A stacked continuation slice that continues several views exports the FIRST view's origin as `continuationOf`; the other views' origins list this slice in their `alsoReads`. `alsoReads` is `[{ event, atSlice }]` — for the slice holding a
    view's ORIGINATING declaration, the union of events every later `again` instance of that
    view reads via `from`, in timeline order, deduped by `(event, atSlice)`; `[]` for every
    other slice, including an `again` instance's own entry (only the origin carries the union).
    `em export --slice <originating-key>` is therefore the one place that lists every event a
    read model consumes across its whole timeline, without walking each `again` slice's own doc
    by hand.
    Elements appear only inside their slice, not flattened at `model.elements`.
  - Each **element** has a stable `ref` — `<sliceKey>/<kind>.<slug(name)>`, suffixed the same
    way on a same-kind-same-name collision within one slice — plus `kind`, `name`, `line`,
    `fields`, `note`, `issue`, `divergence`, `from`, `persona`, `context`, `again`, `public`,
    `tags`, `renamedFrom`, `logicalRef`, and `loopsTo`. `divergence` (added in schema `1.1`) carries a `divergence "text"`
    annotation — a reasoned, ratified deviation between this element and its implementation;
    `null` when the element carries none. `public` (added in schema `1.2`) is `true` when the
    element (a command, event or view — commands since MIL-237) carries the `public` clause —
    part of the model's published integration surface — and `false` for every other element; see
    [dsl.md](dsl.md#integration-surface). `tags` (added in schema `1.6`, MIL-66) is
    `[{ key, kind, fields, description }] | null` — the event's DCB tag metadata, `null` when
    the element has none (events only in practice; `tag` clauses are a parse error on any other
    kind). `kind` is `"identity"` (from an inline field `tag`, `fields: [fieldName]`,
    `description: null`), `"composite"` (from `tag X from a, b`, `fields` the listed field
    names, `description: null`), or `"external"` (from `tag X external "text"`, `fields: null`,
    `description` the string). Order: inline field identity tags in field order, then
    element-level composite/external clauses in declaration order. See
    [dsl.md](dsl.md#event-tags). `renamedFrom` (added in schema `1.6`, MIL-68) is
    `string[] | null` — the element's own `renamed from "Old1", "Old2"` clause (event/command
    only), most-recent-old-name first; `null` when the element carries none, including every
    element of a kind the clause can't parse on. Codegen/export metadata only: `em diff` does
    not read it and keeps reporting a rename as remove+add. See [dsl.md](dsl.md#renames).
    Fields that don't apply to a given element are emitted as explicit `null` (not omitted),
    so a typed consumer (e.g. Pydantic) doesn't have to sniff for key presence. `from` is
    resolved to both the referenced name and its `ref`. `logicalRef` points at the first
    timeline instance of a `view … again` read model, and (added in schema `1.19`, GH #279) at the
    first declaration of an event recorded again in a later slice with the same name and
    context; `null` for everything else, including that first declaration. `em query` groups the recording sites of a shared event as `instances` of one another, like the instances of a repeated read model. `loopsTo`
    (added in schema `1.11`, MIL-199) is `{ name, ref }[] | null` — same shape as `from` — the
    event's `loops-to "View"` target(s), each resolved to the earlier `view` instance it names;
    `null` when the event carries none (events only in practice; the clause is a parse error on
    any other kind). See [dsl.md](dsl.md#loops-to).
    Refs are model-unqualified; to name an element in another model, prefix them with the
    model's key using the shared helper (`import { formatQualifiedRef, parseQualifiedRef }
    from "@milehimikey/em/refs"`) — see **Model-qualified refs** below (MIL-193).
  - Each **field** — on both a declared type's own `fields` and an element's `fields` — has
    `name`, `type` (the raw type string, unchanged), `typeRef` (added in schema `1.3`):
    `{ name, ref, array }` when `type` (bare or `[]`-suffixed) names a declared type, `null`
    otherwise (see [dsl.md](dsl.md#named-types)), `scalarRef` (added in schema `1.21`, GH #477):
    `{ name, ref, base, array }` when `type` (bare or `[]`-suffixed) names a declared identity
    scalar, `null` otherwise — `typeRef`-style nullable convention, mutually exclusive with
    `typeRef` (a scalar and a declared `type` can never share a name); `base` is the matched
    public scalar table key, normalized lowercase, same value `model.scalars[]` carries for that
    scalar. See [dsl.md](dsl.md#identity-scalars). `enumRef` (added in schema `1.21`, GH #478,
    same release bump): `{ name, ref, array }` when `type` (bare or `[]`-suffixed) names a
    declared enum, `null` otherwise — same nullable convention, mutually exclusive with both
    `typeRef` and `scalarRef` (an enum, a declared `type` and a declared `scalar` can never
    share a name). See [dsl.md](dsl.md#enums). `tag` (added in schema `1.6`, MIL-66):
    `true` when the field carries a trailing `tag` clause (an identity tag), `false` otherwise
    — always present, same `=== true` convention as `public` — and `renamedFrom` (added in
    schema `1.6`, MIL-68): `string[] | null` — the field's own trailing `renamed from "Old1",
    "Old2"` clause (event/command fields only), most-recent-old-name first; `null` (the
    `typeRef` nullable convention, not `tag`'s boolean-default one) when the field carries no
    such clause, which includes every field of a declared `type` — the clause can't parse
    there. See [dsl.md](dsl.md#event-tags) and [dsl.md](dsl.md#renames). `assigned` (added in
    schema `1.7`, MIL-148): `true` when the field carries a trailing `assigned` clause (event
    fields only — system-assigned, set by the server/handler rather than the triggering
    command), `false` otherwise — always present, same `=== true` convention as `tag`. Excludes
    the field from `em validate`'s event ← command fields-completeness check (and, since the
    diagnostic never fires, from `--slice-ready` as well); does not narrow view ← event
    tracing. See [validation.md#fields-completeness](validation.md#fields-completeness).
    `optional` (added in schema `1.15`, MIL-237): `true` when the field is written `name?: Type`
    (may be absent), `false` otherwise — always present, same convention as `tag`.
  - Each **arrow** carries its endpoint names plus resolved `fromRef`/`toRef`.
  - `edges` (added in schema `1.10`, MIL-191) is **the canonical graph**: the complete, deduped
    list of every connection in the model, `[{ from, to, source }]`, both endpoints export-stable
    element refs. It is exactly the edge list the renderer draws and `em query` traverses — one
    derivation, three consumers — so a consumer should read this rather than re-derive
    connections from slice membership. Before `1.10` only two of the three edge sources were
    exported (`element.from` and `arrows`, above); the intra-slice **pattern-inferred** edges
    (ui → command, command → event, reaction → command, view → ui, event → view within a slice)
    were implicit, and re-deriving them means re-implementing guards that aren't visible in the
    data (a `ui` sharing a slice with a reaction is *not* wired to the command; an event feeds a
    same-slice view only when that view has no `from` clause; self-loops are dropped). `source`
    is `"pattern"` (inferred from the slice's pattern shape), `"from"` (resolved from a `from
    "Name"` clause), `"arrow"` (a declared `arrow`), or `"loops-to"` (added in schema `1.11`,
    MIL-199 — resolved from an event's `loops-to "View"` clause; see [dsl.md](dsl.md#loops-to)),
    or `"updates-from"` (added in schema `1.20` — resolved from a view's `updates from "Event"`
    clause, the sources that keep rows current or remove them; see [dsl.md](dsl.md#updates-from))
    — **first-wins** on a duplicate `(from, to)` pair in that order, so an `arrow` that restates
    an inferred connection appears once, tagged `pattern` (`arrows` still records it as
    authored). A `loops-to` edge is the one edge the renderer never draws as an arrow — see
    [dsl.md](dsl.md#loops-to) for the marker/legend it draws instead. No `kind` on an edge: refs
    embed each endpoint's kind (`<sliceKey>/<kind>.<slug>`), and the connection type is a pure
    function of the two kinds (the six legal flows in [patterns.md](patterns.md)). Edges point at
    **instance** refs: a `view … again` instance is its own node and is never wired to its other
    instances — group them via `logicalRef` if a traversal needs to follow a read model across
    the timeline (that's what `em query`'s closures do). `element.from` and `arrows` stay as
    provenance detail. `em diff` does not report edge changes — every edge change is a
    consequence of an element/`from`/`arrow` change it already reports.
- `diagnostics` — every diagnostic `em validate` would print, plus export-only ref-collision
  and slice-doc-join warnings. Each has `severity`, `code` (added in schema `1.4`, MIL-91 — a
  stable, CI-matchable rule identifier; `message` stays free text and may be reworded without
  notice), `message`, `line`, and `refs` (added in schema `1.4`) — the export-stable
  `ref`/`key` of every entity the diagnostic concerns (0, 1, or more; e.g. a duplicate-name
  collision names both colliding entities). Never a second identifier scheme — always the
  same refs/keys the `model` section above uses.

**Derived places** (schema `1.23`, GH #529, em 1.24.0). When the model has a
[`code-map.yaml`](code-map-schema.md) beside it, the export says where each element's code lives.
A place is `{ "repo": <repo id>, "root": <path> }`: `repo` is an id from `system.yaml`'s `repos:`
or `self` (the model's own repository), and `root` is a path inside that repository, `""` for its
root.

```json
{
  "model": {
    "slices": [
      {
        "key": "take-payment",
        "elements": [
          { "ref": "take-payment/processor.charge-card", "places": [{ "repo": "self", "root": "services/orders" }], "placedBy": "reads" },
          { "ref": "take-payment/command.take-payment", "places": [{ "repo": "payments-svc", "root": "" }], "placedBy": "context" }
        ],
        "places": [{ "repo": "self", "root": "services/orders" }, { "repo": "payments-svc", "root": "" }]
      }
    ],
    "places": [{ "repo": "self", "root": "services/orders" }, { "repo": "payments-svc", "root": "" }]
  }
}
```

| Key | Meaning |
|---|---|
| `element.places` | Where the element lives. One place from any code-map rule, one per root when `Code roots:` placed it; `[]` when the map does not place it (`em validate` reports `code-map-element-unplaced`) |
| `element.placedBy` | The rule that placed it: `"element"` (an override), `"persona"`, `"context"`, `"reads"` (a reaction placed where what it reads lives), `"default"`, or `"code-roots"` (GH #530: the map has no `default:`, so the state file's `Code roots:` placed it, one place in `self` per root); `null` when unplaced. The routing rules are in [code-map-schema.md](code-map-schema.md#routing) |
| `slice.places` | The places of that slice's elements, each once, in first-appearance order. Two entries with different `repo` mean the slice's code is in two repositories |
| `model.places` | Every place the model uses, each once, in first-appearance order |

**These four keys are absent, not `null`, for a model with no code map.** Every other export key
is always present; these are the exception, so that a project whose model and code share one
repository exports byte-identical JSON apart from `schemaVersion`. A reader tests for the key.
A `code-map.yaml` that cannot be read or parsed publishes no places, and its `code-map-invalid`
error is in the export's `diagnostics`. Like a slice-doc problem it does not make `em export`
exit non-zero: `em validate` is the gate for the code map.

**Stable identity.** `ref`/`key` are edit-stable: inserting or reordering slices never changes
an existing slice's `key` or an existing element's `ref` (only `index` moves). A rename does
change identity — that's intentional, a rename is a model change. These refs are NOT the same
as the internal id used by layout/rendering, which is document-order-deduped and only
render-stable.

**Versioning policy.** `schemaVersion` is independent of the npm package version. Additive
optional fields are a minor bump; renames, removals, or meaning changes are a major bump.
**Consumers must tolerate unknown fields.**

### Model-qualified refs

Every ref and key inside an export is **model-unqualified** — `<sliceKey>/<kind>.<slug>` for
elements, `<sliceKey>` for slices, `types/<slug>` for types — and stays valid everywhere it is
accepted today. Any artifact that names an element in *another* model (a seam manifest, a
portal deep link, a tracker mirror, `em query`'s multi-model output) prefixes it with the owning
model's key, colon-separated (MIL-193):

| Qualified form | Names |
|---|---|
| `<modelKey>:<sliceKey>/<kind>.<slug>` | an element |
| `<modelKey>:<sliceKey>` | a slice |
| `<modelKey>:types/<slug>` | a declared type |

A slice key never contains `/` (a synthesized continuation's key is `<host-slice-key>--again`), so the first `/` in a ref always separates the slice key from the element part.

**Where `modelKey` comes from.** The kebab-slug of the declared `model "Name"` — the same
slugging every slice key and element ref uses, so identity always derives from a declared
name, never a path: the key survives a file move and a rename of the file, and a single-model
`em export` can publish it (`model.key`) with no system context. A file that declares no
`model` line has no name to slug (the parser titles it "Event Model"), so its key falls back to
the file's kebab-slugged basename, extension stripped — `models/Order_Fulfilment.em` →
`order-fulfilment`. Declare a name in any model that takes part in a multi-model system.

**Collisions.** A key is deduped only across the models of one multi-model invocation (`em
query a.em b.em`, `em system`, …): two models deriving the same key are suffixed `~2`, `~3`, …
in file-list order — the first keeps the bare key — and a `duplicate-model-key` warning names
both files (see [validation.md](validation.md#ref-and-key-collisions)). Same posture as a
duplicate slice name's `~2` + `duplicate-slice-name`. A single-model export never sees a suffix.

**One implementation.** The grammar, the key derivation, and the parse/format live in one
module, published as the package subpath `@milehimikey/em/refs` so em-portal, em-tracker-bridge,
and any other consumer never grow a second parser:

```ts
import { computeModelKey, formatQualifiedRef, parseQualifiedRef, MODEL_KEY_RE } from "@milehimikey/em/refs";

const q = formatQualifiedRef(exportDoc.model.key, "checkout/command.place-order");
// -> "order-fulfilment:checkout/command.place-order"
parseQualifiedRef(q);             // { modelKey: "order-fulfilment", ref: "checkout/command.place-order" }
parseQualifiedRef("Order: Paid"); // { modelKey: null, ref: "Order: Paid" } — not a key-shaped prefix
```

`parseQualifiedRef` splits on the first colon only when the prefix matches the key shape
(`MODEL_KEY_RE`, `[a-z0-9]+(-[a-z0-9]+)*(~\d+)?`); a display name containing a colon passes
through intact. `computeModelKeys(entries)` is the multi-model form (dedupe + diagnostics) and
`isQualifiedRef(input)` the boolean convenience.

See [ci.md](ci.md) for using `em export` as a downstream-tooling artifact step alongside
`em validate` as a merge gate.

## `em api generate <file>` / `em api check <file>`

The model-owned contract (MIL-237): a [TypeSpec](https://typespec.io) file generated from the
model's `public` surface, committed beside the model, so the model is the single source of the
integration contract and a code-review tool (CODEOWNERS) can route changes to it.

```bash
em api generate models/checkout/checkout.em             # writes models/checkout/contracts/checkout.tsp
em api generate models/checkout/checkout.em --stdout    # print instead of writing
em api generate models/checkout/checkout.em -o out.tsp  # write somewhere else
em api check models/checkout/checkout.em                # is the committed contract current?
em api check models/checkout/checkout.em --base origin/main          # + additive/breaking annotation
em api check models/checkout/checkout.em --base origin/main --json   # machine-readable
```

### Contract path

**`<model dir>/contracts/<model key>.tsp`** — the model directory is `dirname(<model>.em)`
(see "Multi-model projects" above), the model key is the kebab slug of the `model "..."` name
(the same key `em export`/`em system` use). `em api generate` creates `contracts/` when needed.
The header's `Source:` line names the `.em` file relative to the contract file, so the text
never depends on the directory `em api generate` ran from. The header carries **no source
hash**: the file is a pure function of the public surface, so an internal-only `.em` edit
(a non-public element, an internal field, a comment) leaves it byte-identical — no regenerate,
no contract-file diff for CODEOWNERS to route, no stale contract for the API-first gate.
A [`namespace` clause](dsl.md#model-namespace) on the model header changes the namespace inside
the file, never this path: the file is still named after the model key.

### `em api generate`

| Flag | Effect |
|---|---|
| `-o, --out <path>` | Write to this path instead of the contract path |
| `--stdout` | Print the contract instead of writing it |

Refuses (exits 1, prints the diagnostics, writes nothing) when the model has errors — including
`public-field-type-unresolved` (see "Strict public types" in [dsl.md](dsl.md#strict-public-types)).

What it emits — one `namespace`, no imports, no decorators, no `@versioned` (one
release train; versioning is not modeled).

**The namespace** is the model name in PascalCase (`model "Order Fulfilment"` gives
`namespace OrderFulfilment`), unless the model header sets it (GH #611):

```
model "Operations" namespace "OperationsApi"     # namespace OperationsApi { … }
model "Operations" namespace "Acme.Operations"   # namespace Acme.Operations { … }
```

Set it when the model name collides with another global TypeSpec declaration in a program that
imports the contract (a library's `interface Operations`, say). The value is used as written and
must be a legal TypeSpec namespace name; the rules are in
[dsl.md](dsl.md#model-namespace). There is no `--namespace` flag, on purpose: the setting lives
in the model so that every command that regenerates the contract gets the same text. A model
with no clause generates byte-identical text to em 1.24.

Inside the namespace:

- **`public` commands** → one `model` (the request payload, same shape as an event's) plus
  `interface Commands { op <command>(payload: <Model>): void; }` — the write API (GH #445). The
  payload model carries the command's fields, field notes and invariants exactly as an event's
  or view's model does; the op just takes it by name. (TypeSpec `@@` augment decorators can
  target a model or a model property, never a positional op parameter, so this is also what
  makes a command's fields decoratable from a binding file.) An optional field (`name?: Type`)
  becomes an optional field on the payload model (`name?: T`).
- **`public` events** → one `model` each (the async payloads, schema only — no channel
  semantics) plus `interface Events { op on<Event>(payload: <Model>): void; }` (GH #446),
  symmetric with `Views`: one op per public event, taking that event's payload model by name.
  The ops carry no protocol facts; a binding file declares those as TypeSpec `@@` augments
  against the generated declarations (`@@channel(M.Events.onOrderPlaced, "orders.lifecycle")`,
  `@@publish(...)`) and an AsyncAPI document falls out of the downstream toolchain.
- **`public` views** → one `model` each plus `interface Views { op get<View>(): <View>; }` — the
  read API. A repeated view (`view X again`) contributes its first public instance only.
- **With `api per-resource` in the model header** (GH #612, opt-in) → the same models, but no
  `interface Commands` or `interface Views`. Each resource gets one `interface <Context>`
  holding its public commands' ops and its public views' ops together; `interface Events` is
  unchanged. See [One interface per resource](#one-interface-per-resource) below.
- **Declared `type`s** reachable from any of the above → one `model` each.
- **Declared identity [scalars](dsl.md#identity-scalars)** reachable from any of the above → one
  `scalar Name extends …;` declaration each (GH #477), alongside the table scalars below — never
  a nested `model`, since a scalar has no fields of its own.
- **Declared [enums](dsl.md#enums)** reachable from any of the above → one
  `enum Name { member, … }` declaration each (GH #478), members in declaration order — never a
  nested `model`, since an enum has no fields of its own.

Every `model` carries the doc comment `Consumers tolerate unknown fields; additive changes do not
break them.` `tag`, `renamed from` and `assigned` become `/** ... */` doc comments, never
decorators. A public element's model-declared invariants (MIL-265) become one `/** INV-X: rule */`
line each, in declaration order, inside the element's `model` — a command's payload model
included — so tightening a rule changes the committed contract; an internal element's
invariants never appear. Field types map through the fixed public type table only:

<a id="one-interface-per-resource"></a>
**One interface per resource** (GH #612). A model whose header says
[`api per-resource`](dsl.md#one-interface-per-resource) gets its command and view ops grouped by
resource. A resource is a context:

```
model "Shop" api per-resource
```

```tsp
interface Events { op onOrderSubmitted(payload: OrderSubmitted): void; }

interface Orders {
  op submitOrder(payload: SubmitOrder): void;
  op getOpenOrders(): OpenOrders;
}

interface Billing {
  op raiseInvoice(payload: RaiseInvoice): void;
  op getLedger(): Ledger;
}
```

- A command's resource is its context: the context of the first event its slice records. A
  view's resource is the context of its first source, unless the view has a
  `resource <Context>` clause.
- The interface is named after the context in PascalCase. Interfaces follow the model's context
  order; inside one, commands come first and then views, each in timeline order. A context with
  no public command or view gets no interface.
- Every `model`, `scalar` and `enum` block, and `interface Events`, is the same text in the same
  place as without the clause. The resource interfaces come last.
- There is no `--per-resource` flag, for the same reason there is no `--namespace` flag. A model
  with no clause generates byte-identical text to em 1.24.
- `em validate` refuses what cannot be generated, so nothing is written: a public command or
  view with no resource (`api-resource-unresolved`), an interface name that is already taken
  (`api-resource-name-collision`), a `resource` clause naming no context
  (`view-resource-unknown-context`).

| em type | TypeSpec |
|---|---|
| `string`, `text` | `string` |
| `uuid` | `Uuid` |
| `int` | `int32` |
| `long` | `int64` |
| `decimal` | `decimal` |
| `boolean` | `boolean` |
| `date` | `plainDate` |
| `datetime` | `utcDateTime` |
| `duration` | `duration` |
| `bytes` | `bytes` |
| `X[]` | `<mapped X>[]` |
| a declared `type` name | that type's `model` |

`uuid` maps to a declared scalar, not a bare core type (GH #444, #443 ask 1): the first time any
public field resolves to `uuid`, the namespace gets one prepended declaration,
`@format("uuid") scalar Uuid extends string;`, ahead of every `model`/`interface` block — a
model with no `uuid` field in its public surface emits no such declaration. `@format` is a
TypeSpec built-in decorator (no import needed), so the file stays dependency-free; the openapi3
emitter turns it into `type: string, format: uuid` natively.

**Identity scalars** (`scalar Name: base`, GH #477, [dsl.md](dsl.md#identity-scalars)) emit one
declaration each, after the table scalars, in declaration order — extending the formatted
table scalar when the base has one (`scalar OrderId extends Uuid;`, which also pulls `Uuid`'s
own declaration into the file even if no field uses bare `uuid`) or the core type otherwise
(`scalar Sku extends string;`). A field typed with the scalar's name emits that name. Only a
scalar reachable from the public surface is declared — never a dead declaration, same rule as
the table scalars above. A model declaring no `scalar` emits byte-identical text to before
GH #477.

**Enums** (`enum Name { member, … }`, GH #478, [dsl.md](dsl.md#enums)) emit one declaration
each, members in declaration order (`enum OrderStatus { placed, shipped }`), placed after the
scalar declarations above and before the type blocks. A member that isn't itself a bare
TypeSpec identifier (a dash, a space, a leading digit, punctuation) emits as a quoted string
literal instead — TypeSpec's own enum string-member form (`enum X { "out-of-stock", c }`). A
field typed with the enum's name emits that name. Only an enum reachable from the public
surface is declared — never a dead declaration. A model declaring no `enum` emits
byte-identical text to before GH #478.

There is no alias table, no generic-wrapper handling, and no `unknown` fallback — `em validate`
guarantees every public field resolves. Teams compile the TypeSpec to OpenAPI / JSON Schema /
AsyncAPI in their own toolchain.

**Binding files.** There is no emitter config to make this output vary by team — `em api check`
byte-compares a fresh regeneration against the committed contract, so a configurable emitter
would make "current" ambiguous. Routes, envelopes, channel bindings and per-field decorators
(`@@format`, `@@visibility`, ...) belong in a separate, hand-authored TypeSpec file that imports
this generated contract and never edits it. See
[contract-bindings.md](contract-bindings.md) for the convention and worked OpenAPI/AsyncAPI
examples.

### `em api check`

| Flag | Effect |
|---|---|
| `--base <rev>` | Also diff the public surface against the model at this git revision |
| `--json` | Print a JSON document instead of the text report |

1. **Current?** — regenerates the contract from the working-tree model and compares it, as text,
   with the committed contract file (only public-surface changes can make it stale). `missing` or `stale` → exit 1, with the regenerate command.
   The namespace comes from the model header's [`namespace` clause](dsl.md#model-namespace)
   (GH #611), so `check`, the `--slice-ready` contract gate, the MCP `api_check` tool and
   `em engagement plan` need no extra input to agree with `em api generate`. Adding, changing or
   removing the clause makes the contract `stale` until it is regenerated.
2. **Annotation** (with `--base`) — compiles the model at `<rev>` and at the working tree and
   diffs the public surfaces structurally. Every change is printed as `additive: …` or
   `breaking: …`. Annotation only: it informs the reviewer and **never** changes the exit code.
   A model that did not exist at `<rev>` reports every public element `additive`. A base-side
   validation error (e.g. a pre-1.14 free-text public type) does not block the diff.

Elements are identified by kind and name (`event.order-submitted`, `type.line-item`), not by
slice, so moving an element between slices is not a contract change. The one entry about the
contract as a whole is `namespace` (GH #638): `breaking: namespace changed from Shop to
OperationsApi`.

| Change | Annotation |
|---|---|
| element added, or marked `public` | additive |
| element removed, renamed (`renamed from`), or `public` dropped | breaking |
| field removed, or renamed (`renamed from`) | breaking |
| field type changed (including a bare table type naming an identity scalar, e.g. `uuid` → `OrderId`, GH #477, or an enum, e.g. `uuid` → `OrderStatus`, GH #478 — name identity, same posture `typeIdentity` already gives a declared `type`) | breaking |
| a declared identity scalar's own `base` changes (e.g. `OrderId: uuid` → `OrderId: string`), on every field that uses it | breaking |
| enum added, or removed/`public` dropped (declaration-level, GH #478) | added: additive · removed: breaking |
| enum member removed or renamed — where the enum reaches an output (event, view, or a type/field one reaches) | breaking |
| enum member removed or renamed — where the enum reaches ONLY an input (command) | additive |
| enum member added — where the enum reaches an input (command) | breaking |
| enum member added — where the enum reaches ONLY an output | additive |
| field optional → required | breaking |
| field required → optional — on an event, view, or a type an event/view reaches | breaking |
| field required → optional — on a command (input) | additive |
| field added — on an event, view, or a type an event/view reaches | additive |
| required field added — on a command (input) | breaking |
| optional field added — on a command (input) | additive |
| invariant added, or its rule text changed — on a public command or event (MIL-265) | breaking (the contract got tighter) |
| invariant removed — on a public command or event (MIL-265) | additive (looser) |
| a command's or view's op moved to another interface (GH #612): `api per-resource` added or removed, a view's resource changed, or a command's context changed | breaking (a binding file that names the op, e.g. `Shop.Commands.submitOrder`, no longer compiles) |
| the contract's namespace changed (GH #638): a [`namespace` clause](dsl.md#model-namespace) added, changed or removed so that the namespace differs, or a model with no clause renamed. One entry, element `namespace`, listed first. Not reported when the base had no public element | breaking (every binding file and importer writes the namespace, e.g. `Shop.Commands.submitOrder`, `using Shop;`) |

A declared type reached from both a command and an event/view takes the stricter rule. An enum
reached by both an input and an output is judged by EITHER rule independently per member change
(member removed: breaking via the output reach; member added: breaking via the input reach) —
see [dsl.md](dsl.md#enums) for the full role matrix.

```
contract models/checkout/contracts/checkout.tsp is current
breaking: event.order-submitted field "total" removed
additive: event.order-submitted field "currency" added (required)
breaking: command.submit-order invariant INV-CHK-2 added
```

`--json` (`apiCheckSchemaVersion` `"1.0"`; MCP tool `api_check` returns the same document):

```json
{
  "apiCheckSchemaVersion": "1.0",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "models/checkout/checkout.em",
  "contractPath": "models/checkout/contracts/checkout.tsp",
  "current": true,
  "base": "origin/main",
  "changes": [
    { "kind": "breaking", "element": "event.order-submitted", "field": "total", "what": "removed" }
  ]
}
```

`base` is `null` and `changes` is `[]` without `--base`; `field` is `null` for an element-level
change. Refuses (exit 1, no document) when the working-tree model has errors, the file is not in
a git repository, or the revision does not exist. A storyline model (a root plus storyline
files) is loaded whole on both sides: the base side reads the root and every storyline file it
declares at `<rev>`, so the diff covers public elements declared in storyline files. `em ci init` wires `em api check --base` as a
PR job (see [ci.md](ci.md)).

### `em api surface`

The public surface as **data** (GH #448): the same `public` commands, events, views and
reachable declared types `em api generate` renders as TypeSpec, as a versioned JSON document a
companion tool (a contract bridge, an augment generator) can consume directly — instead of
re-deriving the surface from the full `em export --json` document and risking silent drift from
em's own notion of it. Built on the same `publicSurfaceOf`/`resolvePublicType` the emitter and
`em api check` share: one notion of the surface, three renderings (TypeSpec text, additive/
breaking diff, this document).

```bash
em api surface models/checkout/checkout.em          # terse text listing
em api surface models/checkout/checkout.em --json   # the document
```

| Flag | Effect |
|---|---|
| `--json` | Print the JSON document instead of the text listing |

Refuses (exits 1, prints the diagnostics) when the model has errors — including
`public-field-type-unresolved` — same posture as `em api generate`. Deterministic: no
timestamps, no absolute paths (`file` is the path as given on the command line). A repeated
view (`view X again`) contributes one entry. Without `--json`, a terse listing: one line per
element with its field count.

`--json` (`apiSurfaceSchemaVersion` `"1.3"`; MCP tool `api_surface` returns the same document
byte-for-byte):

```json
{
  "apiSurfaceSchemaVersion": "1.3",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "models/checkout/checkout.em",
  "modelKey": "checkout",
  "commands": [
    {
      "name": "Submit Order",
      "slug": "submit-order",
      "fields": [
        {
          "name": "note",
          "type": { "kind": "scalar", "scalar": "text", "base": null, "tsType": "string", "array": false },
          "optional": true,
          "tag": false,
          "assigned": false,
          "renamedFrom": null
        },
        {
          "name": "orderId",
          "type": { "kind": "scalar-alias", "scalar": null, "base": "uuid", "tsType": "OrderId", "array": false },
          "optional": false,
          "tag": false,
          "assigned": false,
          "renamedFrom": null
        },
        {
          "name": "status",
          "type": { "kind": "enum", "scalar": null, "base": null, "tsType": "OrderStatus", "array": false },
          "optional": false,
          "tag": false,
          "assigned": false,
          "renamedFrom": null
        }
      ],
      "invariants": [{ "id": "INV-CHK-1", "rule": "An order is submitted with a positive total" }],
      "context": "Orders",
      "resource": "Orders"
    }
  ],
  "events": [],
  "views": [],
  "types": [
    { "name": "Line Item", "slug": "line-item", "fields": [] }
  ],
  "scalars": [
    { "name": "OrderId", "slug": "orderid", "base": "uuid" }
  ],
  "enums": [
    { "name": "OrderStatus", "slug": "orderstatus", "members": ["placed", "shipped"] }
  ]
}
```

- `commands`/`events`/`views` — the public elements, in export (timeline) order; `types` — every
  declared `type` reachable (transitively) from their fields, in declaration order; `scalars`
  (added in schema `1.1`, GH #477) — every declared identity scalar reachable the same way, in
  declaration order (`{ name, slug, base }`, `base` the public scalar table key it extends);
  `enums` (added in schema `1.2`, GH #478) — every declared enum reachable the same way, in
  declaration order (`{ name, slug, members }`, `members` raw/unquoted, in declaration order).
  Each element/type/scalar/enum carries its `name` as written and its kebab `slug` (the same
  slugging `em api check`'s element ids use).
- `context` and `resource` (added in schema `1.3`, GH #612) — on every entry of `commands` and
  `views`, never on `events`. `context` is the element's own context: for a command, the
  context of the first event its slice records; for a view, the context of its first source
  (the first `from` event, or its own slice's first event). `resource` is the resource it
  belongs to: a view's [`resource <Context>` clause](dsl.md#one-interface-per-resource) as
  written when it has one, otherwise the same value as `context`. Both are reported whether or
  not the model header says `api per-resource`; under that clause, `resource` is the context
  whose interface holds the op. Both are `null` when the element has no context (a command
  whose slice records no event; a view with no source event and no clause). The text listing
  is unchanged.
- `type` — the field's resolved public type: `kind` is `"scalar"` (one of the fixed table's
  entries — `scalar` names the matched entry, `tsType` the TypeSpec core scalar `em api
  generate` emits for it, `base` always `null`), `"declared"` (`scalar`/`base` both `null`,
  `tsType` is the declared type's name — find its own fields under `types`), `"scalar-alias"`
  (added in schema `1.1`, GH #477: `scalar` is `null`, `base` is the public scalar table key the
  alias extends, `tsType` is the alias's own name — find it under `scalars`), or `"enum"` (added
  in schema `1.2`, GH #478: `scalar`/`base` both `null`, `tsType` is the enum's own name — find
  its members under `enums`); `array` is the `[]` arity.
- Absent optionals are explicit `null`s (`renamedFrom`, `invariants`, a type's `scalar`, a
  field's `base` on `"scalar"`/`"declared"`/`"enum"`) — consumers destructure, never sniff.

## `em typespec <file>` (deprecated)

Deprecated alias of `em api generate --stdout`: prints `warn: em typespec is deprecated — use em
api generate` to stderr, then the contract to stdout (`-o <path>` still writes a file). The
MIL-159 proof of concept's lenient alias table (`Money`, `Instant`, `List<…>`, `unknown`
fallback) is gone — see "Strict public types" in [dsl.md](dsl.md#strict-public-types).

## `em diff <old> <new>`

Compares two models structurally and prints a rollup summary plus one line per change —
slices and elements added/removed/moved, a slice's `source` added/removed/changed,
field/`from`/note changes, issue lifecycle (opened, resolved, text changed), an event's
integration-surface promotion/demotion (`public` marked/unmarked), and declared types
added/removed along with their own field changes (see [dsl.md](dsl.md#named-types)). It's the
semantic counterpart to `git diff` on a `.em` file: raw `git diff` shows line hunks; `em diff`
groups them into what actually happened to the model, and — crucially — collapses a
cross-slice move into one `moved:` line instead of a delete-hunk-plus-add-hunk in two
different places.

When a change or removal involves an element the **old** side annotates with `divergence
"text"`, the entry is additionally tagged with that text — see "Accepted divergence" below.
This never suppresses the finding: `em diff` still reports the true structural state, it just
cites the reason a consumer (like the `conform` skill phase, see [ai-workflow.md](ai-workflow.md))
can use to classify it as accepted rather than fresh drift.

Two forms:

```bash
em diff old-model.em new-model.em             # two files
em diff model.em --from HEAD~5                # model.em now vs. 5 commits ago
em diff model.em --from v1.0 --to v1.1        # two tags of the same file
```

With `--from <rev>` (and optional `--to <rev>`), `em diff` resolves the file's content at
each git revision via `git show <rev>:<path>` — the file must be tracked in a git repo.
`--to` defaults to the file's current on-disk content. The two forms are mutually
exclusive: passing two file arguments together with `--from`/`--to` is an error.

Both sides must compile without errors (parse errors or validation errors) — `em diff`
refuses and prints diagnostics, same as `em render`/`em export`. Warnings are printed but
don't block the diff.

| Flag | Effect |
|---|---|
| `--from <rev>` | Diff `<old>` against this git revision instead of a second file |
| `--to <rev>` | Diff against this git revision instead of the current file (requires `--from`) |
| `--exit-code` | Exit 1 if the models differ, 0 if identical (opt-in, `git diff --exit-code` convention) |
| `--json` | Print a JSON document instead of the text report (see below) |

By default `em diff` always exits 0 (except on a compile error); pass `--exit-code` to use
it as a CI gate that fails when a model actually changed. `--exit-code` composes with
`--json`: stdout is still exactly the JSON document, and the exit code still reflects
whether the models differ.

**Identity.** Slices are matched by their `em export` key, elements by their `em export`
`ref` — the same edit-stable identity `em export` guarantees, so inserting or reordering
slices doesn't spuriously show up as changes.

**Renames are out of scope (deliberate).** There's no rename detection in v1: renaming an
element reads as a remove + an add (or as a move, if the same name reappears in a different
slice). This is intentional — a rename genuinely is a change to the model's ubiquitous
language, and `em diff` surfacing it as one is the honest read, not a bug to fix later.

**Integration-surface promotion/demotion** (`event-marked-public`/`event-unmarked-public`,
added in schema `1.2`). When an event's or view's `public` clause (see
[dsl.md](dsl.md#integration-surface)) is added or removed between the two sides, `em diff`
reports it as `event marked public` / `event unmarked public` — its own change type, not
lumped in with a generic field change, since a contract consumer needs to know exactly when
an element enters or leaves the published surface. (The change-type names predate the marker
widening to views and commands; the entry's `kind` says which it was, and a command's line reads
`command marked public` / `command unmarked public`.)

**Optionality** (`field-optionality-changed`/`type-field-optionality-changed`, schema `1.8`,
MIL-237). A field flipping between `name: Type` and `name?: Type` is reported as
`~ field "x" changed required -> optional on …` (or the reverse); the entry's `optional` is the
new side's value. Added/removed field lines show an optional field as `"x"?`, and their
entries carry that field's `optional`. `optional` is `null` on every other entry.

**Declared types** (`type-added`/`type-removed`/`type-field-added`/`type-field-removed`/
`type-field-changed`, added in schema `1.3`). Types are matched by their `em export` `ref`,
same identity scheme as elements — but with no slice scoping and no move detection, since a
`type` declaration isn't slice-scoped. A type rename reads as remove+add, the same convention
as an element rename. A surviving type's own field changes are reported the same shape as an
element's field changes (`type-field-added`/`-removed`/`-changed`), just without the
slice/from/note/issue/public dimensions a `type` declaration doesn't have.

**Declared identity scalars** (`scalar-added`/`scalar-removed`/`scalar-base-changed`, added in
schema `1.9`, GH #477, [dsl.md](dsl.md#identity-scalars)). Same ref-matched, no-slice-scoping,
no-move-detection posture as declared types — a scalar rename also reads as remove+add. A
scalar has no fields of its own, so the only thing that can change about a surviving one is its
`base`: `scalar-base-changed` carries the old/new base (a public scalar table key) in
`oldType`/`newType`, the same two keys `type-field-changed` already uses for a field's old/new
type (reused rather than adding scalar-specific keys, since a scalar's `base` plays the same
role a field's `type` does).

**Declared enums** (`enum-added`/`enum-removed`/`enum-member-added`/`enum-member-removed`,
added in schema `1.10`, GH #478, [dsl.md](dsl.md#enums)). Same ref-matched, no-slice-scoping,
no-move-detection posture as declared types/scalars — an enum rename also reads as remove+add.
An enum has no fields of its own, so the only thing that can change about a surviving one is
its member set: `enum-member-added`/`enum-member-removed` carry the raw member string in the
new `member` key (a dedicated key rather than reusing `field` — a member is a value, not a
field name). This is `em diff`'s plain structural changelog — it does not classify a member
change additive/breaking by role; that classification is `em api check --base`'s job (see
above).

Example output:

```
1 slice added, 1 element moved, 1 field change, 1 issue resolved

~ field "total": Money added to command "Submit Order" (slice "Checkout")
issue resolved: event "Order Submitted" (slice "Checkout"): "do we need a currency code here?"
+ slice "Payment"
moved: event "Payment Failed" (slice "Checkout" -> slice "Payment")
```

A moved element's own field/note/issue changes aren't further diffed in v1 — only the move
itself is reported (`kind` + normalized name is the whole match key). Diff a version before
and after a move separately if you need both.

**`--json` shape** (`diffSchemaVersion: "1.10"`, versioned independently of the npm package,
same policy as `em export`'s `schemaVersion`): stdout is exactly one JSON document (no text
report). Diagnostics are still printed to stderr, *and* carried in the document.

- `generator` — `{ name, version }` of the tool that produced the diff.
- `oldModel` / `newModel` — `{ label, sha256 }`. `label` is the same string diagnostics are
  prefixed with (a file path, or `path@rev` for the `--from`/`--to` form); `sha256` hashes
  that side's source text, so a consumer can pin exactly what was compared.
- `identical` — `true` when the models have no structural differences (`hasChanges()`
  negated).
- `counts` — the same 29 counters the text rollup line summarizes (`slicesAdded`,
  `elementsMoved`, `fieldChanges`, `issuesResolved`, `sourceChanges`, `acceptedDivergences`,
  `eventsMarkedPublic`, `eventsUnmarkedPublic`, `typesAdded`, `typesRemoved`,
  `typeFieldChanges`, `scalarsAdded`, `scalarsRemoved`, `scalarBaseChanges`, `enumsAdded`,
  `enumsRemoved`, `enumMemberChanges`, `slicesSplit`, `slicesMerged`, `slicesSuperseded`, …),
  as-is.
- `changes` — `ChangeEntry[]` in new-file document order (additions and changes).
- `removals` — `ChangeEntry[]` in old-file document order.
- `diagnostics` — both sides' warnings, flat and side-tagged:
  `{ side: "old" | "new", severity, code, message, line, refs }` (`code`/`refs` added in
  schema `1.5`, MIL-91 — same structured-diagnostic shape `em export` uses; see its schema
  summary above). Empty when neither side warned. (`em diff` refuses to run at all if either
  side has *errors*, so these are warnings.)

Every key is a valid JavaScript identifier — hence `oldModel`/`newModel` rather than
`old`/`new`, since `const { old, new } = doc` is a syntax error.

Every `ChangeEntry` carries all its optional fields (`kind`, `name`, `ref`, `sliceName`,
`sliceKey`, `fromSlice`, `fromSliceKey`, `toSlice`, `toSliceKey`, `field`, `fieldType`,
`member`, `oldType`, `newType`, `source`, `oldNote`, `newNote`, `oldText`, `newText`, `from`,
`to`, `acceptedDivergence`, `splitFrom`, `mergedFrom`, `supersededBy`) — explicit `null` when
unused by that entry's `type`, never omitted, so a typed consumer can destructure without
sniffing for key presence (same convention as `em export`). `member` (added in schema `1.10`,
GH #478) is non-null only on `enum-member-added`/`enum-member-removed`. Output is
byte-deterministic for the same two inputs.

**Accepted divergence** (`acceptedDivergence`, added in schema `1.1`): non-null when the
**old**-side (canonical) element behind this entry carries a `divergence "text"` annotation —
the same text, cited rather than hidden. Applies to `element-removed` entries and to every
matched-pair change on an annotated element (`field-*`, `from-*`, `note-*`, `issue-*`); `null`
for `slice-added`/`slice-removed`, `arrow-added`/`arrow-removed`, `element-added`, and
`element-moved`, where there's no single canonical-side element to check. `counts.
acceptedDivergences` tallies how many changes/removals carry a non-null value — a
cross-cutting count, not a separate bucket (an annotated `element-removed` still counts
toward `elementsRemoved` too). This never changes `identical` or `--exit-code`: `em diff`
reports the true structural state regardless of annotation; classifying an annotated finding
as "not real drift" is the consumer's job (see the `conform` skill phase in
[ai-workflow.md](ai-workflow.md)), not `em diff`'s.

**Export-ref join** (`ref`, `sliceKey`, `fromSliceKey`, `toSliceKey`, added in schema `1.4`,
closes [#40](https://github.com/milehimikey/em/issues/40)): every entry that identifies a
specific slice or element also carries the `em export` identity it was matched on, not just
its display name. `ref` is the element/type's export ref (`<sliceKey>/<kind>.<slug>` for
elements, `types/<slug>` for declared types); `sliceKey` is a slice's export key. Both are
present on slice-scoped entries (`slice-added`/`slice-removed`, `source-*` — `sliceKey` only,
no single element `ref` applies) and element-scoped entries (`element-added`/`element-removed`,
`field-*`, `from-*`, `note-*`, `issue-*`, `event-marked-public`/`event-unmarked-public` — both
`ref` and `sliceKey`). `type-added`/`type-removed`/`type-field-*`,
`scalar-added`/`scalar-removed`/`scalar-base-changed`, and
`enum-added`/`enum-removed`/`enum-member-added`/`enum-member-removed` carry `ref` only — types,
scalars and enums aren't slice-scoped (a scalar's `ref` is `scalars/<slug>`, an enum's `ref` is
`enums/<slug>`, each its own namespace, never `types/…`). `element-moved` carries `ref` (the element's new/target-side identity)
plus `fromSliceKey`/`toSliceKey` alongside `fromSlice`/`toSlice`, mirroring that pair's shape.
`arrow-added`/`arrow-removed` carry none of these — `em export` has no ref concept for arrows.
A `~2`/`~3`-style dedupe suffix on a colliding name flows through automatically, since these
values are read straight from the same `computeRefs()` `em export` already uses — a consumer
can join a diff entry straight to the matching `em export` document's slice `key` or
element/type `ref` without re-deriving the slug or reimplementing dedupe.

**Delta vocabulary join** (`op`, added in schema `1.7`, MIL-131): every entry also carries a
coarsened `op: "Added" | "Modified" | "Removed" | "Renamed"`, the same four Title Case operation
words a slice doc's `## Delta` section uses (MIL-88, see
[slice-doc-schema.md](slice-doc-schema.md#delta-section-grammar-and-lifecycle)) — shared
vocabulary so a structural diff and an authored delta can eventually be checked against each
other (a separate, not-yet-built decision). Every `*-added` type (plus `issue-opened`) maps to
`"Added"`; every `*-removed` type (plus `issue-resolved`) maps to `"Removed"`; every `*-changed`
type, `element-moved`, and `event-marked-public`/`event-unmarked-public` map to `"Modified"`.
`"Renamed"` is never emitted — `em diff` still has no rename detection (see "Renames are out of
scope" above), so `op` reports the same honest read the rest of the entry already does, just in
the Delta section's own words.

**Lineage annotation** (`splitFrom`, `mergedFrom`, `supersededBy`, added in schema `1.6`,
MIL-84): when a `slice-added` entry's *new*-side slice doc declares `split-from`/`merged-from`
frontmatter, or a `slice-removed` entry's *old*-side doc declares `superseded-by`, `em diff`
attaches the parsed ref(s) (same `{ raw, sliceKey, version }` shape as `em export`'s
`slice.doc.splitFrom`, see [slice-doc-schema.md](slice-doc-schema.md)) and counts it in
`counts.slicesSplit`/`slicesMerged`/`slicesSuperseded`. The text report renders it as a
suffix, e.g. `+ slice "Discount Rules" (split from "checkout"@v3)`. For the `--from`/`--to`
git-revision form, the doc is read at the same revision as that side's `.em` source (`git
show <rev>:slices/<key>.md`); for the two-file form, each side's doc is read relative to that
file's own directory. A doc that doesn't resolve on a given side (missing, or — for the git
form — not tracked at that revision) simply leaves these fields `null`/unset; `em diff` never
fails over an unresolvable doc, same report-not-gate philosophy as `em export`'s doc join.
**These refs are reported, never cross-checked** — whether `checkout@v3` actually exists or
the version is plausible is `em validate`'s job (see [validation.md#lineage](validation.md#lineage)), not `em diff`'s.

## `em migrate <file>`

Rewrites the pre-1.7.1 two-slice Automation/Translation shape — a reaction's read model and the
reaction itself in one slice, that reaction's command and event in the immediately following
slice, linked only by file-position adjacency — into the merged single-slice shape MIL-120 made
canonical: the reaction, the command it triggers, and that command's event all in **one** slice
(see [patterns.md#automation](patterns.md#automation)). Re-rendering an old-shape model doesn't
fix it — the slice structure lives in the `.em` source text itself — so `em migrate` edits the
source directly. **This is `em`'s only command that mutates a `.em` file.**

Detection is narrow on purpose: a pair of adjacent slices is only considered at all once the
leading slice has no `command` but at least one reaction-kind element
(`automation`/`processor`/`saga`/`translation`), and the immediately following slice has at
least one `command`. Every other adjacent pair — the overwhelming majority in a normal model —
is left alone without comment. Once a pair clears that bar, anything short of the clean shape
(more than one reaction in the leading slice, a leading slice with elements beyond one view and
one reaction, a following slice that already has a reaction or more than one command, a
reaction with a `{ fields }` block, …) is a **per-site refusal**, printed with its reason —
never a guess. Refusals don't block other, unambiguous sites in the same file from migrating.

A clean site moves the reaction's own source line down into the following slice, immediately
before its `command`, adds an explicit `from "<view name>"` to it if the leading slice held a
view and the reaction didn't already name it, and deletes the leading slice entirely if that
was the only thing in it — otherwise the leading slice is left as a bare `view` slice, itself a
valid, complete State View. Everything else in the file — comments, blank lines, indentation —
is untouched; the rewrite is text-level and line-based, never a regeneration from the parsed
model. Running it twice is a no-op the second time: `--write`ing an already-migrated file (or
one with no old-shape sites at all) reports "nothing to migrate" and changes nothing.

Before writing anything, the full rewrite is re-parsed and re-validated in-process; if doing so
would introduce any error-severity diagnostic the original source didn't already have, the
whole write is aborted and the file is left untouched (the new errors are printed). This can't
happen for the shape the rewrite actually produces in practice — a reaction only ever legally
points forward to a command, and moving it one slice later can't desync any of `em validate`'s
error-tier checks — but the guard exists regardless, since this is the one command that writes.

If any element in the affected pair carries a `note "slices/<key>.md"` binding, the report adds
a pointer that doc bindings may need re-checking — merging or emptying a slice can change its
canonical export key — without attempting to rewrite the note itself (see
[slice-doc-schema.md](slice-doc-schema.md)).

**Dry run by default.** `em migrate`'s first release is also `em`'s first command that writes
to a `.em` file at all, so it defaults to the same posture every other command already has —
report, don't touch — and only writes with an explicit `--write`.

| Flag | Effect |
|---|---|
| `--write` | Apply the rewrite to the file. Without it, `em migrate` only reports what it would do. |

```bash
em migrate model.em             # dry run: report every site that would migrate, or refuse, and why
em migrate model.em --write     # apply it
```

**Exit codes:** `0` on a clean run (including "nothing to migrate"). `1` if the file can't be
read or doesn't parse, if the rewrite would introduce a new error and was aborted, or if any
site was refused — even when other sites in the same run migrated cleanly, since a refusal
means the file still needs a human.

## `em ledger <file>`

Checks that a slice doc's `version:` frontmatter field and its content — body text plus the
three lineage fields (`split-from`/`merged-from`/`superseded-by`) — change together
between two git revisions (MIL-89). `version:` is a pure "cache of git truth" (see
[slice-doc-schema.md](slice-doc-schema.md)): a version bump with no real content change is a
no-op ledger entry, a content change at the same version of a **shipped** version is a stale
ratification signal, and a version going backwards is almost always a typo.

**Same-version changes that are clean (GH #489, 1.23.0).** A content change with no version
bump is accepted, not reported, in two states:

- **Before ship.** The version had not shipped at the `--from` revision — judged by the shipped
  record (`shippedVersion:`, or a pre-1.15 `status: implemented`), not by `status`. A `draft`,
  `reviewed` or `ready-to-implement` doc with no shipped record qualifies, and so does a doc
  reopened for the next version after an earlier one shipped. `em slice revise` on an unshipped
  version reopens it at the same `version:`, so editing it before it ships never moves the number.
- **A recorded amendment.** The version had shipped, but at the `--to` revision `amendedOn:` /
  `amendedBy:` differ from the `--from` revision's (or are newly present), `ratifiedHash:` moved,
  the body matches the new `ratifiedHash:` (so [`em slice amend`](#em-slice-amend-file-slice-key---by-name) re-signed
  exactly this content) and the lineage fields did not change. A hand-typed `amendedOn:` beside a
  stale hash is still `ledger-content-without-version-bump`.

A shipped version whose content changed with no amendment, or an amendment whose hash does not
match, stays an error. The version-regression and version-without-content-change findings, the
hash finding and the waivers are unchanged; the JSON document lists only findings, so it has no
per-slice "accepted" entry and its schema is unchanged. **Opt-in and CI-recipe-tier** — deliberately
never folded into `em validate`, which stays a fast function of the current tree with no git
history access; see [ci.md](ci.md#em-ledger-opt-in) for the recipe.

`<file>` is an anchor `.em` file, used only to locate `slices/` relative to it — same
convention as `em diff --from`'s doc-lineage resolution. Unlike every other command, `<file>`
here is **never parsed or compiled**.

| Flag | Effect |
|---|---|
| `--from <rev>` | Baseline revision (required) |
| `--to <rev>` | Compare revision; omitted defaults to the current working tree (same convention as `em diff --to`) |
| `--waive <slice-key>` | Excuse a `ledger-content-without-version-bump` finding for this slice key (repeatable; MIL-185 — see "Waiving a finding" below) |
| `--json` | Print a JSON document instead of the text report |

```bash
em ledger model.em --from HEAD~5                # 5 commits ago vs. the working tree
em ledger model.em --from v1.0 --to v1.1         # two tags
em ledger model.em --from HEAD --json            # CI-friendly machine-readable form
em ledger model.em --from HEAD~1 --waive checkout   # excuse one slice's finding this run
```

Every finding is a defect once you've opted into running this command — `em ledger` exits 1 on
any mismatch, no separate `--exit-code`/`--fail-on-*` opt-in needed (unlike `em diff`/
`em glossary`, where "changed" or "conflicts" are neutral facts you may or may not want to
gate on).

**The hash finding (GH #257, 1.17.0).** `ledger-body-changed-without-reratification`: the signed
body changed between the two revisions while `ratifiedHash:` stayed the same — independent of
what `version:` did. A re-ratification writes a fresh hash (and `em slice revise` clears it
first), so "same hash, different body" can only be an edit that bypassed both gates, including
one that bumped `version:` by hand. Silent when the old side has no hash (ratified before 1.15),
when the hash moved, or when it was cleared. This is the history-aware twin of
[`em validate --check-signed-bodies`](#em-validate-file) and the one hash check a repo keeps when
it suspends the version rule as a gate; waivable (below) so a baseline of known-bad docs can be
excused auditably.

**What counts as a content change, precisely.** The **signed** body (`ratifiedBody()`, the same
text `ratifiedHash` covers: since GH #347 (1.19.0) the text between generated region markers and
since GH #253 the `## Open Questions` heading and its `deferred to v<n>` items are left out, then
`.trim()` — leading/trailing whitespace ignored, everything else exact) and the three lineage refs.
So a deferral `em slice defer` appends to a ratified or shipped doc, or a region `em slice sync`
rewrites, is not a content change for any finding; a hand-added `- [ ]` is. `status`
and `implementedIn` are **deliberately excluded**: those change independently by design during
re-ratification (see
[slice-doc-schema.md#status-under-re-ratification](slice-doc-schema.md#status-under-re-ratification))
— including them would false-positive on every ordinary lifecycle transition. `pattern`/
`swimlane`/`schemaVersion` are also excluded — decorative, not currently exposed on `SliceDoc`
at all.

**Waiving a finding (MIL-185).** A version bump is the right fix for a real content change, but
the wrong fix for a formatting-only doc reformat — bumping `version:` with nothing behind it
falsely breaks an already-in-sync `implementedIn` link. Rather than normalize away "formatting"
(which would bless one particular idea of what counts as cosmetic) or ask you to override the
gate silently, `em ledger` accepts an **explicit, auditable waiver** from either of two sources,
checked together:

1. **`--waive <slice-key>`** on the command line (repeatable) — for a manual run.
2. An **`Em-Ledger-Waive: <slice-key>` git trailer** on a commit in the checked range
   (`<from>..<to>` when `--to` is given, else `<from>..HEAD`) — for CI, so the waiver travels
   with the commit that actually made the formatting-only change, rather than living only in a
   one-off CLI invocation nobody can see afterwards. One trailer per waived slice key; put
   several on one commit if it reformats several docs:

   ```
   MIL-156: reformat slice-doc Given/When/Then rendering

   Em-Ledger-Waive: checkout
   Em-Ledger-Waive: apply-discount
   ```

   Trailers are read with git's own trailer parser (`%(trailers:key=Em-Ledger-Waive,...)`), which
   requires the standard blank-line-separated footer block — the same convention `git
   interpret-trailers` and this project's own commit trailers (`Co-Authored-By:`, etc.) use.
   **An uncommitted working-tree change has no commit to carry a trailer**, so comparing against
   the working tree (`--to` omitted) can only be waived with `--waive`.

A waiver excuses two findings only: `ledger-content-without-version-bump` and (GH #257)
`ledger-body-changed-without-reratification` — a waiver names a slice key and excuses every
waivable finding on it. A version regression or a version bump with no real content change is
never waivable, by either source: those two are never "just formatting," and hiding either would
hide a real defect; an unwaivable finding on a waived key stays reported and still fails the run. A waiver naming a slice key
with no matching waivable finding (a typo, or a slice that's already clean) is not silently
dropped: it's reported as `note: waiver for unknown slice "<key>" ignored` on stderr, so a stale
or misspelled waiver doesn't quietly stop meaning anything. A waived finding is still fully
**reported**, just excused from the exit code — `em ledger` exits `0` when every remaining
finding was waived. If the same slice key is named by both a flag and a trailer, the flag wins
(reported as `waived by --waive`).

A slice doc that can't be usefully compared is **skipped**, not treated as a finding:

| Skip reason | Meaning |
|---|---|
| `no-prior-revision` | The doc doesn't exist (or isn't tracked) at `--from` — a new slice doc, routine |
| `deleted` | The doc existed at `--from` but not at `--to`/the working tree — a retired slice, routine |
| `frontmatter-invalid` | Either side's frontmatter isn't usable (`hasUsableFrontmatter()`) — same gate `em export`'s doc join and `em validate`'s frontmatter-coherence check both use |

Example output:

```
$ em ledger model.em --from HEAD~3
slice "checkout": doc content changed but version: didn't bump (still v3)
1 ledger mismatch(es)
$ echo $?
1
```

or `ok — ledger agrees (N slice doc(s) checked)` when nothing disagrees. With a waiver in play:

```
$ em ledger model.em --from HEAD~1 --waive checkout
waived: slice "checkout": doc content changed but version: didn't bump (still v1) (waived by --waive)
ok — ledger agrees (1 slice doc(s) checked, 1 waived)
$ echo $?
0
```

A trailer waiver prints `(waived by trailer <short-sha>)` instead of `(waived by --waive)`. A
mix of active and waived findings still exits `1` — only the "everything is either clean or
waived" case exits `0` — and the mismatch line grows the same `, N waived` suffix:
`3 ledger mismatch(es), 1 waived`.

**`--json` shape** (`ledgerSchemaVersion: "1.2"`, versioned independently of the npm package and
every other command's own schema):

- `generator` — `{ name, version }` of the tool that produced the document.
- `from` / `to` — the revisions compared; `to` is explicit `null` for the working-tree form.
- `checkedCount` — total slice docs considered (the union of both revisions' `slices/*.md`),
  including skipped ones.
- `findings` — `{ sliceKey, code, message, oldVersion, newVersion, bodyChanged, lineageChanged }[]`,
  active (unwaived) findings only. `code` is one of `ledger-content-without-version-bump`,
  `ledger-version-without-content-change`, `ledger-version-regression`, and (added in schema
  `1.2`, GH #257) `ledger-body-changed-without-reratification`. A slice can carry two findings
  at once — the hash finding is reported *beside* the version-rule finding, never instead of it.
- `waived` — every waived finding (MIL-185, added in schema `1.1`): the same shape as a
  `findings` entry plus `waivedBy: { source: "flag" } | { source: "trailer", commit: "<full sha>" }`.
  `[]` when no waiver applied — the only difference from a `1.0` document with the same result.
- `skipped` — `{ sliceKey, reason }[]`, `reason` one of the three above.
- `ok` — `true` when `findings` (the still-active list) is empty — a run with only waived
  findings is `ok: true`.

## `em refs <file> --reachable-from <rev>`

Checks that every commit a model's slice docs record still **resolves** and is still **reachable**
from the branch the docs live on (GH #258, 1.17.0). `ratifiedRef:` (MIL-284) is `HEAD` of whatever
branch `em slice ratify` ran on; `shippedRef:` is its copy taken at `mark-implemented`; a bare
`conformedAt:` is the target-repo revision a conform sweep diffed against. Under **squash or
rebase merges** each can name a commit that exists only on a deleted PR branch — unreachable from
the target branch, then garbage-collected — while `em validate`, `--slice-ready` and `em ledger`
all keep passing, because nothing else in `em` resolves a ref. **Opt-in and CI-recipe-tier**, like
`em ledger`: it reads git, so it is deliberately not part of `em validate` (see
[ci.md](ci.md#em-refs-opt-in)). Local object store only — no network; fetch first.

`<file>` is compiled for its slice keys; its directory locates `slices/` and the repository
(every git call runs `-C <model dir>`, never the process cwd).

| Flag | Effect |
|---|---|
| `--reachable-from <rev>` | Required. The branch or commit every ref must be an ancestor of — `origin/main` in CI, after a full-depth fetch |
| `--waive <slice-key>` | Excuse this slice's non-passing results from the exit code (repeatable); still reported under `waived` |
| `--waive-file <path>` | A baseline file of slice keys to waive, one per line, `#` comments allowed; a missing file means no waivers — so a recipe can name it before anyone needs one |
| `--json` | Print a JSON document instead of the text report |

Per doc, per present field, one of four outcomes — the first three are the issue's "distinguishable
in `--json`", the fourth is the shallow-clone rule:

| Status | Meaning |
|---|---|
| `ancestor` | Resolves and is reachable from `<rev>` — healthy. Listed too, so a CI log shows what *was* verified |
| `not-ancestor` | Resolves (still in the object store) but is **not** reachable — the squash/rebase-merge signature, seen before the orphaned commit is pruned |
| `unresolved` | Does not resolve to a commit at all — pruned after its branch was deleted, never fetched, or mistyped |
| `undecidable` | A **shallow clone** (`git rev-parse --is-shallow-repository`), or `git merge-base` failed in a way that is neither yes nor no. **Never a pass**: `ok: false`, exit `1`, plus `warn: shallow clone … fetch-depth: 0` on stderr |

Kinded `conformedAt:` values (`build:1234`, GH #261 — see [`em slice conform`](#em-slice-conform-file-slice-key---at-rev))
are not git revisions and are skipped; a doc with no ref fields at all is not reported. A
`--reachable-from` that does not itself resolve, or a model directory outside a git work tree, is a
hard error, not a finding.

**Exit code and waivers.** Exits `1` when any active result is not `ancestor`. A waiver names a
slice key and excuses every non-passing result on it — `--waive` for a one-off run, `--waive-file`
for the baseline a repo keeps once it has adopted the check with history already containing
squash-merged ratifications. A waived result is still fully reported (text: `waived … (not-ancestor;
waived by refs-baseline.txt)`; JSON: under `waived` with `waivedBy`), just not counted. A waiver
with nothing to excuse is reported as `note: waiver for slice "<key>" … has nothing to excuse —
ignored` on stderr, never swallowed. `ancestor` results need no excuse and are never moved.

```bash
$ em refs model.em --reachable-from origin/main
  ancestor     ship ratifiedRef: 7c1f0e2…
  not-ancestor pay ratifiedRef: 3a9d41b… — resolves but is not an ancestor of 9e8c2d1 — reachable only from a branch that was squash/rebase-merged and deleted
  not-ancestor pay shippedRef: 3a9d41b… — …
2 ref(s) not reachable from origin/main (3 checked on 2 doc(s))
$ echo "pay" >> refs-baseline.txt && em refs model.em --reachable-from origin/main --waive-file refs-baseline.txt
  ...
ok — every recorded ref is reachable from origin/main (3 ref(s) on 2 doc(s), 2 waived)
```

**What to do about a `not-ancestor`/`unresolved` ref.** The hash, not the ref, identifies the signed
content: `ratifiedHash` still verifies the body (`--slice-ready`, `em validate --check-signed-bodies`),
so a dangling ref is a lost *address*, not a lost signature. Going forward, ratify with
[`--no-ref`](#em-slice-ratify-file-slice-key---by-name) in a squash/rebase repo and certify with
`--at <kind>:<id>`; for the existing estate, baseline the keys with `--waive-file` and fail only on
new ones.

**`--json` shape** (`refsSchemaVersion: "1.0"`, versioned independently of the npm package):

- `generator` — `{ name, version }`.
- `file`, `reachableFrom`, `target` (the full sha `--reachable-from` resolved to), `shallow`.
- `checked` — `{ docs, refs }`: docs that carried at least one ref field, and the (doc, field)
  pairs examined, waived or not.
- `results` — `{ sliceKey, path, field, ref, status, detail }[]`, active results (`ancestor`
  included); `field` one of `ratifiedRef | shippedRef | conformedAt`, `status` one of the four
  above, `detail` git's reason or `null`.
- `waived` — the same shape plus `waivedBy: { source: "flag" } | { source: "file", path }`.
- `ok` — `false` when any active result is not `ancestor` (so a shallow clone reads
  `ok: false, shallow: true`).

### `--check-order` (GH #399): the inline-ratification ordering advisory

Inline ratification (a slice drafted, ratified and implemented on one branch — see
[process.md](process.md#inline-ratification-approval-as-the-ratification-session)) drops the
free "spec frozen before code exists" property that came from ratifying in a separate PR. The one
mechanical thing worth checking is the retrofit risk the inline-ratification section names: an
agent builds, then writes the doc to describe what already exists. `--check-order` is that check,
added to the same per-doc, per-commit idiom `em refs` already uses — never a second command.

For every slice doc that carries a `ratifiedRef:` (docs with none, including every doc ratified
`--no-ref`, are not reported — there is no ref to order against), it walks the commits between
the branch's fork point off `--reachable-from` and `ratifiedRef` itself, looking for one that
already touched something other than the slice's own doc:

| Status | Meaning |
|---|---|
| `ratified-first` | No commit up to and including `ratifiedRef` touched anything but the slice's doc — the healthy case |
| `code-before-ratification` | A commit strictly before `ratifiedRef` already touched other files — `commit` names the earliest one. The doc may describe code that already existed rather than the other way round |
| `undecidable` | A shallow clone, a failed git call, **or** `ratifiedRef`'s own commit bundles the doc edit together with other files — a single commit has no decidable order within itself |

**Advisory, full stop (R5 of the 1.20.0 slate).** Commit history is rewritable — a rebase can
make any ordering look clean after the fact — so this is a smoke signal for the human in the PR
review, never a fact to enforce. It is computed only when `--check-order` is passed, it is never
folded into `results`/`ok`, and it **never affects the exit code**: a run can report
`code-before-ratification` or `undecidable` and still exit `0` if the ref-reachability check
itself passes. It is not part of `em validate`, `--slice-ready`, `em slice ratify`, or `em slice
mark-implemented` — none of those commands change behavior because this flag exists.

```bash
$ em refs model.em --reachable-from origin/main --check-order
  ...

ratification order (advisory — never affects exit code):
  code-before-ratification code-first ratifiedRef: 065c937… — commit c08b274 touched code other than slices/code-first.md before 065c937 was ratified — the doc may describe code that already existed rather than the other way round
```

**`--json`** adds one field, only when `--check-order` is passed (plain `em refs --json` is
byte-identical to before GH #399): `orderResults` — `{ sliceKey, path, ratifiedRef, commit,
status, detail }[]`, `commit` set only for `code-before-ratification`, `detail` the same
plain-English reason the text report prints or `null`.

## `em inline-check <file> --base <rev>`

GH #496 (em 1.23.0). Reports a slice that was **ratified inline** against the policy in
[`em-policy.yaml`](policy.md). Inline ratification (the slice doc ratified on the same branch as its
implementation, [process.md](process.md#inline-ratification-approval-as-the-ratification-session))
is allowed for internal slices and not for public-touching ones; this is the PR-time check that
says so. It is its own command, not a mode of `em refs --check-order`, because `em refs` requires
`--reachable-from` and fails on a `ratifiedRef:` not yet on the base branch, which is exactly the
state of a PR under review; and because `--no-ref` docs have no `ratifiedRef:` to order against.

A slice counts as ratified inline when one change set, `git diff <base>...HEAD` (the merge-base
form `em system scope` uses), both

1. **ratified its doc**: `ratifiedHash:` is recorded at HEAD and the sign-off (hash, `ratifiedBy:`,
   `ratifiedOn:`, `version:`) differs from the merge-base, or there was none there. So `--no-ref`
   docs count, and so does a doc withdrawn and signed again over the same text; an `em slice amend`
   re-sign under the same sign-off does not — a prose amendment belongs in the implementation PR.
2. **touched implementation code**: any changed path that is not model or process material. That
   material is: any Markdown or SVG file, `em-policy.yaml` / `ratifiers.yaml`, the workflows
   `em ci init` generates (`.github/workflows/em-*.yml`), and, under the model directory, a `.em`
   file, the `.event-modeling.md` state file, and anything in `slices/`, `contracts/`,
   `model-versions/`, `conformance/`, `storylines/` or `engagements/` — at the model root or inside
   a storyline model's folder.

With nothing ratified in the change set, or no code in it, the command is silent.

| `ratification.inline` | Reported |
|---|---|
| `internal` (default) | a **public-touching** slice (owns a `public` command, event or view), and a slice an **open engagement** lists (`engagements/<slug>.md`, `status: open`) — an engagement's slices are ratified before any of them is built, so one ratified with its code broke that order |
| `never` | **any** slice ratified inline |
| `always` | nothing |

`ratification.inline-violation` sets the severity: `advisory` (default) prints a `warn:` line and
exits 0; `error` prints `error:` and exits 1. With no `em-policy.yaml` the defaults apply. One line
per slice, code `slice-ratified-inline`, naming the slice, the reason (public-touching, in an open
engagement, or policy `never`) and where the policy value came from:

```bash
$ em inline-check model.em --base origin/main
warn: slice-ratified-inline pay was ratified in the same change set as implementation code (1 path(s)); it is public-touching (policy ratification.inline: internal, from default) -- ratify it in a separate doc PR
```

It is not part of `em validate`, `--slice-ready`, `em slice ratify` or `em slice amend`, and `em ci
init` does not generate a job for it (one line for CI: [ci.md](ci.md#em-inline-check-opt-in)). A
`--base` with no merge-base with HEAD (a shallow clone) is a usage error, exit 1.

**`--json`**: `{ inlineSchemaVersion: "1.0", generator, file, base, mergeBase, policy: { inline:
{ value, source }, inlineViolation: { value, source } }, ratified[], codePaths[], findings[], ok }`.
`findings[]` entries are `{ code, sliceKey, path, reason, policySource, message }`, `reason` one of
`public-touching | policy-never | engagement`; `ratified` lists every slice ratified in the change set; `ok` is
`false` only with findings under `inline-violation: error`. Schema `1.0` is new with the command,
so no existing document changed shape.

## `em coverage <file> --tests <dir>`

Mechanizes the one honor-system line in `reference/implement.md`'s definition of done: "every
`INV-<MNEMONIC>-n` has a test that cites its ID" (MIL-130). For each slice whose joined doc's `status` is
`implemented` (MIL-207 — or, with `--include-ready`, also `ready-to-implement`), extracts every
`INV-*` invariant ID the doc's own `## Invariants / Business Rules` or `## Delta` sections
*define* (MIL-149; not every ID its prose elsewhere merely mentions — see **Token format**
below), then scans `--tests <dir>` recursively for lines that cite each ID. Reports, per ID,
**cited** (every citing `file:line`) or **uncovered**. Checks that an ID is *cited* — not that
the citing test is good or passing; test quality stays with review, and test passing stays with
CI (see [ci.md](ci.md#em-coverage-opt-in) for the CI recipe).

**Scope defaults to `implemented` only (MIL-207).** Ratification (`draft` -> `reviewed` ->
`ready-to-implement`) is the hand-off *before* implementation, not a claim that code (or a test)
exists yet — gating on `ready-to-implement` made every ratification PR fail coverage before any
implementing code existed. `--include-ready` opts back into the older, forward-looking scope
(`ready-to-implement` and `implemented`) for a team that wants early visibility into which
invariants will need a citation once implementation starts.

**A later version open over a shipped one is checked at the shipped version.** A shipped slice
stays in scope when its next version is opened (`version: 2` over `shippedVersion: 1`, MIL-283),
but the doc's body is then version 2's, and no test can cite a rule whose code is not written yet.
So for such a doc the invariant IDs are read from the **shipped version's body**: the doc as it was
at the newest commit, reachable from `HEAD`, whose frontmatter `version:` is the shipped version
(found with `git log --follow`, so a doc that moved into a storyline folder is still found). The
text report says so on the slice's line (`invariants of shipped v1, read at a67bc64`). An
invariant the open version adds is not owed until that version ships; one it drops is still owed
until then.

- `--slice <key>` reads the doc **as it stands**: it is the pre-merge check of the version under
  build. So does `--include-ready` for a doc whose status is `ready-to-implement`.
- When the shipped body cannot be read (no git repository, a shallow clone, no commit at the
  shipped version) the doc is read as it stands, the open version's invariants included, and a
  `warn:` line on stderr gives the reason. The check can then ask for too much but never too
  little. In CI, check out with `fetch-depth: 0`; `em ci init` generates the coverage job that way.
- Invariants declared in the model (`invariant` lines) are read from the model as it stands.

Doc resolution is the same note-binding join every other doc-aware command uses
(`resolveSliceDocJoin`, [docJoin.ts](../src/catalog/docJoin.ts)) — the same join `em export`'s
doc field and `--slice-ready` use. A slice with no doc bound, a binding pointing at a missing
file, or unusable frontmatter is simply **not in scope** (none of those can carry an in-scope
status); a bound, usable doc whose `status` isn't in scope is in scope for nothing (reported,
`invariants: []`) rather than silently dropped — see the `--json` shape below.

**Token format.** IDs are hand-authored per docs/slice-doc-schema.md ("give each a stable ID"),
not machine-generated, so no single fixed shape is enforced — the extraction regex matches
`INV-` followed by a run of alphanumeric/hyphen segments, covering both the documented per-slice
mnemonic prefix (`INV-CHK-4`, `INV-CHK-3a` for a rename target — the convention the template
now demonstrates) and older docs' bare running-number IDs (`INV-1`, `INV-2`) predating that
convention. Only the doc's own `## Invariants / Business Rules` section and `## Delta` section
(whose Added/Modified/Renamed requirement subsections legitimately introduce/rename IDs "from
Invariants below") count as *defining* an ID for that slice — an ID appearing only in another
section's prose (Dependencies, Open Questions, ...) is a citation-worthy mention, not an
attribution, and is **not** collected into that slice's own coverage ledger; the ID still belongs
to whichever slice's doc actually declares it under its own `## Invariants` (MIL-149). And within
that section, only the bullet's/subheading's own line counts as the definition — not a wrapped
continuation line or a bare paragraph, either of which may legitimately cite a sibling slice's ID
while explaining this doc's own rule (MIL-155). Citation matching is word-boundary-anchored so
`INV-KEY-1` never matches inside `INV-KEY-12`.

**Model-declared invariants first (MIL-265).** An ID declared in the model by an `invariant`
line (see [dsl.md](dsl.md#invariants)) belongs to the slice of the element that declares it,
full stop: each in-scope slice's ledger lists its elements' model-declared IDs first (document
order), then the IDs its doc defines that the model does not declare anywhere. A model-declared
ID cited in another slice's doc is never credited to that slice — the MIL-149/155 cross-credit
class is closed at the root for anything migrated into the model. A model with no `invariant`
line produces byte-identical output to 1.13.

| Flag | Effect |
|---|---|
| `--tests <dir>` | Directory to scan recursively for test files citing invariant IDs (**required**) |
| `--strict` | Exit non-zero if any invariant ID has zero citations (CI) |
| `--include-ready` | Also count `ready-to-implement` docs, not just `implemented` (MIL-207, forward-looking report) |
| `--slice <key>` | Report only this slice ([slice key](#slice-keys)), whatever its status — see **Scoped check** below (MIL-255) |
| `--json` | Print a JSON document instead of the text report |

```bash
em coverage model.em --tests test/                 # advisory — exits 0 regardless of uncovered IDs
em coverage model.em --tests test/ --strict         # CI gate — exits 1 on any uncovered ID
em coverage model.em --tests test/ --json           # machine-readable form
em coverage model.em --slice checkout --tests test/ --strict   # pre-merge definition-of-done check for ONE slice
```

**Scoped check: `--slice <key>` (MIL-255).** The default form covers only slices already flipped
to `implemented`, so it is a *regression* check, not the definition-of-done check: the slice
under build is still `ready-to-implement` until the merge-time flip, so the default form reports
it `inScope: false`, checks nothing, and exits 0. `--include-ready` is no substitute — it counts
every `ready-to-implement` doc, so `--strict` fails on every ratified slice nobody has started.
`--slice <key>` reports only that slice's invariants, whether its doc is `ready-to-implement` or
`implemented` (so `--include-ready` is not needed with it), and `--strict` exits non-zero only
if *that* slice has an uncited invariant. The key is a [slice key](#slice-keys), as `em export --slice`
takes; an unknown key is an error (exit 1, `no slice with export key "<key>"`), never a
vacuously passing empty report. A **continuation key** (MIL-208, an `again` view instance)
resolves to its originating slice — whose doc carries the invariants — and the text output says
`continuation of "<originating>"` (the same `continuationOf` `--slice-ready` reports). A slice
whose doc is `draft`, `reviewed`, unbound, or has unusable frontmatter is **not in scope**
and nothing is checked: without `--strict` that is advisory (the message `slice "<key>" is not
in scope (<status>) — nothing checked` on stdout, exit 0), but **with `--strict` it exits 1**
(message on stderr) — a strict pre-merge check must never pass vacuously. A slice that *is* in
scope but whose doc defines zero invariants is a legitimate pass (exit 0 under `--strict`); its
text output says `checked — the doc defines 0 INV-* invariant IDs`, so it is distinguishable
from "nothing checked". Ratification itself is gated separately by `--slice-ready`. The
whole-model error guard is unchanged: a model with errors anywhere is refused. The MCP
`coverage` tool takes the same optional `slice` input.

```bash
# before merging the PR for slice "checkout" (still ready-to-implement):
em coverage model.em --slice checkout --tests test/ --strict
```

The generated CI coverage job (`em ci init`) runs the *default* form, so it does not cover a
slice's own PR (that slice is not `implemented` until the merge-time flip) — the scoped check is
the pre-merge one, run by the implementing agent per `reference/implement.md` §5.

**Advisory by default** — a model with uncovered invariant IDs is not, by itself, a build
failure; `--strict` is the opt-in CI gate (unlike `em ledger`, where every finding is already a
defect once you've opted into running the command at all).

A model that doesn't compile is reported with its diagnostics, same as every other command — it
can't be coverage-checked. A missing `--tests <dir>` is a hard CLI error **unless nothing is in
scope** (MIL-207): with zero `implemented` docs (zero `ready-to-implement` too, under
`--include-ready`) there's nothing yet to cite, so a fresh scaffold or a doc-only ratification
PR reports `0 invariant(s) checked, 0 uncovered` (exit 0, even under `--strict`) with a one-line
stderr `warn:` that the directory doesn't exist yet, instead of failing outright.

Example output:

```
$ em coverage model.em --tests test/
slice "checkout" (implemented):
  cited     INV-CHK-1
              test/checkout.test.ts:42
  uncovered INV-CHK-2
2 invariant(s) checked, 1 uncovered
$ echo $?
0
$ em coverage model.em --tests test/ --strict
...
$ echo $?
1
```

**`--json` shape** (`coverageSchemaVersion: "1.3"`, versioned independently of the npm package
and every other command's own schema):

- `generator` — `{ name, version }` of the tool that produced the document.
- `file` / `testsDir` — the inputs, verbatim.
- `includeReady` — whether this run counted `ready-to-implement` docs too (MIL-207,
  `--include-ready`), `false` by default.
- `slice` / `continuationOf` — (1.2, MIL-255, additive) the `--slice <key>` as requested, and
  the originating slice's key when it was a continuation key; both `null` on an unscoped run.
  When `slice` is set, `slices` holds only the resolved slice's entry. **A consumer of the
  scoped document must read that entry's `inScope` as well as `ok`:** `ok` keeps its meaning
  (zero uncovered IDs), so `ok: true` with `inScope: false` means nothing was checked (the CLI's
  `--strict` exits 1 in that case, but the document itself is unchanged).
- `ok` — `true` when every in-scope invariant ID has at least one citation (advisory verdict;
  independent of whether `--strict` was passed).
- `summary` — `{ totalInvariants, cited, uncovered }`, across every in-scope slice.
- `slices` — `{ key, status, docReason, inScope, invariantsFrom, invariantsNote, invariants }[]`, one entry per slice in the
  model EXCEPT a continuation slice (MIL-208 — an `again` view instance with no doc of its own):
  it has nothing of its own to cite (its invariants, if any, live in the originating slice's own
  doc, already listed under that key), so it's omitted entirely rather than duplicating the
  originating slice's row under a second key. Every other slice appears, including out-of-scope
  ones, for transparency:
  - `status` — the joined doc's `status`, or `null` when no usable doc was found.
  - `docReason` — the `resolveSliceDocJoin` join reason behind a `null` `status`:
    `"no-doc-bound"`, `"binding-missing-file"`, or `"frontmatter-invalid"` — or `null` when the
    doc joined cleanly (whether or not the slice is in scope; a `draft` slice with a perfectly
    good doc still has `docReason: null`). Lets a reader tell "nothing bound yet" apart from
    "bound but broken" without re-deriving the join.
  - `inScope` — `true` only when the doc was found, usable, and `status` is `implemented` (or,
    with `includeReady`, also `ready-to-implement`).
  - `invariantsFrom` — (1.3, additive) `{ version, commit }` when the IDs were read from the
    shipped version's body in git history, `null` when they were read from the doc as it stands.
  - `invariantsNote` — (1.3, additive) why a doc with a later version open over its shipped one
    was read as it stands all the same, or `null`.
  - `invariants` — `{ id, cited, citations }[]`, empty for an out-of-scope slice. `citations` is
    `{ file, line }[]`, relative to `testsDir`.

## `em status <files...>`

One deterministic command that answers "what state is the system in" over one or more models
(MIL-163) — the rollup a reader currently has to assemble by hand from the README's Slices
table, a conformance report, and `.event-modeling.md` (two of which are hand-maintained or
regenerated on demand). Pure aggregation over facts every other `em` command already computes —
nothing here re-derives a rule another module owns:

- **slices by lifecycle status** — the same doc join `em export`/`em coverage` use
  (`resolveSliceDocJoin`), bucketed into the 4 canonical statuses
  (`draft`/`reviewed`/`ready-to-implement`/`implemented`) plus `no-doc` (nothing bound at all, or
  a binding naming a missing file) and `frontmatterInvalid` (a doc *was* bound and found, but its
  frontmatter is missing or malformed — kept distinct from `no-doc`, since "nothing was ever
  referenced" and "something's referenced but broken" are different states worth telling apart)
  and `unknown` (a found, *usable* doc whose `status` isn't one of the 4 canonical strings). A
  continuation slice (MIL-208 — an `again` view instance with no legacy doc of its own) leaves
  every bucket above — the originating slice's own fact already counts that status once — and is
  tallied instead in the separate top-level `continuations` count (see the JSON shape below).
- **`driftSignal` breakdown** — the same status/`implementedIn`/`conformedVersion` coherence
  classification `em export`'s `slice.doc.driftSignal` carries (`catalog/driftSignal.ts`):
  `inSync`, `neverImplemented`, `unpropagatedDelta`, `implementedWithoutLink`, `uncertified`
  (added in schema `1.5`, MIL-214 — `status: implemented` with a link but no matching
  `conformedVersion`, the normal post-ship-before-first-conform state), tallied across every
  slice with a usable doc. Two buckets exist for "nothing to classify," mirroring the status
  split above: `notApplicable` (no doc found at all) and `frontmatterInvalid` (a doc found, but
  unusable) — always equal to `slices.byStatus.frontmatterInvalid`, since it's the same slices in
  both dimensions.
- **`unruledFindings` per model** (added in schema `1.5`, MIL-214) — unruled (`locus: null`)
  conformance findings in scope (every `implemented` slice; a `slice: null` finding counts as in
  scope for all of them) from the `conformance/<date>-findings.json` beside that model's recorded
  `Last conformance:` report — when the exact sibling is absent, counted across every same-revision findings file (GH #391); `null` only when neither exists (a report predating
  `em conform-findings`, the migration path).
- **invariant coverage totals** — `em coverage`'s own report builder, summed across every input
  model. Opt-in: only computed when `--tests <dir>` is given (see below).
- **open `issue` markers + unchecked Open Questions** — the same `issue "text"` predicate
  `em validate --list-issues` counts, and the same GFM-task-list count
  (`slices/<key>.md`'s `## Open Questions`) `--slice-ready`'s gate reads. A doc shared by several
  slices via MIL-121 `covers:` cross-binding (one doc ratifying coverage for more than one slice)
  is only counted **once** — an Open Question belongs to the doc, not to each slice bound to it,
  so a shared doc's single unresolved question doesn't inflate the total once per covering slice.
- **the implementation constitution, present or absent** (MIL-202) — existence only, per model.
  Resolution (one locator, shared with `em upgrade`): walk up from the model's directory looking
  for a `.specify/` directory; if one is found, the document is `<root>/.specify/memory/constitution.md`
  (spec-kit's own slot — it wins whenever it exists); otherwise, or when that slot is empty, it's
  `<modelDir>/constitution.md`, where `em scaffold` writes it. Symlinks are followed (a repo-root
  constitution linked in beside the model counts; a dangling link doesn't). An `absent` report
  names every path tried. `em` never opens the file: a blank stock template and a fully answered, ratified
  constitution are indistinguishable here **by design** — judging content is a human's job (and
  keeps the core deterministic and LLM-free).
- **last-conformance revision, with computed commits-behind-HEAD** — reads each model's sibling
  state file's `Last conformance:` marker (`stateFile.ts`, same parser `em conform-scope`/
  `em state read` use), then walks `git rev-list --count <revision>..HEAD` in the target repo
  (the same injectable-git-runner convention `em conform-scope`'s own walk uses) — see `--repo`
  below for which repo that is.

A missing sibling state file is routine, not an error (not every model has reached the
`conform` phase) — that model's conformance entry just reports `hasStateFile: false`. A git
failure (not a repo, unknown revision), an unparseable state file, or a state file whose own
`Model file:` bullet names a *different* file are all carried as that entry's own `error` string
rather than aborting the whole rollup — `em status` is a soft report, not a gate, and one model's
broken conformance history shouldn't hide every other model's numbers. The `Model file:` check
matters because a state file is shared by every `.em` in its directory but describes exactly one
of them: without it, a `conform-scope --seed-asis` scratch copy (`checkout-asis.em`, sitting next
to `checkout.em`) would silently inherit `checkout.em`'s own conformance record just for being a
sibling file — `em status checkout-asis.em` instead reports `lastConformance: null` and an
`error` naming the mismatch.

Every input model must still compile without errors — same convention as `em glossary`/
`em catalog`: `em status` refuses (exits non-zero, prints each offending file's diagnostics)
if any input file has one, since there's no slice list to aggregate from a model that didn't
compile. Doc-join diagnostics (`binding-missing-file`/`frontmatter-invalid` warnings, the same
ones `em export`'s doc join raises) are never fatal, but they're never silently dropped either —
each is printed to stderr (tagged with the file it concerns) and carried in `diagnostics` in the
JSON document below, so a `frontmatterInvalid` count in `slices.byStatus` always has a matching
diagnostic explaining exactly which doc is broken and why.

Multiple input files are also when `em status` checks for a **cross-model slice-doc collision**
(MIL-160, see [Multi-model projects](#multi-model-projects) above): two files sharing a
directory whose compiled slice keys overlap would both resolve to the same `slices/<key>.md`.
When that happens, a `cross-model-slice-doc-collision` warning (also never fatal) is printed and
added to `diagnostics`, same channel as the doc-join warnings above.

**Deterministic core.** No LLM calls, no wall-clock timestamps in the output — byte-identical
for the same models/tests/git state, same posture as `em export`/`em diff`.

| Flag | Effect |
|---|---|
| `--tests <dir>` | Directory to scan for `INV-*` test citations — enables invariant coverage totals (omitted: `invariants` is `null`). Missing dir: an error only when at least one model has an `implemented` doc in scope (MIL-207) |
| `--repo <path>` | Git repo to compute commits-behind-HEAD in (default: each model's own directory — the common single-repo project case; pass this when the implementation lives in a different repo, same convention as `em conform-scope --repo`) |
| `--json` | Print a JSON document instead of the text report (see below) |
| `--md` | Print a markdown block suited for README embedding |
| `--badge` | Print a generated SVG badge |
| `-o, --out <path>` | Write the output to a file instead of stdout |

`--json`/`--md`/`--badge` are mutually exclusive (a clear usage error if more than one is
passed); the default with none of them is the text report.

```bash
em status model.em                              # text report, no invariant coverage
em status model.em --tests test/                # text report, invariant coverage included
em status model.em --tests test/ --json          # machine-readable form
em status model.em --md                          # markdown block for a README
em status model.em --badge -o status.svg         # generated SVG badge, written to a file
em status checkout.em billing.em --tests test/   # aggregate over several models
```

Example text report:

```
$ em status model.em --tests test/
8/8 implemented · 20/20 invariants covered · 0 open issues · last conformed abc123f — 0 commits and 0 slice-PRs behind HEAD

slices: 8 total — 8 implemented, 0 ready-to-implement, 0 reviewed, 0 draft, 0 no doc, 0 frontmatter invalid, 0 unknown status
driftSignal: 8 in-sync, 0 never-implemented, 0 unpropagated-delta, 0 implemented-without-link, 0 uncertified, 0 n/a (no doc), 0 n/a (frontmatter invalid)
invariants: 20/20 covered (0 uncovered) — test/
issues: 0 open issues, 0/0 open question(s) unchecked
public-touching slices without a meaning confirmation: 0
conformance: last conformed abc123f — 0 commits and 0 slice-PRs behind HEAD
constitution: present
model version: v2 — certified v1 @ 8f12ed8
```

A `doc issues: N warning(s) — see diagnostics (<codes>)` line is appended when any doc-join
diagnostic was raised (see `diagnostics` below) — omitted entirely when there are none, same
"nothing to report" convention as the rest of the detail block.

The first line is the rollup MIL-163 was written to make printable — `8/8 implemented · 20/20
invariants covered · 0 open issues · last conformed <rev> — N commits and M slice-PRs behind
HEAD` (the "N commits and M slice-PRs" clause is MIL-164). For more than one input model, that
line's conformance clause reports the *first* file's entry (a single-model invocation is the
common case it's written for); the full per-model breakdown is always in the detail block below
it, and in `--json`, regardless of file count.

**Slice-PRs behind HEAD** (MIL-164) is the count of slices whose bindings manifest or bound doc's
`implementedIn:` names a path the target repo has changed since `Last conformance:`'s revision —
the same candidate-slice computation `em conform-scope` makes for one model at a time (its
bindings-file match and `implementedIn`-prefix match against
`git diff --name-only <revision>..HEAD`), rolled up here to a single number: "how many slices
likely shipped code since the last conform sweep, and so are due a fresh evidence walk." A slice
whose `implementedIn` is a URL (a PR/commit link, no path information) counts only through its
bindings manifest, same as `em conform-scope`'s own rule (GH #523: before 1.24.0 such a slice never
counted, so the number was always 0 for a project whose slices were flipped by
`em slice mark-implemented`).

**Code in several repositories** (since 1.24.0, GH #533). For a model with a
[`code-map.yaml`](code-map-schema.md), or whose `Last conformance:` records
[one revision per repository](#one-revision-per-repository), each repository is compared at its
own recorded revision. `commitsBehindHead` and `slicePRsBehindHead` are then totals, and the
entry gains `repos: [{ repo, revision, commitsBehindHead, error }]`, one per repository. A
repository that cannot be compared (no checkout on this machine, no revision recorded for it)
has its reason in `repos[].error` and is left out of the totals; the text line then ends
`(1 of 2 repos compared — not storefront-web)`. Only when no repository can be compared is the
entry's own `error` set. `repos` is absent for a single-repository model, whose entry is
unchanged. Repo ids resolve as in [`em conform-scope`](#em-conform-scope-file); `--repo` is
repeatable as `<id>=<path>`.

Like `commitsBehindHead`, it's
`null` exactly when the conformance record couldn't be verified at all (see `error` below) — a
`null` here is never the same fact as "0 slice-PRs behind," so it's never coalesced to 0.

**`--json` shape** (`statusSchemaVersion: "1.14"`, versioned independently of the npm package and
every other command's own schema — this is also the exact document the MCP `status` tool returns,
see [mcp.md](mcp.md)):

```json
{
  "statusSchemaVersion": "1.14",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "files": ["model.em"],
  "slices": {
    "total": 8,
    "byStatus": {
      "draft": 0, "reviewed": 0, "readyToImplement": 0, "implemented": 8, "shipped": 8,
      "noDoc": 0, "frontmatterInvalid": 0, "unknown": 0
    },
    "nextOpen": []
  },
  "continuations": 0,
  "driftSignal": {
    "inSync": 8, "neverImplemented": 0, "unpropagatedDelta": 0, "implementedWithoutLink": 0,
    "uncertified": 0, "notApplicable": 0, "frontmatterInvalid": 0
  },
  "invariants": { "testsDir": "test/", "total": 20, "cited": 20, "uncovered": 0 },
  "issues": { "openIssues": 0, "openQuestionsTotal": 0, "openQuestionsUnchecked": 0, "queuedQuestions": 0 },
  "conformance": [
    {
      "file": "model.em",
      "modelDir": ".",
      "hasStateFile": true,
      "lastConformance": { "date": "2026-08-01", "revision": "abc123f", "partial": false },
      "unruledFindings": 0,
      "repo": ".",
      "commitsBehindHead": 0,
      "slicePRsBehindHead": 0,
      "constitution": { "present": true, "path": "constitution.md" },
      "error": null
    }
  ],
  "modelVersion": [
    {
      "file": "model.em",
      "design": 2,
      "certified": { "version": 1, "at": "8f12ed8", "on": "2026-08-01" },
      "drifted": false,
      "changes": { "hashChanged": false, "slices": [] }
    }
  ],
  "emVersion": [
    { "file": "model.em", "recorded": "1.12.0", "installed": "1.13.0", "behind": true }
  ],
  "owners": [
    { "file": "model.em", "key": "checkout", "owner": "Team Checkout" },
    { "file": "model.em", "key": "billing", "owner": null }
  ],
  "system": { "manifest": "../../system.yaml", "consumerNotAdapted": 0 },
  "publicSlicesUnconfirmed": 0,
  "engagements": { "open": 1, "slugs": ["loans"] },
  "roster": "absent",
  "diagnostics": []
}
```

`invariants` is `null` when `--tests <dir>` wasn't given. `conformance` has one entry per input
file, in argument order; a model with no sibling state file reports `hasStateFile: false`,
`lastConformance: null`, `unruledFindings: null`, `commitsBehindHead: null`,
`slicePRsBehindHead: null`, `error: null` —
not an error, just nothing to report yet. `error` is also set (non-null) — with
`lastConformance`/`commitsBehindHead`/`slicePRsBehindHead` all `null` — when the state file's own
`Model file:` bullet names a different file than the one being reported on (see above); a
consumer that needs to tell "no history yet" apart from "history exists but couldn't be
attributed/verified" should check `error`, not just `lastConformance`.

`lastConformance.partial` (added in schema `1.5`, MIL-214) is `true` when the marker was recorded
via `em state set-conformance --partial` — findings were still outstanding when the marker was
written (see [`em state set-conformance`](#em-state-set-conformance-revision-dir) below).
`unruledFindings` (added in schema `1.5`, MIL-214) is the count described above — `null` when no
findings JSON exists beside the recorded report.

`policy` (added in schema `1.13`, GH #493) is one entry per input model: `{ file, policyFile, invalid,
merge, review, ratificationInline, ratificationInlineViolation, amendmentProseSections, ratifiers,
reviewers }`. Each key from `em-policy.yaml` ([policy.md](policy.md)) is `{ value, source }`, `source`
being the policy file's path (as reached from the input) or `"default"`; `ratifiers`/`reviewers` carry
the entry count (`null` = no list, unrestricted). `policyFile` is `null` with no file; `invalid` is
`null`, or the list of `policy-invalid` messages when the file is unusable (status itself still
succeeds). The text report prints a `policy:` block per model. Only `merge` and
`amendment.prose-sections` change any behaviour today; the rest are reported.

`roster` (added in schema `1.12`, GH #259) is `"present"`, `"absent"` or `"invalid"`: whether a
[roster](slice-doc-schema.md#who-may-ratify) (`em-policy.yaml` lists or a legacy `ratifiers.yaml`) governs `em slice ratify --by` /
`em slice review --by` for the first input model (`invalid` = found but unusable; both commands
refuse until it is fixed). The text report prints `roster: <state>`.

`slices.nextOpen` (added in schema `1.11`, GH #285) lists each slice whose next version is open
(`draft`/`reviewed`/`ready-to-implement`, `version` above `shippedVersion`) over a shipped one:
`{ file, key, shippedVersion, version, status }`. Those slices still count once in `byStatus.draft`
(their working status); the text report adds a line `  <key>: implemented (v<N>) · draft v<N+1>
open` under the `slices:` line for each, so they are not read as never implemented.

`issues.queuedQuestions` (added in schema `1.10`, GH #236; re-sourced in 1.17.0, GH #253) is the
number of questions `em slice defer` has deferred to a later version across the model's docs (each
doc's `## Open Questions` items deferred past its `version`, plus anything 1.16's defer still has
queued in `.event-modeling.md`; summed over every slice with a doc, continuations excluded) — known
work waiting on the next versions. The text report adds `, N deferred to a later version` to the
issues/open-questions line and `--md` to its `Open questions` row.

`continuations` (added in schema `1.4`, MIL-208) is the count of continuation slices (`again`
view instances with no legacy doc of their own) across every input file — excluded from every
`slices.byStatus`/`driftSignal` bucket above (the originating slice's own fact already counts
that status/drift once) but still real slices on the timeline, so tallied here rather than
silently dropped from the total. The text/`--md` reports show it on its own line/row.

`constitution` (added in schema `1.3`, MIL-202) is per model, inside its `conformance[]` entry:
`present` is a plain existence check, and `path` is the **expected** location — set whether or not
the file is there (the primary location when absent, the one found when present). It is expressed relative
to that entry's own `modelDir`, always with `/` separators, so the document stays
machine-independent: `constitution.md` for a model with no spec-kit above it,
`../../.specify/memory/constitution.md` for a model two directories below a spec-kit root.
`join(modelDir, path)` reconstructs the real location. The text report prints
`constitution: present` or `constitution: absent (<every path tried>)` per model (labelled
`constitution (<file>):` when there's more than one input), and `--md` carries a matching
`Constitution` row.

`modelVersion` (added in schema `1.6`, MIL-218) has one entry per input file — `design` is the
highest bumped `model-versions/*.json` version (`null` if never bumped), `certified` names the
most recently CERTIFIED design version (which need not equal `design` itself — a later bump can
outrun certification), and `drifted`/`changes` are the same `modelVersionDrift` predicate `em
validate`'s `model-version-stale` warning and the `em slice ratify`/`reratify` advisory read:
`drifted: true` when the `.em` file's content hash and/or the slice-version vector has moved
since `design` was bumped (`changes.hashChanged`, `changes.slices: [{ key, from, to }]`).
`drifted` is always `false` when `design` is `null` — nothing to be stale against. The text
report prints one `model version: v<N> — certified v<M> @ <rev>` line per model (`never bumped`
when `design` is `null`, ` (drifted since bump)` appended when `drifted` is `true`), labelled
`model version (<file>):` when there's more than one input; `--md` carries a matching `Model
version` row. See [model-versions.md](model-versions.md).

`emVersion` (added in schema `1.7`, MIL-219) has one entry per input file whose state file
resolved (skipped entirely, not a `null` placeholder, when the state file is missing or fails to
parse — same non-fatal treatment `modelVersion`'s per-file resolution gets) — `recorded` is the
state file's `Em version:` bullet verbatim (`null` for the `unknown` sentinel, including a state
file that predates the bullet entirely), `installed` is the em actually running, and `behind` is
`true` only when `recorded` parses and is strictly older than `installed` (never `true` off an
unparseable/absent `recorded` — "can't prove it's behind" reads the same as "not behind" for a
warn-only advisory; `em upgrade` is the actual authority on whether a repo needs work). The text
report prints one `em version: recorded <x>, installed <y>` line per model (` — behind, run \`em
upgrade\`` appended when `behind`), labelled `em version (<file>):` when there's more than one
input; `--md` carries a matching `Em version` row. `em skill check` prints the same behind-advisory
line, independently, for its own `[path]` argument's state file. See [upgrading.md](upgrading.md).

`owners` (added in schema `1.2`, MIL-171) is a flat, one-entry-per-slice list across every input
file — `owner` is the slice's bound doc's `owner:` frontmatter verbatim, `null` when absent or
when no doc was found at all. Never deduped: two slices sharing one doc via MIL-121 `covers:`
legitimately share the same owner, and each still gets its own entry.

`system` (added in schema `1.8`, MIL-239) is `null` unless a `system.yaml` sits above the first
input file. `em status` walks up from that file's directory, stopping at the repository root (the
first directory holding `.git`), and no flag is needed. When one is found it runs the full
[`em system`](#em-system-manifest) verification and reports the manifest path (as reached from
the first input, never absolutized) and `consumerNotAdapted`, the number of `consumes` bindings
that raised [`consumer-not-adapted`](#em-system-manifest). The text report adds
`consumer adaptation: N not adapted (<manifest>)`. A manifest that can't be loaded gives
`system: null` plus a `warn:` line on stderr; `em system` is the command that reports why. `em
status` itself still exits 0: the count is a fact, and the gate is `em system` (see
[ci.md](ci.md#em-system-consumer-adaptation-the-release-blocker)).

`publicSlicesUnconfirmed` (added in schema `1.8`, MIL-238) counts public-touching slices — owning
at least one `public` command, event or view — whose doc is `ready-to-implement` or
`implemented` but records neither `meaningConfirmed: true` nor a `contractChange:` (ratified
before the API-first gate, or edited by hand). Continuation slices are skipped. The text report
prints `public-touching slices without a meaning confirmation: N` after the `issues:` line. To
clear one, re-run `em slice ratify` with the same `--by`/`--on` plus `--meaning-unchanged` or
`--contract-change "<why>"`; a shipped slice is confirmed at its next `em slice reratify`.

`engagements` (added under schema `1.8`, MIL-268) is `{ open, slugs }`: the engagement files
beside the input models (`<model dir>/engagements/<slug>.md`, see
[`em engagement`](#em-engagement)) whose frontmatter says `status: open` and whose `model:` is
one of the input files, slugs sorted. One scan
per distinct model directory; an unparseable file is skipped (`em engagement status` names the
problem). The text report always prints `open engagements: N`, followed by ` (<slugs>)` when N
is not zero.

`diagnostics` (added for the PR #116 review pass) carries every doc-join warning
(`binding-missing-file`/`frontmatter-invalid`) raised while resolving each slice's doc, across
every input file: `{ file, severity, code, message, line, refs }` — the same serialized shape
`em export`/`em diff --json` use, plus `file` since this is a multi-model surface. Empty when
every bound doc joined cleanly.

**`--md`** prints a small `| Metric | Value |` table — one row each for slices, invariants, open
issues, open questions, and one "Last conformed" and one "Constitution" row per input model (a single label when there's
one model, `Last conformed (<file>)` per model when there's more than one). It's a plain block,
not marker-managed like `em slice index`'s README table — where (or whether) to embed it is left
to the caller.

**`--badge`** prints a self-contained, dependency-free flat-style SVG badge (`em status` on the
left, a compact `N/M implemented · N/M invariants · N issues` message on the right). Color
contract:

| Color | Meaning |
|---|---|
| red `#e05d44` | A genuine problem: an open issue, an uncovered invariant, a `frontmatterInvalid` doc, or `implementedWithoutLink` drift (a doc claiming `implemented` with nothing linking to it). |
| yellow `#dfb317` | Things are merely in flight, **or conformance couldn't be verified**: not every slice implemented yet, an unchecked Open Question, any model with `commitsBehindHead > 0` or `slicePRsBehindHead > 0` (MIL-164), or any conformance entry carrying a non-null `error` (an unresolvable revision, an unparseable state file, a `--repo` that isn't a git repo, or a state-file `Model file:` mismatch). |
| green `#4c1` | Otherwise. |

The yellow/`error` rule (added for the PR #116 review pass) matters because `commitsBehindHead`/
`slicePRsBehindHead` are `null` both when conformance is genuinely current-and-unverified-for-
another-reason *and* when they simply couldn't be computed — those are different facts, and
`null ?? 0` must never be allowed to read as "0 behind" and paint the badge green. A model with
**no conformance history at all** (`hasStateFile: false`, or `Last conformance: never` — both
`error: null`) is deliberately NOT covered by that rule: it's a legitimate, unremarkable state
("hasn't reached the `conform` phase yet," not "broken"), so it stays eligible for green same as
before. Badge text width is a fixed per-character estimate, not a real font-metrics table —
legible, not a claim of pixel parity with shields.io.

## `em freshness <file>`

Standalone surface for exactly one clause of `em status`'s rollup (MIL-164): "last conformed
`<rev>` — N commits and M slice-PRs behind HEAD" for a single model, without compiling the rest
of the state-of-the-system report. Reuses the same `resolveConformanceEntry`/conform-scope
machinery `em status`'s conformance column does — this is a thinner presentation over the exact
same facts, not a second implementation of them.

| Flag | Effect |
|---|---|
| `--repo <path>` | Git repo to compute behind-HEAD in (default: the model's own directory). Repeatable as `--repo <id>=<path>` for a model whose code is in several repositories |
| `--json` | Print a JSON document instead of the text line |

```bash
em freshness model.em                    # last conformed abc123f — 2 commits and 1 slice-PR behind HEAD
em freshness model.em --repo ../service   # compute behind-HEAD against a different repo
em freshness model.em --json              # machine-readable form
```

The model must compile without errors (same refusal convention as `em status`). Doc-join
diagnostics (`binding-missing-file`/`frontmatter-invalid`) are printed to stderr, non-fatal, same
as `em status`.

**`--json` shape** (`freshnessSchemaVersion: "1.3"` — this is also the exact document the MCP
`freshness` tool returns, see [mcp.md](mcp.md)): the envelope wraps the model's single
`ConformanceEntry` verbatim, the same shape one entry of `em status --json`'s `conformance[]`
array carries:

```json
{
  "freshnessSchemaVersion": "1.3",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "file": "model.em",
  "modelDir": ".",
  "hasStateFile": true,
  "lastConformance": { "date": "2026-08-01", "revision": "abc123f", "partial": false },
  "unruledFindings": 0,
  "repo": ".",
  "commitsBehindHead": 2,
  "slicePRsBehindHead": 1,
  "constitution": { "present": true, "path": "constitution.md" },
  "error": null
}
```

`lastConformance.partial`/`unruledFindings` (added in schema `1.2`, MIL-214) ride along the same
way `constitution` does — see [`em status`](#em-status-files) above for what they mean.

`constitution` (added in schema `1.1`, MIL-202) is the same per-model fact `em status` reports —
carried because this document *is* one `ConformanceEntry`, not because staleness has anything to
do with house rules. See [`em status`](#em-status-files) for what it means.

## `em metrics <file>`

The four pilot metrics named in advance (MIL-170, see [usage-data.md](usage-data.md)):
ratification turnaround, conform-cycle cadence + finding counts, status-vs-reality disagreement,
and whether the readiness gate changes what gets built — computed from git history over a
revision range, `--from <rev>` (required) through `--to <rev>` (default `HEAD`). The first three
are deterministically computable from what's already in the repo; the fourth is not (see below).

`<file>` is an anchor `.em` file, used only to locate `slices/`, `conformance/`, and
`.event-modeling.md` relative to it — same "never parsed or compiled" convention as `em ledger`.

| Flag | Effect |
|---|---|
| `--from <rev>` | Baseline revision (required) |
| `--to <rev>` | Compare revision (default: `HEAD`) |
| `--json` | Print a JSON document instead of the text report |

```bash
em metrics model.em --from v1.0                  # v1.0 through HEAD
em metrics model.em --from v1.0 --to v1.1         # two tags
em metrics model.em --from HEAD~50 --json          # machine-readable form
```

**Deterministic.** Every date comes from git's own commit-date formatting (`--date=format:...`,
which renders using the timezone recorded WITH the commit — identical on any machine, unlike
`--date=format-local`), and nothing reads "now": the same repository and the same `--from`/`--to`
range produce byte-identical output, run twice, on any machine.

**Metric 1 — ratification turnaround.** Per slice, the two lifecycle gaps: days from the commit
that first set `reviewedOn:` (i.e. `em slice review`) to the commit that first set `ratifiedOn:`
(`em slice ratify`) within the range, and from that commit to the one that first set
`implementedIn:` (`em slice mark-implemented`). Derived by walking `slices/<key>.md`'s commit
history in the range and diffing each touched revision's doc against the one before it — a slice
re-ratified more than once within the same range reports only its first review-to-ratify-to-
implement cycle (a documented simplification, not every possible cycle). Reported as
median/min/max/count across all slices with a resolvable gap, plus the full per-slice table
(dates `null` when that field's appearance commit falls outside the range).

**Metric 2 — conform cadence + findings.** Every `conformance/<date>-report.md` added within the
range: its date (from the filename — the conform run's own record of when it ran), the commit
that added it, the finding/ruled/unruled counts from its sibling
`conformance/<date>-findings.json` (MIL-214) when one exists **at `--to`** (the range's end, so a
findings record filled in over several commits after the report itself lands is still counted),
and the revision it was run against — taken from that findings file's own `revision` field when
present, else the `Last conformance:` marker read from `.event-modeling.md` **at the adding
commit** when its `report:` value names this same report. `daysSincePrevious` is the gap to the
previous report in the range (`null` for the first); `medianCadenceDays` is the median of those
gaps.

**Metric 3 — status-vs-reality disagreement.** A small time series, one point per commit in the
range that touched `slices/*.md` or `.event-modeling.md`: at that commit, the count of
`status: implemented` slice docs whose `driftSignal` (see [`em status`](#em-status-files)) is
`implemented-without-link` or `uncertified` (`disagreementCount` — status claims more than the
doc can back up), and the count that are `unpropagated-delta` (`unpropagatedCount` — an expected,
not-yet-shipped re-ratification in flight, reported separately since it isn't a disagreement).
`current` repeats the same computation at `--to`.

**Metric 4 — readiness-gate effect.** Whether the readiness gate (a slice reaching
`ready-to-implement` before it's built) actually changes what gets built is **not computable from
git history alone** — answering it needs a counterfactual (what would have shipped without the
gate) that doesn't exist in any one repository's commit log. The text report prints exactly the
line `Readiness-gate effect: not computable from history — see docs/usage-data.md`; the JSON
carries `readinessGateEffect: null`. No proxy metric is substituted for it.

**Metric 5 — seam crossings** (`metricsSchemaVersion` 1.1, MIL-240). The number of commits in
`--from..--to` whose change set (the commit against its first parent) altered a producer's
public surface or contract file **and** a consuming model's design dir together, the same rule
[`em system scope`](#em-system-scope) gates pull requests with, applied per commit to the models
committed at that revision. `Em-Upgrade:` commits never count. The text report prints
`Seam crossings:` and the full hashes, oldest first; the JSON carries
`seamCrossings: { count, commits }` (`{ "count": 0, "commits": [] }` for a single-model repo).

**`--json` shape** (`metricsSchemaVersion: "1.1"` — this is also the exact document the MCP
`metrics` tool returns, see [mcp.md](mcp.md)):

```json
{
  "metricsSchemaVersion": "1.1",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "from": "v1.0",
  "to": "HEAD",
  "ratificationTurnaround": {
    "slices": [
      {
        "key": "checkout",
        "reviewedOn": { "commit": "abc123f", "date": "2026-08-01" },
        "ratifiedOn": { "commit": "def456a", "date": "2026-08-03" },
        "implementedIn": { "commit": "789fedc", "date": "2026-08-10" },
        "reviewToRatifyDays": 2,
        "ratifyToImplementDays": 7
      }
    ],
    "reviewToRatify": { "count": 1, "medianDays": 2, "minDays": 2, "maxDays": 2 },
    "ratifyToImplement": { "count": 1, "medianDays": 7, "minDays": 7, "maxDays": 7 }
  },
  "conformCadence": {
    "entries": [
      {
        "date": "2026-08-15",
        "path": "conformance/2026-08-15-report.md",
        "commit": "abc123f",
        "revision": "def456a",
        "revisionSource": "findings",
        "findingsCount": 3,
        "ruledCount": 3,
        "unruledCount": 0,
        "daysSincePrevious": null
      }
    ],
    "medianCadenceDays": null
  },
  "statusVsReality": {
    "series": [{ "commit": "abc123f", "date": "2026-08-01", "disagreementCount": 0, "unpropagatedCount": 0 }],
    "current": { "disagreementCount": 0, "unpropagatedCount": 0 }
  },
  "seamCrossings": { "count": 0, "commits": [] },
  "readinessGateEffect": null
}
```

## `em engagement`

An engagement is a named chunk of the model that one lead session builds as a set of slice PRs,
each against `main` (MIL-268). It is the scope boundary. Slice PRs never stack (since 1.15.0,
MIL-280): a dependency edge inside an engagement sets the level a slice builds at, not its base.
`em engagement` keeps two things beside the model, in
`<model dir>/engagements/<slug>.md` ([engagement-schema.md](engagement-schema.md)): the
selection (which slices, and how many may be in flight per level), and the **Ledger** (where
each slice stands). The file is written only by these commands. Never hand-edit it.

**Units.** One Ledger row is one slice doc, so one PR. A continuation slice (`view X again` only)
and every `again` view instance fold into the originating slice. A slice bound to another
slice's doc through a ratified `covers:` entry folds into that slice.

**The graph.** Dependencies are the model's own edges (`em export`'s `model.edges`) with every
`loops-to` edge excluded. A loop-back re-feeds an earlier read model, so keeping it would make
every to-do list and its reaction a cycle. Edges are lifted from elements to units, and an
upstream whose doc is already `implemented` imposes nothing.

### `em engagement new <file> <slug> (--slices a,b,c | --context <C> | --storyline <name> | --downstream-of <ref>) [--parallel N] [--by <name>] [--tracking <key>] [--pr-title <template>] [--context-doc <path>]... [--force]`

Writes `engagements/<slug>.md` with every selected slice at state `planned`, and records the
model it belongs to (`model:`, relative to the file). Every other subcommand refuses a model
argument that does not resolve to that file: `em engagement <verb>: engagements/<slug>.md
belongs to <model>, not <arg>`. Exactly one
selector:

- `--slices`: [slice keys](#slice-keys) — export keys, display names or unique prefixes, stored as export keys. An unresolvable key is refused with the valid keys listed.
- `--context <C>`: every slice with an event in context `<C>` (case-insensitive).
- `--storyline <name>` (GH #348): every slice declared in the `storyline` block `<name>`, resolved from
  the model (case- and whitespace-insensitive, the same normalisation as `em render --storyline` and
  `em query slices --storyline`; nothing is recorded on the slice), folded to unit keys in model order.
  A continued storyline (a second block with the same name) is one storyline. A storyline declared
  `after "Other"` selects its own slices, plus the originating unit of any continuation slice
  (`view X again`), which may be declared in an earlier storyline: a continuation has no unit of its
  own, its work is specified on the origin. Each such pulled-in unit is announced on stderr
  (`note: em engagement new: <slice> continues <view> from storyline "<Other>"; its unit <origin> is selected`);
  if that unit is already implemented the plan treats it as imposing nothing. What else the storyline
  reads from `Other` is upstream, as with `--context`. An unknown name is refused with the declared
  storylines listed.
- `--downstream-of <ref>`: a slice key (all its elements), an element ref, or a display name,
  resolved the way `em query` resolves it, plus everything downstream of it (`loops-to` excluded).

Slices that are not yet `ready-to-implement` are accepted; `plan` reports them held. `--parallel`
(default 3) is the per-level ceiling the lead confirms once. `--by` records `createdBy`;
`created` is today's local date. `--tracking <key>` (GH #241) records an issue-tracker key or URL
as `tracking:` in the frontmatter — the same name a slice doc's `tracking:` uses — so the lead
can pass it to every implementer and the PRs cite one ticket; it is free text and must be a
non-empty single line (`--tracking must be a non-empty single line (a ticket key or URL)`).
`--pr-title <template>` (GH #334) records `prTitle:` in the frontmatter: the title every slice PR
carries. Placeholders: `{key}` (the slice's resolved tracking key), `{slice}` (the slice's display
name from the model, falling back to the key) and `{sliceKey}` (the slice key as written in the
model, kebab-case, what `--slice <key>` takes; use it where a conventional-commit lint rejects a
start-case subject). Absent, the title is `{key}: {slice}` with a tracking key and `{slice}`
without. A template that uses `{key}` on a slice with no tracking key falls back to the bare
`{slice}`; `new` warns on stderr when the template uses `{key}`, and `plan` lists each fallback
slice as a `pr-title-fallback` pre-flight entry (advisory, never a hold). So `feat({slice}): add it [{key}]`
falls back to the bare slice name on a keyless slice and would fail such a lint; give those slices a key
or use a key-free template (`feat: {sliceKey}`). Free text, one non-empty line
(`--pr-title must be a non-empty single line (a template using {key} and {slice})`).

`--context-doc <path>` (repeatable; GH #455) records `context:` in the frontmatter — repo-relative
paths to the documents an implementer needs beyond the slice doc (the constitution, an NFR doc, an
ADR). **Not** the same flag as the selector `--context <C>` above — `--context` picks slices by an
event's `@Context`, `--context-doc` names a document path; both exist on `new` at once with no
conflict. Stored exactly as given — posix separators, never resolved or checked for existence at
write time (the engagement file may predate the docs it names; `plan`'s pre-flight is where a
missing path is caught, see below). Each value must be a non-empty single line
(`--context-doc must be a non-empty path` / `--context-doc must be a single line (no newlines)`).
`[]`/absent when `--context-doc` is never given.

`new` writes the lowest `engagementSchemaVersion` that covers what was actually given:
`"1.1"` with neither `--pr-title` nor `--context-doc`, `"1.2"` with `--pr-title` but no
`--context-doc`, `"1.3"` with `--context-doc` (regardless of `--pr-title`) — so older tooling
still reads a file that does not use a feature it predates. Refusals (exit 1, stderr): `pass exactly one of --slices,
--context, --storyline, --downstream-of`; `the selection is empty — nothing to engage`; `invalid slug "<s>"
— expected kebab-case (a-z, 0-9, -)`; `--parallel must be a positive integer`; `engagement
"<slug>" already exists (<path>) — pass --force to overwrite`.

When the selection falls into more than one connected component of the whole model's graph
(undirected), `new` still writes the file and warns:

```
warn: em engagement new: the selection has 3 unconnected components in the dependency graph — consider 3 engagements:
  1: account-list
  2: order-list
  3: shipment-list
```

Two views over one shared foundation event are connected. Three lifecycles that never touch
are three components.

### `em engagement plan <file> <slug> [--json]`

The build plan. **Levels** are a topological order of the engagement's slices over the graph
above: level 0 has no upstream inside the engagement, and level n sits on level n−1. Levels come
from the graph alone and do not move as PRs merge; they order dispatch and review, nothing more.
Every slice's base is `main` — slice PRs never stack on one another (MIL-280, 1.15.0): the
foundation PR already holds every event and a slice never reaches into a sibling's code, so each
PR compiles, tests and merges on its own. Holds are recomputed on every run. Per slice:

| Field | Meaning |
|---|---|
| `ready`, `readyDiagnostics` | The `em validate --slice-ready` verdict and its scoped diagnostics, from the same helper (so the MIL-259 sign-off and MIL-238 contract gates apply) |
| `level`, `upstreams` | The level, and the direct upstreams inside the engagement |
| `branch` | `impl/<key>` |
| `base` | Always `main` |
| `planHeld` | The plan's own computed hold (below), or `null`. Never written to the Ledger |
| `held` | `planHeld`, else `human` when the Ledger records `set --state held`, else `null` |
| `state`, `stateInferred` | The Ledger state; `merged` with `stateInferred: true` for a `planned` slice whose doc records a shipped version and has no later version waiting at `ready-to-implement` (GH #519) |
| `tracking` | The ticket key this slice's PR cites: the slice doc's own `tracking:` when present, else the engagement's; `null` when neither is set |
| `prTitle` | The exact PR title for this slice (GH #334): the engagement's `prTitle` template with `{key}`/`{slice}` resolved, or the default (`<key>: <slice name>`, or `<slice name>` without a key). The lead hands it to the implementer verbatim |

| Hold reason | When |
|---|---|
| `not-ready` | The slice fails `--slice-ready` |
| `upstream-outside-engagement-unmerged` | A direct upstream outside the engagement whose doc is not `implemented` |

In-engagement upstreams impose no hold: they set the level only. (Until 1.14.2 a slice with two
or more unmerged in-engagement upstreams was held as `multiple-unmerged-upstreams`, because a
stacked branch cannot be cut from two bases; with every base `main` the reason is gone.) A merged
slice (recorded or inferred) is never held.

**Pre-flight (GH #239, 1.17.0).** The plan also lists the **model-wide gaps the engagement's
slices share** — the questions every parallel implementer would otherwise rediscover and report
on its own, so the human answers them in *one* round before fan-out instead of one per
implementer. Advisory: a pre-flight finding never holds a slice and is never written to the
Ledger. Each names the slices it spans.

| `preflight[].kind` | When |
|---|---|
| `repeated-invariant` | One `INV-…` id appears in two or more of the engagement's slices — declared in the model (MIL-265) on one slice's element, or cited in a slice doc (its Invariants table, a scenario). Which slice enforces it, and how it is verified, is one decision. (Declaring one id twice in the *model* is already the `invariants/duplicate-id` error and holds those slices as `not-ready`; the doc-side repeat is what nothing flagged before) |
| `event-without-tag` | An event owned by an engagement slice carries no tag at all (no inline identity `tag` field, no element-level `tag` clause): the entity's consistency boundary is undeclared, and the foundation PR (implement.md §8) is where it has to be fixed |
| `shared-trigger` | One `ui` name appears in two or more engagement slices. em has no endpoint syntax; under MIL-212 a `ui` *is* the endpoint obligation, so a screen triggering commands in two slices is one endpoint with no single owner |
| `doc-model-mismatch` | The slice's doc↔model consistency findings (MIL-124: `doc-model-element-not-in-doc`, `doc-model-element-not-in-model`, `doc-model-field-mismatch`, `doc-model-pattern-mismatch`, plus GH #294's `doc-names-unfed-event`; not the milder `doc-omits-fed-event`) — the tables an implementer reads disagree with the model it builds against; one finding per slice, every message folded in |

Slices are the engagement's units (a continuation folds into its originator's key). The text
form appends a `pre-flight:` block after the levels; `--json` carries
`preflight: [{ kind, subject, slices, message }]` (`[]` when there is nothing to ask). The
`event-modeling-engagement` skill puts the list to the human together with the ceiling question.

Plan schema **`1.3`** (GH #282) adds one more `preflight[].kind`:

| `preflight[].kind` | When |
|---|---|
| `shape` | A shape-family lint ([`em validate --shape`](#--shape-gh-282)) fires on at least one of the engagement's slices. One finding per rule, `subject` = the rule code, `slices` = the engagement slices its refs name. Fix the model, or accept the finding with a `shape-accepted: <rule> <refs> — <reason>` bullet in `.event-modeling.md` `## Decisions log` before fan-out. Pre-flight reads the log (GH #595, [validation.md](validation.md#accepted-findings)): an accepted finding raises no `shape` finding, and the same reading applies to each slice's readiness verdict. The plan's schema is unchanged |

Plan schema **`1.5`** (GH #455) adds one more `preflight[].kind`:

| `preflight[].kind` | When |
|---|---|
| `context-missing` | One of the engagement's `context:` paths does not exist on disk at plan time, resolved against the current working directory. `subject` = the path, `slices` = every slice in the engagement (a context document is engagement-wide, not per-slice). Add the file before fan-out, or drop it from `context:` |

Plan schema **`1.6`** (GH #492) adds `ratifyAtHandoff`, the **reviewed-but-not-ratified** block.
Ratification is the handoff gate: while a storyline is still being shaped, slices stay at
`reviewed` (a `reviewed` doc is free to edit — `em slice review --again` re-records the review; a
ratified one is not), and the storyline is ratified together when it is shaped end to end or its
slices are about to be dispatched. So the plan lists the engagement's slices whose doc is
`status: reviewed` with the exact command(s) that ratify them: one batch
`em slice ratify <file> <keys…> --by <name>` for the non-public-touching ones (see the batch
paragraph of [`em slice ratify`](#em-slice-ratify-file-slice-key---by-name)), and one single-slice command per
public-touching one, which names a meaning flag (`--meaning-unchanged`, or `--contract-change
"<why>"`) because a batch refuses those. `<name>` is printed literally; the plan never guesses who
ratifies. Information only: it changes no slice's `ready`/`held` and no exit code.
`ratifyAtHandoff: [{ kind: "batch" | "single", slices, command, meaningFlagRequired }]` — batch
entry first, then singles in plan order; `[]` when nothing is `reviewed`, and the text form prints
nothing then.

The text form prints one block per level with its width against the ceiling, with a `context:`
line first when the engagement has one:

```
engagement "loans" (open) — 26 slice(s) in 3 level(s), parallel 3
context: docs/constitution.md, docs/nfr/latency.md
level 0: 23 slices (ceiling 3)
  catalog-view-1 [state-view] impl/catalog-view-1 on main · state: planned
  …
level 1: 2 slices (ceiling 3)
  send-overdue-notice [translation] impl/send-overdue-notice on main · state: planned
  reservations [state-view] impl/reservations on main · state: planned
level 2: 1 slice (ceiling 3)
  loan-history [state-view] impl/loan-history on main · state: planned
```

**The unit graph** (plan schema `1.7`, GH #536, em 1.24.0). When the model has a
[`code-map.yaml`](code-map-schema.md), a slice's code may be in more than one repository, and
the thing that gets a worktree, a branch, an implementer and a pull request is no longer the
slice but the **work unit**: one slice's elements in one repository. The plan derives them and
publishes them as `units`:

```json
"units": [
  { "id": "place-order@storefront-web", "kind": "unit", "partOf": "place-order", "repo": "storefront-web",
    "roots": ["src/checkout"], "elements": ["place-order/ui.checkout"], "level": 0,
    "branch": "impl/place-order", "base": "main", "prTitle": "Place Order",
    "marker": "Em-Unit: checkout:place-order@storefront-web", "dependsOn": [] },
  { "id": "place-order@checkout-svc", "kind": "unit", "partOf": "place-order", "repo": "checkout-svc",
    "roots": [""], "elements": ["place-order/command.place-order", "place-order/event.order-placed"], "level": 0,
    "branch": "impl/place-order", "base": "main", "prTitle": "Place Order",
    "marker": "Em-Unit: checkout:place-order@checkout-svc", "dependsOn": [] },
  { "id": "close:place-order", "kind": "close", "partOf": "place-order", "repo": "self",
    "roots": [], "elements": [], "level": 0,
    "branch": "close/place-order", "base": "main", "prTitle": "Place Order [close]",
    "marker": "Em-Unit: checkout:place-order@close", "dependsOn": ["place-order@storefront-web", "place-order@checkout-svc"] }
]
```

| Key | Meaning |
|---|---|
| `id` | `<sliceKey>@<repo>` for a work unit; `close:<sliceKey>` for a slice's closing step. Derived from the slice key and the repo id alone, so it is the same on every run |
| `kind` | `"unit"`: work in one repository. `"close"`: the slice's closing step, in the model's repository |
| `partOf` | The engagement slice (a `slices[]` key, a Ledger row) the node belongs to. A slice is done when all its nodes are |
| `repo` | The repo id the work happens in (`system.yaml`'s `repos:`, or `self`). Resolve it to a checkout with [`em repos check`](#em-repos-check-target) |
| `roots` | The roots inside `repo` this unit's elements are placed under (`""` is the repository root). Two places in one repository with different roots are one unit with two roots |
| `elements` | Export refs of the slice's elements this unit builds |
| `level` | The slice's level |
| `branch`, `base` | The branch to cut in `repo` (the same name in every repository the slice touches) and `main`: unit pull requests never stack |
| `prTitle` | The slice's resolved title; a closing step's ends ` [close]` |
| `state`, `pr` | Where the node stands (plan schema `1.7`, GH #537). A work unit's Ledger state and recorded PR URL: its own record for a slice in several repositories, the slice's for a one-unit slice. A closing step is `merged` once the slice doc records the slice as shipped, `planned` until then; its `pr` is `null`. It is read from the slice doc in the working tree, so on the unmerged closing branch it already reads `merged`; `main` is where it counts |
| `marker` | The exact line to put in the pull request body. With `branch`, it is the join key: a slice's pull requests can be found on the forge by `Em-Unit: <modelKey>:<sliceKey>@` |
| `dependsOn` | Ids of the nodes this one waits for |
| `deferred` | Present, and `true`, on a work unit in a repository `system.yaml` marks `deferred: true` (GH #587), and on the closing step of a slice whose every unit is deferred. Absent otherwise. A deferred node is not owed: no other node waits for it unless it calls it, and its `state` is `planned` unless a record was written for it before the repository was deferred, which is kept. The engagement that finished a slice also shows `deferred` on a unit that was deferred when it did, after the mark is removed |

`partOf` and `dependsOn` are the only relations. Nodes with the same `partOf` are siblings and
need no edge.

- **Units of one slice build in parallel**, each against the slice's generated contract. Only a
  slice with **no `public` element** has no contract to build against; there, a unit that only
  calls (a `ui`, a reaction) `dependsOn` the units that provide (a command, an event, a view).
- **The closing step** `dependsOn` every work unit of its slice that is not `deferred`. It is where the binding entries
  the implementers hand back are written and `em slice mark-implemented` is run, on a branch of
  the model's repository. It is a node so that any harness can schedule it.
- **`em` derives this graph and publishes it. It does not store it, run it, or hold claims.**
  Who is working on which unit, retries, and noticing a merge belong to whatever drives the
  work. The Ledger stays the one stored record.
- `slices[]` and `levels[]` are unchanged: one Ledger row per slice.
- An element the code map does not place is in no unit, and is named by a `preflight` finding
  of kind `element-unplaced`.
- A unit that waits for a unit in a deferred repository cannot start, and is named by a
  `preflight` finding of kind `unit-waits-on-deferred`. It happens only in a slice with no
  `public` element, where a caller waits for its provider.
- **`units` is absent when the model has no code map.** Every slice is then its own single unit,
  and the document is 1.6's apart from the version string.

The text form lists each slice's nodes under it.

`--json` prints `engagementPlanSchemaVersion: "1.7"`, `generator`, `file`, `engagement` (the
file's path), `slug`, `status`, `tracking` (the engagement-level key or `null`), `prTitle` (the engagement's title template or `null`, added in `1.4`), `context` (the engagement's `context:` paths, `[]` when absent, added in `1.5`), `parallel`, `levels: [{ level, width, ceiling, slices }]`,
`slices[]` (the fields above plus `key`, `pattern`, `docStatus`), level by level, and `preflight[]`
(added in `1.2`, GH #239 — see above), `ratifyAtHandoff[]` (added in `1.6`, GH #492 — see above), and, for a model with a code map, `units[]` (added in `1.7`, GH #536 — see above). The MCP
`engagement_plan` tool returns the same document. Two kinds of edge never order a build and are
left out of the levelling graph: a `loops-to` edge (it re-feeds an earlier read model) and, since
1.19.5 (GH #378), any edge into a `view … again` instance — a continuation has no doc or PR of its own
(MIL-208), and its inputs say how a later fact changes the list (a to-do view's continuation
reading an event recorded downstream of the view's own automation is the usual way a row drops),
which is not a dependency: every slice PR is cut from `main` and `em engagement foundation`
confirms the events exist (selection — `--downstream-of`, the unconnected-components warning —
still follows such an edge: a continuation does relate its origin to the slice it reads). If a
cycle survives both exclusions, `plan` refuses and names it:
`em engagement plan: the engagement's dependency graph has a cycle (loops-to and
again-continuation edges already excluded): a -> b -> a`. An engagement naming a slice the model
no longer has is refused too.

### `em engagement foundation <file> <slug> --code <dir> [--repo <id>] [--json]`

Is the **foundation PR** (implement.md §8 — every event as a contract, fields verbatim from the
slice docs' Event tables, the entity's tag) actually in the code, for the events this engagement's
slices emit *and consume*? (GH #240, 1.17.0.) The engagement precondition used to take the human's
word for it; in the run that filed the issue four events were missing a field the ratified slice
lists, one lacked two, and one implementer concluded the foundation had not landed at all. This
answers **per event**, and says which of three things is wrong, so "foundation absent" and
"foundation incomplete" stop being the same report:

| Status | Meaning |
|---|---|
| `present` | A file under `--code` carries an identifier derived from the event's name, and every model field and tag field of the event appears in those files |
| `incomplete` | The event is there but `missingFields` and/or `missingTagFields` names what isn't — the "four events missing a field" case, named per event |
| `missing-event` | No file carries any identifier variant — the foundation is absent for this event (or lives somewhere `--code` doesn't cover) |

**What "present" means, precisely.** A text scan, the same discipline as `em coverage`'s
citation check — em does not parse Kotlin, TypeScript or Go, and the constitution's "where a
slice's code lives" rule is prose. An event is found when any text file under `--code` (skipping
`node_modules`, `.git`, `dist`, `build`, `target`, `vendor`, … and binaries) contains one of its
identifier variants on a word boundary: `OrderPlaced`, `orderPlaced`, `order_placed`,
`ORDER_PLACED`, `order-placed`, or `Order Placed` itself. Its fields and tag fields are then
looked for **in those files only**, with the same variants (`orderId` / `order_id` / `ORDER_ID`
…). A match proves the contract was written down where an implementer would import it from — not
that it type-checks; that is the slice PR's compiler's job. Events are the ones an engagement
unit emits, plus every event a unit's `view`/`processor`/`translation` names in `from` (an
implementer of the consuming slice imports it from the foundation all the same); an `again`
instance is the same contract once. An event the model declares no tag for is reported with
`untaggedInModel: true` — nothing to verify; that gap is the pre-flight's `event-without-tag`.

| Flag | Effect |
|---|---|
| `--code <dir>` | Required. The target repository, or the directory the constitution's "where a slice's code lives" rule points at. Must be a directory |
| `--json` | Print a JSON document instead of the text report |

Exits `1` unless every event is `present`. Text: one line per event with where it was found (or
what was searched for), then `ok — the foundation holds every event these slices need (N present)`
or `foundation absent for N event(s), incomplete for M event(s) (K present)`. `--json`:
`engagementFoundationSchemaVersion: "1.0"`, `generator`, `file`, `slug`, `code`, `scannedFiles`,
`events: [{ event, emittedBy, consumedBy, status, files, missingFields, missingTagFields,
untaggedInModel, identifiers }]`, `counts: { present, incomplete, missingEvent }`, `ok`. The MCP
`engagement_foundation` tool returns the same document. The `event-modeling-engagement` skill
runs this in its precondition step instead of asking for the foundation PR: `missing-event`
stops; `incomplete` is one question to the human, with the gaps named, not one per implementer.

**`--repo <id>` (GH #598): one repository of several.** For a model with a code map, `--code` is a
checkout of one repository and only some events are owed to it. `--repo <id>` names which: the
check then covers the events an element placed in that repository emits or reads, and no other.
Run it once per repository, `--code <path> --repo <id>`, with the paths `em repos check --json`
reports. Without `--repo` every event is checked against `--code`, as before, so a repository
is reported as missing the events that live elsewhere. Refused with no code map, and for a repo
id no element is placed in. The JSON document has no new key.

### `em engagement brief <file> <slug> [--slice <key>] [--inline-context] [--json]`

GH #454: a **deterministic, self-contained per-slice work brief** for implementers em does not
control — a ticket-driven cloud agent fed by Jira/Linear tickets that has never run `em` and may
not even have the repo checked out at context-assembly time. `em implement` hands an em-aware
session the slice doc plus a running conversation's worth of context; this hands such a ticket
*everything it needs in one paste*, assembled entirely from machinery `plan`/the bindings manifest
([bindings.md](bindings.md))/the contract gate already own — nothing here is re-derived or
re-judged. Without `--slice`, prints one brief per engagement slice (model/Ledger order); `--slice
<key>` (export key, display name, or unique prefix — [resolved the way every other `<slice-key>`
argument is](#slice-keys)) narrows it to one. An unknown `--slice` is refused the same way
`em engagement set` refuses a slice key the Ledger doesn't hold:
`em engagement brief: slice "<key>" is not in engagement "<slug>"`.

**One brief per work unit** (since 1.24.0, GH #538). For a model with a
[`code-map.yaml`](code-map-schema.md) a slice's code may be in more than one repository, and the
brief is for one **work unit**: the slice's elements in one repository, the same unit the plan
lists as `units[]` ([`em engagement plan`](#em-engagement-plan-file-slug---json)). A slice in two
repositories gets two briefs, one per implementer; `--unit <repo>` keeps only the units in that
repo id, so `--slice <key> --unit <repo>` is exactly one. A unit's brief differs from a slice's in
four places:

- **Header:** the unit id (`<key>@<repo>`), its repository and roots, and the line the pull
  request body must carry (`Em-Unit: <modelKey>:<key>@<repo>`).
- **`## Your unit`:** the elements this unit builds, then the slice's other units as read-only
  context (what this code connects to, built by someone else), and whether to build in parallel
  against the contract or wait for a provider.
- **The spec** is still the whole slice's, verbatim. A unit's implementer needs to know what the
  rest of the slice does, and em does not cut a ratified doc into pieces.
- **Definition of done:** the unit hands back its binding entries, each with `repo:`, in the
  pull request description, and does **not** commit a bindings file. The slice's one bindings
  file lives in the model's repository and is written by the slice's closing step. The isolation
  rule is stated for the unit's place.

Without a code map nothing changes: one brief per slice, the same text, and `--unit` is refused.

Each brief has six sections:

1. **Header.** The engagement slug, the slice's key and display name, the resolved tracking key
   and PR title (`resolvePrTitle`, the same helper `plan` uses), the MIL-280 branch/base convention
   (`impl/<key>` on `main`), and the Ledger's own recorded state — plus its branch/base/pr *when
   the Ledger has them* (null until `em engagement set` records them; the convention above is what
   to use before that).
2. **The spec.** The bound slice doc's body, embedded **verbatim** under a clearly marked
   `<!-- BEGIN SPEC -->` / `<!-- END SPEC -->` region — it IS the spec, read the same way every
   other doc-aware command reads it (`readSliceDoc`). No bound doc: the brief says so loudly
   (`**NO BOUND DOC FOUND for slice "<key>"...**`) and lists the slice's own elements and fields
   from the model instead, so the brief is still useful but visibly incomplete.
3. **Model context.** What this slice consumes and produces, and its neighbor slices — derived
   from `model.edges` (`loops-to` excluded, the same exclusion the engagement's whole unit graph
   already uses) and folded to engagement units exactly as the build plan folds them: an `again`
   view instance's edges count as its originating unit's, never a separate PR. A view this slice
   owns that is read again later, in another textual slice, is named under "repeated view
   instances" (informational — that other slice is not a dependency).
4. **Contract surface.** Whether the slice is public-touching (`slicePublicTouching`,
   `catalog/apiFirst.ts` — the same gate `--slice-ready` and `em slice ratify` enforce) and, when
   it is, the contract file path (`<model dir>/contracts/<modelKey>.tsp`) and the slice's own
   `public` elements.
5. **Definition of done.** The slice's own `INV-*` ids (from the doc's `## Invariants / Business
   Rules`/`## Delta`, or from the model when there is no doc) and authored `### Scenario:` titles,
   to make tests traceable to; a filled-in skeleton of the per-slice bindings manifest
   ([bindings.md](bindings.md)) scoped to this slice's own elements/invariants (`file`/`identifier`
   left as `TODO` — only the implementer who writes the code knows them) plus the exact verify
   line (`em conform bindings check <file> --repo <path-to-target-repo> --slice <key>
   --exit-code`); the slice-isolation rule (touch nothing outside this slice's own scope); and the
   PR title to use.
6. **Context documents.** The engagement's `context:` list (GH #455) — a pointer (the path) by
   default; `--inline-context` embeds each file's full text under its own heading instead. A
   context path that doesn't exist is never a crash: it's a loud `**MISSING: context document
   "<path>" was not found on disk...**` marker, the same spirit as `plan`'s `context-missing`
   pre-flight (which is where a missing path is caught before `--inline-context` is even tried).

```bash
em engagement brief checkout.em demo
# -> # Work brief: demo / place-order — "Place Order"
#
#    - Tracking: PROJ-1
#    - PR title to use: "PROJ-1: Place Order"
#    - Branch: `impl/place-order` on `main` (MIL-280: every slice PR targets main, ...)
#    - Ledger: planned
#    - Pattern: state-change · doc status: ready-to-implement
#
#    ## The spec
#    ...
#    ========================================================================
#    # Work brief: demo / order-list — "Order List"
#    ...
em engagement brief checkout.em demo --slice order-list --inline-context
em engagement brief checkout.em demo --json
```

Text is plain markdown, no ANSI — pasteable straight into a ticket. More than one brief (no
`--slice`) is separated by a plain `====...` rule rather than nested under one shared heading, so
each chunk still reads as its own self-contained document (each repeats the engagement's context
documents in full, under its own slice — there is no shared place for an external ticket to read
them from otherwise).

`--json` (brief schema `1.1`): for a model with a code map each `slices[]` entry is one work
unit's brief and carries `unit: { id, repo, roots, elements, marker, dependsOn, siblings: [{ id,
repo, roots, elements }], closingStep, bindingsHandBack, isolationNote, types, scenarios }`, and its
`ledgerState`/`ledgerBranch`/`ledgerBase`/`ledgerPr` are that unit's own record. `unit` is absent
with no code map, where the document is 1.0's apart from the version string.

Two of those keys came from the field proof (GH #598). `unit.types` lists the declared types and
enums the slice's fields name, and the ones those name in turn: `{ kind: "type", name, fields:
[{ name, type, optional }] }` or `{ kind: "enum", name, members }`. The spec names a type; two
repositories have to agree on what is in it, and the text brief prints them under `## Declared
types`. `unit.scenarios` is `{ mine, others }`: the titles of the slice's scenarios whose text
names an element this unit builds, and the rest. The text brief asks for tests traceable to the
first list and says the second describes another unit's behaviour, so no stand-in test is
written for it. The binding entries to hand back list each ref once.

`--json` prints `engagementBriefSchemaVersion: "1.1"`, `generator`, `file`, `engagement` (the
engagement file's path), `slug`, `inlineContext`, and `slices: [...]` — **always an array**, one
entry per brief, length 1 when `--slice` narrowed it: one schema serves both modes, so a consumer
never branches on whether it's reading a single-slice or whole-engagement response. Each entry
carries every field the text form renders: `key`, `sliceName`, `pattern`, `docStatus`, `tracking`,
`prTitle`, `branch`, `base`, `ledgerState`, `ledgerBranch`, `ledgerBase`, `ledgerPr`, `doc: {
found, path, content }`, `fallbackElements` (non-null only when `doc.found` is false),
`modelContext: { consumes, produces, neighborUnits, repeatedViews }`, `contract: {
publicTouching, contractPath, publicElements }`, `definitionOfDone: { invariantIds,
scenarioTitles, bindingsPath, bindingsExample, conformCheckCommand, isolationNote, prTitle }`,
and `context: [{ path, inline, content, missing }]` (`missing` is `null`, not checked, when
`inline` is false — context paths are stored as given and only `--inline-context` ever touches
the filesystem for them). The MCP `engagement_brief` tool returns the same document (see
[mcp.md](mcp.md)).

Refusals (exit 1, stderr) match `plan`'s posture — no partial brief: an unreadable/invalid
engagement file, an engagement naming a slice the model no longer has, or an unknown `--slice`.

### `em engagement set <file> <slug> [<key>] [--state <state>] [--branch <b>] [--base <b>] [--pr <url>] [--unit <repo>] [--context-doc <path>]...`

This is the only write path to the Ledger. States: `planned | building | validating | review |
awaiting-merge | merged | held | gap`. Any state can be set. With `<key>` and `--state`, `set`
rewrites that slice's one frontmatter entry line and regenerates the Ledger table. Every other
byte is kept, the file's line ending included. `--branch`/`--base`/`--pr` replace their values,
and omitted ones are kept.

- **Idempotent:** the same state and values are a no-op (`no change: <key> is already <state>`).
- **`merged` is terminal:** any different `set` afterwards is refused (`slice "<key>" is merged —
  merged is terminal`).
- **`--state held`** records `heldBy: human`. Setting any other state drops it.
- **`--unit <repo>`** (since 1.24.0, GH #537) records one **work unit** of the slice: its code in
  one repository, named by repo id as in the plan's `units[].repo`. It is required for a slice
  whose code is in more than one repository, where a set without it is refused (`slice "<key>"
  has 2 work units (…) — record each with --unit <repo>`). `--state`/`--branch`/`--base`/`--pr`
  then apply to that unit, `merged` is terminal per unit, and the slice's own state is derived:
  `merged` only when every unit is, `held` or `gap` when any is, else its least advanced unit's
  (and at least `building` once any unit has started). The line it prints says how many units
  are merged: `set <key>@<repo>: merged — slice <key>: building, 1 of 2 units merged`
  ([engagement-schema.md](engagement-schema.md#units-a-slice-in-more-than-one-repository-schema-14)).
  For a slice with one unit, `--unit` is accepted and changes nothing about what is written.
  Without a code map there are no units to name and `--unit` is refused.
- Refusals: `slice "<key>" is not in engagement "<slug>"`, `invalid --state "<s>" — expected one
  of: …`, `engagement "<slug>" is closed`, `no engagement "<slug>" (expected <path>)`, `a slice
  export key is required (or pass --context-doc to set the engagement-level context: list)`,
  `--state is required when setting a slice`.

**`--context-doc <path>` (repeatable; GH #455), with no `<key>` and none of
`--state`/`--branch`/`--base`/`--pr`:** replaces the whole `context:` list (the same
"a given value replaces" rule the other flags use for a slice's fields) — a document-level write,
not a Ledger one, so it takes no slice key and never touches the Ledger table. Paths are stored
exactly as given and validated the same way as `new`'s (non-empty, one line); `plan`'s pre-flight
is what checks them against disk. Combining `--context-doc` with a slice key or any of
`--state`/`--branch`/`--base`/`--pr` in one invocation is refused (`--context-doc sets the
engagement-level context: list on its own — pass it without a slice key or
--state/--branch/--base/--pr`) — run `set` twice for the two kinds of change. Idempotent: the
same list is a no-op (`no change: context is already [...] (<path>)`).

### `em engagement status <file> <slug> [--json]`

The Ledger joined with each doc's current status: per slice `pattern`, `docStatus`, `state`
(`merged` inferred for a `planned` slice whose doc records a shipped version, unless a later
version is `ready-to-implement` and waiting to be built; any other recorded state is reported as
recorded), `stateInferred`, `heldBy`, `branch`, `base`,
`pr`, `tracking` (as in `plan`); the engagement-level `tracking`; `counts` per state; and `closable` (every slice is `merged` or `gap`). `--json` prints
`engagementStatusSchemaVersion: "1.1"`; the MCP `engagement_status` tool returns the same
document.

### `em engagement close <file> <slug>`

Sets `status: closed` once every slice is `merged` (recorded or inferred) or `gap`. Otherwise
it refuses with `engagement "<slug>" is not closable — every slice must be merged or gap; still
open: <key> (<state>), …`. Closing an already-closed engagement is a no-op. `em status` counts
only open engagements. End the lead session with `em state log-usage <file> --phases
engagement`.

## `em query <verb> <files...>`

Deterministic graph queries over the compiled model (MIL-168): scoped, token-cheap answers —
"who consumes this event," "what's downstream of this command," "which slices are
`ready-to-implement` in the `Payment` context" — instead of reading a whole `em export` document
just to answer one structural question. Eight verbs, each its own subcommand:

| Verb | Answers |
|---|---|
| `em query consumers <files...> --event <ref-or-name>` | Views/reactions consuming an event, plus their slices; `--event` resolves every recording site of a shared event (GH #279), even when given one site's export ref |
| `em query producers <files...> --event <ref-or-name>` | Commands producing an event, plus their slices and `ui` triggers; `--event` resolves every recording site of a shared event (GH #279), even when given one site's export ref |
| `em query downstream <files...> --of <ref-or-name> [--depth <n>]` | Transitive closure along legal edges from an element — impact analysis |
| `em query upstream <files...> --of <ref-or-name> [--depth <n>]` | Transitive closure against legal-edge direction — "what feeds this" |
| `em query slices <files...> [--pattern p] [--status s] [--context c] [--persona p] [--tag t]` | Filtered slice list — every given filter AND-combines |
| `em query invariant <files...> --id <INV-id> [--tests <dir>]` | An `INV-*` id's declaring slice + doc facts, and (with `--tests`) its test citations |
| `em query field <files...> --of <element-ref> --name <field>` | One field's type, `tag`/`assigned` markers, and `renamed from` chain |
| `em query path <files...> --from <ref-or-name> --to <ref-or-name>` | Shortest path between two elements through the legal-connection graph |

Every verb takes `<files...>` variadic, same multi-model convention as `em status`/`em glossary` —
results carry model attribution (see **Cross-model addressing** below).

### Element references

`--event`/`--of`/`--from`/`--to` accept either a stable export ref
(`<sliceKey>/<kind>.<slug>`, `em export`'s own identity scheme) or a bare display name. A bare
name is resolved against the model's own element names, case/whitespace-insensitively; a name
matching more than one element is a **hard error listing every candidate ref** — `em query` never
guesses which one you meant. `--id` (for `invariant`) is the literal `INV-*` token a slice doc
declares, not a ref.

### The legal-connection graph

Traversal (`consumers`/`producers`/`downstream`/`upstream`/`path`) runs over exactly the edge
list the diagram itself draws — the six legal connections inferred from each slice's pattern
shape, `from` clauses, and explicit `arrow` declarations — never a fuzzy edge. Every result names
the connection kind it arrived by (`via`/`edgeKinds`): `ui->command`, `command->event`,
`event->view`, `view->ui`, `view->reaction`, `reaction->command`, or `loops-to` — a pure
function of the two endpoint kinds, except `loops-to` (MIL-199), which labels an event's
[`loops-to "View"`](dsl.md#loops-to) edge — structurally an `event->view` pair like an ordinary
`from`-derived one, but tagged distinctly so `downstream`/`upstream` results can tell "re-feeds
an earlier to-do list" apart from "projects into a new one." An explicit `arrow` between a
command and an event reports `command->event` like any inferred one. Traversal order is
deterministic: model order (the order `<files...>` were given), then slice index, then element
declaration order — same output every run, same as every other `em` command.

**Repeated read models.** Instances of one read model (`view X again`) are never connected by an
edge, but `downstream`/`upstream`/`path` treat them as one node: reaching any instance reaches
every other instance at the **same depth**, reported `via: "view-instance"`, and traversal
continues from all of them — a change upstream of a read model affects every screen or reaction
that reads *any* timeline instance of it, which is what impact analysis has to answer. A
`view-instance` step in a `path` appears in `edgeKinds` but doesn't count toward `length`. A
bare display name for a repeated view resolves to its first instance (the read model itself);
a later instance stays addressable by its own ref.

### Cross-model addressing

Export refs (`<sliceKey>/<kind>.<slug>`) are, and remain, model-unqualified — this doesn't change
`em export`'s identity scheme. But a query spanning more than one input file needs to say *which*
model a result came from, so whenever `<files...>` names more than one file, `em query` qualifies
every ref in its output as `<modelKey>:<sliceKey>/<kind>.<slug>` (and a bare slice ref as
`<modelKey>:<sliceKey>`). This is em's **one** cross-model addressing scheme — the same
`<modelKey>` and grammar `em export` publishes as `model.key`, `em system`'s seam manifest
(MIL-194) and em-portal deep links use, all through the shared helper described under
[**Model-qualified refs**](#model-qualified-refs) in the `em export` section (MIL-193): since that
ticket, `<modelKey>` is the kebab-slug of the file's declared `model "Name"` (its kebab-slugged
basename, extension stripped, only when no name is declared), so a qualified ref survives a file
move. Two input files deriving the same key are deduped `~2`/`~3`, … in file-list order (the
first keeps the bare key) and `em query` prints a `duplicate-model-key` warning to stderr naming
both files — give each model a unique `model "Name"` to make the keys stable. A single-file
invocation keeps bare, unqualified refs, unchanged from every other command. On input, a ref/name
may be given bare (searched across every input model, per-model — never merged) or qualified
(`<modelKey>:...`, searched in exactly that model); an unqualified match found in more than one
model is the same ambiguity error as a same-model duplicate name, listing every qualified
candidate. Before MIL-193 the key was the input file's basename and this was a query-only
convention; a deep link minted against the old key for a model whose declared name slugs
differently from its filename needs re-minting once.

### Exit codes and empty results

`0` for a query that ran, including a **legitimately empty** result — an event with no consumers,
two elements with no path between them, a filter matching no slices — text mode prints `(none)`
and still exits `0`; `--json` prints `"results": []`. `1` for an error: a bad or ambiguous ref, an
unknown `--id`, an invalid `--depth`, or — same refusal convention as `em export` — any input
model with compile errors.

| Flag | Applies to | Effect |
|---|---|---|
| `--event <ref-or-name>` | `consumers`, `producers` | The event to query |
| `--of <ref-or-name>` | `downstream`, `upstream`, `field` | The element to query |
| `--depth <n>` | `downstream`, `upstream` | Limit traversal to `n` hops (default: unlimited) |
| `--pattern <p>` | `slices` | `state-change` \| `state-view` \| `automation` \| `translation` \| `unclassified` |
| `--status <s>` | `slices` | The slice's joined doc status |
| `--context <c>` | `slices` | Match a slice with an event in this `@Context` |
| `--persona <p>` | `slices` | Match a slice with a `ui` in this `@Persona` |
| `--tag <t>` | `slices` | Match a slice with an event carrying this tag key |
| `--storyline <name>` | `slices` | Match a slice declared in this `storyline` block |
| `--repo <id>` | `slices` | Match a slice with an element placed in this repo id by the model's `code-map.yaml` (`self` is the model's own repository). A model with no code map has no places, so none of its slices match |
| `--id <inv-id>` | `invariant` | The `INV-*` id to look up (**required**) |
| `--tests <dir>` | `invariant` | Directory to scan for test files citing this id (reuses `em coverage`'s own citation scan) |
| `--name <field>` | `field` | The field's name (**required**) |
| `--from <ref-or-name>` / `--to <ref-or-name>` | `path` | The two endpoints (**required**) |
| `--json` | every verb | Print a JSON document instead of the text report |

```bash
em query consumers model.em --event "Order Placed"           # views/reactions reading it
em query producers model.em --event "Order Placed"           # commands that emit it
em query downstream model.em --of "Place Order" --depth 2     # impact analysis, 2 hops
em query upstream model.em --of "Order Shipped"                # what feeds this event
em query slices model.em --status ready-to-implement --context Payment
em query slices model.em --storyline "Retire a product"        # one story's slices (GH #277)
em query slices model.em --repo payments-svc                    # slices with code in that repo (GH #529)
em query invariant model.em --id INV-CHK-3 --tests test/       # + who cites it
em query field model.em --of "Order Placed" --name total       # type/tag/renamed-from facts
em query path model.em --from "Checkout Screen" --to "Order Shipped"
em query slices a.em b.em --json                               # multi-model, <modelKey>:-qualified refs
```

Example output:

```
$ em query consumers model.em --event "Order Placed"
open-orders/view.open-orders  (view) in slice "Open Orders" [open-orders] — via event->view
$ em query consumers model.em --event "Order Shipped"
(none)
$ echo $?
0
```

**`--json` shape** (`querySchemaVersion: "1.4"`, versioned independently of the npm package and
every other command's own schema — also the exact document the MCP `query` tool returns, see
[mcp.md](mcp.md)): one envelope for every verb, with a `verb` discriminator and a `results` array
whose entries are verb-shaped:

```json
{
  "querySchemaVersion": "1.4",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "verb": "consumers",
  "files": ["model.em"],
  "args": { "event": "Order Placed" },
  "results": [
    { "ref": "open-orders/view.open-orders", "kind": "view", "name": "Open Orders", "sliceKey": "open-orders", "sliceName": "Open Orders", "via": "event->view" }
  ]
}
```

- `args` echoes the resolved query parameters (`null` for an omitted optional one), for
  traceability.
- `consumers`/`producers` results carry `{ ref, kind, name, sliceKey, sliceName, via }`;
  `producers` additionally carries `uiTriggers: [...]` (the same shape, for each `ui` wired to
  that producing command).
- `downstream`/`upstream` results add `depth` (hop count from `--of`) to the same shape.
- `slices` results carry `{ ref, name, index, pattern, status, storyline, personas, contexts, tags }`
  (`storyline` since query schema `1.3`, GH #277: the `storyline` block the slice is declared in, or
  `null`). `em query slices --storyline <name>` keeps only that storyline's slices; an unknown name is an
  error listing the declared ones. Since query schema `1.4` (GH #529) a slice of a model that has a
  [`code-map.yaml`](code-map-schema.md) also carries `places`, `{ repo, root }[]`: the places its
  elements live in, the same list `em export` gives as `slice.places`. The key is absent for a
  model with no code map. A slice that closed while one of its repositories was deferred
  (GH #587) carries `unitsOutstanding`, the repo ids its shipped record does not name; the key is
  absent when there is none. `--repo <id>` keeps the slices with a place in that repo, and is echoed
  in `args` only when given, so a query without it answers as it did in `1.3` apart from the
  version.
- `invariant` results carry `{ id, sliceRef, sliceName, docPath, status, citations, rule, declaredIn }` —
  `citations` is `null` when `--tests` wasn't given, else `{ file, line }[]` (possibly empty).
  `declaredIn` (query schema 1.2, MIL-265) is `"model"` for an id declared by an `invariant`
  line in the `.em` file — owned by the slice of the element that declares it, whatever any doc's
  prose says — or `"doc"` for the 1.13-style fallback (extracted from a slice doc's body, for ids
  the model does not declare). `rule` is the model's quoted rule sentence, `null` for a
  doc-declared id or an `invariant` line without one.
  Lookup is status-agnostic: an id declared in a `draft` doc is found like any other, with that
  status reported (`em coverage`'s in-scope rule decides which invariants *must* be cited, not
  which ones exist).
- `field` results carry `{ elementRef, name, type, optional, tag, assigned, renamedFrom, elementRenamedFrom }`
  (`optional` since query schema `1.2`, MIL-237; the text form prints `name?:` for an optional
  field) — the same field facts `em export`'s `FieldExport` carries, scoped to one field, plus the
  owning element's own `renamed from` chain (`elementRenamedFrom`, event/command only; `null`
  when the element was never renamed) — provenance has two axes, the field's prior names and
  the prior names of the element it lives on.
- `path` results carry `{ refs, edgeKinds, length }` — `refs` is the full node sequence
  (endpoints inclusive), `edgeKinds` one shorter (the edge between each consecutive pair);
  `length` counts real connections only (a `view-instance` step is free).

## `em system <manifest>`

Verifies a **system** — a set of models — across model boundaries (MIL-194, MIL-235). A *seam* is
one model's `public` event or view feeding a `translation` in another model. Since 1.14 the
consumer declares the seam on its own translation, with no version:
`translation Order Intake consumes checkout:event.order-submitted`
(see [dsl.md, Consuming another model's public surface](dsl.md#consuming-another-models-public-surface)).
`em system` resolves every such ref against the other models' public surface. This is the
[both ends of a flow](validation.md#both-ends-of-a-flow) rule applied across models: every
public event needs a reader somewhere in the system, and every externally fed reaction needs a
producer.

```bash
em system                        # ./system.yaml if present, else discover every *.em in the repo
em system system.yaml            # an explicit manifest; summary + diagnostics; exit 1 on any error
em system path/to/dir            # that directory's system.yaml, else discovery from it
em system system.yaml --json     # the versioned document below (also the context map)
```

### Which models: a manifest or discovery

**With a manifest.** `em system <file>` reads that file. With a directory argument, or with no
argument (the working directory), `em system` reads `system.yaml` from that directory if one is
there.

**Without one: discovery.** If the directory has no `system.yaml`, `em system` treats every
model in the repository as one system:

- Inside a git work tree it runs `git ls-files -z -- '*.em'` from the **repository root**. That
  lists tracked files only, so `.gitignore`d and untracked models are left out. It is the same
  file set the generated CI lints.
- Outside git it walks the directory, skipping `node_modules/` and `.git/`.
- `*-asis.em` files (the as-is models `em conform-scope` seeds) are always skipped.
- Model keys come from each model's declared name, as everywhere else. If two models produce the
  same key, the later file (in path order) gets `~2`, with a `duplicate-model-key` warning.
- The `--json` document has `manifest: null` and `discovery: { root, files }`. `root` is the
  repository root as reached from the path you gave (`.`, `../..`, …). It is never made absolute.

### The manifest (schema 2.0)

YAML, conventionally `system.yaml`. Any path works, and JSON is accepted because it is a YAML
subset. In 2.0 the manifest only lists which models are in the system. The seams live in the
consuming translations (`consumes`), and owners live on the model headers
(`model "Name" owner "Team"`):

```yaml
systemSchemaVersion: "2.0"      # required
name: Meridian Goods            # optional display name for the system
models:                         # required, ≥1 entry; keys ARE the model keys
  checkout:
    source: models/checkout/checkout.em        # a .em file OR an `em export --json` file
  fulfillment:
    source: models/fulfillment/fulfillment.em
```

- `source` paths resolve relative to the manifest's directory. A `.em` source is compiled
  in-process into the same document `em export --json` produces. Any other extension is read
  *as* an export document (`schemaVersion` ≥ `1.10`; `consumes`/`owner` need ≥ `1.15`, and an
  older export reads as having none). Either way the verifier only sees export documents (see
  **Reads exports only** below).
- Each `models:` key must equal that export's `model.key`. A mismatch is an error that prints the
  computed key so you can fix the manifest.
- Unknown keys anywhere are errors, not ignored. In a 2.0 manifest, `seams:` and a model
  `owner:` are errors whose message points at `em upgrade`.

**Schema 2.1: `repos:` (since 1.24.0, GH #526).** A system whose code lives in more than one
repository lists those repositories here, once. The key is optional, and a manifest declares
`systemSchemaVersion: "2.1"` to carry it:

```yaml
systemSchemaVersion: "2.1"
name: Storefront
repos:                          # optional; repo id -> { remote, deferred? }
  storefront-web: { remote: "git@github.com:acme/storefront-web.git" }
  checkout-svc:   { remote: "https://github.com/acme/checkout-svc.git" }
models:
  checkout:
    source: models/checkout/checkout.em
```

- A **repo id** is the logical name every other file uses for that repository. It is letters,
  digits, `.`, `_` or `-`, starting with a letter or digit: anything a repository directory can
  be called, so the id can be the directory name of a checkout. Two ids may not differ only by
  case.
- **`self` is reserved.** It always means the repository the model itself lives in, and is never
  declared in `repos:`. `close` (any case) is reserved too: a slice's closing step is marked
  `Em-Unit: <model>:<slice>@close` in its pull request.
- **`remote`** is required: the clone URL or `git@host:owner/repo.git` address, one string with
  no whitespace. It is recorded, never fetched. `em` does not clone, pull or push.
- **`deferred: true`** is optional (GH #587) and says the repository is **not being built yet**:
  a phone app that follows the API, a connector for a source not yet in scope. The model keeps
  the elements placed there. Their work is not owed: a work unit in a deferred repository has
  no brief and no Ledger record, nothing waits for it, and its slice closes with the units that
  were built ([multi-repo.md](multi-repo.md#a-repository-built-later)). Remove the key when the
  repository is being built. `false` is the same as leaving it out.
- **No local paths.** Where a repository is checked out on one machine is not a fact about the
  system, so it never goes in this file.
- 2.1 is additive. A 2.0 manifest reads exactly as before, `em` still writes 2.0 (the
  `em upgrade` migration writes nothing 2.1 adds), and nothing asks you to change the version
  unless you add `repos:`. `repos:` under `"2.0"` is an error that names the version to set.
  An `em` older than 1.24.0 refuses a `"2.1"` manifest as an unsupported version, so move the
  pin first.
- `em system` and its `--json` document do not report `repos:`; the system document is
  unchanged.

**Schema 1.0 manifests still verify.** A 1.0 manifest (with `seams:` and per-model `owner:`) is
still read, so an estate that hasn't migrated yet keeps working. `em system` adds one
`system-manifest-outdated` warning, and still verifies the 1.0 `seams:` with the
`seam-*` codes below. Run `em upgrade <model>.em --apply` once to migrate. Its
`system-manifest` step moves each seam into a `consumes` clause and each owner onto its model
header, then rewrites the manifest to 2.0, all in one commit (see
[upgrading.md](upgrading.md#1140)). The migrated system gives the same `em system` result as
before.

### Checks

Every finding uses the same `Diagnostic` shape as `em validate` (severity, `code`, message,
`line`, `refs`), plus `file`. Manifest-level findings point at the manifest. Per-element findings
point at that model's source. The codes are stable and safe to match in CI
([validation.md](validation.md#seam-manifest)):

| Code | Severity | When |
|---|---|---|
| `consumes-unknown-model` | error | A `consumes` ref names a model key the system doesn't have. `refs` = [the consuming translation, the ref as written] |
| `consumes-unknown-element` | error | The model exists but has no `public` event/view of that kind and slug. The message says when the element exists but isn't `public`. Same `refs` |
| `consumer-not-adapted` | error | A consuming translation still declares a field its producer's `public` element no longer has (removed, or renamed: the message names the new name via `renamed from`), or declares a shared field with a different type. One finding per binding, listing every field. `refs` = [the consuming translation, the producer element], both qualified. The message ends `producer last changed in <sha>` (`git log -n1` over the producer's `.em`, 12 characters), or `(commit unknown)` when there is no git history or the producer is an export document. A producer change that only adds a field, required or optional, never raises it: consumers tolerate unknown fields (the generated contract says so, see `em api generate`) |
| `system-manifest-invalid` | error | Shape problems: missing/unknown keys, an unsupported `systemSchemaVersion`, `seams:`/`owner:` in a 2.0 or 2.1 manifest, `repos:` in a 2.0 manifest or a malformed `repos:` entry, an unreadable/unparseable source, or (discovery) no models found |
| `system-manifest-outdated` | warning | The manifest is schema 1.0. It still verifies; run `em upgrade` |
| `system-model-key-mismatch` | error | A `models:` key ≠ that export's `model.key` (the message names the computed key) |
| `seam-duplicate` | warning | The same `(from, to)` binding declared twice: a ref repeated in `consumes`, or a 1.0 seam that a `consumes` clause already declares |
| `dangling-public-event` | warning | A `public` event/view that no `consumes` (or 1.0 seam) in the system binds: a published surface nobody consumes |
| `unbound-translation` | warning | An **externally fed** reaction (no incoming edge inside its own model) that nothing binds: a translation with no `consumes`, or another reaction kind, which can only be fed by a `from` |
| `undeclared-seam-candidate` | warning | A `public` event/view in model A whose normalized name equals a reaction's or an event's name in model B ≠ A, with no binding between them. This is the old name-matching join, demoted to a lint |
| `seam-endpoint-unresolved`, `seam-source-not-public`, `seam-consumer-not-reaction` | error | 1.0 manifests only: a legacy `seams:` entry whose `from`/`to` doesn't resolve, whose `from` isn't a `public` event/view, or whose `to` isn't a reaction |

**Consumer adaptation (MIL-239).** For every resolved `consumes` binding, `em system` compares the
consuming translation's declared fields against the producer's public element as of HEAD. The type
comparison is `em api check`'s (declared type name and array arity, or the raw type text without
whitespace or case). A translation with no field block has nothing to compare and is not counted.
The `--json` document gains `consumerAdaptation: { checked, notAdapted }` (after `discovery`);
`checked` counts bindings whose consumer declares fields, `notAdapted` those that raised the
finding. The `systemSchemaVersion` stays `2.0` (additive).

"Externally fed" is read straight off the export's `model.edges` (schema 1.10), never
re-derived. A reaction with a `from "View"` (or an explicit `arrow` into it) has an in-model
source. One without is fed from outside the model by construction, which is the shape
[patterns.md](patterns.md#translation) documents for an externally triggered Translation.

`em validate` never resolves `consumes`. It checks the ref grammar and `public-name-not-unique`
(two public elements of one kind with the same slug, which would make a ref ambiguous), and
nothing that needs another model.

### Exit codes and refusal

`0` when no error was raised (warnings never fail, same as `em validate`), `1` when any error
was. Two situations *refuse* instead (no document, the reason on stderr, exit `1`), as
`em export`/`em status` do: the manifest can't be read, parsed, or fails the shape check, or a
source can't be read, parsed, or has validation errors (run `em validate` on it first). A
binding that fails verification is **not** a refusal. `--json` still prints the full document,
with that binding's `status: "error"` and its codes in `diagnostics`, following
`em validate --json`, so a CI job always has the document to act on.

### `--json` shape

`systemSchemaVersion: "2.0"`. It is versioned independently of the npm package and of every
other command's schema, and it is exactly the document the MCP `system` tool returns
([mcp.md](mcp.md)). 2.0 changed from 1.0 in four ways: `owner` is now `string[]`; `seams[]` lists
`consumes` bindings; `manifest` can be `null`; `discovery` is new.

```json
{
  "systemSchemaVersion": "2.0",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "manifest": { "path": "system.yaml", "sha256": "…", "name": "Meridian Goods" },
  "models": [
    { "key": "checkout", "name": "Checkout", "source": "models/checkout/checkout.em",
      "sourceKind": "em", "owner": ["Storefront team"],
      "publicSurface": ["checkout/event.order-placed"] }
  ],
  "seams": [
    { "from": "checkout:checkout/event.order-placed",
      "to": "fulfillment:intake/translation.order-received",
      "fromSlice": "checkout:checkout", "toSlice": "fulfillment:intake",
      "description": null, "status": "verified", "diagnostics": [] }
  ],
  "contextMap": {
    "nodes": [ { "key": "checkout", "name": "Checkout", "owner": ["Storefront team"] } ],
    "edges": [ { "from": "checkout", "to": "fulfillment", "seams": 1 } ]
  },
  "discovery": null,
  "diagnostics": [
    { "file": "models/checkout/checkout.em", "severity": "warning", "code": "dangling-public-event",
      "message": "…", "line": 21, "refs": ["checkout:cancel-order/event.order-cancelled"] }
  ]
}
```

- `models[]` is in manifest order (discovery: path order). `sourceKind` is `em` or `export`.
  `owner` is the model header's `owner` list; for a 1.0 manifest, the manifest's `owner:` is
  used when the header names none. `publicSurface` lists the model's `public` elements as
  unqualified refs, in export order.
- `seams[]` has one entry per `consumes` ref (model, slice, element, ref order), followed by any
  1.0 manifest seams. `from` is the **resolved** producer element's qualified ref, or the ref as
  written if it didn't resolve (with a `null` `fromSlice`). `to` is the consuming translation.
  `description` is `null` for a `consumes` binding. `status` is `error` when any error-severity
  code was raised on that binding, else `verified` (a warning such as `seam-duplicate` doesn't
  fail a binding).
- `manifest` is `null` and `discovery` is `{ root, files }` when the system was discovered. With
  a manifest it is the other way round.
- Deterministic: no timestamps, stable ordering, byte-identical across runs for the same inputs.
  Paths are echoed as given or manifest-relative, never absolute, so a committed document
  doesn't embed one machine's checkout path.

### The context map

`contextMap` is the org-level view em-portal renders. **Models are nodes** (`key`, display
`name`, `owner`) and **bindings are edges**: one edge per ordered (producer, consumer) model pair
with at least one binding. `seams` counts the bindings, and edges are sorted by `(from, to)`. The
map counts the declared topology whether or not each binding verified. A failing binding shows
up in `seams[]` (and fails the exit code) instead of silently dropping off the map, which is
how the old name-matching link failed.

### Reads exports only

Verification never reads a compiled model, only export documents. That is deliberate: models
still compile independently (no compile-time coupling between repos), and cross-repository
systems work with no extra machinery. A model that lives in another repo publishes its
`em export --json` (for example as a CI artifact). The system manifest points that model's
`source` at the `.json` file, and `em system` verifies it exactly as it would a local `.em`. A
monorepo points at the `.em` files and gets the export compiled on the fly.

### One manifest or several

A system can keep **one central manifest** or **one per repo** (each listing the models it
owns, aggregated by CI). That choice is deliberately left open until pilot use settles it, and
the tooling supports both. Each manifest is verified on its own, so a per-repo manifest listing
only its own models is a complete, valid system for `em system`. Run it once per manifest, or
assemble one central manifest and run it once. Nothing in the document shape assumes either
arrangement.

### `em system codeowners`

```bash
em system codeowners [<system.yaml>|<dir>] [-o <path>] [--check] [--json]
```

Generates (MIL-234) the CODEOWNERS entries that turn the `consumes` seams into a review rule. It
loads the system exactly as `em system` does (manifest or discovery), then writes one managed
block, `# GENERATED:em-codeowners:start` ... `# GENERATED:em-codeowners:end`, into the
CODEOWNERS file:

| Entry | Owners | Why |
|---|---|---|
| `/<model dir>/` | the model's own `owner` handles | the design directory is the model team's |
| `/<model dir>/contracts/<model key>.tsp` | the producer's handles, then every team whose model has a translation that `consumes` one of its refs (sorted, deduped) | a change to the public surface cannot merge without the teams that depend on it |
| `/<model dir>/slices/**` | the model's handles, unless the repo's own CODEOWNERS already routes those slice docs, in which case that rule is restated after the directory entry (CODEOWNERS is last-match-wins) | does not fight the [ratification convention](ci.md#codeowners-routing-ratification-review) |

Paths are relative to the CODEOWNERS root, `/`-anchored, forward-slash, and ordered by manifest
or discovery order. The contract carries no source hash, so an internal edit never touches it and
only a real change of the public surface summons the consuming teams.

- **The file** is `-o <path>`, else the first of `CODEOWNERS`, `.github/CODEOWNERS`,
  `docs/CODEOWNERS` that exists under the repository root, else `CODEOWNERS` there. Paths are
  relative to the file's root (the repository root for the three standard locations, else the file's
  own directory), so models must live at or below it.
- **Unmarked content is never touched.** A file without the markers gets the block appended after
  a blank line; with markers only the block is rewritten. Re-running is idempotent.
- **Owners** must be handles (`@user`, `@org/team`) or emails. A free-text owner is skipped with a
  `note:` on stderr (`em validate` warns `owner-not-a-handle`). A model with no usable owner makes the
  command refuse: nothing is written and the exit code is `1`.
- **`--check`** never writes. It prints one of `ok:` / `missing:` / `stale:` / `no-markers:` and
  exits `1` for anything but `ok`, the vocabulary of `em ci init --check`.
- **`--json`** prints `{codeownersSchemaVersion: "1.0", generator, file, entries: [{path, owners,
  reason}], status}`, `status` being `ok`, `missing`, `stale`, `no-markers` (check) or `created`,
  `updated`, `ok` (write). `reason` is `model-dir`, `contract`, `slices` or `slices-existing`.
  The MCP `system_codeowners` tool returns the `--check --json` document, byte for byte, and never
  writes.

See [ci.md](ci.md#seams-consuming-teams-on-the-producers-contract) for wiring branch protection.
### `em system scope`

```
em system scope [<system.yaml>|<dir>] [--base <rev>] [--staged] [--json]
```

The change-set gate for a system of models (MIL-240). It answers one question: does this change
set alter a producer's contract **and** the model that consumes it in the same breath? That is
the shape of a seam break that review cannot see, because the producer's change and the
consumer's adaptation land together with nobody looking at the contract on its own. It reads
`system.yaml` (or discovers the models, exactly as `em system` does).

- **The change set** is `git diff --name-status -M <base>...HEAD` (merge-base form, what the
  branch changed since it forked), `--staged` is `git diff --cached`, and both together are the
  union. At least one of the two flags is required. Paths are repo-root-relative, both sides of
  a rename count, and no output carries an absolute path.
- **Path to model.** A path belongs to the model with the longest directory prefix, where a
  model's directory is `dirname(<model>.em)` (R6). Everything under it is that model's design:
  `slices/`, `model-versions/`, `conformance/`, `contracts/`, `.event-modeling.md`, `README.md`.
  Paths under no model directory are ignored.
- **Exemption.** A file whose every commit in `<base>..HEAD` carries an `Em-Upgrade:` trailer
  (every `em upgrade --apply` commit does) is dropped before mapping, so a mechanical migration
  may span models. A file that also has a hand-written commit, or is staged, is not exempt.

| Finding | Severity | When |
|---|---|---|
| `seam-crossing` | error, exit 1 | The producer's `public` surface changed (any structural change: compile at the base and at HEAD and compare) **or** its contract file `<model dir>/contracts/<model key>.tsp` is in the change set, **and** a model whose translations `consumes` that producer (at HEAD or at the base) has a changed path under its directory. One finding per producer and consumer pair; it names the changed elements and the consumer's paths |
| `seam-crossing-greenfield` | warning | The only surface changes are elements that are new (or newly `public`) and that no `consumes` bound at the base. New surface cannot break a consumer that did not exist yet. Any later change to it is a crossing |
| `multi-model-change-set` | warning | The change set touches two or more model directories and crosses no contract |
| `code-spans-seam` | warning | Advisory: the change set has code under the declared code roots of two models joined by a `consumes`. Roots are declared in each model's own state file with a `Code roots:` bullet, e.g. ``- **Code roots:** `src/checkout`, `src/shared` ``, repo-root-relative. Models without the bullet are not checked. Keep a model's code outside its design directory |

A producer-only change set passes, and so does a consumer-only one. Run `em api check` for the
producer-side annotation (additive or breaking) of the same public-surface change.

**There is no override: no flag, no commit trailer.** The way through a crossing is review. Put
the contract file on the consumers' CODEOWNERS (see [ci.md](ci.md#codeowners-routing-ratification-review)):
a change that has to touch the contract needs their approval, and the consumer's adaptation lands
in a following change set.

Output: a header line (`scope since <rev>: N changed paths, M models touched`, with `+ staged` /
`exempt` additions), then one line per finding (`<file>: error|warn [<code>] <message>`) on
stderr, or `ok - no issues`. `--json` prints the document below on stdout, with the same findings
on stderr; exit code unchanged. Refusals (no `--base`/`--staged`, unknown revision, not a git
repository, a model that does not load) are one `em system scope: …` line and exit 1.

```json
{
  "scopeSchemaVersion": "1.0",
  "generator": { "name": "@milehimikey/em", "version": "…" },
  "base": "origin/main",
  "staged": false,
  "changedPaths": ["models/checkout/checkout.em", "models/fulfillment/slices/receive-order.md"],
  "exemptPaths": [],
  "models": [{ "key": "checkout", "dir": "models/checkout", "paths": ["models/checkout/checkout.em"] }],
  "unmappedPaths": [],
  "crossings": 1,
  "diagnostics": [{ "file": "models/checkout/checkout.em", "severity": "error", "code": "seam-crossing", "message": "…", "line": null, "refs": ["checkout:event.order-submitted", "fulfillment"] }]
}
```

`--staged` compares the working tree's models against `HEAD` (or the base), so stage the files
you are about to commit. The MCP tool is `system_scope`.

## `em glossary <files...>`

Aggregates the terms declared across N independently-compiled `.em` models — element
names, field names, personas, contexts — into one glossary, and flags a term used
inconsistently across models. This is the ubiquitous-language complement to `em diff`:
`em diff` compares two revisions of *one* model; `em glossary` compares vocabulary across
*several* models. Each file is compiled on its own (same as `em diff`'s two-file form) —
`em glossary` never merges models, only correlates their terms by normalized name.

Every input file must compile without errors; `em glossary` refuses (same convention as
`em render`/`em export`/`em diff`) and prints each offending file's diagnostics, prefixed
with its path, when any file has one. Warnings never block and are printed the same way,
to stderr — stdout stays clean for `--json`.

Two conflict rules in v1:

- **Kind conflict** — the same normalized element name is a different `kind` in ≥2 models
  (e.g. "Order" is an `event` in one model, a `view` in another). Requiring ≥2 distinct
  models keeps this from overlapping with `em validate`'s own single-model "ambiguous
  names" check (a name reused within one file).
- **Field-type conflict** — the same normalized field name has a different `type` (or is
  typed in one model and untyped in another) across ≥2 models. Field names are a global
  namespace, not qualified by owning element, matching how `em validate`'s own
  fields-completeness checks already union field names across a slice.

Persona/context naming (e.g. casing differences like "Customer" vs. "customer") is
explicitly out of scope for v1.

| Flag | Effect |
|---|---|
| `--json` | Print the full glossary document instead of the text report |
| `-o, --out <path>` | Write the JSON document to a file instead of stdout (requires `--json`) |
| `--list-conflicts` | Print only the conflict lines, no scale summary |
| `--fail-on-conflicts` | Exit non-zero if any cross-model conflicts were found (opt-in — conflicts are warnings and don't block by default) |
| `--waive-file <path>` | Field names whose `field-type-conflict` is deliberate, one per line (`#` comments); reported as `waived`, not counted; `kind-conflict` is never waived; missing file = no waivers |

```bash
em glossary checkout.em billing.em                    # text report
em glossary checkout.em billing.em --list-conflicts    # just the conflicts, for grep/CI
em glossary checkout.em billing.em --json -o glossary.json
em glossary checkout.em billing.em --fail-on-conflicts # CI gate
```

Default text report: a one-line scale summary (`"3 models, 62 terms, 2 conflicts"`)
followed by either every conflict line or `"no conflicts"`. Deliberately **not** treated
like `divergence` (no `--fail-on-divergences` exists, because an accepted divergence must
never fail a build): a glossary conflict has no ratification mechanism in v1, so every
conflict reported is by construction un-ratified — closer in spirit to an open `issue`
than to an accepted `divergence` — hence `--fail-on-conflicts` exists, opt-in and off by
default, same shape as `em validate --fail-on-issues`.

**Waiving deliberate field-name differences (`--waive-file`, GH #355).** Generic names
(`status`, `type`, `reason`) legitimately carry different types in different bounded
contexts, so `--fail-on-conflicts` could never pass on a multi-context system. List those
field names in a waiver file, one per line, `#` comments allowed (the same contract as
`em validate --shape --waive-file`; a missing file means no waivers, so a CI job can always
pass the flag). Each line is `<field> [reason]`: the first word is the field name and any
rest (or a `#` comment) is a free-text reason, so `status quote vs invoice enums` waives `status`:

```
# glossary-waivers.txt - a quote's status is not an invoice's status
status quote vs invoice enums
reason   # per-context enums
```

A waived name is excluded from `field-type-conflict` **only** - a `kind-conflict` on the
same term still fires, and the same concept typed two ways under a name you did not waive
still fails. Waived terms stay visible: the text report adds `N waived` and a `waived:`
list, `--list-conflicts` prints them as `waived field-type-conflict ...` lines after the
conflicts, and `--json` carries them under a top-level `waived` array (present only when
`--waive-file` is given; same entry shape as `conflicts`). `--fail-on-conflicts` ignores
waived terms. A waived name that excuses nothing is noted on stderr and ignored. Names match
on the same normalized key as the glossary itself.

Example output:

```
2 models, 5 terms, 2 conflicts

kind-conflict "Order Confirmed": event in checkout.em:5 (slice "Submit Order"), view in billing.em:4 (slice "Confirm Invoice")
field-type-conflict "total": Money on event "Order Confirmed" in checkout.em:5, number on view "Order Confirmed" in billing.em:4
```

**`--json` shape** (`glossarySchemaVersion: "1.1"` — `1.1`, MIL-237: field occurrences gain `optional`; versioned independently of both `em
export`'s `schemaVersion` and `em diff`'s `diffSchemaVersion` — a glossary is a
different-shaped artifact, an N-model aggregate rather than a single model's snapshot or a
two-model comparison, and `em glossary` never reads or requires an existing `em export`
document, so the schemas evolve independently):

- `generator` — `{ name, version }` of the tool that produced the glossary.
- `models` — `{ label, sha256 }` per input file, in argument order.
- `elements` — one entry per normalized element name: `{ key, name, occurrences }`, where
  each occurrence is `{ model, kind, line, sliceName }`.
- `fields` — one entry per normalized field name: `{ key, name, occurrences }`, where each
  occurrence is `{ model, elementKind, elementName, type, optional, line, sliceName }` (`type`
  is `null` when the field is untyped; `optional` is the field's `name?:` marker and never part
  of the field-type conflict check).
- `personas` / `contexts` — one entry per normalized name: `{ key, name, occurrences }`,
  where each occurrence is just `{ model }` (collected for completeness; never
  conflict-checked in v1).
- `conflicts` — `{ type: "kind-conflict" | "field-type-conflict", term, occurrences }`,
  same occurrence shapes as above. `occurrences` is every occurrence of the term across
  *all* input models that declare it, not filtered down to the disagreeing subset — with
  3+ models, a conflict's `occurrences` array includes entries that agree with each other
  alongside the one(s) that don't (same "every occurrence" convention the text report's
  `formatConflictLine` already uses). Cross-reference `kind`/`type` per occurrence to see
  which side(s) actually disagree.
- `waived` — the `field-type-conflict`s excused by `--waive-file` (same entry shape as
  `conflicts`). A top-level key present **only** when `--waive-file` (MCP `waive_file`) is
  given; a run without it has no `waived` key. `glossarySchemaVersion` stays `1.1`.

Every array is sorted by normalized key, so output is deterministic for the same set of
inputs in the same order.

## `em catalog <files...>`

Generates a browsable static HTML site over one or more models — an index page with each
model's diagram embedded inline plus a table of its slices, and a per-slice detail page
(diagram, elements, and its `slices/<slice-name>.md` slice doc rendered as HTML, if one
exists). The doc render is section-aware (GH #402, `src/catalog/sliceDocRender.ts`): a
well-formed `### Scenario:` block renders as a Given/When/Then card, `INV-*` ids render as
chips (the first one inside the doc's own Invariants/Delta section is an anchor, every later
mention links to it), and field tables get Type/Notes-column styling — the same rendering the
live viewer's doc flyout uses (`em watch --serve`, see below). A doc with a frontmatter fence
also gets a compact pattern/version/status/drift-signal badge row above its body. Presentation
only: none of this touches `em export`'s JSON. Git stays the only
history store: the catalog is regenerated from the current `.em` file(s) each run, never a
new place data lives. This is the presentation layer the roadmap held back until there was
a concrete reason for it — more models than a repo can comfortably hold, or a non-engineer
audience that needs to browse models outside git (see [roadmap.md](roadmap.md)).

Every input file must compile without errors, same convention as `em glossary`/`em diff`:
`em catalog` refuses and prints each offending file's diagnostics, prefixed with its path,
if any file has one.

Output layout, one directory per input model so slice keys from different files never
collide even without a cross-file dedup pass:

```
<outDir>/
  index.html
  <model-key>/
    diagram.svg              (or .png, via -T)
    slices/
      <slice-key>.html
      <slice-key>.svg         (this slice's own diagram — always svg)
```

`<model-key>` and `<slice-key>` are the same kebab-case, `~2`/`~3`-deduped identity scheme
`em export` uses (`model-key` from the file's basename, `slice-key` from `em export`'s own
slice key) — stable, collision-safe, and consistent across commands.

**Slice diagrams.** Looked up at the same sibling location as slice docs —
`slices/<kebab-slug-of-slice-name>.svg`, next to the `.em` file — the path `em render
--slice` (and the `event-modeling` skill's `slice` phase) writes to. If found, it's copied
into the catalog's output tree as-is. If not, `em catalog` builds one itself (the same
pattern-shape render `--slice` does — no cropping, so this works regardless of the main
diagram's own `-T` format) and writes the result into its own output tree only — never back
into the source tree, per its presentation-layer philosophy above. Either way, the slice
page embeds this diagram as primary, with a link back to the full model diagram alongside
it. Always `.svg` — a slice diagram never depends on the catalog's own `-T` choice for the
main diagram.

**Slice docs.** A slice's doc is looked up deterministically at
`slices/<kebab-slug-of-slice-name>.md`, next to the `.em` file — the same path the
`event-modeling` skill's `slice` phase writes to. This is *not* the same thing as an
element's `note` clause (which annotates one diagram element, not a whole slice) — the two
are never conflated. Three outcomes, shown as the page/table's Status:

- No doc at that path → `no doc`; the page still shows the AST-derived facts (pattern,
  elements, fields), since those never depend on the doc.
- Doc exists but has no recognizable status — no frontmatter `status:` scalar and no legacy
  `- **Status:** ...` line (a freeform doc, not the template) → `unknown`; the doc's content
  still renders as HTML (with any frontmatter fences it does have stripped first).
- Doc matches the template → the Status value shown verbatim (`draft`, `reviewed`,
  `ready-to-implement`, `implemented`, …), read from frontmatter if present, else the legacy
  bullet line.

A fourth outcome sits alongside those three: a slice with no own doc that's ratified as
**covered** by a sibling's frontmatter `covers:` (see
[Cross-slice coverage](slice-doc-schema.md#cross-slice-coverage-covers)) shows that covering
doc's Status too, but its detail page renders a "Documented as part of &lt;covering slice&gt;"
banner linking to the covering slice's own page — never the covering doc's body inlined under
this slice's name.

Both the main diagram and every per-slice diagram embedded in the catalog carry the same
status header coloring `em render`/`em watch` do (see above) — one status source, colored
consistently everywhere it's shown.

Given more than one input model, `em catalog` also checks for a **cross-model slice-doc
collision** (MIL-160, see [Multi-model projects](#multi-model-projects) above): two input files
sharing a directory whose compiled slice keys overlap would both resolve doc lookups to the same
`slices/<key>.md` on disk. A `cross-model-slice-doc-collision` warning (never fatal — the build
still completes) is printed and added to the diagnostics `em catalog` prints after the build, the
same channel ref-collision warnings use. The documented one-directory-per-model layout never
triggers this.

**Pattern.** `em catalog` derives a slice's pattern (State Change / State View / Automation /
Translation) from the slice's element kinds (see [patterns.md](patterns.md)) rather than reading
the doc's frontmatter `pattern:` field — that field is authored/informational only today, not
yet parsed by any `em` command. An Automation or Translation slice carries a reaction alongside
its `command`/`event`, so checking translation/automation kinds first is what makes it classify
correctly instead of reading as State Change.

The catalog's Status column surfaces one field of a larger schema — see
[slice-doc-schema.md](slice-doc-schema.md) for `version`, lineage, and the
required-vs-optional rules; neither `version` nor lineage is shown in the catalog UI yet.

| Flag | Effect |
|---|---|
| `-o, --out <dir>` | Output directory (default `catalog`) |
| `-T, --format <fmt>` | Diagram format embedded in the catalog — `svg` or `png` only (default `svg`); pdf isn't browser-embeddable, so it's out of scope here |
| `--title <text>` | Catalog site title (default `Event Model Catalog`) |
| `--keep-empty-lanes` | Keep the API lane even when no slice uses it |
| `--hide-updates-from` | Leave [`updates from`](dsl.md#updates-from) links out of the picture (they are drawn dashed by default since 1.25.0); the "Kept current by" legend still lists them. Gives the picture em 1.21.0 to 1.24.0 drew, byte for byte |

```bash
em catalog model.em                              # -> catalog/
em catalog checkout.em billing.em -o site         # multiple models, one site
em catalog model.em -T png --title "Order System"
```

## `em slice new <name>`

Scaffolds a fresh `slices/<key>.md` doc (MIL-97) — the filename key is `<name>` run through
`kebabSlug()`, the same slugging helper `em scaffold` uses, so the file can never drift from
what a `note "slices/<key>.md"` binding needs to match. Writes exactly the 5 frontmatter keys
[slice-doc-schema.md](slice-doc-schema.md#required-vs-optional-by-status) requires at
`status: draft` — `schemaVersion`, `pattern`, `swimlane`, `status`, `version` — no more: no
`implementedIn` (only required once a slice has ever reached `implemented`), no lineage keys
(`split-from`/`merged-from`/`superseded-by` only apply to a split/merge/rename doc), no
commented-out guidance. The body (MIL-266) is the `# Slice: <name>` heading, the diagram-image
stub, then every `templates/slice.md` section in template order (`## Delta` excepted — a
version-1 doc has none). The **generated regions** — command/event/view field tables and the
Invariants list, each between `<!-- GENERATED:em-slice-…:start/end -->` markers — are filled from
the model when `--wire` names it, and carry the template's placeholders otherwise (`em slice
sync` fills them once the doc is bound). The **authored** sections (Intent, Trigger & Actor,
Scenarios, Open Questions, ...) carry the template's placeholder bullets and stay hand-written.
See [slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections).

`--pattern` and `--swimlane` are both required — no placeholder fallback on omission, since a
guessed default would reintroduce the exact drift this command exists to kill. `--pattern` is
validated against the same 4-value enum as the schema's `pattern` key; an invalid value is a
clear error listing the valid choices, non-zero exit.

Creates `slices/` if it doesn't exist yet. Without `--wire`, does **not** touch the model's `.em`
source — writing a brand-new file is safe to automate blindly, but editing existing `.em` text
isn't by default, so the command instead prints the exact `note "slices/<key>.md"` line to add to
the slice's primary element by hand.

| Flag | Effect |
|---|---|
| `--pattern <pattern>` | **Required.** `state-change` \| `state-view` \| `automation` \| `translation` |
| `--swimlane <swimlane>` | **Required.** Free text, conventionally `<Persona> → <Context>` |
| `-f, --force` | Overwrite the file if it already exists |
| `--wire <model-file>` | Also insert the `note "slices/<key>.md"` line into this `.em` file (MIL-161) — see below |
| `--stub` | Write a near-free stub instead (MIL-184) — see below |

```bash
em slice new "Request Payment" --pattern automation --swimlane "System → Payment"
# -> writes slices/request-payment.md, prints the note "slices/request-payment.md" line to add

em slice new "Request Payment" --pattern automation --swimlane "System → Payment" --wire model.em
# -> writes slices/request-payment.md AND inserts the note line into model.em directly
```

### `--stub` (MIL-184)

Writes the same 5 required-at-`status: draft` frontmatter keys as the ordinary (non-`--stub`)
form, but the body is a single placeholder line instead of the diagram-image stub and every
judgment section:

```markdown
# Slice: Request Payment

_Stub — deepen with the slice phase (see slice-doc-schema.md)._
```

A stub is a real doc with a real, machine-read `status` — every lifecycle tool that keys on
`doc.status` (render/`em watch` coloring, `em status`, `driftSignal`, `em slice index`) treats it
exactly like any other doc, since it's the same frontmatter dialect. It exists so a slice can
carry status before anyone's ready to write the real spec — see
[slice-doc-schema.md#stub-docs](slice-doc-schema.md#stub-docs) for what a stub can and can't pass.
Deepen it later: re-run `em slice new` (no `--stub`) with `-f`/`--force` to overwrite the
placeholder body once the team writes the real judgment sections; `--stub` and `--force` compose
freely with `--wire` exactly like the ordinary form.

`em slice stub-all` (below) is the batch form — one stub per undocumented slice in a whole model,
in a single command.

### `--wire <model-file>` (MIL-161)

Resolves `<name>`'s export key against `<model-file>`'s slices, finds that slice's **primary**
element for `--pattern` (the `command` for State Change, the `view` for State View, the reactor
— `processor`/`automation`/`saga` — for Automation, the `translation` for Translation), and
inserts `note "slices/<key>.md"` directly onto that element's own declaration line — the
mechanical edit SKILL.md's `slice` phase (step 4) used to describe as "add this line by hand."

Edits ONLY that one physical source line, never anything else in the file — no general `.em`
serializer exists (or is needed): the insertion point follows the DSL grammar exactly (a `note`
clause is recognized by the keyword anywhere on the line, not by position), so it's placed
immediately before an opening `{` that keeps a field block open past this line (matching every
existing `event X note "..." { ... }` example), or appended at the end of the line otherwise
(bare element, or an already-closed inline `{ ... }` block) — either way, everything else on the
line, and every other line in the file, is preserved byte-for-byte.

Resolution is deliberately conservative: it refuses — writing **neither** the doc nor the `.em`
edit, so nothing is left half-done — when `<model-file>` has no slice matching `<name>`'s export
key, when that slice has zero or more than one candidate element of the primary kind (ambiguous;
wire it by hand instead), or when the target line already carries a `note` clause. On any of
these, drop `--wire` and re-run — the doc still gets written and the line still gets printed to
paste by hand.

| Error | Meaning |
|---|---|
| `no slice with export key "<key>" in this model` | `<model-file>` has no slice matching `<name>`'s export key |
| `slice "<name>" has no <kind> element to wire the note onto` | The slice has zero elements of the pattern's primary kind |
| `slice "<name>" has N <kind> elements — ambiguous, wire the note by hand` | More than one candidate — which one is genuine judgment |
| `slice "<name>" is a later instance of "<view>" (again) — it has no doc of its own; the doc lives at slices/<originating-key>.md (slice "<originating-key>")` | (MIL-208) The sole `view` candidate is `again` — this slice is a **continuation** of the view's originating slice, which has the real doc; wire/ratify that slice instead |
| `this line already has a note clause — edit it by hand instead` | The primary element is already wired (or has a conflicting `note`) |

## `em slice sync <file> [<key>]`

Regenerates the **generated regions** of existing slice docs in place from the model (MIL-266):
each command's, event's and read model's field table and the slice's Invariants list (see
[slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections)). Run it after
any model edit. Only the text strictly between a region's two marker lines changes; every
authored byte stays as it was, and the doc's own line ending (LF or CRLF) is kept. With `<key>`,
only the doc that slice resolves to is synced. Docs are found through the same note binding `em
export` uses; a doc bound to several slices (`covers:`, continuations) gets the union of their
elements.

| Doc state | Text output | `--check` |
|---|---|---|
| every region current | `ok: <path>` | `ok: <path>` |
| a region differs from the model | `synced: <path> (<regions>)` | `stale: <path> (<regions>)`, exit 1 |
| no `em-slice-*` marker at all (e.g. a pre-1.14 doc), unsigned | adopts the story line (below): `synced: <path> (em-slice-story)`; its field tables are still not inserted | `stale: <path> (em-slice-story)`, exit 1 |
| no `em-slice-*` marker at all, signed (`ratifiedHash:`) | stderr `note: <path> has no generated regions — re-create with em slice new --force to adopt them` | `no-regions: <path>` |
| unbalanced markers | stderr `malformed: <path> (<problem>) — nothing in it was rewritten`, exit 1 | same |

A region the doc has but the model no longer needs (an element renamed or removed) is left
untouched with a `note:`; a region the model needs but the doc lacks is not inserted (that would
be an edit outside the markers) — add its marker pair, or re-create the doc with `em slice new
--force`. **One exception: the story line.**

**The story line (`em-slice-story`).** Every doc carries, right under its `![Diagram](…)` line, a
one-line generated region saying where the slice sits in its story:

```
Step 3 of 12 in **Borrow and return a tool** · after [Check Out Tool](./check-out-tool.md) · before [Return Tool](./return-tool.md) · State Change
```

The steps are the storyline's slices on the composed timeline (a model without storylines counts
the whole timeline; a continuation column synthesized from an inline `again` is not a step). A
neighbour that is a continuation slice has no doc of its own and is named, not linked. The line
carries no lifecycle status on purpose: a status flip must never make it stale. `em slice new` and
the template write the region; `em slice sync` **inserts it when missing** on an unsigned doc (a
signed doc's marker lines are under its `ratifiedHash`, so there it stays `missing` with a note
until the next revision adds the pair) — that is the upgrade path for docs written before it
existed, including a doc with no regions at all, which adopts just this one line.

**Ratified and shipped docs (GH #347, 1.19.0).** A doc that records a `ratifiedHash:` is synced
like any other and keeps its signature: `ratifiedHash` covers the authored text only (the text
between region markers is outside it — see
[slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections)), so the
rewrite never moves it, and `ratifiedRef` is never touched. After `synced:` a stderr line says what
happened to the signature:

| Recorded hash | stderr after `synced:` |
|---|---|
| current scope | `note: <path> is signed — generated regions rewritten, ratifiedHash kept (it covers the authored text only)` |
| 1.17–1.18 or pre-1.17 scope, body intact | `note: <path> is signed — generated regions rewritten, ratifiedHash re-stamped from the 1.17 scope to the current scope (same authored text, not a re-signing; ratifiedRef untouched)` (`pre-1.17 whole-body` for the oldest scope) — the old-scope hash would not survive the rewrite, so it is moved in the same write |
| matches no scope (authored text edited after sign-off) | `note: <path>'s body already failed its ratifiedHash before this sync (edited after ratification) — generated regions rewritten, nothing re-stamped; see em validate --check-signed-bodies` |

`--check` and `--json` are unchanged. A scenario stub or `{{ }}` cell sync writes into a signed
doc's region is reported by `em validate` as `slice-doc/generated-region-placeholder` (warning,
[validation.md](validation.md#generated-region-placeholders)). Sync reads the doc's own
`## Scenarios` (and `## Delta`) blocks before it writes: a collection field's scenario stub is
retired once an authored scenario covers that field and event — by the stub's `<field> after
<Event>` title, or by a Given naming the event with the field named in the block (GH #368) — so
writing the scenario and running sync clears the stub, and `--check` reports the region stale
until then.

Refuses a model with errors (`em slice sync: not syncing — fix the errors in <file>
above`), an unknown key (`em slice sync: no slice with export key "<key>" in this model`) and an
unbound one (`em slice sync: slice "<key>" has no doc bound via \`note "slices/<key>.md"\` —
nothing to sync`).

| Flag | Effect |
|---|---|
| `--check` | Never writes; exit 1 when any doc is stale (or malformed) — a CI drift check |
| `--json` | `{ sliceSyncSchemaVersion: "1.0", generator, file, docs: [{ key, path, status, regions: [{ name, status }] }] }`; doc status `ok`/`stale`/`synced`/`no-regions`/`malformed`, region status `ok`/`stale`/`synced`/`missing`/`orphan`. The MCP `slice_sync` tool returns the `--check --json` document (it never writes) |

```bash
em slice sync model.em --check
# -> stale: slices/checkout.md (em-slice-command)
em slice sync model.em
# -> synced: slices/checkout.md (em-slice-command)
```

## `em slice stub-all <file>`

The batch form of `em slice new --stub` (MIL-184): one stub doc, wired, for **every** slice in
`<file>` with no resolvable doc — the fast path to status coloring for an exploratory or
backbone-mapping model, without hand-running `slice new` once per slice. Requires a clean
compile first (same as `--wire` above); refuses, writing nothing, if `<file>` has errors.

For each slice, in model declaration order:

- A **continuation** slice (MIL-208, an again-view-only instance) is skipped — it has no doc of
  its own; the message names the originating slice.
- A slice whose doc already resolves cleanly (found, usable frontmatter) is skipped —
  **already documented**.
- A slice `classifySlicePattern` can't assign one of the 4 `pattern` values to (`unclassified` —
  an empty/malformed slice `em validate` already flags elsewhere) is skipped.
- A slice with no doc note at all, whose canonical `slices/<key>.md` path already holds a file on
  disk (an orphaned doc nothing notes), is skipped rather than silently overwritten — this
  command offers no `--force`.
- A slice with an invalid/unparseable doc already on disk is skipped — fix it by hand
  (`em validate` explains what's wrong).
- Everything else gets a fresh stub: pattern from `classifySlicePattern`, swimlane derived from
  the slice's own shape (below), wired via the exact same `wireSliceNote` `--wire` above uses. A
  slice whose note already points at the canonical path but whose file is simply missing is
  stubbed **without** re-wiring — the note is already there.

**Swimlane derivation:** the slice's first `ui` element's resolved persona, arrow-joined to its
first `event` element's resolved context, both in declaration order — `"Customer → Order"` for a
typical State Change slice with a screen. Falls back to the literal placeholder `"— → —"` when
either side is missing (a pure Automation/Translation reaction has no `ui` of its own; a bare
State View slice has no `event` of its own).

| Flag | Effect |
|---|---|
| `--status <status>` | Target status for every fresh stub: `draft` (default) \| `reviewed` \| `ready-to-implement` \| `implemented` |
| `--by <name>` | Identity for `reviewedBy`/`ratifiedBy` — **required** for any `--status` other than `draft` |
| `--implemented-in <url>` | PR/commit URL for `implementedIn` — **required** with `--status implemented` |
| `--dry-run` | List what would be stubbed/wired without writing anything |

`--status` escalates each fresh stub past `draft` using the exact frontmatter writers
`em slice review`/`em slice ratify`/`em slice mark-implemented` already own — never a
reimplementation of what those statuses write. `reviewed` applies the review writer once;
`ready-to-implement` applies review then ratify (the freshly-reviewed doc always satisfies
ratify's own review-gate check, so this never needs `--skip-review`); `implemented` applies
review, then ratify, then mark-implemented. One `--by`/today's date stamps every escalated field
this run touches — a batch scaffold, not a record of N separate human review sessions. There is
no fifth "backbone"/"existing" status: an established, already-shipped slice is
`--status implemented --implemented-in <url>`, the same four lifecycle values every other `em`
command already understands.

Prints one line per slice, in model order — `stubbed ...`/`would stub ...` or `skip ... — <reason>`.
`--dry-run` never writes a stub file, and never rewrites `<file>`.

```bash
em slice stub-all model.em                                    # one draft stub per undocumented slice
em slice stub-all model.em --dry-run                           # preview only
em slice stub-all model.em --status implemented \
  --by "Alex Rivera" --implemented-in https://github.com/org/repo/pull/1   # backbone/established slices
```

## `em slice index <file>`

Rewrites the marker-delimited Slices table in the model's sibling `README.md` (MIL-98) — the
"ONE place slices are enumerated" a model README carries (see `templates/model-readme.md`).
Every column comes from the same code paths `em export`/`em catalog` already use — export key,
AST-derived pattern (`classifySlicePattern`), and the slice-doc frontmatter join
(`resolveSliceDocJoin`) — never a second, hand-authored parse. This replaces hand-maintaining
the table by the `event-modeling` skill's `slice`/`implement` phases.

`README.md` is looked up next to `<file>`, same sibling convention as `slices/*.md`. Both the
file and the `<!-- GENERATED:slices:start -->` / `<!-- GENERATED:slices:end -->` marker pair
around the table must already exist — `em slice index` never creates either, so a missing
README or missing markers is a clear error naming the expected path/fix rather than a silent
file write. New models scaffolded from `templates/model-readme.md` already carry the marker
pair around an empty table.

**The reader's table (default since 1.21).** Five columns: `#`, `Slice`, `Pattern`, `Status`,
`Design doc` — what a person needs to find a slice. The lifecycle columns below are `em status`'s
job and come back with `--full`. For a model that declares storylines the table is written **per
storyline**: one `### <Storyline>` section each, in document order, with a `_N slices ·
[diagram](storylines/<slug>.svg)_` line (the file `em render --map` or `--storyline` writes),
the storyline's slices on the composed timeline and numbered within the story (the same "Step N
of M" the doc's story line states), then a `### Outside any storyline` section if needed. The
README's **`GENERATED:storylines`** block, when the README has the marker pair (the template
does; an older README gets a `note:` telling you to add the section), receives the storyline
table — `| Storyline | Slices | Implemented | Diagram |` plus the canvas link — so the root
README lists stories and each story lists its slices.

| Column | Source |
|---|---|
| `#` | Row position: declaration order, or the position within the storyline's section |
| `Slice` | Slice name |
| `Storyline` | (GH #277, `--full` only) the `storyline` block the slice is declared in, or `—`. **Only present when the model declares at least one `storyline`**. Sits right after `Slice` |
| `Pattern` | `em export`'s `pattern` (State Change / State View / Automation / Translation / Unclassified) |
| `Status` | The bound doc's `status`, `"unknown"` for a found-but-unusable doc (no/invalid frontmatter), `"no doc yet"` when no doc is bound at all — same found/status split `em catalog`'s Status column uses, just with "no doc yet" instead of "no doc" — or, for a continuation slice (MIL-208, no legacy doc of its own), `` continuation of `<originating-key>` `` with the Design doc column pointing at the originating slice's doc. A continuation row's `Reviewed by`, `Ratified by`, `Tracking`, `Implemented in` and `Conformed` cells are `—` (GH #275): those facts belong to the originating slice's own row |
| `Reviewed by` | (`--full`) The doc's `reviewedBy` (MIL-201), or `—` |
| `Ratified by` | The doc's `ratifiedBy` (MIL-165), or `—` |
| `Owner` | The doc's `owner` (MIL-171), or `—` |
| `Tracking` | The doc's `tracking` (MIL-171), or `—` |
| `Implemented in` | The doc's `implementedIn`, or `—` |
| `Conformed` | (MIL-214) `v<N> @ <rev>` from the doc's `conformedVersion`/`conformedAt`, or `—` when never certified. Reports the recorded certification verbatim, even when stale (`conformedVersion` no longer matches the current `version` — `driftSignal: uncertified`); `em status`/`em export`'s `driftSignal` is where "is this still current" is judged |
| `Design doc` | A link to the bound doc's `slices/<key>.md` path; `—` (no link) when the slice has no `note` binding at all (GH #275). A `note` binding whose file is missing still links, and `em validate` reports `binding-missing-file` |

| Flag | Effect |
|---|---|
| `--check` | Verify the table is current; exit non-zero on drift without writing (CI) |

```bash
em slice index model.em          # rewrite README.md's Slices table
em slice index model.em --check  # CI: fail if it's stale, never writes
```

Any input-model error (parse/validation) is reported and exits 1 before touching the README, same
as every other command. A `binding-missing-file`/`frontmatter-invalid` doc-join warning (a slice
notes a doc that's missing or malformed) prints the same way `em export` prints it — the table
still gets written, with that slice's Status reading `"no doc yet"`/`"unknown"` accordingly.

## `em roster check <file>`

The whole-model CI gate for the optional [ratifier roster](slice-doc-schema.md#who-may-ratify) (GH #259).
Tests every bound slice doc's recorded signers against the roster: `ratifiedBy` on
`ready-to-implement` **and** `implemented` docs, `reviewedBy` on any doc that has one - which
`--slice-ready <key>` (one ready slice) does not. Exit 1 on any violation
(`ratified-by-not-in-roster` / `reviewed-by-not-in-roster`, error, `refs: [<slice key>]`) or an
invalid roster (`roster-invalid`); no roster file means "nothing to check", exit 0. Docs whose
signer is the `grandfathered (unsigned before em 1.14)` placeholder are exempt and counted
(`N docs carry the grandfathered placeholder and are exempt until re-ratified`).
`--roster <path>` overrides discovery. `--json` prints `{ rosterCheckSchemaVersion: "1.0", file,
roster: { state, path }, ok, grandfathered, results[], diagnostics[] }`; each result is
`{ sliceKey, doc, role, name, status, contexts, ok, message }`. `em ci init` wires this into the
generated workflow when a roster is discovered ([ci.md](ci.md#ratifier-roster-gate)).

## `em roster init <file>`

Optional: only for teams with no git-host enforcement of who may approve (CODEOWNERS and branch rules are the primary answer). Writes a starting [`em-policy.yaml`](policy.md) (the roster lists; before 1.23.0 it wrote
`ratifiers.yaml`) beside the model (GH #259, GH #493) from the names the slice docs already record: every distinct `ratifiedBy:` becomes a `ratifiers:`
entry and every distinct `reviewedBy:` a `reviewers:` entry, each covering the whole model (narrow
them with `contexts:` by hand). The placeholder `em upgrade`'s `ratified-signoff` step writes
(`grandfathered (unsigned before em 1.14)`) is not a person and is skipped (the count is printed).
Exits 1 and writes nothing when no name is found, when the file already exists, or when a roster
already discovered higher up would be shadowed by the nearer one (`--force` overrides both).
`--roster <path>` writes somewhere else, e.g. one roster shared by several models. This is the
upgrade path for a repo adopting the roster: seed it from history so nobody who has already signed
is locked out, then trim.

## `em slice review <file> <slice-key> --by <name>`

Gives `status: reviewed` a mechanical path into a slice doc (MIL-201) — the **first** of the two
human gates, and the per-slice outcome of a stakeholder review session. See
[process.md#the-slice-lifecycle-gates](process.md#the-slice-lifecycle-gates) for the whole
lifecycle. Sets three frontmatter fields on the doc resolved from `<slice-key>` via the same
note-binding join `ratify`/`mark-implemented`/`--slice-ready`/`em export` use
(`resolveSliceDocJoin` — MIL-121 cross-binding included, so the file actually edited may be a
*different* slice's doc when this slice's doc is only reached via a ratified `covers:` entry):

```yaml
status: reviewed
reviewedBy: <name>
reviewedOn: <date>
```

Reviewing is not ratifying. Review records that the room walked this slice and every open
question it raised is resolved; ratification is a separate, later, usually multi-person gate that
flips `reviewed` → `ready-to-implement` (`em slice ratify`). A facilitator running a review
session ends each walked slice here and never reaches for `ratify`.

`--by <name>` is required — free text, typically the facilitator's or reviewer's name (spaces are
fine). `--on <date>` is optional, `YYYY-MM-DD`; defaults to today (local date), same convention
`em slice ratify --on` uses. `reviewedBy`/`reviewedOn` are additive, optional frontmatter keys in *every*
status (docs/slice-doc-schema.md) — a doc that never went through this command simply has
neither, and every existing `em` command already tolerates an absent field.

**Reviewer roster (GH #259, 1.18.0; optional).** `--by` is free text; the git host decides who may approve. With an opt-in roster, `--by` is checked against the `reviewers:`
list of the [roster](slice-doc-schema.md#who-may-ratify) (`em-policy.yaml`) when the file has one (`--roster
<path>` overrides discovery); a roster without `reviewers:`, or no roster at all, leaves review
unrestricted.

Never touches `version:` or the doc body (beyond the deferred-question re-open above): the write is a surgical in-place edit of just the
`status:`/`reviewedBy:`/`reviewedOn:` lines (inserting whichever of `reviewedBy:`/`reviewedOn:`
the doc doesn't have yet, immediately after `status:`), same as `em slice ratify` — not a
parse-and-re-serialize, so every other line — key order, spacing, comments, the whole body —
survives byte-for-byte. It never touches `ratifiedBy:`/`ratifiedOn:` either.

Legal from `status: draft` (the ordinary case) and from `reviewed` itself. Idempotent: re-running
with the same `--by`/`--on` pair once the doc is already `status: reviewed` with both recorded is
a no-op (reports as such, exits 0). Refuses, non-zero exit, leaving the file untouched, if the doc
is already `status: reviewed` with a **different** `reviewedBy`/`reviewedOn` recorded — this
command never silently overwrites provenance, same discipline `ratify`/`mark-implemented` hold.
`--again` is the deliberate re-record (GH #333): on a doc already `status: reviewed` it overwrites
`reviewedBy`/`reviewedOn` with the new `--by`/`--on` and prints old -> new; it is refused on
`ready-to-implement`/`implemented` exactly like review itself. (There is no review hash: a body edit
after review is re-reviewed with `--again`.)

**Open Questions gate (GH #333, 1.18.1).** Review records that every open question is resolved, so it
refuses (exit 1, file untouched) a doc with any unchecked `- [ ]` item under `## Open Questions` — the
same parse `--slice-ready`'s `noUncheckedOpenQuestions` gate uses. The message names the first
unchecked item and the count. Resolve it, or park it with [`em slice defer`](#em-slice-defer-file-slice-key-question).
A fresh `em slice new` doc carries the placeholder item `- [ ] {{question}}`; edit it (replace it with the real questions, or a checked `- [x] none`) before reviewing. `--allow-open` records a deliberately partial walk anyway and prints a one-line notice on stderr naming the open count.

Refuses a doc already `ready-to-implement` or `implemented`: review applies *before* ratification,
and a slice that has already shipped is reopened with [`em slice revise`](#em-slice-revise-file-slice-key)
(which clears the old review and sign-off), not reviewed in place.

Scoped the same way `em slice ratify`/`em export --slice`/`em validate --slice-ready` are: only a
model error concerning THIS slice (its bare export key, or an element ref prefixed `<key>/`)
refuses — an unrelated slice's breakage elsewhere in a large, still-WIP model doesn't block it.

**Batch (GH #491, 1.23.0).** A storyline is walked as a unit, so it can be signed as one:
`em slice review <file> <key> <key>... --by <name>` (two or more keys) or
`em slice review <file> --storyline <name> --by <name>`. Keys together with `--storyline` is an error;
`--storyline` takes the storyline's **own** slices that still have something to sign. It leaves out, with
one `not included:` line on stderr for each reason: a slice whose doc belongs to another storyline (this
storyline only shows its view again; sign that one by key if its doc changed), a slice that has shipped
with no next version open, and one that is already ratified with its body intact (for `review`, any
ratified slice). A ratified doc that was edited since sign-off is not left out: it refuses. A storyline
with nothing left to sign exits 1 and says so. Explicit keys are never left out. The batch is **all-or-nothing**: every slice is planned first through the same checks
a single key gets (errors scoped to the slice, roster, the Open Questions gate, `--again`, `--allow-open`),
and the docs are written only when every slice is accepted — otherwise nothing is written, every refusal is
listed on stderr (`em slice review: <key>: <reason>`, then a summary line) and the exit code is 1. A slice
already reviewed by the same name and date counts as accepted (a no-op line). Two keys that resolve to one
doc (a `covers:` cross-binding) write it once. Output is the single-key line, one per slice, in order; the
per-slice frontmatter record is unchanged. There is no `--json` on this command, so none is added. A single
key behaves exactly as before.

| Flag | Effect |
|---|---|
| `--by <name>` | **Required.** The reviewer's (or facilitator's) name |
| `--storyline <name>` | Batch: every slice of this storyline (not with slice keys) |
| `--on <date>` | Review date, `YYYY-MM-DD` (default: today, local date) |
| `--again` | Re-record `reviewedBy`/`reviewedOn` on a doc already `status: reviewed` (prints old -> new) |
| `--allow-open` | Record the review although `## Open Questions` has unchecked items; prints a notice with the count |

| Error | Meaning |
|---|---|
| `<doc path>: <n> unchecked Open Questions item(s) — first: "<text>"` | The Open Questions gate above; resolve/defer them or pass `--allow-open` |
| `no slice with export key "<key>" in this model` | `<slice-key>` resolves to no slice ([slice keys](#slice-keys)); the message lists the valid keys |
| `"<key>" is a continuation of "<originating-key>" (view "<name>" again) — it has no doc of its own; review "<originating-key>" instead` | (MIL-208) `<slice-key>` is an again-view-only slice with no legacy doc — review the originating slice named |
| `slice "<key>" has no doc bound via ...` | No `note "slices/<key>.md"` (or ratified cross-binding) resolves a doc |
| `slice "<key>" notes "..." but no such file exists` | The bound note names a file that isn't there |
| `slice doc "..." has missing or invalid frontmatter` | No fence, or missing a required key (`em validate` explains which) |
| ``already reviewed by ... — refusing to overwrite ... (re-record with --again)`` | The idempotent/refusal guard — see above; `--again` re-records |
| ``doc is `status: ...` — review applies before ratification`` | The doc is already `ready-to-implement`/`implemented` — use `em slice revise` |
| `invalid --on date "..."` | `--on` didn't match `YYYY-MM-DD` |

```bash
em slice review model.em request-payment --by "Sam Okafor"
em slice review model.em request-payment --by "Sam Okafor" --on 2026-09-05
```

## `em slice ratify <file> <slice-key> --by <name>`

Makes "who ratified, and when" a first-class recorded fact (MIL-165) instead of an unnamed edit
anyone with commit access could make — the **second** of the two human gates, see
[process.md#the-slice-lifecycle-gates](process.md#the-slice-lifecycle-gates).
Sets three frontmatter fields on the doc resolved from `<slice-key>` via the same note-binding
join `mark-implemented`/`--slice-ready`/`em export` use (`resolveSliceDocJoin` — MIL-121
cross-binding included, so the file actually edited may be a *different* slice's doc when this
slice's doc is only reached via a ratified `covers:` entry):

```yaml
status: ready-to-implement
ratifiedBy: <name>
ratifiedOn: <date>
ratifiedRef: <full commit sha>      # MIL-284 — inside a git repository
ratifiedHash: sha256:<hex>          # MIL-284 — always
```

`--by <name>` is required — free text, typically a person's name (spaces are fine; unlike a
PR URL, a name legitimately contains them). `--on <date>` is optional, `YYYY-MM-DD`; defaults to
today (same convention `em state set-review`'s date argument uses). `ratifiedBy`/`ratifiedOn`
are additive, optional frontmatter keys (docs/slice-doc-schema.md) — a doc that predates this
feature, or was hand-ratified, simply has neither key, and every existing `em` command already
tolerates an unknown/absent field.

**Ratifier roster (GH #259, 1.18.0; optional).** `--by` is free text and unauthenticated; the git host decides who may approve. Only when an opt-in [roster](slice-doc-schema.md#who-may-ratify) (`em-policy.yaml` lists, or a legacy `ratifiers.yaml`)
exists (beside the model, or the nearest one above it up to the repo root; `--roster <path>`
overrides), `--by` must be a name the roster permits for the slice's context(s) - all of them, for
a cross-context slice: a name that is not listed is refused (non-zero exit, file untouched) and the message lists who is permitted. No
roster file (the normal state) means no check. An unreadable or schema-invalid roster refuses too
(`roster-invalid`) rather than silently opening the gate.

**Ratification has an address (MIL-284, 1.15.0).** The sign-off also records *what* was
signed: `ratifiedRef:` is `HEAD` of the model directory's repository at the moment of
ratification — the commit whose tree holds the body being ratified — and `ratifiedHash:` is
`sha256:` over the **authored text** of the doc body (everything after the frontmatter fence, EOLs
normalised; frontmatter is excluded because this edit, `mark-implemented` and `conform` all touch it
without changing what was ratified; the text between each generated region's markers is excluded —
GH #347, since 1.19.0 — because it restates the model, which is what lets
[`em slice sync`](#em-slice-sync-file-key) refresh a ratified doc's regions without moving the hash;
the `## Open Questions` heading and its `deferred to v<n>` items are excluded too — GH #253, since
1.17.0 — because a deferral describes a later version, which is what lets
[`em slice defer`](#em-slice-defer-file-slice-key-question) write one into a ratified doc without
moving the hash; everything else, the region marker lines included, stays signed). A hash recorded
by 1.17.0–1.18.x (generated regions inside) or before 1.17.0 (the whole body) is still read as
intact while the body is; `em upgrade`'s `ratified-hash-scope` step re-stamps it, and `sync` and
`defer` do so on first touch. Beside `ratifiedHash:` it records `ratifiedSections:` (GH #487) — a hash per authored `##` section under the same exclusions, so a reader can tell which sections changed since sign-off and whether each is prose or behaviour without the old body; see the [`ratifiedSections` row](slice-doc-schema.md) of the slice-doc schema. The same-sign-off re-run (`ratify --again` with the same `--by`/`--on`)
reads the hash through the same scope check. Because a ref whose tree does not hold the signed body would
be meaningless, **ratify refuses a doc with uncommitted changes** — commit the body first — and
refuses in a repository with no commits. Outside a git work tree the ref is simply omitted; the
hash is still written, and `--slice-ready` still checks it
(`slice-ready-body-changed-since-ratification`, [validation.md](validation.md#slice-readiness)).
`em slice reratify` clears both keys with the rest of the sign-off. The idempotent re-run
below never consults git (the ratify edit itself is usually still uncommitted when someone
re-runs the command) — but it does compare the body to the recorded `ratifiedHash:`: a doc
edited after sign-off and re-run with the same `--by`/`--on` is refused, not reported as
already ratified. (`em slice conform --at` stays required: that revision belongs to the target
repo, while `ratifiedRef` is the model repo's commit before any implementation existed.)

**Which field is authoritative when the merge rewrites commits (GH #255, 1.17.0).** `ratifiedRef`
is `HEAD` of whatever branch the ratification ran on. Under a merge-commit strategy that commit
stays in the target branch's history; under **squash or rebase merges** (merge queues,
linear-history rules) it exists only on the PR branch, and once that branch is deleted it is
unreachable — `git show <ref>` fails, and `em slice mark-implemented` would have copied the
dangling pointer into `shippedRef`. So: **`ratifiedHash` identifies the signed content** and
needs no git; **`ratifiedRef` is only an address, valid while the commit stays reachable.** A
repo with that merge strategy ratifies with **`--no-ref`**: the doc gets `ratifiedHash:` (and
`ratifiedBy:`/`ratifiedOn:`) and no `ratifiedRef:` — the same record a doc ratified outside a git
work tree carries, which every reader already accepts — and `mark-implemented` later writes no
`shippedRef:`. Under `--no-ref` git is not consulted at all, so the uncommitted-changes refusal
does not apply: that check exists only to make the recorded ref's tree match the body, and with
no ref there is nothing for it to protect (the hash is computed from the body itself). A
`ratifiedRef:` line already on the doc is removed, not carried forward. The command prints
`ratified: … — ratifiedHash only, no ratifiedRef (--no-ref)`. Since 1.23.0 (GH #493) the repo-level
default is [`merge:` in `em-policy.yaml`](policy.md): `merge: squash` or `merge: rebase` makes every
`ratify` behave as if `--no-ref` were passed and says so on stderr (`notice: <policy file> sets
merge: squash -- recording the hash only`); `merge: merge-commit`, or no key, is the behaviour above.
The `--no-ref` flag still works under any policy. There is **no flag to force a ref against
policy** (edit the policy for that). An invalid policy file refuses the ratify with `policy-invalid`.

Never touches `version:` or the doc body: the write is a surgical in-place edit of just the
`status:`/`ratifiedBy:`/`ratifiedOn:` lines (inserting whichever of `ratifiedBy:`/`ratifiedOn:`
the doc doesn't have yet, right after `status:`), same as `em slice mark-implemented` — not a
parse-and-re-serialize, so every other line — key order, spacing, comments, the whole body —
survives byte-for-byte.

Idempotent: re-running with the same `--by`/`--on` pair once the doc is already
`status: ready-to-implement` with both recorded is a no-op (reports as such, exits 0). Refuses,
non-zero exit, leaving the file untouched, if the doc is already `status: ready-to-implement`
with a **different** `ratifiedBy`/`ratifiedOn` already recorded — this command never silently
overwrites provenance, same discipline `mark-implemented` holds for `implementedIn`.

**The review gate (MIL-201).** After that idempotency check, `em slice ratify` refuses any doc
whose `status` is not `reviewed` — exit 1, file byte-untouched:

```
slice "<key>" is `status: <s>` — the review gate comes first: run `em slice review <file> <key> --by <name>` after the review session, or pass --skip-review to ratify without one
```

Ratification is the sign-off *after* a review, not a substitute for one. `reviewed` is the
ordinary way in (written by [`em slice review`](#em-slice-review-file-slice-key---by-name)). A
`ready-to-implement` doc passes only when the **same signer** is completing their own record (a
hand-ratified doc missing `ratifiedOn:`, or MIL-238's confirmation added on a later run). Any
other `ready-to-implement` doc — unsigned (the leftover of a pre-1.15 `reratify`), or another
signer's — refuses with its own message, because `em slice review` would refuse it too and the
real exit is a new version:

```
slice "<key>" is `status: ready-to-implement` with no `ratifiedBy:` (the unsigned leftover of a pre-1.15 `em slice reratify`) — a new sign-off is a new version: run `em slice revise <file> <key>` to reopen it as a draft, then `em slice review --by` and `em slice ratify --by`; or pass --skip-review to ratify it in place
```

**A new version takes both gates (MIL-283, 1.15.0).** [`em slice revise`](#em-slice-revise-file-slice-key)
(formerly `reratify`) opens the next version as a `draft`; it is reviewed and ratified like v1 was.
Re-ratifying a doc that is still `status: implemented` is not a supported hop — reopen it with
`em slice revise` first (see
[slice-doc-schema.md#status-under-re-ratification](slice-doc-schema.md#status-under-re-ratification)).

**`--skip-review`** is the explicit, auditable escape hatch: it lets any status through, prints
one loud line to **stderr** naming what it skipped, and — since 1.17.0 (GH #260) — **persists the
bypass on the doc** as `reviewSkipped: <status it skipped from>`, written right after
`ratifiedOn:`:

```
notice: --skip-review — ratifying "<key>" without a recorded review (status was <s>)
```

```yaml
ratifiedBy: Alex Rivera
ratifiedOn: 2026-10-15
reviewSkipped: draft
```

Both happen only when the flag actually did something — passing `--skip-review` on a doc that
*was* reviewed is silent and writes no marker. So a later reader of the doc (or of its git
history, or a CI job diffing the PR) can tell a reviewed ratification from one that bypassed
review: `em export` carries it as `slice.doc.reviewSkipped` (schema `1.18`, `null` when absent),
`em validate --slice-ready <key> --json` as a top-level `reviewSkipped` (schema `1.3`), and a
host gate can fail or warn on it. The marker is cleared by [`em slice revise`](#em-slice-revise-file-slice-key)
with the rest of the sign-off (the next version takes both gates afresh). Docs ratified with
`--skip-review` before 1.17.0 carry no marker — em cannot reconstruct one.

`em slice ratify` never clears `reviewedBy:`/`reviewedOn:`: the review record is provenance for
the version being ratified, not something ratification consumes.

**Review by pull request (GH #494, 1.23.0).** With `review: pull-request` in
[`em-policy.yaml`](policy.md), the pull-request review *is* the review session, so a team that
reviews in the PR does not end up with `reviewSkipped:` on every slice. `ratify --by <name>` on a doc
still `status: draft` then does not refuse and needs no `--skip-review`: it writes `reviewedBy:` and
`reviewedOn:` (the same name and date as the sign-off, in the position `em slice review` would put
them) together with the sign-off, and writes no `reviewSkipped:` line. The Open Questions gate of
`em slice review` still applies: an unchecked `- [ ]` item refuses, the file untouched (`ratify` has no
`--allow-open`; resolve or defer the item with `em slice defer`). When a `reviewers:` list exists,
`--by` must satisfy it exactly as `em slice review --by` would. One stderr notice names the policy
file that made the PR review the record; passing `--skip-review` as well adds a notice that the flag
was unnecessary (the policy wins, no marker). A doc already `reviewed` is ratified as always, its own
`reviewedBy`/`reviewedOn` kept. Batch ratify behaves the same way (plan first, all-or-nothing). With
`review: session` or no policy file, nothing here applies. Readers (`em export`, `--slice-ready
--json`) change shape not at all: such a doc simply has a review and no marker.

**API-first sign-off (MIL-238).** On a *public-touching* slice — one owning at least one
`public` command, event or view — ratification also asserts that the model's contract is current
and says whether this version changes what the contract *means* to a consumer. Exactly one of two
flags is required there:

- `--meaning-unchanged` records `meaningConfirmed: true`
- `--contract-change "<why>"` records `contractChange: "<why>"` — the reason a consumer must read
  this change differently (free text, quoted; control characters and double quotes are refused)

Without either, the command refuses (exit 1, file untouched):

```
slice "<key>" touches the public surface — pass --meaning-unchanged, or --contract-change "<why>" if a consumer must read this change differently
```

Passing both refuses with `pass one of --meaning-unchanged or --contract-change "<why>", not both`.
On a slice with no `public` element neither flag is required; either is still accepted and
recorded (harmless — it states the obvious). The line is written directly after `ratifiedOn:`
and replaces any earlier `meaningConfirmed:`/`contractChange:` line. A same-identity re-run with
the same flag is a no-op; a same-identity re-run that adds a flag to a doc ratified without one
records it; a same-identity re-run with a *different* recorded confirmation refuses
(`already ratified by <by> on <on> with <recorded> — refusing to overwrite with <requested>`).
The contract itself is checked by `em validate --slice-ready` (`slice-ready-contract-stale`).

Scoped the same way `em export --slice`/`em validate --slice-ready`/`mark-implemented` are: only
a model error concerning THIS slice (its bare export key, or an element ref prefixed `<key>/`)
refuses — an unrelated slice's breakage elsewhere in a large, still-WIP model doesn't block it.

**Batch (GH #491, 1.23.0).** `em slice ratify <file> <key> <key>... --by <name>` or
`em slice ratify <file> --storyline <name> --by <name>` ratifies several slices in one run — the same
batch rules as [`em slice review`](#em-slice-review-file-slice-key---by-name) (all-or-nothing, planned
first, every refusal listed, no `--json`). `--storyline` resolves exactly as `em engagement new
--storyline` does, a continuation slice standing in as its originating unit. Per slice, everything above
applies unchanged: the review gate, `--skip-review`, `--no-ref`, the uncommitted-doc refusal, the roster
check and the upstream advisory. Two things differ. A **public-touching** slice is refused from the batch
(the message names it) — `--meaning-unchanged` / `--contract-change` is a per-slice answer, so ratify it
singly. And passing `--meaning-unchanged` or `--contract-change` with a batch is an error.

| Flag | Effect |
|---|---|
| `--by <name>` | **Required.** The ratifier's name |
| `--storyline <name>` | Batch: every slice of this storyline (not with slice keys) |
| `--on <date>` | Ratification date, `YYYY-MM-DD` (default: today, local date) |
| `--skip-review` | Ratify a doc that never passed the review gate; prints a loud notice on stderr and records `reviewSkipped: <status>` on the doc (GH #260). Unnecessary under `review: pull-request` in `em-policy.yaml` (GH #494), where the review is recorded instead and no marker is written |
| `--no-ref` | (GH #255) Record `ratifiedHash:` only — no `ratifiedRef:`, and git is not consulted (the uncommitted-changes check does not apply). For a repo whose squash/rebase merges would leave the ref unreachable. Removes a `ratifiedRef:` line already on the doc |
| `--meaning-unchanged` | (MIL-238) API-first sign-off: records `meaningConfirmed: true`. Required, or `--contract-change`, on a public-touching slice |
| `--contract-change <why>` | (MIL-238) API-first sign-off: records `contractChange: "<why>"` — a consumer must read this change differently |

| Error | Meaning |
|---|---|
| `no slice with export key "<key>" in this model` | `<slice-key>` resolves to no slice ([slice keys](#slice-keys)); the message lists the valid keys |
| `"<key>" is a continuation of "<originating-key>" (view "<name>" again) — it has no doc of its own; ratify "<originating-key>" instead` | (MIL-208) `<slice-key>` is an again-view-only slice with no legacy doc — ratify the originating slice named |
| `slice "<key>" has no doc bound via ...` | No `note "slices/<key>.md"` (or ratified cross-binding) resolves a doc |
| `slice "<key>" notes "..." but no such file exists` | The bound note names a file that isn't there |
| `slice doc "..." has missing or invalid frontmatter` | No fence, or missing a required key (`em validate` explains which) |
| `already ratified by ... — refusing to overwrite` | The idempotent/refusal guard — see above |
| `slices/<key>.md has uncommitted changes — commit the body you are ratifying first (ratification records the exact ref it signs)` | (MIL-284) The doc is modified or untracked in the model's repository; `ratifiedRef` must point at a tree holding the signed body |
| `cannot resolve HEAD in <dir> (no commits yet?) — ratification records the exact ref it signs` | (MIL-284) A repository with no commits |
| `slices/<key>.md: body changed since ratification (no longer matches ratifiedHash) — revert the edit, or \`em slice reratify\` and sign the new content` | (MIL-284) A same `--by`/`--on` re-run on a doc whose body moved after sign-off — the no-op path compares the hash |
| ``slice "<key>" is `status: <s>` — the review gate comes first`` | The doc never passed through `em slice review`; review it, or pass `--skip-review` |
| `slice "<key>" touches the public surface — pass --meaning-unchanged, ...` | (MIL-238) A public-touching slice needs an API-first sign-off flag |
| `pass one of --meaning-unchanged or --contract-change "<why>", not both` | (MIL-238) Both flags were passed |
| `a contract-change reason is required ...` / `contract-change reason must not contain ...` | (MIL-238) `--contract-change` was empty, or carries a control character or a double quote |
| `invalid --on date "..."` | `--on` didn't match `YYYY-MM-DD` |

```bash
em slice ratify model.em place-order --by "Alex Rivera" --meaning-unchanged          # public-touching slice
em slice ratify model.em place-order --by "Alex Rivera" --contract-change "total now includes tax"
em slice ratify model.em request-payment --by "Alex Rivera"
em slice ratify model.em request-payment --by "Alex Rivera" --on 2026-08-28
em slice ratify model.em request-payment --by "Alex Rivera" --skip-review   # no review recorded
```

**CODEOWNERS.** `em slice ratify` mechanizes the *edit*; it can't by itself stop an
un-designated person from making the same edit by hand. Route `slices/**` through a
[CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)
entry naming your team's ratifiers so the platform enforces the review — see
[ci.md#codeowners-routing-ratification-review](ci.md#codeowners-routing-ratification-review).

**Upstream advisory (MIL-198).** After the review gate above has passed — including via
`--skip-review` — `em slice ratify` checks whether the slice it's about to ratify depends on
another slice that comes *earlier* on the model's timeline (a producing element the query
index's `in` adjacency reaches one hop upstream, per `event-modeling-design/SKILL.md`'s
timeline-order discipline). For every such upstream slice living in a different slice from the
one being ratified, deduplicated and sorted by timeline position, whose doc isn't yet
`ready-to-implement`/`implemented`, it prints one line per slice to **stderr**:

```
warn: ratifying "<key>" ahead of upstream slice "<upKey>" (status: <s>)
```

`<s>` is the upstream doc's own `status:`, or the literal `no doc` when no doc is bound at all.
This is **advisory only — it never refuses ratification.** Working out of timeline order is
sometimes deliberate (a downstream slice's contract can be nailed down before its producer is
fully written up); the warning just makes that visible in the terminal and in CI logs rather than
silent. A repeated read model's own earlier instance (`view X again`) is never counted as an
upstream dependency by itself — only a genuine producing edge into an element of the slice being
ratified counts.

**Model-version advisory (retired, GH #498).** `ratify` no longer prints a "moved the model past
v<N>" warning — nothing can be done about it there, and a full `em state set-conformance` now
bumps the design version itself. `em status` and `em validate` (`model-version-stale`) still
report a stale version.

## `em slice amend <file> <slice-key> --by <name>`

Re-signs a **prose-only** change to a signed slice doc in place (GH #488, 1.23.0). A one-word fix
to a ratified doc used to cost what a rewrite costs — `em slice revise`, a review session,
`em slice ratify`, a reviewed PR and a stopped build in between. The 1.15.0 rule "a new version
takes both gates" is relaxed for **confined** changes: confined means every changed section is
prose and the public surface is untouched. A behaviour change keeps both gates. Agents still never
run this on their own behalf — `--by` names a human, same as `ratify`.

```
em slice amend model.em place-order --by "Alice Smith"
em slice amend model.em place-order --by "Alice Smith" --on 2026-11-13 --no-ref
```

Legal when the doc is `status: ready-to-implement` with a recorded `ratifiedBy` and
`ratifiedHash`, or shipped (`status: implemented`), **and** its body no longer matches
`ratifiedHash`:

- body still matches: a no-op that says so, exit 0;
- `draft` / `reviewed`: refused — nothing is signed, just edit the doc;
- no sign-off or no `ratifiedHash`: refused, pointing at `em slice ratify`;
- no `ratifiedSections:` (signed before 1.23.0): refused — run `em upgrade` while the body still
  matches (revert the edit first), or re-sign with `em slice revise` and `em slice ratify`;
- any changed section of class **behaviour**: refused (exit 1, file untouched) with the headings
  named, pointing at `em slice revise` (`--withdraw` for a never-shipped doc). The prose headings are
  `Intent`, `Trigger & Actor`, `Dependencies & Read Models Affected` and `Consumed by`; any other
  heading, or an unrecognised one, is behaviour ([slice-doc-schema.md](slice-doc-schema.md));
- a public-touching slice whose committed contract is stale (the `slice-ready-contract-stale` check
  `--slice-ready` runs) is refused — run `em api generate` first. A prose-only change cannot itself
  move the public surface (it lives in the model and the generated contract, not in authored prose
  sections), so this only stops an amendment from re-signing over a gate readiness would fail.

On success it makes surgical frontmatter edits and never touches the body:

```yaml
ratifiedRef: <full commit sha>      # as ratify: HEAD inside git; dropped with --no-ref / outside git
ratifiedHash: sha256:<hex>          # re-stamped to the amended body
ratifiedSections: <heading>=<hex>; … # re-stamped
amendedBy: <name>                   # new — the latest amendment wins; an earlier pair is replaced
amendedOn: <date>
```

`version:`, `status:`, `ratifiedBy`/`ratifiedOn`, `reviewedBy`/`reviewedOn`,
`meaningConfirmed`/`contractChange`, `implementedIn`, and the `shipped*` and `conformed*` keys are
left alone, so `em validate --slice-ready` passes again and an in-flight build does not stop; on a
shipped doc it re-signs at the shipped version and opens no draft. There is no `amendments:` count:
the doc's git history is the audit trail, and a counter would be a second source of truth. For an
unshipped slice the amendment travels in the implementation PR that found the gap, so that PR's
reviewer sees the doc diff.

`ratifiedRef:` follows `ratify`'s rule: inside a git work tree it refuses a doc with uncommitted
changes (commit the prose edit first) and records `HEAD`; `--no-ref`, or no git, records the hash
only and drops a stale `ratifiedRef:`. A doc shipped before 1.15 (`status: implemented` with no
`shippedVersion:`) has its shipped record read from `ratifiedRef:`, so that line is left untouched.
`--on <date>` defaults to today. `--roster <path>` and the default roster discovery check `--by`
exactly as `ratify` does (the `ratifiers` list). `em slice revise` clears `amendedBy`/`amendedOn`
with the rest of the sign-off.

## `em slice mark-implemented <file> <slice-key> <pr-url>`

The lifecycle flip a ratified slice's doc gets at merge (MIL-103) — see
[reference/implement.md §6](../.claude/skills/event-modeling-implement/reference/implement.md). Sets
exactly two frontmatter fields on the doc resolved from `<slice-key>` via the same note-binding
join `--slice-ready`/`em export` use (`resolveSliceDocJoin` — MIL-121 cross-binding included, so
the file actually edited may be a *different* slice's doc when this slice's doc is only reached
via a ratified `covers:` entry):

```yaml
status: implemented
implementedIn: <pr-url>
shippedVersion: <doc.version>       # MIL-284
shippedRef: <the doc's ratifiedRef>  # MIL-284 — when it has one
shippedOn: <local date>              # MIL-284 — or --on <date>
```

**The shipped record (MIL-284, 1.15.0).** Beside the link, the command records *which* version
shipped and the ref it was ratified at: `shippedVersion:` is the doc's `version:` now,
`shippedRef:` copies its `ratifiedRef:` (when the doc has none — ratified before 1.15, outside a
repository or with `--no-ref` — no `shippedRef:` is written, and a `shippedRef:` line left by the previous
version's ship is removed on the flip, GH #392), `shippedOn:` is today or `--on <date>`. `em export` joins the three with
`implementedIn` as `slice.doc.shipped` (schema `1.16`). Additive: `status: implemented` and
`implementedIn:` are unchanged; since MIL-283 `shipped` is the record every lifecycle reader
decides on (see [slice-doc-schema.md](slice-doc-schema.md#status-under-re-ratification)).

The write is a surgical in-place edit of just the `status:`/`implementedIn:` lines (inserting
`implementedIn:` fresh, right after `status:`, if the doc doesn't have one yet) plus the three
`shipped*` lines right after `implementedIn:`, not a parse-and-re-serialize, so every other line —
key order, spacing, comments, the whole body — survives byte-for-byte. `version:` and the body move
only on the auto-open below, and only the way `em slice revise` moves them.

Idempotent: re-running with the same `<pr-url>` is a no-op (reports as such, exits 0) — including
after the merge opened the next draft (below): the shipped record already names the URL, whatever
the working `status` now is, so the engagement skill's per-level pass or a CI retry never hits the
status gate. Refuses, non-zero exit, leaving the file untouched, if the shipped record already names
a **different** `implementedIn` — this command never silently overwrites provenance. (A
`ready-to-implement` doc over a shipped record is the *next* version's merge: the flip replaces the
link and the record.)

**Opens the next draft when work is already waiting (MIL-283, 1.15.0).** After the shipped record
is written, if any `## Open Questions` item is `deferred to v<N+1>` (the marker
[`em slice defer`](#em-slice-defer-file-slice-key-question) writes), the command also runs the
[`em slice revise`](#em-slice-revise-file-slice-key) transition on the same write: `status: draft`,
`version: <N+1>`, sign-off cleared, those questions back to `- [ ]` — and prints `opened draft v<N+1>:
<doc> — v<N> stays shipped` followed by an indented notice block (GH #285): `shipped:  v<N>
(implementedIn: <url>)`, `status:   draft v<N+1> — the NEXT version, opened because <n>
question(s) were deferred to it`, the reopened question titles, and the line `` `shipped:`
(`shippedVersion:`) is the record of implementation; `status:` is the next version's state``. A
reviewer who sees `status: draft` on the merge PR's slice doc should read it as "v<N> shipped, v<N+1>
open", not "never marked implemented"; `em status` says the same
(`implemented (v<N>) · draft v<N+1> open`).

`--json` (GH #285) prints `{ "path", "changed", "implementedIn", "nextDraft" }` instead of text, where
`nextDraft` is `null` or `{ "version": <N+1>, "reopened": ["<question title>", …] }` (the unchecked
questions the draft opened with, re-opened deferrals and injected queue items alike).
Questions **queued** by `em slice defer` while the doc was ratified (GH #236) count as waiting work
too: the command injects them into the new draft's `## Open Questions` and clears them from
`.event-modeling.md` (see [`em slice defer`](#em-slice-defer-file-slice-key-question)). The shipped record keeps v<N> shipped
for every reader (`em status`, coverage, conformance, the engagement Ledger), so the diagram shows a
`draft` with work on it rather than an `implemented` slice hiding a known gap. A doc with nothing
deferred stays `implemented` until someone runs `revise`. Only on the real flip — never on the
idempotent re-run or the missing-link repair.

Applies only to a **ratified** doc (MIL-277, GH #222): the starting status must be
`ready-to-implement` (the normal flip) or `implemented` (the idempotent re-run, or filling in a
missing `implementedIn` on a doc already marked shipped). Any other status — `draft`, `reviewed`,
`superseded`, empty — refuses, naming the status and pointing at `em slice ratify`. Before 1.14.2
this command flipped from whatever status the doc held; since the implement contract (§6) and the
engagement skill both run it at merge without re-checking, that let an agent record an unreviewed
slice as implemented with no human gate. There is deliberately no bypass flag here — `em slice
ratify` is the gate, and it carries its own `--skip-review` escape hatch.

Scoped the same way `em export --slice`/`em validate --slice-ready` are: only a model error
concerning THIS slice (its bare export key, or an element ref prefixed `<key>/`) refuses —
an unrelated slice's breakage elsewhere in a large, still-WIP model doesn't block it.

| Error | Meaning |
|---|---|
| `no slice with export key "<key>" in this model` | `<slice-key>` resolves to no slice ([slice keys](#slice-keys)); the message lists the valid keys |
| `"<key>" is a continuation of "<originating-key>" (view "<name>" again) — it has no doc of its own; mark-implemented "<originating-key>" instead` | (MIL-208) `<slice-key>` is an again-view-only slice with no legacy doc — mark the originating slice named implemented instead |
| `slice "<key>" has no doc bound via ...` | No `note "slices/<key>.md"` (or ratified cross-binding) resolves a doc |
| `slice "<key>" notes "..." but no such file exists` | The bound note names a file that isn't there |
| `slice doc "..." has missing or invalid frontmatter` | No fence, or missing a required key (`em validate` explains which) |
| `already marked implemented with a different URL` | The idempotent/refusal guard — see above |
| `doc is \`status: <status>\` — mark-implemented applies only to a ratified (\`ready-to-implement\`) doc: run \`em slice ratify ...\` first` | (MIL-277) The doc hasn't been ratified — a `draft`/`reviewed` slice can't be recorded as shipped; ratify it (or `--skip-review` there, auditably) and re-run |

```bash
em slice mark-implemented model.em request-payment https://github.com/org/repo/pull/42
```

### `--unit <repo>`: a slice shipped as several pull requests

Since 1.24.0 (GH #539). A slice whose code is in more than one repository
([code-map-schema.md](code-map-schema.md)) ships as one pull request per **work unit**, the
slice's code in one repository. Each is recorded on its own, and the doc flips when every unit
has one:

```bash
em slice mark-implemented model.em place-order https://github.com/acme/storefront-web/pull/12 --unit storefront-web
# recorded: place-order@storefront-web (…) — 1 of 2 units; slices/place-order.md stays ready-to-implement until checkout-svc is recorded
em slice mark-implemented model.em place-order https://github.com/acme/checkout-svc/pull/31 --unit checkout-svc
# marked implemented: slices/place-order.md (…)
```

- `--unit` names the unit by repo id, as the plan's `units[].repo` does.
- **Until the last unit is recorded** the doc keeps `status: ready-to-implement`, no shipped
  record is written, and the list so far is held in its own frontmatter key,
  `implementedInPending:`. A slice is never recorded as shipped on half its code. The call that
  completes the set removes that key and writes `implementedIn:`.
- **`implementedIn:` is not touched until then.** For a shipped slice whose next version is
  being built it still names the previous version's pull requests, as it always has; the new
  version's links collect in `implementedInPending:` and replace it at the flip. So the next
  version is recorded afresh, and can never ship on the old links.
- **`implementedIn:` then holds one link per unit**, as `<repo>=<url>` pairs, comma-separated,
  no spaces, in repo-id order:
  `implementedIn: checkout-svc=https://…/pull/31,storefront-web=https://…/pull/12`. A URL may
  not contain a comma or whitespace.
- The same URL for a unit is a no-op; a different URL for a unit already recorded is refused,
  the rule a single link has always had.
- **For a slice with two or more units a URL without `--unit` is refused** and the message
  names the units. For a slice with one unit, `--unit` is accepted and the doc is written
  exactly as without it. With no code map there are no units and `--unit` is refused.
- `--json` adds `unit` (`<key>@<repo>`), `complete` and `waiting` (the repos not yet recorded),
  and `implementedIn` is the list.

This is the last thing a slice's **closing step** does: once every unit's pull request has
merged, record them and commit the doc on a branch of the model's repository.

## `em slice revise <file> <slice-key>`

Opens the **next version of a slice doc as a real `draft`** (MIL-283, 1.15.0) — the successor of
`em slice reratify`, which is now a deprecated alias of this command. Edits the doc resolved from
`<slice-key>` via the same note-binding join `ratify`/`mark-implemented`/`--slice-ready`/`em export`
use (`resolveSliceDocJoin` — MIL-121 cross-binding included):

```yaml
status: draft
version: <current + 1>     # a shipped doc only — a never-shipped doc keeps its number (GH #486, below)
```

and clears every key that described the version being left behind — `ratifiedBy`/`ratifiedOn`/
`ratifiedRef`/`ratifiedHash` (MIL-165/284), `reviewedBy`/`reviewedOn` (MIL-201),
`meaningConfirmed`/`contractChange` (MIL-238). `implementedIn:`, the `shipped*` keys and the
`conformed*` keys are untouched: they describe the version that shipped, which is still the version
in production. Questions deferred to the new version come back as `- [ ]` (MIL-275).

**A version number moves only once that version has shipped (GH #486, 1.23.0).** `revise` on a
shipped doc opens v(N+1); on a ratified, never-shipped doc it reopens v<N> in place — there is nothing
shipped to be a delta of, and a higher version with no `## Delta` sits between "build the whole slice"
and "build a delta". Before 1.23.0 the never-shipped path bumped unless `--keep-version` was passed.

Starting states:

| Doc is | Result | Printed as |
|---|---|---|
| `status: implemented` — the **shipped** case | `draft`, `version + 1`, sign-off cleared. On a doc shipped before 1.15 (no `shippedVersion:`), the shipped record is written first (`shippedVersion: <current>`, and `shippedRef:` from `ratifiedRef:` when present) so leaving `implemented` loses nothing: every reader still sees v<N> shipped via [`shippedRecordOf`](slice-doc-schema.md#status-under-re-ratification) | `v<N> stays shipped; v<N+1> opened as draft` |
| `status: ready-to-implement` **with** `ratifiedBy:`, no `shippedVersion` — ratified, never shipped (a gap answered mid-build) | **refuses without `--withdraw`** (GH #236: it would withdraw the only implementable version). With `--withdraw`: `draft` at the **same** `version` (GH #486), sign-off cleared; the ratification of v<N> is withdrawn, nothing shipped. `--keep-version` is accepted as a no-op with a `notice:` on stderr | `ratification of v<N> withdrawn (never shipped); reopened as draft at the same version` |
| `status: ready-to-implement` **with** `ratifiedBy:` **and a `shippedVersion`** — a later version ratified over a shipped one (GH #284) | **no `--withdraw` needed** (an earlier version is in production, so this is not the only implementable one). `draft` at the **same** version (GH #486, 1.23.0: v<N> has not shipped, so its number does not move; before 1.23.0 this bumped unless `--keep-version` was passed), sign-off cleared; v<S> stays shipped | `ratification of v<N> withdrawn; v<S> stays shipped; reopened as draft at the same version` |
| `status: ready-to-implement` **without** `ratifiedBy:` — the unsigned leftover a pre-1.15 `reratify` produced | `draft` at the **same** version (nothing was signed at this version, so nothing is left behind) — the exit path for a state no command produces any more | `v<N> was never signed; reopened as draft at the same version` |
| `draft` / `reviewed` | **refuses**: the next version is already open — edit it | — |

The new version then takes the normal road: `em slice review --by` after the review session, then
`em slice ratify --by` (which records a fresh `ratifiedRef`/`ratifiedHash`, and on a public-touching
slice requires `--meaning-unchanged` or `--contract-change` again). **`--withdraw`** (GH #236) is the confirmation the unshipped ratified case needs: revising it ends
the ratification of the only implementable version, so the command refuses by default and says
so. A question found mid-build does **not** need it — [`em slice defer`](#em-slice-defer-file-slice-key-question)
queues the question and leaves the ratification (and `ratifiedHash`) valid. Pass `--withdraw` when the
spec itself must change. A shipped doc is unaffected. Either way, every question queued for v<N+1>
is **injected** into the new draft's `## Open Questions` and cleared from the queue, printed as
`injected <n> queued question(s) into Open Questions (queue cleared)`. **This command takes no
API-first flag**: the confirmation belongs to the ratification of the new version, not to opening
its draft. The pre-1.15 carve-out — "a reratified doc needs no fresh review session" — is gone with
the state that needed it: a v2 is a new spec and gets both gates.

**`--keep-version` (GH #262, 1.17.0): reopen without a bump.** Before 1.23.0 this was how a ratified,
never-shipped doc avoided the bump (a correction before a first release is not a *delta*, and a
`version` above 1 with no `## Delta` sits between the two implementation modes). Since GH #486 that is
the default, so on the never-shipped path the flag is a **no-op**: same result, plus `notice:
--keep-version is the default since 1.23.0 ...` on stderr. The same holds for a later version
ratified over a shipped one (`version: 2`, `shippedVersion: 1`): v2 has not shipped, so it keeps its
number by default and the flag is a no-op there too. On a never-shipped doc `--withdraw` is still required (it confirms *withdrawing
the ratification*); the doc then takes `em slice review --by`, `em slice ratify --by` and
`--slice-ready` again with no hand edit of the frontmatter. Nothing is reopened or injected into Open
Questions when the number does not move: a question deferred to v<N+1> still waits for v<N+1>.
**Refused on a shipped doc** (`status: implemented`): the version in production must keep its number,
the next one is a new number, so use plain `revise`. Also refused when a ratified doc's `version` is
the very version that shipped (`shippedVersion`), a state no command produces. `mark-implemented`'s
auto-open is unchanged (it opens v<N+1> of a doc that just shipped).

**Why `draft`, not an unsigned `ready-to-implement`.** Until 1.14 the bump left the doc at
`status: ready-to-implement` with the sign-off cleared — a status that lied, which MIL-258/259 then
had to special-case in `ratify`, `--slice-ready` and `em upgrade`. Since the shipped version now
lives in the shipped record (MIL-284), `status` is free to say what the working copy is.

**MIL-214 advisory (shipped case only, never refuses):** `warn: revising "<key>" whose shipped v<N>
was never certified` when the shipped version has no matching `conformedVersion:`, and `warn:
revising "<key>" with <n> unruled conformance finding(s) on the shipped version` when any
`conformance/<date>[-<name>]-findings.json` beside the model still has an unruled finding in scope
(same filename pattern as the conform gate below). When no findings file was found at all it
prints `note: no conformance findings file (...) was found beside the model` on stderr, so a
naming mismatch cannot hide the check.

| Error | Meaning |
|---|---|
| `no slice with export key "<key>" in this model` | `<slice-key>` resolves to no slice ([slice keys](#slice-keys)); the message lists the valid keys |
| `"<key>" is a continuation of "<originating-key>" … revise "<originating-key>" instead` | (MIL-208) a continuation has no doc of its own |
| `slice "<key>" has no doc bound via ...` / `notes "..." but no such file exists` / `has missing or invalid frontmatter` | The usual binding refusals |
| `doc is \`status: draft\` — the next version is already open …` | Nothing to open; edit the draft |
| `doc is ratified and has never shipped — revising it would withdraw the ratification of the only implementable version …` | (GH #236) Queue the question with `em slice defer`, or pass `--withdraw` |
| `doc's \`version:\` value "<x>" isn't a positive integer — refusing to guess a bump` | Fix `version:` by hand first |

```bash
em slice revise model.em request-payment      # v1 stays shipped; v2 opens as draft
em slice revise model.em request-payment --withdraw   # v1 ratified, never shipped: reopens as draft v1
```

### `em slice reratify <file> <slice-key>` (deprecated alias)

Since 1.15.0 `reratify` **is** `revise`: same action, same output, plus a notice on stderr
(`notice: \`em slice reratify\` is deprecated since 1.15.0 — it is \`em slice revise\` …`). Its
old `--meaning-unchanged`/`--contract-change` flags are accepted and ignored with a second notice —
the confirmation is taken by `em slice ratify` on the new version. Removed in a later minor; the
`event-modeling-design` skill and the implement contract already say `revise`.

## `em slice defer <file> <slice-key> "<question>"`

Records a question this version will not answer as **deferred to a later version** (MIL-275), so
`em validate --slice-ready` passes without a guess and the question has a return path. On a
`draft`/`reviewed` doc it rewrites the doc's own `- [ ]` Open Questions line. On a **ratified or
shipped** doc it appends the deferred item to the body (GH #253, below): a deferral sits outside
`ratifiedHash`, so the signature stays valid and the question is visible in the doc to every
reader — a question found mid-build never needs a `revise` that withdraws the ratification.

```
em slice defer <model>.em <slice-key> "<question>"        --until v<n> --decision "<what this version does>" [--by <name>] [--on YYYY-MM-DD]
em slice defer <model>.em <slice-key> --from-issue "<text>" --until v<n> --decision "<what this version does>" [--by <name>] [--on YYYY-MM-DD]
```

Two ways to name the question — exactly one of them per run. **Positional `"<question>"`**
finds the single unchecked `- [ ]` item under `## Open Questions` whose text contains
`<question>` (case-sensitive substring) on the doc resolved from `<slice-key>` (same join as
`ratify`/`reratify`) and rewrites that one line:

```
- [x] <original text> — v<current>: <decision>; deferred to v<n> (<date>[, <by>])
```

**On a ratified or shipped doc defer appends, outside the hash (GH #253).** When the doc is
`status: ready-to-implement` with `ratifiedBy:` set, or `status: implemented`, its body is the signed
spec. An item that was already there unchecked when the doc was signed is inside the hash, so defer
refuses to rewrite it (GH #607): withdraw the sign-off with `em slice revise <file> <slice-key>
--withdraw`, defer, and ratify again, or on a shipped doc let `em slice revise` open the next version
with the question still open. `ratifiedHash` is computed over
the body **minus** the `## Open Questions` heading and its `deferred to v<n>` items
([slice-doc-schema.md](slice-doc-schema.md#how-the-parser-reads-frontmatter)) — a deferral describes
a later version, not the one that was signed — so defer appends the already-deferred item

```
- [x] <question> — v<N>: <decision>; deferred to v<n> (<date>[, <by>])
```

to `## Open Questions` (opening the section at EOF when the doc has none) and the hash does not
move: `--slice-ready` stays green, `ratify`'s same-sign-off re-run still reads the doc as intact.
`<question>` is the full text to record. Before writing, defer checks that the doc as read still
matches its `ratifiedHash` (a body someone edited by hand after sign-off is refused — revert, or
`revise` and re-ratify — defer is not the command that papers over that) and verifies the result
matches it afterwards; a hash in an older scope (recorded by 1.17.0–1.18.x, or before 1.17.0) is
accepted as intact and **re-stamped in the same edit** to the current scope, body unchanged (`em
upgrade`'s `ratified-hash-scope` step does the same model-wide). Prints `deferred: <doc> (<question>
→ v<n>) — appended to the signed doc's Open Questions, outside ratifiedHash[; ratifiedHash
re-stamped to the current scope (body unchanged)]`. When v<n> opens as a draft — by
[`em slice mark-implemented`](#em-slice-mark-implemented-file-slice-key-pr-url) (at merge) or
[`em slice revise`](#em-slice-revise-file-slice-key) — the item is reopened as `- [ ] <question>`,
exactly as a pre-ratification deferral is. The work waiting on later versions shows in `em status`
(`issues.queuedQuestions`, status schema `1.10`; the text/markdown output says `N deferred to a
later version`) and in `em export` / `em export --slice <key>` as `slice.doc.queuedForNext` (schema
`1.17`) — the count of the doc's items deferred past its `version`, plus any question still queued
in `.event-modeling.md` by 1.16's defer (GH #236; `revise`/`mark-implemented` still inject those
when they open the next draft, and `em upgrade` moves leftovers into their docs). A `draft` or
`reviewed` doc — including the next version of a shipped slice — is still being written, so defer
edits it exactly as described above and never appends. `--from-issue` behaves the same way on a
signed doc (it always appended; the issue clause is still removed from the `.em`).

It then mirrors the deferral into `.event-modeling.md` beside the model, each bullet appended at
the end of its section unless an identical one exists: `- <question> (from slice <key>, deferred
to v<n>)` under `## Open questions / parking lot`, and `- <date>: deferred "<question>" on <key>
to v<n> — v<current>: <decision>[ — by <by>]` under `## Decisions log` (the dated form, so `em
changelog` sees it). The file is required and never created; both edits are computed before
either is written. `<question>` is a match substring: both bullets carry the matched item's full
text (its `**bold title**` when it opens with one, else the whole item line), not the substring;
when no item matches (the deferral is appended to a signed doc) the substring is written as
given. Re-running a deferral first made under 1.17.x leaves the doc unchanged but appends a second
full-text parking-lot bullet and Decisions line beside the old substring ones (only identical
lines are deduplicated). `--on` defaults to today's local date. `--until` must be `v<n>` with `<n>`
greater than the doc's current `version:`. Prints `deferred: <doc path> (<question> → v<n>)`;
a repeat run prints `already deferred (no-op): <doc path>`. [`em slice reratify`](#em-slice-reratify-file-slice-key)
re-opens the item when it bumps to `v<n>`. A continuation key refuses like ratify does. No MCP
tool (write path).

**`--from-issue "<text>"`** (MIL-281) is the one-command path for a question that was raised in
a review session and captured as an `issue "..."` clause in the `.em` — the form
`em validate --list-issues` lists, and the one `defer` could not see before 1.15.0. It finds the
single open issue on **this slice's own elements** whose text contains `<text>` (an issue on a
sibling slice's element is never a candidate — the deferral lands on this slice's doc), then
makes three edits, all computed before any is written:

1. **Doc:** appends `- [x] <issue text> — v<current>: <decision>; deferred to v<n> (<date>[, <by>])`
   at the end of `## Open Questions` (opening the section at EOF if a pre-template doc has
   none). If an unchecked item already containing the text exists — someone wrote it down by
   hand — that item is deferred in place instead, never duplicated.
2. **State file:** the same two bullets the positional form writes, with the issue text as the
   question.
3. **Model:** removes the `issue "..."` clause from the `.em` — the clause span only (and the
   whole line when the clause was alone on it), whether it sits on the element's declaration line
   or trails its `{ … }` field block; every other byte, including the EOL style, is untouched.
   The edited model is re-parsed first; if it would not compile cleanly or the issue count did
   not drop by exactly one, nothing is written. The deferral record replaces the red note: the
   question stops being open on the diagram (so `--slice-ready` and `--fail-on-issues` stop
   counting it) and is tracked on the doc with a return path.

Prints `deferred: <doc path> (issue "<text>" → v<n>; issue clause removed from <model>.em:<line>)`.
A repeat run finds no clause, sees the doc already carries the item deferred to `v<n>`, and prints
`already deferred (no-op): <doc path>` — nothing is written. The only thing a promoted issue can
become is a deferred question: a question the room *answers* is still recorded by editing the doc
and deleting the clause by hand.

| Error (`em slice defer: …`, exit 1) | Meaning |
|---|---|
| `pass either "<question>" or --from-issue <text>, not both and not neither` | The two forms are exclusive |
| `no unchecked Open Question matching "<q>"` | No `- [ ]` item (or no `## Open Questions` section) contains the text |
| `ambiguous — matches: <item1> \| <item2>` | More than one unchecked item matches; lengthen the text |
| `no open issue matching "<text>" on slice "<key>" (see \`em validate --list-issues\`)` | (`--from-issue`) No open `issue` on the slice's elements contains the text, and the doc does not already carry it deferred to `v<n>` |
| `no open issue matching "<text>" on slice "<key>" — but <doc> has an unchecked Open Question containing it; defer that with the positional form: …` | (`--from-issue`) The question is on the doc as a hand-written `- [ ]` item, not on the diagram — use the positional `"<question>"` form |
| `ambiguous — matches: <kind> "<name>" :<line> issue "<text>" \| …` | (`--from-issue`) More than one of the slice's issues matches; lengthen the text |
| `<model>.em: removing the issue clause at line <n> would not leave a clean model — nothing written` | (`--from-issue`) The verify-before-write re-parse failed; the model is unusual enough to edit by hand |
| `already checked: <item>` | The match is `- [x]` and not deferred to this version |
| `--until <x> must be greater than the doc's current version v<n>` | Deferral must point forward |
| `invalid --until "<x>" — expected v<n> (for example v2)` | Malformed `--until` |
| `invalid --on date "<x>" — expected YYYY-MM-DD` | Malformed date |
| `deferrer name must not be empty or contain control characters` | Bad `--by` |
| `no .event-modeling.md beside the model — defer mirrors into it and never creates it` | State file absent |
| `.event-modeling.md has no "## Open questions / parking lot" heading` / `... "## Decisions log" heading` | State file lacks the section |

## `em slice conform <file> <slice-key> --at <rev>`

Records per-slice-per-version conformance certification (MIL-214): "a conform sweep walked THIS
version of this slice's code, against target-repo revision `<rev>`, and found nothing left
unruled." Sets exactly three frontmatter fields on the doc resolved from `<slice-key>` via the
same note-binding join `ratify`/`revise`/`mark-implemented`/`em export` use
(`resolveSliceDocJoin` — MIL-121 cross-binding included), inserted directly after
`implementedIn:` when none of the three exist yet:

```yaml
conformedVersion: <the shipped version — shippedVersion:, else version: on a pre-1.15 doc>
conformedAt: <rev>
conformedOn: <local date>
```

| Flag | Effect |
|---|---|
| `--at <rev>` | Required. The target-repo revision this certification sweep diffed against — not the model repo's `ratifiedRef`/`shippedRef`, which name the sign-off commit, before any implementation existed |
| `--on <date>` | Certification date, `YYYY-MM-DD` (default: today, local date) |
| `--skip-findings-check` | Certify even with unruled findings in scope — prints a loud notice on stderr |

**You often do not need to run this after a ruling (GH #497).** [`em conform-supersede`](#em-conform-supersede-file-report-path)
`--locus --by` runs this command's own gate for every shipped slice a ruling touched and certifies
the ones that pass, at its `--as-of` revision. This command stays for the no-findings case, for a
re-run at a later revision, and for a slice the ruling did not clear; after an auto-certification at
the same revision it is a clean no-op (`already certified`).

**Squash and rebase merges, and non-git identifiers (GH #261, 1.17.0).** The natural moment to
certify is from the pull-request branch — the implementation is deployed to a per-PR environment,
the sweep runs, the slice is certified before merge — and the obvious `--at` is that branch's
`HEAD`. Under a merge-commit strategy that commit stays in the target branch's history; under
**squash or rebase merges** it exists only on the PR branch and dangles once the branch is
deleted, exactly like `ratifiedRef` ([`em slice ratify`](#em-slice-ratify-file-slice-key---by-name)).
Two ways out: pass the commit the sweep will still be able to reach (the merge commit, once it
exists), or record **what was actually exercised** instead of a revision — `--at <kind>:<id>`, an
opaque identifier with an explicit kind: `--at build:1234`, `--at deploy:eu-1-2026-10-15`,
`--at env:pr-57`. `kind` is lowercase letters, digits and dashes; the id is anything without
whitespace (it may itself contain `:`). A bare value is a git revision, as it always was — git
refnames cannot contain `:` and SHAs are hex, so a reader never has to guess
(`parseConformedAt()` in `src/catalog/sliceDoc.ts`; `kind: "git"` for a bare value). The value
is recorded verbatim in `conformedAt:` and the findings-check gate matches it exactly, so the
sweep's `conformance/<date>-findings.json` should carry the same string as its `revision`.
Reachability checks (GH #258) act on git revisions only and skip a kinded value. There is no
`<kind>:` registry — pick what your pipeline can look up later.

Legal only for a **shipped** slice (MIL-283: `status: implemented`, or any status with a
`shippedVersion:` — a draft of v<N+1> open over a shipped v<N> still has v<N>'s code to certify)
with a non-empty `implementedIn:` link — refuses otherwise (there's no code to certify, or nothing
to certify it against). `conformedVersion:` records the **shipped** version, never the open
draft's: certification is a statement about code in production. Idempotent on the exact same
`(conformedVersion, conformedAt)` pair (re-running is a no-op, `conformedOn` untouched); a
DIFFERENT `--at` for the same version simply OVERWRITES — a later re-certification is legal and
common, and `em` has no way to tell "later" from "earlier" for an arbitrary target-repo revision
string without walking that repo's own git history (which this command never does), so there's no
`--force` escape hatch to reach for. Refuses a continuation key (MIL-208 — `<slice-key>` is an
again-view-only slice with no doc of its own).

**The findings-check gate.** Reads every `conformance/<YYYY-MM-DD>-findings.json` and every
`conformance/<YYYY-MM-DD>-<anything>-findings.json` (a dash must precede `findings.json`) beside the model (GH #385; e.g.
`2026-01-01-abc-0001-findings.json` for a per-slice or per-run file; a file that is not valid
findings JSON is skipped — `em conform-findings check` diagnoses it). Scope is read from each
finding's own `slice` field, never from the file name. Of those files, **every** one whose
`revision` equals `--at` is merged (several runs can share a revision), and the command refuses
when any of them still has an unruled (`locus: null`) finding in scope for this slice (`slice`
equal to `<slice-key>`, or `slice: null` — ambiguous/whole-model findings block every slice) —
the whole point of this command existing: certification means every finding touching this
slice's version was actually ruled on. The refusal names every file that matched `--at`, with the finding ids for the ones holding unruled findings; a successful certification line ends `— findings: <file>, ...` naming the files checked.
`--skip-findings-check` overrides, printing `notice: --skip-findings-check — certifying "<key>"
with <n> unruled conformance finding(s) still in scope (id ...)` on stderr — never silent. When
**no** findings file has a `revision` equal to `--at` (none for that revision, a misnamed file,
or no `conformance/` directory) certification still proceeds — it is a note, not a refusal — but
the certification line ends `— note: no conformance findings file matches --at <rev> (...), so
the findings check had nothing to read`, so a naming mismatch cannot pass silently.

| Error | Meaning |
|---|---|
| `no slice with export key "<key>" in this model` | `<slice-key>` resolves to no slice ([slice keys](#slice-keys)); the message lists the valid keys |
| `"<key>" is a continuation of "<originating-key>" (view "<name>" again) — it has no doc of its own; conform "<originating-key>" instead` | (MIL-208) certify the originating slice named instead |
| `slice "<key>" has no doc bound via ...` | No `note "slices/<key>.md"` (or ratified cross-binding) resolves a doc |
| `slice "<key>" notes "..." but no such file exists` | The bound note names a file that isn't there |
| `slice doc "..." has missing or invalid frontmatter` | No fence, or missing a required key |
| `slice "<key>" is \`status: <x>\` with no shipped record — only a shipped slice (...) can be certified; ...` | The shipped precondition: neither `status: implemented` nor a `shippedVersion:` |
| `slice "<key>" has \`status: implemented\` (or \`shippedVersion: <n>\`) but no \`implementedIn:\` link — nothing to certify against` | The implementedIn precondition |
| `doc's \`shippedVersion:\` (or \`version:\`) value "<x>" isn't a positive integer — refusing to certify` | Can't derive `conformedVersion` from an unparseable shipped version |
| `slice "<key>" has <n> unruled conformance finding(s) in ... — rule on them (...) or pass --skip-findings-check` | The findings-check gate — see above |

```bash
em slice conform model.em request-payment --at 8f12ed8
# -> certified: slices/request-payment.md (conformedVersion: 2, conformedAt: 8f12ed8, conformedOn: 2026-09-08)
em slice conform model.em request-payment --at 8f12ed8 --skip-findings-check
```

### `em slice conform --preview` (GH #400)

The pre-ship advisory mode. Certification above means "audit **shipped** code for drift" — it refuses a slice that hasn't
shipped, so it can't participate in a loop that runs *before* merge. `--preview` is that loop's
early-signal mode: the same doc-resolution and findings-check-gate **read** as the certifying
command, legal for a slice that hasn't shipped yet, and it **never writes anything** — no
`conformedVersion:`/`conformedAt:`/`conformedOn:`, ever, on any run.

| Flag | Effect |
|---|---|
| `--preview` | Waives the shipped-status and `implementedIn:` preconditions; never writes the doc. `--at` keeps its usual meaning and shape (kinded `<kind>:<id>` values supported the same as a real certify) |
| `--json` | With `--preview`: print a JSON document instead of the text report. Refused without `--preview` |
| `--write-findings` | With `--preview`: persist the preview's own unruled findings as `conformance/<on>-<slice-key>-preview-findings.json` — see below. Refused without `--preview` |

`--skip-findings-check` is refused together with `--preview`: a preview run never refuses on
findings in the first place, so the flag would have nothing to skip.

**Ephemeral by default.** Without `--write-findings`, a `--preview` run touches no file at all —
not the slice doc (never written in this mode, same as always), and not `conformance/` either.
It only reads: the same `conformance/<date>[-<name>]-findings.json` lookup the certifying
command's findings-check gate uses, scoped to `<slice-key>` at `--at`, reported (not refused on)
as `unruledFindings` in the output. This is deliberate (GH #400 R2): a preview run must never be
able to make a later `em slice conform` (certifying) or `em state set-conformance` fail by itself
— and it structurally can't, since by default it writes nothing, and `--write-findings` (below)
only ever **mirrors** findings a reader could already discover by other means, never invents new
ones.

**`--write-findings` makes that persistence deliberate.** It writes a normal,
`findingsSchemaVersion: "1.0"` findings document — the exact same shape
[`em conform-findings check`](#em-conform-findings-check-path---json) validates — to
`conformance/<on>-<slice-key>-preview-findings.json` (the reserved `-preview-` segment means a
hand-authored conform sweep's own `<date>[-<name>]-findings.json` never collides with it).
`findings` is the run's own `unruledFindings`, ids renumbered `1..N` in the order reported (each
source file's ids are only unique within that file, so a fresh file needs its own numbering);
empty when none were found. `model` is `<file>`'s own basename; `report` is a synthetic
description (`em slice conform --preview <slice-key> --at <rev>` — there is no `report.md` this
file is a sibling of). Once written, this file is a `conformance/*.json` like any other — picked
up by `em conform-findings check`, and by any *later* findings-check-gate read (a real
certification at the same `--at`, `em state set-conformance`, `em status`) exactly the way a
hand-written findings file would be. **One asymmetry to know before opting in:** because the
`report` field is synthetic, no `<x>-report.md` sits beside this file, and
[`em conform-supersede`](#em-conform-supersede-file-report-path) — whose argument is a
report path — refuses to rule on it (the same no-sibling-report refusal as GH #391). So written
preview findings with unruled entries **will gate** `em slice conform` (certifying) and
`em state set-conformance` at that revision, and are cleared by ruling them **in the file** (set
`locus`/`resolvedBy`/`resolvedOn` by hand, the same fields `conform-supersede` writes), by
**deleting the snapshot** once it has served its purpose, or by **authoring the sibling report**
(`conformance/<on>-<slice-key>-preview-report.md`) and ruling through `conform-supersede` as
usual — `conform-supersede` alone cannot. `em state set-conformance` and the unruled-findings
gates themselves are unchanged by `--preview`/`--write-findings` — nothing here alters what
counts as "in scope" or "unruled"; it only changes whether this run's own read lands on disk for
a later read to find. `--slice-ready` does not read this file (no integration this release).

```bash
em slice conform model.em request-payment --at pr-42-head --preview
# -> preview: slices/request-payment.md (status: ready-to-implement) @ pr-42-head — no unruled conformance findings in scope (checked: conformance/2026-10-30-report.md)
# -> ephemeral — nothing written; pass --write-findings to persist a snapshot
em slice conform model.em request-payment --at pr-42-head --preview --write-findings
# -> wrote: conformance/2026-11-01-request-payment-preview-findings.json
em slice conform model.em request-payment --at pr-42-head --preview --json
```

## `em model version bump <file> --by <name>`

Bumps the model's **design version** (MIL-218, [process.md#model-versions](process.md#model-versions)):
writes `model-versions/v<N+1>.json` (`N` = the highest existing version, or `0` for the
first-ever bump — sibling of `slices/`/`conformance/`, see
[model-versions.md](model-versions.md) for the manifest shape) and rewrites the state file's
`Model version:` bullet.

| Flag | Effect |
|---|---|
| `--by <name>` | Required. The bumper's name |
| `--on <date>` | Bump date, `YYYY-MM-DD` (default: today, local date) |
| `--force` | Bump even though nothing has changed since the current version — the one case this flag is right for |

Refuses (nothing written) when:

| Error | Meaning |
|---|---|
| `no state file — run \`em scaffold\` first (...)` | A model-version bump needs a resumable state file to point its `Model version:` bullet at |
| `"<file>" has errors — fix them first` | Same refusal every other write command holds — a design version bumped against an erroring model isn't a fact worth recording |
| `a bumper name is required (--by)` | `--by` was empty/whitespace-only |
| `nothing has changed since v<N> (same model content and slice versions) — pass --force to bump anyway` | The `.em` file's content hash AND every slice's own `version:` are identical to the last bump — pass `--force` to stamp a new version anyway |

```bash
em model version bump model.em --by "Alex Rivera"
# -> bumped: model-versions/v2.json (v2)
```

## `em model version show <file> [--json]`

Prints the model's current design version and the most recently **certified** version, if any —
reads only the `model-versions/*.json` manifests, never compiles the model, so it works even on
a model with errors.

```bash
em model version show model.em
# design version: 2
# certified: v1 @ 8f12ed8 (2026-09-08)

em model version show model.em --json
```

```json
{
  "file": "model.em",
  "design": 2,
  "certified": { "version": 1, "at": "8f12ed8", "on": "2026-09-08" }
}
```

`certified` names the most recently CERTIFIED design version — which need not equal `design`
itself, since a later bump can outrun certification (the example above: v2 was bumped, but only
v1 was ever certified). `null` for either field means "never bumped"/"never certified".

## `em repos check [target]`

Since 1.24.0 (GH #528). Reports, for this machine, where each repository of a system is checked
out: `self` (the repository the model lives in) and every repo id under `repos:` in the
[`system.yaml`](#the-manifest-schema-20) that governs `target`. It is the doctor for a system
whose code is in more than one repository. **`em` never clones, pulls or pushes**: a repo that is
not there is reported, never fetched.

`target` is a `.em` file, a directory, or a `system.yaml`; the default is the working directory.
For a model file or a directory the manifest is the nearest `system.yaml` at or above it, inside
the same git repository ([code-map-schema.md](code-map-schema.md#finding-the-manifest)). With no
manifest, only `self` exists.

```
$ em repos check models/checkout/checkout.em
manifest: /work/storefront-model/system.yaml
  self            resolved  /work/storefront-model  (the model's own repository)
  storefront-web  resolved  /work/storefront-web  (sibling directory)
  checkout-svc    resolved  /src/checkout  (.em/repos.local.yaml)
  payments-svc    missing   /work/payments-svc  (sibling directory)
                  no directory there — map it with --repo payments-svc=<path> or in .em/repos.local.yaml; em does not clone
3 of 4 repos resolved, 1 not
```

### How a repo id resolves

For each id, the first source that names a path wins:

1. **`--repo <id>=<path>`**, repeatable. The path is relative to the working directory. A bare
   `--repo <path>` is accepted when the manifest declares exactly one repo, and names it.
2. **`.em/repos.local.yaml`**, at the root of the model's repository: the per-machine mapping
   (below).
3. **A sibling directory named after the id**, next to the model's repository:
   `<model repo>/../<id>`. This is what several `actions/checkout` steps or a plain "clone
   everything side by side" give you, with no configuration.

`self` is always the root of the git work tree the model is in, and cannot be mapped.

| Status | Meaning |
|---|---|
| `resolved` | The path is a directory with a `.git` entry: the root of a checkout (a linked work tree counts) |
| `missing` | No directory at the path the winning source named, or no source named one |
| `not a git repo` | The directory exists but is not the root of a checkout |

A resolved repo's `origin` URL is compared with the `remote` the manifest records, ignoring the
protocol, a user, and a `.git` suffix. A difference is a warning (`remoteMatches: false`): the id
is probably mapped to the wrong checkout. It reads the checkout's own git config and never
contacts the remote.

### `.em/repos.local.yaml`

Where a repository is checked out is a fact about one machine, so it is not committed. Write it
by hand; no `em` command writes it. (On a CI runner, the conformance workflow `em ci init`
generates writes one for the checkouts it made:
[ci.md](ci.md#when-the-models-code-is-in-other-repositories).)

```yaml
reposLocalSchemaVersion: "1.0"   # optional
repos:
  checkout-svc: /src/checkout
  payments-svc: ../services/payments     # relative to the model repository's root
  storefront-web: ~/work/storefront-web
```

- The file lives at `<model repository root>/.em/repos.local.yaml`.
- `repos:` maps a repo id to a path: absolute, relative to the model repository's root, or
  starting with `~/`. `self` is not mapped.
- Unknown keys are errors. A malformed file is reported and not used; the sibling fallback still
  applies.
- **Gitignore it.** Add `.em/*.local.yaml` to the model repository's `.gitignore`. `em repos
  check` warns when the file exists and git does not ignore it.

| Flag | Effect |
|---|---|
| `--repo <id=path>` | Map a repo id to a checkout for this run (repeatable). An id the manifest does not declare is an error |
| `--json` | Print a JSON document instead of the text report |
| `--exit-code` | Exit 1 if any repo did not resolve, or the manifest or per-machine file could not be used. Without it the command is advisory and exits 0 |

Bad arguments (an unreadable target, an undeclared id, an ambiguous bare path) exit 1 either way.

**`--json` shape** (`reposCheckSchemaVersion: "1.0"`). It carries absolute paths, because where
things are on this machine is its whole subject. It is a local report, not a document to commit.

```json
{
  "reposCheckSchemaVersion": "1.0",
  "generator": { "name": "@milehimikey/em", "version": "1.24.0" },
  "ok": false,
  "manifest": "/work/storefront-model/system.yaml",
  "manifestProblem": null,
  "modelRepoRoot": "/work/storefront-model",
  "localFile": "/work/storefront-model/.em/repos.local.yaml",
  "localFileProblems": [],
  "localFileIgnored": true,
  "repos": [
    { "id": "self", "remote": null, "status": "resolved", "path": "/work/storefront-model", "source": "self", "remoteMatches": null, "actualRemote": null },
    { "id": "payments-svc", "remote": "git@github.com:acme/payments-svc.git", "status": "missing", "path": "/work/payments-svc", "source": "sibling", "remoteMatches": null, "actualRemote": null }
  ],
  "summary": { "total": 2, "resolved": 1, "missing": 1, "notAGitRepo": 0 }
}
```

| Field | Meaning |
|---|---|
| `ok` | Every repo resolved, the manifest and per-machine file were usable, and no code repository fixes an em version of its own. A differing remote or an un-ignored per-machine file does not make it `false` |
| `emPin` / `ownEmPins` | The model repository's `.em-version` (`null` when it has none), and each place a resolved code repository fixes its own em version. See **The em pin** |
| `manifest` / `manifestProblem` | The governing manifest (`null` when none), and why its `repos:` could not be read when it could not |
| `localFile` / `localFileProblems` / `localFileIgnored` | The per-machine file when it exists; why it was not used; whether git ignores it (`null` when there is no file or git could not say) |
| `repos[].status` | `"resolved"`, `"missing"` or `"not-a-git-repo"` |
| `repos[].source` | `"self"`, `"flag"`, `"local-file"` or `"sibling"`: which source named `path`. `null` with a `null` path when the model is not in a git repository, so there is nowhere to look |
| `repos[].remoteMatches` / `actualRemote` | See above; `actualRemote` is set only when they differ |

### The em pin

Since 1.24.0 (GH #546). A system has one em pin: the `.em-version` of the model's repository.
When the manifest declares repos, the report names it, and lists every resolved code repository
that fixes an em version of its own:

```
em pin: 1.24.0 (.em-version, in the model's repository) — every repository runs em at this version
  checkout-svc: .github/workflows/ci.yml fixes em 1.22.0 itself — remove it; a code repository runs em at the version the model's repository pins
```

Three places are looked in, at the root of each resolved repository other than `self`: a
`.em-version` file, an `@milehimikey/em` entry in `package.json` (`dependencies`,
`devDependencies`, `optionalDependencies`), and `@milehimikey/em@<x.y.z>` in a file under
`.github/workflows/`. `--json` carries `emPin: { version, file } | null` and
`ownEmPins: [{ repo, file, version }]`, and `summary.ownEmPins` counts them. Any own pin makes
`ok` false, so `--exit-code` fails on one.

This works because a command that names a model file runs at the version the **model's**
repository pins, from any directory, in preference to a `.em-version` above the working
directory ([ai-workflow.md](ai-workflow.md#pinning-the-cli-to-the-same-version)). With no model
named, the pin above the working directory applies, as before.

There is no MCP tool for this command: it reports one machine's checkout paths.

## `em discover triage-check <file>`

Deterministic checker for `discovery/prd-triage.json` (GH #295), the record the discover skill's
[PRD/spec path](../.claude/skills/event-modeling-discover/reference/prd-spec-path.md) writes
when it is handed a PRD or API spec. The LLM judges (classification, grouping, rewriting); this
checks what must not be judged. Checks:

- `prdTriageSchemaVersion` is `"1.0"` and `rubricVersion` is the shipped rubric's version (`"1.0"`,
  `reference/prd-rubric.md` in the skill bundle).
- `source` names the input document (relative to the triage file, or `--source`), and **every
  `statements[].quote` and `storylines[].quote` appears verbatim in it** (Markdown emphasis and
  code marks `` ` `` `*` `_` are stripped and smart quotes straightened on both sides, whitespace
  runs are normalised; a quote under 12 characters is rejected; the agent may reword in
  `rewrite`, never in `quote`). A storyline's `quote` is the full walkthrough span.
- Exactly one storyline is `main`; ids are unique; every group names a declared storyline and is
  joined by at least one statement.
- Every statement has a rubric `category`, an `aboutBusiness` check result, a `confidence`, a
  `provenance` (`walkthrough` or `reference`) and an `outcome`
  (`modeled`/`rewritten`/`constraint`/`parked`/`question`) the category allows (`question` and
  `parked` are allowed for every category).
  `modeled`/`rewritten` need a declared `group` and a `storyline` equal to the group's; the others
  have `group: null`. `rewritten` needs `rewrite`, `parked` a `reason`, `question` a `question`;
  a `resource-or-endpoint` is never `modeled`; `low` confidence is always a `question`; every
  `constraint` appears in `constraints[]`.
- **Disagreement is a question.** The rubric records the `aboutBusiness` answer each category
  expects (`true`, `false` or `either`); a statement whose `aboutBusiness` contradicts it must have
  outcome `question` (the question text carries the proposed rewrite).
- **Walkthrough-first, checked not declared.** A `walkthrough` statement's quote must lie inside
  some storyline's quote; a `reference` statement's quote must lie outside all of them. A group is
  either *anchored* (names a storyline and has at least one `walkthrough` statement inside that
  storyline's span) or *reference-only* (every statement `reference`; `storyline: null` on the
  group and its statements, and a reference-only group that names a storyline is rejected).
  Reference-only groups pass but are listed in the report, outside every storyline (operations no
  walkthrough touches; check these are not CRUD fill). A `question` may name the group it would
  join once answered. No two statements' (normalised) quotes may equal, contain, be contained in, or partially overlap by character range in the normalised source. Only `modeled`/`rewritten` walkthrough statements anchor a group; a group anchored by questions only is an error.

It cannot judge whether a classification is right, whether every walkthrough claim has a
statement, or whether the Decisions-log entry for each parked or rejected statement was written:
that entry is prose in the state file and is unchecked.

| Flag | Effect |
|---|---|
| `--source <path>` | Check quotes against this document instead of the file's own `source` |
| `--markdown` | After a passing check, print the Markdown view of the record instead of the summary |
| `--json` | Print `{ ok, path, source, storylines, groups, statements, referenceOnlyGroups, errors }` (`source` resolved to an absolute path; on failure `{ ok, path, errors }`) |

```bash
cd examples/prd-triage && em discover triage-check prd-triage.json
# -> ok — prd-triage.json: 2 storyline(s), 6 group(s), 15 statement(s), quotes verbatim in ../../eval/inputs/meridian-goods/input.md
```

The text report prints the source relative to the working directory. Exit 1 (each error printed,
one per line) on any problem. Also exposed as the MCP `discover_triage_check` tool (see
[mcp.md](mcp.md)).

## `em conform-findings check <path>`

Read-only shape validator for a `conformance/<date>-findings.json` file (MIL-214; the conform gates also read `<date>-<name>-findings.json`) — the
structured findings record the conform skill writes directly alongside its report (no dedicated
`em conform-findings <model> <report> --add` writer exists; see
[slice-doc-schema.md](slice-doc-schema.md) / [process.md](process.md) for the record's full
shape). Checks: `findingsSchemaVersion`/`model`/`report`/`revision` are non-empty strings; each
finding has an integer `id` (unique, ascending); `surface` is one of `structural`/`spec`/
`internal`/`other`; `class`/`evidence` are non-empty strings; `slice` is a string or `null`;
`locus` is `null` or one of `model`/`doc`/`code`/`none`; `resolvedBy`/`resolvedOn` are non-empty/
valid-date-or-`null`, and BOTH are required once `locus` is non-null (a ruling is recorded with
who and when, same discipline every other ratify/review/rule act in `em` holds). A field the schema does
not name, on the document or on a finding (`severity`, `sliceVersion`, a proposed ruling), is accepted, and
`em conform-supersede` carries it through when it rewrites the file (GH #606): the schema is additive-only.

| Flag | Effect |
|---|---|
| `--json` | Print a JSON document instead of the text report |

```bash
em conform-findings check conformance/2026-09-08-findings.json
# -> ok — conformance/2026-09-08-findings.json: 3 finding(s), shape valid
em conform-findings check conformance/2026-09-08-findings.json --json
```

Exit 1 (with each shape error printed, one per line) on any problem — this is how a headless
conform run verifies what it just wrote. `--json` shape: `{ ok, path, findingsCount, errors }` —
`findingsCount` is `null` on failure, `errors` is `[]` on success. Also exposed as the MCP
`conform_findings_check` tool (see [mcp.md](mcp.md)).

## `em conform bindings check <file> --repo <path>`

GH #449: deterministic, grep-level verification of a **per-slice bindings manifest** —
`<model dir>/conformance/bindings/<slice-key>.yaml`, one file per slice, declaring every model
element and `INV-*` invariant's code site. The schema is a **file contract, not a CLI feature**:
any implementer that can commit a file can author one by hand — see
[bindings.md](bindings.md) for the full schema, written so an agent with no `em` installed can
produce a valid file from it alone. This command is the read side only; `em` never writes a
bindings file.

For each bindings file (or just `--slice`'s), checks: every bound element's `ref` resolves
against the compiled model's own export refs for that slice; every bound `file` exists under
`--repo`, and contains its `identifier` as a **plain substring** — never parsed as code, so the
check is language-agnostic by construction, the same posture `em refs --reachable-from` holds.

| Flag | Effect |
|---|---|
| `--repo <path>` | The target codebase: bound `file`s resolve relative to this path. It does not need to be a git repository; this check never shells out to git. Optional since 1.24.0: without it, the model's own repository. Repeatable as `--repo <id>=<path>` when the bindings span repositories (below) |
| `--slice <key>` | Check only this slice's bindings file (default: every `conformance/bindings/*.yaml` beside the model, sorted) |
| `--json` | Print a JSON document instead of the text report |
| `--exit-code` | Exit 1 if any binding failed (git-diff convention) — the opt-in CI gate. Without it, this command **always exits 0**: it is advisory only, never wired into `em validate` or `--slice-ready`, and a failing binding alone must never fail a build that didn't ask for the gate |

Five distinct failure kinds, so a failure is never ambiguous about which half of the contract
broke:

| Kind | Meaning |
|---|---|
| Unknown `--slice` key | The given key isn't a slice in the model — a usage error, refused immediately (exit 1 regardless of `--exit-code`) |
| `missing` | `--slice` named a real slice, but `conformance/bindings/<key>.yaml` doesn't exist |
| `malformed` | The YAML failed to parse, or failed shape validation (see [bindings.md](bindings.md)) — every problem listed, line-numbered where possible |
| `unknown-slice` | The file's own `slice:` field names a key the compiled model doesn't have (a renamed/removed slice left an orphaned file behind) |
| unknown element ref | An `elements[].ref` isn't among the model's own `<kind>.<slug>` refs for that slice |

A bound file/identifier pair that resolves cleanly but doesn't check out (the file is missing, or
the identifier isn't found in it) fails with `file not found` / `identifier not found` — the plain
evidence-walk failure the whole feature exists to make incremental instead of re-derived from
scratch every run.

```bash
em conform bindings check checkout.em --repo ../checkout-service
# conformance/bindings/place-order.yaml (slice "place-order")
#   [ok] command.place-order -> src/orders/Handler.kt ("placeOrder")
#   [FAIL] event.order-placed -> src/orders/Handler.kt ("OrderPlaced") — identifier not found
#
# summary: 1 file(s) checked, 1 failed; 2 element binding(s), 1 failed; 0 invariant binding(s), 0 failed
em conform bindings check checkout.em --repo ../checkout-service --slice place-order --exit-code
em conform bindings check checkout.em --repo ../checkout-service --json
```

**Across repositories** (since 1.24.0, GH #532). When a slice's code is in more than one
repository, each binding is looked for in the checkout of its own repo. That happens when the
model has a [`code-map.yaml`](code-map-schema.md), when a bindings file names a `repo:`
([bindings.md](bindings.md), schema 1.1), or when `--repo <id>=<path>` is given. Otherwise the
command behaves exactly as before.

- A binding's repo is its own `repo:`, or, when it names none, the slice's one repository from
  the code map. A binding with no `repo:` in a slice whose code is in several repositories fails
  with that reason: add `repo:`.
- A repo id resolves as [`em repos check`](#em-repos-check-target) reports it:
  `--repo <id>=<path>`, then `.em/repos.local.yaml`, then a sibling directory named after the
  id. `self` is the model's own repository. So with the repositories checked out side by side,
  no flag is needed.
- A bare `--repo <path>` still works when the bindings being checked are all in one repo, and
  names it. With two or more it is refused (exit 1) in favour of `--repo <id>=<path>`.
- A repo with no checkout on this machine is not fetched. Its bindings fail with
  `repo "<id>" has no checkout here`, and the rest are still checked. An id that is not declared
  under `repos:` fails as undeclared.
- The text report shows each site as `<repo>:<file>`.
- `--only-repo <id>` (since 1.25.0, GH #615) checks one repository's bindings: `<id>` is an id
  under `repos:`, or `self`. A binding in another repository is left out of the report and the
  counts, and its repository needs no checkout. A bindings file with nothing in `<id>` is left
  out too. An invariant with one site in `<id>` and one elsewhere is kept, and the other site
  prints as `[skip] … in another repository, not checked` and does not fail. What cannot be
  attributed to another repository is still checked and still fails: a malformed bindings file,
  an unknown slice, and a binding that names no `repo:` in a slice whose code is in several.
  The report ends with `only the bindings in repo "<id>" were checked`; with nothing to check it
  is `no bindings in repo "<id>"`. A bare `--repo <path>` names `<id>`. An id that is not
  declared is refused (exit 1). This is what a code repository's own CI runs
  ([`em ci init --for-repo`](#a-code-repository-em-ci-init---for-repo-id)).

```bash
em conform bindings check checkout.em                                  # repos side by side
em conform bindings check checkout.em --repo storefront-web=../web --repo checkout-svc=/src/co
em conform bindings check checkout.em --only-repo checkout-svc --exit-code   # one repository's bindings
```

`--json` shape (`bindingsCheckSchemaVersion` `"1.2"`; 1.2, GH #615, adds two keys that appear
only with `--only-repo`: a top-level `onlyRepo`, the id, after `slice`; and `skipped: true` on
an invariant site that is in another repository, which then has `ok: true`,
`repoResolved: false`, `fileExists: false` and `identifierFound: false` because nothing was
looked for. `files`, `elements`, `invariants` and `summary` then cover that repository only.
Without `--only-repo` the document is 1.1's apart from the version. On a check across repositories every
element and every invariant site also carries `repo` — the repo id its file was looked for in,
or `null` when the binding names none and the slice's code is in several — and `repoResolved`,
`false` when that repo has no checkout here or is undeclared, in which case the file was not
looked for; both keys are absent on a single-repository check, whose document is 1.0's apart
from the version): `{ bindingsCheckSchemaVersion, slice,
ok, files: [{ path, slice, kind, ok, errors, elements: [{ ref, file, identifier, note,
knownRef, fileExists, identifierFound, ok }], invariants: [{ id, enforcedIn: { file,
identifier, fileExists, identifierFound, ok }, testedIn: { ... }, ok }] }], summary: {
filesChecked, filesOk, filesFailed, elementsChecked, elementsOk, elementsFailed,
invariantsChecked, invariantsOk, invariantsFailed } }`. `slice` is `null` when every bindings
file was scanned. `fileExists`/`identifierFound` are `null` on an element whose `ref` is
unknown (`knownRef: false`) — never even looked at. Deterministic: byte-identical JSON for the
same model/repo/bindings content. Also exposed as the MCP `conform_bindings_check` tool (see
[mcp.md](mcp.md)).

## `em changelog <file>`

Renders the model's git history as a business-readable ledger — one section per commit
that touched the file, newest first, each with its structural delta (via the same
machinery as `em diff`) and any dated Decisions-log entries from that day woven in.
Roadmap framing: the model's git history *is* a ledger of business decisions; `em
changelog` renders it as one, without an LLM — same deterministic posture as `em diff`
and `em export`.

`<file>` must be tracked in a git repository. Renames are followed (`git log --follow`),
so history survives a slice/file rename. Writes markdown to stdout by default (clean —
diagnostics never print); `-o` writes a file.

| Flag | Effect |
|---|---|
| `--from <rev>` | Start the walk at this revision (inclusive) |
| `--to <rev>` | End the walk at this revision (inclusive; default `HEAD`) |
| `-o, --out <path>` | Write to a file instead of stdout |

```bash
em changelog model.em                          # full history, newest first
em changelog model.em --from v1.0               # only commits at/after v1.0
em changelog model.em --from HEAD~5 --to HEAD~1 # a bounded window
em changelog model.em -o CHANGELOG.md
```

**`--from`/`--to` semantics.** Both bounds are inclusive of the named commit — the walk
compiles to git's `<from>^..<to>` idiom, so `--from`'s own commit is the oldest entry in
the output and `--to`'s is the newest. `--to` defaults to `HEAD`. `--from` on a root
commit (no parent to exclude) falls back to an unbounded walk up to `--to` — equivalent,
since there's nothing earlier to exclude anyway.

**Section anatomy.** Each section is `## <date> — <commit subject> (<short-hash>)`
(`<date>` is the commit's author date, `YYYY-MM-DD`), followed by the structural rollup
and per-change lines (identical to `em diff`'s text report — see above), and a
`Decisions:` block when the adjacent state file has a dated entry matching that date.
Sections with no structural change *and* no matching decision are omitted — a
whitespace- or comment-only commit produces no section. A revision that fails to
parse/validate never crashes the walk; it gets a `_could not compile this revision:
<reason>_` note in its own section instead, and the next good revision diffs against
the last revision that *did* compile.

**The oldest commit is the introduction**, not a diff (it has no predecessor): its
section reads `Model introduced: N slices, M elements.` — computed by compiling that
revision, not by diffing against an empty model. A `--from` walk is different: the model
usually existed before it, so the oldest commit in the walk is diffed against the model as it
stood at the parent of `--from` and reads like every other section. It is shown as the
introduction only when the model did not exist at that parent.

**Decisions weaving.** If `<file>`'s directory has a `.event-modeling.md` state file (see
[ai-workflow.md](ai-workflow.md)), `em changelog` parses its `## Decisions log` section
for dated bullets (`- YYYY-MM-DD: …`, including any continuation lines) and attaches each
one to every section sharing its date. A decision whose date matches no commit in the
walk appears in a trailing `## Decisions not tied to a model commit` section — nothing
from the log is ever silently dropped. No state file at all is fine; the changelog just
carries no Decisions blocks.

**Determinism.** Given the same commit range and the same state file content, the output
is byte-identical — no timestamps beyond the commits' own author dates, no environment-
derived values.

## `em state`

Reads and writes the **mechanical** fields of a model's state file (`.event-modeling.md`,
see [ai-workflow.md](ai-workflow.md) and the `event-modeling` skill's `templates/state.md`):
`Model file:`, `Em version:`, `Current phase:`, `Current step:`, `Last updated:`, `Last
conformance:`, `Model version:`, `Certified:`, `Last stakeholder review:`. This is the
enforcement point for the phase enum and for the exact `Last conformance:`/`Model
version:`/`Certified:`/`Last stakeholder review:` formats the skill's `conform`/`review` phases
(and `em model version`, MIL-218) depend on — hand-editing these bullets risks a typo the next
resume/conform run can't parse.

`Model version:`/`Certified:`/`Em version:` are **migration-tolerant**: a state file predating
MIL-218/MIL-219 parses as `modelVersion: null`/`certified: null`/`emVersion: null` (their
`none`/`never`/`unknown` markers) rather than failing — the only three bullets `em state read`
treats this way. `Em version:` (MIL-219) records which `em` last wrote the file — `em scaffold`
writes it at the installed version, and every `em state` writer above refreshes it to the
currently-running em automatically (each is already rewriting the file); `em upgrade --apply`
also writes it, as its own dedicated final commit. See [model-versions.md](model-versions.md)
and [upgrading.md](upgrading.md).

Everything else in the file — Session inputs, Participants, Decisions log, Open questions, Slice
inventory — is agent-authored prose and stays out of `em state`'s reach; every mechanical-field
writer below touches only its one targeted bullet (plus `Last updated:`), leaving every other
byte of the file untouched. The one exception is the **Usage log** (`log-usage` below, MIL-161):
it's still agent-*facing* content in the sense that no `em` command ever edits a past entry, but
appending a fresh, canonically-formatted line is itself mechanical — see `log-usage`'s own
section for why it's the one write that lives here despite the line above.

**Locating the state file.** Every subcommand takes an optional `[dir]` (default: the current
directory) — either the model directory containing `.event-modeling.md`, or a direct path to
that file itself (its basename is checked against `.event-modeling.md` exactly); `log-usage`
instead takes the model's `.em` file directly (see its own section) and resolves the sibling
state file the same way `em conform-scope` does. Every subcommand fails clearly, non-zero, if the
file — or the section/bullet it targets — is missing.

### `em state read [dir]`

Prints the mechanical fields as JSON on stdout:

```json
{
  "modelPath": "order-fulfillment.em",
  "phase": "discover",
  "step": "1",
  "lastUpdated": "2026-08-20",
  "lastConformance": null,
  "modelVersion": null,
  "certified": null,
  "emVersion": "1.13.0",
  "lastReview": null
}
```

`lastConformance` is `null` for the template's `never` marker, otherwise `{ "date", "revision",
"report" }` parsed from the `Last conformance:` bullet. `modelVersion` (MIL-218) is `null` for
`none` (or a missing bullet — migration path), otherwise the bumped design version number.
`certified` is `null` for `never` (or a missing bullet), otherwise `{ "version", "revision",
"date" }` parsed from the `Certified:` bullet. `emVersion` (MIL-219) is `null` for `unknown` (or
a missing bullet — migration path), otherwise the recorded version string verbatim. `lastReview`
is `null` for `never`, otherwise the `YYYY-MM-DD` at the start of the `Last stakeholder review:`
bullet.

### `em state set-phase <phase> [dir]`

Rewrites `Current phase:` (and `Last updated:`) to today. `<phase>` must be one of the
canonical phases — `discover | extract | model | slice | implement | conform | review |
validate` (the same list `templates/state.md`'s placeholder documents) — an invalid value is
refused with the full list. `--step <n>` additionally rewrites `Current step:`.

| Flag | Effect |
|---|---|
| `--step <n>` | Also rewrite `Current step:` to this value |

```bash
em state set-phase slice my-model/
em state set-phase implement my-model/ --step 3
```

### `em state set-conformance <revision> [dir]`

Rewrites `Last conformance:` (and `Last updated:`) to the exact format
[reference/conform.md](../.claude/skills/event-modeling-conform/reference/conform.md)'s scoping step
parses back out:

```
- **Last conformance:** <today> @ <revision> — report: <report>
```

`--report <path>` is required.

| Flag | Effect |
|---|---|
| `--report <path>` | Path to the conformance report just written (required) |
| `--partial` | Record the marker as PARTIAL even though some in-scope findings are still unruled |
| `--by <name>` | The bumper's name. Required only when a full run must bump the design version first (none yet, or the model moved since); ignored when the current version is fresh |

```bash
em state set-conformance abc123f my-model/ --report conformance/2026-08-20-report.md
```

**The findings gate (MIL-214).** (This pairs the report with its sibling `<date>-findings.json`; `em slice conform` and the revise advisory also read `<date>-<name>-findings.json`. **Gates read every same-revision findings file** (GH #391): when the exact-stem sibling is absent, `em state set-conformance` and `em status` read every `conformance/<date>-[<name>-]findings.json` whose `revision` equals the report's own (its `Target repo: … @ <rev>` header line; the marker's revision only when the report has none) — merged, ids reported per file — and the `warn: no findings JSON found beside … (and no same-revision file)` migration line fires only when neither the sibling nor any same-revision file exists. A malformed `<date>-*-findings.json` sharing the report's date prefix, with no sibling, refuses like a malformed sibling rather than falling through to that warning. The header is read tolerantly (leading `- `, bold and backticks optional, label case-insensitive): the revision is the first token after the last ` @ ` on the line; a `Target repo` line with no token after `@` counts as no header.) Refuses when the `conformance/<date>-findings.json` beside
`--report` has any unruled (`locus: null`) finding in scope — every `implemented` slice in the
sibling state file's own model (compiled to find them; a model that doesn't exist or has errors
skips this gate rather than blocking on an unrelated problem), plus every `slice: null` finding
regardless (ambiguous — blocks the whole marker). `--partial` records the marker with a trailing
` (partial)` suffix instead of refusing, and prints `notice: conformance marker recorded as
PARTIAL — N finding(s) unruled` on stderr — the `ratify --skip-review` escape-hatch pattern, never
a silent bypass. Without a findings JSON beside `--report` at all (a report predating `em
conform-findings`): warns once on stderr and records the marker as given — the migration path.

```bash
em state set-conformance abc123f my-model/ --report conformance/2026-08-20-report.md --partial
# -> notice: conformance marker recorded as PARTIAL — 2 finding(s) unruled
# -> wrote my-model/.event-modeling.md
```

`partial` is parsed back out on `em state read` as `lastConformance.partial: true`, and surfaced
by every reader of `Last conformance:` — `em conform-scope`'s own `lastConformance.partial`,
`em status`/`em freshness`'s `conformance[].lastConformance.partial`.

**Certification (MIL-218, bumps since GH #498).** A FULL (non-`--partial`) run also certifies the
model's current design version: writes `certified: { at, on, report, findings }` into the current
`model-versions/v<N>.json` manifest and rewrites the state file's `Certified:` bullet. When no
manifest exists yet, or the model has moved since the current one was bumped (a slice's `version:`
moved, or the `.em` file changed), the run first bumps the design version itself — the same code
`em model version bump` runs, writing `v<N+1>.json` and the `Model version:` bullet — and certifies
the new version. That bump needs `--by <name>`; without it the run refuses (nothing written, not
even `Last conformance:`) and says to pass `--by`. When the current version is fresh, `--by` is not
needed and is ignored. If the bump or the certification cannot be written, nothing is written. A bump
prints `bumped: <path> (v<N>)` before the `certified:` line. `--partial` never bumps or certifies;
the step is silently skipped (not a failure) when the model doesn't compile cleanly. `em model
version bump` stays as its own command for a deliberate checkpoint. See
[model-versions.md](model-versions.md).

```bash
em state set-conformance abc123f my-model/ --report conformance/2026-08-20-report.md --by "Alex Rivera"
# -> bumped: my-model/model-versions/v1.json (v1)
# -> certified: my-model/model-versions/v1.json (v1 @ abc123f)
# -> wrote my-model/.event-modeling.md
```

### One revision per repository

Since 1.24.0 (GH #534). Wherever a conformance run records "the revision the code was checked
at", the value has been one git revision of the one target repository. When a model's code is in
more than one repository ([code-map-schema.md](code-map-schema.md)) it is one revision **per
repository**, written in the same slot as a single token:

```
checkout-svc=4f2a9c1,storefront-web=b81d0e7
```

- `<repo id>=<revision>` pairs, comma-separated, **no spaces, in repo-id order**, each repo
  once. The repo ids are those of `system.yaml`'s `repos:`, plus `self` for the model's own
  repository.
- It goes wherever a single revision goes: `em state set-conformance <revision>`,
  `em slice conform --at`, `em conform-supersede --as-of`, a findings file's `revision`, and the
  report's `Target repo: … @ \`<revision>\`` line.
- The three commands refuse a value with `=` that is malformed or not in id order, and print the
  canonical spelling. A kinded identifier (`build:run=42`, GH #261) is not a revision list, and
  may contain `=`. That is what keeps the findings gate working: it pairs a report with the
  findings "at the same revision" by comparing the strings, so every file of one run must spell
  the set the same way.
- A plain revision is unchanged, and still means the model's one code repository. No existing
  file needs rewriting.

What records it:

| Where | Form |
|---|---|
| State file `Last conformance:` | `YYYY-MM-DD @ checkout-svc=4f2a9c1,storefront-web=b81d0e7 — report: <path>` |
| State file `Certified:` | `v<N> @ checkout-svc=4f2a9c1,storefront-web=b81d0e7 (YYYY-MM-DD)` |
| Slice doc `conformedAt:` | `checkout-svc=4f2a9c1,storefront-web=b81d0e7` (`parseConformedAt()` reads it as kind `repos`) |
| Conformance report | `- **Target repo:** checkout-svc, storefront-web @ \`checkout-svc=4f2a9c1,storefront-web=b81d0e7\`` |

`em state read` adds `revisions: [{ repo, revision }]` beside `revision` on `lastConformance`
and on `certified` when the value is per-repo; for a single revision the key is absent and the
output is what it was.

**`shippedRef:` and `ratifiedRef:` are not this.** They are commits of the **model's**
repository: what the design looked like when it was signed and when it shipped. They stay a
single commit however many repositories the code is in. `em refs --reachable-from` checks them
there, along with a plain `conformedAt:` or the `self` entry of a per-repo one; the entries for
other repositories are code revisions in those repositories.

### `em state set-review <date> [dir]`

Rewrites `Last stakeholder review:` (and `Last updated:`) to `<date> — attendees: see
Participants`, matching `templates/state.md`'s format. `<date>` must look like `YYYY-MM-DD`
(month/day range-checked, not a full calendar) — an invalid value is refused.

```bash
em state set-review 2026-08-20 my-model/
```

### `em state log-usage <file> --phases <list>` (MIL-161)

Appends one canonically-formatted line to the state file's **Usage log** section — the mechanical
half of "save state at the end of every session, and log a Usage log entry" that used to mean
hand-running `em validate --json`, deduping each diagnostic's `usageCategory` by eye, and
hand-formatting the result (see [usage-data.md](usage-data.md)).

`<file>` is the model's `.em` file (not the state-file directory — the state file is resolved
next to it, same `dirname(file)` convention `em conform-scope` uses). It's compiled with the
SAME diagnostic set `em validate` reports (parse diagnostics plus the fs-aware lineage/
frontmatter-coherence/note-binding/doc-model-consistency rules), and every diagnostic's
`usageCategory` (from the `RULES` registry, `src/model/rules.ts`) is deduped and sorted
alphabetically — `["none"]` when the model is clean. `--phases` is deduped and sorted into
[usage-data.md](usage-data.md)'s own canonical phase order (`discover, extract, model, slice,
implement, conform, review, validate, watch, engagement`), not input order, so two sessions naming the same
phases in a different order log an identical line.

```markdown
## Usage log
- 2026-08-28: phases: model, slice — validate: read model has no consumer
```

Only ever APPENDS — never edits, re-reads, or reformats an existing line, so a hand-authored
history predating this command is left exactly as written. Fails clearly, non-zero, without
writing anything, if `--phases` names something outside the fixed vocabulary, or if the state
file (or its `## Usage log` heading) is missing.

| Flag | Effect |
|---|---|
| `--phases <list>` | **Required.** Comma-separated phase(s) touched this session |

```bash
em state log-usage model.em --phases slice,model
# -> wrote .event-modeling.md — phases: model, slice — validate: none
```

## `em usage-report [root]`

Aggregates every `.event-modeling.md`'s Usage log under `root` (default the current directory,
searched recursively, `node_modules`/`.git` pruned) into phase and diagnostic-category tallies
(MIL-161) — replaces [usage-data.md](usage-data.md#aggregating-across-models-for-a-retro)'s
hand-rolled `grep`/`awk`/`sort` pipeline (and its `LC_ALL=C` + UTF-8 em-dash locale caveat) with a
plain, locale-independent parse.

A Usage log line that doesn't match the canonical `- YYYY-MM-DD: phases: ... — validate: ...`
shape (hand-authored before `em state log-usage` existed, or hand-edited since) is reported under
`unparseableLines` rather than silently mistallied or dropped — same "surface the uncertainty,
never guess" posture the rest of `em` holds. `"none"` category entries are excluded from the
category tally (a session with nothing to report isn't a category worth counting), matching the
prior aggregation recipe's own `grep -v '^none$'`.

| Flag | Effect |
|---|---|
| `--json` | Print a versioned JSON document instead of the text report |

```bash
em usage-report .
# 3 state file(s) under ., 7 logged session(s)
#
# Phases touched:
#   4	slice
#   2	model
#   1	discover
#
# Validate diagnostic categories hit:
#   2	read model has no consumer
#   1	command nothing triggers

em usage-report . --json   # { "usageReportSchemaVersion": "1.0", "sessions": 7, "phaseCounts": [...], "categoryCounts": [...], "unparseableLines": [...] }
```

## `em conform-scope <file>`

Mechanizes the mechanical half of
[reference/conform.md](../.claude/skills/event-modeling-conform/reference/conform.md)'s conform-phase
step 1 ("Scope") — reading the `Last conformance:` marker, running `git diff --name-only` in
the target repo, and mapping the changed paths to slices via each slice's bindings manifest and
its doc's `implementedIn` — so the agent no longer does this by hand. Prints one JSON document to stdout:

```json
{
  "lastConformance": { "date": "2026-08-01", "revision": "abc123f" },
  "changedPaths": ["src/checkout/CheckoutHandler.kt", "README.md"],
  "candidateSlices": [
    { "key": "checkout", "matchedBy": "implementedIn", "paths": ["src/checkout/CheckoutHandler.kt"], "file": null }
  ],
  "unmappedPaths": ["README.md"]
}
```

| Field | Meaning |
|---|---|
| `lastConformance` | The state file's `Last conformance:` marker, parsed via `em state read`'s same `stateFile.ts` (`{ "date", "revision" }`), or `null` for the `never` marker (first run). Always echoed back as parsed, even under `--full`. |
| `changedPaths` | `git diff --name-only <lastConformance.revision>..HEAD` in `--repo`, repo-root-relative. `[]` when scoping in full mode (see below) — not omitted, so the JSON shape stays stable across modes. |
| `candidateSlices` | Slices the tool placed deterministically. `matchedBy: "implementedIn"` (diff-scoped mode) carries the subset of `changedPaths` that slice's doc `implementedIn` names, plus any its bindings manifest names; `matchedBy: "bindings"` (diff-scoped mode, since 1.24.0, GH #523) means only the bindings manifest placed them; `matchedBy: "full"` (full mode) carries an empty `paths` — every `status: implemented` slice is in scope, not a specific changed path. `file` (GH #451) is the storyline model file this slice's body lives in — posix, relative to the model's directory — or `null` for a slice declared in the root file; tells the agent which `--seed-asis` scratch file to edit for this slice (`<model>-asis.em` when `null`, else that file's own `-asis` sibling) without a second lookup against the model. |
| `unmappedPaths` | `changedPaths` matched by no slice — hand to agent judgment (grep fallback, evidence walks per `reference/conform.md`). Always `[]` in full mode. |

**Scoping mode.** Diff-scoped by default: when `lastConformance` is set and `--full` isn't
passed, `changedPaths` is fetched from `--repo` and mapped to slices. Full mode — every
`status: implemented` slice, `changedPaths`/`unmappedPaths` both `[]` — kicks in when
`lastConformance` is `null` (first run, matching `reference/conform.md` step 1) or `--full` is
passed.

**The `implementedIn` -> path matching rule** is deliberately conservative and never guesses: a
slice doc's `implementedIn` value counts as naming a changed path only when, after stripping a
leading `./`/trailing `/`, it's textually equal to that path or a directory prefix of it (e.g.
`implementedIn: src/checkout` matches `src/checkout/CheckoutHandler.kt`). A URL or SCP-style git
remote (`https://…`, `git@host:…` — the common PR/commit-link shape) carries no repo-relative
path information, so it deterministically matches nothing. There's no grep fallback here on
purpose — that judgment call belongs to the agent, one level up (`reference/conform.md` step 1).

**The bindings rule** (since 1.24.0, GH #523). `em slice mark-implemented` writes a PR URL into
`implementedIn`, so on the documented flow the rule above places nothing. A changed path is
therefore also placed in a slice when that slice's bindings manifest
([`conformance/bindings/<slice-key>.yaml`](bindings.md)) names exactly that file, in `elements[].file`
or an invariant's `enforcedIn.file`/`testedIn.file`. The match is on the whole repo-relative path,
never a prefix. A bound `file` is relative to `--repo` as given, so when `--repo` names a
sub-directory of its work tree the file is matched under that sub-directory. A slice with no manifest, or a malformed one, contributes nothing here
(`em conform bindings check` is what reports a malformed file). A slice with neither a path in
`implementedIn` nor a manifest is still never a diff-scoped candidate; its changed files come back
in `unmappedPaths`.

**Several repositories** (since 1.24.0, GH #533). When the model's code is in more than one
repository — it has a [`code-map.yaml`](code-map-schema.md), a bindings file names a `repo:`, or
`Last conformance:` records [one revision per repository](#one-revision-per-repository) — each
repository is diffed on its own, at the revision recorded for it:

```json
{
  "lastConformance": { "date": "2026-11-25", "revision": "checkout-svc=4f2a9c1,storefront-web=b81d0e7", "partial": false },
  "changedPaths": ["storefront-web:src/checkout/CheckoutPage.tsx", "checkout-svc:src/orders/Handler.kt", "checkout-svc:README.md"],
  "candidateSlices": [
    { "key": "place-order", "matchedBy": "bindings", "paths": ["storefront-web:src/checkout/CheckoutPage.tsx", "checkout-svc:src/orders/Handler.kt"], "file": null }
  ],
  "unmappedPaths": ["checkout-svc:README.md"],
  "repos": [
    { "repo": "storefront-web", "revision": "b81d0e7", "changedPaths": ["src/checkout/CheckoutPage.tsx"], "unmappedPaths": [], "error": null },
    { "repo": "checkout-svc", "revision": "4f2a9c1", "changedPaths": ["src/orders/Handler.kt", "README.md"], "unmappedPaths": ["README.md"], "error": null }
  ]
}
```

- Every path in `changedPaths`, `candidateSlices[].paths` and `unmappedPaths` is written
  `<repo>:<path>`, so one list carries them all.
- `repos` (present only in this case) has one entry per repository in play: the revision recorded
  for it, its own changed and unmapped paths as plain repo-relative paths, and `error`.
- A bound file is matched within its own repo: the binding's `repo:`, else the slice's one
  repository from the code map. An `implementedIn:` path, which never said which repository it
  is in, matches in any of them.
- Repo ids resolve as [`em repos check`](#em-repos-check-target) reports: `--repo <id>=<path>`,
  `.em/repos.local.yaml`, a sibling directory. Checked out side by side, no flag is needed. A
  bare `--repo <path>` is accepted when the code is in exactly one repository, and refused
  (exit 1) when it is in several.
- **A repository that cannot be compared does not fail the command.** Its entry carries `error`
  (no checkout on this machine, no revision recorded for it, an unknown revision), its paths are
  empty, and the rest are still compared. Nothing is fetched.
- A plain recorded revision with one code repository is that repository's revision.
- A repo id may be mapped to a directory **inside** a larger work tree (a monorepo mapped as
  several repo ids). Its changed paths are then the ones under that directory, relative to it,
  and its commits behind HEAD count only commits that touched it.

| Flag | Effect |
|---|---|
| `--repo <path>` | Path to (or inside) the target codebase's git repository. Optional since 1.24.0: without it, the model's own repository. Repeatable as `--repo <id>=<path>` when the model's code is in several repositories (see **Several repositories** below) |
| `--full` | Ignore `Last conformance:`/changed paths; scope every `implemented` slice |
| `--seed-asis` | Also seed the conform-phase scratch model (see below) |

```bash
em conform-scope my-model.em --repo ../target-repo
em conform-scope my-model.em --repo ../target-repo --full
em conform-scope my-model.em --repo ../target-repo --seed-asis
```

**`--seed-asis`** mechanizes the OTHER mechanical convention conform-phase step 1 describes:
byte-copies the canonical model to `<dirname(file)>/<stem>-asis.em`, and makes sure `*-asis.em`
is listed in the model's own repository's root `.gitignore` (creating the file, or appending the
line, only if it isn't already present anywhere in it — never duplicated). Reports what it did
as an additional `seeded` key in the JSON, omitted entirely when the flag isn't passed:

```json
{ "seeded": { "asisPath": "my-model-asis.em", "gitignoreUpdated": true, "storylineFiles": [] } }
```

**Storyline models (GH #451).** A root that declares a storyline without a body
([dsl.md#storyline-models](dsl.md#storyline-models--one-file-per-storyline-gh-421)) has no slice
bodies of its own in `<model>-asis.em` for an in-scope slice that lives in one of its storyline
files — so `--seed-asis` also byte-copies each storyline file the root declares to its own
`-asis` sibling (`<slug>/<slug>.em` -> `<slug>/<slug>-asis.em`), and rewrites the COPIED root's
`storyline "…" in "…"` declaration to point at that sibling instead of the canonical file:

```json
{
  "seeded": {
    "asisPath": "checkout-asis.em",
    "gitignoreUpdated": true,
    "storylineFiles": [
      { "file": "chase-an-overdue-loan/chase-an-overdue-loan.em", "asisFile": "chase-an-overdue-loan/chase-an-overdue-loan-asis.em" }
    ]
  }
}
```

`storylineFiles` is `[]`, not omitted, for a model with no storyline files — every non-storyline
model's `seeded` output is otherwise unchanged. Edit the slice's OWN scratch file for an in-scope
slice: `<model>-asis.em` when its `candidateSlices[].file` (below) is `null`, else that file's
`-asis` sibling — never the canonical storyline file, which `--seed-asis` never touches.
`em diff <model>.em <model>-asis.em` then reads the canonical root (and, through it, every
canonical storyline file) on one side and every scratch copy on the other, exactly as the
inline-block case always has.

Any input-model error (parse/validation) is reported and exits 1 before any git call or file
write, same as every other command. A missing state file, an unparsable `Last conformance:`
bullet, a `--repo` that isn't a git repository, or an unknown revision in `Last conformance:`
each exit 1 with a clear message.

**Which model the state file describes.** A state file is shared by every `.em` file in its
directory (`.event-modeling.md` has no per-model namespacing), but its `Model file:` bullet
names exactly one of them. Running `conform-scope` against a sibling it does NOT describe — the
common case being a `--seed-asis` scratch copy like `checkout-asis.em` sitting next to
`checkout.em` — does not inherit that sibling's `Last conformance:` record: scoping falls back
to full mode (every `status: implemented` slice, `changedPaths`/`unmappedPaths` both `[]`, same
as a genuine first run) and stderr prints the mismatch, e.g. `` state file describes
"checkout.em", not "checkout-asis.em" — not attributing its conformance record ``. The JSON also
carries this as an additional `stateFile` key, omitted entirely when there's no mismatch (same
"omitted unless it applies" convention as `seeded` above):

```json
{ "stateFile": { "error": "state file describes \"checkout.em\", not \"checkout-asis.em\" — not attributing its conformance record" } }
```

This is the same check `em status`'s conformance rollup runs for exactly the same reason (see
[`em status`](#em-status-files)).

## `em conform-supersede <file> <report-path>`

Stamps an existing conformance report with a "superseded" banner once its findings have been
ruled on (MIL-164, [process.md](process.md#what-ratified-means)'s "Ruling on conformance
findings" / [workflow.md](workflow.md#7-rule-on-the-findings)) — the companion step to run at
ruling time so a reader who follows a report's file:line citations knows, before trusting
them, that the report describes an ancestor of the current model rather than its current state.
This is what makes the "two dated runs, not a track record" honesty register honest: a report
nobody's told you is stale reads as current.

`<file>` is only used to resolve `<report-path>`'s base directory (the same "`.em` file's own
directory" convention every doc/note/report path in `em` uses). The banner and the findings
ruling never compile the model or touch a slice doc; the one exception is the auto-certification
below, which compiles the model once and writes a slice doc's `conformed*` fields when (and only
when) a ruling just cleared a shipped slice.

| Flag | Effect |
|---|---|
| `--as-of <rev>` | The revision this ruling was made against — pass the same value you're about to (or just did) hand to `em state set-conformance` (required) |
| `--findings <spec>` | Which finding number(s) this stamps as ruled, e.g. `"1-3"` or `"1,2,4"` (required) |
| `--on <date>` | Ruling date, `YYYY-MM-DD` (default: today, local date) |
| `--locus <locus>` | (MIL-214) `model` \| `doc` \| `code` \| `none` — who/what the named finding(s) say is wrong. Requires `--by` |
| `--by <name>` | (MIL-214) Who ruled on the named finding(s). Requires `--locus` |

```bash
em conform-supersede model.em conformance/2026-08-23-report.md --as-of a1b2c3d --findings 1-3
em conform-supersede model.em conformance/2026-08-23-report.md --as-of a1b2c3d --findings 1-3 --on 2026-08-27
```

Inserts one line directly under the report's title (its first line):

```
> **Superseded as of `a1b2c3d`** — findings 1-3 since ruled (2026-08-27). This report describes an ancestor of the current model; verify file:line citations against the current code before relying on them.
```

**Additive-only splice**, same surgical-edit discipline `em slice ratify`/`em slice
mark-implemented` hold for frontmatter — never a parse-and-re-serialize of the report. Every byte
after the inserted line (the metadata bullets, Summary, Findings, everything) is copied through
verbatim.

**Idempotent, and accumulates rather than overwrites.** Calling again with the exact same
`--as-of`/`--findings`/`--on` is a no-op. Calling with a *different* stamp (a report ruled on
incrementally, across more than one session — findings 1-3 today, finding 4 next week) appends a
second banner line rather than replacing the first, so the accumulated block reads as a small
history of rulings rather than one mutable fact:

```
> **Superseded as of `a1b2c3d`** — findings 1-3 since ruled (2026-08-27). ...
> **Superseded as of `e4f5a6b`** — findings 4 since ruled (2026-09-02). ...
```

`--findings` accepts a plain list/range of numbers only (digits, commas, spaces, and either dash
style) — refused otherwise, so nothing but the intended finding-number text ever reaches the
banner. Refuses (exit 1) when `<report-path>` doesn't exist — this command stamps an existing
report, it never authors one — or when `--as-of`/`--findings`/`--on` fail their own validation
(a control character or backtick in the revision, an unsafe `--findings` value, a malformed
`--on` date).

**`--locus`/`--by` (MIL-214, both required together).** Additionally records the RULING itself —
not just that a ruling happened — onto the `conformance/<date>-findings.json` beside the report
(same date, `-report.md` -> `-findings.json`), via the same refuse-different-identity discipline
`em slice ratify` holds for `ratifiedBy`/`ratifiedOn`: refuses to change an already-different
`locus` recorded on a named finding, rather than silently overwriting a prior ruling. Idempotent
on the exact same locus/by/on. **A ruling is written to the file the report names** (GH #391): ids are per file, so only the exact sibling is ever written. When that sibling is absent but findings files exist at the report's own revision (the `Target repo: … @ <rev>` header line; `--as-of` only when the report has none), the command refuses (exit 1, nothing written), naming the report and the same-revision files — name the report to match its findings file, or pass the per-slice report. A malformed same-date findings file also refuses, like a malformed sibling. Only when no findings JSON exists at that revision either (a report
predating `em conform-findings`): warns once on stderr and stamps the banner only — the migration
path.

```bash
em conform-supersede model.em conformance/2026-08-23-report.md --as-of a1b2c3d --findings 1 \
  --locus code --by "Alex Rivera"
# -> ruled: conformance/2026-08-23-findings.json (finding(s) 1 -> locus: code, by: Alex Rivera)
# -> stamped superseded: conformance/2026-08-23-report.md (as of a1b2c3d, findings 1, on 2026-09-08)
```

**Ruling the last finding certifies the slice (GH #497).** After a `--locus`/`--by` ruling is
recorded, every distinct slice named by the ruled findings (a finding's `slice`; `slice: null`
names none and certifies nothing) is handed to `em slice conform`'s own logic — the same gate, not
a copy: no unruled in-scope finding left in any findings file at the revision (a still-unruled
`slice: null` finding blocks every slice), the slice shipped, an `implementedIn:` link present.
A slice that passes gets `conformedVersion` (the shipped version), `conformedAt` and `conformedOn`
written in the same run, one line per slice:

```
# -> certified: slices/checkout.md (conformedVersion: 2, conformedAt: a1b2c3d, conformedOn: 2026-09-08) — last in-scope finding ruled
```

- **The revision is `--as-of`** — the value `em slice conform --at` takes today. It is only used
  when the ruled findings file's own `revision` equals `--as-of`; otherwise nothing is certified
  (the gate reads files by revision and would pass vacuously against ones it never saw).
- **A slice that does not pass is skipped silently** — findings still unruled, not shipped yet, no
  `implementedIn:`, or the slice has errors. Nothing is refused and the ruling still stands;
  run `em slice conform` to see why.
- **Idempotent.** Re-running prints no `certified:` line for a slice already certified at that
  revision, and a following `em slice conform <key> --at <rev>` is a clean no-op
  (`already certified`). `em slice conform` stays for a slice with no findings and for re-runs;
  `em slice conform --preview` is unaffected. If the model fails to compile, a one-line `warn:` is
  printed and nothing is certified.

There is no MCP tool for this command: it's a write/mutate operation (same as `em slice ratify`),
and MCP parity in this codebase covers *read* surfaces with `--json` (see docs/mcp.md). It has no
`--json` output, so no schema changes.

## `em contract`

Prints the packaged implementation contract — `reference/implement.md` from the
`event-modeling-implement` skill directory bundled with whatever `em` package is currently
installed — to stdout, verbatim (MIL-129).

`reference/implement.md` says up front that it applies to "any implementing agent, whether or
not the session started from `/event-modeling`" — but until this command, the only way to
reach it was `em skill install`/`em skill sync` copying it into
`.claude/skills/event-modeling-implement/`, a path only Claude Code discovers. `em contract`
needs no vendored skill copy and no `.claude/` awareness at all: any agent that can run a shell
gets the contract straight from the installed package.

```bash
em contract                 # print the contract to stdout
em contract > CONTRACT.md   # or capture it to a file
```

No flags, no exit code other than 0 (or a failure reading the package's own bundled files,
which would mean a broken installation). See
[the bundled contract itself](../.claude/skills/event-modeling-implement/reference/implement.md) for
its content, and the "Working with an AI agent" section below for how `em skill install`/
`em skill sync` point a repo's `AGENTS.md` at it.

## `em mcp`

Starts an MCP (Model Context Protocol) server over stdio, exposing the same structured JSON
surfaces `--json`/`em export`/`em contract` print — as MCP tools instead of shell commands
(MIL-21). A 3-line wrapper around the same server the `em-mcp` bin starts; the server itself
lives outside the CLI core (`src/mcp/`) and never imports `cli.ts`.

```bash
em mcp   # or: em-mcp
```

See [mcp.md](mcp.md) for the full tool list, input/output shapes, and client configuration.

## `em skill install`

Copies the bundled event-modeling Claude Code skill bundle out of the npm package into
`.claude/skills/` in the current directory: the `event-modeling` router skill (the
`/event-modeling` entry point), six focused phase skills (`event-modeling-discover`, `-design`,
`-implement`, `-conform`, `-review`, `-engagement`, MIL-157/MIL-270), and the shared, non-skill
`event-modeling-shared/` directory (reference/templates every skill points back to) — one
command installs the whole bundle. Prints a reminder to run `/event-modeling` in Claude Code
afterwards. See [ai-workflow.md](ai-workflow.md).

**Deprecated since em 1.14 (MIL-231):** the vendored bundle is superseded by the em Claude Code
plugin ([ai-workflow.md](ai-workflow.md#the-plugin-route)). `em skill install` and `em skill sync`
still work exactly as before (same output, same exit code) and print one line on stderr:
`warn: the vendored skill bundle is deprecated since em 1.14 — install the em plugin instead: claude plugin marketplace add milehimikey/em@v<ver> --scope project && claude plugin install em@em-<ver-dashed> --scope project`.

**Sub-agent definitions (MIL-269).** Install, `sync`, `check` and `--force` also cover four Claude
Code sub-agent files, `.claude/agents/em-{implementer,validator,reviewer,critic}.md` (creating
`.claude/agents/` if absent; see [ai-workflow.md](ai-workflow.md#sub-agents-em-ships)). They are
handled by that fixed list of four names only: `.claude/agents/` is shared with your own agents, and
nothing else in it is ever listed, rewritten or deleted. `sync` restores them byte-exact (output
lines read `added: agents/em-critic.md`). `em skill check` reports a missing file as
`agent-not-installed` and an edited or stale one as `agent-content-drift`, with messages shaped like
`[agents] em-validator.md: content drift ...` (appended under `--json` 1.1, `driftedFiles` entries
`agents/<file>`); they are checked whenever the vendored skill bundle is present.

By default, also writes/updates the `AGENTS.md` agent-contract section (see "Working with an
AI agent" below, MIL-129) — pass `--no-agents-md` to skip that. This happens even when the
skill is already installed (checked via the `event-modeling` router directory) and `-f`/
`--force` isn't given, so the skill copy itself is skipped: `install` always ensures the
`AGENTS.md` section unless opted out.

**`-f`/`--force` reconciles, it doesn't just overwrite (MIL-180):** against an existing
installation, `--force` runs the same plan/apply `em skill sync` uses — every file added or
changed in the packaged bundle is copied in, and, critically, a file that no longer exists in
the packaged bundle is *removed* from the vendored copy instead of being left behind. This is
scoped to the bundle's own managed directories only (`event-modeling`,
`event-modeling-discover`/`-design`/`-implement`/`-conform`/`-review`, `event-modeling-shared`),
exactly like `sync`: an unrelated sibling skill already vendored alongside them under
`.claude/skills/` is never walked, never touched. It prints one `added:`/`modified:`/`removed:`
line per changed file (same shape as `sync`, see below), followed by a summary line naming how
many files changed and how many of those were removals.

**`em skill sync` is the upgrade path across a structural bundle change** — such as the
MIL-157 split of the old single `event-modeling/` directory into today's six-directory bundle —
because it's unconditional and needs no flag to remember. `install --force` now performs the
same reconcile, so either command gets a drifted vendored copy back to a clean layout; run
`em skill check` afterwards (or instead, first) to confirm.

| Flag | Effect |
|---|---|
| `-f, --force` | Overwrite an existing installation, reconciling added/updated/removed files within the bundle's managed directories the same way `em skill sync` does (sibling skills untouched) |
| `--no-agents-md` | Skip writing/updating the `AGENTS.md` agent-contract section |
| `--skills-dir <dir>` | Where the vendored bundle lives, relative to the repo root (GH #412). Default `.claude/skills`; `.agents/skills` when that exists and `.claude/skills` does not |
| `--agents-dir <dir>` | Where the four sub-agent definitions live (GH #412). Default `.claude/agents`, or `.agents/agents` beside an `.agents/skills` bundle |

**A neutral skills folder (GH #412).** A repo that serves several coding agents keeps skills in a
folder such as `.agents/skills/` rather than `.claude/skills/`. Three ways to point `em` there,
all honoured by `install`, `sync`, `check` and `em upgrade`'s `skill-bundle` step alike:

- **A symlink.** `.claude/skills -> .agents/skills` needs nothing: the bundle is written through
  the link and `check` reads through it. The sub-agent definitions still go to `.claude/agents/`
  (pass `--agents-dir` to move them).
- **Detection.** With no `.claude/skills/` at all and an `.agents/skills/` folder present, the
  commands use `.agents/skills/` and print `using .agents/skills/ (…)` once; the sub-agent
  definitions go to `.agents/agents/`.
- **Flags.** `--skills-dir .agents/skills --agents-dir .agents/agents` on every call, for any
  other layout. Paths are relative to the repo root (`[path]` for `sync`/`check`).

The `AGENTS.md` section is written at the repo root in every layout (`--no-agents-md` to skip).

## `em skill sync [path]`

The downstream half of the skill-drift problem the in-repo MIL-92 gates (the `em-version:`
version stamp, skill doctests, and generated reference sections) cover only in this repo: a
repo that vendored the skill via `em skill install` has
no way to know its copy has gone stale as the source skill in the `em` npm package moves on.
`em skill sync` closes that gap — it updates every directory in `[path]/.claude/skills/` that
belongs to the em skill bundle (`event-modeling`, `event-modeling-discover`/`-design`/
`-implement`/`-conform`/`-review`, `event-modeling-shared`; unrelated skills already vendored
alongside them are left untouched) to exactly match the bundle shipped with whatever `em` is
currently installed (MIL-93).

`[path]` defaults to the current directory. **The vendored copy is read-only** — sync always
overwrites unconditionally; a local edit is never merged, only clobbered on the next sync. This
is the opposite contract from `em skill install`, which refuses to touch an existing copy
without `-f`/`--force` (a first-time materialization you're expected to be able to customize).
If that's not the contract you want, don't run `sync` — stick with `install --force` for an
occasional, deliberate refresh instead: as of MIL-180, `install --force` reconciles
added/updated/removed files the same way `sync` does (see
[`em skill install`](#em-skill-install) above), so both commands leave a clean layout across a
structural bundle change — `sync` is just the one that needs no flag.

```bash
em skill sync                 # sync ./.claude/skills/ (the em bundle) against the installed em
em skill sync ../other-repo   # sync a different repo's vendored copy
```

Prints one `added:`/`modified:`/`removed:` line per changed file (prefixed with which bundle
directory it's in, e.g. `modified: event-modeling-conform/reference/conform.md`), or
`up to date — ...` when the vendored copy already matches.

By default, also writes/updates `[path]/AGENTS.md`'s agent-contract section (see "Working with
an AI agent" below, MIL-129) — pass `--no-agents-md` to skip that.

| Flag | Effect |
|---|---|
| `--no-agents-md` | Skip writing/updating the `AGENTS.md` agent-contract section |

`sync` takes the same `--skills-dir` / `--agents-dir` flags and `.agents/skills` detection as
`install` (GH #412, see there).

## `em skill check [path]`

Checks `[path]`'s em skills against the installed `em`, without changing anything — the
CI-gate counterpart to `sync`. What is checked depends on what the repo declares (MIL-231):

| Repo has | Checked |
|---|---|
| the plugin only (a `.claude/settings.json` / `settings.local.json` `extraKnownMarketplaces` key matching `em-<major>-<minor>-<patch>` with `source` = github `milehimikey/em`) | the plugin pin, below |
| a vendored `.claude/skills/event-modeling/` only | the vendored bundle, below (unchanged) |
| both | both, findings reported together |
| neither | `skill-check-not-installed` (exit 1), unchanged |

**Plugin pin (two parts).** (a) The settings declaration: the marketplace key's version and
`source.ref` must equal `v` + the installed em version, and `enabledPlugins["em@<name>"]` must be
`true`. (b) The machine registration: `known_marketplaces.json` under the Claude plugins directory
(`EM_CLAUDE_PLUGINS_DIR`, default `~/.claude/plugins`) must hold that name at the same ref — a
marketplace registration is per user and keyed by name, so settings alone cannot prove which
content the agent runs. Findings:

| Code | Meaning | Exit |
|---|---|---|
| `plugin-pin-mismatch` | the settings key version or `source.ref` is not the installed em's (`v<ver>`) | 1 |
| `plugin-not-enabled` | `enabledPlugins["em@<name>"]` is not `true` | 1 |
| `plugin-registered-at-different-ref` | the machine holds the marketplace name at another ref (the agent would run the wrong skills) | 1 |
| `plugin-not-installed-locally` | the machine registry has no entry for the name; prints the two install commands (`claude plugin marketplace add milehimikey/em@v<ver> --scope project`, then `claude plugin install em@em-<ver-dashed> --scope project`) | 0 with the commands on stderr; **1 with `--ci` or `CI=true`** |

(b) is only checked once (a) passes: a wrong pin is reported once, not twice.

**mise pin (GH #298).** When a `mise.toml` or `.mise.toml` (nearest directory walking up from
`[path]`; within a directory `mise.toml` first) pins the CLI (`"npm:@milehimikey/em" = "<ver>"` under
`[tools]`, as a string, an inline table with `version`, or a `[tools."npm:@milehimikey/em"]` table),
`em skill check` compares that version with the plugin pin's version when the repo declares the plugin,
and with the installed em otherwise. This adds to whatever else the repo is checked for; a repo with no
`mise.toml`, or one with no em entry, is checked exactly as before. `em` reads only that entry (no TOML
library, and it never runs `mise`).

| Code | Meaning | Exit |
|---|---|---|
| `mise-pin-mismatch` | the mise pin is not the plugin pin's version (or, with no plugin, the installed em's); the message prints the fix line `mise use npm:@milehimikey/em@<ver>` | 1 |

**`.em-version` pin (GH #223).** When a `.em-version` file (nearest directory walking up from
`[path]`) pins the CLI, `em skill check` compares it the same way: with the plugin pin's version when
the repo declares the plugin, and with the installed em otherwise. Because the mise pin and the
`.em-version` pin are held to the same version, a repo that carries both is only clean when they
agree. A repo with no `.em-version` is checked exactly as before. (An `em` that finds a
`.em-version` naming another version re-runs the command at that version first, see
[ai-workflow.md](ai-workflow.md#pinning-the-cli-to-the-same-version); `EM_SKIP_VERSION_PIN=1`
turns that off.)

| Code | Meaning | Exit |
|---|---|---|
| `em-version-pin-mismatch` | the `.em-version` pin is not the plugin pin's version (or, with no plugin, the installed em's); the message names the version to write, or run `em upgrade` | 1 |

**Vendored bundle.** Checks every directory in `[path]/.claude/skills/` that belongs to the em
skill bundle for drift against the bundle shipped with the installed `em`. Two independent
signals are checked and reported together (never short-circuited on the first), per directory:

- for each of the six phase skills plus the router (each with its own `SKILL.md`): the
  vendored `SKILL.md`'s `em-version:` frontmatter stamp vs. the installed `em`'s own version
  (`em --version`)
- for every bundle directory, including the shared, non-skill `event-modeling-shared/`: a full
  content diff against the packaged skill (same per-file hash comparison `sync` uses), which
  catches a hand-edited vendored file even when its stamp still happens to match

Findings are prefixed with `[<directory>]` so a mismatch always names which part of the bundle
it concerns. `[path]` defaults to the current directory, same convention as `sync`.

| Flag | Effect |
|---|---|
| `--json` | Print a JSON document instead of the text report |
| `--ci` | Also exit 1 on `plugin-not-installed-locally` (implied by `CI=true` in the environment) |
| `--skills-dir <dir>`, `--agents-dir <dir>` | Check the bundle and the sub-agent files at these locations (GH #412; same defaults and `.agents/skills` detection as `install`, detection silent here) |

```
$ em skill check
[event-modeling-conform] vendored skill's em-version: stamp (1.6.0) doesn't match installed em (1.7.0) — run `em skill sync` (or `em upgrade`)
1 mismatch(es)
$ echo $?
1
```

Also warns (independently, on stderr, never affecting this command's own exit code) when
`[path]`'s own state file records an `Em version:` behind the installed `em` (MIL-219) — the same
advisory `em status`'s `emVersion` field carries, best-effort (a missing or unparseable state
file is silently skipped, since that's `em upgrade`'s own hard-incompatibility case to report,
not this command's).

or `ok — vendored skill matches em <version>` / `ok — em plugin <name> (<ref>) matches em <version>`
when everything agrees. Every finding is a
defect once you've opted into running this command — `em skill check` exits 1 on any mismatch,
same no-opt-in-flag-needed convention as `em ledger`.

**`--json` shape** (`skillCheckSchemaVersion: "1.3"`, versioned independently of the npm
package and every other command's own schema; 1.1 added `plugin` and the plugin finding fields; 1.2
added the `mise-pin-mismatch` code and the `misePin` / `miseFile` finding fields; 1.3 added the
`em-version-pin-mismatch` code and the `emVersionPin` / `emVersionFile` finding fields):

- `generator` — `{ name, version }` of the tool that produced the document.
- `vendoredDir` — the root the whole bundle was checked under: `[path]/.claude/skills`, or the `--skills-dir` / detected `.agents/skills` location (GH #412).
- `installedVersion` — the installed `em`'s own version (`em --version`).
- `plugin` — `{ declared: true, name, ref, enabled }` when the repo declares the plugin, else `null`.
- `findings` — `{ code, message, vendoredStamp, installedVersion, driftedFiles, pluginName, pluginRef, installCommands, misePin, miseFile, emVersionPin, emVersionFile }[]` across every
  bundle directory, `message` and `driftedFiles` prefixed with `[<directory>]`/`<directory>/`
  respectively so a finding always names which part of the bundle it's about. Every key is
  always present (explicit `null` when unused by `code`, so a consumer can destructure without
  sniffing for key presence — same convention as `em diff`/`em export`'s schemas). `code` is one
  of `skill-check-not-installed` (nothing vendored for that directory at all — its own findings
  stop there, other directories are still checked), `skill-check-stamp-missing` (a vendored
  `SKILL.md` has no `em-version:` stamp), `skill-check-stamp-mismatch` (stamp present but
  doesn't match the installed version — `vendoredStamp`/`installedVersion` non-null), or
  `skill-check-content-drift` (one or more files in that directory differ by hash from the
  packaged skill — `driftedFiles` non-null, sorted), or one of the four plugin codes above
  (`pluginName`/`pluginRef` non-null; `installCommands` is the two-command snippet when it
  applies, else `null`), or `mise-pin-mismatch` (`misePin` is the version `mise.toml` pins, `miseFile`
  the file relative to `[path]`, `installCommands` is the one `mise use` line; all three `null` for every other code),
  or `em-version-pin-mismatch` (`emVersionPin` is the version `.em-version` pins, `emVersionFile` the
  file relative to `[path]`; both `null` for every other code).
- `ok` — `true` iff the command exits 0: `findings` is empty, or holds only a
  `plugin-not-installed-locally` outside `--ci`.

## `em ci init <model>`

`em ci init <model.em>` covers one model; `em ci init <system.yaml>` (or a directory holding
one) covers every model in the system (MIL-233, see [Multi-model form](#multi-model-form-em-ci-init-systemyaml)).

Installs the CI enforcement preset [docs/ci.md](ci.md) describes as a cookbook — two plain
GitHub Actions workflow files under `.github/workflows/`, wiring `em`'s own checks so a repo
gets them by running one command instead of copy-pasting YAML (MIL-166):

| File | Triggers | Jobs |
|---|---|---|
| `em-ci.yml` | `pull_request` (paths touching `**/*.em`, `**/slices/**`, `**/README.md`, `.github/workflows/em-*.yml`, `**/.event-modeling.md`, `.claude/settings.json`, `**/ratifiers.yaml`, `**/em-policy.yaml` (since 1.23.0), `**/system.yaml`, `**/contracts/**` - so an `em upgrade` PR that only changes the workflows, state file, plugin pin or policy still runs the gates; `em upgrade` and `em ci init` both refresh a workflow still carrying a list an earlier em generated (the pre-1.19 three entries, or the 1.19–1.22 list; `em ci init` prints `<path>: pull_request paths filter updated to the current list`), a hand-edited filter is left alone), `push` to `main` | `validate`, `slice-index`, `coverage`, `ledger`, `skill-check` (vendored bundle or pinned plugin, MIL-231), `glossary` — all PR merge gates; `upgrade-check` — advisory, fails only on a hard incompatibility (MIL-219); `status-badge` — push-triggered, publish-only, never a gate |
| `em-conform.yml` | `schedule` (weekly), `workflow_dispatch` | `conform` — advisory only, see [ci.md#conformance-cadence-advisory](ci.md#conformance-cadence-advisory) |

`<model>` is the anchor `.em` file the `slice index`/`coverage`/`ledger`/`status-badge` steps
point at (they each resolve `slices/` relative to it, the same convention every other
file-scoped command uses). `--tests <dir>` (default `test`) is the directory the `coverage` and
`status-badge` steps scan for `INV-*` citations.

| Flag | Effect |
|---|---|
| `--tests <dir>` | Test directory for the `coverage`/`status-badge` steps (default `test`) |
| `-f, --force` | Replace an existing workflow file that has no `GENERATED` markers, or a managed block generated for a different set of models |
| `--check` | Verify both files match the current preset; exit non-zero on drift without writing (CI) |
| `--for-repo <id>` | Generate the workflow of one code repository instead: `.github/workflows/em-bindings.yml` in that repository's checkout ([below](#a-code-repository-em-ci-init---for-repo-id)). `--tests` does not apply |
| `--out <path>` | With `--for-repo`: write the workflow to this file instead |
| `--model-remote <remote>` | With `--for-repo`: the remote of the model's repository (default: its `origin`) |

```bash
em ci init order-fulfillment/order-fulfillment.em
# installed .github/workflows/em-ci.yml
# installed .github/workflows/em-conform.yml
```

**Code in other repositories (since 1.25.0, GH #616).** When `system.yaml` declares `repos:` and
the model has a [code map](code-map-schema.md), the `conform` job of `em-conform.yml` also checks
out every repository the code map resolves to, into `.em/repos/<repo id>`, and writes the
`.em/repos.local.yaml` that maps each id to its checkout
([ci.md](ci.md#when-the-models-code-is-in-other-repositories)). `self` and a repository marked
`deferred: true` get no step. Each checkout reads with
`${{ secrets.EM_REPOS_TOKEN || github.token }}`, so private code repositories need that one
secret. The steps are inside the managed block: `--check` reports `stale` when `repos:` or the
code map changes the set. `em-ci.yml` does not change. Three things are printed or refused:

- `warn: em ci init: repo "<id>" (<remote>) is not on github.com - <path> has a commented
  placeholder where its checkout goes; add the clone step by hand …` (stderr, exit code
  unaffected): the remote is on another host, so no checkout is guessed.
- `warn: em ci init: repo "<id>" is named by a code map but is not declared under `repos:` in
  system.yaml - no checkout generated for it` (`em validate` reports the same mistake).
- `em ci init: cannot work out which repositories <model>'s code is in: …` (exit 1, nothing
  written): the model has errors, or its `code-map.yaml` or the `system.yaml` above it is
  invalid. Only a model with `repos:` and a code map is compiled; any other project is handled
  as before, and its workflow is byte-identical.

**Same install discipline as `em skill install`/`em slice index`:**

- **Marker-delimited.** Each file's job list sits between `# GENERATED:em-ci:start` /
  `# GENERATED:em-ci:end` (or `em-conform`) comment markers at column 0. Add your own jobs
  above or below the markers, at the same indent under `jobs:`, and a future `em ci init`
  (e.g. after upgrading `em`) refreshes only what's between them — your additions survive.
- **Idempotent.** Re-running with nothing changed leaves both files byte-identical. A file
  that already exists without the marker pair (a hand-written workflow at the same path) is
  left alone and reported, not an error — pass `-f`/`--force` to replace it wholesale.
- **`--check` for CI self-verification.** Never writes; reports `missing` / `stale` /
  `can't verify` (no markers) / `ok` for each file, CI-ready the same way `em slice index
  --check` is. The generated files are handed to the repo, not owned by `em` forever — past
  the initial `em ci init`, edit them freely. `--check` is there for a team that would rather
  pin the vanilla preset and gate on drift, the same opt-in posture `em skill check` already
  has in the cookbook above ("if you'd rather pin ... add `em skill check` as its own gate").

**Block identity is the set of models.** A managed block is identified by the models it names,
read from the block's own content (so blocks written by older `em` versions are recognized too;
a version-pin or wording difference alone is still `stale`). `em ci init` **refuses** (exit 1,
neither file written, nothing partially updated) only when the existing block's model set and
the requested one are **disjoint**, naming both sets, or when a single `<model.em>` is run
against a block that covers several models (it would silently narrow the workflow):
`.github/workflows/em-ci.yml covers 2 models (a.em, b.em) - re-run with the system manifest, or
--force to narrow it to a.em`. `--check` reports the same conditions as `different models`
(exit 1), distinct from `stale`. `--force` replaces the managed block and retargets the
generated header comment (`em ci init <model>` wording above the start marker); jobs you added
outside the markers are kept, and a header you reworded is left as is. For `em-conform.yml`,
which only records model directories, the messages name the directories. A block whose model
cannot be recognized (hand-edited past recognition) is treated as covering the requested models.

### A code repository: `em ci init --for-repo <id>`

Since 1.25.0 (GH #615). `em ci init <model.em | system.yaml> --for-repo <id>`, run in the
**model's** repository, writes one file and no other: `.github/workflows/em-bindings.yml` in
the checkout of the code repository `<id>` (an id under `repos:` in `system.yaml`). The
checkout is found as [a repo id resolves](#how-a-repo-id-resolves); `--out <path>` names the
file to write instead, for a repository that is not checked out here. Neither `em-ci.yml` nor
`em-conform.yml` is touched. [ci.md](ci.md#a-code-repository-run-em-at-the-models-pin) shows
the job and how to give it read access.

| File | Triggers | Job |
|---|---|---|
| `em-bindings.yml` | `pull_request` on `<root>/**` for each root the code map places this repository's code under, plus the workflow file (no path filter when any of that code is at the repository's root); `workflow_dispatch` | `em-bindings`: checks this repository out to `<id>/` and the model's repository to `em-model/`, reads the model repository's `.em-version`, and runs `em conform bindings check <model> --repo <id>=<id> --only-repo <id> --exit-code` at that version for each model with code in the repository |

- **No em version is written in the file**, in the job or anywhere a runner reads. The job
  fails, without running `em`, when the model's repository has no `.em-version` or the file does
  not hold a version. `em repos check` therefore reports no version fixed in the repository.
- **The model repository's remote** comes from `git remote get-url origin` in the model's
  repository, or from `--model-remote`. Its checkout reads with
  `${{ secrets.EM_REPOS_TOKEN || github.token }}`. A remote that is not on github.com gets a
  commented placeholder and
  `warn: em ci init: the model's repository (<remote>) is not on github.com - <path> has a commented placeholder …`.
- **Which models.** Those, of the argument's models, whose code map places an element in
  `<id>`. Each has to compile, as for the conformance job's checkouts.
- **Refusals** (exit 1, nothing written), each prefixed `em ci init:`
  - `--for-repo <id>: no repo "<id>" is declared under `repos:` in <system.yaml> (declared: …)`
  - ``--for-repo self: `self` is the model's own repository - run `em ci init` without --for-repo for it``
  - ``--for-repo <id>: repo "<id>" is marked `deferred: true` …``
  - `--for-repo <id>: no code map places an element in repo "<id>" …`
  - `--for-repo <id>: no system.yaml governs <model> …`
  - ``cannot read the remote of the model's repository (… has no usable `origin`) - pass --model-remote <remote>``
  - `repo "<id>" has no checkout here … or pass --out <path> and copy the file in`
  - `<path> was generated for repo "<other>", not "<id>" - re-run with --force to replace it`
  - `--out is only for --for-repo <id>` (and the same for `--model-remote`)
- **Markers, `--check`, `--force`** work as for the other two files, with the marker
  `GENERATED:em-bindings`. `--check` prints `ok`, `missing`, `stale`, `can't verify`,
  `different models` or `different repository` for the one file and exits 1 on anything but
  `ok`. The block is `stale` when the model repository's remote or the set of models changes.
  The `on:` block is in the header, outside the markers: it is written when the file is created
  and is the repository's after that.
- `em upgrade` has no step for this file. Its block names no `em` version, so an upgrade does
  not make it stale.

```bash
em ci init checkout/checkout.em --for-repo checkout-svc
# installed /work/checkout-svc/.github/workflows/em-bindings.yml
# commit it in checkout-svc. A private model repository needs the Actions secret EM_REPOS_TOKEN there (docs/ci.md#the-token-that-reads-the-models-repository)
em ci init system.yaml --for-repo checkout-svc --check
em ci init system.yaml --for-repo payments-svc --out /tmp/em-bindings.yml --model-remote git@github.com:acme/storefront-model.git
```

### Multi-model form: `em ci init <system.yaml>`

Pass the system manifest ([`em system`](#em-system-manifest)) or the directory holding it. One
`em-ci.yml` is generated whose single `GENERATED:em-ci` block carries, **per model key**,
`validate-<key>` (only that model directory's changed `*.em`), `api-check-<key>`, `slice-index-<key>`,
`coverage-<key>`, `ledger-<key>`, `upgrade-check-<key>` and `status-badge-<key>` (push-only; it
writes `<modelDir>/status-badge.svg`), and **once** `codeowners-check` (`em system codeowners --check .`), `system` (`em system .`, consumer adaptation) and `system-scope` (`em system scope --base`) - all PR-only, MIL-231 - plus `skill-check` and `glossary` (which already
spans every tracked `*.em`). `<key>` is the manifest key; a `~2` collision key becomes `-2` in
the job id (and gets a numeric suffix if that still collides), so every id is a valid Actions id.
Models are emitted in key order, so reordering the manifest is not drift. `em-conform.yml`
becomes a matrix, `strategy.matrix.model: [<modelDir>, ...]` with `MODEL_DIR: ${{ matrix.model }}`,
one `conform` run per model directory. Sources resolve relative to the manifest and are written
relative to the working directory (the repo root); a source that is not a `.em` file, sits outside
the repo, or carries an unsafe character is refused. `--tests` applies to every model.

The manifest is authoritative: re-running after a model is added or removed regenerates the block
for the manifest's set (a superset, subset or overlap is never a refusal), and `--check` reports
it as `stale`, naming the models with no section and the sections no longer in the manifest.
`em upgrade`'s `ci-block` step does the same: when the block names two or more models it
re-derives the set from the `system.yaml` at the repo root, and when none is readable it leaves
the block alone and says why.

Both generated files are ASCII-only and pass `shellcheck` (tested in CI) and are written to satisfy `actionlint`, as generated
(MIL-256), so a repo that lints its workflows needs no edits inside the markers.

Every argument is validated against the shell-injection-relevant characters it would otherwise
carry into the generated workflow's `run:` steps (`"`, `` ` ``, `$`, a newline) — `em ci init`
refuses rather than emit a file with a broken (or exploitable) shell command.

## `em storyline suggest <file>`

Advisory (GH #290): proposes [`storyline` blocks](dsl.md#storylines) for a model written before they
existed, as a **unified diff on stdout** you apply by hand (`git apply`, or `patch -p1`). It never
writes the model; the explanation (one line per proposed storyline, the slices left outside) goes to
stderr, so `em storyline suggest model.em > storylines.patch` captures only the patch. Slices already
inside a `storyline` block are left alone.

Grouping, over the slices not yet in a storyline:

1. **One storyline per distinct slice `source "url"`** — the slices sharing that URL; its name is the
   URL's fragment (else last path segment), humanized, and the URL becomes the storyline's `source`.
2. **The rest by the view-instance chains they feed.** A read model with at least one `view … again`
   instance links its originating slice, every `again` slice and the slices declaring the events any
   instance is built `from`. A chain touching exactly one `source` group joins it; otherwise it
   becomes a storyline of its own, named `<first unsourced slice> journey` after the first slice
   in the chain (lowest index) that has no `source` and is not yet in a storyline. A model with no
   `source` URLs at all is likely to collapse into one mega-journey (a real 88-slice model put 83
   slices in one chain), so put `source` on the walkthroughs first: it is the lever.
3. A slice that fits neither stays outside every storyline (and keeps the advisory
   `slice-outside-storyline` warning once any storyline exists).

A group whose slices are not adjacent in the file, or have a declaration (a `persona`, `context`, ...)
between them, becomes several blocks with the same name (a repeated name continues the storyline),
`source` only on the first. File order is never changed. Review the
names and the grouping before applying: the heuristic proposes, you decide which story is the main one,
and the checklist in `docs/storyline.md` ("Reshaping an existing model") covers the rest of the reshape. Exit 0 whether or not anything is proposed ("nothing to propose"
on stderr).

```bash
em storyline suggest orders/orders.em > storylines.patch
git apply storylines.patch
em validate orders/orders.em
```

## `em storyline split <file>`

See [dsl.md, Storyline models](dsl.md#storyline-models--one-file-per-storyline-gh-421) for where
a split model's docs live and how every command finds them.

The upgrade path to storyline models (GH #421, [dsl.md](dsl.md#storyline-models--one-file-per-storyline-gh-421)).
For every inline `storyline "X" { … }` block in the root it writes `<slug>/<slug>.em` — a
`storyline "X" [source "…"]` header, a blank line, then the block's slice lines with the block's
indentation removed, otherwise byte for byte — replaces the block in the root with the one-line
declaration `storyline "X" [after "Y"]`, and moves each of the story's slice docs and per-slice
diagrams (`slices/<key>.md`, `slices/<key>.svg`) into `<slug>/slices/`. Bindings, signatures and
ratifications are untouched: a doc path is relative to the declaring file, so `slices/<key>.md`
still names the same doc. The model reads the same before and after: `em export` differs only in
each storyline's `file`.

| Flag | Effect |
|---|---|
| `--storyline <name>` | Split only this storyline |
| `--dry-run` | Print what would be written, touch nothing |
| `-f, --force` | Overwrite a storyline model file that already exists |

A storyline declared in several blocks (a reopened storyline) is skipped with a reason: moving its later
slices next to the first block would change the timeline — merge the blocks by hand first, then split.
Refuses on a model with errors.

## `em upgrade <file>`

Brings a model repo authored under an older `em` (1.6 forward) up to the installed version
(MIL-219): an ordered list of mechanical, idempotent steps — each detected first, applied only
with `--apply` — plus a human list of things no command can safely decide by itself. See
[upgrading.md](upgrading.md) for the release-by-release catalog of what changed and how `em
upgrade` handles it.

| Flag | Effect |
|---|---|
| `--apply` | Apply every applicable mechanical step, one git commit each, then a final `Em version:` commit |
| `--check` | Exit non-zero only on a hard incompatibility (unparseable state file, an un-migratable `.em` shape) — writes nothing; what CI runs |
| `--json` | Print a JSON document instead of text (dry-run/`--check` only, never with `--apply`) |
| `--fold-continuations` | Also run the opt-in `fold-continuations` step (stack consecutive continuations of one view into the first slice) |
| `--to-sugar` | Implies `--fold-continuations`; without `--apply` a dry run of exactly what would fold. Folds into the host command slice instead; changes `continuationOf` and the doc join, removes index rows |

Determines `from` = the state file's recorded `Em version:` bullet, or — when absent — inferred
from whatever evidence is on disk (an old two-slice reaction shape, the vendored skill bundle's
own `em-version:` stamp, or the presence of MIL-218's `Model version:`/`Certified:` bullets),
with the inference always stated in the output; `to` = the installed `em`.

The mechanical steps, in this fixed order:

1. **`skill-plugin`** (1.14.0, MIL-232) — migrates a vendored bundle to the pinned [em
   plugin](ai-workflow.md#the-plugin-route) in ONE commit: removes the seven bundle directories
   (`event-modeling`, `-discover`, `-design`, `-implement`, `-conform`, `-review`, `-shared`) under
   `.claude/skills/` and nothing else (a sibling skill is never touched); JSON-merges
   `extraKnownMarketplaces["em-<ver-dashed>"].source = {source: "github", repo: "milehimikey/em", ref: "v<ver>"}`
   and `enabledPlugins["em@em-<ver-dashed>"] = true` into `.claude/settings.json` (created if absent,
   other keys kept, 2-space JSON), with `<ver>` the installed em; and refreshes the `AGENTS.md`
   managed section so it names `/em:event-modeling`, `/em:discover`, `/em:design`, `/em:implement`,
   `/em:conform`, `/em:review`. Applicable only when `.claude/skills/event-modeling` exists and no
   plugin is declared; an unparseable `settings.json` is left alone. It runs first, so `skill-bundle`
   (not applicable once the plugin is declared or this step is pending) never makes a throwaway sync commit. The machine-level registration cannot be
   done by `em upgrade`: see the `plugin-install-locally` human item below.
2. **`skill-bundle`** — delegates to `em skill sync`'s own plan/apply: refreshes the vendored
   `.claude/skills/` bundle. Not applicable when no bundle is vendored at all (`em upgrade` never
   installs one that wasn't there).
2a. **`plugin-pin`** (1.23.0, GH #516) — when `.claude/settings.json` declares the em plugin at a
   version other than the installed em, moves the pin: the `em-<ver-dashed>` entry in
   `extraKnownMarketplaces` and its `em@em-<ver-dashed>` key in `enabledPlugins` are replaced in
   place by the ones for the installed em (other marketplaces, other plugins, other keys and key
   order are kept; 2-space JSON), in one commit. `.claude/settings.local.json` is never edited.
   Not applicable without a declared plugin or when the pin already matches. The machine-level
   registration still cannot be done by `em upgrade`: the step's note and the
   `plugin-install-locally` human item print the two `claude plugin` commands.
3. **`mise-pin`** (1.23.0, GH #298) — when a `mise.toml` / `.mise.toml` inside the repo pins
   `"npm:@milehimikey/em"` at a version other than the installed em, rewrites that one version
   value in place (a surgical edit: comments, ordering, quoting and LF/CRLF endings are untouched,
   nothing else in the file is parsed back out or rewritten) in one commit. It never creates a
   `mise.toml`, never edits one outside the repo, and never runs `mise` — run `mise install`
   afterwards. Not applicable without a pin, or when the pin already matches. It runs right after
   `skill-plugin`/`skill-bundle`, so one `em upgrade --apply` moves the CLI pin and the plugin pin together.
3a. **`em-version-pin`** (1.24.0, GH #223) — when a `.em-version` file inside the repo pins a
   version other than the installed em, rewrites the version in place (the line ending is kept) in
   one commit. It never creates a `.em-version` and never edits one outside the repo. Not applicable
   without the file, or when it already matches. `em upgrade` is the one command that is never
   re-run at the pinned version, so this step always runs as the em it moves the pin to. A repo
   that carries both a mise pin and a `.em-version` has both moved by the same run.
4. **`reaction-shape`** — delegates to `em migrate`'s own plan/verify/apply: rewrites the old
   pre-1.7.1 two-slice Automation/Translation shape into the merged single-slice shape.
5. **`state-file`** — when the state file is **absent**, scaffolds one (MIL-257; the same
   generator `em scaffold` uses, so it parses and carries `Em version:` = the installed em,
   `Model version: none`, `Certified: never`; honest initial values: `Current phase: discover`,
   `Current step: 1`, `Last conformance: never`, `Last stakeholder review: never` — edit them with
   `em state set-phase` to where the model really is). Note this writes a new file into a repo
   that never had one. When the file exists, adds any missing `Model version:`/`Certified:`
   bullets (MIL-218) with their template defaults (`none`/`never`), preserving everything else
   byte-for-byte. A file that exists but lacks one of the six required bullets is NOT repaired
   (em can't guess `Current step:` etc.): it is a hard incompatibility, and this step's checklist
   line shows the specific reason. `Em version:` itself is NOT this step's job for an existing
   file — see below.
6. **`ci-block`** — refreshes the `GENERATED:em-ci`/`GENERATED:em-conform` blocks via `em ci
   init`'s own plan/apply, reusing whatever `<model>`/`--tests` arguments the existing
   `em-ci.yml` was generated with. Only touches a file that already carries the markers — never
   creates a workflow the repo didn't ask for. For a model whose code is in other repositories
   it adds the code-repository checkouts to the conformance block as `em ci init` does (GH #616),
   and reports a remote that is not on github.com as a note. While the model's repositories
   cannot be worked out (the model has errors), it leaves `em-conform.yml` as it is, says so,
   and still refreshes `em-ci.yml`. Directly after it, **`api-contract-missing`**
   (1.18.1, GH #331) generates `contracts/<model key>.tsp` (the same generator as `em api
   generate`) for each model whose `api-check` job has no contract, as its own commit.
7. **`constitution`** — scaffolds `constitution.md` (MIL-202, draft, unratified) when it's absent
   and the repo has no `.specify/` directory. When `.specify/` exists instead, that's a human
   item, not mechanical (spec-kit owns the slot).
8. **`ratified-signoff`** (1.14.0, MIL-259) — grandfathers a version-1 `ready-to-implement` doc
   that never recorded a sign-off (see [upgrading.md](upgrading.md#1140)).
9. **`ratified-hash-scope`** (1.19.0; GH #347, first shipped in 1.17.0 for GH #253) — re-stamps
   every `ratifiedHash:` still in an older scope whose body is intact — the 1.17.0–1.18.x scope
   (generated regions inside the hash) or the pre-1.17 whole-body scope — with the current-scope
   hash of the **same** body (authored text only: the text between generated region markers and
   the `## Open Questions` heading with its `deferred to v<n>` items excluded; a renormalisation,
   not a re-signing — `ratifiedRef` is untouched and still holds that body), and moves every question 1.16's
   `em slice defer` queued in `.event-modeling.md` (GH #236) into its doc's `## Open Questions`
   as the deferred item defer writes today, draining the queue bullet. A doc whose body no longer
   matches its hash in any scope is listed in the reason (`left alone: <keys>`) and left alone; so is a queued question whose doc
   has already moved past the version it was queued for. Refuses, writing nothing, if any rewrite
   would not match its hash afterwards.
9a. **`ratified-sections`** (1.23.0, GH #487) — stamps `ratifiedSections:` (a hash per authored
   section, written beside `ratifiedHash:`) on every ratified doc that has none, **while the body
   still matches `ratifiedHash:`** (any scope) — a record of the body that was signed, not a
   re-signing: `ratifiedHash`, `ratifiedRef` and the sign-off stay as they are. Until stamped (or
   re-signed) the doc's sections classify as unknown. A doc whose body no longer matches is listed
   (`left alone: <keys>`) and not stamped.
9a′. **`ratified-hash-baseline`** (1.23.0, GH #516, **opt-in**: `--baseline-ratified-hash`) — for
   every signed doc (`ready-to-implement` or `implemented`, with a `ratifiedBy:`) that records no
   `ratifiedHash:` — one ratified before em 1.15.0 — records `ratifiedHash:` and
   `ratifiedSections:` from the body **as it stands** and marks the record
   `ratifiedHashBaseline: <today>`. Without a hash `em slice amend` has no signed body to compare
   against and refuses the doc; with the baseline it works. **A baseline, not proof**: em cannot
   show that today's body is the body that was signed, which is why the step runs only when asked
   and why the marker stays on the doc — the hash says "unchanged since this date". The sign-off
   (`ratifiedBy`/`ratifiedOn`, `status`, `version`) is untouched; `em slice revise` clears the
   marker with the rest of the sign-off, so a re-ratified doc carries a real hash. Listed by every
   run (`[~]` when docs qualify), applied only with the flag; a signed-status doc with no
   `ratifiedBy:` is listed (`left alone`) and not stamped. Does not combine with `--check`.
9b. **`policy-file`** (1.23.0, GH #493) — moves a legacy `ratifiers.yaml` into `em-policy.yaml`
   beside it (the file em reads since 1.23.0; see [policy.md](policy.md)): content carried over
   verbatim, `rosterSchemaVersion` becomes `policySchemaVersion`, comments preserved, and the old
   file is removed — the commit's rename is the record. The result is re-parsed and must carry the
   same roster lists, else nothing is written. **Refuses rather than guess** (a human item, nothing
   changed) when an `em-policy.yaml` already exists beside the `ratifiers.yaml` — merge the lists by
   hand — and when the `ratifiers.yaml` is not a valid roster.
10. **`collapse-alternative-events`** (1.18.0, GH #290 / #278) — adjacent slices that repeat ONE
   command (identical command text, identical `ui`, no `note` or `issue` on the later slices) and
   differ only in the event they record on one context become ONE slice recording `event A | B
   @Ctx` (when the events' declarations are identical but for the name) or `oneof { … }` (when
   fields or clauses differ). The first slice's name and key are kept. Lineage follows
   [slice-doc-schema.md](slice-doc-schema.md#lineage-grammar-and-cardinality): the kept slice's bound
   doc (found through the doc join, so a `covers:` cross-binding is honoured) gains `merged-from:
   <retired-key>@v<N>`; each later slice's doc (bound, else `slices/<key>.md`) moves to
   `archive/slices/<file>.md` with `superseded-by: <kept-doc>@v<N>` and a SUPERSEDED banner under its
   frontmatter. Authored Scenarios, Invariants, Open Questions or Decisions in an archived doc are
   listed in the dry-run reason and the `--apply` output as "fold these into <kept doc>". The kept
   doc's generated event region is synced; since 1.19.0 that includes a signed kept doc, which keeps
   its signature (GH #347) but does not take `merged-from` (its frontmatter is left as signed) and is
   raised as the human item `lineage-backlink-missing`. A run with a declaration between its slices, a different storyline or
   an event name repeated is skipped. The rewrite is verified by recompiling (no new error, same
   event names, same view sources) before anything is written. A `#` comment directly above a
   later slice's event moves with that event (above the merged `event A | B` line, or above its
   entry in `oneof { … }`); any other comment in a merged-away slice cannot be placed and is named
   in the step's reason as dropped — move it by hand first (GH #374).
11. **`fold-continuations`** (1.18.0, GH #290 / #287) — **opt-in**: every run detects and lists it
   (and raises the human item `fold-continuations-opt-in`), but a plain `--apply` does not apply it;
   run `em upgrade <model>.em --apply --fold-continuations`. Default form: consecutive hand-named
   continuation slices that continue the SAME read model and show the same `ui`s are stacked into
   ONE continuation slice (several `view X again` lines, GH #287) keeping the FIRST slice's name and
   key, so `continuationOf`, the doc join and the kept key's index row are exact; the dropped keys are
   listed; continuations of a different view are left alone (stacking them would change which view
   the slice continues). The reason names any signed doc whose generated regions (for example the
   view's `via "<slice>"` annotations) the rewrite makes stale — run `em slice sync` afterwards; it
   keeps the signature (GH #347). **`--to-sugar`** (further opt-in, implies `--fold-continuations`; without `--apply` a dry run that lists exactly what would fold, the dropped keys and the index rows removed) moves a continuation
   into its host command slice as `view X again from "E" [shown on "Screen"]` lines instead; that
   **changes `continuationOf` and the doc join to the host (the synthesized `<host-key>--again`
   column) and removes the folded slices' index rows**; a host whose continuations span several views is refused and left unfolded ("continuations of several views — fold by hand or keep the stacked slice"); `shown on` is added only when the old
   column's screen is not the host's first `ui` and is declared in another slice. Both forms are
   verified by recompiling like the step above. In both forms a `#` comment directly above a
   moved `view … again` line moves with it; a comment elsewhere in a folded slice (above its `ui`,
   say) is named in the step's reason as dropped — move it by hand first (GH #374).
12. **`view-doc-sources-stale`** (1.18.0, GH #290 / #280) — `em slice sync --check` would change a
   bound doc's generated view region (the read model's "built from" line now lists the union of
   `from` across its `again` instances): runs `em slice sync` on those docs, one commit. Since
   1.19.0 (GH #347) that includes a ratified (`ready-to-implement` with `ratifiedBy:`) or shipped
   (`implemented`) doc, which keeps its signature: `ratifiedHash` covers the authored text only.
   Nothing else in a doc moves but the text between region markers (and, for an intact older-scope
   hash the step before did not already move, the `ratifiedHash:` value).
13. **`slice-index-stale`** (1.18.0, GH #290 / #275) — `em slice index --check` reports the README
    Slices table stale: regenerates it, one commit. Not applicable without a `README.md` carrying the
    `GENERATED:slices` markers.
14. **`parking-lot-fragments`** (1.18.0, GH #290 / #283) — a `.event-modeling.md` parking-lot bullet
    `- <text> (from slice <key>, deferred to v<n>)` whose `<text>` is a strict substring of exactly
    one Open Questions item of that slice's doc (the shape pre-1.18 `em slice defer` wrote) is
    rewritten to the item's label — the bold title, else the whole item, as `defer` writes it now.
    Bullets that already equal an item or its label, name an unbound slice, or match several items
    are left alone.
15. **`system-manifest`** (1.14.0, MIL-235) — migrates the nearest `system.yaml` from schema 1.0
   to 2.0 (see [upgrading.md](upgrading.md#running-it)).

Deliberately does **not** refuse when the model has validation errors: the old two-slice reaction
shape `reaction-shape` migrates is itself such an error under the current `em validate` rules, so
refusing up front would make that step (and the `predates-1.6` human item below) unreachable for
exactly the repos that need them.

Opt-in proposals are marked `[~]` in the step list and are not counted in the "N step(s) applicable" summary. The text report (dry-run and `--apply`) ends with a **Shape** section: `em validate --shape`'s table over the model as it stands (findings accepted in the Decisions log are read and listed apart, GH #595) and the `shape-accepted:` sentence (advisory, no waive file is written; `--check` and `--json` do not print it). Steps run in order and each re-reads the model the previous one wrote, so `--apply` may do more than the dry run reported (a fold can become possible only after a collapse): treat the dry run as a lower bound.

`--apply` makes **one git commit per applicable step** (`em upgrade: <step-id> (<from> →
<to>)`), so a reviewer can inspect or cherry-pick each one individually; refuses outright on a
dirty starting working tree, or when no git identity (`user.name`/`user.email`) is configured
(say so either way, write nothing); stops at the first failing step with every
prior commit intact and that step's own partial writes discarded. On full success, writes `Em
version: <to>` to the state file as its own dedicated final commit — always, even when every
step above was a no-op, unless the bullet already reads `<to>` (an idempotent second run makes
zero commits).

The human list — detect-only, never applied, printed by every mode:

| Item | When it fires |
|---|---|
| `no-model-version` | `Model version: none` and at least one slice is `implemented` — run `em model version bump --by <name>` |
| `continuation-has-own-doc` | Count of the existing `continuation-has-own-doc` `em validate` warning (MIL-208): an `again`-view continuation slice still carries its own doc file |
| `ready-to-implement-no-ratifiedby` | A `ready-to-implement` doc has no `ratifiedBy:` — run `em slice ratify --by <name>` |
| `coverage-scope-default` | `em-ci.yml` runs `em coverage --strict` and no doc is `implemented` yet (MIL-207 scopes `--strict` to `implemented` docs only — the gate is trivially green until then) |
| `unratified-constitution` | `constitution.md` (or `.specify/memory/constitution.md`) exists with an empty `ratifiedBy:` |
| `predates-1.6` | The `reaction-shape` step's own detector finds an old-shape reaction site it recognizes but can't cleanly auto-migrate (a refusal, same as `em migrate`'s own) — run `em migrate` by hand, resolve it, then re-run `em upgrade` |
| `slice-doc-stale-signed` | (1.18.0, GH #290; 1.19.0, GH #347) a ratified or shipped doc has a generated region (event, command, invariants) stale against the model that no step syncs — run `em slice sync <model>.em`: it rewrites the regions and keeps the signature (`ratifiedHash` covers the authored text only; model-change discipline is the model's own pin, `model-versions/v<N>.json`). A doc with a stale view region is synced by `view-doc-sources-stale` instead |
| `lineage-backlink-missing` | (1.18.0, GH #290 / #278) an archived doc under `archive/slices/` names a signed successor in `superseded-by` that lacks `merged-from` — add the line (frontmatter is outside the hash) |
| `fold-continuations-opt-in` | (1.18.0, GH #290 / #287) the opt-in `fold-continuations` step has a proposal — run `em upgrade --apply --fold-continuations` (or `--to-sugar`) |
| `shared-event-now-legal` | (1.18.0, GH #290 / #279) information only, shown while upgrading from before 1.18.0: an event is recorded by more than one command — legal now, one logical event, nothing to change |
| `ci-paths-hand-edited` | (1.19.0, GH #346) em-ci.yml has a hand-edited `pull_request.paths` filter missing entries of the current preset, so a PR touching only those files runs no CI; em leaves it alone - add the listed entries |
| `api-contract-blocked` | (1.18.1, GH #331) the `api-check` job needs `contracts/<model key>.tsp` but the model has compile errors or can't be read, so `api-contract-missing` could not generate it - run `em validate <model>`, fix, then `em api generate <model>` |
| `roster-not-initialised` | Retired in 1.23.0 (GH #495): the roster is optional and the git host decides who may approve, so `em upgrade` no longer lists it. `em roster init` still seeds a roster for a team that wants one. |
| `plugin-install-locally` | The `skill-plugin` or `plugin-pin` step is pending, or the repo declares the plugin at the installed version but `known_marketplaces.json` under `$EM_CLAUDE_PLUGINS_DIR` (default `~/.claude/plugins`) has no entry for it (MIL-232). Run `claude plugin marketplace add milehimikey/em@v<ver> --scope project && claude plugin install em@em-<ver-dashed> --scope project` on each developer machine and in CI (the generated workflow does it) |

`--check` (what CI runs, via `em ci init`'s generated `upgrade-check` job) exits 1 **only** on a
hard incompatibility — a state file that exists but is unparseable (e.g. missing required
bullets), or the `predates-1.6` human item — never on the ordinary "some steps are applicable"
case (a **missing** state file is just a pending `state-file` step, MIL-257); otherwise exits 0
with both lists on stderr, writing nothing. On exit 1 the final line says why, e.g. `em upgrade
--check: hard incompatibility found: state file orders/.event-modeling.md is missing bullet
line(s): "- **Current step:**", "- **Last stakeholder review:**"` (several causes are joined with
`; `). `--apply` refuses the same unparseable file with the same reason.

`--json` (`upgradeSchemaVersion` `1.1`, MIL-257): `stateFileError` is `null` when the state file is
absent (see the pending `state-file` step's `reason` instead) and a sentence naming the file when
it exists but doesn't parse. The shape is otherwise unchanged.

```bash
em upgrade order-fulfillment/order-fulfillment.em
# dry run: prints from/to, every step's applicability + reason, and the human list

em upgrade order-fulfillment/order-fulfillment.em --apply
# applies every applicable step, one commit each, then the Em version commit

em upgrade order-fulfillment/order-fulfillment.em --check
# exit 0/1 for CI, writes nothing
```

The MCP `upgrade` tool (see [mcp.md](mcp.md#upgrade)) returns the same dry-run JSON document —
dry-run only, MCP never applies anything.

## Working with an AI agent: the `AGENTS.md` managed section

`em skill install` and `em skill sync` both write/update a marker-delimited section in the
target repo's `AGENTS.md` by default (`--no-agents-md` to skip it) — the AGENTS.md-native
counterpart to the `event-modeling` Claude Code skill, so any implementing agent, not only
Claude Code, has a route to the implementation contract, the readiness gate, and the machine-
readable read path (MIL-129, Slicewright story gap G5). The section points at:

- **the contract**: `em contract`
- **the gate**: `em validate <model>.em --slice-ready <slice-key> --json`
- **the read path**: `em export <model>.em --slice <slice-key>` (and `em export <model>.em`
  for the whole model)
- **the MCP alternative**: `em-mcp` — the contract/gate/read-path above, plus full
  validate/export, as MCP tools instead of shell commands (see [mcp.md](mcp.md))

The markers are `<!-- GENERATED:agent-contract:start -->` / `<!-- GENERATED:agent-contract:end
-->`, matching the `<!-- GENERATED:<name>:start/end -->` convention `em slice index` already
uses for a model README's Slices table (`src/util/markers.ts`). Behavior:

- **No `AGENTS.md`** — created with just the managed section.
- **`AGENTS.md` exists with the markers** — only the region between them is rewritten; content
  outside the markers (and everywhere else in the file) is untouched.
- **`AGENTS.md` exists without the markers** — the section is appended, rather than refused;
  unlike `em slice index`'s README gate, there's no "scaffold it first" step to point at.

Every case is idempotent: a repeat `em skill sync` with nothing else changed leaves `AGENTS.md`
byte-identical.
