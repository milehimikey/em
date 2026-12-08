// SPDX-License-Identifier: MIT
// GH #595: accepted findings. A model's `.event-modeling.md` `## Decisions log` records the
// findings its owners decided to keep, one bullet each:
//
//   - 2026-10-18: shape-accepted: <rule> <refs> — <reason>
//   - 2026-10-18: accepted: <rule> <refs> — <reason>
//
// (the two spellings mean the same). This module is the ONE reader of those bullets. `em validate`
// (plain, `--shape`, `--slice-ready`), the MCP tools that return the same documents and `em
// engagement plan` all go through `acceptFindings`, so "accepted" can never mean two things.
//
// What can be accepted is decided by the rule registry alone (`isAcceptableRule`): the shape family
// (`family: "shape"`) plus any rule marked `acceptable: true`. Nothing here names a rule. A bullet
// that names any other rule has no effect and is reported; an error-severity diagnostic is never
// accepted, whatever its rule says.
//
// Matching is the `--waive-file` match (src/cli/shape.ts): a finding is accepted when a bullet
// names its rule code and EVERY one of its refs lies under a ref or slice key some bullet of that
// rule lists (`under`: equal, or below it as `<key>/…`). A finding with no refs is never accepted.
//
// Bullets that do nothing are reported as notes, never as diagnostics: existing projects carry
// hand-written bullets, and a new warning would break a harness that gates on "no warnings". A
// note never changes an exit code.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Diagnostic } from "../model/validate.js";
import { RULES, type RuleDef } from "../model/rules.js";
import { STATE_FILE_NAME } from "../cli/stateFile.js";

/** True when a finding of rule `code` may be accepted by a Decisions-log bullet: a shape-family
 *  rule, or one whose registry entry says `acceptable: true`. */
export function isAcceptableRule(code: string): boolean {
  if (!Object.hasOwn(RULES, code)) return false;
  const def = (RULES as Record<string, RuleDef>)[code];
  return (def.family === "shape" || def.acceptable === true);
}

/** `ref` lies under `key`: it is the key, or an element / sub-ref below it. The same prefix test
 *  `--waive-file` uses. */
export const under = (ref: string, key: string): boolean => ref === key || ref.startsWith(`${key}/`);

/** One usable bullet: dated, a rule that can be accepted, at least one ref, a reason. */
export interface AcceptedBullet {
  /** 1-based line of the bullet in the state file. */
  line: number;
  /** The bullet as written, without the leading `- ` (continuation lines joined by a space). */
  text: string;
  date: string;
  rule: string;
  refs: string[];
  reason: string;
}

/** Why a bullet did nothing. `unparseable`: not the documented grammar. `unknown-rule`: the rule
 *  code is not registered. `rule-not-acceptable`: a registered rule that cannot be accepted.
 *  `stale`: a well-formed bullet that covers no current finding. */
export type AcceptedNoteKind = "unparseable" | "unknown-rule" | "rule-not-acceptable" | "stale";

export interface AcceptedNote {
  kind: AcceptedNoteKind;
  line: number;
  text: string;
  /** The rule the bullet names; null when the bullet is unparseable before its rule. */
  rule: string | null;
  refs: string[];
  /** The full sentence the CLI prints after `note: `. */
  message: string;
}

/** A finding a bullet accepted, with every bullet that covers one of its refs. */
export interface AcceptedFinding {
  diagnostic: Diagnostic;
  acceptedBy: AcceptedBullet[];
}

export interface ParsedAcceptedBullets {
  bullets: AcceptedBullet[];
  /** Parse-time notes (`unparseable`, `unknown-rule`, `rule-not-acceptable`), in file order. */
  notes: AcceptedNote[];
}

