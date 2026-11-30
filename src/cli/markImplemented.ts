// SPDX-License-Identifier: MIT
// `em slice mark-implemented` (MIL-103): promotes the lifecycle flip that used to live only in
// em-sdd-bridge's `em-sdd-mark-implemented <slice-key> <pr-url>` (see reference/implement.md §6)
// into `em` itself, the same way MIL-87 promoted `--slice-ready`. Flips `status: implemented`,
// sets `implementedIn: <pr-url>` and writes the shipped record beside it (MIL-284:
// `shippedVersion:`/`shippedRef:`/`shippedOn:`) on the slice doc resolved from the key via the
// SAME note-binding resolution `--slice-ready`/`em export` use (catalog/docJoin.ts's
// resolveSliceDocJoin). Then, only when an Open Question was deferred to v<N+1> (MIL-283), opens
// that next version as a `draft` through `revise.ts`'s `openNextDraft` — the one path on which
// `version:` moves here, and the body changes only to re-open those questions.
//
// Write strategy: surgical index-math splicing on the raw file text, not a parse+re-serialize
// (sliceDoc.ts's own parser is deliberately read-only and drops everything not in its `SliceDoc`
// shape — round-tripping through it would silently destroy comments, key order, spacing, and
// every field this command isn't allowed to touch). `locateFrontmatterInner` finds the fenced
// block's byte range using plain `indexOf` line-walking rather than `split(/\r?\n/)+join("\n")`
// (what sliceDoc.ts's own splitFrontmatter does for parsing) specifically because a split/join
// round-trip would silently normalize CRLF line endings across the WHOLE file the moment we
// write it back — fine for a read-only parse, not for a rewrite that must preserve the body
// byte-for-byte. Everything outside the two edited value spans — including the body, `version:`,
// the other frontmatter keys, and (best-effort) the file's own line-ending style — is copied
// through verbatim via string slicing, never reconstructed from parsed parts.
//
// Ported from the bridge's `src/lib/mark-implemented-doc.ts`, which targets the legacy
// `- **Status:** ...` / `- **Implemented in:** ...` bullet dialect; this module targets the
// canonical frontmatter dialect (MIL-86) instead, and folds in the note-binding resolution the
// bridge's caller (`mark-implemented.ts`) did via a separate `em export` shell-out.
//
// The three primitives above (`fieldLineRegex`/`normalizeFieldValue`/`locateFrontmatterInner`)
// now live in `./frontmatterSurgery.js` (MIL-165) — `ratify.ts` needs the exact same span-finding
// discipline for its own `status`/`ratifiedBy`/`ratifiedOn` edit, so they moved out to a shared
// module rather than being copy-pasted a second time.

import { readFileSync, writeFileSync } from "node:fs";
import { NormalizedModel } from "../model/model.js";
import { RefsResult } from "../model/refs.js";
import { continuationOf } from "../model/continuation.js";
import { resolveSliceDocJoin } from "../catalog/docJoin.js";
import { fieldLineRegex, fieldLineWithEolRegex, insertLineAfterField, locateFrontmatterInner, normalizeFieldValue, replaceFieldValue } from "./frontmatterSurgery.js";
import { openNextDraft } from "./revise.js";
import { clearQueue, readQueue } from "./defer.js";
import { QueuedItem } from "../catalog/deferQueue.js";
import { docAbsPath } from "../catalog/docLocate.js";
import { isRepoId } from "../system/manifest.js";

export type ApplyFrontmatterResult =
  | { ok: true; content: string; changed: boolean }
  | { ok: false; message: string };

/** The status a doc must hold for `mark-implemented` to flip it: ratified, not yet shipped. */
const RATIFIED_STATUS = "ready-to-implement";
const IMPLEMENTED_STATUS = "implemented";

