# MCP server

`em` ships an MCP ([Model Context Protocol](https://modelcontextprotocol.io)) server that
exposes structured, read-only access to `.em` models as tools — the same JSON documents the
CLI's `--json`/`em export`/`em contract` surfaces print, reached over stdio instead of a shell
(MIL-21). It exists for agent tooling that talks MCP natively rather than shelling out: the
Slicewright story's cross-agent demonstration, and any other MCP client (Cursor, other coding
agents, custom tooling) that wants em model data without a subprocess wrapper.

The server lives outside the CLI core — `src/mcp/` never imports `src/cli.ts` or commander, and
reuses the exact same data-layer builders the CLI's own JSON flags call
(`src/emit/json.ts`, `src/emit/validateJson.ts`, `src/emit/diffJson.ts`, `src/emit/glossaryJson.ts`,
`src/catalog/sliceReadyValidate.ts`, `src/cli/contract.ts`, `src/cli/changelogBuild.ts`,
`src/cli/conformScope.ts`). One schema per surface: an MCP client and a shell script parsing
`em export --json` see byte-identical documents for the same model.

## MCP parity: a stated invariant

**Every read surface `em` ships must reach agents two ways: as a CLI `--json` flag (or, for a
surface with no natural JSON shape like `em changelog`, as its plain-text stdout) *and* as an MCP
tool, byte-identical for the same inputs.** This isn't a description of what happened to be built
— it's a rule the project holds itself to going forward (MIL-167): a new read surface (`status`,
`query`, `system` today; `metrics` later, per [roadmap.md](roadmap.md)) ships its MCP tool in the *same*
release, not as a follow-up ticket. The reason is architectural, not stylistic: for an agent, MCP
*is* the conversation channel to this tool — "use agents and tools to talk to our architecture"
fails wherever a surface is CLI-only, no matter how good that surface's `--json` output is.

Mechanically, the rule is cheap to keep because it's structural rather than promised: every tool
below calls the *exact same builder function* (`buildDiffJson`, `buildGlossaryJson`,
`buildChangelogDoc`, `buildConformScope`, …) its CLI command calls, never a second
implementation that happens to produce similar-looking JSON. Byte-identity is a consequence of
sharing code, not a thing tested into existence after the fact — though it's tested too (see
`test/mcp.test.ts`'s per-tool assertions that spawn the real CLI and diff its stdout against the
MCP tool's result).

## Starting it

Two equivalent entry points:

```bash
em-mcp    # dedicated bin, works from any installed em package
em mcp    # same server, started via the em CLI (discoverability)
```

Both start a stateless stdio MCP server: every tool call takes the model file path as an input
parameter and compiles fresh — no session state, no caching, nothing held between calls. Nothing
is written to stdout outside the MCP protocol itself; diagnostics go to stderr.

## Client configuration

Point any MCP client's server config at the `em-mcp` bin. From a global install:

```json
{
  "mcpServers": {
    "em": {
      "command": "em-mcp"
    }
  }
}
```

Without a global install, run it through `npx`:

```json
{
  "mcpServers": {
    "em": {
      "command": "npx",
      "args": ["-p", "@milehimikey/em", "em-mcp"]
    }
  }
}
```

This works the same way in Claude Code's `.mcp.json`, Cursor's MCP settings, or any other
client that reads an `mcpServers` map.

## Tools

Every tool's `file` input is a `.em` model path, resolved relative to the server process's
working directory — the same working-directory convention every `em` CLI command already uses.

