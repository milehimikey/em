// SPDX-License-Identifier: MIT
// `em coverage` (MIL-130): a mechanical check for reference/implement.md's definition-of-done
// line "every INV-n has a test that cites its ID" — until now a pure honor system, since no `em`
// command related a slice doc's invariant IDs to a test suite. Both sides are stable strings
// (the doc's `INV-*` tokens, a test file's source text), so the citation check is deterministic
// and grep-shaped: extract every invariant ID a slice doc's own Invariants/Delta sections define
// (MIL-149: not every ID its prose merely mentions — a doc narratively citing another slice's ID
// doesn't own it; MIL-155: including a citation embedded inside those very sections, e.g. an
// Invariants bullet's explanation pointing at a sibling slice's ID), then scan a test tree for
// lines that cite it.
//
// Deliberately a *second*, independent reader of doc bodies, alongside `em export`'s doc join
// (docJoin.ts, MIL-91) — not a change to it. `em export`'s frontmatter-only contract is
// untouched: this module never adds a frontmatter field, and it reads `SliceDoc.body` (already
// exposed for `em ledger`'s content comparison, catalog/sliceDoc.ts) rather than reshaping the
// export document. Checks that an ID is *cited*, nothing about whether the citing test is good
// or passing — that stays with review and CI respectively; no judgment mechanized here.
//
// Token format and the ownership-section extraction live in catalog/invTokens.ts since GH #402 —
// a leaf module, so the section-aware doc renderer (catalog/sliceDocRender.ts) can read the same
// grammar without importing this module (which would close an import cycle through
// catalog/sliceDoc.ts). Re-exported below so this module's public surface is unchanged.

import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { collectModelInvariants, NormalizedModel } from "../model/model.js";
import { RefsResult } from "../model/refs.js";
import { continuationOf } from "../model/continuation.js";
import { resolveSliceDocJoin } from "../catalog/docJoin.js";
import { readSliceDoc } from "../catalog/readSliceDoc.js";
import { locateDoc } from "../catalog/docLocate.js";
import { parseSliceDoc, shippedRecordOf, SliceDoc } from "../catalog/sliceDoc.js";
import { GitRunner, realGit } from "./diff-inputs.js";
import { extractInvariantIds, OWNERSHIP_HEADING_RE, ownershipStructuralLines, STRUCTURAL_LINE_RE } from "../catalog/invTokens.js";
import { isContinuationLine } from "../catalog/sliceDoc.js";
import { walkDir } from "../util/walkDir.js";

export { INV_TOKEN_RE, extractInvariantIds } from "../catalog/invTokens.js";

/** Statuses `reference/implement.md`'s coverage gate applies to, by default (MIL-207). Doc
 *  ratification (`draft` -> `reviewed` -> `ready-to-implement`) is the hand-off *before*
 *  implementation, not a claim that implementing code exists yet — a `ready-to-implement` doc
 *  has, by definition, nothing to cite its invariants, so scoping the gate to it made every
 *  ratification PR fail coverage before a line of implementing code (or its test) existed
 *  (`em ci init`'s generated job, gating every PR on `main`). Scope starts at `implemented` and
 *  stays in scope forever after (tests shouldn't regress away from citing an invariant just
 *  because the slice shipped). Anything else (`draft`, `reviewed`, or no doc at all) is out of
 *  scope. */
const IN_SCOPE_STATUSES_DEFAULT = new Set<string>([]); // MIL-283: the default scope is the shipped record, not a status

/** `--include-ready` (CLI `em coverage`; `includeReady` on the MCP `coverage` tool's input)
 *  opts back into the pre-MIL-207 scope — `ready-to-implement` docs included — for a team that
 *  wants the forward-looking report: which invariants will need a citing test once
 *  implementation starts. Never the default, since that's exactly the every-ratification-PR-
 *  is-red behavior MIL-207 fixes. */
const IN_SCOPE_STATUSES_WITH_READY = new Set(["ready-to-implement"]);

function inScopeStatuses(includeReady: boolean): Set<string> {
  return includeReady ? IN_SCOPE_STATUSES_WITH_READY : IN_SCOPE_STATUSES_DEFAULT;
}