/**
 * Pure text transform: flips `status:` to `implemented` and sets `implementedIn:` to `prUrl` in
 * `raw`'s frontmatter block. Idempotent (re-applying the same URL is a no-op, `changed: false`,
 * `content` returned byte-identical to `raw`); refuses (`ok: false`) rather than overwrite
 * provenance when the doc is already `status: implemented` with a *different* `implementedIn`.
 *
 * MIL-277 (GH #222): refuses any doc that isn't `ready-to-implement` or `implemented`. This
 * command is the step AFTER ratification — the implement contract (§6) and the engagement skill
 * both run it at merge without re-checking status, so without a gate here an agent pointed at a
 * `draft` or `reviewed` slice would record it as shipped with no human sign-off. Same posture as
 * `review.ts`/`ratify.ts` refusing out-of-order statuses; deliberately no escape flag, because
 * `em slice ratify` IS the escape hatch (it has its own `--skip-review`). `implemented` stays
 * legal so the idempotent re-run and the "status already implemented, `implementedIn` missing"
 * repair (MIL-103 AC#5) keep working — neither skips a lifecycle step. MIL-283 widens the
 * idempotent re-run to any doc whose shipped record already names this URL, whatever its working
 * `status` — the merge itself may have opened v<N+1> as a `draft`, and a re-run (the engagement
 * skill's per-level pass, a CI retry) must still no-op rather than hit the gate.
 * No fs access — the caller reads/writes; see `runMarkImplemented` below.
 */
/**
 * MIL-284: the shipped record, written beside `implementedIn:` — `shippedVersion:` (the doc's
 * `version:` now), `shippedRef:` (its `ratifiedRef:`, when it has one) and `shippedOn:`
 * (`shippedOn`, the local date). Each key that already has a line is replaced in place; the rest
 * are inserted right after `implementedIn:`. GH #392: when the doc has no `ratifiedRef:`, an existing
 * `shippedRef:` line (the previous version's) is REMOVED instead, so the record reads as a `--no-ref`
 * ship. Since MIL-283 this record, not `status`, is what
 * every lifecycle reader decides on (`shippedRecordOf` in catalog/sliceDoc.ts), so
 * `shippedVersion:`/`shippedRef:` are ALWAYS written on a real flip — a v2 merge that left a
 * stale `shippedVersion: 1` beside `version: 2` would read as an unshipped delta forever. Only
 * `shippedOn:` depends on the caller: `null` (the pure default, no clock here) skips it. Pure.
 */
function withShippedRecord(inner: string, eol: string, shippedOn: string | null): string {
  const implMatch = fieldLineRegex("implementedIn").exec(inner);
  if (!implMatch) return inner; // unreachable after the edits above; defensive
  const versionMatch = fieldLineRegex("version").exec(inner);
  const refMatch = fieldLineRegex("ratifiedRef").exec(inner);
  const version = versionMatch ? normalizeFieldValue(versionMatch[2]) : null;
  const ref = refMatch ? normalizeFieldValue(refMatch[2]) : null;
  const wanted: [string, string | null][] = [
    ["shippedVersion", version],
    ["shippedRef", ref],
    ["shippedOn", shippedOn],
  ];
  const edits: { index: number; oldLen: number; next: string }[] = [];
  const fresh: string[] = [];
  for (const [key, value] of wanted) {
    const m = fieldLineRegex(key).exec(inner);
    if (value === null) {
      // GH #392: a doc with no `ratifiedRef` must not keep the previous version's `shippedRef:`
      // line -- remove it (line plus its eol) so the record reads as a `--no-ref` ship.
      if (key === "shippedRef" && m) {
        let start = m.index;
        let end = m.index + m[0].length;
        const tail = /^\r?\n/.exec(inner.slice(end));
        if (tail) end += tail[0].length;
        else {
          const head = /\r?\n$/.exec(inner.slice(0, start));
          if (head) start -= head[0].length;
        }
        edits.push({ index: start, oldLen: end - start, next: "" });
      }
      continue;
    }
    if (m) edits.push({ index: m.index, oldLen: m[0].length, next: `${m[1]}${value}` });
    else fresh.push(`${key}: ${value}`);
  }
  if (fresh.length > 0) {
    edits.push({ index: implMatch.index, oldLen: implMatch[0].length, next: `${implMatch[0]}${eol}${fresh.join(eol)}` });
  }
  edits.sort((a, b) => b.index - a.index);
  let out = inner;
  for (const edit of edits) out = out.slice(0, edit.index) + edit.next + out.slice(edit.index + edit.oldLen);
  return out;
}

