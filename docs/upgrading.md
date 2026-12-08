# Upgrading a model repo

`em upgrade <model>.em` brings a model repo forward to match the installed `em` — the
mechanical parts, at least. This doc is a release-by-release ledger of what actually
changed on the repo side (state-file bullets, slice-doc frontmatter, `.em` syntax, the
`.claude/skills/` bundle shape or the plugin pin in `.claude/settings.json`, generated CI files,
`constitution.md`, `model-versions/` manifests, `system.yaml`) since 1.7.0, and whether `em upgrade` handles each change on its own or needs a
human.

## Running it

```bash
em upgrade model.em            # dry run — report only
em upgrade model.em --apply    # apply, one git commit per step
em upgrade model.em --check    # CI mode: exit 1 only on a hard incompatibility
```

Dry-run is the default: `em upgrade` reports what it would do and stops. `--apply` makes
**one git commit per applicable step**, in a fixed order, so a reviewer can inspect or
cherry-pick each one individually:

1. `skill-plugin` — migrate a vendored bundle to the pinned em plugin in one commit (see
   [1.14.0](#1140)): removes the eight bundle directories, writes the pinned
   `extraKnownMarketplaces`/`enabledPlugins` entries into `.claude/settings.json`, and refreshes the
   `AGENTS.md` managed section with the `/em:*` skill names. The per-machine registration is a
   human item (`plugin-install-locally`). It runs first so `skill-bundle` never makes a throwaway
   sync commit of directories this step deletes.
2. `skill-bundle` — refresh the vendored `.claude/skills/` bundle (same logic as `em skill
   sync`). Not applicable once the plugin is declared or `skill-plugin` is pending.
3. `reaction-shape` — rewrite a pre-1.7.1 two-slice Automation/Translation into the merged
   single-slice shape (same logic as `em migrate`).
4. `state-file` — add any missing state-file bullets with their defaults, byte-for-byte
   otherwise.
5. `ci-block` — refresh the generated block in `.github/workflows/em-ci.yml`, only when
   that block already exists. Since 1.19.0 (GH #346) it also rewrites the header's `pull_request.paths`
   (outside the managed block) when it is exactly the old three-entry list (`**/*.em`, `**/slices/**`,
   `**/README.md`), so an upgrade PR triggers CI; a hand-edited filter is left alone (human item
   `ci-paths-hand-edited`) and a workflow with its markers removed is untouched. Directly after it,
   `api-contract-missing` (GH #331, 1.18.1): when the
   generated workflow carries an `api-check` job and `contracts/<model key>.tsp` is absent, run
   `em api generate` for it (own commit), so one `--apply` leaves `api-check` passing.
6. `constitution` — scaffold `constitution.md` (draft, unratified) when it's absent and the
   repo has no `.specify/` directory.
7. `ratified-signoff` — grandfather `ready-to-implement` docs that never recorded a sign-off (see
   [1.14.0](#1140)).
8. `ratified-hash-scope` — re-stamp every `ratifiedHash:` recorded before 1.19.0 with the
   1.19-scope hash of the same body (GH #347, see [1.19.0](#1190)): the authored text only, so the
   text inside generated regions, the `## Open Questions` heading and its `deferred to v<n>` items are
   all outside the hash (1.17's GH #253 exclusions, see [1.17.0](#1170), plus the regions). Covers both
   old scopes: whole body (before 1.17.0) and 1.17.0–1.18.x (regions inside). `ratifiedRef` is untouched.
   It also moves any question 1.16's `em slice defer` queued in `.event-modeling.md` into its doc as a
   deferred item. A doc whose body matches no scope is reported (`left alone: <keys>`) and left alone.
   After this step a 1.18.x build rejects the re-stamped docs, so move every em pin together.
   Since 1.23.0 four more steps (see [1.23.0](#1230)): `plugin-pin` and `mise-pin` run right after
   `skill-bundle` and move the plugin pin in `.claude/settings.json` and the `mise.toml` em pin to the
   installed em (since 1.24.0 `em-version-pin` follows them and moves a `.em-version` file the same way); `ratified-sections` and the opt-in `ratified-hash-baseline`
   (`--baseline-ratified-hash`) run after this step, then `policy-file`.
9. `collapse-alternative-events`, `fold-continuations` (opt-in), `view-doc-sources-stale`, `slice-index-stale`,
   `parking-lot-fragments` — five 1.18.0 steps (see [1.18.0](#1180)); they run just before
   `system-manifest`, which stays last. The first two rewrite the `.em`; the steps after them see the rewritten model.
10. `system-manifest` — migrate the nearest `system.yaml` (found by walking up from the model to
   the repository root) from schema 1.0 to 2.0. Each 1.0 seam becomes a
   `consumes <model>:<kind>.<slug>` clause on the consuming translation, and each model's
   `owner:` becomes `owner "…"` on that model's header. The seam's `description` is kept as a
   `#` comment above the translation. The manifest keeps `name` and `models: {key: {source}}`
   only. This is the one step that edits *other* models' files, and it does it all in one
   commit. A second run, from any member model, finds the manifest already at 2.0 and does
   nothing. It refuses, and writes nothing, when a seam's consumer isn't a `translation`
   (`consumes` is translation-only) or a member is an export `.json` rather than a `.em` file.

Each step is detected first and applied only under `--apply`; a step that finds nothing to
do makes no commit. `--apply` refuses to start on a dirty working tree, or with no git
identity configured (`git config user.name`/`user.email` — needed before `git commit` can
work at all), and stops at the first failing step with the prior steps' commits intact. Once
every applicable step has
run, `--apply` writes the final `Em version: <to>` bullet to the state file as its own last
commit — that write happens every run, independent of which of the eight steps applied.

Every `--apply` commit carries an `Em-Upgrade:` trailer naming its step, in a paragraph of its
own after the subject. The final stamp commit uses `Em-Upgrade: em-version`:

```
em upgrade: system-manifest (1.13.1 → 1.14.0)

Em-Upgrade: system-manifest
```

Read the trailer with `git log --format='%(trailers:key=Em-Upgrade,valueonly)'`. CI gates use it
to recognize a mechanical migration commit, for example to exempt one from a cross-model
change-set check.

`from` is read from the state file's `Em version:` bullet; when that bullet is absent (a
state file predating this feature), `em upgrade` infers `from` from other evidence and says
so in its output. `to` is the installed `em`'s own version.

`--check` is what CI runs: it exits 1 only on a hard incompatibility (a state file that exists
but is unparseable, an `.em` shape `em migrate` can't cleanly rewrite) and otherwise exits 0,
listing both the mechanical and human items on stderr. The final line names the cause. A repo
with no state file at all is not a failure: the `state-file` step scaffolds one under `--apply`.

**Version support.** `em upgrade` handles a repo authored under em 1.6 forward. Anything
older may need `em migrate` (or other manual prep) run by hand first — see the "repo
predates 1.6" item under 1.7.0/1.7.1 below.

## Human items

Some changes are judgment calls `em upgrade` deliberately never applies for you — it only
detects and reports them:

- **no model version yet** — `Model version: none` with at least one `implemented` slice:
  run `em model version bump <model>.em --by <name>` (MIL-218).
- **docs on continuation slices** — slices flagged by `continuation-has-own-doc`: an
  `again`-view continuation that still carries its own doc, which should fold into its
  originating slice's doc instead (MIL-208).
- **`ready-to-implement` docs lacking `ratifiedBy`** — since 1.14 only `version > 1` docs, i.e.
  reratified and awaiting a fresh sign-off (version-1 docs are grandfathered by the
  `ratified-signoff` step); run `em slice ratify --by <name>` (MIL-165, MIL-259).
- **coverage default-scope change** — the generated CI block runs `em coverage --strict`
  and the model has zero `implemented` docs: since MIL-207, `--strict` counts only
  `implemented` docs by default, so a repo with none yet gets a trivially-green gate.
- **unratified constitution** — `constitution.md` (or `.specify/memory/constitution.md`)
  exists but its `ratifiedBy:` frontmatter is empty: still a draft (MIL-202).
- **repo predates 1.6** — the `reaction-shape` detector recognizes an old two-slice shape
  but can't cleanly auto-migrate it: run `em migrate` by hand first, then re-run `em
  upgrade`.
- **plugin install locally** (`plugin-install-locally`) — the em plugin is (or is about to be)
  declared in `.claude/settings.json` but not registered on this machine. `em upgrade` cannot do the
  per-user registration; run `claude plugin marketplace add milehimikey/em@v<ver> --scope project`
  then `claude plugin install em@em-<ver-dashed> --scope project`, on each developer machine and in
  CI (the generated workflow does it).
- **stale region in a signed doc** (`slice-doc-stale-signed`, 1.18.0; reworded 1.19.0) — a ratified or shipped doc whose
  generated region (event, command, invariants, …) is stale against the model and that no step syncs: run
  `em slice sync <model>.em`; it rewrites the regions and keeps the signature (`ratifiedHash` covers the authored text only, GH #347).
- **CI path filter hand-edited** (`ci-paths-hand-edited`, 1.19.0) — the `pull_request.paths` filter in
  `em-ci.yml` was edited by hand and lacks entries of the current preset, so an upgrade PR may get no CI run;
  `em upgrade` lists the missing entries and leaves the file alone (GH #346).
- **missing lineage back-link** (`lineage-backlink-missing`, 1.18.0) — an archived doc names a signed successor in
  `superseded-by` that lacks `merged-from: <key>@v<N>`; add the line (frontmatter is outside the hash).
- **fold continuations** (`fold-continuations-opt-in`, 1.18.0) — the opt-in step has a proposal; run
  `em upgrade --apply --fold-continuations` to take it.
- **shared event** (`shared-event-now-legal`, 1.18.0) — information only: an event recorded by several
  commands is one logical event now; nothing to change.
- **public field types unresolved** (`public-field-types-unresolved`) — fields of `public`
  elements (or of declared types they reach) whose type is outside the strict public type
  table, listed as `<element>.<field>: <type>`: pick a table type or a declared `type`, or drop
  `public` (MIL-237, see [dsl.md](dsl.md#strict-public-types)).

## 1.7.0

The slice-doc frontmatter contract lands, and slice docs become machine-read.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| YAML frontmatter (`schemaVersion`, `pattern`, `swimlane`, `status`, `version`, optional `implementedIn` and lineage keys) becomes the canonical slice-doc metadata dialect; the old `- **Status:** ...` bullet stays accepted for pre-frontmatter docs | no action needed — old-style docs keep parsing |
| Typed `## Delta` sections (fixed heading, Added/Modified/Removed/Renamed blocks) for re-ratified slices | no action needed — only matters the next time a doc is re-ratified |
| Multi-word `@Persona`/`@Context` tags now parse without quoting | no action needed — a syntax fix, not a required rewrite |
| `public` widened to views (previously events only) | no action needed |
| `em skill sync`/`em skill check` become the supported way to keep a vendored skill copy current | human: run `em skill sync` once to pick up the new skill and its doctested reference sections (later folded into `em upgrade`'s `skill-bundle` step) |

## 1.7.1

A patch release: fixes only, plus the reaction-shape rule that later versions' `em upgrade`
migrates automatically.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| The "command has nothing that triggers it" check now requires an actual Automation/Translation link, not just slice-position adjacency — the pre-1.7.1 two-slice reaction shape stops validating | `reaction-shape` |
| DSL parser fixes: curly braces/nested quotes inside `issue "..."` strings, excess positional file arguments rejected, long unspaced labels wrap | no action needed |

## 1.8.0

Deterministic commands replace prose procedures; models gain codegen metadata; the live
viewer is rebuilt.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em migrate` rewrites the old two-slice Automation/Translation shape into the merged single-slice shape (MIL-125) | `reaction-shape` |
| Event tag metadata (`identity`/`composite`/`external`) and `renamed from` clause added to the DSL (schema 1.6) | no action needed — opt-in syntax, nothing to migrate |
| `em scaffold`, `em slice new`, `em slice index`, `em state`, `em conform-scope` become native commands (previously prose procedures in the skill) | human: run `em skill sync` to pick up the skill text describing them (later folded into `em upgrade`'s `skill-bundle` step) |
| `em slice mark-implemented`, `em coverage` (invariant-citation checking) added | no action needed |
| Invariant IDs standardized on `INV-<MNEMONIC>-<n>`; bare `INV-n` still supported | no action needed |
| `covers:` frontmatter key for multi-slice Automation/Translation design-unit docs | no action needed — opt-in |

## 1.8.1

The slice-scoping release: attribution fixes, one new field marker.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| New `assigned` field marker (e.g. `orderId assigned`) exempts system-assigned event fields from the fields-completeness check | no action needed — opt-in syntax |
| `em coverage` now attributes `INV-*` IDs only to the slice whose doc defines them | no action needed — a scoring fix |
| `em scaffold`/`em init`'s starter template writes the merged Automation shape instead of the deprecated two-slice split | no action needed — affects only newly scaffolded projects |

## 1.9.0

The communication-layer release: `em status`, freshness signals, ratification identity,
installed CI.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em ci init` scaffolds a `GENERATED:em-ci` block in `.github/workflows/em-ci.yml` (validate, slice index --check, coverage --strict, ledger, skill check, glossary, conform cadence) | human: run `em ci init` once to install the workflow (a repo that already ran it gets ongoing refreshes via `em upgrade`'s `ci-block` step) |
| `ratifiedBy:`/`ratifiedOn:` frontmatter, written by `em slice ratify <model> <key> --by <name>` | human: `ready-to-implement` docs written before this land without `ratifiedBy` — see the human item above |
| `owner:`/`tracking:` optional per-slice frontmatter keys (schema 1.9) | no action needed — opt-in |
| The skill bundle splits from one monolithic skill into a router plus five focused SDLC-stage skills; **migration note in the release itself**: consumer repos should run `em skill sync` (not `install --force`) to reconcile the old single-directory layout | `skill-bundle` |
| `orphaned-slice-doc` warning for a slice doc left behind after a rename/removal | no action needed — advisory, nothing to rewrite |
| `em typespec` (experimental), `em slice reratify`, `em slice new --wire`, `em state log-usage`, `em usage-report` added | no action needed |
| Multi-model layout (`em scaffold --under`) ratified as the supported convention | no action needed — new-project guidance, not a rewrite of existing repos |

## 1.10.0

`em query`, the export edge list, and the seam manifest (`system.yaml`).

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em export` schema 1.9 → 1.10 adds `model.edges` and `model.key` — additive, no repo file changes | no action needed |
| Qualified-ref grammar (`<modelKey>:<sliceKey>/<kind>.<slug>`) and the `@milehimikey/em/refs` subpath | no action needed — a new addressing scheme, not a rewrite |
| Optional `system.yaml` seam manifest for multi-model projects, verified by `em system` | human: author `system.yaml` if the project spans multiple models and wants seams verified — a new opt-in file, not a migration |
| `em ci init` now pins the generating em's exact version in scaffolded workflows instead of floating to `latest`/`@1` | `ci-block` — re-running the step re-pins the version |

## 1.11.0

The review gate: `status: reviewed` becomes a real, enforced step before ratification.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Behavior change:** `em slice ratify` now refuses a doc that hasn't passed through `status: reviewed`, unless `--skip-review` | human: no repo file needs editing for this, but the next `ratify` on an un-reviewed doc needs `em slice review --by <name>` first, or `--skip-review` |
| `reviewedBy:`/`reviewedOn:` frontmatter, written by `em slice review --by <name>` | human: same as `ratifiedBy` above — a doc reviewed before this land has no `reviewedBy`, but there's no gate demanding it retroactively |
| `loops-to "View"` clause on events (a new DSL construct) | no action needed — opt-in syntax |
| `derived` view-field marker (`status: String derived`, or `derived from "Event A"`) | no action needed — opt-in syntax |
| `constitution.md` scaffolding — `em scaffold` writes it beside the model unless `.specify/` exists | `constitution` |
| `em ledger --waive <slice-key>` / `Em-Ledger-Waive:` commit trailer | no action needed — opt-in |
| **Release note: run `em skill sync` in each consumer repo** (the bundle gained a template and new skill text) | `skill-bundle` |

## 1.12.0

Pilot findings fix the implement contract; the model stops treating a continuation view as
its own slice.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Behavior change:** `em coverage` counts only `implemented` docs by default (`--include-ready` for the old scope); a missing `--tests` dir is now a warning, not an error, when nothing is in scope | human: if the generated CI block runs `em coverage --strict` and the model has zero `implemented` docs, the gate is trivially green — see the human item above |
| **Behavior change:** a `view X again` continuation slice is no longer a slice of its own — no doc, status, ratification, or PR; `em slice ratify`/`review`/`reratify`/`mark-implemented`/`new --wire` refuse its key; an existing doc on one gets a `continuation-has-own-doc` warning | human: fold a flagged continuation's doc into its originating slice's doc — see the human item above |
| **Behavior change:** date-defaulting commands (`ratify`, `review`, `state set-phase`/`set-review`/`log-usage`, `conform-supersede`, `scaffold`) now stamp the local calendar date instead of UTC | no action needed — a behavior fix, nothing in the repo to rewrite |
| The implement contract (§8 Foundation, §2 Interface obligations, one-slice-doc-one-PR, order-of-work-by-graph, §3 re-implementation mode) rewritten | human: run `em skill sync` to pick up the new contract text (later folded into `em upgrade`'s `skill-bundle` step) |
| `constitution.md` template gains an "Interface conventions" prompt | human: an existing unratified `constitution.md` doesn't get this prompt retroactively — regenerate or hand-add it if wanted; a ratified constitution is never rewritten |
| `em export` schema 1.12 adds `continuationOf`/`alsoReads` | no action needed |
| **Release note: run `em skill sync` in each consumer repo** (contract, constitution template, and design skill changed) | `skill-bundle` |

## 1.13.0

The conformance loop: certification becomes per slice per version, the model gets a design
version and a certified version, and `em upgrade` itself ships. Three behavior changes.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Behavior change:** a full `em state set-conformance` refuses while any in-scope finding in `conformance/<date>-findings.json` is unruled, and certifies the *current design version* — so it refuses until a model version exists (MIL-214, MIL-218) | human: run `em model version bump --by <name>` once before the first full conformance after upgrading — the `no-model-version` human item |
| **Behavior change:** `driftSignal: in-sync` now means certified-current; a shipped slice with no `conformedVersion` reads `uncertified` (expected, never a validate warning) (MIL-214) | no action needed — run `em slice conform` per slice after the next conform sweep |
| **Behavior change:** the vendored skill bundle's preconditions STOP the agent when the installed em is a minor version or more ahead of the bundle's `em-version:` stamp (MIL-219) | `skill-bundle` |
| New state-file bullets `Model version:`, `Certified:`, `Em version:` — a state file predating them parses as `none`/`never`/`unknown`, never an error (MIL-218, MIL-219) | `state-file` adds them with their defaults; `Em version:` is `em upgrade --apply`'s own final commit |
| `model-versions/v<N>.json` manifests (new directory beside `slices/`), written by `em model version bump` and certified by a full `set-conformance` (MIL-218) | human: bump when ready — never auto-created |
| `conformance/<date>-findings.json` beside each report (new file the conform skill writes; `em conform-findings check` validates it) (MIL-214) | no action needed for existing reports — `conform-supersede`/`set-conformance` warn once and fall back to banner-only behavior when a report has no findings file |
| Slice-doc frontmatter gains `conformedVersion`/`conformedAt`/`conformedOn`, written only by `em slice conform` (MIL-214) | no action needed |
| Generated CI block gains an advisory `upgrade-check` job (MIL-219) | `ci-block` |
| `em slice new --stub` / `em slice stub-all` — optional, for models without docs (MIL-184) | no action needed |
| `em metrics --from` — reads history, writes nothing (MIL-170) | no action needed |
| **Release note: run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo** | `em upgrade` |

## 1.13.1

The fix release: checks that passed without checking, an upgrade check that failed without
saying why, and a generated CI scaffold that could not pass a lint gate. Two behavior changes.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Behavior change:** `em upgrade --check` no longer fails on a repo with no state file — the `state-file` step scaffolds one (phase `discover`, step 1, no conformance or review claimed). A state file that exists but is unparseable still fails, and the final line now names the file and the missing bullets (MIL-257) | `state-file` — then run `em state set-phase` to record the model's real phase |
| **Behavior change:** `em ci init` refuses to replace a managed block that was generated for a different model, unless `--force`; `--check` reports it as `different model`, not `stale` (MIL-256) | human: superseded in 1.14.0 by set-based identity (MIL-233, see the 1.14.0 table) |
| Generated CI block changed: shellcheck-clean `run:` scripts and ASCII-only text, so `em ci init --check` reports `stale` until the block is refreshed (MIL-256) | `ci-block` |
| `em slice reratify` also accepts a ratified, not-yet-implemented doc (`ready-to-implement` with `ratifiedBy:`): bumps `version:`, clears the sign-off, leaves `status:` alone; re-sign with `em slice ratify --by` (MIL-258) | no action needed — a new path; re-ratifying a shipped doc is unchanged |
| `em coverage --slice <key>` — the pre-merge check for one slice whatever its status; with `--strict` it fails on an uncited invariant or on a slice that is not ratified. The default form is unchanged and still counts `implemented` docs only (MIL-255) | no action needed — switch a per-slice pre-merge check to `--slice` |
| `--json` schema versions, both additive: coverage 1.1 → 1.2 (`slice`, `continuationOf`); upgrade 1.0 → 1.1 (`stateFileError` is `null` for an absent state file) (MIL-255, MIL-257) | no action needed |
| **Release note: run `em skill sync` in each consumer repo** (implement contract §4 and §5 changed; the design skill gained a sibling-slice invariant check; four summaries corrected) (MIL-254, MIL-255, MIL-258, #189) | `skill-bundle` |

## 1.14.0

Strict seams, API first. A model now owns its contract and its rules. A `public` element must have
strict types, and `em api generate` turns the public surface into the model's TypeSpec contract
(`<model dir>/contracts/<model key>.tsp`). A consuming model declares the dependency on its own
side, as `consumes` on a translation, so `system.yaml` 2.0 only lists the models. Review is
enforced along those seams by generated CODEOWNERS entries and three gates: the API-first
readiness gate, the consumer-adaptation check and the scope gate. Invariants can be declared in
the model, and new slice docs get generated field tables. The skill bundle ships as the pinned
`em` Claude Code plugin. Thirteen behavior changes; the seam lifecycle end to end is in
[process.md](process.md#seams-between-models-who-does-what).

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Behavior change:** strict public types. Every field of a `public` command, event or view, and of any declared `type` it reaches, must use the fixed table (`string, text, int, long, decimal, boolean, uuid, date, datetime, duration, bytes`, case-insensitive), `X[]`, or a declared `type`. Anything else, an untyped field included, is the error `public-field-type-unresolved`. Internal elements keep free-text types (MIL-237, [dsl.md](dsl.md#strict-public-types)) | human (`public-field-types-unresolved`): the item lists every offending field as `<element>.<field>: <type>` |
| **Behavior change:** `--slice-ready` requires a recorded ratification. A `ready-to-implement` doc with no `ratifiedBy` (for example right after `em slice reratify`) is not ready: `slice-ready-not-ratified`, `gates.ratified` (MIL-259) | `ratified-signoff`: writes `ratifiedBy: "grandfathered (unsigned before em 1.14)"` and today's `ratifiedOn:` on `version: 1` docs that lack one. A reratified (`version > 1`) doc stays a human item: `em slice ratify --by <name>` |
| **Behavior change:** the API-first gate. `--slice-ready` on a public-touching slice (one that owns a `public` command, event or view) requires a current contract. A missing `<model dir>/contracts/<model key>.tsp`, or one whose text differs from a fresh `em api generate`, is the error `slice-ready-contract-stale`; the message names the regenerate command, and `gates.contractCurrent` reports it. Slices with no `public` element are unaffected (MIL-238) | human: run `em api generate <model>.em` and commit `contracts/` |
| **Behavior change:** `em slice ratify` and `em slice reratify` on a public-touching slice refuse without `--meaning-unchanged` or `--contract-change "<why>"`. The answer is recorded as `meaningConfirmed: true` or `contractChange: "<why>"` frontmatter (exported as `slice.doc.meaningConfirmed` / `slice.doc.contractChange`); reratify clears the previous version's answer (MIL-238) | human: add the flag to scripted ratify/reratify calls. `em status` counts ratified or shipped public-touching slices with no answer recorded (`publicSlicesUnconfirmed`); re-run `em slice ratify` with the same `--by`/`--on` plus a flag to record one |
| **Behavior change:** `system.yaml` schema 2.0 holds `name` + `models: {key: {source}}` only. Seams are declared on the consuming side, `translation … consumes <model>:<event\|view>.<slug>`, and owners on the model header, `model "Name" owner "…"`. `seams:`/`owner:` in a 2.0 manifest are errors. A 1.0 manifest is still read, with a `system-manifest-outdated` warning, and verifies the same as after migration. `em validate` checks the `consumes` grammar only; `em system` resolves the refs (`consumes-unknown-model`, `consumes-unknown-element`) (MIL-235, [dsl.md](dsl.md#consuming-another-models-public-surface)) | `system-manifest`: rewrites the manifest to 2.0, writes `consumes` onto every consuming translation and `owner` onto every member model's header, in one commit |
| **Behavior change:** `em validate` errors with `public-name-not-unique` when two `public` elements of one kind in a model share a slug, because a `consumes` ref could not tell them apart (MIL-235) | human: rename one, or drop `public` from one |
| **Behavior change:** `em system` errors with `consumer-not-adapted` when a consuming translation declares a field its producer's `public` element no longer has (removed or renamed) or types differently. The message names both sides, the fields and the producer commit. A producer change that only adds fields stays clean (MIL-239) | human: update the consumer's field block; `em system` lists the failing bindings |
| **Behavior change:** the scope gate. `em system scope --base <rev>` exits 1 when one change set alters a producer's public surface or contract file and a model that consumes it (`seam-crossing`). Other multi-model change sets, new public surface nobody consumes yet, and code spanning a seam only warn. Files changed only by `em upgrade` commits (`Em-Upgrade:` trailer) are exempt. There is no override: review on the contract file is the way through (MIL-240) | `ci-block` adds the job to a multi-model block; a hand-written workflow needs the step ([ci.md](ci.md#em-system-scope-the-seam-crossing-gate)) |
| **Behavior change:** the skill bundle ships as the `em` Claude Code plugin (`/em:event-modeling`, `/em:discover`, `/em:design`, `/em:implement`, `/em:conform`, `/em:review`, with the em MCP server bundled). Each release has its own marketplace name (`em-1-14-0`), so two repos on different em versions never share an install. `em skill install` and `em skill sync` still work but are deprecated: each prints a notice on stderr naming the two plugin install commands (MIL-230, MIL-231) | `skill-plugin`: removes the seven vendored bundle directories, pins the plugin in `.claude/settings.json` and refreshes the `AGENTS.md` section, in one commit. human (`plugin-install-locally`): run the two install commands ([ai-workflow.md](ai-workflow.md#the-plugin-route)) once per machine |
| **Behavior change:** `em skill check` checks a repo that pins the plugin: the settings pin and enabled flag (`plugin-pin-mismatch`, `plugin-not-enabled`) and this machine's registration (`plugin-registered-at-different-ref`; `plugin-not-installed-locally`, which fails only under `--ci`/`CI=true`) (MIL-231) | no action needed for vendored repos |
| Four sub-agent definitions, `.claude/agents/em-{implementer,validator,reviewer,critic}.md`, ship with the package and the plugin (`em:em-*`); `em skill install|sync|check` and `em upgrade` reconcile exactly those four files in a vendored repo (`skill-bundle` syncs them, `skill-plugin` removes them) and never touch other agents in `.claude/agents/`; `em skill check --json` 1.1 gains the `agent-not-installed` and `agent-content-drift` codes (MIL-269) | `skill-bundle` / `skill-plugin`; no action for plugin repos |
| **Behavior change:** `em typespec` is a deprecated alias. It prints `warn: em typespec is deprecated — use em api generate` and runs `em api generate --stdout`. The proof-of-concept's lenient type aliases and `unknown` fallback are gone, and commands are included only when marked `public` (MIL-237) | human: switch scripts to `em api generate` (see the generator migration below) |
| **Behavior change:** `name?: Type` marks a field optional. A field written `name?` used to parse as a field literally named `name?`. `public` is now also valid on a `command` (the write API); it used to be a parse error (MIL-237) | no action needed unless a field name really ended in `?` (rename it) |
| **Behavior change (skills):** design sessions have a write scope (MIL-236, GH #193). A session is bound to its model's directory. A change it needs to another model's `public` element is recorded as a dated seam change request in this model's Decisions log (`- YYYY-MM-DD: seam change request → <producerKey>:<kind>.<slug> — <what> — <why>`), never as a cross-model edit. Design never writes generated contracts (except by running `em api generate` after marking an element `public`), `specs/`/`.specify/`, implementation source or `plugin/`, and never reads code as evidence (code is read only in `extract` and `conform`). On a pre-release model (`em status --json`: `modelVersion` entry `design: null` and no `implemented` slice) a draft's `version:` is never bumped and `em slice reratify` is never run. The skills pass `--meaning-unchanged` / `--contract-change "<why>"` on public-touching ratify/reratify, run `em system scope --staged` before committing, and the router steers late `slice` work to `/em:review` | plugin / `skill-bundle`. The state-file template's Decisions-log comment shows the seam change request shape; existing state files are not rewritten |
| `em api generate <model>.em` writes the model-owned contract, `<model dir>/contracts/<model key>.tsp`, covering `public` commands (write API), events (async) and views (read). The header records `Source:` and no source hash, so an edit that leaves the public surface alone never changes the file. `em api check <model>.em [--base <rev>]` exits 1 only when the committed contract is missing or stale; with `--base` it annotates each public-surface change `additive` or `breaking` (MIL-237) | human: run `em api generate <model>.em` and commit `contracts/` |
| `owner "@org/team"` on the model header is validated: a value that is not a GitHub user, team or email warns `owner-not-a-handle` (the free text the manifest migration writes still parses). `em system codeowners [--check]` generates the managed CODEOWNERS block that puts each model's team on its directory and every consuming team on the producer's contract file (MIL-234) | human: choose a real handle per model, run `em system codeowners`, commit the result, and turn on "Require review from Code Owners" in branch protection |
| `em system` with no argument (or a directory) reads that directory's `system.yaml`, or, when there is none, discovers every `*.em` tracked in the repository (`*-asis.em` skipped) (MIL-235) | no action needed |
| First-class invariants: `invariant INV-<MNEMONIC>-<n> "rule"` on the line after a command or event declares the ID and rule in the model; slice docs cite and elaborate. `em coverage` and `em query invariant` read the model first; export elements gain `invariants`; new `invariants/*` rules. A public element's invariants are part of its contract, and `em api check` annotates one added or changed as breaking, removed as additive. Doc-declared invariants keep working unchanged: only `invariants/doc-cites-undeclared` (a warning) can fire on a model with no `invariant` line (MIL-265, [dsl.md](dsl.md#invariants)) | no action needed (opt-in syntax). To migrate, move each ID and rule into the model and keep the doc's elaboration as a citation; `invariants/declared-in-both` points at any doc still restating a model ID |
| `--slice-ready` has always failed on any diagnostic scoped to the slice, warnings included. With public commands and `invariants/public-command-without-invariants`, a slice that owns a `public` command is not ready until that command declares an invariant in the model (MIL-237, MIL-265) | human: declare the command's invariants with `invariant INV-…` lines |
| New slice docs get generated regions: `em slice new` writes the whole template skeleton, with the command/event/view field tables and the Invariants list inside `<!-- GENERATED:em-slice-…:start/end -->` markers, filled from the model with `--wire`. `em slice sync <model> [--check]` regenerates them in place after a model edit and leaves authored text byte-for-byte. Scenarios follow a `### Scenario:` Given/When/Then grammar and are exported as `slice.doc.scenarios`. New `slice-doc/structured-section-malformed` warning and its `--slice-ready` blocker twin (MIL-266) | no action needed: existing docs have no markers, are never flagged, and `em slice sync` skips them. To adopt regions, re-create a doc with `em slice new --wire --force` and carry the prose across (see [slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections)) |
| `em ci init <system.yaml>` generates one workflow covering every model in the manifest (per-model jobs, a conform matrix). A block's identity is now its set of models: `different model` becomes `different models`, and a single `<model.em>` no longer narrows a multi-model block without `--force` (MIL-233, GH #174) | `ci-block`: a block naming two or more models is regenerated from the `system.yaml` at the repo root; with none readable the step leaves the block alone and says why |
| Generated CI block: a PR-only `api-check` job per model (MIL-237); on multi-model blocks, PR-only `codeowners-check`, `system` and `system-scope` jobs (MIL-234, MIL-239, MIL-240). The `skill-check` job runs `em skill check --ci` for vendored or plugin repos, registering the pinned plugin on the runner first, and the conform workflow runs `/em:conform` in a repo that pins the plugin (MIL-231) | `ci-block` |
| Every `em upgrade --apply` commit carries an `Em-Upgrade: <step>` trailer; the scope gate and `em metrics` use it to recognize mechanical migrations (MIL-235) | `em upgrade` |
| `em engagement new / plan / set / status / close` (MIL-268): an engagement is a named chunk of the model, built as one stack of slice PRs. It lives in `<model dir>/engagements/<slug>.md` (frontmatter plus a generated Ledger table, [engagement-schema.md](engagement-schema.md)). The plan levels the slices over `model.edges` with `loops-to` excluded. New MCP tools `engagement_plan` and `engagement_status`; `em status` gains an `open engagements` line (`engagements` in the JSON, under status 1.8); `em state log-usage --phases` accepts `engagement` | new, no migration |
| New skill `event-modeling-engagement` (`/em:engagement` under the plugin): the lead-session playbook that builds an engagement through the four sub-agents to a stack of PRs. It requires the constitution line `- **Merge strategy:** merge-commits-when-stacked`. The implement contract's §8 rule 2 now cuts a slice branch from the engagement plan's base (`main` outside an engagement), and new rule 2a requires a merge commit, never a squash, for a PR while a dependent PR is open (MIL-270) | `skill-bundle` vendors the new directory (`em skill check` reports it missing until then); plugin repos get it with the plugin |
| The constitution template gains three prompts, in the form of plain-text lines the engagement skill and the validator read: `- **Test command:** \`<command>\`` under Testing norms, and `- **Merge strategy:** merge-commits-when-stacked` and `- **Agent models:** implementer=sonnet, validator=sonnet, reviewer=sonnet, critic=opus` under Review and merge norms (MIL-272). The engagement skill refuses to run without the merge strategy line; the other two have defaults | human: add the lines to your constitution (`constitution.md` beside the model, or `.specify/memory/constitution.md` in a spec-kit project) as one amendment a named human ratifies; `em` never rewrites a constitution |
| `--json` schema versions. Breaking: system 1.0 → 2.0 (`owner` is `string[]`, `seams[]` come from `consumes`, new `manifest: null` / `discovery` / `consumerAdaptation`). Additive: export 1.14 → 1.15 (`elements[].consumes`, `elements[].invariants`, `fields[].optional`, `model.owner`, `slice.doc.meaningConfirmed` / `contractChange` / `scenarios`); status 1.7 → 1.8 (`publicSlicesUnconfirmed`, `system`, `engagements`); slice-ready 1.1 → 1.2 (`gates.ratified`, `gates.contractCurrent`); query 1.1 → 1.2 (`optional`, invariant `rule` / `declaredIn`); diff 1.7 → 1.8 (`optional`, two `*-optionality-changed` change types); glossary 1.0 → 1.1 (`optional`); metrics 1.0 → 1.1 (`seamCrossings`); skill check 1.0 → 1.1 (`plugin`). New: `apiCheckSchemaVersion`, codeowners, scope, slice sync, engagement plan and engagement status, each 1.0 | no action needed; update anything that parses `em system --json` |
| **Release note: run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo** — eight mechanical steps in 1.14.0 (`skill-plugin`, `skill-bundle`, `reaction-shape`, `state-file`, `ci-block`, `constitution`, `ratified-signoff`, `system-manifest`); then install the plugin locally (two commands) and clear any `public-field-types-unresolved` human item. | `em upgrade` |

**What a person has to do for 1.14.0**, beyond `em upgrade --apply`:

- **Choose owners.** Replace the free-text `owner` the manifest migration wrote with a real
  CODEOWNERS handle per model (`@org/team`, `@user` or an email), then run
  `em system codeowners` and commit the managed block.
- **Wire branch protection to CODEOWNERS.** Turn on *Require a pull request before merging* and
  *Require review from Code Owners* for the default branch. Without it the contract-file entries
  are advisory, and "review is the override" for the scope gate means nothing
  ([ci.md](ci.md#seams-consuming-teams-on-the-producers-contract)).
- **Install the plugin locally.** Run the two `claude plugin` commands once on each machine
  (`plugin-install-locally`); the generated CI job registers it on the runner itself.
- **Migrate free-text public types.** Work through `public-field-types-unresolved`, then run
  `em api generate` and commit each model's `contracts/` (see below).

### Migrating an in-house slice-doc → TypeSpec generator

Teams that generate TypeSpec from slice-doc field tables with their own tooling can switch to
`em api generate`. The contract then comes from the model (the `.em` file), not from the docs:

1. **Mark the surface.** Put `public` on every command, event and view other teams or clients
   depend on. Only `public` elements reach the contract; everything else stays internal and
   free to change.
2. **Make the public types strict.** Each public field needs a type from the table below,
   `X[]`, or a declared `type`. The table is closed on purpose: em does not map arbitrary type
   names.

   | em | TypeSpec |
   |---|---|
   | `string`, `text`, `uuid` | `string` |
   | `int` | `int32` |
   | `long` | `int64` |
   | `decimal` | `decimal` |
   | `boolean` | `boolean` |
   | `date` | `plainDate` |
   | `datetime` | `utcDateTime` |
   | `duration` | `duration` |
   | `bytes` | `bytes` |

3. **Move type detail out of the doc tables.** If a doc field table carries detail the `.em`
   lacks (`Money`, `Instant`, nullability, a nested shape), the model has to say it now. Write a
   domain shape as a declared `type` whose fields use the table
   (`type Money { amount: decimal, currency: string }`), an instant as `datetime`, an optional
   field as `name?: Type`, and a list as `X[]`. Then bring the doc table back in line:
   `doc-model-field-mismatch` flags a field whose type differs between doc and model, and a doc
   written with `em slice new --wire` has its tables regenerated by `em slice sync`.
4. **Generate and commit.** `em api generate <model>.em` writes
   `<model dir>/contracts/<model key>.tsp`; commit it with the model change. Retire the in-house
   generator, and replace any `em typespec` call (now a deprecated alias) with
   `em api generate`.
5. **Gate it.** `em api check <model>.em --base <rev>` fails on a stale contract and annotates
   each change additive or breaking; `em ci init` wires it as the `api-check` job.

The contract header records only `Source: <path to the .em>`, with no hash of the source. An
internal edit (a new internal element, a field on an internal element, a comment) therefore
leaves the contract byte-identical. Only a change to the public surface changes the file, and
only that summons the consuming teams that CODEOWNERS lists on it.

## 1.14.1

A question a slice version will not answer now has a verb: `em slice defer` records it as deferred
to a later version, and `em slice reratify` re-opens it when the slice reaches that version.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em slice defer <model>.em <key> "<question>" --until v<n> --decision "<text>"`: checks the matching `## Open Questions` item with a `deferred to v<n>` marker and mirrors it into the state file's parking lot and Decisions log (MIL-275, [cli.md](cli.md#em-slice-defer-file-slice-key-question)); `em slice reratify` re-opens items deferred to the new version. New verb, no migration | no action needed |
| Examples only: `examples/order-fulfillment` and `examples/headless-api` ship their committed contracts, the ready example slices carry a recorded sign-off, and a regression test runs `--slice-ready` and `em api check` over every example (MIL-276). No consumer action | no action needed |
| **Release note: nothing to run** — update the `@milehimikey/em` dependency (and the plugin pin to `em-1-14-1` / `v1.14.1` on plugin repos); `em upgrade` has no 1.14.1 step. | no action needed |

## 1.14.2

A patch: `em slice mark-implemented` gains the status gate it was missing, and the docs gain the
per-project pinning motion.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em slice mark-implemented` now refuses a doc that is not `ready-to-implement` (or already `implemented`): a `draft`/`reviewed` slice can no longer be recorded as shipped without ratification (MIL-277, GH #222, [cli.md](cli.md#em-slice-mark-implemented-file-slice-key-pr-url)). Before 1.14.2 it flipped from any status. If an agent now reports `doc is \`status: draft\``, the slice was never ratified — ratify it (`em slice ratify --by`, with `--skip-review` as the auditable escape hatch), then re-run | no action needed; behavior change only |
| **Per-project pinning** is now the documented motion for teams: `mise use npm:@milehimikey/em@<ver>` alongside the plugin pin, so the CLI the skills shell out to, the skills and the MCP server are on one version (MIL-278, GH #223, [ai-workflow.md](ai-workflow.md#pinning-the-cli-to-the-same-version)). Adopting it is optional; a repo that does carries one more version line to bump on upgrade | **not yet** — `em upgrade` moves the plugin pin but not the `mise.toml` line; bump that by hand until MIL-279 lands. `em skill check --ci` catches a contributor whose `em` disagrees with the plugin pin meanwhile |
| **Release note: nothing to run** — update the `@milehimikey/em` dependency (and the plugin pin to `em-1-14-2` / `v1.14.2` on plugin repos); `em upgrade` has no 1.14.2 step. | no action needed |

## 1.15.0

Engagements stop stacking: every slice PR is cut from and targets `main`. Defer works in the
room. Ratification has an address, and the next version opens as a real draft.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **The next version is a `draft`** (MIL-283, [cli.md](cli.md#em-slice-revise-file-slice-key)). `em slice revise <key>` replaces `reratify`: it opens v<N+1> as `status: draft` (version bumped, prior review + sign-off cleared) while v<N> stays shipped in the shipped record. `em slice mark-implemented` does the same automatically at merge **when a question is deferred to v<N+1>** — a merged slice with nothing deferred stays `implemented`. `em slice reratify` is a deprecated alias (same effect + a stderr notice; its `--meaning-unchanged`/`--contract-change` flags are ignored — the confirmation belongs to `em slice ratify` on the new version). **`em slice ratify` no longer accepts an unsigned `ready-to-implement`** (the pre-1.15 reratify leftover): a revised version takes both gates — review, then ratify — like v1. **Every reader that asked "is this implemented?" now asks the shipped record** (`shippedRecordOf`: the `shipped*` keys, or a pre-1.15 `status: implemented`): `em status` (`byStatus.shipped`, status schema `1.9`; `implemented` stays the working-status count; the one-line summary reads `N/M shipped (…)`), `em coverage --strict` scope, `em conform-scope`/`conform-supersede` scope, `em slice conform` (legal when shipped; `conformedVersion` is the **shipped** version), the engagement Ledger's inferred `merged`, `em upgrade`'s pre-release signal, `driftSignal` (`unpropagated-delta` = `version` past the shipped version). `em export`'s `slice.doc.shipped` is now non-null for a pre-1.15 `implemented` doc too (derived; schema stays `1.16`) | no action needed for docs: a pre-1.15 `status: implemented` doc reads as shipped at its current version and nothing is rewritten. **Human:** any doc left at an unsigned `ready-to-implement` by a pre-1.15 `reratify` — `em upgrade` lists them (`ready-to-implement-no-ratifiedby`) — needs `em slice revise` (reopens it as a draft at the same version), then review and `em slice ratify --by`. **Consumers** that read `slice.doc.status === "implemented"` to mean "shipped" (portal, em-sdd-bridge, a speckit bridge) should read `slice.doc.shipped !== null` instead; `status` is the working state and a shipped slice can be `draft` again |
| `em slice defer --from-issue "<text>"` (MIL-281, [cli.md](cli.md#em-slice-defer-file-slice-key-question)): the question a review session captures as an `issue "..."` clause can now be deferred in one command — the deferred item is written to the doc's `## Open Questions`, mirrored into `.event-modeling.md`, and the `issue` clause is removed from the `.em`. The positional `"<question>"` form is unchanged; the two are exclusive. The review and design skills now walk each question to one of three endings (answered → edit + delete the note; room-raised + deferred → `--from-issue`; on the doc + deferred → positional) before `em slice review --by` | no action needed |
| **Ratification records what it signed** (MIL-284, [cli.md](cli.md#em-slice-ratify-file-slice-key---by-name)): `em slice ratify` now writes `ratifiedRef:` (HEAD of the model's repository — the commit whose tree holds the signed body) and `ratifiedHash:` (`sha256:` over the body) beside `ratifiedBy`/`ratifiedOn`, and **refuses a doc with uncommitted changes** — commit the body first. Outside a git work tree only the hash is written. `em slice mark-implemented` writes `shippedVersion:`/`shippedRef:`/`shippedOn:` beside `implementedIn:` (`--on <date>` to backdate). `em validate --slice-ready` gains `slice-ready-body-changed-since-ratification` for a ready doc whose body no longer matches its `ratifiedHash`. `em export` schema `1.16`: `slice.doc.ratifiedRef`, `slice.doc.ratifiedHash`, `slice.doc.shipped` ([slice-doc-schema.md](slice-doc-schema.md#how-the-parser-reads-frontmatter)). All additive — `status`/`implementedIn` are unchanged and every existing reader keeps deciding on them; the readers move to `shipped` in MIL-283 | no action needed. Docs ratified before 1.15 carry none of the new keys and behave exactly as before (no hash → no body check). The new refusals are at ratify: the uncommitted-changes check — a workflow that edited and ratified in one breath now commits in between — and a same-sign-off re-run on a doc whose body moved. `em slice defer` edits the body, so defer before ratifying |
| `em engagement plan` reports `base: main` for every slice and never holds a slice for its in-engagement upstreams: the `multiple-unmerged-upstreams` hold reason is gone and `impl/<upstream>` is never a base (MIL-280, [cli.md](cli.md#em-engagement-plan-file-slug---json)). Levels still order dispatch and review. The `event-modeling-engagement` skill hands over each PR as it passes, to merge in any order with the project's usual strategy; the retarget check and the merge-commit rule are removed. The implement contract's §8 rule 2 now cuts every slice branch from `main`, inside and outside an engagement; rule 2a is removed | no action needed. An open engagement from 1.14.0–1.14.2 keeps working: a Ledger entry still recording `base: impl/<upstream>` is reported as `main` by `plan`; record `--base main` on its next `em engagement set`. A dependent PR already stacked on an unmerged upstream is the human's to retarget (`gh pr edit <n> --base main`) or leave to merge as it is |
| The constitution template no longer requires `- **Merge strategy:** merge-commits-when-stacked`; the prompt is now a free-text line for the project's own strategy, and nothing in em reads it. The engagement skill no longer refuses without the line | no action needed; a constitution that still carries the old line is fine — the skill ignores it. Edit it to your real strategy when you next amend the constitution (the owner ratifies) |
| **Release note: nothing to run** — update the `@milehimikey/em` dependency (and the plugin pin to `em-1-15-0` / `v1.15.0` on plugin repos); `em upgrade` has no 1.15.0 step. | no action needed |

## 1.16.1

Dependency patch: `braces` leaves the runtime dependency tree.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| `em watch` moves from chokidar 3 to chokidar 4 (#252, Dependabot alert 28, CVE-2026-93687 in `braces`): `braces` is no longer in `@milehimikey/em`'s install tree, so a consuming repo's audit comes up clean. The watcher now watches the `slices/` directory beside the model (filtered to `.md`) instead of a glob — same behaviour, including picking up a slice doc created mid-session, and a `slices/` directory created after the watcher started | no action needed; update the `@milehimikey/em` dependency (and the plugin pin to `em-1-16-1` / `v1.16.1` on plugin repos) |

## 1.16.0

The exchange, first hardening: fixes from a real engagement run through draft, review, ready,
engagement and implemented.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Every `<slice-key>` argument resolves** (GH #237, [cli.md](cli.md#slice-keys)): the exact export key, else the display name, else a unique prefix of either; an unknown key lists the valid ones (or the nearest three on a large model). Output and stored references keep the canonical export key | no action needed |
| **A view's field sources are the union of `from` across its originating and every `view … again` instance** (GH #235, MIL-286, [validation.md](validation.md#fields-completeness)): the View ← events check and a traced `derived from` no longer false-flag a field fed by a later instance | `human:` a bare `derived` marker that was added only to silence that false `view-field-no-source` warning can now be removed, so the field is checked again; leaving it is harmless |
| Doc to model consistency honours `\|` in table cells (GH #234, MIL-285): an inline union type such as `string \| null` in a slice doc field table no longer false-flags a mismatch | no action needed |
| `em engagement new --tracking <key>` (GH #241, [cli.md](cli.md)): the tracker key is recorded in the engagement file (schema `1.1`) and surfaces as `tracking` at the top level and per slice in `engagement plan`/`status --json` (schema `1.1`); a slice doc's own `tracking:` wins for that slice; the implementer and validator prompts carry it | no action needed. Schema `1.0` engagement files still read; consumers of the plan/status JSON should accept `1.1` |
| **One constitution locator** (GH #238, MIL-287): `.specify/memory/constitution.md` wins when it exists, otherwise `constitution.md` beside the model (symlinks followed). Before 1.16.0 a `.specify/` above the model made the spec-kit slot exclusive, so a constitution beside the model reported `absent`. The `absent` report now names every path tried, and `em upgrade` accepts spec-kit's `**Ratified**:` footer as ratification | no action needed; a repo that reported `absent` while having a ratified `constitution.md` beside its model now reports `present` |
| **An inline field block that omits commas is a parse error** (GH #245): `{ a: string  b: number }` fails with a suggestion in the comma form, instead of silently parsing the second field into the first field's type | `human:` add the commas (or put one field per line) in any model written without them; `em validate` names the line |
| **`em slice defer` on a ratified or shipped doc queues the question** (GH #236; *superseded in [1.17.0](#1170) by GH #253 — defer writes the doc, outside the hash*): the question is written to `.event-modeling.md` instead of the signed body, then injected into the next draft by `em slice mark-implemented` / `em slice revise`. `em slice revise --withdraw` is now required on a ratified doc that has not shipped. `em status` reports `issues.queuedQuestions` (status schema `1.10`); `em export` carries `slice.doc.queuedForNext` (export schema `1.17`) | no action needed. Consumers reading `schemaVersion` should accept export `1.17` and status `1.10` (both additive) |
| **Release note: nothing to run** — update the `@milehimikey/em` dependency (and the plugin pin to `em-1-16-0` / `v1.16.0` on plugin repos); `em upgrade` has no 1.16.0 step. | no action needed |

## 1.17.0

The record survives the merge: ratification and conformance facts that stay true under squash and
rebase merges and are checkable in CI.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`ratifiedHash` leaves `## Open Questions`' deferrals out** (GH #253, [slice-doc-schema.md](slice-doc-schema.md#how-the-parser-reads-frontmatter)): the hash is now computed over the body minus the `## Open Questions` heading, the section's blank lines and every `deferred to v<n>` item (trailing whitespace trimmed) — a deferral describes a later version, not the one that was signed. Everything else, the section's answered `- [x]` history and any `- [ ]` included, stays signed. So **`em slice defer` on a ratified or shipped doc writes the deferred item into the doc** ([cli.md](cli.md#em-slice-defer-file-slice-key-question)) — visible to every reader of the ratified doc — and `--slice-ready`, `ratify`'s re-run and the hash all stay valid; `revise` / `mark-implemented` reopen it in the next draft as they always did for a pre-ratification deferral. A hand-added `- [ ]` on a ratified doc still breaks the hash. 1.16.0's state-file queue (GH #236) is write-retired: `defer` no longer queues; `revise`/`mark-implemented` still inject whatever a 1.16 state file holds; `em status` `issues.queuedQuestions` and `em export` `slice.doc.queuedForNext` keep their names and schemas but now count the doc's own items deferred past its `version` (plus any 1.16 leftover). The `revise` refusal on an unshipped ratified doc now says "defer it instead" | `ratified-hash-scope` re-stamps every pre-1.17 whole-body hash whose body is intact (same body — a renormalisation, not a re-signing; `ratifiedRef` is untouched) and moves queued 1.16 questions into their docs, draining the queue. Readers accept a pre-1.17 hash as intact meanwhile, and `defer` re-stamps on first touch, so nothing is blocked before the sweep. A doc whose body no longer matches its hash in either scope is listed and left alone |
| **`em slice ratify --no-ref`** (GH #255, [cli.md](cli.md#em-slice-ratify-file-slice-key---by-name)): hash-only ratification inside a git work tree — `ratifiedHash:` written, no `ratifiedRef:`, git not consulted (so the uncommitted-changes refusal does not apply), and a `ratifiedRef:` line already on the doc is removed. For a repo whose squash/rebase merges would leave the PR-branch `HEAD` unreachable once the branch is deleted — the ref would dangle, and `mark-implemented` would copy it into `shippedRef`. The docs now state the rule: `ratifiedHash` identifies the signed content; `ratifiedRef`/`shippedRef` are addresses, valid only while reachable. `mark-implemented` on such a doc writes no `shippedRef:` (it already did; now pinned). The default without the flag is unchanged | no action needed. Docs already carrying a `ratifiedRef` that squash merges have orphaned keep working — no reader resolves the ref today (GH #258 will, and will skip docs without one). To stop recording new dangling refs, pass `--no-ref` at ratify; there is no repo-level default yet |
| **`em slice revise --keep-version`** (GH #262, [cli.md](cli.md#em-slice-revise-file-slice-key)): reopens a ratified, never-shipped doc as a `draft` at the **same** `version:` — the unshipped path's status flip and sign-off clearing with no bump, for a project that holds every slice at its initial version until a first release (a `version` above 1 with no `## Delta` sat between the two implementation modes; the workaround was a hand edit of `version:`). `--withdraw` is still required with it; nothing is reopened or injected into Open Questions on this path. Refused on a shipped doc, and when the ratified `version` is the one that shipped. Plain `revise` is unchanged | no action needed; there is no model-level "never bump before first release" setting yet — the flag is per run |
| **`em slice ratify --skip-review` persists the bypass** (GH #260, [cli.md](cli.md#em-slice-ratify-file-slice-key---by-name)): when the flag is what let the ratification through, the doc gains `reviewSkipped: <status it skipped from>` right after `ratifiedOn:` (a ratification that passed review writes nothing). Cleared by `em slice revise` with the other sign-off keys. Read back as `em export` `slice.doc.reviewSkipped` (schema **`1.18`**, `null` when absent) and as a top-level `reviewSkipped` in `em validate --slice-ready <key> --json` (schema **`1.3`**), so a host gate can fail or warn on an unreviewed ratification from the PR diff. Both additive | no action needed. Consumers reading `schemaVersion` should accept export `1.18` and slice-ready `1.3`. Docs ratified with `--skip-review` before 1.17.0 carry no marker — em cannot reconstruct one |
| **`em validate --slice-ready <key> --require-ratified-hash`** (GH #256, [validation.md](validation.md#slice-readiness)): strict mode — a `ready-to-implement` doc with no `ratifiedHash:` gets `slice-ready-missing-ratified-hash` (error) and `ready: false` in `--json`. Closes the hole where a frontmatter hand-edited to ready with `ratifiedBy`/`ratifiedOn` and no hash passed readiness with no integrity check (the body-changed check needs a hash). MCP `slice_ready` takes the same switch (`requireRatifiedHash`). Default behaviour unchanged | no action needed. Opt in — in the CI gate's `em validate` line — once docs ratified before 1.15 (and `ratified-signoff`-grandfathered ones) are re-ratified; until then the flag lists exactly which docs still lack a hash |
| **Release note: run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo** — one mechanical step in 1.17.0 (`ratified-hash-scope`); update the `@milehimikey/em` dependency (and the plugin pin to `em-1-17-0` / `v1.17.0` on plugin repos). | `em upgrade` |
| **The hash is checked after shipping too** (GH #257): `em validate --check-signed-bodies` (opt-in) compares every doc that records a `ratifiedHash:` — `implemented` included — to its body, `slice-body-changed-since-ratification` (error) on a mismatch ([validation.md](validation.md#signed-bodies)); `em ledger` gains `ledger-body-changed-without-reratification` (schema **`1.2`**): the signed body changed between the revisions while `ratifiedHash` did not, independent of the `version:` rule and waivable like the formatting-only finding. **Behaviour change in `em ledger`:** "content" now means the signed body (`ratifiedBody`, GH #253), so a deferral `em slice defer` appends to a ratified or shipped doc is no longer a `ledger-content-without-version-bump` finding; a hand-added `- [ ]` still is | no action needed. Add `--check-signed-bodies` to the CI gate's `em validate` line to turn the current-tree check on; the ledger finding is on wherever `em ledger` already runs — a doc edited after sign-off before 1.17.0 shows up on the first run and can be baselined with `--waive` / `Em-Ledger-Waive:` |
| **`em slice conform --at <kind>:<id>`** (GH #261, [cli.md](cli.md#em-slice-conform-file-slice-key---at-rev)): `--at` may now name what the sweep actually exercised — `build:1234`, `deploy:eu-1-2026-10-15`, `env:pr-57` — instead of a git revision, for the case where certification happens from a PR branch whose HEAD a squash or rebase merge will orphan (the same dangling-pointer problem as `ratifiedRef`, now documented for `conformedAt`). A bare value is still a git revision; `:` elsewhere is refused as malformed. Recorded verbatim; the findings-check gate matches it exactly; GH #258's reachability check skips kinded values | no action needed. Existing `conformedAt` values are bare revisions and read as before |
| **`em refs <model> --reachable-from <rev>`** (GH #258, [cli.md](cli.md#em-refs-file---reachable-from-rev)): new opt-in CI check — every `ratifiedRef`, `shippedRef` and bare `conformedAt` on every slice doc is resolved and tested for reachability from a branch, per doc and per field: `ancestor` / `not-ancestor` (the squash/rebase-merge signature) / `unresolved` / `undecidable` (a shallow clone — never a pass). `--json` (`refsSchemaVersion 1.0`), `--waive <key>` and `--waive-file <path>` to baseline known-bad refs. Kinded `conformedAt` values are skipped; docs with no ref fields are not reported. No network — fetch first | no action needed; add the step to CI ([ci.md](ci.md#em-refs-opt-in)) with `fetch-depth: 0`. A repo whose history already holds squash-merged ratifications will see them on the first run — baseline the keys with `--waive-file`, and switch to `ratify --no-ref` / `conform --at <kind>:<id>` going forward |
| **A comma inside a generic or bracketed type no longer splits an inline field** (GH #249, [dsl.md](dsl.md#fields)): `{ prices: Map<string, int>, currency: string }` is two fields with `prices` typed `Map<string, int>` — the inline split now treats `<…>`, `[…]`, `(…)` and `{…}` as nesting, the same rule GH #245's "looks like two fields" check already applied. Multi-line blocks (one field per line) are unaffected. Before 1.17.0 the type was cut at the inner comma and, since 1.16.0, the leftover `int>` tripped #245's error with a wrong suggestion | no action needed; a model that worked around it (a type alias, or one field per line) keeps working |
| **`em engagement plan` pre-flight** (GH #239, [cli.md](cli.md#em-engagement-plan-file-slug---json)): the plan now lists the model-wide gaps the engagement's slices share — `repeated-invariant` (one INV id declared in the model or cited in the docs of ≥2 slices), `event-without-tag` (an engagement event with no tag: consistency boundary undeclared), `shared-trigger` (one `ui` in ≥2 slices: an endpoint with no owner), `doc-model-mismatch` (the slice's doc↔model findings) — as a `pre-flight:` block in text and `preflight[]` in `--json` (plan schema **`1.2`**, MCP `engagement_plan` too). Advisory: never a hold, never written to the Ledger. The engagement skill puts the list to the human in the same single question round as the ceiling, so seven implementers stop rediscovering the same three gaps | no action needed. Consumers reading `engagementPlanSchemaVersion` should accept `1.2` (additive) |
| **`em engagement foundation <model> <slug> --code <dir>`** (GH #240, [cli.md](cli.md#em-engagement-foundation-file-slug---code-dir---json)): the engagement precondition no longer takes the human's word that the foundation PR landed — per event the engagement's slices emit or consume, a text scan of `--code` reports `present` / `incomplete` (`missingFields`, `missingTagFields` named) / `missing-event`, so "foundation absent" and "foundation incomplete" are different reports. `--json` (`engagementFoundationSchemaVersion 1.0`), MCP `engagement_foundation`. The engagement skill's step 2 runs it: `missing-event` stops, `incomplete` is one question to the human with the gaps named | no action needed; a text match (OrderPlaced / order_placed / … on word boundaries, fields looked up in the same files), not a type check |

## 1.18.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em validate --shape`** (GH #282, [cli.md](cli.md#--shape-gh-282)): runs only the advisory shape-family lints (`timeline-entity-clustered`, `slice-outside-storyline`, plus each shape lint that registers `family: "shape"`), prints rule / count / first ref / docs anchor and exits 0; `--json` is `shapeSchemaVersion` **`1.0`**. The design skill's model phase now ends on it: each finding fixed or recorded as `shape-accepted: <rule> <refs> — <reason>` in the Decisions log. `em engagement plan` pre-flight gains a `shape` kind (plan schema **`1.3`**, additive); the MCP `validate` tool takes `shape` and `waiveFile` | **Baseline an estate with `em validate <model>.em --shape --waive-file <path>`** (lines `<rule-code> <slice-key>`, or a bare slice key for all shape rules). Shapes you have decided to keep are listed as waived, not counted. A waiver only silences the count; each accepted shape still needs its `shape-accepted:` Decisions-log bullet. Consumers reading `engagementPlanSchemaVersion` should accept `1.3` |
| **`automation-split-by-outcome` and `retry-slice-of`** (GH #292, [validation.md](validation.md#shape)): two advisory warnings, both in the `shape` family, on a reaction split into one slice per outcome (`Order Fulfilled` beside `Order Fulfilment Failed`, each with its own command) and on a State Change slice whose only command is `Retry <X>`. Existing estates may start showing them; no export, query or plan schema change | `human:` merge the outcome slices into one with `event A \| B @Ctx`, or baseline with `em validate <model>.em --shape --waive-file <path>` (GH #290) |
| **Collection fields fed by child events** (GH #288, [dsl.md](dsl.md#collection-fields-fed-by-child-events)): a view field typed `T[]` with `derived from "E1", "E2"` now has each field of `T` traced to the named events (`fields-completeness/view-field-no-source` otherwise), `em slice sync` writes a `Collection of` note and one scenario stub per named event in the view region (copied into ## Scenarios), and `em export` adds `field.collection: boolean` (schema **`1.19`**, additive). Consumers reading `schemaVersion` should accept `1.19` | no action needed |
| **Optional ratifier roster** (GH #259, [slice-doc-schema.md](slice-doc-schema.md#who-may-ratify)): a `ratifiers.yaml` beside the model (or `--roster <path>`) makes `em slice ratify --by` and `em slice review --by` refuse names it does not permit for the slice's context, and `em validate --slice-ready` report `ratified-by-not-in-roster` (error) for a hand-edited `ratifiedBy`. No file = unchanged behaviour. `em status` gains `roster: "present" \| "absent" \| "invalid"` (status schema **`1.12`**, additive). New commands `em roster init <model>` (seeds the file from the names already in the docs) and `em roster check <model>` (whole-model CI gate); `em ci init` emits a `roster` job only when a roster is discovered, and `em upgrade` regenerates the managed CI block accordingly. A `grandfathered (unsigned before em 1.14)` sign-off is exempt from both checks until the slice is re-ratified | No: opt-in; `em roster init` is the one-step adoption, then `em ci init` to pick up the job |
| **`em status` lists slices whose next version is open over a shipped one** (GH #285, [cli.md](cli.md#em-status)): `slices.nextOpen[]` (status schema **`1.11`**, additive), the `implemented (v<n>) · draft v<n+1> open` line in the text/`--md` reports, and `(+K shipped, next draft open)` on the headline. `em slice mark-implemented` also gains `--json` (new: `{ path, changed, implementedIn, nextDraft }`) and prints a multi-line notice when it opens the next draft | no action needed. Consumers reading `schemaVersion` should accept status `1.11`; the MCP `status` tool returns the same document; no repo change |
| **Scenario-quality advisories and the INV citation convention** (GH #293, [validation.md](validation.md#scenario-quality)): `em validate` now warns when a `### Scenario:` block's When names none of the slice's commands (`scenario-when-not-command`), its Then names no event or rejection (`scenario-then-not-outcome`), or a declared `INV-…` is cited by no scenario (`invariant-without-scenario`). The convention is new: scenarios cite the INV ids they exercise. The rules are advisory: they never block `--slice-ready` or `em engagement plan` unless `em validate --strict`. `--slice-ready --json` moves to schema `1.4` (additive `advisories[]`). Older bullet-format scenarios and Delta `##### Scenario:` blocks are checked too, so existing repos see a wave of new advisories on upgrade (toolshed 59, meridian 10; advisory only). A doc with no scenarios at all is never flagged | `human:` add INV citations (title or bullet) to existing scenarios; advisory only. The `--shape --waive-file` baseline is tracked in #290 |
| **`doc-names-unfed-event` / `doc-omits-fed-event`** (GH #294, [validation.md](validation.md#doc-model-consistency)): advisory warnings when a State View doc names a model event its view does not `from` (the toolshed gap), or a view's own `from` event never appears in its doc. Existing estates may gain these warnings; they are `advisory` (never gate `--slice-ready`; `--strict` promotes them), and `doc-names-unfed-event` also rolls into `em engagement plan` pre-flight doc-model drift. | No — resolve per finding, or waive (#290). |
| **`em slice index` rows for doc-less and continuation slices** (GH #275, [cli.md](cli.md#em-slice-index-file)): a slice with no `note` binding shows `—` in `Design doc` instead of a link to a file that does not exist, and a view-again continuation row shows `—` for `Reviewed by`, `Ratified by`, `Tracking`, `Implemented in` and `Conformed` (the parent's facts no longer repeat on it). So `em slice index --check` reports stale on every existing README with such a row | `human:` re-run `em slice index <model>.em` and commit the README (`em upgrade` step `slice-index-stale`, GH #290, regenerates it) |
| **The view region lists the union of `from` across `again` instances** (GH #280, [slice-doc-schema.md](slice-doc-schema.md#continuations)): a read model's generated `em-slice-view` region now says `built from events:` with the originating instance's events followed by every `view X again` instance's (each later event annotated `(via "<slice>")` with the slice that adds it), and each field's `from event` note resolves against all of them. Before, only the one instance's own `from` was listed, so a field fed by a later instance's event read `{{ }}` | `em upgrade` step `view-doc-sources-stale` (GH #290) runs `em slice sync` on every bound doc whose view region is stale; a ratified or shipped doc is listed and left alone (sync would move its `ratifiedHash`) — `em slice revise` it, then sync. Or run `em slice sync <model>.em` by hand (after `--check`). **`em slice sync --check` reports the existing view docs of any read model with an `again` instance as stale after upgrading** — expected; sync rewrites only the generated region, never authored text |
| **Alternative events: `event A \| B @Ctx` / `oneof { event … event … }`** (GH #278, [dsl.md](dsl.md#alternative-events--event-a--b-context)): one command that records one of several facts — including two on the same context — is now ONE slice instead of a command repeated in a column per event. The alternatives share one event-lane cell (`em render` draws one box with an *or* line), each is a full event, `model.edges` is unchanged, `em export` adds `event.alternativeGroup` (export schema **`1.19`**, additive — the same version as storylines), `em slice sync` writes one `**Records one of:**` event region and `em slice new --wire` seeds one scenario per alternative. New advisory warning **`command-repeated-across-slices`** on the old one-column-per-event shape (family `shape`) and new error `alternative-events-no-command`; the `grid-collision` message now points at the new form | `human:` collapse repeated-command slices into one slice with `event A \| B @Ctx`, then `em slice sync` (an `em upgrade` step `collapse-alternative-events` is tracked in #290). Consumers reading `schemaVersion` need no change |
| **Continuations without ceremony** (GH #287, [dsl.md](dsl.md#view--again), [timeline.md](timeline.md)): several `view X again` lines may share one continuation slice (stacked in the `api` cell); `view X again from "E" [shown on "Screen"]` written inside a command's own slice synthesizes a continuation column right after it (one column per host slice with its lines stacked; key `<slice-key>--again`, no doc, not in `em slice index`); a continuation slice may omit its name and is auto-named `"<View> View: <Event>"`. Nothing existing changes: a `view … again` that shares a slice with a command or a plain view used to be a `grid-collision` error, and a slice holding neither a `command` nor a view (an event-only webhook slice, a lone processor) is not lifted, so no model that validated before changes shape. In a reaction slice a line fed by an event the slice records is lifted and needs `shown on` (that shape collided before). A hand-written continuation stays as it is; `export` `continuationOf` / `alsoReads` are unchanged (no schema bump beyond **`1.19`**) | no action needed. Folding existing hand-written continuations into the new form is optional; an `em upgrade` step `fold-continuations` is tracked in #290 |
| **`storyline "Name" [source "url"] [after "Other"] { slice … }` blocks** (GH #277, [dsl.md](dsl.md#storylines)): a named chapter grouping slices — the main journey and its secondary stories. Slices keep their file-order timeline position and a slice outside any storyline stays legal, so no model needs to change. `em render` draws a labelled band above the slice headers and `em render --storyline <name>` draws one story alone (its own slices only — since 1.21.0 (GH #415) nothing from outside the storyline is drawn; 1.18.0–1.20.x drew dimmed stub columns for what it reads from outside). Once a model declares any storyline, **a slice outside every storyline is the new advisory warning `slice-outside-storyline`** ([validation.md](validation.md#storylines)). The optional `after "<storyline>"` clause composes a story's timeline (referenced → this) for `from`/`again`/the forward-only checks; `storyline-after-unknown`, `storyline-after-cycle` and `storyline-after-out-of-order` are errors. `em export` carries `slice.storyline` and `model.storylines[]` (export schema **`1.19`**, additive), `em query slices --storyline <name>` filters (query schema **`1.3`**, `slices` results gain `storyline`), and `em slice index` adds a Storyline column **only** for a model that declares storylines | no action needed. Consumers reading `schemaVersion` should accept export `1.19` and query `1.3`; add storylines when you want them, one `storyline` block at a time (the warning is advisory) |
| **One event recorded by two commands is one logical event** (GH #279, [dsl.md](dsl.md#one-event-recorded-by-several-commands), [validation.md](validation.md#shared-events)): declare the event again, bare, in the second slice — same name, same context. It no longer draws `duplicate-name`; a later declaration inherits the first's fields, tags and `public`, a differing one is the new error `shared-event-field-mismatch`, and a `view … from "Event"` draws an arrow from every recording site at or before it; every recording site now needs a reader at or after it (`event-unread`, per site). `em export` (schema **`1.19`**) sets `logicalRef` on each repeat to the first declaration's ref (additive; it was `null` for events before). Same name in a *different* context still warns `duplicate-name`. Consumers reading `schemaVersion` should accept export `1.19` | no action needed |
| **Release note: every 1.18.0 construct has an upgrade path** (GH #290, the 1.18.0 definition of done). The step ids, by change: | run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo |
| `view-doc-sources-stale` (GH #280, since 1.18.0; since 1.21.0 it also carries the generated `em-slice-story` line, GH #418): detect = `em slice sync --check` would change a bound doc's view region or story line; apply = run sync on those docs, one commit. Ratified or shipped docs are reported and left alone | mechanical (a signed doc is the human item `slice-doc-stale-signed`) |
| `slice-index-stale` (GH #275, since 1.18.0): detect = `em slice index --check` reports the README Slices table stale; apply = regenerate it, one commit. No README or no markers = not applicable | mechanical |
| `parking-lot-fragments` (GH #283, since 1.18.0): detect = a `.event-modeling.md` parking-lot bullet `- <text> (from slice <key>, deferred to v<n>)` whose `<text>` is a strict substring of exactly one of that slice doc's Open Questions items (what pre-1.18 `em slice defer` wrote); apply = rewrite it to the item's label (the bold title, else the whole item — what `defer` writes now) | mechanical |
| `em storyline suggest <model>.em` (GH #277, advisory): proposes `storyline` blocks — one per distinct slice `source "url"`, the remaining slices grouped by the `view … again` chains they feed — as a unified diff on stdout; never writes the model. Apply with `git apply` / `patch -p1` after review. Not an `em upgrade` step (choosing the main story needs judgment) — see [cli.md](cli.md#em-storyline-suggest-file) | human, assisted |
| `collapse-alternative-events` (GH #278, since 1.18.0, shipped): detect = adjacent slices that repeat ONE command (same text, no `note` beyond the first slice) and differ only in the recorded event on one context; apply = one slice recording `event A \| B @Ctx` (identical payloads) or `oneof { … }` (payloads or clauses differ). Lineage follows [slice-doc-schema.md § Lineage](slice-doc-schema.md#lineage-grammar-and-cardinality): the first slice's key is kept and its bound doc (cross-binding aware) gains `merged-from: <retired-key>@v<N>`; each later slice's doc moves to `archive/slices/<file>.md` (outside `slices/`, so it is not an orphan) with `superseded-by: <kept-doc>@v<N>` and a SUPERSEDED banner under its frontmatter; `em export` shows the back-link as `slice.doc.mergedFrom`. When an archived doc holds authored Scenarios, Invariants, Open Questions or Decisions, the dry-run and `--apply` output lists it with "fold these into <kept doc>". The kept doc's event region is synced; a SIGNED kept doc is left byte-identical (no `merged-from` either) and reported by the human items `slice-doc-stale-signed` and `lineage-backlink-missing` (`em slice revise <key>`, then `em slice sync`). Dry-run lists the before/after slice names. A run is skipped, never guessed, when a declaration sits between the slices or a later slice carries a `note` | mechanical, with a dry-run listing |
| `shared-event-now-legal` (GH #279, since 1.18.0, shipped): information only, a human item — listed when an event is recorded by more than one command and the repo is being upgraded from before 1.18.0 (a 1.18.0-stamped repo does not see it again); `duplicate-name` no longer fires and nothing needs to change | none |
| `fold-continuations` (GH #287, since 1.18.0, shipped, **opt-in**): detected and listed by every run (and as the human item `fold-continuations-opt-in`) but applied only by `em upgrade --apply --fold-continuations`. Default form: consecutive hand-named continuation slices that continue the SAME read model (and show the same `ui`s) are stacked into ONE continuation slice keeping the FIRST slice's name and key — several `view X again` lines in it — so `continuationOf`, the doc join and the kept key's index row are exact; the dropped keys are listed in the reason, and continuations of a different view are left alone. A signed origin doc whose generated `via` annotations go stale is named in the reason (`em slice revise <key>`, then `em slice sync`). `--to-sugar` (a further opt-in, implies `--fold-continuations`; without `--apply` it is a dry run listing exactly what would fold, the dropped keys and the index rows removed) instead moves them into the host command slice as `view X again … shown on "Screen"` lines: that **changes `continuationOf` and the doc join to the host (`<host>--again`) and removes the folded slices' index rows**. A host whose continuations span several views is REFUSED (left unfolded, reason "continuations of several views — fold by hand or keep the stacked slice") rather than re-joining another view's instance into the first view's, possibly signed, doc. Opt-in proposals print as `[~]` and are not counted in the "N step(s) applicable" summary | mechanical, opt-in |
| `em roster init` (GH #259, shipped): `em upgrade` lists the human item `roster-not-initialised` when slice docs carry `ratifiedBy` / `reviewedBy` names and no `ratifiers.yaml` exists above the model; run `em roster init <model>.em` yourself — signatures are a human decision, so `em upgrade` never writes the roster | human, assisted |
| `em validate --shape` and `--waive-file` (GH #281 / #286 / MIL-243 lints, #282, shipped): the text report of `em upgrade` (dry-run and `--apply`) ends with the `em validate --shape` table and the sentence on recording accepted shapes as `shape-accepted: <rule> <refs> — <reason>` bullets in the Decisions log; no waive file is generated — baseline an estate with `em validate <model>.em --shape --waive-file <path>` once you have decided which shapes to keep | mechanical baseline (opt-in) |
| Reshaping an existing model (GH #276, [storyline.md](storyline.md#reshaping-an-existing-model)): the "Reshaping an existing model" checklist, mirrored in the skill bundle's `methodology.md`, with the design skill's storyline review before slice-doc scaffolding; `em storyline suggest` (above) is the assisted first step | human, skill-driven |
| Schema bumps (export `1.19`, status `1.12`, query `1.3`, engagement plan `1.3`, slice-ready `1.4`, shape `1.0`, prd-triage `1.0`): consumers (portal, em-sdd-bridge, tracker-bridge) accept the new versions; the rows above carry each field | docs |

### Upgrading to 1.18.0

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-18-0` / `v1.18.0` on plugin repos), then in each consumer repo:

```bash
em upgrade <model>.em            # dry-run: lists every step below and the human items
em upgrade <model>.em --apply    # one git commit per step, then the final `Em version:` commit
```

The 1.18.0 steps, in order: `collapse-alternative-events`, `fold-continuations` (these two rewrite the `.em`; the second is opt-in: `--fold-continuations`, and `--to-sugar` for the host form), `view-doc-sources-stale`, `slice-index-stale`, `parking-lot-fragments`. Human items: `slice-doc-stale-signed`, `lineage-backlink-missing`, `fold-continuations-opt-in`, `shared-event-now-legal` (information only), `roster-not-initialised`. The report ends with `em validate --shape` so you see the advisory shape findings of the upgraded model. Then run `em storyline suggest <model>.em` if you want storylines, and review the result: the `.em` rewrites are text edits verified by recompiling, but the dry-run listing is the place to catch a grouping you disagree with. `--apply` recompiles the model after every step, so it may do MORE than the dry run reported: a fold can become possible only after a collapse, and the doc/index steps see the rewritten model. Treat the dry run as a lower bound and run `--apply` on a clean branch.

## 1.18.1

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em engagement new --pr-title`** (GH #334, [cli.md](cli.md#em-engagement-new-file-slug---slices-abc----context-c----downstream-of-ref---parallel-n---by-name---tracking-key---pr-title-template---force)): an engagement can carry a PR-title template (`{key}`, `{slice}`, `{sliceKey}`) so slice PRs pass a conventional-commit title lint. `em engagement plan --json` gains `prTitle` per slice and on the document (plan schema **`1.4`**, additive) and a `pr-title-fallback` pre-flight kind; `new` writes engagement file schema `1.2` only when `--pr-title` is given, else `1.1` | no action needed. Consumers reading `engagementPlanSchemaVersion` should accept `1.4` |
| **Behavior change:** `em slice review` now exits 1 on a doc with an unchecked `## Open Questions` item (GH #333, [cli.md](cli.md#em-slice-review-file-slice-key---by-name)); `--again` re-records an existing review | human: resolve or `em slice defer` the item, or add `--allow-open` to scripted review calls; docs already `reviewed` with open items are left as they are |
| `ci-block` regenerates the `api-check` job, but nothing generated its input `contracts/<model key>.tsp`, so every PR failed `em api check` until someone ran `em api generate` by hand (GH #331). New mechanical step `api-contract-missing`, committed on its own right after `ci-block`: it runs `em api generate` for each model whose `api-check` job has no contract. The dry run reports it even while `ci-block` is still pending (it looks at the workflow `ci-block` would write). A repo whose contract exists, or whose workflow has no `api-check` job, is untouched. Advisory in `--check` like every mechanical step. A model that cannot be generated (compile errors, unreadable) becomes the human item `api-contract-blocked` | `api-contract-missing` |
| **Behavior change:** `em discover triage-check` now rejects partially overlapping statement quotes (GH #329): two statements whose quotes share a character range in the normalised source, even when neither contains the other, fail rule 8. An existing triage record that passed fails only if it holds such a straddling quote; `rubricVersion` stays `1.0` | no; re-quote one of the two statements so the quotes are disjoint |
| **Behavior change:** `em validate --slice-ready`, `em engagement plan` and the MCP `slice_ready` tool no longer block on non-gate warnings (GH #332): `command-repeated-across-slices`, `timeline-entity-clustered`, `fields-completeness/view-field-no-source`, `open-issue`, `doc-model-*` and the like stay in `diagnostics` but do not flip `ready`. The gating warnings are listed in [cli.md](cli.md#em-validate-file) | no action needed. CI gates that were red on these go green |

### Upgrading to 1.18.1

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-18-1` / `v1.18.1` on plugin repos), then in each consumer repo:

```bash
em upgrade <model>.em            # dry-run: lists every step below and the human items
em upgrade <model>.em --apply    # one git commit per step, then the final `Em version:` commit
```

The 1.18.1 steps, in order: `api-contract-missing` (right after `ci-block`). Human items: `api-contract-blocked` (a model whose contract could not be generated: run `em validate <model>`, fix it, then `em api generate <model>`).

## 1.19.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`ratifiedHash` covers the authored text only** (GH #347, [slice-doc-schema.md](slice-doc-schema.md)): the text between generated region markers is outside the hash, so `em slice sync` rewrites a ratified or shipped doc's regions and keeps `ratifiedHash` and `ratifiedRef` (it prints a `note:` saying so). A hash recorded by 1.17.0–1.18.x (regions inside) or before 1.17.0 (whole body) whose body is intact is still read as intact by every reader (`--check-signed-bodies`, `--slice-ready`, `ratify --again`, `defer`, `ledger`), so nothing breaks before the upgrade. **Converse:** a hand edit *inside* a generated region of a signed doc is no longer reported by `--check-signed-bodies`, `--slice-ready` or `em ledger`; the signals that remain are `em slice sync --check` (recommended in CI, see [ci.md](ci.md)), the model's own validation and the model-version pin. **Pin em together:** once `em upgrade --apply`, `em slice sync` or `em slice defer` re-stamps a doc to the 1.19 scope, a 1.18.x build rejects that doc (`em validate --check-signed-bodies` exits 1, "edited after ratification"; `--slice-ready` reports not ready), so federated repos and CI jobs must move every em pin (dependency, plugin pin, mise) to 1.19.0 together, before the sweep | `ratified-hash-scope` (since 1.19.0) re-stamps each intact 1.17–1.18 or pre-1.17 hash with the current-scope hash of the same body; not a re-signing, `ratifiedRef` untouched. A doc whose body matches no scope is listed (`left alone: <keys>`) and left alone. `em slice sync` and `em slice defer` also re-stamp such a hash on first touch |
| **A ratified or shipped doc with stale generated regions no longer needs `em slice revise` and a re-ratification** (GH #347): for example the 1.18.0 sync output change | mechanical: `view-doc-sources-stale` now syncs signed docs, and so does `collapse-alternative-events` for the kept slice's doc. Left to `human:` `em slice sync <model>.em`: any other doc the collapse rewrite makes stale, every doc `fold-continuations` makes stale (it rewrites the `.em` and syncs no doc; its reason names them) and any signed doc stale in a non-view region (the item `slice-doc-stale-signed`, which now says "run `em slice sync`" rather than "revise first") |
| **New warning `slice-doc/generated-region-placeholder`** (GH #347, [validation.md](validation.md)): a ratified or shipped doc with an unresolved `{{ }}` inside a generated region (for example the GH #288 collection scenario stubs); one warning per region. It does not gate `--slice-ready` | no action needed. Fill the model gap and re-sync, or write the scenario in `## Scenarios` in the next version |
| **`fields-completeness/event-field-no-source` checks every command that records the event** (GH #344, [validation.md](validation.md#fields-completeness)): warnings disappear when another command recording the same event (a bare repeat in another slice) provides the field, and when ANY recording command of the event is fieldless. N per-repeat warnings collapse to one, at the first instance's line. The message reads `any of commands "A", "B"` and refs every recording command, so `--slice-ready` on a repeat slice can be gated by a diagnostic whose line sits in another slice. Generated `em-slice-event` regions now name a cross-slice source (`from command \`A\` (slice "Create")` instead of `{{ }}`), so `em slice sync --check` reports those regions stale | `human:` run `em slice sync <model>.em`. Since GH #347 sync rewrites a signed doc's regions and keeps its signature (no `em slice revise` first) |
| **The `em ci init` preset triggers `pull_request` on the files an upgrade PR touches** (GH #346, [ci.md](ci.md)): `.github/workflows/em-*.yml`, `**/.event-modeling.md`, `.claude/settings.json`, `**/ratifiers.yaml`, `**/system.yaml` and `**/contracts/**` join `**/*.em`, `**/slices/**` and `**/README.md`, so an `em upgrade --apply` PR runs the gates. The filter lives in the workflow header, outside the managed block | `ci-block` (and `em ci init`, which prints `pull_request paths filter updated to the 1.19.0 list`; `em ci init --check` reports the old list as drift) rewrites the filter when it is exactly the old three-entry list. A hand-edited filter is left alone and becomes the human item `ci-paths-hand-edited` (lists the missing entries); a workflow with its markers removed is untouched |
| **A view collection field traces through nested event element types** (GH #345, [dsl.md](dsl.md)): `T[] derived from "E"` no longer warns `view-field-no-source` for an element field declared on the element type of an array field of the named event (`optionValues: VariantOptionValue[]`); one level only, no path syntax | no action needed |
| **`em engagement new --storyline <name>`** (GH #348, [cli.md](cli.md)): a fourth selector, beside `--slices`, `--context` and `--downstream-of`, takes every slice of a declared storyline (case- and whitespace-insensitive; a continued storyline is one). A continuation declared in an earlier storyline pulls its originating unit in, with a stderr `note:` per continuation. `em query slices --storyline` now also collapses inner whitespace. Plan JSON unchanged | no action needed |
| Test-only: shared `gitInitQuiet` fixture helper (GH #338) | no action needed (nothing changes for a model repo) |
| **Release note: run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo** — one widened mechanical step (`ratified-hash-scope`, now also the 1.17→1.19 scope), `ci-block` also rewrites the CI path filter; update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-0` / `v1.19.0` (and mise) together. No schema bumps. | `em upgrade` |

### Upgrading to 1.19.0

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-0` / `v1.19.0` on plugin repos, and the mise pin), all together, then in each consumer repo:

```bash
em upgrade <model>.em            # dry-run: lists every step below and the human items
em upgrade <model>.em --apply    # one git commit per step, then the final `Em version:` commit
```

The 1.19.0 steps, in order: `ci-block` (now also rewrites the header's `pull_request.paths` when it is the exact old list) and `ratified-hash-scope` (now also re-stamps 1.17–1.18 hashes), plus `view-doc-sources-stale` and `collapse-alternative-events` syncing signed docs. Human items: `ci-paths-hand-edited`, `slice-doc-stale-signed` (now "run `em slice sync`"). Then run `em slice sync <model>.em` once to refresh generated `em-slice-event` regions, and consider `em slice sync --check` in CI (see [ci.md](ci.md)).

## 1.19.7

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em state set-conformance` and `em status` read every findings file at the report's revision** (GH #391, [cli.md](cli.md#em-state-set-conformance-revision-dir), [cli.md](cli.md#em-status-files), [model-versions.md](model-versions.md#shape)): both paired a report with its exact-stem sibling only, so a run that wrote `conformance/<date>-<slice>-findings.json` beside a `<date>-report.md` was warned about and certified anyway. They keep the exact twin when it exists and otherwise read every `conformance/<date>-*-findings.json` whose `revision` matches the report's own revision (its `Target repo: … @ <rev>` header line, bold and backticks optional; the caller's `<rev>` only when the report has no such line), merged; a refusal names each file and its ids. A malformed findings file sharing the report's date refuses like a malformed twin. The `warn: no findings JSON found beside …` migration path fires only when no file exists at the report's revision. The certified manifest's `findings` stays a string and lists several paths comma-separated. `status --json` shape unchanged (`unruledFindings` is a number where it was `null` for this case) | no action needed. Repos whose conform runs write per-slice findings files: an unruled finding in one of them now refuses `set-conformance` — rule it (`em conform-supersede --locus --by`) or pass `--partial` |
| **`em conform-supersede` refuses, naming the same-revision findings files, when none sits beside the report** (GH #391, [cli.md](cli.md#em-conform-supersede-file-report-path)): a ruling is written into one file by id, so the exact-stem pairing stays; where it used to print the banner-only warning with per-run files present at the report's revision, it now exits 1 and names them. Name the report to match its findings file, or pass the per-slice report. Banner-only path unchanged for a report with no findings file at its revision | no action needed |
| **`em slice mark-implemented` drops a stale `shippedRef:`** (GH #392, [cli.md](cli.md#em-slice-mark-implemented-file-slice-key-pr-url), [slice-doc-schema.md](slice-doc-schema.md)): a doc whose earlier version shipped with a `shippedRef` and whose current version was ratified `--no-ref` kept the old ref beside the new `shippedVersion`, so the record claimed version N shipped at version N-1's commit. The line is removed on the flip when the doc has no `ratifiedRef`; `shippedVersion`/`shippedOn`/`implementedIn` move as before; a doc with a `ratifiedRef` is unchanged. Readers already treat an absent `shippedRef` as a `--no-ref` ship | no action needed. A doc already carrying a stale `shippedRef` from an earlier `--no-ref` re-ship: delete the line by hand, or let the next `mark-implemented` remove it |
| **Docs: Codex plugin installation** (PR #373): README and [ai-workflow.md](ai-workflow.md) document registering the same marketplace and plugin bundle from Codex | no action needed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-7` / `v1.19.7` (and mise) together.** No `em upgrade` step, no schema bumps. | no action needed |

### Upgrading to 1.19.7

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-7` / `v1.19.7` on plugin repos, and the mise pin), all together. `em upgrade <model>.em` has no 1.19.7 step and only bumps the `Em version:` line. Where conform runs write per-slice findings files, re-run `em state set-conformance` (or `em status`) once: findings those runs recorded are now read.

## 1.19.6

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`model.edges` for a shared event read by a repeated view** (GH #328, [dsl.md](dsl.md#one-event-recorded-by-several-commands), [validation.md](validation.md#shared-events)): each recording site of a shared event now feeds the nearest instance of the reading view at or after it, so `view X again from "E"` draws arrows only from the sites of E recorded since the previous instance of X that also reads E; the back-span from earlier sites is gone. An `again` with no new site keeps its edges. The same edges feed `storyline-after-out-of-order` and `em engagement` ordering, so a `storyline-after-out-of-order` error caused only by the removed back-span goes away and engagement levelling may change. Derived data, no schema bump; no model in the examples or consumer repos declares a shared event today | no action needed |
| **`em slice conform` reads every findings file** (GH #385, [cli.md](cli.md#em-slice-conform-file-slice-key---at-rev), [process.md](process.md)): the gate (and the `em slice revise` advisory) now reads `conformance/<date>-<name>-findings.json` as well as `<date>-findings.json`, merges every file sharing the `--at` revision, names the files it read on refusal and on the certification line, and prints a note when no findings file matches `--at`. A repo whose findings files carried other names may now be refused where it certified before — that is the fix. `em state set-conformance` / `em status` paired report↔findings by sibling name only (aligned in 1.19.7, GH #391) | no action needed; rule the surfaced findings, or pass `--skip-findings-check` |
| **`derived` / `derived from "Event A"` on a `type` field used as a collection element** (GH #382, [dsl.md](dsl.md#derived-fields)): an element field the projection computes rather than copies (an audit stamp from event metadata, say) is marked on the `type` field itself and is then skipped by `view-field-no-source`; a traced form's names must be among the view's sources. Still a parse error on command, event and `ui` fields; no effect on a `type` field outside the collection-element case. `em export` carries the marker through the existing `derived` / `derivedFrom` keys, no schema change | no action needed — opt-in syntax |
| **Dependency patch** (GH #386): zod 4.4.3 to 4.6.7 (Dependabot alert 42, high) and fast-uri 3.1.3 to 3.1.9 (alert 43, medium), with qs, body-parser and `@hono/node-server` patch bumps from the same `npm audit fix`; `package-lock.json` only, `npm audit` clean. Behaviour unchanged | no action needed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-6` / `v1.19.6` (and mise) together.** No `em upgrade` step, no schema bumps. | no action needed |

### Upgrading to 1.19.6

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-6` / `v1.19.6` on plugin repos, and the mise pin), all together. `em upgrade <model>.em` has no 1.19.6 step and only bumps the `Em version:` line. Re-run `em slice conform` where findings files carry a name between the date and `-findings.json`: files that were silently skipped are now read.

## 1.19.5

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em upgrade`'s rewriting steps keep the comment above a moved line** (GH #374, [cli.md](cli.md#em-upgrade-file)): `fold-continuations` (both the stack form and `--to-sugar`) used to copy only each `view … again` line, dropping a `#` comment written directly above it with no word in the dry run; `collapse-alternative-events` lost a comment above a later slice's `ui` and silently refused to merge when one sat above its event. A contiguous run of `#` lines directly above an element now belongs to that element and travels with it — into the kept slice, the host, or above the merged `event A | B` line / its `oneof { … }` entry. A comment the rewrite cannot place (above a folded slice's `ui`, say) is named in the step's reason, dry run and apply alike, as dropped — move it by hand first. `.em` syntax, exports and validation unchanged | no action needed. A model already folded under 1.18.0–1.19.4 has lost those comments: recover them from git history |
| **`em validate --slice-ready` says why `ready` is false** (GH #377, [cli.md](cli.md#em-validate-file)): `ready` can be `false` with every named gate `true` — a gating warning such as `both-ends-of-a-flow/event-unread` on one of the slice's own elements, by design since GH #332 — and nothing named it. `--json` gains top-level `blockedBy` (the distinct codes that flipped `ready`, `[]` when ready; `validateSliceReadySchemaVersion` 1.4 → 1.5, additive), the text verdict reads `is NOT ready-to-implement — blocked by: <codes>`, the MCP `slice_ready` tool returns the same document. `ready` and the exit code unchanged. `reference/implement.md` §1, `docs/validation.md` and `docs/ci.md` now list which warnings never gate | no action needed. A script that matches the whole text verdict line needs the new suffix; a `.ready` CI job may print `.blockedBy` beside it |
| **`em engagement plan` no longer sees a to-do view's continuation as a cycle** (GH #378, [cli.md](cli.md#em-engagement-plan-file-slug---json)): a `view … again` instance reading an event recorded downstream of the view's own automation (the normal way a row drops) used to make plan refuse with `the engagement's dependency graph has a cycle`. Edges into `again` instances now leave the levelling graph like `loops-to` edges: a continuation has no doc or PR of its own and its inputs never order a build. Selection (`--downstream-of`, the components warning) still follows them. The cycle message now reads `(loops-to and again-continuation edges already excluded)`; plan JSON shape unchanged | no action needed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-5` / `v1.19.5` (and mise) together.** No `em upgrade` step; the only schema change is the additive `--slice-ready --json` 1.5. | no action needed |

### Upgrading to 1.19.5

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-5` / `v1.19.5` on plugin repos, and the mise pin), all together. `em upgrade <model>.em` has no 1.19.5 step and only bumps the `Em version:` line; nothing to run in consumer repos.

## 1.19.4

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em slice sync` retires a collection field's scenario stub once `## Scenarios` covers it** (GH #368, [slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections), [cli.md](cli.md#em-slice-sync-file-key)): a stub `em slice sync` writes under a `T[] derived from "E1", "E2"` field's table (GH #288) is dropped when an authored scenario covers that field and event — by the stub's own `<field> after <Event>` title (case, spacing and punctuation ignored) or by a Given naming the event with the field named anywhere in the block; the `Scenario stubs for` line goes when none is left. A fresh doc, and a doc that has written none of its stubs, render exactly as in 1.19.3. `em slice new --wire` unchanged | `human:` run `em slice sync <model>.em` (`--check` lists the docs whose regions are stale because they already hold the scenarios); the signature is kept (GH #347) and `slice-doc/generated-region-placeholder` clears for those docs. No action where no scenario has been written yet |
| **New warning `slice-doc/scenario-title-duplicate`** (GH #368, [validation.md](validation.md#duplicate-scenario-titles)): two or more `### Scenario:` blocks under one title in a bound doc's `## Scenarios` section. Counted on the authored text only (a stub in a generated region never counts). Not on the gating list | no action needed; merge the blocks or rename one where it fires |
| **Dependency patch** (GH #369): `ip-address` 10.7.3 to 10.7.4 (transitive, runtime, via `@modelcontextprotocol/sdk`), `package-lock.json` only; `npm audit` clean. MCP behaviour unchanged | no action needed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-4` / `v1.19.4` (and mise) together.** No `em upgrade` step, no schema bumps. | no action needed |

### Upgrading to 1.19.4

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-4` / `v1.19.4` on plugin repos, and the mise pin), all together, then in each consumer repo:

```bash
em slice sync <model>.em --check   # docs whose collection stubs are now covered by their own scenarios
em slice sync <model>.em           # rewrites them; signatures are kept (GH #347)
```

`em upgrade <model>.em` has no 1.19.4 step and only bumps the `Em version:` line. Models without a collection field (`T[] derived from …`) see no change.

## 1.19.3

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`both-ends-of-a-flow/view-unconsumed` no longer warns on an instance of a read model that a reaction reads anywhere in the model** (GH #365, [validation.md](validation.md#both-ends-of-a-flow)): a reaction (`processor` / `automation` / `saga` / `translation`) that reads a view by name now consumes every instance of that logical view, before or after its slice, so the continuations of an automation's to-do list (`view X again from "E"` drawn after the processor, as time-ordering requires) stop warning. A `ui` reader still consumes only the instance it shows; a continuation in a slice with no screen and no reaction anywhere still needs `shown on "Screen"`. Rendering unchanged | no action needed. Models with that shape lose the warnings; a `shown on` or duplicate-processor workaround added for them can be removed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-3` / `v1.19.3` (and mise) together.** No `em upgrade` step, no schema bumps. | no action needed |

### Upgrading to 1.19.3

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-3` / `v1.19.3` on plugin repos, and the mise pin), all together. `em upgrade <model>.em` has no 1.19.3 step and only bumps the `Em version:` line. Re-run `em validate` to see the continuation warnings gone.

## 1.19.2

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Repeat-slice `em-slice-event` regions reword the cross-slice source** (GH #362, [slice-doc-schema.md](slice-doc-schema.md#generated-regions-and-authored-sections)): a field this slice's command does not take but another recording command supplies now reads `not supplied by this command (from \`A\`, slice "Create")` instead of `from command \`A\` (slice "Create")`, so the cell is a statement about this slice rather than about the other command. Same-slice sources, `assigned` and `{{ }}` are unchanged. Only models with a repeated event whose commands supply different fields (GH #344) are affected; on those, `em slice sync --check` reports the region stale | `human:` run `em slice sync <model>.em`. Generated regions are outside the ratified hash since GH #347, so the signature is kept and no `em slice revise` is needed |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-2` / `v1.19.2` (and mise) together.** No `em upgrade` step, no schema bumps. | no action needed |

### Upgrading to 1.19.2

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-2` / `v1.19.2` on plugin repos, and the mise pin), all together, then in each consumer repo:

```bash
em slice sync <model>.em --check   # lists repeat-slice event regions whose label changed
em slice sync <model>.em           # rewrites them; signatures are kept (GH #347)
```

`em upgrade <model>.em` has no 1.19.2 step and only bumps the `Em version:` line. Models without a repeated event whose commands supply different fields see no change.

## 1.19.1

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em glossary --waive-file <path>`** (GH #355, [cli.md](cli.md#em-glossary-files), [ci.md](ci.md)): field names listed in the file (one per line as `<field> [reason]`: the first whitespace-separated token is the name, the rest a free reason; `#` comments) are excluded from `field-type-conflict`, reported as `waived` (text `N waived`, `--list-conflicts` lines, a top-level `waived` array in `--json` and the MCP `glossary` tool's new `waive_file` parameter, present only when a waiver file is given) and ignored by `--fail-on-conflicts`; `kind-conflict` is never waived and a missing file means no waivers. The `em ci init` glossary job now passes `--waive-file glossary-waivers.txt`: model-dir-relative for a single-model repo (`<model dir>/glossary-waivers.txt`), the repo-root file for a multi-model repo. The line is inside the managed block of `.github/workflows/em-ci.yml` | `ci-block` regenerates the glossary job (the managed block differs, so it is stale). Creating `glossary-waivers.txt` is optional and by hand; until it exists nothing is waived |
| **Dependency patch** (GH #357): `@modelcontextprotocol/sdk` 1.31.0 to 1.32.0 (4 runtime Dependabot alerts) and `vite` 8.3.2 to 8.3.5 via vitest (6 dev alerts); `package-lock.json` only, `npm audit` clean. MCP behaviour unchanged | no action needed |
| **Release note: run `em upgrade <model>.em` (dry-run, then `--apply`) in each consumer repo** — the only mechanical change is `ci-block` refreshing the glossary job; update the `@milehimikey/em` dependency and move the plugin pin to `em-1-19-1` / `v1.19.1` (and mise) together. No schema bumps (`glossarySchemaVersion` stays 1.1). | `em upgrade` |

### Upgrading to 1.19.1

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-19-1` / `v1.19.1` on plugin repos, and the mise pin), all together, then in each consumer repo:

```bash
em upgrade <model>.em            # dry-run: lists every step below and the human items
em upgrade <model>.em --apply    # one git commit per step, then the final `Em version:` commit
```

The 1.19.1 step: `ci-block` (regenerates the `glossary` job with `--waive-file`). No new human items. If `em glossary --fail-on-conflicts` fails on generic names that differ per bounded context, list them in `glossary-waivers.txt` (next to the model for a single-model repo, at the repo root for a multi-model one); see [ci.md](ci.md).

## 1.20.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`doc-names-unfed-event` honours `loops-to`** (GH #397, [validation.md](validation.md)): the rule no longer warns when a doc-named event reaches the view via a resolved `loops-to "<View>"` edge (on any instance of the logical view) — the same credit `model.edges` and `event-unread` always gave it. An unresolved or forward `loops-to` still warns | no action needed. A redundant `from` (or a carried warning) added just to appease the rule can be dropped |
| **New advisory shape lint `view-lookup-source`** (GH #398, [validation.md](validation.md#shape), [patterns.md](patterns.md)): flags a view's cross-context source that is itself another view's row-creating source — a likely column lookup rather than a row change. The generation rule lands beside it in the methodology, the design/discover skills and the slice template: *an event that creates a row carries what the row shows; a view reads another event only when it adds, changes or removes a row the view owns*. **An existing estate may see new warning lines in default `em validate` output** (the exit code never changes; never gates `--slice-ready`) | no action needed. Per warning: apply the rule (move the looked-up field onto the row-creating event — the decider already reads that state — and drop the source), or waive a genuine cross-context row change with one `view-lookup-source <slice-key>` waive-file line per slice key in the finding's refs plus the `shape-accepted:` Decisions-log bullet |
| **Path-based element sources** (GH #383, [dsl.md](dsl.md#derived-fields)): a view field — collection element or plain — may declare its source by path into the source event, `derived from values[].attributeValueId`, for renamed or flattened fields. The path must resolve on a named source event with a matching leaf type, `[]` markers are checked against real array-ness, and the quoted and path forms are mutually exclusive (parse error). The explicit path form leaf-type-checks; implicit same-name tracing stays name-only. The release's only new DSL construct; `em export` unchanged (schema stays 1.19) | no action needed — opt-in syntax |
| **Section-aware slice-doc rendering** (GH #402, [cli.md](cli.md#em-catalog-files)): `em catalog` slice pages and the live viewer's doc flyout render Given/When/Then scenario cards (strict `### Scenario:` grammar only — a block diagnostics would flag stays plain), anchored `INV-*` chips whose mentions link to the declaration in the doc's own Invariants/Delta section, styled field tables and a frontmatter badge row. Presentation only — no diagnostic, schema or `em export --json` change; zero new dependencies | no action needed |
| **`em export --doc-json`** (GH #401, [cli.md](cli.md#--doc-json-gh-401), [mcp.md](mcp.md#export_model)): a structured slice-doc export — per slice the frontmatter join plus parsed sections as data (fields per element and per alternative, invariants `{id, text, source}` with model-declared first and doc-label fallback, scenarios, error flows, open questions with deferral state) and a model-level invariant catalog. Own `DOC_EXPORT_SCHEMA_VERSION` `"1.0"`; the authored body stays out unless `--include-html`; plain `em export --json` byte-identical. `frontmatter` tracks the export schema (1.19) while the sections track the doc schema — consumers watch both | no action needed — new opt-in surface |
| **`em slice conform --preview`** (GH #400, [cli.md](cli.md#em-slice-conform---preview-gh-400)): pre-ship advisory conform — runs the same checks against a branch or revision before merge, waiving the shipped/`implementedIn` gates, and never writes `conformedVersion`/`conformedAt`/`conformedOn`. Ephemeral by default (`--json` supported); `--write-findings` persists a normal findings file that then deliberately participates in the findings gates (note: `conform-supersede` cannot rule on it — rule in the file, delete it, or author the sibling report). Certifying behavior and `in-sync = certified` unchanged | no action needed — opt-in flag |
| **Inline ratification** (GH #399, [process.md](process.md), [cli.md](cli.md#em-refs-files)): `docs/process.md` documents PR-approval-as-ratification as a sanctioned variant with a risk-tier table — inline allowed for internal slices; a separate doc-only ratification PR still required for public-contract-touching slices; engagements always separate (the stricter row wins). The implement skill carries the variant's guardrails; no ratify/mark-implemented behavior changes and no mode in which an agent self-ratifies. `em refs` gains the advisory `--check-order` (ratification-before-code classification; additive `orderResults` in `--json` only with the flag; never affects exit/`ok`) | no action needed — process option + opt-in flag |
| **`em watch --serve --storyline <name>`** (GH #309, [cli.md](cli.md#em-watch-file)): the live viewer gains a storyline filter — serve renders the full model plus a `storyline-<slug>.svg` sibling per declared storyline, the header shows a picker whenever storylines are declared, and Review mode steps through the chosen storyline's slices only. Also: re-rendered `em render --storyline` output now excludes stub columns from its `em-slices` step list (stubs still drawn, dimmed) | no action needed — opt-in flag; regenerate storyline SVGs on upgrade as usual |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-20-0` / `v1.20.0` (and mise) together.** No `em upgrade` step; export schema stays 1.19; the only new schema constant is the doc export's own `DOC_EXPORT_SCHEMA_VERSION` `"1.0"` | no action needed |

### Upgrading to 1.20.0

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-20-0` / `v1.20.0` on plugin repos, and the mise pin), all together. `em upgrade <model>.em` has no 1.20.0 step and only bumps the `Em version:` line. Re-run `em validate`: `doc-names-unfed-event` warnings backed by a `loops-to` disappear, and the new advisory `view-lookup-source` may surface lookup-shaped view sources — apply the generation rule or waive per [validation.md](validation.md#shape). Everything else is opt-in: the path source form, `--doc-json`, `conform --preview`, inline ratification, `refs --check-order` and the viewer's storyline filter.

## 1.25.0

Slate: GH #617. Every schema change below is additive. Each entry says what changed for a model
repo and whether `em upgrade` handles it. The entries are separate sections, not one table, so
that pull requests which each fill in one entry merge without conflicts.

### GH #611: the TypeSpec namespace is set in the model header

New model header clause, and export schema 1.23 → **1.24** ([dsl.md](dsl.md#model-namespace)). `model "Operations" namespace "OperationsApi"` sets the TypeSpec namespace `em api generate` writes, in place of the model name in PascalCase. Use it when the model name collides with another global TypeSpec declaration. `em api check`, the `--slice-ready` contract gate, the MCP tools and `em engagement plan` read it from the model, so there is no flag. The contract file name does not change. `em export` adds `model.namespace` (`null` with no clause). Additive.

No action needed: a model with no clause generates a byte-identical contract. **Readers of the export** that check `schemaVersion` for an exact match need `1.24`. **If you add or change the clause,** run `em api generate` and tell the teams that import the contract: their `using <Name>;` changes.

### GH #612: one interface per resource, opt-in

New model header clause, new view clause, three new `em validate` errors, and `em api surface` schema 1.2 → **1.3** ([dsl.md](dsl.md#one-interface-per-resource)). `model "Shop" api per-resource` makes `em api generate` emit one `interface <Context>` per resource, holding that resource's public commands and views together, in place of `interface Commands` and `interface Views`. Public events stay in `interface Events`. A command's resource is its own context. A view's resource is the context of its first source, or the context named by a new `resource <Context>` clause on the view. `em api surface --json` adds `context` and `resource` to every command and view, on every model. `em export` adds `model.api` and, on each element, `resource`, inside schema 1.24 (no second bump). `em api check --base` reports an op that moved to another interface as `breaking`. Additive.

No action needed: a model with no `api` clause generates a byte-identical contract. **Readers of `em api surface --json`** that check `apiSurfaceSchemaVersion` for an exact match need `1.3`. **`human:` if a view's name ends in a lowercase `resource` and one more word** (`view Shared resource pool`), that ending is now read as the clause and `em validate` reports `view-resource-unknown-context`: rename the view. **If you add the clause,** run `em api generate` and update every binding file that names an op through `Commands` or `Views` (`Shop.Commands.submitOrder` becomes `Shop.Orders.submitOrder`); fix any `api-resource-unresolved` or `api-resource-name-collision` error first.

### GH #595: `em validate` reads accepted findings

`em validate` reads accepted findings from the Decisions log ([validation.md](validation.md#accepted-findings)). A `- <date>: shape-accepted: <rule> <refs> — <reason>` bullet under `## Decisions log` in `.event-modeling.md` (also spelled `accepted:`) is now read by `em validate`, `--shape`, `--slice-ready`, the MCP `validate` and `slice_ready` tools and the `em engagement plan` pre-flight. A finding is accepted when the bullet names its rule code and every one of its refs is a listed ref or lies under a listed slice key. Only shape-family rules, and rules marked acceptable, can be accepted.

**A project that already has `shape-accepted:` bullets will see its output change:** an accepted finding is no longer printed as a warning or counted; it is listed in an `accepted (N, not counted):` block, `--shape` reports it under `accepted` and can be `clean`, and pre-flight no longer raises a `shape` finding for it. `--json` adds `accepted[]`, `acceptedNotes[]` and an `accepted` count: `validateSchemaVersion` **1.1**, `shapeSchemaVersion` **1.1**, `validateSliceReadySchemaVersion` **1.6**, all additive.

A bullet that does nothing is printed as a `note:` line on stderr and listed in `acceptedNotes`. `stale` means it covers no current finding: the finding was fixed, a slice was renamed, or the refs do not cover every ref of the finding. The other kinds are an unknown rule, a rule that cannot be accepted, and a bullet with no date, rule, refs or reason. Notes are not warnings and never change an exit code. A project with no state file or no such bullet sees the same text as before, and JSON that differs only by version strings and the new empty fields.

**Human**, only if a note appears: remove a stale bullet or correct its refs (copy `code` and `refs` from the finding in `em validate --shape --json`), and rewrite an unparseable one in the documented form. A consumer that reads warnings out of `diagnostics` should also read `accepted` if it wants them. `em upgrade` changes nothing; its Shape section reads the log too.

### GH #591: `view-no-source` blocks `--slice-ready`

`view-no-source` now blocks `em validate --slice-ready` ([validation.md](validation.md#slice-readiness)). A view with no source event (no `from`, in a slice with no event) makes its slice not ready: `ready` is `false` and `blockedBy` names `view-no-source`, in the CLI, the MCP `slice_ready` tool and `em engagement plan`. `both-ends-of-a-flow/event-unread` already blocked. Both are still warnings in plain `em validate`, so its exit code does not change. Both can now be accepted in the Decisions log ([validation.md](validation.md#accepted-findings)), and an accepted finding does not block. The JSON has the same shape: `validateSliceReadySchemaVersion` stays **1.6**.

**Human**, only if a slice that was ready now reports `blocked by: view-no-source`: give the view its source (`view X from "Event"`, or put it in a slice with the event). If the view really is fed from outside the model, record it under `## Decisions log` in `.event-modeling.md`: `- <date>: accepted: view-no-source <slice-key> — <reason>`. The same bullet form with `both-ends-of-a-flow/event-unread` and the event's ref un-blocks a slice whose event only another system reads. `em upgrade` changes nothing.

### GH #590: shape lint: a write with no read slice to its right

Two new advisory shape lints ([validation.md](validation.md#shape)). `write-far-from-read` fires on a State Change slice whose nearest reader, in its own storyline, sits more than 2 slices to its right, and reports the distance and the reading slice. `again-batches-writes` fires on a `view … again` instance that reads events from 3 or more separate writes. Both are warnings in the `shape` family: they appear in `em validate`, `em validate --shape`, the Shape section of `em upgrade` and the `em engagement plan` pre-flight, and never gate or change an exit code. `public` events, events consumed by `loops-to`, writes read only from another storyline, and writes inside a run `timeline-entity-clustered` already reports are skipped. **An existing estate may see new warning lines.**

**Human:** for each finding, place the view the event lands in straight after the write (`view X again from "Event"`) and keep a batch continuation only for a secondary view, or accept it with a `shape-accepted: <rule> <refs> — <reason>` bullet. `em upgrade` lists the findings in its Shape section; it does not rewrite the model.

### GH #589: `updates from` links are drawn

Not merged yet. The pull request for GH #589 replaces this line.

### GH #596: one command that records two events in one lane

Not merged yet. The pull request for GH #596 replaces this line.

### GH #615: `em ci init --for-repo` for a code repository

Not merged yet. The pull request for GH #615 replaces this line.

### GH #616: the conformance workflow checks out every code repository

The generated conformance workflow checks out the model's code repositories ([ci.md](ci.md#when-the-models-code-is-in-other-repositories)). When `system.yaml` declares `repos:` and the model has a `code-map.yaml`, the `conform` job of `.github/workflows/em-conform.yml` gains one `actions/checkout` step per repository the code map resolves to (not `self`, not a repository marked `deferred: true`), into `.em/repos/<repo id>`, and a step that writes `.em/repos.local.yaml` so every `em` command of the conform phase finds them. Each checkout reads with `${{ secrets.EM_REPOS_TOKEN || github.token }}`. A `remote` that is not on github.com gets a commented placeholder in the job and a warning from `em ci init`, never a guessed repository. The steps are inside the managed block, so `em ci init --check` reports `stale` when `repos:` or the code map changes the set. `em ci init` now compiles such a model and refuses when it has errors.

`ci-block` regenerates the block, and `em ci init` does the same; checkouts you added by hand inside the markers are replaced by the generated ones. **If any code repository is private,** create a fine-grained personal access token with **Contents: Read-only** on the code repositories and save it as the Actions secret `EM_REPOS_TOKEN` in the model's repository; public repositories need nothing. An organisation can swap in a GitHub App token by hand ([ci.md](ci.md#the-token-that-reads-the-code-repositories)). **For a repository that is not on GitHub,** replace the placeholder with your own clone step. Both hand edits need the `GENERATED:em-conform` marker lines removed, or the next `em upgrade` restores the generated steps. No action for a project with no `repos:` or a model with no code map: its workflow is byte-identical.

### GH #614: warning: a reaction placed apart from the command it issues

New warning `code-map-reaction-apart` ([validation.md](validation.md#code-map)). A reaction is placed with the view it reads, and its command with the events its slice records. When a `code-map.yaml` routes those to different repositories the slice is two work units, and `em validate` now says so at the reaction, naming both places. It is a warning, so exit codes do not change, and a model with no code map never sees it. Placement itself is unchanged, and two roots in one repository are not reported.

**Human:** for each warning, decide where the reaction runs and add its ref under `elements:` in `code-map.yaml`, naming that place. Naming the place it already has is a valid answer and silences the warning. `em upgrade` does not handle it.

## 1.24.0

Theme: **multi-repository support.** A model's code can live in other repositories than the
model, and in more than one. Start with [multi-repo.md](multi-repo.md). A project whose model and
code share one repository has nothing to do: every change below is additive, and with no
`code-map.yaml` and no `repos:` the plan, brief, Ledger and export are what they were, apart from
schema version strings.

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em validate` warns when a persona has no entry under `personas:`** (GH #613, [validation.md](validation.md#code-map)): new warning `code-map-persona-unmapped`. When a `code-map.yaml` has a `personas:` section and a persona used by a `ui` is not in it, that persona's `ui` elements fall to the default place, and `em validate` now says so, once per persona, with the count and the place. A warning: the exit code is unchanged | **Human:** add the persona under `personas:`, naming the default place if that is where its screens belong. An entry settles it whichever place it names. Nothing appears for a model with no code map, or a map with no `personas:` section |
| **A code map's `model:` is matched by its exact name** (GH #618): on a case-insensitive file system (macOS, Windows) a map naming `Shop.em` beside `shop.em` was read as another model's map and ignored. It is `code-map-invalid` there now, as it was on Linux | no action needed, unless `em validate` now reports it: spell `model:` as the file is named |
| **`em slice defer` refuses to rewrite an Open Question that was unchecked at sign-off** (GH #607, [cli.md](cli.md#em-slice-defer-file-slice-key-question)): that item is inside `ratifiedHash`, so deferring it would change what was signed. The command reported "a bug in em"; it now says why and names the way to reopen the doc (`em slice revise … --withdraw`, defer, ratify again; on a shipped doc `em slice revise` opens the next version). A question raised after sign-off is appended outside the hash, as before | no action needed. Nothing that worked before is refused |
| **`em slice defer --from-issue` finds the clause in a storyline model file** (GH #608): for a slice declared in an included storyline file the `issue` clause is found and removed in that file. It was looked for in the root model and not found | no action needed. A deferral written by hand as a workaround can stay |
| **`em conform-supersede` keeps fields beyond the findings schema** (GH #606, [cli.md](cli.md#em-conform-findings-check-path---json)): a findings file may carry fields the schema does not name, on the document or on a finding. `em conform-findings check` accepted them and a ruling dropped them; they are now carried through the rewrite, keys sorted as before. `findingsSchemaVersion` stays `1.0` | no action needed. A file with no extra field is written byte for byte as before. Fields already dropped by an earlier ruling are not restored |
| **A repository built later: `deferred: true` on a `repos:` entry** (GH #587, [multi-repo.md](multi-repo.md#a-repository-built-later)): `system.yaml` may mark a repository as not being built yet. A work unit placed there is planned as `deferred`: it has no brief and no Ledger record, nothing waits for it, and its slice closes with the units that were built. `em slice mark-implemented` writes the record per repository (`implementedIn: <repo>=<url>`), `em query slices` shows `unitsOutstanding` on a slice with a unit still to build, conformance compares only the built repositories, and `em repos check` does not fail on a deferred repository with no checkout. Once the mark is removed, a later engagement plans the unit as still to build and `em slice mark-implemented --unit <repo>` adds it to the shipped record. A slice that ships with a deferred unit carries a new frontmatter key, `unitsDeferred: <repo>,…`, and that key alone decides that a unit is still to build: a repository the code map gains after a slice shipped changes nothing. New keys: `deferred` on a plan unit, on a brief sibling and on a `repos check` entry (with a `summary.deferred` count); `unitsOutstanding` on a `query slices` result; pre-flight kind `unit-waits-on-deferred`. All are absent when nothing is deferred, and sit in schema versions that are new in this release (manifest 2.1, plan 1.7, brief 1.1, query 1.4, repos check 1.0) | no action needed. A project with no code map is untouched, and nothing above appears until a manifest says `deferred: true`. One thing changes for any slice with per-unit Ledger records: `em engagement plan` and `status` derive its state from the units the code map and the manifest give it today, so a record for a repository that was dropped or deferred no longer holds it back before the next `em engagement set`. An `em` older than 1.24.0 refuses a 2.1 manifest either way |
| **A bare `view X again` no longer draws `view-no-source`** (GH #597, [validation.md](validation.md#both-ends-of-a-flow)): `view X again` with no `from`, in a slice with a `ui` and no event, says a later screen reads a view that is already fed. It warned "has no source event" although another instance of the view has sources. It is quiet now; a view with no source on any instance still warns | no action needed. If you hung a second screen on a later instance to avoid the warning, you can move it back |
| **A `$` in a slice doc no longer corrupts the rendered SVG** (GH #588): a doc with `$` before markup, such as a regex ending in `$` inside inline code, made `em render` and `em watch --serve` write an SVG that did not parse | no action needed. Re-render |
| **`em system` discovery skips storyline model files** (GH #593): with no `system.yaml`, a `<storyline>/<storyline>.em` file written by `em storyline split` was discovered as a model of its own and `em system` failed. It is now read as part of its root model | no action needed. A `system.yaml` written only to work round this can stay |
| **Field-proof findings in the unit brief, the Ledger and the plan** (GH #598, from the field proof #550). A slice with any unit past `planned` is at least `building` (it read `planned` with one unit merged), and `em engagement set --unit` prints how many units are merged. A work unit's brief gains `unit.types` (the declared types and enum members the slice's fields name) and `unit.scenarios` (`mine` / `others`: which scenarios name an element the unit builds), and lists each binding ref once. `em engagement foundation` takes `--repo <id>` to check only the events owed to one repository. The text plan ends with a `startable now:` line for a model with a code map. Validator check 6 in a code repository verifies the `Em-Unit:` line | no action needed. Every item applies only to a model with a code map; a brief, a plan and a Ledger with no code map are unchanged. The brief keys are new in brief schema `1.1`, itself new in this release |
| **`doc-names-unfed-event` skips a sentence that denies the read** (GH #594, [validation.md](validation.md#doc-model-consistency)): a view doc that names an event to say the view does not read it ("`Order Cancelled` is not read by this view") no longer draws the warning. The check is per sentence, so a real claim in the next sentence still does | no action needed. A warning you could not clear without deleting the statement goes away |
| **A view's generated field table marks an optional field** (GH #585): `em slice sync` writes `; optional` in the Source / Notes cell of a view field declared `name?: type`, as the event table already did. The generated region is outside the ratified hash, so no signature moves | run `em slice sync <model>.em` once if a view in the model has an optional field: `em slice sync --check` reports those docs as stale until you do |
| **`em render --map` writes a static storyline site** (GH #582, [cli.md](cli.md#em-render-file)): beside `storylines/map.html` and each storyline's `.svg`, `--map` now writes one `<kebab-slug>.html` per storyline — the `em watch --serve` viewer with that storyline's diagram and slice docs baked in. A click anywhere in a canvas frame opens that storyline's page in the same tab (it used to open the bare SVG in a new tab, from the ↗ only); there a slice click opens its doc. No server, nothing fetched: the folder works from disk or any static host. The full timeline is written only under the new `--full-model` (`_full-model.html`). `em catalog` now finds slice docs kept in a storyline's own folder (GH #421 layout) instead of reporting "No slice doc found", and the "note file not found" warning looks there too | no action needed. A repo that commits `storylines/` gains the `.html` pages on its next `em render --map`: commit them with the SVGs. A storyline whose page would be named like the canvas file is refused; pick another canvas name with `-o` |
| **One em pin, in the model's repository** (GH #546, [ci.md](ci.md#a-code-repository-run-em-at-the-models-pin)): a command that names a model file now runs at the version the **model's** repository pins (the nearest `.em-version` at or above the model, inside its repository), from any working directory, in preference to a `.em-version` above the working directory. So a code repository's job that checks the model's repository out and runs `npx @milehimikey/em … <model>.em` needs no version of its own. `em repos check` names the pin in force and reports each code repository that fixes one itself (`.em-version`, `package.json`, a workflow); `--exit-code` fails on any | no action needed for a repository that holds its own model: the pin beside or above the model is the one found either way. **If a code repository has an em version of its own, remove it.** **Behaviour change:** with two `.em-version` files in one tree, a command naming a model now follows the one nearest the model, not the one nearest the working directory |
| **Validator check 5 in a code repository with no model** (GH #545): the check "no diff under `slices/**`, `*.em`, `constitution.md`, `engagements/`" is reported `N/A: no model in this repository` there, never `PASS`. An `N/A` neither passes nor fails `OVERALL`, and the `OVERALL` line lists it | `skill-bundle` (`.claude/agents/`) / the plugin pin |
| **Join key on every unit pull request** (GH #544, [harness.md](harness.md#the-join-key-finding-a-slices-pull-requests)): each work unit's PR uses the branch `impl/<slice-key>` (the same name in every repository the slice touches) and carries the body line `Em-Unit: <modelKey>:<sliceKey>@<repo>`, both from the plan's `units[]`. The implementer agent writes the line, the validator checks it (check 9). New page `docs/harness.md`: what `em` publishes, what an external harness owns (claims, retries, seeing a merge) | `skill-bundle` / the plugin pin. No action for a model with no code map |
| **A slice's closing step** (GH #543, [external-implementers.md](external-implementers.md#when-the-code-is-in-another-repository)): for a slice built as work units, each unit's implementer hands back its binding entries in the PR description and commits no bindings file. Once every unit has merged, one step in the model's repository writes `conformance/bindings/<key>.yaml` (`"1.1"`) from them, verifies it, runs `em slice mark-implemented … --unit <repo>` per unit, and opens a PR. Stated in the engagement skill (§9), the implement reference (§12), the implementer and validator agents, and the external-implementer recipe | `skill-bundle` / the plugin pin. A slice built as one unit in the model's own repository still commits its bindings file in its own PR |
| **Slice isolation restated per work unit** (GH #542): for a unit, "nothing outside this slice's package" is "nothing outside this unit's place" — the repository and roots the code map gives its elements. Another repository is always outside, the slice's sibling units included. Stated in the implement reference (§12), the implementer and reviewer agents, and each unit's brief | `skill-bundle` / the plugin pin. Unchanged for a slice built as one unit |
| **Agents take a work unit** (GH #541): `em-implementer`, `em-validator`, `em-reviewer` and `em-critic` each gain a "Work unit" section for a prompt naming `<slice-key>@<repo>`: the model's repository is elsewhere and read-only, the unit builds only its own elements, and tests, coverage and review are judged for those. The implement reference gains §12. A prompt naming a slice reads as before | `skill-bundle` (vendored bundle and `.claude/agents/`) / the plugin pin |
| **Engagement skill: one worktree and one implementer per work unit** (GH #540): when `em engagement plan --json` carries `units`, the lead cuts each worktree in the unit's own repository, records each unit with `em engagement set --unit`, dispatches one implementer per unit with that unit's brief, and cross-links a slice's pull requests. It checks `em repos check` first and never clones a repository. Sections 1 to 8 are unchanged for a model with no code map | `skill-bundle` (vendored) / the plugin pin |
| **`em slice mark-implemented --unit <repo>`** (GH #539, [cli.md](cli.md#--unit-repo-a-slice-shipped-as-several-pull-requests)): a slice whose code is in more than one repository records one pull request per work unit, and the doc flips to `implemented` only when every unit has one. `implementedIn:` then holds `<repo>=<url>` pairs in repo-id order. A URL without `--unit` is refused for such a slice | no action needed. A slice with one unit, and every slice of a model with no code map, is recorded exactly as before. **Readers of `implementedIn:`** that expect a single URL should accept the pair list for multi-repository slices |
| **`em engagement brief` emits one brief per work unit** (GH #538, [cli.md](cli.md#em-engagement-brief-file-slug---slice-key---inline-context---json)): for a model with a `code-map.yaml`, each brief covers one slice × repository — its own elements and place, the slice's other units as read-only context, the PR-body marker, and binding entries to hand back instead of a bindings file to commit. `--unit <repo>` narrows to one repo. `engagementBriefSchemaVersion` 1.0 → **1.1** (`slices[].unit`) | no action needed. Without a code map the brief is the same text and the JSON differs only in the version string. **Ticket pipelines** that paste one brief per slice get one per unit once a model has a code map |
| **The Ledger records each work unit** (GH #537, [engagement-schema.md](engagement-schema.md#units-a-slice-in-more-than-one-repository-schema-14)): a slice whose code is in more than one repository carries `units: [{repo, state, branch, base, pr}]` on its entry, written by `em engagement set … --unit <repo>`, and its own state is derived from them (`merged` only when all are). `engagementSchemaVersion` 1.3 → **1.4**, written only once a unit is recorded; `engagementStatusSchemaVersion` 1.1 → **1.2** (`slices[].units`); the plan's `units[]` nodes gain `state` and `pr` | no action needed. A one-unit slice keeps its one-line entry and an engagement file with no multi-repository slice is never rewritten. An `em` older than 1.24.0 refuses a `"1.4"` file |
| **`em engagement plan` publishes the unit graph** (GH #536, [cli.md](cli.md#em-engagement-plan-file-slug---json)): for a model with a `code-map.yaml`, `--json` adds `units` — one work unit per slice × repository (`id` `<sliceKey>@<repo>`) and one closing step per slice (`close:<sliceKey>`, in the model's repository), each with `partOf`, `dependsOn`, `repo`, `roots`, `elements`, `branch`, `prTitle` and the PR-body `marker`. A new pre-flight kind `element-unplaced`. `engagementPlanSchemaVersion` 1.6 → **1.7**, additive | no action needed. Without a code map the plan has no `units` key and differs only in the version string. **Harness authors:** read `units` when present; when absent, each `slices[]` entry is one unit, as before |
| **Conform skill: walk each place** (GH #535): the conform skill and its reference now ask where the model's code lives first (`places` in `em query slices --json`, `em repos check`), walk each place of each in-scope slice, write `repo:` on bindings, and record one revision per repository. They assume the model's own repository only when the model has no code map | `skill-bundle` (vendored) / the plugin pin. No action for a model with no code map: the flow reads as before |
| **`em conform-scope`, `em freshness`, `em status` compare each repository** (GH #533, [cli.md](cli.md#em-conform-scope-file)): for a model whose code is in several repositories, each is diffed at the revision recorded for it. `em conform-scope` writes paths as `<repo>:<path>` and adds `repos` (per-repo revision, changed and unmapped paths, `error`); `em freshness` / `em status` report totals plus `repos` (`freshnessSchemaVersion` 1.2 → **1.3**, `statusSchemaVersion` 1.13 → **1.14**, additive). A repository with no checkout is reported in its entry and never fetched. `--repo` is optional on `em conform-scope` (default: the model's own repository) and repeatable as `<id>=<path>` on all three | no action needed. A single-repository model gets the same output apart from the two version strings; `--repo <path>` keeps its meaning |
| **One conformance revision per repository** (GH #534, [cli.md](cli.md#one-revision-per-repository)): for code in several repositories, the revision slot of `Last conformance:`, `Certified:`, a slice doc's `conformedAt:`, a findings file and a report's `Target repo:` line holds `<repo id>=<rev>,…` (no spaces, repo-id order) in place of one revision. `em state set-conformance`, `em slice conform --at` and `em conform-supersede --as-of` refuse a malformed or unsorted one. `em state read` adds `revisions` beside `revision` only for such a value. `shippedRef:` / `ratifiedRef:` stay single commits of the model's repository | no action needed. A plain revision reads and writes exactly as before, and no file is rewritten |
| **`em conform bindings check` resolves each binding in its own repo** (GH #532, [cli.md](cli.md#em-conform-bindings-check-file---repo-path)): with a code map, a `repo:` in a bindings file, or `--repo <id>=<path>`, each bound file is looked for in the checkout of its repo, found through `--repo <id>=<path>`, `.em/repos.local.yaml` or a sibling directory. A repo with no checkout fails its bindings with that reason and is never fetched. `--repo` is now optional and repeatable; without it the target is the model's own repository. `bindingsCheckSchemaVersion` 1.0 → **1.1** (additive: `repo`, `repoResolved` per element and site, only on a check across repositories) | no action needed. A project with no code map and no `repo:` gets the same report as before; its `--json` differs only in the version string. A CI job that passes `--repo <path>` keeps working |
| **Bindings manifest 1.1: optional `repo:`** (GH #531, [bindings.md](bindings.md)): each element binding, and each invariant's `enforcedIn` / `testedIn`, may name the repo id its `file` is relative to (`repos:` in `system.yaml`, or `self`). A file declares `bindingsSchemaVersion: "1.1"` to use it. Additive: a `"1.0"` file, and a `"1.1"` file with no `repo:`, read exactly as before | no action needed. No existing file needs rewriting. Move the `em` pin to 1.24.0 before writing a `"1.1"` file: an older `em` refuses that version |
| **Generated CI workflow: the `pull_request` paths filter lists `**/code-map.yaml`** ([ci.md](ci.md)): `em validate` checks a model's code map, so a PR that only edits one now runs the gates | `ci-block` (and `em ci init`) rewrites the filter when it is exactly a list an earlier `em` generated. A hand-edited filter is left alone and becomes the human item `ci-paths-hand-edited` |
| **`Code roots:` is the default place of a code map** (GH #530, [code-map-schema.md](code-map-schema.md#routing)): when a model's `code-map.yaml` has no `default:`, the state file's `- **Code roots:**` bullet is the default, each root a place in `self` (`placedBy: "code-roots"` in the export). The bullet's own meaning and format are unchanged, and `em system scope`'s `code-spans-seam` reads it as before | no action needed. With no `code-map.yaml` the bullet is read exactly as in 1.23.1 and nothing new is published. A model that adds a code map can leave `default:` out and keep its existing `Code roots:` |
| **Export schema 1.22 → 1.23, query schema 1.3 → 1.4: derived places** (GH #529, [cli.md](cli.md#em-export-file)): for a model with a `code-map.yaml`, `em export` adds `places` on the model, on each slice and on each element (`{ repo, root }[]`), and `placedBy` on each element; `em query slices` results add `places`, and the verb accepts `--repo <id>`. Additive. For a model with **no** code map the new keys are absent (not `null`), so its export and query output are byte-identical to 1.23.1 apart from the version strings | no action needed. **Readers of the export** that check `schemaVersion` for an exact match need `1.23`; the companion packages are checked at release. A reader that wants places tests for the key rather than expecting `null` |
| **`em repos check` and the per-machine repo mapping** (GH #528, [cli.md](cli.md#em-repos-check-target)): a new command reports `self` and every repo id under `repos:` in `system.yaml` as resolved, missing or not a git repo on this machine (`--json`: `reposCheckSchemaVersion` 1.0). A repo id resolves through `--repo <id>=<path>`, then the uncommitted `.em/repos.local.yaml` (`repos: {<id>: <path>}`), then a sibling directory named after the id. `em` never clones, pulls or pushes | no action needed; a new command, and nothing reads `.em/repos.local.yaml` unless it exists. **If you create the file,** add `.em/*.local.yaml` to the model repository's `.gitignore`; `em repos check` warns when it is not ignored |
| **`code-map.yaml`: where a model's code lives** (GH #527, [code-map-schema.md](code-map-schema.md)): an optional file beside the model, `codeMapSchemaVersion: "1.0"`, that routes the model's elements to places (a repo id plus a root): a `default`, `personas`, `contexts`, and per-element `elements` overrides. Repo ids come from `repos:` in `system.yaml`; `self` is the model's own repository. `em validate` gains six error rules, `code-map-invalid`, `code-map-unknown-repo`, `code-map-unknown-persona`, `code-map-unknown-context`, `code-map-unknown-element` and `code-map-element-unplaced` ([validation.md](validation.md#code-map)) | no action needed. A model with no `code-map.yaml` raises none of the new rules and is otherwise unchanged. Nothing writes the file; author it by hand when a model's code leaves its repository |
| **`system.yaml` schema 2.1: optional `repos:`** (GH #526, [cli.md](cli.md#the-manifest-schema-20)): a manifest may list the repositories the system's code lives in, `repos: {<id>: {remote: <url>}}`, and declares `systemSchemaVersion: "2.1"` to do so. `self` is reserved for the model's own repository and is never declared. Additive: a 2.0 manifest reads exactly as before, `em` still writes 2.0, and `em system` output is unchanged | no action needed. Nothing migrates a manifest to 2.1; set the version by hand when you add `repos:`. **Before you do,** move every `em` that reads the manifest to 1.24.0: an older `em` refuses `"2.1"` as an unsupported version |
| **`em conform-scope` places changed files through the bindings manifest** (GH #523, [cli.md](cli.md#em-conform-scope-file)): `em slice mark-implemented` writes a PR URL into `implementedIn:`, and a URL never matched a changed path, so diff-scoped `candidateSlices` was empty and `em status` / `em freshness` reported 0 slice-PRs behind HEAD for every project that followed the documented flow. A changed file is now also placed in the slice whose `conformance/bindings/<slice-key>.yaml` names it. `candidateSlices[].matchedBy` gains the value `"bindings"`; a slice matched by a path in `implementedIn:` still reports `"implementedIn"`. The JSON shape is otherwise unchanged | no action needed. A project with bindings manifests will see a non-zero slice-PR count and non-empty diff-scoped candidates where it saw none. A slice with a PR link and no manifest is still not placed: its first scoped conform walk backfills the manifest. **Readers of `em conform-scope` JSON** that switch on `matchedBy` need a case for `"bindings"` |
| **`.em-version`: a per-project pin em reads itself** (GH #223, [ai-workflow.md](ai-workflow.md#pinning-the-cli-to-the-same-version)): a one-line `.em-version` file next to the model, or anywhere above the directory `em` is run from, pins the CLI. An `em` of another version re-runs the command as `npx -y @milehimikey/em@<pinned>` with the same arguments and exit code, so it holds on any machine with `em` and `npx`, with or without mise. `em upgrade` is never re-run that way. `EM_SKIP_VERSION_PIN=1` turns it off. A repo without the file is unchanged. Adopting it is optional, and a repo may carry it beside a mise pin | `em-version-pin` (since 1.24.0) rewrites the version in an existing `.em-version` inside the repo, in its own commit, right after `mise-pin`. It never creates the file |
| **`em skill check` reads the `.em-version` pin** ([cli.md](cli.md#em-skill-check-path)): new finding `em-version-pin-mismatch` when the file disagrees with the plugin pin (or, with no plugin, the installed em), exit 1. The mise pin is held to the same version, so two pin files that disagree cannot both pass. `skillCheckSchemaVersion` 1.2 → **1.3** (additive: `emVersionPin`, `emVersionFile` on every finding, `null` unless that code) | no action needed. Fix a reported mismatch by running `em upgrade <model>.em --apply` |

### Upgrading to 1.24.0

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-24-0` / `v1.24.0` on plugin
repos, the mise pin and any `.em-version`), all together, then `em upgrade <model>.em` and
`em upgrade <model>.em --apply`. The 1.24.0 steps are `plugin-pin`, `mise-pin`, `em-version-pin`,
`skill-bundle` (the conform, engagement and implement skills and the four agents changed) and
`ci-block` (the paths filter gains `**/code-map.yaml`).

**A project whose model and code share one repository is done at that point.** Everything else
in this release is reached by adding a `repos:` list to `system.yaml` and a `code-map.yaml`
beside a model, which nothing does for you: see [multi-repo.md](multi-repo.md).

**Before the first file that uses a new schema is committed, move every `em` that reads it.** An
`em` older than 1.24.0 refuses `systemSchemaVersion: "2.1"`, `bindingsSchemaVersion: "1.1"` and
`engagementSchemaVersion: "1.4"` as unsupported versions.

Every schema change is additive. Versions that moved, and the two that are new:

| Schema | Was | Is | What was added |
|---|---|---|---|
| System manifest (`systemSchemaVersion`) | 2.0 | **2.1** | `repos:`. `em` still writes 2.0; declare 2.1 to add `repos:` |
| Code map (`codeMapSchemaVersion`) | — | **1.0** | New file, `code-map.yaml` |
| Bindings manifest (`bindingsSchemaVersion`) | 1.0 | **1.1** | `repo:` on each binding. Declare 1.1 to use it |
| Engagement file (`engagementSchemaVersion`) | 1.3 | **1.4** | `units:` on a slice entry. Written only once a unit is recorded |
| Export (`schemaVersion`) | 1.22 | **1.23** | `places`, `placedBy` (only for a model with a code map) |
| Query (`querySchemaVersion`) | 1.3 | **1.4** | `places` on `slices` results; `--repo` |
| Engagement plan (`engagementPlanSchemaVersion`) | 1.6 | **1.7** | `units[]` (only for a model with a code map) |
| Engagement status (`engagementStatusSchemaVersion`) | 1.1 | **1.2** | `slices[].units` |
| Engagement brief (`engagementBriefSchemaVersion`) | 1.0 | **1.1** | `slices[].unit`; one brief per work unit |
| Bindings check (`bindingsCheckSchemaVersion`) | 1.0 | **1.1** | `repo`, `repoResolved` (only across repositories) |
| Status (`statusSchemaVersion`) | 1.13 | **1.14** | `conformance[].repos` |
| Freshness (`freshnessSchemaVersion`) | 1.2 | **1.3** | `repos` |
| Skill check (`skillCheckSchemaVersion`) | 1.2 | **1.3** | `emVersionPin`, `emVersionFile` |
| Repos check (`reposCheckSchemaVersion`) | — | **1.0** | New command, `em repos check` |

Three values are written in a new form when code is in several repositories, in a slot that
already existed, so no field was added: a conformance revision (`<repo>=<rev>,…` in
`Last conformance:`, `Certified:`, `conformedAt:`), and `implementedIn:` (`<repo>=<url>,…`). Two frontmatter keys are new: `unitsDeferred:` (GH #587, the repositories a slice left unbuilt when it shipped because they were deferred) and `implementedInPending:`, which holds a multi-repository slice's unit links until the last one is recorded.
`em conform-scope`'s JSON, which has no version field, gains `matchedBy: "bindings"`, writes
paths as `<repo>:<path>` across repositories, and adds `repos`.

Three behaviour changes reach a single-repository project, and none needs action:
`em conform-scope` and the slice-PR count now place changed files through the bindings manifest
(GH #523), so a project with bindings manifests sees candidates and counts where it saw none;
`--repo` became optional on `em conform bindings check` and `em conform-scope`; and with two
`.em-version` files in one tree, a command naming a model follows the one nearest the model.

## 1.23.1

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em engagement plan` / `status` infer `merged` more narrowly** (GH #519, [engagement-schema.md](engagement-schema.md)): `merged` is inferred only for a slice the Ledger still records as `planned` whose doc has a shipped record and no later version waiting at `ready-to-implement`. A slice with v1 shipped and v2 ratified now reads `planned`, so a harness builds v2. Any other recorded state (`building`, `validating`, `review`, `awaiting-merge`, `held`, `gap`) is reported as recorded. The engagement file format and the plan/status schema versions are unchanged | no action needed for model repos. **Harness authors:** a slice left at `awaiting-merge` is no longer reported `merged` once its doc ships; record it with `em engagement set … --state merged` (the engagement skill already does). A reader that worked around #519 by ignoring an inferred `merged` on a `ready-to-implement` doc can drop the workaround |
| **Automation guidance: the outcome event must clear the to-do list** (GH #518, [patterns.md](patterns.md#clearing-the-list)): the methodology reference, the design skill and the slice template in the skill bundle and the plugin now state the rule, name the idiom (a later `view <List> again from "<Outcome>"` instance, not `updates from`), and the template gains a **What removes a row** line and a seen-twice prompt. No validation rule changed: `em validate` does not check that a list is cleared | `skill-bundle` (vendored) / the plugin pin `em-1-23-1`. **Human:** existing models are not flagged; check each processor's outcome events feed a later instance of the view it watches. Existing slice docs keep their shape; the new template line applies to docs scaffolded from 1.23.1 on |
| **Release note: update the `@milehimikey/em` dependency, then run `em upgrade <model>.em --apply`** — it moves the plugin pin to `em-1-23-1` / `v1.23.1` and the mise pin. No `.em` syntax, export schema or frontmatter change | `plugin-pin`, `mise-pin` |

## 1.23.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **`em slice amend`** (GH #488, [cli.md](cli.md#em-slice-amend-file-slice-key---by-name)): re-signs a prose-only change to a ratified or shipped slice doc in place — same `version:`, review record kept, `amendedBy:`/`amendedOn:` written. A change to a behaviour section is refused and goes through `em slice revise` and both gates | no action needed — a new command |
| **`ratifiedSections:` in slice-doc frontmatter** (GH #487, [slice-doc-schema.md](slice-doc-schema.md)): `em slice ratify` records a short hash per authored section beside `ratifiedHash:`, so a later change can be classed prose or behaviour. A doc ratified before 1.23.0 has none, and `em slice amend` refuses it until it does | `ratified-sections` stamps every ratified doc whose body still matches `ratifiedHash:` (a record, not a re-signing). A doc whose body no longer matches is listed (`left alone`) and not stamped |
| **Docs ratified before em 1.15.0 record no `ratifiedHash:`** (GH #516), so nothing can be amended in place on them | `ratified-hash-baseline`, **opt-in**: `em upgrade <model>.em --apply --baseline-ratified-hash` records `ratifiedHash:` and `ratifiedSections:` from each body as it stands and marks it `ratifiedHashBaseline: <date>`. A baseline, not proof the body is what was signed — run it only when you accept the docs as they are. Without the flag the step is listed and skipped; the alternative is `em slice revise` and a fresh ratification |
| **No version bump before a version has shipped** (GH #486): `em slice revise --withdraw` on a ratified, never-shipped doc reopens it at the same `version:`, and so does a later version ratified over a shipped one; `--keep-version` is a no-op. `em ledger` accepts a same-version change before ship and a recorded amendment after it (GH #489) | no action needed. A script that relied on `revise` bumping an unshipped doc's `version:` must change |
| **`em-policy.yaml`** (GH #493, [policy.md](policy.md)): process policy declared once — `merge` (`squash`/`rebase` = hash only, as `--no-ref`), `review` (`pull-request` records the PR review as the review, GH #494), `ratification.inline` / `inline-violation`, `amendment.prose-sections`, and the optional `ratifiers:`/`reviewers:` lists. `ratifiers.yaml` is still read, with a notice. `em validate` reports an invalid policy file (`policy-invalid`, error) | `policy-file` moves a `ratifiers.yaml` into `em-policy.yaml` beside it (content carried over). It refuses, as a human item, when both files exist or the roster is invalid |
| **The roster is optional** (GH #495): the git host decides who may approve; `ratifiedBy` records who signed. The human item `roster-not-initialised` is retired | no action needed |
| **Batch review and ratify** (GH #491): `em slice review` / `em slice ratify` take several keys or `--storyline <name>`, all-or-nothing; a public-touching slice is ratified singly. `em engagement plan` lists reviewed-but-unratified slices (GH #492) | no action needed |
| **`em inline-check <model>.em --base <rev>`** (GH #496, [cli.md](cli.md#em-inline-check-file---base-rev)): a PR-time check for a slice ratified in the same change set as its implementation — public-touching slices and slices of an open engagement by default. Advisory unless policy says `inline-violation: error` | no action needed — opt-in; one line for CI in [ci.md](ci.md#em-inline-check-opt-in) |
| **Conformance bookkeeping** (GH #497, GH #498): ruling the last finding with `em conform-supersede` certifies the slice (it may now write `conformed*` on shipped docs), and a full `em state set-conformance --by <name>` bumps a missing or stale design version itself | no action needed. A full `set-conformance` that needs the bump now refuses without `--by`; scripts can drop the separate `em model version bump` |
| **Generated CI workflow** ([ci.md](ci.md)): the `pull_request` paths filter lists `**/em-policy.yaml`, and the roster job's display name is now "em roster check (recorded signers are on the roster)" | `ci-block` refreshes the managed block and a paths filter still carrying a list an earlier em generated; a hand-edited filter is the human item `ci-paths-hand-edited`. **Human:** update a branch-protection rule that names the old roster job |
| **The em pins move with the upgrade** (GH #298, GH #516): `mise.toml`'s `npm:@milehimikey/em` pin and the plugin pin in `.claude/settings.json` | `mise-pin` and `plugin-pin` rewrite each to the installed em. **Human** (`plugin-install-locally`): each developer registers the new plugin version with the two `claude plugin` commands the step prints; run `mise install` |
| **Storyline models** (GH #475, GH #516): `em api check --base`, `em changelog`, `em system` and `em query` load a storyline model whole at a git revision; signing, `em ledger`, `em upgrade`, `em inline-check` and `--storyline` batches find slice docs in storyline folders. On 1.21.0–1.22.2 `em ledger` skipped those docs and `em slice ratify` could sign one with uncommitted changes | no action needed. Worth one `em ledger` and `em validate --check-signed-bodies` run after upgrading a storyline model |
| **Release note: update the `@milehimikey/em` dependency first, then run `em upgrade --apply` — it moves the plugin pin to `em-1-23-0` / `v1.23.0` and the mise pin.** Export schema 1.21 → **1.22** (additive: `slice.doc.amendedBy`, `amendedOn`, `sections`); doc-json 1.0 → 1.2, status 1.12 → 1.13, skill-check 1.1 → 1.2, engagement-plan 1.5 → 1.6, all additive. `em changelog --from` now diffs its oldest commit instead of showing it as the model's introduction | no action needed |

### Upgrading to 1.23.0

Update the `@milehimikey/em` dependency, then `em upgrade <model>.em` and `em upgrade <model>.em --apply`. The 1.23.0 steps: `plugin-pin`, `mise-pin`, `ci-block` (paths filter), `ratified-sections`, `policy-file`. Decide separately about `--baseline-ratified-hash`: it is for docs ratified before em 1.15.0 and states that you accept their bodies as they stand. Afterwards each developer runs the two `claude plugin` commands and `mise install`, and a branch-protection rule naming the old roster job is updated. Then, if you want them: write `merge:` / `review:` into `em-policy.yaml` so the flags come off every run, and add `em inline-check` to CI.

## 1.22.2

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **The skill/plugin DSL cheatsheet documents optional-field syntax** (PR #484): `em-dsl.md` in the skill bundle and the plugin gains an **Optional fields** bullet (`name?: type`, parsed since 1.14.0 and already in [dsl.md](dsl.md)). Assistants working from the cheatsheet no longer report the syntax as undocumented | `skill-bundle` (vendored) / the plugin pin `em-1-22-2` |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-22-2` / `v1.22.2` (and mise) together.** No `.em` syntax, schema or CLI change; the `@hono/node-server` lockfile bump (PR #483) is internal to em | no action needed |

## 1.22.1

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Identity scalars** (GH #477, [dsl.md](dsl.md#identity-scalars)): top-level `scalar <Name>: <base>` (base = a public-table type); public fields may use the name, bare or `[]`; `em api generate` emits `scalar NeighborId extends Uuid;` / `scalar Sku extends string;` for reachable scalars only. Export schema **1.21** (`model.scalars[]` always present, field `scalarRef` explicit-null); surface 1.2, diff 1.10. `uuid → OrderId` classifies as a breaking type change; a scalar base change surfaces per-field | no action needed — opt-in; a model declaring no scalars emits a byte-identical contract. Adopting: re-run `em api generate` once |
| **Enums** (GH #478, [dsl.md](dsl.md#enums)): top-level `enum <Name> { member, … }` (bare or quoted members, order preserved); public fields may use the name; reachable enums emit TypeSpec enums. Export `model.enums[]` + field `enumRef` (same 1.21 schema). Member diffs are role-aware: removed/renamed = breaking where the enum reaches an output; added = breaking where it reaches an input, additive on pure outputs | no action needed — opt-in; same one-time regen on adoption |
| **Local `npm pack` runs the build** (GH #474): `prepack` script — affects only contributors packing tarballs locally; published releases were always built by CI | no action needed |
| **Companion note:** the typespec-asyncapi emitter (0.2.0) drops `@format` through a two-level scalar extends chain (`NeighborId extends Uuid`) — [typespec-asyncapi#5](https://github.com/milehimikey/typespec-asyncapi/issues/5); `@typespec/openapi3` carries it correctly | n/a — tracked in that repo |

## 1.22.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **The generated contract changed shape** (GH #444/#445/#446, [cli.md](cli.md#em-api-generate-file--em-api-check-file)): `uuid` fields emit a declared `@format("uuid") scalar Uuid extends string;` and map to `Uuid`; a public command's fields emit as a named payload `model` + `op <name>(payload: <Model>): void` (invariants and field notes ride the payload model); public events gain `interface Events { op on<Event>(payload): void; }`. One coordinated regen — every committed contract with a public surface goes stale once | **human:** re-run `em api generate <model>.em` and commit the contract (the API-first gate and `em api check` flag it until then). Hand-written clients that called `Commands.<op>` positionally now pass one `payload` object. `em api check --base` classifications are unaffected (shapes, not text) |
| **Binding files** (GH #447, [contract-bindings.md](contract-bindings.md)): the documented way to add routes, envelopes, channels and per-field decorators on top of a generated contract — import it, augment it, never edit it; worked OpenAPI 3 and AsyncAPI 3 examples. Not the same page as [bindings.md](bindings.md) (the conform manifest) | no action needed — convention docs |
| **`em api surface [--json]`** (GH #448, [cli.md](cli.md#em-api-surface-file---json)): the public surface as a versioned JSON document (`apiSurfaceSchemaVersion` 1.0, new) for companion tools; MCP `api_surface` byte-identical | no action needed — new additive command |
| **Per-slice bindings manifest + `em conform bindings check`** (GH #449, [bindings.md](bindings.md)): `conformance/bindings/<slice-key>.yaml` (`bindingsSchemaVersion` 1.0, new) binds elements and `INV-*` ids to code sites; the check is grep-level, language-agnostic, advisory — opt-in CI job in [ci.md](ci.md). The schema is writable without `em` | no action needed — opt-in; backfill happens through conform (below) |
| **Bindings captured at implement time, backfilled by conform** (GH #450): the implement skill and engagement agents write the slice's bindings as definition-of-done; a conform walk verifies an existing file and scopes through it, and writes one for a slice that has none | `skill-bundle` (vendored) / the plugin pin `em-1-22-0`. Existing slices get bindings backfilled by their first conform walk — no bulk authoring |
| **conform-scope learns storyline models** (GH #451): `--seed-asis` seeds each storyline file to its own `-asis` sibling (it previously left the scratch root pointing at the canonical storyline file); scoping JSON adds `candidateSlices[].file` and `seeded.storylineFiles` (additive, explicit-null/empty) | no action needed — non-storyline behavior unchanged |
| **`em scaffold` creates the full layout** (GH #453, [cli.md](cli.md#em-scaffold-name)): `slices/`, `contracts/`, `model-versions/`, `conformance/bindings/`, each seeded with a one-line README | no action needed — existing projects unaffected |
| **Engagement `context:` + `em engagement brief`** (GH #455/#454, [engagement-schema.md](engagement-schema.md), [cli.md](cli.md#em-engagement-brief-file-slug---slice-key---inline-context---json)): the engagement file names its context documents once (`new|set --context-doc`, engagement schema 1.2→1.3, plan schema 1.4→1.5, hand-adding legal); `brief` composes a self-contained per-slice work brief (spec verbatim, model context, contract surface, definition-of-done with a pre-filled bindings skeleton, context docs; `--inline-context` embeds full text); MCP `engagement_brief` | no action needed — optional additive key + new command; files without `context:` parse unchanged |
| **The external-implementer loop** (GH #456, [external-implementers.md](external-implementers.md)): the recipe for a ticket-driven agent that cannot run `em` — brief out, bindings-in-the-PR, CI gates, scoped conform with backfill, `em slice conform --at build:<id>` | no action needed — docs |
| **Fix: `em api check`/`surface` on storyline estates** (GH #473): both (and `em upgrade`'s contract plan) now compile storyline-aware — a storyline estate with a public surface previously reported its correct contract stale forever. `em api check --base` on a base revision that declares storyline files refuses until multi-file-at-revision loading lands (GH #475) | no action needed — bug fix; note the `--base` limitation on storyline estates |

## 1.21.0

| What changed for a model repo | Handled by `em upgrade`? |
|---|---|
| **Storyline models** (GH #421, [dsl.md](dsl.md#storylines), [cli.md](cli.md#em-storyline-split)): a storyline may live in its own `.em` file in its own folder — the root model declares `storyline "X" [after "Y"] [in "<path>"]` with no body and stays the compile unit (every `em` command takes the root; `from` across storylines resolves as before). A storyline model's slice docs live in its folder (`<dir>/slices/`, found by key from the root; `doc.path` in the export stays `slices/<key>.md` relative to the declaring file). `em storyline split <root> "<name>"` moves a storyline and its docs out; `em slice new --wire` writes into the slice's folder. A `storyline "X"` line with no body was a parse error and is now a declaration. `em export` adds `storylines[].file` (schema 1.20, additive) | no action needed — opt-in. `em upgrade`'s reshape steps (`collapse-alternative-events`, `fold-continuations`) are not offered on a split model: reshape before splitting, or by hand |
| **`updates from` on views** (GH #414, [dsl.md](dsl.md#wiring-data-flow)): `view X from "A" updates from "B","C"` keeps housekeeping sources (rows kept current or removed) in the model and in `from`'s union — every consumer is unchanged — lists them in the legend ("Kept current by") and never draws them. Export schema **1.20**: element `updatesFrom`, edge source `"updates-from"` | no action needed — opt-in grammar; a model without it renders byte-identically. To thin a to-do list's lines, move the non-trigger sources after `updates from` (the skills now generate that split) |
| **Storyline renders draw the storyline only** (GH #415, [cli.md](cli.md#em-render-file)): `em render --storyline` and `em watch --serve --storyline` / the viewer's picker draw the storyline's own slices in order and nothing from outside it — no stub columns, no ports | no action needed; regenerate `storylines/*.svg` on upgrade as usual |
| **The storyline canvas** (GH #416, [cli.md](cli.md#em-render-file)): `em render --map` writes `storylines/<slug>.svg` per storyline and `storylines/map.html` — each storyline's real diagram in a draggable frame, `after`/read flow drawn between frames, positions kept in the browser. Export adds `model.storylineEdges` (schema 1.20, additive) | no action needed — opt-in flag |
| **`em watch --serve` opens on the canvas** (GH #422, [cli.md](cli.md#em-watch-file)): on a model that declares storylines the printed live URL is `http://localhost:<port>/map` (served from memory, reloaded on save); the timeline URL prints beneath it. A frame's "open ›" drills into the storyline (Review mode walks its slices only), "‹ Storylines" in the viewer header returns. `--storyline <name>` opens inside that storyline as before; without storylines nothing changes | no action needed |
| **Slice header cells link to their design doc** (GH #417): in every rendered SVG the header is an `<a>` to the doc with a human `<title>` tooltip instead of `__hdr_N`; the `<g>` ids are unchanged | no action needed — regenerate SVGs |
| **The "In the story" line** (GH #418, [slice-doc-schema.md](slice-doc-schema.md)): a generated `em-slice-story` region in each slice doc names the storyline and the slice's place in it. `em slice sync` inserts it on unsigned docs; `--check` reports them stale until then; a signed doc without it keeps a `missing` note until its next `em slice revise` | `view-doc-sources-stale` (now carries the story line) — one commit |
| **`em slice index` reads per storyline** (GH #419, [cli.md](cli.md#em-slice-index-file)): the default `GENERATED:slices` table has five columns grouped per storyline; `--full` restores the lifecycle columns; a new `GENERATED:storylines` block (in `templates/model-readme.md`) lists the storylines, with folder links on a split model. `--check` reports the old table stale until regenerated | `slice-index-stale` regenerates the table; adding the `## Storylines` section to an existing README is optional (the command says so) |
| **Two new advisory shape lints** (GH #420, GH #424, [validation.md](validation.md#shape)): `storyline-reads-without-after` (a storyline that reads another declares `after` it) and `again-restates-sources` (a continuation names only what changed since the previous instance). Warnings only; never gate. **An existing estate may see new warning lines** | no action needed. Declare `after` / trim the `again` line, or accept on the shape exit gate with a waive-file line |
| **Skill bundle** (GH #423): methodology, design, discover/extract, the slice template and the DSL reference teach the trigger/housekeeping split (`updates from`), continuation sources, `after` between stories and the canvas in review; the review skill opens on the canvas and reviews one storyline at a time | `skill-bundle` (vendored) / the plugin pin `em-1-21-0`. Existing models are not rewritten; the skills apply the rules to new work |
| **`em skill install|sync|check` and `em upgrade` take `--skills-dir` / `--agents-dir` and detect `.agents/skills/`** (GH #412, [cli.md](cli.md#em-skill-install)): a repo with `.agents/skills/` and no `.claude/skills/` is served there (sub-agents in `.agents/agents/`), announced once; the symlink setup keeps working; everything else as before | no action needed |
| **`em validate` warns on an unrecognized slice `status:`** (GH #411, [validation.md](validation.md#frontmatter-coherence)): `frontmatter-status-unrecognized` names a value outside `draft`/`reviewed`/`ready-to-implement`/`implemented`; exit code unchanged. A CI gate that fails on warnings now catches a legacy label or a typo | no action needed — set `status:` to one of the four |
| **Render polish** (GH #324): arrows out of an alternatives box leave from the feeding alternative's row, the ↩ badge sits on that row and names it, stacked continuation views route in separate lanes. Renders without those shapes are byte-identical | no action needed — regenerate SVGs |
| **Release note: update the `@milehimikey/em` dependency and move the plugin pin to `em-1-21-0` / `v1.21.0` (and mise) together.** Export schema 1.19 → **1.20** (additive: `updatesFrom`, `storylineEdges`, `storylines[].file`); status, query, doc-json and slice-ready schemas unchanged. Companion packages (em-sdd-bridge 0.7.2, em-tracker-bridge 0.1.0, em-portal 0.2.0) verified on 1.20 (GH #425) | no action needed |

### Upgrading to 1.21.0

Update the `@milehimikey/em` dependency (and the plugin pin to `em-1-21-0` / `v1.21.0` on plugin repos, and the mise pin), all together. Then `em upgrade <model>.em` and `em upgrade <model>.em --apply`: `view-doc-sources-stale` inserts the story line into unsigned docs, `slice-index-stale` regenerates the README table in the new per-storyline shape, `skill-bundle` syncs a vendored bundle. Re-run `em validate`: the two new advisory lints and `frontmatter-status-unrecognized` may surface lines — declare `after`, trim `again` lines, fix a stray `status:`, or waive on the shape exit gate. Regenerate SVGs (header links, stub-free storyline renders). Everything else is opt-in: `updates from`, storyline models and `em storyline split`, `em render --map`, the canvas-first live viewer, and the generic skills directory. On a model with storylines, consider `em storyline split` and `em render --map` first — that is what this release is for.