/** What `shippedBodyOf` found: the shipped version's body and the commit it was read at, or the
 *  reason it could not be found. */
export type ShippedBody = { ok: true; body: string; version: number; commit: string } | { ok: false; reason: string };

/**
 * The body a doc had at its shipped version, read from git history. A shipped slice whose next
 * version is open (`version:` past `shippedVersion:`) carries the NEXT version's invariants in
 * its body, and no test can cite a rule whose code is not written yet — so the invariants that
 * must stay cited are the shipped version's, and those exist only in history. The body taken is
 * the one at the newest commit, reachable from HEAD, whose frontmatter `version:` is the shipped
 * version: the last state of that version before the next one was opened, amendments included.
 * `--follow` carries the search across a rename (a doc moved into a storyline folder).
 *
 * `shippedRef:` is deliberately not the anchor: it is the ref the version was RATIFIED at, so an
 * amendment made between sign-off and merge is after it, and docs shipped before em 1.15 have
 * none. Every failure is a reason, never a throw; the caller falls back to the doc as it stands.
 */
export function shippedBodyOf(docAbsPath: string, shippedVersion: number, runGit: GitRunner): ShippedBody {
  const dir = dirname(docAbsPath);
  const top = runGit(["-C", dir, "rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return { ok: false, reason: "not in a git repository" };
  const repoRoot = top.stdout.trim();
  const shallow = runGit(["-C", repoRoot, "rev-parse", "--is-shallow-repository"]);
  const isShallow = shallow.status === 0 && shallow.stdout.trim() === "true";
  const log = runGit(["-C", dir, "log", "--follow", "--format=%x00%H", "--name-only", "--", basename(docAbsPath)]);
  if (log.status === 0) {
    for (const entry of log.stdout.split("\u0000")) {
      const lines = entry.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
      if (lines.length < 2) continue;
      const [commit, path] = lines;
      const show = runGit(["-C", repoRoot, "show", `${commit}:${path}`]);
      if (show.status !== 0) continue;
      let past: SliceDoc;
      try {
        past = parseSliceDoc(show.stdout);
      } catch {
        continue;
      }
      if (past.version === shippedVersion) return { ok: true, body: past.body, version: shippedVersion, commit };
    }
  }
  return {
    ok: false,
    reason: isShallow
      ? `shallow clone — history does not reach version ${shippedVersion} (checkout with fetch-depth: 0)`
      : `no commit of this doc at version ${shippedVersion} is reachable from HEAD`,
  };
}

/** A doc's rule-statement label for an id: `**INV-X:**` or `**INV-X**:` — the template's
 *  declaring bullet shape (`- **INV-ORD-1:** rule`). */
const DECLARATION_LABEL_RE = /\*\*(INV-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?::\*\*|\*\*:)/g;

/**
 * MIL-265: the subset of `extractInvariantIds(body)` the doc *restates as a rule* — ids written
 * with the declaring label `**INV-X:**` (or `**INV-X**:`) on a structural line of an ownership
 * section. Used only by `invariants/declared-in-both` (catalog/invariantsValidate.ts): once an id
 * moves into the model, the doc keeps citing it in its Invariants section (`- INV-ORD-1 — why /
 * edge cases`), which `extractInvariantIds` still sees — only re-declaring it with the rule label
 * is the duplication that hint points at. Never used for ownership or coverage.
 */
export function extractDeclaredInvariantLabels(body: string): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const line of ownershipStructuralLines(body)) {
    for (const m of line.matchAll(DECLARATION_LABEL_RE)) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        ids.push(m[1]);
      }
    }
  }
  return ids;
}

/** A declaring label with its rule text: `**INV-X:**` / `**INV-X**:` (an optional parenthesised
 *  qualifier tolerated, `**INV-CAP-1 (idempotency):**`), capturing the rest of the line. */
const DECLARING_RULE_RE = /\*\*(INV-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)(?:\s+\([^)]*\))?(?::\*\*|\*\*:)\s*([^\n]*)/g;