export function applyImplementedFrontmatter(raw: string, prUrl: string, shippedOn: string | null = null): ApplyFrontmatterResult {
  const trimmedUrl = prUrl.trim();
  if (!trimmedUrl) return { ok: false, message: "a PR URL is required" };
  // Refuse control characters (including an embedded \r/\n, which could splice a multi-line
  // value into the frontmatter and corrupt the fence) and internal whitespace — a URL never
  // legitimately contains either, so this is never a false positive, only a caller bug.
  if (/[\x00-\x1f\x7f\x20]/.test(trimmedUrl)) {
    return { ok: false, message: "PR URL must not contain control characters or whitespace" };
  }

  const range = locateFrontmatterInner(raw);
  if (!range) return { ok: false, message: "no frontmatter block found" };
  const inner = raw.slice(range.innerStart, range.innerEnd);

  const statusMatch = fieldLineRegex("status").exec(inner);
  if (!statusMatch) return { ok: false, message: "no `status:` field found in frontmatter" };

  const implMatch = fieldLineRegex("implementedIn").exec(inner);
  const currentStatus = normalizeFieldValue(statusMatch[2])?.toLowerCase() ?? null;
  const currentImplementedIn = implMatch ? normalizeFieldValue(implMatch[2]) : null;
  const shippedVersionMatch = fieldLineRegex("shippedVersion").exec(inner);
  const hasShippedRecord =
    currentStatus === IMPLEMENTED_STATUS || (shippedVersionMatch !== null && normalizeFieldValue(shippedVersionMatch[2]) !== null);

  // A merge already recorded — the read-both rule `shippedRecordOf` applies: `status: implemented`,
  // or a `shippedVersion:` under any working status (MIL-283 opened the next draft at merge). The
  // same URL is the idempotent no-op; a different one refuses rather than overwrite provenance. A
  // `ready-to-implement` doc over a shipped record is the NEXT version's merge — it falls through
  // to the ordinary flip below, which replaces the link and the record.
  if (hasShippedRecord && currentImplementedIn !== null && currentStatus !== RATIFIED_STATUS) {
    // GH #587: the record may be per repository (`<repo>=<url>`); the same URL is still the no-op.
    if (currentImplementedIn === trimmedUrl || (parseUnitLinks(currentImplementedIn) ?? []).some((l) => l.url === trimmedUrl)) {
      return { ok: true, content: raw, changed: false }; // idempotent no-op
    }
    const nextVersionNote =
      currentStatus === IMPLEMENTED_STATUS
        ? ""
        : `; the doc is \`status: ${currentStatus ?? "(empty)"}\` for its next version — ratify that before marking its merge`;
    return {
      ok: false,
      message:
        `already marked implemented with a different URL (existing: ${currentImplementedIn}, ` +
        `requested: ${trimmedUrl}) — refusing to overwrite${nextVersionNote}`,
    };
  }

  if (currentStatus !== RATIFIED_STATUS && currentStatus !== IMPLEMENTED_STATUS) {
    return {
      ok: false,
      message:
        `doc is \`status: ${currentStatus ?? "(empty)"}\` — mark-implemented applies only to a ` +
        `ratified (\`${RATIFIED_STATUS}\`) doc: run \`em slice ratify <file> <key> --by <name>\` first`,
    };
  }

  // Apply from the highest index first so an earlier edit's index stays valid — same convention
  // the bridge's applyImplementedStatus uses. `implMatch` (if present) always sits at a higher
  // or lower index than `statusMatch`; either way sorting by index descending keeps both safe to
  // splice independently. When implMatch is absent, a fresh line is inserted right after the
  // status line instead of a replacement.
  let updatedInner: string;
  if (implMatch) {
    const edits = [
      { index: statusMatch.index, oldLen: statusMatch[0].length, next: `${statusMatch[1]}implemented` },
      { index: implMatch.index, oldLen: implMatch[0].length, next: `${implMatch[1]}${trimmedUrl}` },
    ].sort((a, b) => b.index - a.index);
    updatedInner = inner;
    for (const edit of edits) {
      updatedInner = updatedInner.slice(0, edit.index) + edit.next + updatedInner.slice(edit.index + edit.oldLen);
    }
  } else {
    const statusInsertEnd = statusMatch.index + statusMatch[0].length;
    const rest = inner.slice(statusInsertEnd);
    // Match the file's own line-ending style for the freshly-inserted line rather than
    // hardcoding "\n" -- on a CRLF doc, `rest` starts with the "\r\n" that used to terminate the
    // status line; reusing it keeps the new line consistent with its neighbors instead of being
    // the one bare-LF line in an otherwise-CRLF file.
    const eol = rest.startsWith("\r\n") ? "\r\n" : "\n";
    updatedInner = inner.slice(0, statusMatch.index) + `${statusMatch[1]}implemented` + `${eol}implementedIn: ${trimmedUrl}` + rest;
  }
  const afterStatus = inner.slice(statusMatch.index + statusMatch[0].length);
  updatedInner = withShippedRecord(updatedInner, afterStatus.startsWith("\r\n") ? "\r\n" : "\n", shippedOn);

  const content = raw.slice(0, range.innerStart) + updatedInner + raw.slice(range.innerEnd);
  return { ok: true, content, changed: true };
}

