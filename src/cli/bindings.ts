// SPDX-License-Identifier: MIT
// GH #449: the per-slice bindings manifest — `conformance/bindings/<slice-key>.yaml`, beside the
// model. It is a FILE CONTRACT, not a CLI feature: any implementer that can commit a file can
// write one by hand (see docs/bindings.md for the full schema an em-less agent can author from).
// This module is `em`'s read side only — it never writes a bindings file.
//
// Two halves, both here:
//  - `parseBindingsFile`: shape-validate the YAML (`yaml`'s `parseDocument` + `LineCounter`, the
//    exact approach src/system/manifest.ts already uses for `system.yaml` — no new dependency).
//    Pure: text in, a `BindingsFile` or line-numbered errors out. Never touches the filesystem.
//  - `runBindingsCheck` and friends: `em conform bindings check` — deterministic, grep-level
//    verification that every bound file exists under `--repo` and contains its bound identifier
//    (plain substring, never code-parsed — language-agnostic by construction). Also resolves
//    each element's `ref` against the compiled model's own export refs (model/refs.ts), so a
//    bindings file that drifted from a renamed/removed element is caught as `unknown-ref`
//    rather than silently "passing" because nobody looked at the file content.
//
// Advisory only (GH #449's own words): nothing here is wired into `em validate` or
// `--slice-ready`, and `em conform bindings check`'s exit code stays 0 unless `--exit-code` is
// given — the same opt-in-gate posture as `em refs --reachable-from`.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { LineCounter, parseDocument, isMap, isSeq, isScalar, Node } from "yaml";
import type { RefsResult } from "../model/refs.js";
import { isRepoId, SELF_REPO_ID } from "../system/manifest.js";

/** The bindings-file schema version `em` writes expectations against. There is no writer in
 *  `em` itself (the file contract is hand-authored, or written by any other tool) — this is
 *  purely what `parseBindingsFile` accepts. */
export const BINDINGS_SCHEMA_VERSION = "1.0";
// 1.1 (GH #531): 1.0 + an optional `repo:` on each element and on each invariant's
// `enforcedIn`/`testedIn` — the repo id (system.yaml `repos:`, or `self`) the bound file lives in,
// for a slice whose code is in more than one repository. Additive: a 1.0 file, and a 1.1 file
// with no `repo:`, read exactly as before. A file declares "1.1" to carry `repo:`.
/** The version a bindings file declares to carry `repo:`. Read alongside 1.0. */
export const BINDINGS_REPO_SCHEMA_VERSION = "1.1";

/** Where every per-slice bindings file lives, relative to the model's own directory. */
export const BINDINGS_DIR = "conformance/bindings";

/** The conventional path for one slice's bindings file, relative to the model directory. */
export function bindingsFilePath(sliceKey: string): string {
  return `${BINDINGS_DIR}/${sliceKey}.yaml`;
}

/** A `<kind>.<slug>` element ref, lowercase dot-separated — the bare form valid WITHIN a bindings
 *  file (the slice itself is already named by the file, so no `<sliceKey>/` prefix like `em
 *  export`'s refs carry). */
