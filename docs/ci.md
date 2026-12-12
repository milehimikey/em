# CI recipe

`em validate` is deterministic and side-effect-free, which makes it a natural merge gate: run
it on every `.em` file a pull request touches, and fail the check the same way any other
linter would. This is a copy-paste GitHub Actions workflow that does that, plus an optional
`em export` artifact step for downstream tooling.

**Installed, not just copy-pasted:** `em ci init <model>` (MIL-166, see
[cli.md](cli.md#em-ci-init-model)) scaffolds most of this page's recipe as two ready-to-commit
GitHub Actions files — `em validate` below, `em api check --base` (MIL-237, see
[below](#em-api-check-the-model-owned-contract)), `em slice index --check`, `em coverage --strict`,
`em ledger`, `em skill check`, `em upgrade --check` (advisory, MIL-219 — see
[upgrading.md](upgrading.md)), `em glossary --fail-on-conflicts`, a status-badge rebuild, and
the conformance cadence — in one command, marker-delimited and idempotent the same way `em
skill install` is. The rest of this page stays the reference for what each check does and why;
reach for `em ci init` when you just want it wired.

**Several models:** `em ci init <system.yaml>` (MIL-233) covers every model in the system manifest
with one workflow, adding the contract, CODEOWNERS, consumer-adaptation and scope gates; see
[Multi-model gates](#multi-model-gates).

## Where this fits

Treat a committed `.em` model the same way you'd treat a schema or an OpenAPI spec: it's a
source of truth that other things depend on (diagrams, slice docs, eventually generated code
or `em export` consumers), so a PR that breaks it should fail before merge, not after. `em
validate` only fails on **errors** — model-breaking problems like an unresolved `from` or a
backward-pointing arrow — never on warnings, so the gate doesn't get noisy as a model evolves.
Open questions (`issue "text"`) are warnings by default; `--fail-on-issues` is there if a repo
wants to additionally block on unresolved issues, but that's opt-in, not the default in this
recipe.

## The workflow

```yaml
name: em validate

on:
  pull_request:
    paths:
      - "**/*.em"

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Validate changed models
        run: |
          set -e
          base="${{ github.event.pull_request.base.sha }}"
          head="${{ github.event.pull_request.head.sha }}"
          changed=$(git diff --name-only "$base" "$head" -- '*.em')
          if [ -z "$changed" ]; then
            echo "no .em files changed"
            exit 0
          fi
          status=0
          for f in $changed; do
            echo "::group::em validate $f"
            npx @milehimikey/em validate "$f" || status=1
            npx @milehimikey/em validate "$f" --list-issues
            echo "::endgroup::"
          done
          exit $status
```

Notes on the recipe:

- `paths: ["**/*.em"]` keeps the job from running on PRs that don't touch a model.
- `fetch-depth: 0` on checkout is needed so `git diff` against the PR base works.
- `em validate "$f"` is what actually gates the merge — it exits non-zero on errors.
- `em validate "$f" --list-issues` runs a second time to surface open `issue` clauses in the
  job output (grouped per file); this never fails the build on its own.
- To additionally block merges while any `issue` remains open, add `--fail-on-issues` to the
  first `em validate` call — opt-in, since issues are meant to be visible, not necessarily
  blocking.
- No local install needed — `npx @milehimikey/em` fetches the package for the run.

## Multi-model gates

A repository holding several models (one directory per model, see
[cli.md, Multi-model projects](cli.md#multi-model-projects)) gets four more PR gates on top of the
per-model checks. Together they enforce the seam lifecycle described in
[process.md](process.md#seams-between-models-who-does-what):

| Gate | Job | Fails the PR when | Section |
|---|---|---|---|
| Contract current | `api-check-<key>` (per model) | a model's committed contract is missing or stale | [`em api check`](#em-api-check-the-model-owned-contract) |
| Consumers routed | `codeowners-check` | the committed CODEOWNERS block is missing, stale or unmarked | [Seams](#seams-consuming-teams-on-the-producers-contract) |
| Consumers adapted | `system` | a consumer still reads a field its producer removed, renamed or retyped | [`em system`](#em-system-consumer-adaptation-the-release-blocker) |
| No contract crossing | `system-scope` | one change set alters a contract and a model that consumes it | [`em system scope`](#em-system-scope-the-seam-crossing-gate) |

All four run on pull requests only; all but `codeowners-check` read history and check out with
`fetch-depth: 0`. The API-first readiness gate (`em validate --slice-ready`, MIL-238) is per slice and runs at
handoff, not here; it uses the same "contract current" test as `api-check`. A job that reads its
`--json` `.ready` should print `.blockedBy` beside it (GH #377): `ready` is the six gates plus the
slice's errors plus a short, documented list of gating warnings ([cli.md](cli.md#em-validate-file)),
so it can be `false` with every gate `true`, and `blockedBy` names the codes that did it.

**Generated, not hand-assembled (MIL-233).** `em ci init <system.yaml>` writes all of it as one
`em-ci.yml`: a `validate-`, `api-check-`, `slice-index-`, `coverage-`, `ledger-`,
`upgrade-check-` and `status-badge-<key>` job per model, then one each of `codeowners-check`,
`system`, `system-scope`, `skill-check` and `glossary`. It also writes an `em-conform.yml` that
fans `conform` out over a matrix of model directories (see
[cli.md](cli.md#multi-model-form-em-ci-init-systemyaml); a worked output is committed under
`examples/multi-model/.github/workflows/`). The multi-model form needs a `system.yaml`; it does
not discover models. A managed block is identified by the set of models it names.
`em ci init <other-model>` against a block generated for a disjoint set, or a single model
against a multi-model block, **refuses** (non-zero exit, nothing written to either file) and
names both sets instead of silently replacing or narrowing the block. `--check` reports that
case as `different models` (also non-zero), distinct from `stale`. Pass `--force` to replace
the block deliberately. The generated workflows are plain ASCII and pass `shellcheck` as
generated (written to satisfy `actionlint` too), so a repo that lints its workflows needs no
edits inside the markers.

### `em api check`: the model-owned contract

`em ci init` adds a PR-only job, `api-check`, right after `validate`. It is generated for a
single model too; a multi-model block has one per model (`api-check-<key>`):

```yaml
  api-check:
    name: "em api check (contract current; additive/breaking annotation)"
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Check the generated contract is current
        run: |
          base="${{ github.event.pull_request.base.sha }}"
          npx @milehimikey/em@<version> api check "<model>" --base "$base"
```

It **fails only when the committed contract** (`<model dir>/contracts/<model key>.tsp`) is
missing or differs from a fresh `em api generate`: commit the regenerated file with the model
change. The `additive: …` / `breaking: …` lines it prints for every public-surface change since
the PR base are annotation for the reviewer, never a gate (see
[cli.md](cli.md#em-api-check) for the classification table). The next section routes the
contract file to the teams that consume it, so a `breaking:` line reaches the right reviewer.

### Seams: consuming teams on the producer's contract

A `consumes` ref (see [dsl.md](dsl.md#consuming-another-models-public-surface)) is a promise
between two teams, and the contract file is where that promise is written down. CODEOWNERS can
make the platform enforce it: list every consuming team on the producer's contract file and a
change to the public surface cannot merge without them. Because the contract carries no source
hash, an edit that leaves the public surface alone leaves the file alone, so consumers are only
summoned by real contract changes.

`em` generates the entries instead of asking you to maintain them. Give each model an owner, then
generate:

```text
model "Checkout" owner "@example/storefront"     # in checkout.em
em system codeowners                             # writes the managed block into CODEOWNERS
em system codeowners --check                     # CI: exit 1 on missing / stale / no-markers
```

```text
# GENERATED:em-codeowners:start
/models/checkout/ @example/storefront
/models/checkout/contracts/checkout.tsp @example/storefront @example/warehouse
/models/fulfillment/ @example/warehouse
# GENERATED:em-codeowners:end
```

Everything outside the markers is yours and stays byte-for-byte as it was, including an existing
`slices/**` ratification rule ([below](#codeowners-routing-ratification-review); restated after
the directory entry so it keeps winning, see [cli.md](cli.md#em-system-codeowners)). Wire it in
three steps:

1. **Commit the generated block**, and re-run `em system codeowners` whenever an `owner` or a
   `consumes` changes. The generated `codeowners-check` job runs `em system codeowners --check .`
   (MIL-231; single-model workflows have no seams, so no such job) and fails the PR on a missing,
   stale or unmarked block.
2. **Use handles CODEOWNERS accepts**: `@user`, `@org/team`, or an email. Teams must have write
   access to the repository, or GitHub ignores the line.
3. **Enable branch protection** on the default branch: *Require a pull request before merging*,
   then *Require review from Code Owners*. Without it the file is advisory, and so is every
   gate on this page that says "review is the override".

Models can only be routed by directory. Keep one directory per model; a model sharing a
directory with another cannot be separated.

### `em system`: consumer adaptation, the release blocker

The `system` job runs `em system .` (the root `system.yaml`, or discovery when there is none).
Besides the both-ends-of-a-flow checks (every `consumes` ref resolves to a `public` element) it
runs the consumer-adaptation check (MIL-239): every `consumes` binding's consuming translation is
compared with the producer's public element at HEAD, and a field the consumer declares that the
producer removed, renamed or retyped fails the job with `consumer-not-adapted`. The message names
the consumer, the producer element, the fields and the producer commit, so the producer's PR
cannot merge until the consumer's field block is updated (in the same PR or a prior one). A
producer change that only adds fields stays green: consumers tolerate unknown fields, as the
generated contract's doc comment says. `em status` reports the same count as
`system.consumerNotAdapted` without failing.

### `em system scope`: the seam-crossing gate

The `system-scope` job runs the scope gate:

```yaml
      - name: Check the change set against the seams
        run: |
          base="${{ github.event.pull_request.base.sha }}"
          npx @milehimikey/em@<version> system scope --base "$base"
```

It exits 1 on a **contract crossing** and nothing else: the PR changes a producer's public
surface or contract file and, in the same change set, the design directory of a model that
consumes it. Other multi-model change sets, new public surface with no consumer yet, and code
spanning a seam are warnings. Files changed only by `Em-Upgrade:` commits (`em upgrade --apply`)
are exempt. See [cli.md](cli.md#em-system-scope) for the rules.

**Review is the override.** There is no flag or trailer to skip the gate. A change that must
cross goes through the people who consume the contract, whom the generated CODEOWNERS block
lists on the producer's contract file. The producer's contract change merges with their
approval, and the consumer's adaptation follows in its own change set.

## `em export` as the artifact step

Once validation passes, `em export <file.em> -o <file.json>` produces a versioned JSON
snapshot of the model — the shape downstream tooling (dashboards, generators, an MCP server)
should consume instead of re-parsing the `.em` DSL. A natural extension of the job above is
an artifact-upload step per changed file:

```yaml
      - name: Export changed models
        run: |
          for f in $changed; do
            out="${f%.em}.json"
            npx @milehimikey/em export "$f" -o "$out"
          done

      - uses: actions/upload-artifact@v4
        with:
          name: em-exports
          path: "**/*.json"
```

`em export` is deterministic (same source text -> byte-identical JSON) and refuses to export
when the model has errors, mirroring `em validate`'s gate — so it's safe to run right after
the validate step with no extra error handling. See [cli.md](cli.md#em-export-file) for the
schema.

`em diff --from <rev> --json --exit-code` is the machine-readable counterpart for a change
gate — one JSON document on stdout, exit 1 when the model actually changed. See
[cli.md](cli.md#em-diff-old-new).

When a repo holds more than one `.em` model, `em glossary <files...> --fail-on-conflicts`
adds a vocabulary-consistency gate the same way (also wired by default in the `em ci init`
scaffold): opt-in, off by default in a hand-assembled workflow, exits non-zero only
when the same term is used inconsistently across models (a different element kind, or a
different field type). Add it as its own step once changed-files detection covers every
`.em` file in the repo, not just the ones a PR touched — a conflict can be introduced by
either side of a rename, so scoping the check to the diff alone can miss it:

```yaml
      - name: Check glossary consistency across models
        run: npx @milehimikey/em glossary $(git ls-files '*.em') --fail-on-conflicts
```

Names that legitimately differ per bounded context (`status`, `reason`) go in
`glossary-waivers.txt` (one `field reason` per line: the first word is the field name, the rest is a free-text reason; `#` comments) and are passed with
`--waive-file glossary-waivers.txt`; the `em ci init` preset already passes the flag, resolved
next to the model for a single-model repo and at the repo root for a multi-model one. A missing
file means no waivers, so the flag is safe before the file exists, and `ci-block` regenerates the
job when you upgrade.

See [cli.md](cli.md#em-glossary-files) for the conflict rules, the waiver contract and the `--json` schema.

## `em ledger` (opt-in)

Opt-in here means: not part of `em validate`, so add it yourself if you're hand-assembling a
workflow. `em ci init` wires it in by default as its own PR gate — the preset's opinion is that
once a repo has `slices/*.md` docs at all, ledger agreement is worth enforcing from the start.

`em ledger` (MIL-89) checks that a slice doc's `version:` frontmatter field and its content
(body + lineage refs) change together between two git revisions — a version bump with
no real content change, or a content change at the same version of a *shipped* version, is a
ledger bug (see [slice-doc-schema.md](slice-doc-schema.md)). Since 1.23.0 a same-version change
is clean before the version ships (`em slice revise` reopens it at the same `version:`) and when
it is a recorded `em slice amend`; see [cli.md](cli.md#em-ledger-file). Unlike the `em validate` job above, this needs
git history to compare revisions, so it's **deliberately not part of `em validate`** — that
command stays a fast function of the current tree (see
[validation.md#lineage](validation.md#lineage)). It's its own opt-in step, only worth adding
once your team has decided version/content agreement should be enforced rather than left to
review discipline:

```yaml
      - name: Check slice doc version/content agreement
        run: npx @milehimikey/em ledger model.em --from "${{ github.event.pull_request.base.sha }}"
```

Add this alongside the `actions/checkout@v4` step above (it already sets `fetch-depth: 0`,
which this needs too). `--from` compares the PR base against the current working tree (the PR
head, once checked out); `em ledger` exits non-zero on any mismatch — every finding is a
defect once you've opted into running this check, so unlike `em diff`/`em glossary` there's no
separate `--exit-code`/`--fail-on-*` opt-in flag. See
[cli.md](cli.md#em-ledger-file) for the full flag/output reference and `--json` shape.

**Waiving a formatting-only PR from CI (MIL-185).** A doc reformat with zero semantic change
(a template migration, a Markdown re-render) trips `ledger-content-without-version-bump`
correctly-by-rule, but bumping `version:` for it is the wrong fix — it detaches an
already-`implemented` doc from the version its `implementedIn` link actually shipped. Rather
than override the gate (which leaves no record of *why*), add an `Em-Ledger-Waive: <slice-key>`
trailer to the commit that does the reformat — the CI recipe above reads trailers from every
commit in the checked range automatically, no workflow change needed:

```
MIL-156: reformat slice-doc Given/When/Then rendering, no semantic change

Em-Ledger-Waive: checkout
Em-Ledger-Waive: apply-discount
```

The waived findings still print in the job log (`waived: slice "checkout": ... (waived by
trailer <sha>)`), so the exception is visible in the PR, not silent — only the exit code is
excused. A version regression or a bump with no real content change is **never** waivable this
way; only `ledger-content-without-version-bump` is. For a one-off manual run, `--waive
<slice-key>` does the same thing without a commit trailer — see
[cli.md](cli.md#em-ledger-file) for both forms.

## `em slice sync --check` (opt-in)

Since 1.19.0 `ratifiedHash` covers the authored text only (GH #347), so neither
`--check-signed-bodies`, `--slice-ready` nor `em ledger` notices a generated region of a signed
doc drifting from the model (or a hand edit inside one); a team that wants that caught in CI adds
`npx @milehimikey/em slice sync model.em --check` as a step (exit 1 on any stale doc; see
[cli.md](cli.md#em-slice-sync-file-key)).

## `em refs` (opt-in)

`em refs` (GH #258) checks that every commit a slice doc records — `ratifiedRef:`,
`shippedRef:`, a bare `conformedAt:` — still resolves and is reachable from the target branch.
Under squash or rebase merges the ratification's PR-branch `HEAD` is orphaned once the branch is
deleted, and nothing else in `em` would notice (see
[cli.md](cli.md#em-refs-file---reachable-from-rev) for the four outcomes). Like `em ledger` it
reads git, so it is its own opt-in step, not part of `em validate`:

```yaml
      - name: Check recorded refs are reachable from the base branch
        run: npx @milehimikey/em refs model.em --reachable-from "origin/${{ github.event.pull_request.base.ref }}" --waive-file refs-baseline.txt
```

Needs the same `fetch-depth: 0` checkout the ledger step needs — on a shallow clone every ref is
`undecidable` and the job fails rather than passing vacuously. `--waive-file refs-baseline.txt` is
optional: a missing file means no waivers, so the line is safe to add before anyone has needed a
baseline. When a repo adopts the check with squash-merged ratifications already in its history,
put those slice keys in the baseline (one per line, `#` comments allowed) so the job fails only on
new dangling refs; waived results still print in the log. The lasting fix is upstream: ratify with
`--no-ref` and certify with `--at <kind>:<id>` in a squash/rebase repo — the hash identifies the
signed content, the ref was only ever an address.

## `em inline-check` (opt-in)

`em inline-check` (GH #496) reports a slice ratified in the same change set as implementation code
when `em-policy.yaml`'s `ratification.inline` forbids it ([cli.md](cli.md#em-inline-check-file---base-rev),
[policy.md](policy.md)). It is advisory unless the policy says `inline-violation: error`. `em ci
init` does not generate it; add one step to the pull-request job (same `fetch-depth: 0` checkout
the ledger step needs):

```yaml
      - name: Check slices were ratified the way policy allows
        run: npx @milehimikey/em inline-check model.em --base "origin/${{ github.event.pull_request.base.ref }}"
```

## `em conform bindings check` (opt-in)

GH #449: verifies every per-slice bindings manifest (`conformance/bindings/<slice-key>.yaml`,
see [bindings.md](bindings.md)) against the checked-out code — each bound element's `ref`
resolves against the model, each bound `file`/`identifier` exists/is found (plain substring,
never code-parsed). Same posture as `em refs` above: advisory by default (exit 0 always), and
`--exit-code` is what turns a binding failure into a job failure, so adopting the check and
turning it into a gate are two separate, deliberate steps.

```yaml
      - name: Check per-slice bindings manifests
        run: npx @milehimikey/em conform bindings check model.em --repo . --exit-code
```

Needs no git history and no `fetch-depth: 0` — `--repo` just needs to be the checked-out
working tree (it doesn't even need to be a git repository). Bindings files are themselves opt-in
per slice: a model with none yet still passes (`0 file(s) checked`), so this step is safe to add
before any slice has one. See
[cli.md](cli.md#em-conform-bindings-check-file---repo-path) for the full flag/output reference
and `--json` shape.

**Gating a ticket-driven agent's PR, end to end.** The job above is one step of a longer loop for
an implementer that can't run `em` at all — a cloud agent fed by Jira/Linear tickets. See
[external-implementers.md](external-implementers.md) for the whole five-step recipe: the brief
that composes the ticket, the bindings file as the ticket's definition-of-done, this gate plus
`em validate`/`em api check` on the agent's PR, the scoped conform walk after it merges, and
certification with a kinded `conformedAt`.

## A code repository: run em at the model's pin

Since 1.24.0 (GH #546). When a model's code is in another repository
([code-map-schema.md](code-map-schema.md)), that repository may want an `em` check of its own,
most usefully the bindings check for the bindings that point into it. **There is one em pin for
a system, and it is the model repository's `.em-version`.** A code repository does not carry a
version of its own.

Since 1.25.0 (GH #615) `em ci init` generates that workflow. Run it **in the model's
repository**, once per code repository, naming the repository by its id under `repos:`:

```bash
cd storefront-model
em ci init checkout/checkout.em --for-repo checkout-svc
# installed ../checkout-svc/.github/workflows/em-bindings.yml
# commit it in checkout-svc. A private model repository needs the Actions secret EM_REPOS_TOKEN there …
```

It writes `.github/workflows/em-bindings.yml` into the checkout of `checkout-svc` on this
machine, found the way every command finds a repository
([cli.md](cli.md#how-a-repo-id-resolves)). Commit the file there. With no checkout here, pass
`--out <path>` and copy the file in. The command writes nothing in the model's repository.

The job it generates:

```yaml
jobs:
  em-bindings:
    runs-on: ubuntu-latest
    steps:
      - name: Check out this repository as checkout-svc
        uses: actions/checkout@v4
        with:
          path: checkout-svc
      - name: Check out the model's repository
        uses: actions/checkout@v4
        with:
          repository: acme/storefront-model
          path: em-model
          token: ${{ secrets.EM_REPOS_TOKEN || github.token }}
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Check this repository's bindings at the em version the model pins
        run: |
          # for each model: read the nearest .em-version at or above it in em-model, then
          npx -y "@milehimikey/em@$version" conform bindings check "$model" \
            --repo "checkout-svc=checkout-svc" --only-repo "checkout-svc" --exit-code
```

- **Two checkouts, side by side.** This repository goes to a directory named after its repo id
  and the model's repository to `em-model/`, both in the workspace. Neither is inside the other.
- **The model repository's remote** is not in `system.yaml`, which records the code
  repositories. `em ci init` reads it from the `origin` of the model repository it is run in;
  `--model-remote <remote>` says otherwise. The checkout takes the model repository's default
  branch.
- **No em version is written in the file.** The step reads the model repository's `.em-version`
  (the nearest one at or above the model, as `em` itself does) and installs exactly that
  version. So the file does not change when `em` is upgraded, and `em upgrade` has no step for
  it. The pin has to be 1.25.0 or later: `--only-repo` is new in that version.
- **No `.em-version` in the model's repository: the job fails.** It prints
  `the model's repository pins no em version: there is no .em-version at or above <model>` and
  stops before any `em` runs. It does not fall back to the latest `em`. A file that holds
  anything but a version fails the same way. Commit `.em-version` in the model's repository.
- **Only this repository's bindings.** `--only-repo checkout-svc` leaves out the bindings in
  other repositories, so the job needs no checkout of them
  ([cli.md](cli.md#em-conform-bindings-check-file---repo-path)). A bindings file that cannot be
  read, and a binding that names no repository in a slice whose code is in several, still fail:
  they may be this repository's.
- **Which models.** Every model, of those the command was given, whose code map places an
  element in the repository. Give it the `system.yaml` to cover all of them.
- **Triggers.** `pull_request` on the roots the code map places this repository's code under
  (`src/orders/**` above) plus the workflow file, and `workflow_dispatch`. When any of that code
  is at the repository's root there is no path filter. No model artifact is in the filter: this
  is not the model's repository. The `on:` block is outside the markers and is written once;
  change it when the code map's roots for the repository change.
- **What it catches.** A pull request in the code repository that renames or removes something
  a bindings file points at. The bindings of a slice being built are written later, at the
  slice's closing step in the model's repository
  ([external-implementers.md](external-implementers.md#when-the-code-is-in-another-repository)),
  so they are not checked on the pull request that builds it.
- **Refused** (exit 1, nothing written): an id that is not under `repos:`, `self` (the model's
  repository has `em ci init` without the flag), a repository marked
  [`deferred: true`](multi-repo.md#a-repository-built-later), a repository no code map places
  anything in, and a model repository with no `origin` when `--model-remote` is not given.
- **Marker-managed like the other two files.** The job sits between `GENERATED:em-bindings`
  markers. Re-running the command refreshes it, `--check` reports drift, and jobs you add
  around the markers are kept. A file generated for another repository is refused without
  `--force`.
- `em repos check storefront-model/checkout/checkout.em` prints what resolved and which pin is
  in force. It reports no version for a repository that uses the generated workflow.
- **Do not write `@milehimikey/em@<version>` in a code repository's workflow, add it to its
  `package.json`, or give it a `.em-version`.** Each is a second pin that will drift from the
  model's. `em repos check` reports every one it finds, and fails with `--exit-code`.

### The token that reads the model's repository

The checkout of the model's repository passes
`token: ${{ secrets.EM_REPOS_TOKEN || github.token }}`: the same expression, and the same secret
name, as [the conformance job's checkouts](#the-token-that-reads-the-code-repositories). Here
the secret is read in the **code** repository, because that is where this workflow runs.

- **A public model repository needs no setup.**
- **A private one needs the secret in each code repository.** Create a fine-grained personal
  access token whose repository access is the model's repository and whose only permission is
  **Contents: Read-only**, and save it as the Actions secret `EM_REPOS_TOKEN` in the code
  repository. An organisation secret shared with the code repositories does it once.
- The code repository's own checkout uses the workflow's token and needs nothing.
- **A GitHub App token instead.** Swap it in as shown for the conformance job: mint the token
  with `actions/create-github-app-token`, pass it as the checkout's `token:`, and remove the
  two `GENERATED:em-bindings` marker lines so the next run of the command leaves the edit alone.
- **A model repository that is not on GitHub** gets a commented placeholder and a warning, as
  [a code repository does](#a-repository-that-is-not-on-github). Replace the comment with a
  step that clones it to `em-model`, and remove the marker lines. Until then the job fails with
  `no model at em-model/…`.

## `em coverage` (opt-in)

Same "opt-in unless you install the preset" story as `em ledger` above — `--strict` is on by
default in the `em ci init` scaffold, gating the PR rather than only reporting.

`em coverage` (MIL-130) mechanizes `reference/implement.md`'s definition-of-done citation check:
for every slice whose doc `status` is `implemented` (MIL-207), every `INV-*` invariant ID
mentioned in the doc's body must be cited by at least one test under `--tests <dir>`. Advisory by
default — uncovered IDs are reported but don't fail the run — because a freshly-added invariant
with a test still in flight is a normal, transient state, not automatically a defect the way a
ledger mismatch is. `--strict` turns it into a hard CI gate:

Scope starts at `implemented`, not `ready-to-implement` — ratification is the hand-off *before*
implementation, and a `ready-to-implement` doc has, by definition, nothing yet to cite it.
That's also why the generated job is green on a fresh scaffold and on a doc-only ratification
PR: with zero `implemented` docs there's nothing in scope, so a `test/` directory that doesn't
exist yet (Week 0, before any slice has shipped) is tolerated rather than a hard failure. Pass
`--include-ready` for the older, forward-looking report (also counts `ready-to-implement` docs).

```yaml
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Check invariant test coverage
        run: npx @milehimikey/em coverage model.em --tests test/ --strict
```

The job checks out full history (`fetch-depth: 0`): a slice with a later version open over its
shipped one is checked against the shipped version's body, which `em coverage` reads from git. On
a shallow checkout it falls back to the doc as it stands, warns, and asks for the open version's
invariants too.

The generated job runs the default form, which covers only slices already flipped to
`implemented` — it does **not** cover a slice's own PR, since that slice is still
`ready-to-implement` until the merge-time flip. The pre-merge check for the slice under build is
`em coverage <model>.em --slice <slice-key> --tests <dir> --strict` (MIL-255), run by the
implementing agent per `reference/implement.md` §5; it fails only on that slice's uncited
invariants, unlike `--include-ready`, which would fail on every ratified slice nobody has started.

Add this once your team wants "every invariant is cited by a test" enforced rather than left to
review discipline — a natural pairing with the `em validate --slice-ready` gate an implementing
agent already runs before starting work (`reference/implement.md`, §1 and §5). Like `em ledger`,
this needs no git history — it's a pure function of the current tree (the doc bodies plus the
test tree), so unlike `em ledger` it doesn't need `fetch-depth: 0` on checkout. See
[cli.md](cli.md#em-coverage-file---tests-dir) for the full flag/output reference and `--json`
shape.

## Conformance cadence (advisory)

`em ci init <model>` scaffolds this recipe verbatim as `.github/workflows/em-conform.yml` — the
walkthrough below is what that file does and why.

Once a model's slices are `implemented`, the bundled skill's `conform` phase can check the
codebase against the model on a schedule — drift surfaces as an advisory report, never a
failed build. The pattern is a scheduled job that runs Claude Code headless with the
event-modeling skill installed and asks it to run the phase:

```yaml
name: model-conformance

on:
  schedule:
    - cron: "0 6 * * 1"     # weekly, Monday 06:00 UTC
  workflow_dispatch: {}     # and on demand

permissions:
  contents: read
  issues: write             # the Post report step opens an issue

env:
  MODEL_DIR: docs/model     # wherever the model lives

jobs:
  conform:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4          # the repo holding model + code
      - uses: actions/setup-node@v4
        with: { node-version: 20 }

      - name: Note reports already present
        run: ls "$MODEL_DIR"/conformance/*-report.md 2>/dev/null | sort > /tmp/reports-before

      - name: Run conform phase
        run: |
          npm i -g @milehimikey/em@1 @anthropic-ai/claude-code
          em skill install --force
          claude -p "/event-modeling conform" \
            --allowedTools "Bash(em:*),Bash(git:*),Read,Grep,Glob,Write,Edit"
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}

      - name: Post report
        run: |
          ls "$MODEL_DIR"/conformance/*-report.md 2>/dev/null | sort > /tmp/reports-after
          report=$(comm -13 /tmp/reports-before /tmp/reports-after | tail -1)
          if [ -z "$report" ]; then
            echo "the run produced no new report — nothing to post"
            exit 0
          fi
          gh issue create --title "Model conformance report $(date +%F)" \
            --body-file "$report"
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

Unlike the recipes above, this one installs `em` globally rather than reaching for `npx`: the
agent shells out to a bare `em` of its own accord, so the binary has to be on `PATH` for the
whole run. `em skill install --force` overwrites the copy committed in the repo, so the phase
that runs is the one bundled with the `em` version just installed — drop the `--force` if you'd
rather pin the phase to whatever your repo has committed. `em skill sync` (MIL-93) is the more
precise tool for this exact "always take the latest, no drift check" intent — same
always-overwrite semantics as `install --force`, plus a change report — so newer setups should
reach for `em skill sync` here instead.

If you'd rather **pin** the vendored copy and fail the build when it drifts from whatever `em`
version CI just installed, add `em skill check` as its own gate instead of silently overwriting:

```yaml
      - name: Check vendored skill matches installed em
        run: npx @milehimikey/em skill check
```

`em skill check` exits non-zero on any mismatch — a stale `em-version:` stamp, or content that
diverges from the packaged skill even with a matching stamp (e.g. a hand-edited file). It also
covers the four vendored sub-agent files `.claude/agents/em-{implementer,validator,reviewer,critic}.md`
(`agent-not-installed`, `agent-content-drift`, MIL-269) and never looks at any other agent in that
directory.

**The em plugin (MIL-231).** The `skill-check` job in the `em ci init` preset covers both ways of
having the skills. It runs `em skill check --ci` when the repo vendors the bundle
(`.claude/skills/event-modeling/`) **or** pins the plugin in `.claude/settings.json` (an
`extraKnownMarketplaces` key `em-<major>-<minor>-<patch>`); a repo with neither skips it with a
message. For a plugin repo the job first registers the pinned plugin on the runner (installs the
Claude Code CLI, then the two `claude plugin` commands for the generating em version), because
`--ci` makes "the plugin is not registered on this machine" a failure — outside CI that finding is
only a stderr hint. The check then verifies the settings pin (key version and `ref` equal `v` + the
em that CI runs, plugin enabled) and the registration. A pin left on an older em after an upgrade
fails the PR with `plugin-pin-mismatch`. The scheduled conform workflow follows the same signal: a
plugin repo installs the pinned plugin and runs `/em:conform`; any other repo keeps
`em skill install --force` and `/event-modeling conform`. See
[cli.md](cli.md#em-skill-check-path) for the full flag/output reference and `--json` shape.

`em upgrade <model>.em --check` (MIL-219, wired by default in the `em ci init` scaffold) is the
broader advisory version of the same idea: it exits non-zero only on a HARD incompatibility (an
unparseable state file, or an old `.em` shape `em migrate` itself refuses) rather than on every
drift signal — a repo with mechanical steps left to apply, or human items to work through, stays
green. See [upgrading.md](upgrading.md) for the full step/human-item catalog and the
release-by-release ledger of what changed.

Ground rules, matching the phase's own stance (see
`.claude/skills/event-modeling-conform/reference/conform.md` once the skill is installed):

- **The job never fails on drift.** Findings land in the report/issue; humans ratify any
  red notes in a normal PR. Fail the job only on infrastructure errors (tool missing, model
  doesn't compile).
- **The report itself is throwaway; the issue is the artifact.** Nothing commits the
  generated `conformance/<date>-report.md`, so the state file's `Last conformance:` line —
  which cites that path — gets written by whoever rules on the findings locally, in the same
  PR that applies them. If you want the file itself kept, add an `upload-artifact` step or
  have the job open a PR instead of an issue.
- **Diff-scoped by default.** The phase reads the state file's `Last conformance:` marker
  and only walks slices whose code changed since — a weekly run on a quiet repo is cheap.
  Note the marker only advances when a human ratifies the run's outcome and commits the
  state-file update, so unratified scheduled runs re-walk the same span rather than
  silently marking it checked.
- **Cadence, not trigger.** Resist wiring this to every push; a schedule (plus manual
  dispatch before a release or stakeholder review) is the intended shape.
- **Know what the structural diff can see.** `em diff` compares what the `.em` declares —
  in a model that declares `{ fields }` on commands but not events (a common style), an
  event-schema change in code is invisible to the structural diff and is caught instead on
  the spec surface, via the slice docs' event field tables. If event-schema drift matters
  to you structurally, declare event fields in the model.
- **Scope the agent's shell.** `--allowedTools` above grants `Bash` only for `em` and `git`;
  an unattended run has an API key and a full checkout in reach, so widen that list
  deliberately rather than passing a bare `Bash`.
- If the model's code is in other repositories, the generated job checks them out: see the
  next section.

### When the model's code is in other repositories

Since 1.25.0 (GH #616). When `system.yaml` declares `repos:` and the model has a
[code map](code-map-schema.md), `em ci init` generates the conformance job with one more
checkout per code repository, and a step that tells `em` where each one is:

```yaml
    steps:
      - uses: actions/checkout@v4                 # the model's repository, at the workspace root
      - name: Check out checkout-svc
        uses: actions/checkout@v4
        with:
          repository: acme/checkout-svc
          path: .em/repos/checkout-svc
          token: ${{ secrets.EM_REPOS_TOKEN || github.token }}
          fetch-depth: 0
          persist-credentials: false
      - name: Map each repo id to its checkout
        run: |
          mkdir -p .em .git/info
          printf '%s\n' \
            'repos:' \
            '  checkout-svc: .em/repos/checkout-svc' \
            > .em/repos.local.yaml
          printf '%s\n' '.em/repos/' '.em/repos.local.yaml' >> .git/info/exclude
```

- **Which repositories.** Every repository the model's code map places an element in
  (`em query slices` shows the places), not every entry under `repos:`. `self` needs no step. A
  repository marked [`deferred: true`](multi-repo.md#a-repository-built-later) is left out. In
  the multi-model form the job checks out the repositories of all the models, in every matrix
  entry.
- **Where.** The model's repository stays at the workspace root, as in a project with one
  repository, and each code repository goes to `.em/repos/<repo id>` inside it.
  `actions/checkout` cannot write outside the workspace, so the side-by-side layout of a
  developer's machine is not available on a runner.
- **How `em` finds them.** The conform phase runs `em` itself, command by command, so no line of
  the workflow can pass `--repo <id>=<path>`. The job writes
  [`.em/repos.local.yaml`](cli.md#emreposlocalyaml) instead, which every `em` command reads and
  which means the same thing. The last line keeps the checkouts and that file out of the model
  repository's `git status`; nothing is committed.
- **Whole history.** `fetch-depth: 0`, because the phase compares each repository with the
  revision recorded for it ([cli.md](cli.md#one-revision-per-repository)).
- **Drift.** The steps are part of the managed block. After a change to `repos:` or to the code
  map that changes the set of repositories, `em ci init --check` reports `em-conform.yml` as
  `stale` and `em ci init` (or `em upgrade`) rewrites it.
- `em ci init` has to compile the model to know its repositories. When the model has errors, or
  `system.yaml` or `code-map.yaml` is invalid, it says so and writes nothing.
- A project with no `repos:`, or a model with no code map, gets the same workflow as before.

#### The token that reads the code repositories

Every generated checkout of another repository passes
`token: ${{ secrets.EM_REPOS_TOKEN || github.token }}`: the `EM_REPOS_TOKEN` secret when the
model's repository has one, and the workflow's own token when it does not.

- **Public code repositories need no setup.** The workflow's own token reads them.
- **Private code repositories need the secret.** The workflow's own token reads only the
  repository the workflow runs in, so the checkout fails with `Repository not found`. Create a
  [fine-grained personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
  whose repository access is the code repositories and whose only permission is **Contents:
  Read-only**, and save it in the model's repository as the Actions secret `EM_REPOS_TOKEN`
  (Settings, Secrets and variables, Actions). One token covers every code repository.
- The token is not left in the checkouts (`persist-credentials: false`): the conform phase runs
  an agent with `git` in reach, and it only reads.

**An organisation: a GitHub App token instead.** A personal token belongs to one person and
expires. An organisation can install a GitHub App with **Contents: Read-only** on the code
repositories and mint a short-lived token in the job. `em` does not generate this; swap it in:

```yaml
      - uses: actions/create-github-app-token@v3
        id: em-repos
        with:
          client-id: ${{ vars.EM_REPOS_APP_CLIENT_ID }}
          private-key: ${{ secrets.EM_REPOS_APP_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
      - name: Check out checkout-svc
        uses: actions/checkout@v4
        with:
          repository: acme/checkout-svc
          path: .em/repos/checkout-svc
          token: ${{ steps.em-repos.outputs.token }}
          fetch-depth: 0
          persist-credentials: false
```

That edit is inside the `GENERATED:em-conform` markers, so the next `em ci init` or `em upgrade`
would put the generated steps back. Remove the two marker lines from `em-conform.yml` to keep
it: a workflow without its markers is yours, `em upgrade` leaves it alone, and
`em ci init --check` reports it as `can't verify`. You then add a checkout by hand when the code
map gains a repository.

#### A repository that is not on GitHub

`em` generates a checkout only for a `remote` on github.com, written as
`git@github.com:owner/name.git`, `https://github.com/owner/name` (with or without `.git`) or
`ssh://git@github.com/owner/name.git`. For any other remote, a GitHub Enterprise host included,
it does not guess. `em ci init` prints

```
warn: em ci init: repo "legacy" (git@gitlab.example.com:acme/legacy.git) is not on github.com - .github/workflows/em-conform.yml has a commented placeholder where its checkout goes; add the clone step by hand (docs/ci.md#a-repository-that-is-not-on-github)
```

and the job carries a comment where the step would be:

```yaml
      # repo "legacy" (git@gitlab.example.com:acme/legacy.git) is not on github.com, so no checkout was
      # generated for it. Until a step puts it at .em/repos/legacy, em reports its bindings
      # as "has no checkout here". docs/ci.md#a-repository-that-is-not-on-github
      # - name: Check out legacy
      #   run: git clone <url with read access> .em/repos/legacy
```

The repository is already in the mapping file, so the job runs and `em` reports that one
repository as having no checkout. To check it, replace the comment with a step that clones it to
that path, with whatever credentials its host needs, and remove the marker lines as above so the
step is kept.

## Ratifier roster gate (optional)

`ratifiedBy:` and `reviewedBy:` are free text, so a PR can type any name into the frontmatter. They
are a **record** of who signed, not a permission: the git host decides who may approve, through the
[CODEOWNERS rule](#codeowners-routing-ratification-review) below, and that is the primary answer.
This gate is an opt-in for teams with no host enforcement; skip this section if the host enforces
review. With a roster ([`em-policy.yaml`](slice-doc-schema.md#who-may-ratify) `ratifiers:`/`reviewers:`, or a legacy `ratifiers.yaml`) in the repo, **`em roster check
<model>`** is the CI gate: it walks every slice doc and fails (exit 1) when a recorded signer is
not permitted for the slice's contexts - `ratifiedBy` on `ready-to-implement` **and**
`implemented` docs, `reviewedBy` on any doc - or when the roster itself is invalid. `--json`
gives per-doc `results` and `diagnostics` carrying `refs: [<slice key>]`
(`ratified-by-not-in-roster` / `reviewed-by-not-in-roster`); the `grandfathered ...` placeholder is
exempt and counted (exact marker string on a doc with no `ratifiedHash` only; anything else is
checked). Once a repo has re-ratified its grandfathered docs, also run `em validate --slice-ready
<key> --require-ratified-hash`, which closes the marker as a way around the roster. With no roster file it prints "nothing to check" and exits 0.

`em ci init` (and `em upgrade`'s regeneration of the block) emits a `roster` job - `roster-<id>`
per model in the `em ci init <system.yaml>` form - **only when a roster is discovered
for the model** (`em-policy.yaml` with a list, or a legacy `ratifiers.yaml`); a repo without one gets no extra job. Run `em ci init` again after adding the
roster to pick the job up.

`em validate <model> --slice-ready <key>` also reports `ratified-by-not-in-roster`, but only for
the one slice it is asked about and only while it is `ready-to-implement`; it is the handoff
check, not the repo-wide gate. If you opt in, the roster itself is reviewed like any other file, so
add `em-policy.yaml` to the CODEOWNERS rule below as well as `slices/**` - otherwise whoever can
edit the doc can edit the list. Adopt it with `em roster init <model>`.

## CODEOWNERS: routing ratification review

`em slice ratify` (MIL-165) mechanizes the *edit* — flipping `status` to `ready-to-implement`
and recording `ratifiedBy:`/`ratifiedOn:` in one command
([cli.md](cli.md#em-slice-ratify-file-slice-key---by-name)) — but a mechanized edit is still
just an edit: anyone with commit access can run it, or hand-edit the same frontmatter, unless
the platform itself routes the review. A [CODEOWNERS
file](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)
is the mechanical half of that: with **"Require review from Code Owners"** enabled on the
branch's protection rule, GitHub refuses to let a PR touching `slices/**` merge without an
approval from someone the file names — the same enforcement a repo already leans on for any
other reviewed path.

```text
# CODEOWNERS — route slice-doc changes through your designated ratifier(s)
# (docs/process.md#what-ratified-means — the E3 playbook's "ratifier" role, made mechanical)
slices/**  @your-org/ratifiers
```

Notes on the recipe:

- **Route the directory, not the command.** There's no way for CODEOWNERS (or any git hook) to
  distinguish "`ratifiedBy` was set by running `em slice ratify`" from "someone typed the same
  YAML by hand" — both are just a diff to `slices/*.md`. The enforcement point is the *path*:
  every ratification, mechanized or not, touches a file under `slices/**`, so gating that glob
  gates every route to the same edit.
- **List a team, not a person**, where your platform supports it (`@org/team-slug`) — a named
  individual as sole owner becomes a bottleneck (and a single point of failure) the moment
  they're out; GitHub accepts either, but a team survives roster changes without editing the
  file.
- **This is a convention, not something `em` checks.** `em` stays git-only, account-free, and
  server-free (the host, not the tool, decides who is a ratifier; the roster is an optional extra) — CODEOWNERS
  enforcement lives entirely in your git host's branch protection, alongside whatever other
  required reviews and status checks (e.g. the `em validate` gate above) already apply to the
  same PR.
- **Split the glob further** if different slice groups need different ratifiers (e.g. a
  `payments/` swimlane with its own sign-off) — CODEOWNERS matches the *last* pattern that
  applies to a path, so put narrower patterns after `slices/**`, not before it.

For seams between models, the same mechanism routes contract review: `em system codeowners`
generates the entries that put every consuming team on a producer's contract file (see
[Seams: consuming teams on the producer's contract](#seams-consuming-teams-on-the-producers-contract)).
