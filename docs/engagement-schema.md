# Engagement file schema (`engagementSchemaVersion` 1.4; 1.3 is a file with no per-unit records, 1.2 one with no `context`, 1.1 one with neither `context` nor `prTitle`)

An engagement file is `<model dir>/engagements/<slug>.md`, beside the model (MIL-268). It holds
one engagement: the slices a lead session builds, one PR per slice against `main`, and the
**Ledger** that
records where each slice stands. Commands: [`em engagement`](cli.md#em-engagement).

**Never hand-edit an engagement file.** `em engagement new` writes it. After that,
`em engagement set` is the only thing that changes a slice entry, and `em engagement close` is
the only thing that changes `status`. Each one splices a single line or the generated region and
leaves every other byte alone, line ending included. The file is never parsed and written back
out. A hand-edited entry that no longer fits on one line is refused, and so is a Ledger region
whose markers were deleted.

## Example

```markdown
---
engagementSchemaVersion: "1.3"
slug: loans
model: "../lending.em"
created: 2026-10-08
createdBy: "Alex Rivera"
tracking: "LEND-42"
prTitle: "feat({slice}): add it [{key}]"
context: ["docs/constitution.md", "docs/nfr/latency.md"]
parallel: 3
status: open
slices:
  - {key: overdue-loans-to-notify, state: merged, branch: "impl/overdue-loans-to-notify", base: "main", pr: "https://github.com/acme/lending/pull/12"}
  - {key: send-overdue-notice, state: review, branch: "impl/send-overdue-notice", base: "main", pr: "https://github.com/acme/lending/pull/13"}
  - {key: tool-ratings, state: held, branch: null, base: null, pr: null, heldBy: human}
---
# Engagement: loans

Written by `em engagement new` and updated only by `em engagement set` / `em engagement close` —
never hand-edit the frontmatter `slices:` entries or the Ledger table (see docs/engagement-schema.md).

## Ledger

<!-- GENERATED:em-engagement-ledger:start -->
| Slice | Pattern | Doc status | State | Branch | Base | PR |
|---|---|---|---|---|---|---|
| `overdue-loans-to-notify` | state-view | implemented | merged | impl/overdue-loans-to-notify | main | https://github.com/acme/lending/pull/12 |
| `send-overdue-notice` | translation | ready-to-implement | review | impl/send-overdue-notice | main | https://github.com/acme/lending/pull/13 |
| `tool-ratings` | state-view | draft | held (human) | — | — | — |
<!-- GENERATED:em-engagement-ledger:end -->
```

## Frontmatter

| Key | Type | Meaning |
|---|---|---|
| `engagementSchemaVersion` | string, `"1.4"` | This contract's version. `new` writes `"1.3"` only when `context` is present, `"1.2"` when `prTitle` is present but `context` is not, else `"1.1"`; `set --unit` raises it to `"1.4"` the first time it records a work unit (GH #537). A `"1.0"`, `"1.1"`, `"1.2"`, `"1.3"` or `"1.4"` file reads. Any other value is refused. |
| `slug` | kebab-case string | The engagement's name; also the file name stem. |
| `model` | string | The model file this engagement belongs to, as a `/`-separated path relative to the engagement file (`../lending.em`). `new` writes it. `plan`, `set`, `status` and `close` refuse a `<model>.em` argument that does not resolve to it (`em engagement <verb>: engagements/<slug>.md belongs to <model>, not <arg>`). `em status` counts an engagement only for its own model, so several models can share one directory. |
| `created` | `YYYY-MM-DD` | The local date `new` ran. This is the only date in the file. |
| `createdBy` | string or `null` | `new --by <name>`; `null` when not given. |
| `tracking` | string (optional) | An issue-tracker key (`PROJ-123`) or URL every slice PR of this engagement cites (`new --tracking`, GH #241). Same key name a slice doc's `tracking:` uses, so there is one vocabulary; a slice doc's own `tracking:` wins for that slice. Free text, one non-empty line. Absent when `--tracking` was not given. |
| `prTitle` | string (optional) | The pull-request title template for every slice PR (`new --pr-title`, GH #334): `{key}` is the slice's resolved tracking key, `{slice}` its name. Absent, the default is `{key}: {slice}` with a tracking key and `{slice}` without. `{slice}` is the display name from the model (falling back to the key); `{sliceKey}` is the slice key as written in the model (kebab-case). A template using `{key}` on a slice with no tracking key falls back to the bare `{slice}`; `plan` flags each as a `pr-title-fallback` pre-flight entry. Adding a `prTitle:` line by hand to an in-flight engagement file is legal (set `engagementSchemaVersion: "1.2"`); no `--force` rewrite needed. `plan --json` emits the resolved title per slice as `prTitle`. Free text, one non-empty line. |
| `context` | list of strings (optional) | Repo-relative paths to documents an implementer needs beyond the slice doc — the constitution, an NFR doc, an ADR (`new --context-doc`/`set --context-doc`, both repeatable; GH #455). Stored exactly as given (posix separators), never checked for existence when written — the engagement file may predate the docs it names. One JSON-quoted flow-sequence line: `context: ["docs/constitution.md", "docs/nfr/latency.md"]`. `[]`/absent when `--context-doc` was never given. `plan` names, as a `context-missing` pre-flight entry, any path that does not exist on disk (relative to the current working directory) at plan time — advisory, never a hold. `plan --json` carries `context` always (`[]` when absent); the text form prints a `context:` line only when non-empty. `set --context-doc` replaces the whole list (same "a given value replaces" semantics `--branch`/`--base`/`--pr` use) and takes no slice key — it is a document-level field, not a Ledger one. Adding a `context:` line by hand to an in-flight engagement file is legal (set `engagementSchemaVersion: "1.3"`); no `--force` rewrite needed. [`em engagement brief`](cli.md#em-engagement-brief-file-slug---slice-key---inline-context---json) (GH #454) repeats this same list inside every slice's own brief — a pointer by default, full text with `--inline-context` — since a ticket-driven implementer may have no other way to read it. |
| `parallel` | positive integer | The per-level ceiling: how many slices of one level may be in flight at once (default 3). `plan` reports every level's width against it. |
| `status` | `open` \| `closed` | `close` sets `closed` once every slice is `merged` or `gap`. `em status` counts the open ones. |
| `slices` | list | One entry per unit (doc-owning slice), in model order. |

Each `slices` entry is a one-line flow mapping with its keys in this fixed order. String values
are double-quoted, so a URL or a branch name containing `:` stays valid YAML.

| Key | Type | Meaning |
|---|---|---|
| `key` | slice export key | The unit. Continuations and `covers:`-bound slices are folded into it and never listed on their own. |
| `state` | `planned \| building \| validating \| review \| awaiting-merge \| merged \| held \| gap` | The Ledger state. `merged` is terminal. |
| `branch` | string or `null` | The slice branch, normally `impl/<key>`. |
| `base` | string or `null` | The branch the PR targets, as recorded: `main` for every slice since 1.15.0 (MIL-280 — slice PRs never stack). A file written by em ≤ 1.14.2 may still record `impl/<upstream>`; `plan` reports `main` regardless. |
| `pr` | string or `null` | The PR URL. |
| `heldBy` | `human` (optional) | Present only while `state` is `held` through `em engagement set --state held`. |
| `units` | list (optional, schema 1.4) | One record per **work unit** of a slice whose code is in more than one repository. See below. Absent for every other slice. |

### `units`: a slice in more than one repository (schema 1.4)

When the model has a [`code-map.yaml`](code-map-schema.md) and a slice's code is in two or more
repositories, the slice is built as that many **work units** (slice × repository), each with
its own branch and pull request. The Ledger records each one, on the slice's own line:

```yaml
  - {key: place-order, state: review, branch: null, base: null, pr: null, units: [{repo: storefront-web, state: merged, branch: "impl/place-order", base: "main", pr: "https://github.com/acme/storefront-web/pull/12"}, {repo: checkout-svc, state: review, branch: "impl/place-order", base: "main", pr: "https://github.com/acme/checkout-svc/pull/31"}]}
```

| Key | Type | Meaning |
|---|---|---|
| `repo` | repo id | The repository the unit's work happens in (`system.yaml`'s `repos:`, or `self`). With the slice key it is the unit's id, `<key>@<repo>`. |
| `state` | a Ledger state | This unit's state. `merged` is terminal per unit. |
| `branch`, `base`, `pr` | string or `null` | As on a slice entry, for this unit. |

- **The slice's own `state` is derived from its units** every time one is set, and is never set
  directly: `merged` only when every unit is `merged`; `held` or `gap` when any unit is; otherwise
  the state of its least advanced unit, except that a slice with any unit past `planned` is at
  least `building`. So a slice in two repositories is `merged` only when both
  halves are. Its own `branch`, `base` and `pr` stay as they were.
- **A unit in a deferred repository has no record** (GH #587). A repository `system.yaml` marks
  `deferred: true` is not being built yet, so the units placed there are not owed and the slice
  follows the others. A slice left with one owed unit is a one-line entry, set with no `--unit`.
- **A slice that shipped with a unit still to build.** When a later engagement records a unit of
  such a slice, the units its shipped record (`implementedIn: <repo>=<url>,…`) already names
  start out `merged`, with their links.
- `em engagement set <file> <slug> <key> --unit <repo> --state …` records one unit. The first
  such write adds a record for every unit the code map gives the slice (the others `planned`)
  and raises the file's `engagementSchemaVersion` to `"1.4"`.
- **A slice with one unit has no `units:`** and its entry is exactly what it always was, whether
  or not the model has a code map. A file with no such slice is never raised to 1.4.
- **Once recorded, units stay.** If the code map later moves the slice's code, a record for a
  repository the map no longer gives it is kept and can still be set by name, but the slice's
  state follows the units the map gives it today. A slice with recorded units is never folded
  back into a one-line entry, and a `merged` unit stays `merged`.
- A repo id YAML would read as something else (`null`, `1e3`) is written quoted.
- The Ledger table shows one row per unit under its slice, `↳ <key>@<repo>`.
- **One writer.** Only `em engagement set`, run in the model's repository, writes these records.
  An implementer working in a code repository never touches the engagement file: it reports back,
  and the lead or the harness records the result. PR state is stored here, not read from the
  forge.

`merged` is also *inferred*, without being written, for a slice the Ledger still records as
`planned` whose doc records a shipped version. `plan` and `status` report that as
`state: merged`, `stateInferred: true`. Two cases are never inferred (GH #519): a doc that is
`ready-to-implement` at a version above its shipped one, because that version has not been built,
and a slice whose recorded state is anything other than `planned`, because a recorded state wins.
The plan's own computed hold (`not-ready`, `upstream-outside-engagement-unmerged`) is never
stored here; see
[`em engagement plan`](cli.md#em-engagement-plan-file-slug---json).

## Ledger region

The body's table sits between `<!-- GENERATED:em-engagement-ledger:start -->` and
`<!-- GENERATED:em-engagement-ledger:end -->`, the same generated-region convention slice docs
use. It is derived: every row comes from the frontmatter entry, plus the slice's pattern and its
doc's status at the moment of the write. `new` and `set` regenerate it. An empty cell is `—`,
and a human hold shows as `held (human)`. Text outside the region is yours to write, for notes
or a link to the plan.

## Versioning

`engagementSchemaVersion` is versioned independently of the npm package and of the two JSON
documents (`engagementPlanSchemaVersion` `"1.7"` and `engagementStatusSchemaVersion` `"1.2"`). An
additive key bumps the minor version (`tracking` took all three from 1.0 to 1.1; `prTitle` took
the file to 1.2 and the plan document to 1.4; `context` took the file to 1.3 and the plan document
to 1.5; `ratifyAtHandoff` took the plan document to 1.6, GH #492; the unit graph `units` took it to 1.7, GH #536; per-unit Ledger records took the file to 1.4 and the status document to 1.2, GH #537). `new` writes the lowest version that still covers what was actually given — `"1.1"` when
neither `--pr-title` nor `--context-doc` is given, `"1.2"` when `--pr-title` is given but not
`--context-doc`, `"1.3"` when `--context-doc` is given (regardless of `--pr-title`) — so a file
that does not use a feature stays readable by an em pinned to the version before that feature
shipped. Renaming or removing a key bumps the major version and needs an `em upgrade` step.