const REF_RE = /^[a-z][a-z0-9]*\.[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface BindingSite {
  /** Repo-relative path (resolved against `--repo`, never absolutized here). */
  file: string;
  /** Schema 1.1 (GH #531): the repo id `file` is relative to — an id under `repos:` in the
   *  governing system.yaml, or `self`. Absent when the file does not say: the binding then
   *  lives in the slice's one repository. */
  repo?: string;
  /** Plain substring to search for in `file` — never parsed as code. */
  identifier: string;
}

export interface BindingElement extends BindingSite {
  /** `<kind>.<slug>`, e.g. `event.order-placed` — bare, no `<sliceKey>/` prefix. */
  ref: string;
  note: string | null;
}

export interface BindingInvariant {
  /** An `INV-*` token, same grammar as src/catalog/invTokens.ts's `INV_TOKEN_RE` (not
   *  cross-checked against a slice doc here — that's `em validate`'s/`em coverage`'s job; this
   *  module only shape-checks the token itself). */
  id: string;
  enforcedIn: BindingSite;
  testedIn: BindingSite;
}

export interface BindingsFile {
  bindingsSchemaVersion: string;
  /** The slice export key this file binds — must equal the file's own name stem. */
  slice: string;
  elements: BindingElement[];
  invariants: BindingInvariant[];
}

export type ParseBindingsResult = { ok: true; doc: BindingsFile } | { ok: false; errors: string[] };

const TOP_KEYS = new Set(["bindingsSchemaVersion", "slice", "elements", "invariants"]);
const ELEMENT_KEYS = new Set(["ref", "file", "identifier", "note"]);
const ELEMENT_KEYS_1_1 = new Set([...ELEMENT_KEYS, "repo"]);
const INVARIANT_KEYS = new Set(["id", "enforcedIn", "testedIn"]);
const SITE_KEYS = new Set(["file", "identifier"]);
const SITE_KEYS_1_1 = new Set([...SITE_KEYS, "repo"]);

/**
 * Shape-validate a bindings file's YAML text. `expectedSlice`, when given, is the slice key the
 * file's NAME says it binds (`conformance/bindings/<expectedSlice>.yaml`) — a `slice:` field
 * disagreeing with it is a shape error, since "per-slice, named by the file" is the convention
 * the whole scheme (parallel slice PRs never touching the same file) depends on. Never throws;
 * every problem is a `"line N: ..."`-prefixed string (no line for a document-level problem),
 * document-level issues first, then one entry at a time — same error style
 * src/system/manifest.ts's `parseManifest` uses for the sibling `system.yaml` contract.
 */
export function parseBindingsFile(text: string, expectedSlice?: string): ParseBindingsResult {
  const errors: string[] = [];
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false });
  const lineOf = (node: unknown): number | undefined => {
    const range = node && typeof node === "object" && "range" in (node as { range?: unknown }) ? (node as Node).range : undefined;
    return range ? lineCounter.linePos(range[0]).line : undefined;
  };
  const invalid = (message: string, line?: number) => errors.push(line !== undefined ? `line ${line}: ${message}` : message);

  if (doc.errors.length > 0) {
    for (const e of doc.errors) invalid(`YAML parse error: ${e.message.trim()}`, e.linePos?.[0]?.line);
    return { ok: false, errors };
  }
  const root = doc.contents;
  if (!isMap(root)) {
    invalid("bindings file must be a YAML mapping with `bindingsSchemaVersion`, `slice`, `elements`, `invariants`");
    return { ok: false, errors };
  }

  for (const pair of root.items) {
    const key = scalarString(pair.key);
    if (key === undefined || !TOP_KEYS.has(key)) {
      invalid(`unknown top-level key ${describeKey(pair.key)} — expected one of: ${[...TOP_KEYS].join(", ")}`, lineOf(pair));
    }
  }

  const versionNode = root.get("bindingsSchemaVersion", true) as Node | undefined;
  const version = scalarString(versionNode);
  if (version === undefined) {
    invalid(`missing or non-string \`bindingsSchemaVersion\` — set \`bindingsSchemaVersion: "${BINDINGS_SCHEMA_VERSION}"\``, lineOf(versionNode));
  } else if (version !== BINDINGS_SCHEMA_VERSION && version !== BINDINGS_REPO_SCHEMA_VERSION) {
    invalid(
      `unsupported bindingsSchemaVersion "${version}" — this em accepts "${BINDINGS_SCHEMA_VERSION}" and "${BINDINGS_REPO_SCHEMA_VERSION}"`,
      lineOf(versionNode),
    );
  }
  const withRepo = version === BINDINGS_REPO_SCHEMA_VERSION;
  const elementKeys = withRepo ? ELEMENT_KEYS_1_1 : ELEMENT_KEYS;
  const siteKeys = withRepo ? SITE_KEYS_1_1 : SITE_KEYS;
  /** `repo:` on an element or a site: a repo id, or `undefined` when absent. Under 1.0 the key
   *  is refused with the version to set, rather than as a bare "unknown key". */
  const repoOf = (map: { get(key: string, keepScalar: true): unknown }, what: string, line: number | undefined): string | undefined => {
    const node = map.get("repo", true) as Node | undefined;
    if (node === undefined) return undefined;
    if (!withRepo) {
      invalid(`${what}: \`repo:\` needs bindingsSchemaVersion "${BINDINGS_REPO_SCHEMA_VERSION}" — set \`bindingsSchemaVersion: "${BINDINGS_REPO_SCHEMA_VERSION}"\` (nothing else in the file changes)`, lineOf(node) ?? line);
      return undefined;
    }
    const value = scalarString(node);
    if (value === undefined || !isRepoId(value.trim())) {
      invalid(`${what}: \`repo\` must be a repo id (an id under \`repos:\` in system.yaml, or \`${SELF_REPO_ID}\`)`, lineOf(node) ?? line);
      return undefined;
    }
    return value.trim();
  };

  const sliceNode = root.get("slice", true) as Node | undefined;
  const slice = scalarString(sliceNode);
  if (slice === undefined || slice.trim() === "") {
    invalid("`slice` must be a non-empty string (the slice export key this file binds)", lineOf(sliceNode));
  } else if (expectedSlice !== undefined && slice.trim() !== expectedSlice) {
    invalid(
      `\`slice: ${slice}\` does not match this file's name — a bindings file is named ` +
        `\`${bindingsFilePath(expectedSlice)}\`, so \`slice:\` must be "${expectedSlice}"`,
      lineOf(sliceNode),
    );
  }

  const elements: BindingElement[] = [];
  const elementsNode = root.get("elements", true) as Node | undefined;
  if (elementsNode !== undefined && !isExplicitNull(elementsNode)) {
    if (!isSeq(elementsNode)) {
      invalid("`elements` must be a list of { ref, file, identifier, note? }", lineOf(elementsNode));
    } else {
      elementsNode.items.forEach((item, i) => {
        const line = lineOf(item) ?? lineOf(elementsNode);
        if (!isMap(item)) {
          invalid(`elements[${i}] must be a mapping with \`ref\`, \`file\`, \`identifier\``, line);
          return;
        }
        for (const p of item.items) {
          const k = scalarString(p.key);
          if (k === "repo") continue; // checked by `repoOf` below, with a version-aware message
          if (k === undefined || !elementKeys.has(k)) invalid(`elements[${i}]: unknown key ${describeKey(p.key)} — expected ${[...elementKeys].join(", ")}`, lineOf(p));
        }
        const repo = repoOf(item, `elements[${i}]`, line);
        const ref = scalarString(item.get("ref", true) as Node | undefined);
        const file = scalarString(item.get("file", true) as Node | undefined);
        const identifier = scalarString(item.get("identifier", true) as Node | undefined);
        if (ref === undefined || ref.trim() === "") invalid(`elements[${i}]: \`ref\` must be a non-empty string ("<kind>.<slug>")`, line);
        else if (!REF_RE.test(ref.trim())) invalid(`elements[${i}]: \`ref\` "${ref}" doesn't look like "<kind>.<slug>" (lowercase, dot-separated, e.g. "event.order-placed")`, line);
        if (file === undefined || file.trim() === "") invalid(`elements[${i}]: \`file\` must be a non-empty repo-relative path`, line);
        if (identifier === undefined || identifier.trim() === "") invalid(`elements[${i}]: \`identifier\` must be a non-empty string`, line);
        const noteNode = item.get("note", true) as Node | undefined;
        let note: string | null = null;
        if (noteNode !== undefined && !isExplicitNull(noteNode)) {
          const n = scalarString(noteNode);
          if (n === undefined) invalid(`elements[${i}]: \`note\` must be a string`, lineOf(noteNode));
          else note = n;
        }
        if (ref !== undefined && ref.trim() !== "" && file !== undefined && file.trim() !== "" && identifier !== undefined && identifier.trim() !== "") {
          elements.push({ ref: ref.trim(), file: file.trim(), identifier, note, ...(repo === undefined ? {} : { repo }) });
        }
      });
    }
  }

  const invariants: BindingInvariant[] = [];
  const invariantsNode = root.get("invariants", true) as Node | undefined;
  if (invariantsNode !== undefined && !isExplicitNull(invariantsNode)) {
    if (!isSeq(invariantsNode)) {
      invalid("`invariants` must be a list of { id, enforcedIn: {file, identifier}, testedIn: {file, identifier} }", lineOf(invariantsNode));
    } else {
      invariantsNode.items.forEach((item, i) => {
        const line = lineOf(item) ?? lineOf(invariantsNode);
        if (!isMap(item)) {
          invalid(`invariants[${i}] must be a mapping with \`id\`, \`enforcedIn\`, \`testedIn\``, line);
          return;
        }
        for (const p of item.items) {
          const k = scalarString(p.key);
          if (k === undefined || !INVARIANT_KEYS.has(k)) invalid(`invariants[${i}]: unknown key ${describeKey(p.key)} — expected id, enforcedIn, testedIn`, lineOf(p));
        }
        const id = scalarString(item.get("id", true) as Node | undefined);
        if (id === undefined || id.trim() === "") invalid(`invariants[${i}]: \`id\` must be a non-empty string ("INV-...")`, line);
        else if (!/^INV-/.test(id.trim())) invalid(`invariants[${i}]: \`id\` "${id}" doesn't look like an INV-* token`, line);

        const parseSite = (key: "enforcedIn" | "testedIn"): BindingSite | undefined => {
          const siteNode = item.get(key, true) as Node | undefined;
          const siteLine = lineOf(siteNode) ?? line;
          if (!isMap(siteNode)) {
            invalid(`invariants[${i}].${key} must be a mapping with \`file\`, \`identifier\``, siteLine);
            return undefined;
          }
          for (const p of siteNode.items) {
            const k = scalarString(p.key);
            if (k === "repo") continue;
            if (k === undefined || !siteKeys.has(k)) invalid(`invariants[${i}].${key}: unknown key ${describeKey(p.key)} — expected ${[...siteKeys].join(", ")}`, lineOf(p));
          }
          const repo = repoOf(siteNode, `invariants[${i}].${key}`, siteLine);
          const file = scalarString(siteNode.get("file", true) as Node | undefined);
          const identifier = scalarString(siteNode.get("identifier", true) as Node | undefined);
          if (file === undefined || file.trim() === "") invalid(`invariants[${i}].${key}.file must be a non-empty repo-relative path`, siteLine);
          if (identifier === undefined || identifier.trim() === "") invalid(`invariants[${i}].${key}.identifier must be a non-empty string`, siteLine);
          if (file !== undefined && file.trim() !== "" && identifier !== undefined && identifier.trim() !== "") {
            return { file: file.trim(), identifier, ...(repo === undefined ? {} : { repo }) };
          }
          return undefined;
        };
        const enforcedIn = parseSite("enforcedIn");
        const testedIn = parseSite("testedIn");
        if (id !== undefined && id.trim() !== "" && enforcedIn && testedIn) {
          invariants.push({ id: id.trim(), enforcedIn, testedIn });
        }
      });
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    doc: { bindingsSchemaVersion: version!, slice: slice!.trim(), elements, invariants },
  };
}