/**
 * GH #286: like `extractDeclaredInvariantLabels`, but also returns the rule text after the label
 * (`- **INV-X:** If `parentId` is set, ...`), trimmed. Since GH #401 (round 3) a soft-wrapped
 * declaring bullet's indented continuation lines are joined into its text with single spaces
 * (`isContinuationLine` — nested elaboration bullets stay excluded, as does everything MIL-155
 * excludes from ID extraction): real docs wrap their rule sentences
 * (examples/order-fulfillment/slices/capture-payment.md's INV-CAP-1), and a single-line capture
 * exported 4 of that estate's 7 catalog entries mid-sentence. Walks the ownership sections
 * line-by-line itself — `ownershipStructuralLines` drops the continuation lines on purpose
 * (MIL-155, so a wrapped line's cross-citation never contributes an ID) and must stay that way
 * for `extractInvariantIds`. Consumers: the advisory `command-second-intent` lint
 * (catalog/invariantsValidate.ts) — unaffected by the join, since `conditionalField` matches
 * patterns anchored at `^` and the join only appends tail text — and `em export --doc-json`'s
 * doc-declared invariant fallback (emit/docJson.ts), which needs the full sentence.
 */
export function extractDeclaredInvariantRules(body: string): { id: string; text: string }[] {
  const seen = new Set<string>();
  const out: { id: string; text: string }[] = [];
  let inOwnershipSection = false;
  let open: { id: string } | null = null; // the entry still accepting continuation lines
  const byId = new Map<string, { id: string; text: string }>();
  for (const line of body.split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(line)) {
      inOwnershipSection = OWNERSHIP_HEADING_RE.test(line);
      open = null;
      continue;
    }
    if (!inOwnershipSection) continue;
    if (STRUCTURAL_LINE_RE.test(line)) {
      open = null;
      for (const m of line.matchAll(DECLARING_RULE_RE)) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const entry = { id: m[1], text: m[2].trim() };
        out.push(entry);
        byId.set(m[1], entry);
        open = { id: m[1] };
      }
      continue;
    }
    if (open && isContinuationLine(line)) {
      const entry = byId.get(open.id)!;
      entry.text = `${entry.text} ${line.trim()}`.trim();
      continue;
    }
    open = null; // a blank line, nested bullet, or column-0 prose ends the wrap
  }
  return out;
}

export interface Citation {
  /** Path relative to the `--tests <dir>` root, POSIX forward slashes — same convention
   *  walkDir() already returns. */
  file: string;
  /** 1-based line number within `file`. */
  line: number;
}

// Directory segments never worth descending into for citations: dependency trees
// (node_modules) and VCS metadata (.git) can be enormous and never contain a test file worth
// scanning. Passed to walkDir() as a skipDir predicate so these subtrees are pruned during
// descent rather than walked in full and filtered out afterward — the skill walkers
// (skillSync.ts/skillCheck.ts) never encounter this problem in the first place, since the
// bundled skill directory they walk never contains a node_modules or .git of its own.
const SKIP_DIR_SEGMENTS = new Set(["node_modules", ".git"]);

/** Cheap binary sniff: a NUL byte anywhere in the first few KB is not valid UTF-8/ASCII text —
 *  every text source file this check cares about (and every test fixture worth citing an
 *  invariant from) will fail this in exactly zero legitimate cases. */
function isLikelyBinary(buf: Buffer): boolean {
  const len = Math.min(buf.length, 8000);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Scan every text file under `testsDir` for lines citing any of `ids`, word-boundary-anchored so
 * `INV-KEY-1` doesn't match inside `INV-KEY-12` (both boundary sides land on a hyphen/alnum
 * transition since the ID alphabet is exactly `[A-Za-z0-9-]`, so no escaping is needed to build
 * the per-ID regex). Returns every citing `{file, line}`, in walk order — a line citing more than
 * one ID is recorded under each. `ids` with zero test-dir mentions still get a `[]` entry, never
 * an absent map key, so a caller never has to guard a lookup with `?? []`.
 */