const HEADING_RE = /^#{1,6}\s+\S/;
const DECISIONS_HEADING_RE = /^##\s+Decisions log\s*$/;
const BULLET_RE = /^-\s+(.*)$/;
const DATE_RE = /^(\d{4}-\d{2}-\d{2}):\s*(.*)$/;
// The keyword may be wrapped in markdown emphasis or backticks (`**shape-accepted:**`).
const KEYWORD_RE = /^[*_`]*(?:shape-accepted|accepted)[*_`]*\s*:[*_`]*\s*(.*)$/i;
// The reason separator: an em or en dash (spaces optional), or ` - ` / ` -- ` with a space on both
// sides, so the hyphens inside a rule code or a ref never split.
const REASON_SEPARATOR_RE = /\s*[—–]\s*|\s+--?\s+/;

const GRAMMAR = "`- <YYYY-MM-DD>: shape-accepted: <rule> <refs> — <reason>`";

/** Strip what a human wraps a rule code or ref in: backticks, quotes, emphasis, a trailing comma,
 *  semicolon or colon. */
function bareToken(token: string): string {
  return token.replace(/^[`"'*_]+/, "").replace(/[`"'*_,;:]+$/, "");
}

/**
 * Read the accepted bullets out of a state file's text. Only bullets under `## Decisions log`
 * (up to the next heading) are looked at, and only those whose text, after an optional date,
 * starts with `shape-accepted:` or `accepted:` (any letter case). `where` is how notes name the
 * file (the state file's path as the user would type it).
 *
 * Grammar, after the `- ` of the bullet:
 *
 *   <YYYY-MM-DD>: (shape-accepted|accepted): <rule> <ref>[ <ref>…] <sep> <reason>
 *
 * - `<rule>` and each `<ref>` are separated by spaces and/or commas; each may be wrapped in
 *   backticks or quotes. They are matched exactly, case included.
 * - `<sep>` is an em dash or en dash (spaces around it optional), or ` - ` / ` -- `.
 * - `<reason>` is everything after the first separator and must not be empty. Continuation lines
 *   (non-bullet, non-heading lines below the bullet) are part of it.
 */
export function parseAcceptedBullets(stateText: string, where: string = STATE_FILE_NAME): ParsedAcceptedBullets {
  const lines = stateText.split(/\r?\n/);
  const raw: { line: number; text: string }[] = [];
  let inSection = false;
  let current: { line: number; text: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inSection) {
      if (DECISIONS_HEADING_RE.test(line)) inSection = true;
      continue;
    }
    if (HEADING_RE.test(line)) break;
    const bullet = BULLET_RE.exec(line);
    if (bullet) {
      current = { line: i + 1, text: bullet[1].trim() };
      raw.push(current);
      continue;
    }
    if (line.trim() === "") continue;
    if (current) current.text += " " + line.trim();
  }

  const bullets: AcceptedBullet[] = [];
  const notes: AcceptedNote[] = [];
  for (const { line, text } of raw) {
    const dated = DATE_RE.exec(text);
    const keyword = KEYWORD_RE.exec(dated ? dated[2] : text);
    if (!keyword) continue; // an ordinary decision, not an acceptance
    const at = `accepted bullet at ${where}:${line}`;
    const note = (kind: AcceptedNoteKind, rule: string | null, refs: string[], rest: string): void => {
      notes.push({ kind, line, text, rule, refs, message: `${at} ${rest}` });
    };
    const body = keyword[1];
    const sep = REASON_SEPARATOR_RE.exec(body);
    const head = sep ? body.slice(0, sep.index) : body;
    const reason = sep ? body.slice(sep.index + sep[0].length).trim() : "";
    const tokens = head.split(/[\s,]+/).map(bareToken).filter((t) => t !== "");
    const rule = tokens[0] ?? null;
    const refs = tokens.slice(1);
    const unparseable = (why: string): void => note("unparseable", rule, refs, `is not read: ${why} — expected ${GRAMMAR}`);
    if (!dated) unparseable("it has no date");
    else if (rule === null) unparseable("it names no rule");
    else if (!Object.hasOwn(RULES, rule)) note("unknown-rule", rule, refs, `names an unknown rule "${rule}" — ignored`);
    else if (!isAcceptableRule(rule)) {
      note("rule-not-acceptable", rule, refs, `names rule "${rule}", which cannot be accepted (only shape-family rules and rules marked acceptable can) — ignored`);
    } else if (refs.length === 0) unparseable("it lists no refs");
    else if (reason === "") unparseable("it gives no reason");
    else bullets.push({ line, text, date: dated[1], rule, refs, reason });
  }
  return { bullets, notes };
}