function isExplicitNull(node: unknown): boolean {
  return isScalar(node) && node.value === null;
}

/** A scalar node's value as a string — `undefined` for a missing node, a non-scalar, or a
 *  non-string scalar (same discipline src/system/manifest.ts's `scalarString` holds: a number/
 *  boolean/null is never silently coerced to a string). */
function scalarString(node: unknown): string | undefined {
  if (!isScalar(node)) return undefined;
  return typeof node.value === "string" ? node.value : undefined;
}

function describeKey(node: unknown): string {
  if (isScalar(node)) return `"${String(node.value)}"`;
  return "(non-scalar key)";
}

// ---- `em conform bindings check` ----------------------------------------------------------

// 1.0 (GH #449): initial shape.
// 1.1 (GH #532): when bindings are checked across repositories — the model has a code map, a
// bindings file names a `repo:`, or `--repo <id>=<path>` was given — every element and every
// invariant site gains `repo` (the repo id its file was looked for in, or null when the binding
// names none and the slice's code is in several) and `repoResolved` (false when that repo has no
// checkout here, or is unknown; the file is then not looked for). Both keys are absent in the
// single-repository case, whose document is byte-identical to 1.0's apart from this version.
// 1.2 (GH #615): `--only-repo <id>` checks one repository's bindings. The document then carries
// a top-level `onlyRepo` (the id), lists only the bindings that are in that repository or cannot
// be attributed to another one, and an invariant site that is in another repository carries
// `skipped: true` (not looked for, never a failure). Without the option the document is
// byte-identical to 1.1's apart from this version.
export const BINDINGS_CHECK_SCHEMA_VERSION = "1.2";