export function scanTestCitations(testsDir: string, ids: readonly string[]): Map<string, Citation[]> {
  const citations = new Map<string, Citation[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return citations;
  const idPatterns: Array<[string, RegExp]> = ids.map((id) => [id, new RegExp(`\\b${id}\\b`)]);

  for (const rel of walkDir(testsDir, { skipDir: (name) => SKIP_DIR_SEGMENTS.has(name) })) {
    let buf: Buffer;
    try {
      buf = readFileSync(join(testsDir, rel));
    } catch {
      continue; // unreadable (permissions, broken symlink target, ...) — not this check's job
    }
    if (isLikelyBinary(buf)) continue;

    const lines = buf.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const [id, re] of idPatterns) {
        if (re.test(line)) citations.get(id)!.push({ file: rel, line: i + 1 });
      }
    }
  }
  return citations;
}

export interface InvariantCoverage {
  id: string;
  cited: boolean;
  citations: Citation[];
}

export interface SliceCoverage {
  key: string;
  /** The joined doc's `status`, or null when no usable doc was found — carried even for an
   *  out-of-scope slice, for transparency (a reader can see *why* it was skipped). */
  status: string | null;
  /** The resolveSliceDocJoin() `DocReason` behind `status: null` — `"no-doc-bound"`,
   *  `"binding-missing-file"`, or `"frontmatter-invalid"` — or null when the doc joined cleanly
   *  (whether or not the slice ended up in scope; a draft slice with a perfectly good doc still
   *  has `docReason: null`). Lets an out-of-scope reader tell "nothing bound yet" apart from
   *  "bound but broken" without re-running the join themselves. */
  docReason: string | null;
  /** True when this slice's doc was found, its frontmatter usable, and `status` is in scope —
   *  `implemented` by default, plus `ready-to-implement` with `--include-ready` (MIL-207). The
   *  only slices `invariants` is populated for. */
  inScope: boolean;
  /** Which body `invariants` was read from, when it is not the doc as it stands: the shipped
   *  version and the commit that body was read at. Null when the ids come from the doc on disk —
   *  every doc whose `version:` is its shipped version, every doc under `--slice`, and a
   *  `ready-to-implement` doc under `--include-ready`. */
  invariantsFrom: { version: number; commit: string } | null;
  /** Why a doc with a later version open over its shipped one was still read as it stands (no
   *  git, a shallow clone, no commit at the shipped version), or null. The ids then include the
   *  open version's — the report can only over-ask, never drop an owed invariant. */
  invariantsNote: string | null;
  invariants: InvariantCoverage[];
}

export interface CoverageReport {
  slices: SliceCoverage[];
  /** Total invariant IDs across every in-scope slice (sum of `slices[*].invariants.length`). */
  totalInvariants: number;
  /** Of `totalInvariants`, how many have zero citations. */
  uncoveredCount: number;
}

/** One slice's doc-join outcome, cheap to resolve (no test-tree scan) — the bit every
 *  `--tests <dir>` consumer needs to answer "is there anything in scope at all?" before it
 *  decides whether a missing test directory is an error (MIL-207: with zero in-scope docs
 *  there's nothing to cite, so a fresh scaffold's absent `test/` isn't a defect). */
export interface ScopedSlice {
  key: string;
  status: string | null;
  docReason: string | null;
  inScope: boolean;
  /** The bound doc's path (`SliceDocExport.path`) — present even when out of scope or unbound,
   *  same convention as `SliceCoverage.status`/`docReason` above. */
  docPath: string;
}

/**
 * Resolve every slice's doc-join and in-scope status, without touching the test tree. Shared by
 * `buildCoverageReport` (below) and every `--tests` consumer that needs to know, before checking
 * whether `--tests <dir>` exists, whether anything is in scope — so "is there anything to check"
 * has exactly one answer everywhere it's asked (MIL-207: don't fork the leniency logic per
 * consumer). `includeReady` selects `IN_SCOPE_STATUSES_WITH_READY` over the MIL-207 default.
 */