/** The outcome of reading a model's accepted bullets against its diagnostics. */
export interface Acceptance {
  /** The diagnostics that still count: the input minus the accepted ones, input order. */
  diagnostics: Diagnostic[];
  /** The accepted findings, input order. Listed separately by every consumer, never counted. */
  accepted: AcceptedFinding[];
  /** Bullets that did nothing: parse-time notes, then stale bullets, each group in file order. */
  notes: AcceptedNote[];
}

/** Partition `diagnostics` by the parsed bullets. Pure. */
export function applyAcceptedBullets(diagnostics: Diagnostic[], parsed: ParsedAcceptedBullets, where: string = STATE_FILE_NAME): Acceptance {
  if (parsed.bullets.length === 0) return { diagnostics, accepted: [], notes: parsed.notes };
  const used = new Set<AcceptedBullet>();
  const kept: Diagnostic[] = [];
  const accepted: AcceptedFinding[] = [];
  for (const d of diagnostics) {
    const refs = d.refs ?? [];
    const applicable = d.severity === "error" ? [] : parsed.bullets.filter((b) => b.rule === d.code);
    const covering = refs.map((r) => applicable.filter((b) => b.refs.some((k) => under(r, k))));
    if (refs.length === 0 || covering.some((c) => c.length === 0)) {
      kept.push(d);
      continue;
    }
    const by = parsed.bullets.filter((b) => covering.some((c) => c.includes(b)));
    for (const b of by) used.add(b);
    accepted.push({ diagnostic: d, acceptedBy: by });
  }
  const stale: AcceptedNote[] = parsed.bullets
    .filter((b) => !used.has(b))
    .map((b) => ({
      kind: "stale",
      line: b.line,
      text: b.text,
      rule: b.rule,
      refs: b.refs,
      message: `accepted bullet at ${where}:${b.line} (${b.rule} ${b.refs.join(" ")}) matches no current finding — stale; remove it, or correct its refs`,
    }));
  return { diagnostics: kept, accepted, notes: [...parsed.notes, ...stale] };
}

/** The state file's `Model file:` value without backticks, or null when the bullet is absent. */
function stateModelFile(text: string): string | null {
  const m = /^-\s+\*\*Model file:\*\*\s*(.*)$/m.exec(text);
  return m ? m[1].trim().replace(/^`+|`+$/g, "") : null;
}

/**
 * Read the accepted bullets beside `modelFile` and partition `diagnostics` by them. The state file
 * is `<dir of the model file>/.event-modeling.md` — the same place every other state-file reader
 * looks; a split model's storyline files belong to the root model file, so they share its state
 * file. A state file is shared by every `.em` file in its directory but describes one of them
 * (`Model file:`): when it names another model file, its bullets are not this model's and nothing
 * is read (the rule `em status` follows for the conformance record). No state file, or one that
 * cannot be read: nothing is accepted and there are no notes.
 */
export function acceptFindings(modelFile: string, diagnostics: Diagnostic[]): Acceptance {
  const none: Acceptance = { diagnostics, accepted: [], notes: [] };
  const path = join(dirname(modelFile), STATE_FILE_NAME);
  if (!existsSync(path)) return none;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return none;
  }
  const described = stateModelFile(text);
  if (described !== null && described !== "" && basename(described) !== basename(modelFile)) return none;
  return applyAcceptedBullets(diagnostics, parseAcceptedBullets(text, path), path);
}

/** The notes that concern one slice: those whose bullet lists a ref under `sliceKey`. A bullet
 *  with no refs (unparseable before them) concerns no slice in particular and is left to plain
 *  `em validate` and `--shape`, which report every note. */
export function notesConcerning(notes: AcceptedNote[], sliceKey: string): AcceptedNote[] {
  return notes.filter((n) => n.refs.some((r) => under(r, sliceKey)));
}

/** One text line per accepted finding, for the `accepted (N, not counted):` block. */
export function formatAcceptedLines(accepted: AcceptedFinding[]): string[] {
  return accepted.map((a) => `  ${a.diagnostic.code}: ${(a.diagnostic.refs ?? []).join(", ")} — ${a.acceptedBy.map((b) => b.reason).join("; ")}`);
}