/** GH #532: where each repo id is on this machine, for a check that spans repositories. Built by
 *  the caller (cli/bindingRepos.ts) from the code map and the repo resolver; this module only
 *  asks. */
export interface BindingRepos {
  /** The checkout of a repo id, or why there is none to look in. */
  dirOf(repo: string): { dir: string } | { problem: string };
  /** The repo a binding with no `repo:` lives in, for this slice: the slice's one repository,
   *  or the list of candidates when its code is in several. */
  defaultRepo(sliceKey: string): string | string[];
  /** GH #615 (`--only-repo`): check only the bindings in this repository. A binding known to be
   *  in another one is not looked for; one that cannot be attributed (it names no repo and the
   *  slice's code is in several) is still checked, and still fails. */
  onlyRepo?: string;
}

export interface SiteCheck extends BindingSite {
  fileExists: boolean;
  identifierFound: boolean;
  ok: boolean;
  /** GH #532, multi-repository checks only: why the site's repo could not be looked in. `null`
   *  when it could. Absent (with `repo`) on a single-repository check. */
  repoProblem?: string | null;
  /** The repo id the file was looked for in; `null` when the binding names none and the slice's
   *  code is in several repositories. Overrides `BindingSite.repo`'s "as written" meaning here. */
  resolvedRepo?: string | null;
  /** GH #615, `--only-repo` only: the site is in another repository than the one asked for, so
   *  its file was not looked for. `ok` is true: it is not this check's to fail. */
  skipped?: true;
}

export interface ElementCheck {
  ref: string;
  file: string;
  identifier: string;
  note: string | null;
  /** False when `ref` isn't among the compiled model's own element refs for this slice — the
   *  file/identifier are never even looked at in that case (`fileExists`/`identifierFound` stay
   *  `null`), since there is nothing in the model to anchor the check to. */
  knownRef: boolean;
  fileExists: boolean | null;
  identifierFound: boolean | null;
  ok: boolean;
  /** GH #532: see `SiteCheck`. */
  repoProblem?: string | null;
  resolvedRepo?: string | null;
}

export interface InvariantCheck {
  id: string;
  enforcedIn: SiteCheck;
  testedIn: SiteCheck;
  ok: boolean;
}

/** One bindings file's check outcome. `malformed`/`missing`/`unknown-slice` are distinct failure
 *  KINDS (GH #449): a shape problem in the YAML, no file at the conventional path, or a `slice:`
 *  naming a key the compiled model doesn't have (a renamed/removed slice left an orphaned
 *  bindings file behind). Only `checked` carries `elements`/`invariants`. */