export function resolveScopedSlices(
  model: NormalizedModel,
  refs: RefsResult,
  baseDir: string,
  includeReady: boolean,
  onlyKey?: string,
): ScopedSlice[] {
  // MIL-255: `--slice <key>` scopes the report to one slice, whatever its status — a slice under
  // build is `ready-to-implement` until the merge-time flip, so the MIL-207 default (implemented
  // only) would report `inScope: false` and check nothing, while `--include-ready` would widen to
  // every ratified-but-unstarted slice. Scoped, both ready-to-implement and implemented count, so
  // `--include-ready` is not needed (and is moot) alongside it. `onlyKey` must already be the
  // RESOLVED key (see resolveCoverageSliceKey) — a continuation key never reaches this loop.
  const scopeStatuses = inScopeStatuses(includeReady || onlyKey !== undefined);
  const result: ScopedSlice[] = [];
  model.slices.forEach((slice, i) => {
    const key = refs.sliceKeys[i];
    if (onlyKey !== undefined && key !== onlyKey) return;
    const { doc, continuationOf: continuationOfKey } = resolveSliceDocJoin(
      model,
      refs,
      slice,
      key,
      baseDir,
      (id) => refs.refById.get(id)!,
    );
    // MIL-208: a continuation slice (an again-view-only slice with no legacy doc of its own)
    // has nothing of its own to cite — its invariants, if any, live in the ORIGINATING slice's
    // doc, which already gets its own entry here. Including the continuation key too would just
    // duplicate that entry under a second key.
    if (continuationOfKey !== null) return;
    // MIL-283: "implemented" means a version has shipped (`doc.shipped`, the shipped record — or a
    // pre-1.15 `status: implemented`), not the working status: a slice whose next version is an
    // open draft still has shipped code whose invariants must stay cited. `--include-ready` adds
    // the working status `ready-to-implement` on top, as before.
    const inScope = doc.reason === null && (doc.shipped !== null || (doc.status !== null && scopeStatuses.has(doc.status)));
    result.push({ key, status: doc.status, docReason: doc.reason, inScope, docPath: doc.path });
  });
  return result;
}

/** Result of resolving a `--slice <key>` argument (MIL-255). */
export interface CoverageSliceTarget {
  /** The slice key the report is scoped to: the requested key, or — for a continuation key
   *  (MIL-208) — the ORIGINATING slice's key, since a continuation has no doc of its own. */
  key: string;
  /** The originating slice's key when the requested key was a continuation, else null — same
   *  field `em validate --slice-ready` reports (sliceReadyValidate.ts). */
  continuationOf: string | null;
}

/** Resolve `--slice <key>` against the model's export keys (same convention as `em export
 *  --slice` and `em validate --slice-ready`). Null when no slice has that key — the caller turns
 *  that into an error, never an empty (vacuously passing) report. A continuation key resolves to
 *  its originating slice (MIL-208), whose doc carries the invariants. */
export function resolveCoverageSliceKey(
  model: NormalizedModel,
  refs: RefsResult,
  key: string,
): CoverageSliceTarget | null {
  const idx = refs.sliceKeys.indexOf(key);
  if (idx === -1) return null;
  const continuation = continuationOf(model, refs, idx);
  return continuation
    ? { key: continuation.sliceKey, continuationOf: continuation.sliceKey }
    : { key, continuationOf: null };
}

/**
 * Assemble the full coverage report: for every slice in the model, resolve its doc-join/in-scope
 * status (`resolveScopedSlices`), extract invariant IDs for in-scope slices, then scan `testsDir`
 * once for every ID across the whole model (cheaper than one scan per slice, and citations are
 * looked up per-slice from the single resulting map). `baseDir` is the `.em` file's directory,
 * same convention every doc/note path in `em` uses. `includeReady` (MIL-207, default false)
 * widens scope to also count `ready-to-implement` docs — when false (the default) and nothing in
 * the model is `implemented` yet, `allIds` stays empty and `testsDir` is never read, so calling
 * this with a `testsDir` that doesn't exist yet is safe in that case (see callers' leniency
 * check via `resolveScopedSlices` before this).
 */
