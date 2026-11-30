// SPDX-License-Identifier: MIT
// The engagement file (MIL-268, R24/R25): `<modelDir>/engagements/<slug>.md` — YAML frontmatter
// carrying the engagement's data (`engagementSchemaVersion`, `slug`, `created`, `createdBy`,
// `parallel`, `status`, `slices[]`) plus a body whose Ledger table is DERIVED from that
// frontmatter and lives inside a `<!-- GENERATED:em-engagement-ledger:start -->` … `:end -->`
// marker region (MIL-266's generated-region convention).
//
// Write discipline (same as `frontmatterSurgery.ts`/`em slice sync`): the file is never parsed
// and re-serialized. `new` writes the whole file once; every later write (`set`, `close`) is a
// splice — one `slices:` entry line, the `status:` line, or the Ledger region — copying every
// other byte through verbatim and keeping the file's own line ending. That is why each slice
// entry is written as a ONE-LINE flow mapping with JSON-quoted strings: one entry = one line =
// one splice, and the line is valid YAML whatever a branch name or PR URL contains.
//
// Pure string functions, plus `readOpenEngagements` (the one fs read `em status` needs).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { locateFrontmatterInner, fieldLineRegex } from "./frontmatterSurgery.js";
import { markerPair, markerRegex } from "../util/markers.js";
import { ENGAGEMENT_READABLE_VERSIONS } from "../emit/engagementJson.js";

/** The Ledger states (R23), in lifecycle order. Any state is settable; `merged` is terminal. */
export const LEDGER_STATES = ["planned", "building", "validating", "review", "awaiting-merge", "merged", "held", "gap"] as const;
export type LedgerState = (typeof LEDGER_STATES)[number];

export function isLedgerState(value: string): value is LedgerState {
  return (LEDGER_STATES as readonly string[]).includes(value);
}

export const ENGAGEMENTS_DIR = "engagements";
export const LEDGER_MARKER = "em-engagement-ledger";
/** Same kebab grammar as a slice export key — the slug is a filename stem. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** GH #537: one work unit's Ledger record — one slice's code in one repository. */
export interface EngagementUnitEntry {
  /** The repo id the unit's work happens in (`system.yaml` `repos:`, or `self`). */
  repo: string;
  state: LedgerState;
  branch: string | null;
  base: string | null;
  pr: string | null;
}

export interface EngagementSliceEntry {
  key: string;
  /** With `units`, derived from them (`deriveSliceState`) each time one is set. */
  state: LedgerState;
  branch: string | null;
  base: string | null;
  pr: string | null;
  /** R23: present (always `"human"`) only while `state` is `held` via `em engagement set`. */
  heldBy?: "human";
  /** GH #537 (file schema 1.4): per-unit records, for a slice whose code is in more than one
   *  repository. Absent for a one-unit slice, whose entry is what it always was. */
  units?: EngagementUnitEntry[];
}

/** GH #537: a slice's state from its units. `merged` only when every unit is; a hold or a gap
 *  on any unit is the slice's; otherwise the slice is as far along as its least advanced unit,
 *  and never `planned` once any unit has started. */
export function deriveSliceState(units: readonly EngagementUnitEntry[]): LedgerState {
  if (units.length === 0) return "planned";
  if (units.every((u) => u.state === "merged")) return "merged";
  if (units.some((u) => u.state === "held")) return "held";
  if (units.some((u) => u.state === "gap")) return "gap";
  const order: LedgerState[] = ["planned", "building", "validating", "review", "awaiting-merge", "merged"];
  const least = order[Math.min(...units.map((u) => order.indexOf(u.state)))];
  // Found in the field proof (GH #550): with one unit merged and its sibling not yet started the
  // slice read `planned`, as if nothing had happened. A slice with any unit under way is building.
  return least === "planned" && units.some((u) => u.state !== "planned") ? "building" : least;
}

export interface EngagementFile {
  engagementSchemaVersion: string;
  slug: string;
  /** The model file's path relative to the engagement file (`/`-separated, e.g. `../checkout.em`). */
  model: string;
  created: string;
  createdBy: string | null;
  /** GH #241: the engagement-level ticket key or URL (same `tracking:` name slice docs use); null when absent. */
  tracking: string | null;
  /** GH #334: the PR title template (`{key}`, `{slice}`); null when absent (the default title applies). */
  prTitle: string | null;
  /** GH #455: repo-relative paths to documents an implementer needs beyond the slice doc
   *  (constitution, NFR docs, ADRs) — stored exactly as given, `[]` when absent. Not checked
   *  against the filesystem here; `plan`'s pre-flight does that. */
  context: string[];
  parallel: number;
  status: "open" | "closed";
  slices: EngagementSliceEntry[];
}