// ---- GH #539: one pull request per work unit -------------------------------------------------
//
// A slice whose code is in more than one repository ships as one pull request per work unit
// (slice x repository). `implementedIn:` then holds one URL per unit, in the form the per-repo
// conformance revision uses: `<repo>=<url>` pairs, comma-separated, no spaces, in repo-id order.
// Each `mark-implemented --unit <repo>` call records one. Until every unit has its URL the doc
// keeps `status: ready-to-implement` and carries the partial list under `implementedInPending:`;
// the call that completes it is the one that flips the doc, moves the list to `implementedIn:`
// and writes the shipped record — so a slice is never recorded as shipped on half its code, or
// on the previous version's links.

/** `<repo>=<url>,…` -> pairs, or `null` when the value is not that form (a plain URL: a slice
 *  shipped as one pull request, or the previous version's link). A URL may contain `=`. */
export function parseUnitLinks(value: string | null): { repo: string; url: string }[] | null {
  if (value === null || !/^[A-Za-z0-9][A-Za-z0-9._-]*=/.test(value)) return null;
  const out: { repo: string; url: string }[] = [];
  for (const part of value.split(",")) {
    const eq = part.indexOf("=");
    const repo = eq > 0 ? part.slice(0, eq) : "";
    const url = eq > 0 ? part.slice(eq + 1) : "";
    if (!isRepoId(repo) || url === "" || out.some((x) => x.repo === repo)) return null;
    out.push({ repo, url });
  }
  return out;
}

export function formatUnitLinks(links: readonly { repo: string; url: string }[]): string {
  return [...links].sort((a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : 0)).map((l) => `${l.repo}=${l.url}`).join(",");
}

/** The frontmatter key that holds a version's unit links while they are still incomplete. It
 *  is separate from `implementedIn:` because that key keeps naming the PREVIOUS version's pull
 *  requests while the next version is built — the two must not be confused, or a slice could be
 *  recorded as shipped on last version's links. Removed by the call that completes the set. */
export const PENDING_KEY = "implementedInPending";

/** GH #587: the frontmatter key that names the repositories a shipped slice left unbuilt because
 *  `system.yaml` marked them `deferred: true` when it shipped. Written at the flip, shortened as
 *  each of those units is built later, and dropped when none is left. It is the record that a
 *  unit is still to build: a repository the code map adds afterwards is never listed here. */
export const DEFERRED_KEY = "unitsDeferred";