| Tool | Input | Returns |
|---|---|---|
| `validate` | `{ file }` | The `em validate --json` document — works even on a model with errors |
| `slice_ready` | `{ file, sliceKey, requireRatifiedHash?, roster? }` | The `em validate --slice-ready --json` machine verdict for one slice |
| `slice_sync` | `{ file, sliceKey? }` | The `em slice sync <file> [<key>] --check --json` document (MIL-266): per bound slice doc, whether its generated regions match the model. Read-only: never writes |
| `list_markers` | `{ file, issues?, divergences?, public? }` (booleans, default `true`) | The `--list-issues`/`--list-divergences`/`--list-public --json` marker document |
| `export_model` | `{ file, docJson?, includeHtml? }` | The full `em export` document — refuses (tool error) if the model has errors; `docJson: true` (GH #401) returns the structured slice-doc export (`em export --doc-json`) instead, `includeHtml: true` adding each slice doc's rendered HTML body |
| `export_slice` | `{ file, sliceKey }` | One slice's scoped `em export --slice` document — refuses only if *that* slice has an error, or the key is unknown |
| `coverage` | `{ file, testsDir, includeReady?, slice? }` | The `em coverage --tests <dir> --json` document: per-slice, per-invariant citation status |
| `status` | `{ files, testsDir?, repo? }` | The `em status <files...> --json` document: state-of-the-system rollup across one or more models; when a `system.yaml` sits above the first file, the `system` block carries the consumer-adaptation count (MIL-239); `engagements` counts the open engagements beside the models (MIL-268); `roster` (status schema 1.12, GH #259) is `present`/`absent`/`invalid` for the first model |
| `query` | `{ files, verb, event?, of?, depth?, pattern?, status?, context?, persona?, tag?, storyline?, repo?, id?, testsDir?, name?, from?, to? }` | The `em query <verb> <files...> --json` document: deterministic graph queries (consumers/producers/downstream/upstream/slices/invariant/field/path) over the compiled model |
| `system` | `{ manifest? }` | The `em system [<manifest>] --json` document: the 2.0 membership manifest (`system.yaml`, file or directory; omitted = discovery from the server's working directory) with every `consumes` binding resolved against the producer's export — every `public` event/view consumed by another model's translation — plus the org-level context map |
| `system_codeowners` | `{ manifest?, output? }` | The `em system codeowners [<manifest>] [-o <path>] --check --json` document (MIL-234): the CODEOWNERS entries generated from each model's `owner` and each translation's `consumes`, and whether the file already carries them (`status`). Read-only: never writes |
| `system_scope` | `{ target?, base?, staged? }` (git) | The `em system scope [<target>] --base <rev> [--staged] --json` document (MIL-240): the change set mapped to models, `seam-crossing` when it alters a producer's public surface or contract file and a consuming model together, plus the multi-model/greenfield/code-root warnings. A crossing is reported inside the document, not as a tool error |
| `engagement_plan` | `{ file, slug }` | The `em engagement plan <file> <slug> --json` document (MIL-268): the engagement's slices in dependency levels (`loops-to` excluded), each with its `--slice-ready` verdict, branch, base and any hold. Read-only |
| `engagement_foundation` | `{ file, slug, code }` | The `em engagement foundation <file> <slug> --code <dir> --json` document (GH #240): per event the engagement's slices emit or consume, `present` / `incomplete` (`missingFields`, `missingTagFields`) / `missing-event`, from a text scan of `code`. Read-only |
| `engagement_status` | `{ file, slug }` | The `em engagement status <file> <slug> --json` document (MIL-268): the Ledger joined with each doc's status, plus `closable`. Read-only: the Ledger is written only by `em engagement set` |
| `engagement_brief` | `{ file, slug, slice?, unit?, inlineContext? }` | The `em engagement brief <file> <slug> [--slice <key>] [--inline-context] --json` document (GH #454): a self-contained per-slice work brief for implementers em does not control — the bound slice doc verbatim (or the model's own elements when there is none), model context from `model.edges`, the public-contract surface, a definition-of-done (bindings-manifest skeleton + the conform-check line + the resolved PR title), and the engagement's `context:` documents. One brief per slice unless `slice` narrows it. Read-only |
| `api_check` | `{ file, base? }` (git when `base` is given — see below) | The `em api check <file> [--base <rev>] --json` document (MIL-237): is the committed contract current, plus each public-surface change since `base` annotated additive/breaking |
| `api_surface` | `{ file }` | The `em api surface <file> --json` document (GH #448): the model's public commands/events/views plus reachable declared types, each field's public type resolved — the companion-tool interface to the surface |
| `diff` | `{ oldFile, newFile? }` or `{ oldFile, from, to? }` (git — see below) | The `em diff --json` document: structural changes between two models, or one model across git revisions |
| `glossary` | `{ files, waive_file? }` | The `em glossary --json` document: cross-model term aggregation plus kind/field-type conflicts; `waive_file` moves deliberate field-type conflicts to a `waived` array |
| `changelog` | `{ file, from?, to? }` (git — see below) | The exact markdown `em changelog` prints: the model's git history as a business-readable ledger |
| `conform_scope` | `{ file, repo?, repos?, full? }` (git — see below) | The `em conform-scope --repo <repo>` document: changed paths mapped to slices via the bindings manifest and `implementedIn` |
| `freshness` | `{ file, repo?, repos? }` | The `em freshness <file> --json` document: one model's conformance record — last-conformed revision, commits behind HEAD, slice-PRs behind HEAD, unruled conformance findings |
| `metrics` | `{ file, from, to? }` (git — see below) | The `em metrics <file> --from <rev> --json` document: ratification turnaround, conform cadence + findings, status-vs-reality disagreement, computed from git history over the range |
| `discover_triage_check` | `{ path, source? }` | The `em discover triage-check <path> --json` document: validates a `discovery/prd-triage.json` PRD/spec triage record (GH #295) |
| `conform_findings_check` | `{ path }` | The `em conform-findings check <path> --json` document: shape-validates a `conformance/<date>-findings.json` file (MIL-214; `em slice conform` also reads `<date>-<name>-findings.json`) |
| `conform_bindings_check` | `{ file, repo?, repos?, slice? }` | The `em conform bindings check <file> --repo <repo> [--slice <key>] --json` document (GH #449): verifies each `conformance/bindings/<slice-key>.yaml` against the compiled model and the target repo. Read-only; advisory only |
| `model_version_show` | `{ file }` | The `em model version show <file> --json` document: the model's design version and most recently certified version (MIL-218) — reads only `model-versions/*.json`, never compiles the model |
| `upgrade` | `{ file }` (git — see below) | The `em upgrade <file> --json` document (MIL-219): dry-run only, never applies anything |
| `contract` | *(none)* | The packaged implementation contract (`reference/implement.md`), same as `em contract` |

Each document's shape — field names, `schemaVersion`, diagnostic codes — is documented once, in
[cli.md](cli.md), under the matching CLI flag (`em validate --json`, `em validate --slice-ready
--json`, `em validate --list-issues --json`, `em export`, `em export --slice`, `em contract`).
This page doesn't re-document those shapes; it only documents the MCP-specific wiring (tool
names, inputs, error behavior).

### `validate`

Same document as `em validate <file> --json`: a pass/fail summary plus every diagnostic (code,
message, line, refs, `usageCategory`). This is the tool to reach for first — it's the only one
that still returns a useful document when the model has errors.

With `shape: true` (GH #282) the same tool returns the document `em validate <file> --shape --json`
prints instead: `shapeSchemaVersion` `1.1`, one entry per shape-family lint with its `findings` (message,
line, refs), `waived` and `accepted` arrays, never a failure. `waiveFile` (a path; only with `shape`) baselines
accepted slice keys, as `--waive-file` does. See [cli.md](cli.md#--shape-gh-282).

Both documents read the `shape-accepted:` / `accepted:` bullets of `.event-modeling.md`
`## Decisions log` beside the model, as the CLI does (GH #595,
[validation.md](validation.md#accepted-findings)): an accepted finding is listed under `accepted`
and not counted, and a bullet that does nothing is listed under `acceptedNotes` (there is no
stderr here, so that array is where a stale bullet shows).

### `slice_ready`

Same document as `em validate <file> --slice-ready <sliceKey> --json`: the 6 named gates (doc
bound, frontmatter usable, status `ready-to-implement`, recorded `ratifiedBy`, no unchecked Open Questions,
current contract for a public-touching slice — MIL-238), the
overall `ready` boolean, and the diagnostics behind it. A finding accepted in the Decisions log
(GH #595) is listed under `accepted`, not under `diagnostics`, and never gates. An unknown `sliceKey` is **not** a tool
error here — it's represented in the document itself (`gates: null`, `ready: false`, a
`slice-ready-unknown-slice` diagnostic), exactly like the CLI's own `--json` output.
`continuationOf` (MIL-208) is non-null when `sliceKey` names a continuation slice (an
again-view-only slice with no legacy doc of its own) — the originating slice's export key;
`gates` themselves already resolve straight through to that slice's own doc/status.
`roster` (GH #259) is the path of a [ratifier roster](slice-doc-schema.md#who-may-ratify) to check
`ratifiedBy` against - the CLI's `--roster`; omitted, the nearest `em-policy.yaml` roster (or legacy `ratifiers.yaml`) above the model
is used, and with none nothing changes. A signer it does not permit is a
`ratified-by-not-in-roster` diagnostic (and `ready: false`).

### `slice_sync`

Same document as `em slice sync <file> [<sliceKey>] --check --json` (MIL-266): for each bound slice
doc (or only the one `sliceKey` resolves to), doc status `ok`/`stale`/`no-regions`/`malformed` and
per-region `ok`/`stale`/`missing`/`orphan`. Check-only — the tool never writes; run `em slice sync
<file>` to regenerate stale regions. A model with errors, an unknown `sliceKey`, or a key with no
bound doc is a tool error carrying the CLI's message.

### `list_markers`

Same document as `em validate <file> --list-issues --list-divergences --list-public --json`.
`issues`/`divergences`/`public` each default to `true`; pass `false` to narrow. Errors still
appear in the document's `diagnostics` field regardless of which marker kinds are requested.

### `export_model`

Same document as `em export <file>`. Refuses — a tool error, not a partial document — when the
model has any error-severity diagnostic, matching the CLI's own refusal.

With `docJson: true` (GH #401) the same tool returns the document `em export <file> --doc-json`
prints instead: the structured slice-doc export under its own `schemaVersion` (`"1.0"`,
`DOC_EXPORT_SCHEMA_VERSION` — separate from the model export's schema) — per slice the frontmatter
join plus the parsed sections as data (fields, invariants with ids and a `source` marker,
scenarios, error flows, open questions with deferral state) and the model-level invariant catalog.
`includeHtml: true` (only read with `docJson`) adds each slice doc's rendered HTML body, excluded
by default. Same refusal gate either way. See
[cli.md](cli.md#--doc-json-gh-401).

### `export_slice`

Same document as `em export <file> --slice <sliceKey>`. Refuses only when the named slice
itself has an error, or when `sliceKey` matches no slice in the model — an unrelated slice's
breakage elsewhere never blocks it. Use this to read one already-ratified slice while the rest
of a large, still-WIP model has unrelated errors.

### `coverage`

Same document as `em coverage <file> --tests <testsDir> --json`: for every slice whose joined
doc status is `implemented` (or, with `includeReady: true`, also `ready-to-implement` — MIL-207's
forward-looking report; or, with `slice: "<key>"`, only that one slice whatever its status — the
pre-merge check for a slice under build, MIL-255, same semantics as the CLI's `--slice`: unknown
key is a tool error, a continuation key resolves to its originating slice and `continuationOf`
names it; read the slice entry's `inScope` as well as `ok` — `ok: true` with `inScope: false`
(a draft/reviewed/unbound doc) means nothing was checked, and the tool does not turn that
into an error), each `INV-*` invariant ID the doc's own `## Invariants` / `## Delta`
sections *define* (see **Token format** under
[`em coverage`](cli.md#em-coverage-file---tests-dir) for exactly what counts as a definition),
whether a test under `testsDir` cites it, and every citing `file:line`. A doc with a later
version open over its shipped one is checked against the shipped version's body, read from git
history; its entry's `invariantsFrom` names the version and commit. Refuses (a
tool error) when the model has errors, or when `testsDir` doesn't exist AND at least one doc is
in scope — matching the CLI's own behavior: a fresh scaffold, or a slice ratified but not yet
implemented — whether through a doc-only ratification PR or ratified inline on the same branch
as its build (GH #399, [process.md](process.md#inline-ratification-approval-as-the-ratification-session))
— has zero `implemented` docs and so nothing yet to check, so a missing `--tests` directory
there isn't a defect (MIL-207). This is a *checking* tool, not a *judgment* one: it confirms an ID is cited,
never whether the citing test is good or passing. A continuation slice (MIL-208 — an `again`
view instance with no doc of its own) is excluded from `slices` entirely — its invariants, if
any, live in the originating slice's own doc, already listed under that key.

### `status`

Same document as `em status <files...> --tests <testsDir> --repo <repo> --json` (MIL-163): a
deterministic state-of-the-system rollup across one or more models — slices by lifecycle status,
`driftSignal` breakdown, invariant coverage totals, open `issue` markers + unchecked Open
Questions, and last-conformance commits-behind-HEAD per model. `files` takes one or more `.em`
paths (same resolution convention as every other tool's `file`); `testsDir`/`repo` are optional,
mirroring the CLI's `--tests`/`--repo` flags — `invariants` comes back `null` when `testsDir` is
omitted. Refuses (tool error) when any input model has errors, or when `testsDir` is given but
doesn't exist — matching `em status`'s own CLI refusal. Doc-join warnings
(`binding-missing-file`/`frontmatter-invalid`) reach this tool's `diagnostics` field exactly as
they reach the CLI's stderr-plus-JSON pair — an MCP tool call has no stderr channel of its own,
so the document is the only place they surface here. See [`em status`](cli.md#em-status-files)
for the full JSON shape.

### `query`

Same document as `em query <verb> <files...> --json` (MIL-168): scoped, token-cheap graph
answers over the compiled model — 8 verbs selected by `verb`
(`consumers`/`producers`/`downstream`/`upstream`/`slices`/`invariant`/`field`/`path`), each
taking whichever of `event`/`of`/`depth`/`pattern`/`status`/`context`/`persona`/`tag`/`id`/
`testsDir`/`name`/`from`/`to` that verb uses (unused params for a given verb are ignored; a
required-but-missing one is a tool error naming it). `event`/`of`/`from`/`to` accept a stable
export ref or a bare display name; an ambiguous bare name is a tool error listing every
candidate ref, never a guess. Built from the exact same `ModelIndex`/verb functions
(`src/model/queryIndex.ts`, `src/query/verbs.ts`) the CLI's own `query` subcommands call — same
parity contract as every other tool. Refs in `results` are `<modelKey>:<ref>`-qualified whenever
`files` has more than one entry, bare otherwise — `<modelKey>` is the kebab-slug of each file's
declared `model "Name"` (basename fallback), the same key `export_model` returns as `model.key`
and every other em surface uses (see [`em query`'s Cross-model
addressing](cli.md#em-query-verb-files) and [Model-qualified refs](cli.md#model-qualified-refs),
MIL-193). Two files deriving the same key are suffixed `~2`/`~3`, … in `files` order; the CLI
prints a `duplicate-model-key` warning for that on stderr, and — like every other compile
warning under `query` — the tool returns the (identical) JSON document without it. Refuses (tool
error) when any input model has errors, same as `em query`'s own CLI refusal; a legitimately
empty answer (e.g. an event with no consumers) is `results: []`, not an error. See [`em
query`](cli.md#em-query-verb-files) for the full JSON shape, per-verb result fields, and the
legal-connection graph traversal runs over.

### `system`

Same document as `em system [<manifest>] --json` (MIL-194, 2.0 in MIL-235): the membership manifest at `manifest`
(`system.yaml` — YAML or JSON, a file or a directory holding one; resolved relative to the server's working
directory, with each model's `source` resolving relative to the manifest itself; omitted = `*.em` discovery
from the working directory, 1.0 manifests still read with a `system-manifest-outdated` warning) verified against every model it
declares — both endpoints resolve, the `from` is a `public` event/view, the `to` is a
translation/automation-kind element (or a slice holding exactly one) — plus the cross-model lints
(`dangling-public-event`, `unbound-translation`, `undeclared-seam-candidate`) and the
`contextMap` (models as nodes, seams as edges) em-portal renders. Built from the exact same
loader/verifier/builder (`src/cli/systemInputs.ts`, `src/system/verify.ts`,
`src/emit/systemJson.ts`) the CLI calls — same parity contract as every other tool. Verification
reads export JSON only: a `.em` source is compiled to the same document `export_model` returns,
a `.json` source is read as one (schema ≥ 1.10). Refuses (tool error) when the manifest is
unreadable or invalid, or any source can't be read/compiled or has errors — the CLI's own
refusal. A seam that fails verification is **not** a tool error: the document comes back with
that seam's `status: "error"` and its codes, exactly as the CLI prints it (with exit 1). See
[`em system`](cli.md#em-system-manifest) for the manifest format, every check, and the full JSON
shape.

### `api_check`

Same document as `em api check <file> [--base <rev>] --json` (MIL-237), built by the same
`runApiCheck` + `buildApiCheckJson` (`src/cli/api.ts`, `src/emit/apiCheckJson.ts`) the CLI calls.
A stale or missing contract is **not** a tool error: the document comes back with
`current: false` (the CLI prints the same document and exits 1). Refuses (tool error) when the
model has errors, the file is not in a git repository (with `base`), or the revision does not
exist. See [`em api check`](cli.md#em-api-check) for the classification rules and JSON shape.

### `api_surface`

Same document as `em api surface <file> --json` (GH #448), built by the same
`runApiSurface` + `buildApiSurfaceJson` (`src/cli/api.ts`, `src/emit/apiSurfaceJson.ts`) the CLI
calls: the model's public commands, events and views plus every declared type reachable from
their fields, each field's type resolved through the fixed scalar table or a declared type —
the companion-tool interface to the public surface, so a bridge or generator never re-derives
it from `export_model`. Refuses (tool error) when the model has errors — including
`public-field-type-unresolved` — same as `em api generate`. See
[`em api surface`](cli.md#em-api-surface) for the full JSON shape.

### `diff`

Same document as `em diff --json`, in either of its two mutually exclusive forms: pass
`oldFile` + `newFile` to compare two files directly, or `oldFile` + `from` (and optionally `to`)
to diff one file across git revisions. **The git-revision form requires `oldFile` to be tracked
in a git repository** reachable from the server process's working directory — it resolves each
revision's content via `git show <rev>:<path>`, the same as the CLI. `to` defaults to the file's
current on-disk content when omitted. An invalid combination (e.g. both `newFile` and `from`) is
a tool error naming the conflict, mirroring the CLI's own argument validation
(`planDiffArgs`). Refuses (tool error) when either side fails to compile or has validation
errors, same as the CLI. See [`em diff`](cli.md#em-diff-old-new) for the full JSON shape.

### `glossary`

Same document as `em glossary <files...> --json`: element, field, persona, and context terms
aggregated across the given models, plus `kind-conflict`/`field-type-conflict` findings where
the same normalized term disagrees across ≥2 models. Each file is compiled independently, never
merged — same semantics as the CLI. Refuses (tool error) if any file fails to compile or has
validation errors. The optional `waive_file` is `--waive-file` (GH #355): field names listed in it are
excluded from `conflicts` and reported under `waived` (`kind-conflict` is never waived; a missing
file means no waivers). See [`em glossary`](cli.md#em-glossary-files) for the full JSON shape.

### `changelog`

Returns the exact markdown text `em changelog <file>` prints to stdout — **not** JSON, since the
CLI command itself has no `--json` form; the rendered document *is* the artifact, one section per
commit (newest first) with its structural delta and any dated Decisions-log entries woven in.
**Requires `file` to be tracked in a git repository** reachable from the server process's working
directory (the walk is `git log --follow`). `from`/`to` bound the walk, same semantics as the
CLI's flags. See [`em changelog`](cli.md#em-changelog-file) for the full section-by-section
anatomy.

### `conform_scope`

Same document as `em conform-scope <file> --repo <repo>`: the state file's `Last conformance:`
marker, the target repo's changed paths since that revision, each mapped to a candidate slice via
its bindings manifest or its doc's `implementedIn`, and any leftover unmapped paths. **Requires `repo` to be (or be
inside) a git repository**, and `file`'s sibling state file (`.event-modeling.md`) to exist and
parse. `full: true` mirrors the CLI's `--full` flag (scope every `status: implemented` slice,
ignoring `Last conformance:`/changed paths). **Deliberately narrower than the CLI**: the CLI's
`--seed-asis` flag (which writes a `<model>-asis.em` scratch file and touches `.gitignore`) has
no MCP equivalent — this tool never writes anything, keeping every MCP tool in this server
read-only. Use the CLI directly for that step. When `file`'s sibling state file names a
*different* model (a sibling `--seed-asis` scratch copy is the common case), scoping falls back
to full mode and the JSON carries an additional `stateFile: { error }` key, byte-identical to
the CLI's own `--json` output on that path (MIL-179) — the CLI's stderr notice on the same
mismatch has no bearing here, since this tool has no stderr. See
[`em conform-scope`](cli.md#em-conform-scope-file) for the full JSON shape.

### `freshness`

Same document as `em freshness <file> --json` (MIL-164): one model's conformance record — the
exact same `ConformanceEntry` `status`'s `conformance[]` array carries for that model, wrapped in
its own versioned envelope — without pulling in the rest of `em status`'s rollup. Useful for an
agent that only wants to qualify an answer ("per the model, last verified against code N commits
ago") without paying for a full state-of-the-system compile. `repo` is optional, mirroring the
CLI's `--repo` flag. Refuses (tool error) when the model has errors, matching `em freshness`'s
own CLI refusal. See [`em freshness`](cli.md#em-freshness-file) for the full JSON shape.

### `metrics`

Same document as `em metrics <file> --from <rev> [--to <rev>] --json` (MIL-170): the pilot
metrics named in advance — ratification turnaround, conform-cycle cadence + finding counts, and
status-vs-reality disagreement over time — computed from git history over `from..to` (`to`
defaults to `HEAD`, mirroring the CLI). A fourth metric (readiness-gate effect) is not computable
from history; the document always carries `readinessGateEffect: null`. `file` is an anchor `.em`
model, used only to locate `slices/`/`conformance/`/`.event-modeling.md` relative to it — never
parsed or compiled, same as the CLI. Refuses (tool error) when `file` isn't inside a git
repository, or `from`/`to` doesn't resolve to a commit. See [`em metrics`](cli.md#em-metrics-file)
for the full JSON shape.

### `conform_findings_check`

Same document as `em conform-findings check <path> --json` (MIL-214): shape-validates a
`conformance/<date>-findings.json` file — `findingsSchemaVersion`/required fields/enum values/
sorted-unique ids/a ruled finding carrying `resolvedBy`+`resolvedOn` — and reports the finding
count when valid. Read-only; the file itself is written by the conform skill directly (there's no
MCP write tool for it, same as every other write/mutate command). See
[`em conform-findings check`](cli.md#em-conform-findings-check-path) for the full JSON shape.

### `conform_bindings_check`

Same document as `em conform bindings check <file> --repo <repo> [--slice <key>] --json` (GH
#449): verifies each per-slice bindings manifest (`conformance/bindings/<slice-key>.yaml`, see
[bindings.md](bindings.md)) — every bound element's `ref` resolves against the compiled model,
and every bound `file`/`identifier` exists/is found under `repo` (plain substring, never
code-parsed — language-agnostic). `repo` is optional (default: the model's own repository), and
`repos` takes `<id>=<path>` entries for bindings that span repositories, exactly as the CLI's
repeatable `--repo` does (GH #532). Refuses (tool error) when `file` has validation errors, or
`slice` doesn't resolve to a slice in the model. Read-only and advisory only: never wired into
`validate`/`slice_ready`, and (unlike the CLI's `--exit-code`) this tool never fails on a binding
problem — the document's own `ok` field carries that. See
[`em conform bindings check`](cli.md#em-conform-bindings-check-file---repo-path)
for the full JSON shape.

### `discover_triage_check`

Same document as `em discover triage-check <path> --json` (GH #295): validates a
`discovery/prd-triage.json` — schema/rubric version, quotes appearing verbatim in the input
document (`source`, overridable), every statement carrying a category and outcome, modeled and
rewritten ones a group and storyline. Read-only; the skill writes the file directly. See
[`em discover triage-check`](cli.md#em-discover-triage-check-file) for the rules and JSON shape.

### `model_version_show`

Same document as `em model version show <file> --json` (MIL-218): the model's design version
(from `model-versions/*.json`, `null` if never bumped via `em model version bump`) and the most
recently certified version, if any (`{ version, at, on }`). Read-only, and reads only the
manifest files beside the model — never compiles it, so this works even on a model with errors.
See [`em model version show`](cli.md#em-model-version-show-file---json) for the full JSON shape.

### `upgrade`

Same document as `em upgrade <file> --json` (MIL-219): dry-run only — this tool NEVER applies
anything, unlike the CLI's `--apply`. Returns the `from`/`to` em versions, every mechanical step
(`skill-plugin`, `skill-bundle`, `reaction-shape`, `state-file`, `ci-block`, `constitution`, …) with whether it's
applicable and why, and the human list of things no command can safely decide by itself. Requires
`file`'s directory to be inside a git repository (tool error otherwise). Unlike most tools here,
this one does NOT refuse when the model has validation errors — the old pre-1.7.1 two-slice
reaction shape `reaction-shape` migrates is itself such an error, so refusing would make it (and
the `predates-1.6` human item) unreachable for exactly the repos that need them; only a parse
error is a tool error. See [`em upgrade`](cli.md#em-upgrade-file) and
[upgrading.md](upgrading.md) for the full shape and the mechanical-step/human-item catalog.

### `contract`

No input. Returns `reference/implement.md` verbatim, from the skill directory bundled with
whichever `em` package is running — the implementation contract every agent (Claude Code or
not) should read before implementing a slice.

## Trust model

`em-mcp` is a local stdio server, launched by the user's own MCP client configuration — it runs
with exactly the privileges of running `em` in a shell, as the same OS user, with the same
filesystem access. Every tool's `file` (and `coverage`'s `testsDir`) is resolved by the server
process the same way a CLI argument is: relative to its working directory, with **no path
containment**. A client that lets an agent choose these paths freely can point them anywhere the
server process can read.

This is a deliberate choice, not an oversight (PR #101 review): containment/sandboxing is the
MCP client's and the OS's job — scope what the agent can reach via your client's own controls
(working directory, filesystem permissions, container/sandbox boundaries), not by asking `em-mcp`
to second-guess paths it's handed. `em-mcp` stays a thin, predictable data layer over the same
model files the CLI already reads.

## Error behavior

A missing file, a parse error, or (for `export_slice`) an unknown slice key comes back as an
MCP tool error (`isError: true`, with a message explaining what went wrong) — never a process
crash and never a bare protocol-level error. A model *with validation errors* is not a tool
error for `validate`/`slice_ready`/`list_markers`/`upgrade`: those (plus `upgrade`, MIL-219 — see
its own section above for why) are exactly the tools built to work on a broken model.
`export_model`/`export_slice`/`diff`/`glossary`/`conform_scope`/`conform_bindings_check`/`status`/`query`/`system` do refuse on
errors (as tool errors), matching each command's own CLI behavior (`system` refuses only when the
manifest or a model source can't be loaded — a failing *seam* is reported inside the document). The four git-backed tools
(`diff`'s revision form, `changelog`, `conform_scope`, `upgrade`) surface every git failure mode
the same way — not inside a git repository, an untracked file, an unknown revision — as a tool
error with the same message the CLI would print to stderr, never a crash.

## See also

- [cli.md](cli.md) for the full JSON document shapes each tool returns.
- [ai-workflow.md](ai-workflow.md#implementing-outside-claude-code) for the wider agent-neutral
  discovery story this server is part of (`em contract`, the readiness gate, `em export
  --slice`) — MCP is one more route to the same data, not a separate contract.