export type BindingsFileResult =
  | { path: string; slice: string; kind: "missing"; ok: false; errors: string[]; elements: []; invariants: [] }
  | { path: string; slice: string; kind: "malformed"; ok: false; errors: string[]; elements: []; invariants: [] }
  | { path: string; slice: string; kind: "unknown-slice"; ok: false; errors: string[]; elements: []; invariants: [] }
  | { path: string; slice: string; kind: "checked"; ok: boolean; errors: []; elements: ElementCheck[]; invariants: InvariantCheck[] };

export interface BindingsCheckSummary {
  filesChecked: number;
  filesOk: number;
  filesFailed: number;
  elementsChecked: number;
  elementsOk: number;
  elementsFailed: number;
  invariantsChecked: number;
  invariantsOk: number;
  invariantsFailed: number;
}

export interface BindingsCheckRunResult {
  ok: boolean;
  /** The `--slice` key given, or `null` when every `conformance/bindings/*.yaml` was scanned. */
  slice: string | null;
  /** GH #615: the `--only-repo` id; absent when the check was not scoped to one repository. */
  onlyRepo?: string;
  files: BindingsFileResult[];
  summary: BindingsCheckSummary;
}

/** Every `<slice-key>` with a `conformance/bindings/<slice-key>.yaml` beside the model, sorted —
 *  deterministic file order for both the text report and `--json`. `[]` when the directory
 *  doesn't exist (bindings are opt-in; no files yet is not an error). */
export function listBindingsSliceKeys(modelDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(join(modelDir, BINDINGS_DIR));
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith(".yaml"))
    .map((n) => n.slice(0, -".yaml".length))
    .sort();
}

/** GH #523: every file one slice's bindings manifest names (elements, then each invariant's
 *  `enforcedIn`/`testedIn`), de-duplicated in first-seen order, with a leading `./` dropped so
 *  each compares equal to a `git diff --name-only` path. `[]` when the slice has no manifest or
 *  the manifest is malformed: `em conform bindings check` is what reports a bad file, and a
 *  reader that only wants paths treats it as "no path record". */
export function boundFilesForSlice(modelDir: string, sliceKey: string): string[] {
  let text: string;
  try {
    text = readFileSync(join(modelDir, bindingsFilePath(sliceKey)), "utf8");
  } catch {
    return [];
  }
  const parsed = parseBindingsFile(text, sliceKey);
  if (!parsed.ok) return [];
  const files = new Set<string>();
  const add = (f: string): void => {
    // posix, no leading `./`: the form `git diff --name-only` prints, whatever the author typed.
    const clean = f.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (clean) files.add(clean);
  };
  for (const el of parsed.doc.elements) add(el.file);
  for (const inv of parsed.doc.invariants) {
    add(inv.enforcedIn.file);
    add(inv.testedIn.file);
  }
  return [...files];
}

/** GH #533: one slice's bound files with the repo each names (`undefined` when the binding
 *  names none), file paths posix with no leading `./`, each (repo, file) pair once. `[]` when
 *  the slice has no manifest or it is malformed — same posture as `boundFilesForSlice`. */
export function boundSitesForSlice(modelDir: string, sliceKey: string): { repo: string | undefined; file: string }[] {
  let text: string;
  try {
    text = readFileSync(join(modelDir, bindingsFilePath(sliceKey)), "utf8");
  } catch {
    return [];
  }
  const parsed = parseBindingsFile(text, sliceKey);
  if (!parsed.ok) return [];
  const out: { repo: string | undefined; file: string }[] = [];
  const add = (site: BindingSite): void => {
    const file = site.file.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (file && !out.some((s) => s.repo === site.repo && s.file === file)) out.push({ repo: site.repo, file });
  };
  for (const el of parsed.doc.elements) add(el);
  for (const inv of parsed.doc.invariants) {
    add(inv.enforcedIn);
    add(inv.testedIn);
  }
  return out;
}

/** GH #532: every repo id the bindings files of `sliceKeys` name explicitly (`repo:` on an
 *  element or an invariant site). Unreadable or malformed files name none. */
export function explicitBindingRepos(modelDir: string, sliceKeys: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const key of sliceKeys) {
    let text: string;
    try {
      text = readFileSync(join(modelDir, bindingsFilePath(key)), "utf8");
    } catch {
      continue;
    }
    const parsed = parseBindingsFile(text, key);
    if (!parsed.ok) continue;
    for (const el of parsed.doc.elements) if (el.repo !== undefined) out.add(el.repo);
    for (const inv of parsed.doc.invariants) for (const site of [inv.enforcedIn, inv.testedIn]) if (site.repo !== undefined) out.add(site.repo);
  }
  return out;
}

/** The bare `<kind>.<slug>` refs (no `<sliceKey>/` prefix) the compiled model actually declares
 *  for `sliceKey` — what a bindings file's `elements[].ref` is checked against. */