export function buildCoverageReport(
  model: NormalizedModel,
  refs: RefsResult,
  baseDir: string,
  testsDir: string,
  includeReady = false,
  onlyKey?: string,
  runGit: GitRunner | null = realGit,
): CoverageReport {
  const scoped = resolveScopedSlices(model, refs, baseDir, includeReady, onlyKey);
  const allIds = new Set<string>();

  // MIL-265: model-declared invariants are read first — each owned by the slice of the element
  // that declares it, whatever any doc's prose says. Doc-body extraction is the fallback: it only
  // contributes ids the model does not declare anywhere (so a model-declared id cited in another
  // slice's doc never cross-credits that slice). A model with no `invariant` line takes exactly
  // the 1.13 path below.
  const modelIdsBySlice = new Map<string, string[]>();
  const modelDeclared = new Set<string>();
  for (const inv of collectModelInvariants(model)) {
    modelDeclared.add(inv.id);
    const key = refs.sliceKeys[inv.element.sliceIndex];
    const bucket = modelIdsBySlice.get(key) ?? [];
    if (!bucket.includes(inv.id)) bucket.push(inv.id);
    modelIdsBySlice.set(key, bucket);
  }

  const withIds = scoped.map(({ key, status, docReason, inScope, docPath }) => {
    let ids: string[] = [];
    let invariantsFrom: SliceCoverage["invariantsFrom"] = null;
    let invariantsNote: string | null = null;
    if (inScope) {
      ids = [...(modelIdsBySlice.get(key) ?? [])];
      // Re-derive the bound doc's key from docPath rather than assuming it's this slice's own
      // — MIL-121's ratified cross-binding can resolve the doc to a DIFFERENT slice's doc, same
      // re-derivation sliceReadyValidate.ts uses for Open Questions.
      const boundKey = docPath.replace(/^slices\//, "").replace(/\.md$/, "");
      const parsed = readSliceDoc(baseDir, boundKey);
      if (parsed) {
        let body = parsed.body;
        // A later version open over a shipped one: the invariants owed are the shipped
        // version's (see shippedBodyOf). The doc as it stands is read instead when the open
        // version is the one being asked about — `--slice` (the pre-merge check of the version
        // under build) and a `ready-to-implement` doc under `--include-ready`.
        const shipped = shippedRecordOf(parsed);
        const askingAboutOpenVersion = onlyKey !== undefined || (includeReady && parsed.status === "ready-to-implement");
        const shippedVersion = shipped?.version ?? null;
        if (shippedVersion !== null && parsed.version !== null && parsed.version > shippedVersion && !askingAboutOpenVersion) {
          const abs = locateDoc(baseDir, `slices/${boundKey}.md`);
          const found: ShippedBody = runGit === null || !abs ? { ok: false, reason: "git history was not read" } : shippedBodyOf(abs, shippedVersion, runGit);
          if (found.ok) {
            body = found.body;
            invariantsFrom = { version: found.version, commit: found.commit };
          } else {
            invariantsNote = `version ${parsed.version} is open over shipped version ${shippedVersion}, whose body could not be read (${found.reason}) — checked against the doc as it stands, version ${parsed.version}'s invariants included`;
          }
        }
        for (const id of extractInvariantIds(body)) {
          if (!modelDeclared.has(id) && !ids.includes(id)) ids.push(id);
        }
      }
    }
    for (const id of ids) allIds.add(id);
    return { key, status, docReason, inScope, ids, invariantsFrom, invariantsNote };
  });

  const citations = scanTestCitations(testsDir, [...allIds]);

  let totalInvariants = 0;
  let uncoveredCount = 0;
  const slices: SliceCoverage[] = withIds.map(({ key, status, docReason, inScope, ids, invariantsFrom, invariantsNote }) => {
    const invariants: InvariantCoverage[] = ids.map((id) => {
      const cs = citations.get(id) ?? [];
      totalInvariants++;
      if (cs.length === 0) uncoveredCount++;
      return { id, cited: cs.length > 0, citations: cs };
    });
    return { key, status, docReason, inScope, invariantsFrom, invariantsNote, invariants };
  });

  return { slices, totalInvariants, uncoveredCount };
}