/** The repo ids a slice doc's `unitsDeferred:` lists; `[]` when it has none. */
export function readUnitsDeferred(raw: string): string[] {
  const range = locateFrontmatterInner(raw);
  if (!range) return [];
  const m = fieldLineRegex(DEFERRED_KEY).exec(raw.slice(range.innerStart, range.innerEnd));
  const value = m ? normalizeFieldValue(m[2]) : null;
  if (value === null) return [];
  // Tolerant of a hand edit: a trailing comment, a flow list, a repeated id.
  const ids = value.replace(/\s+#.*$/, "").replace(/^\[|\]$/g, "").split(",").map((r) => r.trim().replace(/^["']|["']$/g, "")).filter((r) => isRepoId(r));
  return [...new Set(ids)];
}

/** Set `unitsDeferred:` to `repos` (after `implementedIn:`), or remove the line when empty. */
function writeUnitsDeferred(raw: string, repos: readonly string[]): string {
  const range = locateFrontmatterInner(raw);
  if (!range) return raw;
  const inner = raw.slice(range.innerStart, range.innerEnd);
  const m = fieldLineWithEolRegex(DEFERRED_KEY).exec(inner);
  const value = [...repos].sort().join(",");
  if (m) {
    const at = range.innerStart + m.index;
    if (repos.length === 0) return raw.slice(0, at) + raw.slice(at + m[0].length);
    return replaceFieldValue(raw, DEFERRED_KEY, value) ?? raw;
  }
  if (repos.length === 0) return raw;
  return insertLineAfterField(raw, "implementedIn", `${DEFERRED_KEY}: ${value}`) ?? raw;
}

export type ApplyUnitResult =
  | { ok: true; content: string; changed: boolean; /** every unit of the slice now has its URL, and the doc is flipped */ complete: boolean; waiting: string[] }
  | { ok: false; message: string };

/**
 * Pure: record `prUrl` for the work unit in `repo`, one of the slice's `allRepos`. Flips the doc
 * (through `applyImplementedFrontmatter`, so every gate there still applies) only when that
 * completes the set. Idempotent on the same URL; refuses a different URL for a unit already
 * recorded, the same rule a one-unit slice holds for its single link.
 */
export function applyUnitImplemented(
  raw: string,
  repo: string,
  prUrl: string,
  allRepos: readonly string[],
  shippedOn: string | null = null,
  /** GH #587: the slice's repositories that `system.yaml` marks `deferred: true` today. */
  deferredRepos: readonly string[] = [],
): ApplyUnitResult {
  const url = prUrl.trim();
  if (!url) return { ok: false, message: "a PR URL is required" };
  if (/[\x00-\x1f\x7f\x20,]/.test(url)) return { ok: false, message: "PR URL must not contain control characters, whitespace or a comma" };
  const range = locateFrontmatterInner(raw);
  if (!range) return { ok: false, message: "no frontmatter block found" };
  const inner = raw.slice(range.innerStart, range.innerEnd);
  const statusMatch = fieldLineRegex("status").exec(inner);
  if (!statusMatch) return { ok: false, message: "no `status:` field found in frontmatter" };
  const status = normalizeFieldValue(statusMatch[2])?.toLowerCase() ?? null;
  const implMatch = fieldLineRegex("implementedIn").exec(inner);
  const shipped = parseUnitLinks(implMatch ? normalizeFieldValue(implMatch[2]) : null) ?? [];
  const pendingMatch = fieldLineRegex(PENDING_KEY).exec(inner);
  // Units of an earlier code map are not this version's record.
  // GH #587: a link recorded for a repository that was deferred afterwards is still a link.
  const pending = (parseUnitLinks(pendingMatch ? normalizeFieldValue(pendingMatch[2]) : null) ?? []).filter((l) => allRepos.includes(l.repo) || deferredRepos.includes(l.repo));
  const waitingAfter = (links: readonly { repo: string }[]): string[] => allRepos.filter((r) => !links.some((l) => l.repo === r));

  if (status !== RATIFIED_STATUS) {
    // Already flipped (or never ratified). The same URL as the shipped record is the no-op
    // re-run; anything else goes through the ordinary path so its refusals speak.
    if (shipped.find((l) => l.repo === repo)?.url === url) {
      return { ok: true, content: raw, changed: false, complete: waitingAfter(shipped).length === 0, waiting: waitingAfter(shipped) };
    }
    // GH #587: a slice that closed while one of its repositories was deferred. Its shipped record
    // names the units that were built; a unit built later is added to it. Nothing else moves:
    // the slice is already implemented, at the version it shipped.
    // Only a unit the doc itself lists under `unitsDeferred:` — a repository the code map gained
    // after the slice shipped is not a unit left for later, and is refused as it always was.
    const leftForLater = readUnitsDeferred(raw);
    if (status === IMPLEMENTED_STATUS && implMatch && shipped.length > 0 && !shipped.some((l) => l.repo === repo) && allRepos.includes(repo) && leftForLater.includes(repo)) {
      const links = [...shipped, { repo, url }];
      const updated = inner.slice(0, implMatch.index) + `${implMatch[1]}${formatUnitLinks(links)}` + inner.slice(implMatch.index + implMatch[0].length);
      const content = writeUnitsDeferred(raw.slice(0, range.innerStart) + updated + raw.slice(range.innerEnd), leftForLater.filter((r) => r !== repo));
      return { ok: true, content, changed: true, complete: waitingAfter(links).length === 0, waiting: waitingAfter(links) };
    }
    const through = applyImplementedFrontmatter(raw, formatUnitLinks([...shipped.filter((l) => l.repo !== repo), { repo, url }]), shippedOn);
    return through.ok ? { ...through, complete: true, waiting: [] } : through;
  }
  const mine = pending.find((l) => l.repo === repo);
  if (mine && mine.url !== url) {
    return { ok: false, message: `unit "${repo}" is already recorded with a different URL (existing: ${mine.url}, requested: ${url}) — refusing to overwrite` };
  }
  const next = [...pending.filter((l) => l.repo !== repo), { repo, url }];
  const waiting = waitingAfter(next);
  const eolAfter = (index: number): string => (inner.slice(index).startsWith("\r\n") ? "\r\n" : "\n");

  if (waiting.length === 0) {
    // The set is complete: drop the pending line and flip. `implementedIn:` — which until now
    // still named the previous version's pull requests, if any — is replaced by this version's.
    let withoutPending = inner;
    if (pendingMatch) {
      const end = pendingMatch.index + pendingMatch[0].length;
      withoutPending = inner.slice(0, pendingMatch.index) + inner.slice(end + eolAfter(end).length);
    }
    const flipped = applyImplementedFrontmatter(raw.slice(0, range.innerStart) + withoutPending + raw.slice(range.innerEnd), formatUnitLinks(next), shippedOn);
    if (!flipped.ok) return flipped;
    // GH #587: the repositories this version leaves unbuilt, on the doc itself.
    const leftUnbuilt = deferredRepos.filter((r) => !next.some((l) => l.repo === r));
    return { ...flipped, content: writeUnitsDeferred(flipped.content, leftUnbuilt), complete: true, waiting: [] };
  }
  const value = formatUnitLinks(next);
  if (mine) return { ok: true, content: raw, changed: false, complete: false, waiting };
  let updated: string;
  if (pendingMatch) {
    updated = inner.slice(0, pendingMatch.index) + `${pendingMatch[1]}${value}` + inner.slice(pendingMatch.index + pendingMatch[0].length);
  } else {
    // Right after `implementedIn:` when the doc has one (a shipped slice building its next
    // version), else right after `status:`.
    const anchor = implMatch ?? statusMatch;
    const end = anchor.index + anchor[0].length;
    updated = inner.slice(0, end) + `${eolAfter(end)}${PENDING_KEY}: ${value}` + inner.slice(end);
  }
  return { ok: true, content: raw.slice(0, range.innerStart) + updated + raw.slice(range.innerEnd), changed: true, complete: false, waiting };
}

export type RunMarkImplementedResult =
  | {
      ok: true;
      path: string;
      changed: boolean;
      /** GH #539, `--unit` only: whether every work unit of the slice now has its URL (the doc is
       *  then flipped), and the repos still waiting when not. */
      complete?: boolean;
      waiting?: string[];
      /** The value now in `implementedIn:`. */
      implementedIn?: string;
      /** MIL-283: set when the merge opened the next version as a `draft` because at least one
       *  Open Question was deferred to it — `version` is the new draft's, `reopened` the count. */
      openedDraft: OpenedDraft | null;
    }
  | { ok: false; message: string };

/**
 * Resolves `sliceKey` to its bound doc via the same note-binding join `--slice-ready`/`em
 * export` use (MIL-121 cross-binding included — the doc actually edited is whichever one the
 * join resolved to, exactly like `sliceReadyValidate.ts` re-deriving its own read from
 * `doc.path`), then reads/applies/writes it. `baseDir` is the `.em` file's directory, same
 * convention every doc/note path in `em` uses.
 */
export function runMarkImplemented(
  model: NormalizedModel,
  refs: RefsResult,
  baseDir: string,
  sliceKey: string,
  prUrl: string,
  shippedOn: string | null = null,
  /** GH #539: record this URL for one work unit — the unit's repo, and every repo the slice has
   *  a work unit in. Absent: the slice is one pull request, as always. */
  unit?: { repo: string; all: readonly string[]; /** GH #587: the slice's deferred repositories. */ deferred?: readonly string[] },
): RunMarkImplementedResult {
  const sliceIndex = refs.sliceKeys.indexOf(sliceKey);
  if (sliceIndex === -1) {
    return { ok: false, message: `no slice with export key "${sliceKey}" in this model` };
  }
  const slice = model.slices[sliceIndex];
  const { doc, continuationOf: continuationOfKey } = resolveSliceDocJoin(
    model,
    refs,
    slice,
    sliceKey,
    baseDir,
    (id) => refs.refById.get(id)!,
  );

  // MIL-208: see runRatify's own comment — a continuation slice has no status of its own.
  if (continuationOfKey) {
    const continuation = continuationOf(model, refs, sliceIndex)!;
    const viewName = model.byId.get(continuation.viewLogicalId)!.name;
    return {
      ok: false,
      message:
        `"${sliceKey}" is a continuation of "${continuationOfKey}" (view "${viewName}" again) — ` +
        `it has no doc of its own; mark-implemented "${continuationOfKey}" instead`,
    };
  }

  if (doc.reason === "no-doc-bound") {
    return {
      ok: false,
      message: `slice "${sliceKey}" has no doc bound via \`note "slices/${sliceKey}.md"\` — bind a slice doc before marking it implemented`,
    };
  }
  if (doc.reason === "binding-missing-file") {
    return { ok: false, message: `slice "${sliceKey}" notes "${doc.path}" but no such file exists` };
  }
  if (doc.reason === "frontmatter-invalid") {
    return {
      ok: false,
      message: `slice doc "${doc.path}" has missing or invalid frontmatter — run \`em validate\` for details`,
    };
  }

  const absPath = docAbsPath(baseDir, doc.path); // GH #421: the doc may sit in a storyline folder
  const raw = readFileSync(absPath, "utf8");
  if (unit !== undefined) {
    const u = applyUnitImplemented(raw, unit.repo, prUrl, unit.all, shippedOn, unit.deferred ?? []);
    if (!u.ok) return { ok: false, message: `${doc.path}: ${u.message}` };
    // What the doc now records for this version: the shipped list once complete, else the pending one.
    const implementedIn = normalizeFieldValue(fieldLineRegex(u.complete ? "implementedIn" : PENDING_KEY).exec(u.content)?.[2] ?? "") ?? "";
    if (!u.changed) return { ok: true, path: doc.path, changed: false, openedDraft: null, complete: u.complete, waiting: u.waiting, implementedIn };
    if (!u.complete) {
      writeFileSync(absPath, u.content, "utf8");
      return { ok: true, path: doc.path, changed: true, openedDraft: null, complete: false, waiting: u.waiting, implementedIn };
    }
    const flipped = nextDraftIfDeferred(u.content, (v) => readQueue(baseDir, sliceKey, v).items);
    writeFileSync(absPath, flipped.content, "utf8");
    if (flipped.openedDraft && flipped.openedDraft.injected > 0) clearQueue(baseDir, sliceKey, flipped.openedDraft.version);
    return { ok: true, path: doc.path, changed: true, openedDraft: flipped.openedDraft, complete: true, waiting: [], implementedIn };
  }
  const applied = applyImplementedFrontmatter(raw, prUrl, shippedOn);
  if (!applied.ok) {
    return { ok: false, message: `${doc.path}: ${applied.message}` };
  }
  if (!applied.changed) return { ok: true, path: doc.path, changed: false, openedDraft: null };
  // GH #587: shipped as one pull request, so this version leaves no unit for later.
  const result = { ...applied, content: writeUnitsDeferred(applied.content, []) };

  // MIL-283: the shipped version is recorded; if the ratified doc deferred any question to the
  // NEXT version, that version is known work — open it as a `draft` right now so the deferred
  // questions are back on the list (and `shippedVersion:` keeps saying v<N> shipped). A doc with
  // nothing deferred stays `implemented` until someone runs `em slice revise`. Only on the real
  // flip (`changed`), never on the idempotent re-run or the missing-link repair of an already
  // implemented doc — those recorded their shipment before.
  // GH #236: a question queued by `em slice defer` while the doc was ratified counts the same —
  // it is injected into the draft, and the queue is cleared once the draft is on disk.
  const next = nextDraftIfDeferred(result.content, (v) => readQueue(baseDir, sliceKey, v).items);
  writeFileSync(absPath, next.content, "utf8");
  if (next.openedDraft && next.openedDraft.injected > 0) clearQueue(baseDir, sliceKey, next.openedDraft.version);
  return { ok: true, path: doc.path, changed: true, openedDraft: next.openedDraft };
}

/** Pure: when `content` (a freshly implemented doc) has a question deferred to v<version+1>,
 *  returns it with the next draft opened (`openNextDraft`); else returns it unchanged. One call:
 *  `openNextDraft` is pure and reports how many questions it re-opened, so "was anything
 *  deferred to v<N+1>" is read off its result rather than decided by a second scan that would
 *  have to agree with it on what the deferral marker looks like. */
export function nextDraftIfDeferred(
  content: string,
  queuedFor?: (version: number) => QueuedItem[],
): { content: string; openedDraft: OpenedDraft | null } {
  const opened = openNextDraft(content, { queuedFor });
  if (!opened.ok || opened.reopened + opened.injected === 0) return { content, openedDraft: null };
  return {
    content: opened.content,
    openedDraft: {
      version: opened.newVersion,
      reopened: opened.reopened,
      injected: opened.injected,
      titles: newlyOpenQuestions(content, opened.content),
    },
  };
}

/** GH #285: what `mark-implemented` opened — the version, the counts, and the titles of the
 *  questions now unchecked that were not before (re-opened deferrals and injected queue items). */
export interface OpenedDraft {
  version: number;
  reopened: number;
  injected: number;
  titles: string[];
}

/** Pure: the unchecked `- [ ]` items present in `after` but not in `before`, as bare titles (the
 *  text before a ` — ` decision trail), in document order. */
function newlyOpenQuestions(before: string, after: string): string[] {
  const unchecked = (raw: string): string[] =>
    raw.split(/\r?\n/).flatMap((l) => {
      const m = /^\s*[-*]\s+\[ \]\s+(.*?)\s*$/.exec(l);
      return m ? [m[1]] : [];
    });
  const seen = new Map<string, number>();
  for (const l of unchecked(before)) seen.set(l, (seen.get(l) ?? 0) + 1);
  const out: string[] = [];
  for (const l of unchecked(after)) {
    const n = seen.get(l) ?? 0;
    if (n > 0) seen.set(l, n - 1);
    else out.push(l.split(" — ")[0]);
  }
  return out;
}

/** GH #285: the multi-line block `em slice mark-implemented` prints after its summary line when it
 *  opened the next draft — a reader of the PR sees `status: draft` and must not conclude the slice
 *  was never marked implemented. Pure; no trailing newline. */
export function formatNextDraftNotice(path: string, draft: OpenedDraft, prUrl: string): string {
  const shipped = draft.version - 1;
  const lines = [
    `opened draft v${draft.version}: ${path} — v${shipped} stays shipped`,
    `  shipped:  v${shipped} (implementedIn: ${prUrl})`,
    `  status:   draft v${draft.version} — the NEXT version, opened because ${draft.reopened + draft.injected} question(s) were deferred to it`,
  ];
  if (draft.titles.length > 0) {
    lines.push("  reopened questions:");
    for (const t of draft.titles) lines.push(`    - ${t}`);
  }
  if (draft.injected > 0) lines.push(`  (${draft.injected} of them injected from the queue, GH #236)`);
  lines.push(
    "  `shipped:` (`shippedVersion:`) is the record of implementation; `status:` is the next version's state.",
    "  A `status: draft` on this PR's slice doc does not mean the slice was not marked implemented.",
  );
  return lines.join("\n");
}