function elementRefsForSlice(refs: RefsResult, sliceKey: string): Set<string> {
  const prefix = `${sliceKey}/`;
  const out = new Set<string>();
  for (const ref of refs.refById.values()) {
    if (ref.startsWith(prefix)) out.add(ref.slice(prefix.length));
  }
  return out;
}

/** Grep-level only: does `file` (resolved under `repoDir`) exist, and does it contain
 *  `identifier` as a plain substring. Never parses code, never cares about language. */
function checkSite(repos: string | BindingRepos, sliceKey: string, site: BindingSite): SiteCheck {
  let repoDir: string;
  let repoFacts: { resolvedRepo: string | null; repoProblem: string | null } | undefined;
  if (typeof repos === "string") {
    repoDir = repos;
  } else {
    const fallback = site.repo === undefined ? repos.defaultRepo(sliceKey) : site.repo;
    if (Array.isArray(fallback)) {
      const problem = `names no repo, and the slice's code is in several (${fallback.join(", ")}) — add \`repo:\` to the binding`;
      return { file: site.file, identifier: site.identifier, fileExists: false, identifierFound: false, ok: false, resolvedRepo: null, repoProblem: problem };
    }
    if (repos.onlyRepo !== undefined && fallback !== repos.onlyRepo) {
      return { file: site.file, identifier: site.identifier, fileExists: false, identifierFound: false, ok: true, resolvedRepo: fallback, repoProblem: null, skipped: true };
    }
    const where = repos.dirOf(fallback);
    if ("problem" in where) {
      return { file: site.file, identifier: site.identifier, fileExists: false, identifierFound: false, ok: false, resolvedRepo: fallback, repoProblem: where.problem };
    }
    repoDir = where.dir;
    repoFacts = { resolvedRepo: fallback, repoProblem: null };
  }
  const absPath = join(repoDir, site.file);
  let fileExists = false;
  try {
    fileExists = statSync(absPath).isFile();
  } catch {
    fileExists = false;
  }
  let identifierFound = false;
  if (fileExists) {
    try {
      identifierFound = readFileSync(absPath, "utf8").includes(site.identifier);
    } catch {
      identifierFound = false;
    }
  }
  return { file: site.file, identifier: site.identifier, fileExists, identifierFound, ok: fileExists && identifierFound, ...(repoFacts ?? {}) };
}

/** `null` under `--only-repo` for an element that is in another repository: it is left out. */
function checkElement(repos: string | BindingRepos, sliceKey: string, el: BindingElement, validRefs: ReadonlySet<string>): ElementCheck | null {
  if (!validRefs.has(el.ref)) {
    if (typeof repos !== "string" && repos.onlyRepo !== undefined) {
      const repo = el.repo ?? repos.defaultRepo(sliceKey);
      if (typeof repo === "string" && repo !== repos.onlyRepo) return null;
    }
    return { ref: el.ref, file: el.file, identifier: el.identifier, note: el.note, knownRef: false, fileExists: null, identifierFound: null, ok: false };
  }
  const site = checkSite(repos, sliceKey, el);
  if (site.skipped) return null;
  return {
    ref: el.ref,
    file: el.file,
    identifier: el.identifier,
    note: el.note,
    knownRef: true,
    fileExists: site.fileExists,
    identifierFound: site.identifierFound,
    ok: site.ok,
    ...(site.resolvedRepo === undefined ? {} : { resolvedRepo: site.resolvedRepo, repoProblem: site.repoProblem ?? null }),
  };
}

function checkInvariant(repos: string | BindingRepos, sliceKey: string, inv: BindingInvariant): InvariantCheck {
  const enforcedIn = checkSite(repos, sliceKey, inv.enforcedIn);
  const testedIn = checkSite(repos, sliceKey, inv.testedIn);
  return { id: inv.id, enforcedIn, testedIn, ok: enforcedIn.ok && testedIn.ok };
}