/** `<modelDir>/engagements/<slug>.md`, built from the model path as given (never absolutized —
 *  it is echoed into JSON output). */
export function engagementPath(modelFile: string, slug: string): string {
  return join(dirname(modelFile), ENGAGEMENTS_DIR, `${slug}.md`);
}

/** The file's dominant line ending — CRLF if it contains any, else LF. */
export function detectEol(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

const q = (s: string | null): string => (s === null ? "null" : JSON.stringify(s));

/** GH #455: `context:`'s value — a one-line JSON-style flow sequence, so the whole field stays a
 *  single splice-able line like every other frontmatter field here. */
function formatContextList(paths: string[]): string {
  return `[${paths.map((p) => JSON.stringify(p)).join(", ")}]`;
}

/** A repo id as a YAML flow scalar: bare when YAML reads it back as the same string, quoted when
 *  it would be read as something else (`null`, `true`, `1e3`, `0x1F`, a leading `-`…). */
function yamlPlain(id: string): string {
  return /^(?:null|true|false|yes|no|on|off|~)$/i.test(id) || /^[-+.0-9]/.test(id) ? JSON.stringify(id) : id;
}

/** One `slices:` entry as its single frontmatter line (no EOL). Key order is fixed. */
export function formatSliceEntryLine(e: EngagementSliceEntry): string {
  const held = e.heldBy ? `, heldBy: ${e.heldBy}` : "";
  // GH #537: per-unit records ride on the same line, so one slice is still one splice.
  const units =
    e.units && e.units.length > 0
      ? `, units: [${e.units.map((u) => `{repo: ${yamlPlain(u.repo)}, state: ${u.state}, branch: ${q(u.branch)}, base: ${q(u.base)}, pr: ${q(u.pr)}}`).join(", ")}]`
      : "";
  return `  - {key: ${e.key}, state: ${e.state}, branch: ${q(e.branch)}, base: ${q(e.base)}, pr: ${q(e.pr)}${held}${units}}`;
}

/** Escape a markdown table cell (backslash first, then `|`, newlines flattened) — the same rule
 *  `em slice index`'s table uses. */
function escapeCell(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** One Ledger row's derived facts that do not live in the file (the model's pattern, the slice
 *  doc's current status). */
export interface LedgerRowFacts {
  pattern: string;
  docStatus: string | null;
}

/** The Ledger table lines (header + one row per slice, file order) — the body of the
 *  generated region. Every cell comes from the frontmatter entry or the model/doc facts. */
export function buildLedgerLines(slices: EngagementSliceEntry[], facts: Map<string, LedgerRowFacts>): string[] {
  const cell = (v: string | null) => (v === null ? "—" : escapeCell(v));
  const lines = ["| Slice | Pattern | Doc status | State | Branch | Base | PR |", "|---|---|---|---|---|---|---|"];
  for (const e of slices) {
    const f = facts.get(e.key);
    const state = e.state === "held" && e.heldBy ? `held (${e.heldBy})` : e.state;
    lines.push(
      `| \`${e.key}\` | ${cell(f?.pattern ?? null)} | ${cell(f?.docStatus ?? null)} | ${state} | ${cell(e.branch)} | ${cell(e.base)} | ${cell(e.pr)} |`,
    );
    // GH #537: one row per work unit under its slice.
    for (const u of e.units ?? []) {
      lines.push(`| ↳ \`${e.key}@${u.repo}\` |  |  | ${u.state} | ${cell(u.branch)} | ${cell(u.base)} | ${cell(u.pr)} |`);
    }
  }
  return lines;
}

/** The whole file `em engagement new` writes (LF). */
export function renderEngagementFile(fm: EngagementFile, ledgerLines: string[]): string {
  const { start, end } = markerPair(LEDGER_MARKER);
  const lines = [
    "---",
    `engagementSchemaVersion: "${fm.engagementSchemaVersion}"`,
    `slug: ${fm.slug}`,
    `model: ${q(fm.model)}`,
    `created: ${fm.created}`,
    `createdBy: ${q(fm.createdBy)}`,
    ...(fm.tracking === null ? [] : [`tracking: ${q(fm.tracking)}`]),
    ...(fm.prTitle === null ? [] : [`prTitle: ${q(fm.prTitle)}`]),
    ...(fm.context.length === 0 ? [] : [`context: ${formatContextList(fm.context)}`]),
    `parallel: ${fm.parallel}`,
    `status: ${fm.status}`,
    "slices:",
    ...fm.slices.map(formatSliceEntryLine),
    "---",
    `# Engagement: ${fm.slug}`,
    "",
    "Written by `em engagement new` and updated only by `em engagement set` / `em engagement close` —",
    "never hand-edit the frontmatter `slices:` entries or the Ledger table (see docs/engagement-schema.md).",
    "",
    "## Ledger",
    "",
    start,
    ...ledgerLines,
    end,
    "",
  ];
  return lines.join("\n");
}

export type ParseResult = { ok: true; file: EngagementFile } | { ok: false; message: string };

const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** Read the frontmatter (read-only — writes never go through this). Strict on the fields every
 *  command relies on; the message is appended to the caller's `em engagement <verb>: ` prefix. */
export function parseEngagementFile(text: string): ParseResult {
  const loc = locateFrontmatterInner(text);
  if (!loc) return { ok: false, message: "no frontmatter (expected a leading --- fence)" };
  let data: unknown;
  try {
    data = parseYaml(text.slice(loc.innerStart, loc.innerEnd));
  } catch (e) {
    return { ok: false, message: `frontmatter is not valid YAML (${(e as Error).message.split("\n")[0]})` };
  }
  if (!data || typeof data !== "object") return { ok: false, message: "frontmatter is not a mapping" };
  const d = data as Record<string, unknown>;
  const version = str(d.engagementSchemaVersion);
  if (!version || !ENGAGEMENT_READABLE_VERSIONS.includes(version)) {
    return { ok: false, message: `unsupported engagementSchemaVersion "${version ?? "(missing)"}" (this em reads ${ENGAGEMENT_READABLE_VERSIONS.map((v) => `"${v}"`).join(", ").replace(/, ([^,]*)$/, " or $1")})` };
  }
  const model = str(d.model);
  if (!model) return { ok: false, message: "model must name the model file (path relative to the engagement file)" };
  const status = str(d.status);
  if (status !== "open" && status !== "closed") return { ok: false, message: `status must be open or closed, got "${status ?? "(missing)"}"` };
  const context: string[] = [];
  if (d.context !== undefined && d.context !== null) {
    if (!Array.isArray(d.context)) return { ok: false, message: "context must be a list of repo-relative paths" };
    for (const item of d.context) {
      const s = str(item);
      if (s === null || s.trim() === "") return { ok: false, message: "every context entry must be a non-empty string (a repo-relative path)" };
      context.push(s);
    }
  }
  const parallel = Number(d.parallel);
  if (!Number.isInteger(parallel) || parallel < 1) return { ok: false, message: "parallel must be a positive integer" };
  if (!Array.isArray(d.slices)) return { ok: false, message: "slices must be a list" };
  const slices: EngagementSliceEntry[] = [];
  for (const raw of d.slices) {
    if (!raw || typeof raw !== "object") return { ok: false, message: "every slices entry must be a mapping" };
    const r = raw as Record<string, unknown>;
    const key = str(r.key);
    const state = str(r.state);
    if (!key) return { ok: false, message: "a slices entry has no key" };
    if (!state || !isLedgerState(state)) return { ok: false, message: `slice "${key}" has an unknown state "${state ?? "(missing)"}"` };
    const entry: EngagementSliceEntry = { key, state, branch: str(r.branch), base: str(r.base), pr: str(r.pr) };
    if (r.heldBy === "human") entry.heldBy = "human";
    if (r.units !== undefined && r.units !== null) {
      if (!Array.isArray(r.units)) return { ok: false, message: `slice "${key}": units must be a list` };
      const units: EngagementUnitEntry[] = [];
      for (const rawUnit of r.units) {
        if (!rawUnit || typeof rawUnit !== "object") return { ok: false, message: `slice "${key}": every units entry must be a mapping` };
        const u = rawUnit as Record<string, unknown>;
        const repo = str(u.repo);
        const unitState = str(u.state);
        if (!repo) return { ok: false, message: `slice "${key}": a units entry has no repo` };
        if (!unitState || !isLedgerState(unitState)) return { ok: false, message: `slice "${key}", unit "${repo}": unknown state "${unitState ?? "(missing)"}"` };
        if (units.some((x) => x.repo === repo)) return { ok: false, message: `slice "${key}": unit "${repo}" is listed twice` };
        units.push({ repo, state: unitState, branch: str(u.branch), base: str(u.base), pr: str(u.pr) });
      }
      if (units.length > 0) entry.units = units;
    }
    slices.push(entry);
  }
  return {
    ok: true,
    file: {
      engagementSchemaVersion: version,
      slug: str(d.slug) ?? "",
      model,
      created: str(d.created) ?? "",
      createdBy: str(d.createdBy),
      tracking: str(d.tracking),
      prTitle: str(d.prTitle),
      context,
      parallel,
      status,
      slices,
    },
  };
}

/** Replace slice `key`'s one entry line in the frontmatter, keeping its EOL. Null when the line
 *  is not found (the file was hand-edited out of the one-line shape). */
export function spliceSliceEntry(text: string, entry: EngagementSliceEntry): string | null {
  const loc = locateFrontmatterInner(text);
  if (!loc) return null;
  const inner = text.slice(loc.innerStart, loc.innerEnd);
  const escaped = entry.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^[ \\t]*- \\{key: ${escaped},[^\\r\\n]*`, "m");
  if (!re.test(inner)) return null;
  // A replacer function: a `$&` or `$1` in a branch name or PR URL must be written literally.
  const next = inner.replace(re, () => formatSliceEntryLine(entry));
  return text.slice(0, loc.innerStart) + next + text.slice(loc.innerEnd);
}

/** GH #537: raise the frontmatter's `engagementSchemaVersion` to `version` when it is lower — the
 *  one-time step the first per-unit record takes. Unchanged when already there; null when the
 *  line is not found. */
export function spliceSchemaVersion(text: string, version: string): string | null {
  const loc = locateFrontmatterInner(text);
  if (!loc) return null;
  const inner = text.slice(loc.innerStart, loc.innerEnd);
  const re = fieldLineRegex("engagementSchemaVersion");
  const m = re.exec(inner);
  if (!m) return null;
  const current = m[0].slice(m[1].length).trim().replace(/^"|"$/g, "");
  const older = current.split(".").map(Number);
  const wanted = version.split(".").map(Number);
  if (older[0] > wanted[0] || (older[0] === wanted[0] && older[1] >= wanted[1])) return text;
  const next = inner.replace(re, (_m, prefix: string) => `${prefix}"${version}"`);
  return text.slice(0, loc.innerStart) + next + text.slice(loc.innerEnd);
}

/** Replace the frontmatter `status:` value. Null when the line is not found. */
export function spliceStatus(text: string, status: "open" | "closed"): string | null {
  const loc = locateFrontmatterInner(text);
  if (!loc) return null;
  const inner = text.slice(loc.innerStart, loc.innerEnd);
  const re = fieldLineRegex("status");
  if (!re.test(inner)) return null;
  const next = inner.replace(re, (_m, prefix: string) => `${prefix}${status}`);
  return text.slice(0, loc.innerStart) + next + text.slice(loc.innerEnd);
}

/** GH #455: a `--context-doc` value (or a `context:` entry) must be a non-empty single line.
 *  Never checked against the filesystem — paths are stored exactly as given. */
export function validateContextPaths(paths: string[]): string | null {
  for (const p of paths) {
    if (p.trim() === "") return "--context-doc must be a non-empty path";
    if (/[\r\n]/.test(p)) return "--context-doc must be a single line (no newlines)";
  }
  return null;
}

/** Replace (or insert) the frontmatter's whole `context:` list — `set --context-doc` replaces
 *  the list wholesale, same as every other `set` input. When the line already exists, only its
 *  value is replaced (same splice discipline as every other field here); when it doesn't, it is
 *  inserted right before `parallel:` (the schema's fixed field order: tracking?, prTitle?,
 *  context?, parallel). A no-op for an empty list on a file with no existing `context:` line.
 *  `null` when the frontmatter is missing or malformed (no `parallel:` line to anchor on). */
export function spliceContextList(text: string, context: string[]): string | null {
  const loc = locateFrontmatterInner(text);
  if (!loc) return null;
  const inner = text.slice(loc.innerStart, loc.innerEnd);
  const existing = fieldLineRegex("context").exec(inner);
  if (existing) {
    const at = loc.innerStart + existing.index;
    return text.slice(0, at) + existing[1] + formatContextList(context) + text.slice(at + existing[0].length);
  }
  if (context.length === 0) return text;
  const anchor = fieldLineRegex("parallel").exec(inner);
  if (!anchor) return null;
  const eol = detectEol(text);
  const at = loc.innerStart + anchor.index;
  return text.slice(0, at) + `context: ${formatContextList(context)}` + eol + text.slice(at);
}

/** Regenerate the Ledger region's body in the file's own EOL. Null when the marker pair is
 *  missing. */
export function spliceLedger(text: string, ledgerLines: string[]): string | null {
  const re = markerRegex(LEDGER_MARKER);
  if (!re.test(text)) return null;
  const eol = detectEol(text);
  return text.replace(re, (_m, open: string, _old: string, close: string) => `${open}${eol}${ledgerLines.join(eol)}${eol}${close}`);
}

/** MIL-268 `em status` line: the open engagements beside each input model (one scan per
 *  distinct model directory), slugs sorted. Unreadable or unparseable files are skipped — `em
 *  status` reports, it does not lint (`em engagement status` names the problem). */
export function readOpenEngagements(modelFiles: string[]): { open: number; slugs: string[] } {
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const file of modelFiles) {
    const dir = join(dirname(file), ENGAGEMENTS_DIR);
    if (seen.has(dir)) continue;
    seen.add(dir);
    if (!existsSync(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      let text: string;
      try {
        text = readFileSync(join(dir, name), "utf8");
      } catch {
        continue;
      }
      const parsed = parseEngagementFile(text);
      // Only engagements belonging to one of the input models (a directory may hold several).
      if (parsed.ok && parsed.file.status === "open" && modelFiles.some((f) => belongsTo(join(dir, name), parsed.file, f))) {
        slugs.push(name.replace(/\.md$/, ""));
      }
    }
  }
  slugs.sort();
  return { open: slugs.length, slugs };
}

/** The slices an OPEN engagement of `modelFile` lists: slice key -> the engagement's slug (the
 *  first in slug order when two list it). `em inline-check` reads it for the "separate always"
 *  tier (docs/process.md): an engagement's implementers build in parallel against signed docs, so
 *  a doc ratified in the same change set as its code broke that order. Unreadable files are skipped. */
export function openEngagementSlices(modelFile: string): Map<string, string> {
  const out = new Map<string, string>();
  const dir = join(dirname(modelFile), ENGAGEMENTS_DIR);
  if (!existsSync(dir)) return out;
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    let text: string;
    try {
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      continue;
    }
    const parsed = parseEngagementFile(text);
    if (!parsed.ok || parsed.file.status !== "open" || !belongsTo(join(dir, name), parsed.file, modelFile)) continue;
    for (const e of parsed.file.slices) if (!out.has(e.key)) out.set(e.key, parsed.file.slug);
  }
  return out;
}

export type LoadResult = { ok: true; path: string; text: string; file: EngagementFile } | { ok: false; message: string };

/** Read + parse `<modelDir>/engagements/<slug>.md`; the message completes `em engagement <verb>: `. */
export function loadEngagement(modelFile: string, slug: string): LoadResult {
  if (!SLUG_RE.test(slug)) return { ok: false, message: `invalid slug "${slug}" — expected kebab-case (a-z, 0-9, -)` };
  const path = engagementPath(modelFile, slug);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { ok: false, message: `no engagement "${slug}" (expected ${path})` };
  }
  const parsed = parseEngagementFile(text);
  if (!parsed.ok) return { ok: false, message: `${path}: ${parsed.message}` };
  if (!belongsTo(path, parsed.file, modelFile)) {
    return { ok: false, message: `${path} belongs to ${parsed.file.model}, not ${modelFile}` };
  }
  return { ok: true, path, text, file: parsed.file };
}

/** `model:` for a new engagement file: the model's path relative to the file, `/`-separated. */
export function modelRefFor(engagementFile: string, modelFile: string): string {
  return relative(dirname(resolve(engagementFile)), resolve(modelFile)).split(sep).join("/");
}

/** Does the engagement file at `path` belong to `modelFile` (its `model:` resolves to it)? */
export function belongsTo(path: string, eng: EngagementFile, modelFile: string): boolean {
  return resolve(dirname(path), eng.model) === resolve(modelFile);
}