/** `null` under `--only-repo` for a file with no binding in that repository: it is left out. */
function checkOneBindingsFile(refs: RefsResult, modelDir: string, repoDir: string | BindingRepos, sliceKey: string): BindingsFileResult | null {
  const path = bindingsFilePath(sliceKey);
  const absPath = join(modelDir, path);
  if (!existsSync(absPath)) {
    return { path, slice: sliceKey, kind: "missing", ok: false, errors: [`no bindings file at ${path}`], elements: [], invariants: [] };
  }
  let text: string;
  try {
    text = readFileSync(absPath, "utf8");
  } catch (e) {
    return { path, slice: sliceKey, kind: "malformed", ok: false, errors: [`could not read ${path}: ${(e as Error).message}`], elements: [], invariants: [] };
  }
  const parsed = parseBindingsFile(text, sliceKey);
  if (!parsed.ok) {
    return { path, slice: sliceKey, kind: "malformed", ok: false, errors: parsed.errors, elements: [], invariants: [] };
  }
  if (!refs.sliceKeys.includes(parsed.doc.slice)) {
    return { path, slice: parsed.doc.slice, kind: "unknown-slice", ok: false, errors: [`slice "${parsed.doc.slice}" is not in the model`], elements: [], invariants: [] };
  }
  const validRefs = elementRefsForSlice(refs, parsed.doc.slice);
  const elements = parsed.doc.elements.map((el) => checkElement(repoDir, parsed.doc.slice, el, validRefs)).filter((e): e is ElementCheck => e !== null);
  // An invariant stays while either of its sites is this check's to look at.
  const invariants = parsed.doc.invariants.map((inv) => checkInvariant(repoDir, parsed.doc.slice, inv)).filter((i) => !(i.enforcedIn.skipped && i.testedIn.skipped));
  if (typeof repoDir !== "string" && repoDir.onlyRepo !== undefined && elements.length === 0 && invariants.length === 0) return null;
  const ok = elements.every((e) => e.ok) && invariants.every((i) => i.ok);
  return { path, slice: parsed.doc.slice, kind: "checked", ok, errors: [], elements, invariants };
}

function summarize(files: BindingsFileResult[]): BindingsCheckSummary {
  let filesOk = 0;
  let elementsChecked = 0;
  let elementsOk = 0;
  let invariantsChecked = 0;
  let invariantsOk = 0;
  for (const f of files) {
    if (f.ok) filesOk++;
    elementsChecked += f.elements.length;
    elementsOk += f.elements.filter((e) => e.ok).length;
    invariantsChecked += f.invariants.length;
    invariantsOk += f.invariants.filter((i) => i.ok).length;
  }
  return {
    filesChecked: files.length,
    filesOk,
    filesFailed: files.length - filesOk,
    elementsChecked,
    elementsOk,
    elementsFailed: elementsChecked - elementsOk,
    invariantsChecked,
    invariantsOk,
    invariantsFailed: invariantsChecked - invariantsOk,
  };
}

/**
 * `em conform bindings check <model.em> --repo <path> [--slice <key>]`'s core: with `sliceKey`,
 * checks exactly that one `conformance/bindings/<sliceKey>.yaml` (reporting `missing` rather than
 * an empty result when it doesn't exist — the caller asked for this one, by name); without it,
 * checks every bindings file present (an empty `files` list, `ok: true`, when none exist yet —
 * bindings are opt-in). `modelDir` is the model's own directory (`dirname(<model>.em)`, the same
 * convention every doc/note/conformance path in `em` uses); `repoDir` is `--repo`, resolved as
 * given (never required to be a git repository — this check never shells out to git).
 */
export function runBindingsCheck(refs: RefsResult, modelDir: string, repoDir: string | BindingRepos, sliceKey?: string): BindingsCheckRunResult {
  const sliceKeys = sliceKey !== undefined ? [sliceKey] : listBindingsSliceKeys(modelDir);
  const files = sliceKeys.map((key) => checkOneBindingsFile(refs, modelDir, repoDir, key)).filter((f): f is BindingsFileResult => f !== null);
  const onlyRepo = typeof repoDir === "string" ? undefined : repoDir.onlyRepo;
  return { ok: files.every((f) => f.ok), slice: sliceKey ?? null, ...(onlyRepo === undefined ? {} : { onlyRepo }), files, summary: summarize(files) };
}

/** `em conform bindings check --json` document. Explicit nulls, deterministic key order, no
 *  schema field reused from any other surface. */
export function buildBindingsCheckJson(result: BindingsCheckRunResult): string {
  const doc = {
    bindingsCheckSchemaVersion: BINDINGS_CHECK_SCHEMA_VERSION,
    slice: result.slice,
    ...(result.onlyRepo === undefined ? {} : { onlyRepo: result.onlyRepo }),
    ok: result.ok,
    files: result.files.map((f) => ({
      path: f.path,
      slice: f.slice,
      kind: f.kind,
      ok: f.ok,
      errors: f.errors,
      elements: f.elements.map((e) => ({
        ref: e.ref,
        file: e.file,
        identifier: e.identifier,
        note: e.note,
        knownRef: e.knownRef,
        fileExists: e.fileExists,
        identifierFound: e.identifierFound,
        ok: e.ok,
        ...repoJson(e),
      })),
      invariants: f.invariants.map((i) => ({
        id: i.id,
        enforcedIn: {
          file: i.enforcedIn.file,
          identifier: i.enforcedIn.identifier,
          fileExists: i.enforcedIn.fileExists,
          identifierFound: i.enforcedIn.identifierFound,
          ok: i.enforcedIn.ok,
          ...repoJson(i.enforcedIn),
        },
        testedIn: {
          file: i.testedIn.file,
          identifier: i.testedIn.identifier,
          fileExists: i.testedIn.fileExists,
          identifierFound: i.testedIn.identifierFound,
          ok: i.testedIn.ok,
          ...repoJson(i.testedIn),
        },
        ok: i.ok,
      })),
    })),
    summary: result.summary,
  };
  return JSON.stringify(doc, null, 2);
}

/** GH #532: the two repo keys of a multi-repository check; nothing on a single-repository one. */
function repoJson(c: { resolvedRepo?: string | null; repoProblem?: string | null; skipped?: true }): { repo?: string | null; repoResolved?: boolean; skipped?: true } {
  if (c.resolvedRepo === undefined) return {};
  // GH #615: a skipped site's repository was never resolved, because nothing was looked for there.
  if (c.skipped) return { repo: c.resolvedRepo, repoResolved: false, skipped: true };
  return { repo: c.resolvedRepo, repoResolved: (c.repoProblem ?? null) === null };
}

/** `<repo>:<file>` on a multi-repository check, the bare file otherwise. */
function siteLabel(c: { file: string; resolvedRepo?: string | null }): string {
  return c.resolvedRepo === undefined || c.resolvedRepo === null ? c.file : `${c.resolvedRepo}:${c.file}`;
}

/** The reason a single element/invariant-site check failed, for the text report — `null` on a
 *  pass. Checked in the same order the checker itself short-circuits. Takes the two flags rather
 *  than a `SiteCheck` so it also reads an `ElementCheck` with `knownRef: true` (whose
 *  `fileExists`/`identifierFound` are booleans in practice, `boolean | null` only in the type —
 *  never called on a `knownRef: false` element, which has its own "unknown ref" message). */
function siteFailureReason(flags: { fileExists: boolean | null; identifierFound: boolean | null; repoProblem?: string | null }): string | null {
  if (flags.repoProblem) return flags.repoProblem;
  if (!flags.fileExists) return "file not found";
  if (!flags.identifierFound) return "identifier not found";
  return null;
}

/** The plain-text report `em conform bindings check` prints (no `--json`): per-binding pass/fail
 *  lines, then one summary line. Exported so tests can assert on it without spawning the CLI. */
export function renderBindingsCheckText(result: BindingsCheckRunResult): string {
  const lines: string[] = [];
  if (result.files.length === 0 && result.onlyRepo !== undefined) {
    lines.push(`no bindings in repo "${result.onlyRepo}"${result.slice !== null ? ` for slice "${result.slice}"` : ""}`);
    return lines.join("\n");
  }
  if (result.files.length === 0) {
    lines.push(result.slice !== null ? `no bindings files found for slice "${result.slice}"` : `no bindings files found (${BINDINGS_DIR}/*.yaml)`);
    return lines.join("\n");
  }
  for (const f of result.files) {
    lines.push(`${f.path} (slice "${f.slice}")`);
    if (f.kind === "missing") {
      lines.push(`  [FAIL] ${f.errors[0]}`);
      continue;
    }
    if (f.kind === "malformed") {
      lines.push("  [FAIL] malformed bindings file:");
      for (const e of f.errors) lines.push(`    - ${e}`);
      continue;
    }
    if (f.kind === "unknown-slice") {
      lines.push(`  [FAIL] ${f.errors[0]}`);
      continue;
    }
    if (f.elements.length === 0 && f.invariants.length === 0) {
      lines.push("  (no elements or invariants bound)");
    }
    for (const e of f.elements) {
      if (!e.knownRef) {
        lines.push(`  [FAIL] ${e.ref} -> ${e.file} ("${e.identifier}") — unknown element ref (not in the model)`);
        continue;
      }
      const reason = siteFailureReason(e);
      lines.push(`  [${e.ok ? "ok" : "FAIL"}] ${e.ref} -> ${siteLabel(e)} ("${e.identifier}")${reason ? ` — ${reason}` : ""}`);
    }
    for (const i of f.invariants) {
      for (const [label, site] of [
        ["enforced", i.enforcedIn],
        ["tested", i.testedIn],
      ] as const) {
        if (site.skipped) {
          lines.push(`  [skip] ${i.id} ${label}: ${siteLabel(site)} ("${site.identifier}") — in another repository, not checked`);
          continue;
        }
        const reason = siteFailureReason(site);
        lines.push(`  [${site.ok ? "ok" : "FAIL"}] ${i.id} ${label}: ${siteLabel(site)} ("${site.identifier}")${reason ? ` — ${reason}` : ""}`);
      }
    }
  }
  const s = result.summary;
  lines.push("");
  if (result.onlyRepo !== undefined) lines.push(`only the bindings in repo "${result.onlyRepo}" were checked`);
  lines.push(
    `summary: ${s.filesChecked} file(s) checked, ${s.filesFailed} failed; ` +
      `${s.elementsChecked} element binding(s), ${s.elementsFailed} failed; ` +
      `${s.invariantsChecked} invariant binding(s), ${s.invariantsFailed} failed`,
  );
  return lines.join("\n");
}
