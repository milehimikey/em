// SPDX-License-Identifier: MIT
// GH #595 — the one reader of the `shape-accepted:` / `accepted:` bullets in `.event-modeling.md`
// `## Decisions log` (src/catalog/acceptedFindings.ts): the bullet grammar, the `--waive-file`
// match, which rules can be accepted, and the notes for bullets that do nothing. The CLI, MCP and
// engagement-plan surfaces are covered next to their own tests (test/validateShape.test.ts,
// test/mcp.test.ts).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/pipeline.js";
import { RULES, type RuleCode } from "../src/model/rules.js";
import type { Diagnostic } from "../src/model/validate.js";
import { shapeRuleCodes } from "../src/cli/shape.js";
import { computeSliceReadiness } from "../src/catalog/sliceReadyValidate.js";
import { acceptFindings, applyAcceptedBullets, isAcceptableRule, notesConcerning, parseAcceptedBullets } from "../src/catalog/acceptedFindings.js";

const state = (...bullets: string[]) => `# Model\n\n- **Model file:** \`model.em\`\n\n## Decisions log\n\n${bullets.join("\n")}\n\n## Open questions / parking lot\n`;
const diag = (code: string, refs: string[], severity: "warning" | "error" = "warning"): Diagnostic => ({ severity, code, message: `${code} fired`, line: 1, refs });
const RULE = "timeline-entity-clustered";

/** A rule outside the shape family that is not marked acceptable: the mechanism is exercised on it. */
const BORROWED = "both-ends-of-a-flow/view-unconsumed";
/** The rules outside the shape family that GH #591 marked acceptable. */
const MARKED = ["view-no-source", "both-ends-of-a-flow/event-unread"];

/** Mark `code` (a rule that is not acceptable) acceptable for the length of `fn`. */
function withAcceptable<T>(code: RuleCode, fn: () => T): T {
  const def = RULES[code] as { acceptable?: true };
  expect(def.acceptable).toBeUndefined();
  def.acceptable = true;
  try {
    return fn();
  } finally {
    delete def.acceptable;
  }
}

describe("isAcceptableRule", () => {
  it("is true for every shape-family rule, for the two rules GH #591 marked, and for nothing else", () => {
    const acceptable = (Object.keys(RULES) as RuleCode[]).filter(isAcceptableRule);
    expect([...acceptable].sort()).toEqual([...shapeRuleCodes(), ...MARKED].sort());
    for (const code of MARKED) expect(RULES[code as RuleCode].severity).toBe("warning");
    expect(isAcceptableRule(BORROWED)).toBe(false);
    expect(isAcceptableRule("no-such-rule")).toBe(false);
    expect(isAcceptableRule("constructor")).toBe(false);
  });

  it("is true for a rule outside the family once its registry entry says `acceptable: true`", () => {
    withAcceptable(BORROWED, () => expect(isAcceptableRule(BORROWED)).toBe(true));
    expect(isAcceptableRule(BORROWED)).toBe(false);
  });
});

describe("parseAcceptedBullets: the bullet grammar", () => {
  const one = (bullet: string) => parseAcceptedBullets(state(bullet));

  it("reads the documented form, with the bullet's line, date, rule, refs and reason", () => {
    const r = one(`- 2026-10-18: shape-accepted: ${RULE} create-class rename-class — CRUD on purpose`);
    expect(r.notes).toEqual([]);
    expect(r.bullets).toEqual([
      { line: 7, text: `2026-10-18: shape-accepted: ${RULE} create-class rename-class — CRUD on purpose`, date: "2026-10-18", rule: RULE, refs: ["create-class", "rename-class"], reason: "CRUD on purpose" },
    ]);
  });

  it("reads `accepted:` with the same meaning, in any letter case, bold or in backticks", () => {
    for (const keyword of ["accepted:", "Accepted:", "SHAPE-ACCEPTED:", "**shape-accepted:**", "`accepted`:"]) {
      const r = one(`- 2026-10-18: ${keyword} ${RULE} create-class — reason`);
      expect(r.bullets.map((b) => [b.rule, b.refs, b.reason]), keyword).toEqual([[RULE, ["create-class"], "reason"]]);
    }
  });

  it("separates refs by spaces or commas, strips backticks and quotes, and keeps hyphens and slashes", () => {
    const r = one(`- 2026-10-18: shape-accepted: \`${RULE}\` \`create-class\`, "rename-class",retire-class/command.retire-class — reason`);
    expect(r.bullets[0].rule).toBe(RULE);
    expect(r.bullets[0].refs).toEqual(["create-class", "rename-class", "retire-class/command.retire-class"]);
  });

  it("takes an em dash, an en dash, ` - ` or ` -- ` as the reason separator, and splits at the first one", () => {
    for (const sep of [" — ", "—", " – ", " - ", " -- "]) {
      const r = one(`- 2026-10-18: shape-accepted: ${RULE} create-class${sep}kept - on purpose — really`);
      expect(r.bullets.map((b) => [b.refs, b.reason]), sep).toEqual([[["create-class"], "kept - on purpose — really"]]);
    }
  });

  it("joins continuation lines into the reason", () => {
    const r = one(`- 2026-10-18: shape-accepted: ${RULE} create-class — first half,\n  second half`);
    expect(r.bullets[0].reason).toBe("first half, second half");
    expect(r.bullets[0].line).toBe(7);
  });

  it("looks only under `## Decisions log`, and leaves ordinary decisions alone", () => {
    const text = state("- 2026-10-18: renamed the Catalog context", "- 2026-10-19: we accepted: nothing, this is prose") + `- 2026-10-18: shape-accepted: ${RULE} create-class — outside the section\n`;
    expect(parseAcceptedBullets(text)).toEqual({ bullets: [], notes: [] });
    expect(parseAcceptedBullets("no decisions log here\n")).toEqual({ bullets: [], notes: [] });
  });

  it("notes a bullet it cannot read, and says what is missing", () => {
    const cases: [string, string][] = [
      [`- shape-accepted: ${RULE} create-class — reason`, "it has no date"],
      ["- 2026-10-18: shape-accepted: — reason", "it names no rule"],
      [`- 2026-10-18: shape-accepted: ${RULE} — reason`, "it lists no refs"],
      [`- 2026-10-18: shape-accepted: ${RULE} create-class`, "it gives no reason"],
    ];
    for (const [bullet, why] of cases) {
      const r = parseAcceptedBullets(state(bullet), "dir/.event-modeling.md");
      expect(r.bullets, bullet).toEqual([]);
      expect(r.notes.map((n) => [n.kind, n.line]), bullet).toEqual([["unparseable", 7]]);
      expect(r.notes[0].message).toBe(
        `accepted bullet at dir/.event-modeling.md:7 is not read: ${why} — expected \`- <YYYY-MM-DD>: shape-accepted: <rule> <refs> — <reason>\``,
      );
    }
  });

  it("notes an unknown rule, and a registered rule that cannot be accepted — under either spelling", () => {
    const r = parseAcceptedBullets(state("- 2026-10-18: accepted: no-such-rule a — r", `- 2026-10-18: accepted: ${BORROWED} a — r`, "- 2026-10-18: shape-accepted: view-from-unresolved a — r"));
    expect(r.bullets).toEqual([]);
    expect(r.notes.map((n) => [n.kind, n.rule, n.line])).toEqual([
      ["unknown-rule", "no-such-rule", 7],
      ["rule-not-acceptable", BORROWED, 8],
      ["rule-not-acceptable", "view-from-unresolved", 9],
    ]);
    expect(r.notes[0].message).toBe('accepted bullet at .event-modeling.md:7 names an unknown rule "no-such-rule" — ignored');
    expect(r.notes[1].message).toBe(
      `accepted bullet at .event-modeling.md:8 names rule "${BORROWED}", which cannot be accepted (only shape-family rules and rules marked acceptable can) — ignored`,
    );
  });

  it("matches the rule code exactly: a different letter case is an unknown rule", () => {
    expect(one(`- 2026-10-18: shape-accepted: ${RULE.toUpperCase()} create-class — r`).notes.map((n) => n.kind)).toEqual(["unknown-rule"]);
  });
});

describe("applyAcceptedBullets: the --waive-file match", () => {
  const parsed = (...bullets: string[]) => parseAcceptedBullets(state(...bullets));
  const finding = diag(RULE, ["create-class", "rename-class", "retire-class"]);

  it("accepts a finding when every ref lies under a listed ref or slice key", () => {
    const a = applyAcceptedBullets([finding], parsed(`- 2026-10-18: shape-accepted: ${RULE} create-class rename-class retire-class — r`));
    expect(a.diagnostics).toEqual([]);
    expect(a.accepted.map((x) => x.diagnostic)).toEqual([finding]);
    expect(a.accepted[0].acceptedBy.map((b) => b.line)).toEqual([7]);
    expect(a.notes).toEqual([]);
  });

  it("leaves it counted when one ref is not covered, and the bullet is then stale", () => {
    const a = applyAcceptedBullets([finding], parsed(`- 2026-10-18: shape-accepted: ${RULE} create-class rename-class — r`));
    expect(a.diagnostics).toEqual([finding]);
    expect(a.accepted).toEqual([]);
    expect(a.notes.map((n) => [n.kind, n.line])).toEqual([["stale", 7]]);
    expect(a.notes[0].message).toBe(`accepted bullet at .event-modeling.md:7 (${RULE} create-class rename-class) matches no current finding — stale; remove it, or correct its refs`);
  });

  it("covers an element ref by its slice key, never the other way round, and never by a name prefix", () => {
    const el = diag("command-second-intent", ["create-class/command.create-class", "create-class/INV-1"]);
    expect(applyAcceptedBullets([el], parsed("- 2026-10-18: accepted: command-second-intent create-class — r")).accepted).toHaveLength(1);
    expect(applyAcceptedBullets([diag(RULE, ["create-class"])], parsed(`- 2026-10-18: accepted: ${RULE} create-class/command.create-class — r`)).accepted).toEqual([]);
    expect(applyAcceptedBullets([diag(RULE, ["create-classes"])], parsed(`- 2026-10-18: accepted: ${RULE} create-class — r`)).accepted).toEqual([]);
    expect(applyAcceptedBullets([diag(RULE, ["Create-Class"])], parsed(`- 2026-10-18: accepted: ${RULE} create-class — r`)).accepted).toEqual([]);
  });

  it("is scoped to the rule: a bullet for one rule never accepts another rule's finding", () => {
    const a = applyAcceptedBullets([diag("retry-slice-of", ["create-class"])], parsed(`- 2026-10-18: shape-accepted: ${RULE} create-class — r`));
    expect(a.accepted).toEqual([]);
    expect(a.notes.map((n) => n.kind)).toEqual(["stale"]);
  });

  it("lets several bullets of one rule cover a finding together, and names each", () => {
    const a = applyAcceptedBullets([finding], parsed(`- 2026-10-18: shape-accepted: ${RULE} create-class rename-class — first`, `- 2026-10-19: accepted: ${RULE} retire-class — second`));
    expect(a.accepted[0].acceptedBy.map((b) => [b.line, b.reason])).toEqual([[7, "first"], [8, "second"]]);
    expect(a.notes).toEqual([]);
  });

  it("never accepts a finding with no refs, nor an error, and keeps the input order of the rest", () => {
    const noRefs = { ...diag(RULE, []), refs: undefined };
    const error = diag(RULE, ["create-class"], "error");
    const other = diag("view-no-source", ["class-list/view.class-list"]);
    const a = applyAcceptedBullets([other, noRefs, error], parsed(`- 2026-10-18: shape-accepted: ${RULE} create-class — r`));
    expect(a.diagnostics).toEqual([other, noRefs, error]);
    expect(a.accepted).toEqual([]);
  });

  it("with no usable bullet returns the very same diagnostics array", () => {
    const all = [finding];
    expect(applyAcceptedBullets(all, parsed("- 2026-10-18: an ordinary decision")).diagnostics).toBe(all);
  });

  it("a bullet naming a rule that cannot be accepted has no effect and is reported; once the rule is marked acceptable it works", () => {
    const unread = diag(BORROWED, ["class-list/view.class-list"]);
    const bullet = `- 2026-10-18: accepted: ${BORROWED} class-list — read by an export job`;
    const before = applyAcceptedBullets([unread], parsed(bullet));
    expect(before.diagnostics).toEqual([unread]);
    expect(before.notes.map((n) => n.kind)).toEqual(["rule-not-acceptable"]);
    withAcceptable(BORROWED, () => {
      const after = applyAcceptedBullets([unread], parsed(bullet));
      expect(after.diagnostics).toEqual([]);
      expect(after.accepted.map((x) => x.diagnostic)).toEqual([unread]);
      expect(after.notes).toEqual([]);
    });
  });

  it("GH #591: a `view-no-source` or `event-unread` finding is accepted by a bullet naming its slice", () => {
    const unfed = diag("view-no-source", ["class-list/view.class-list"]);
    const unread = diag("both-ends-of-a-flow/event-unread", ["add-class/event.class-added"]);
    const a = applyAcceptedBullets(
      [unfed, unread],
      parsed("- 2026-12-07: accepted: view-no-source class-list — fed by a nightly import", "- 2026-12-07: accepted: both-ends-of-a-flow/event-unread add-class/event.class-added — read by the reporting system"),
    );
    expect(a.diagnostics).toEqual([]);
    expect(a.accepted.map((x) => [x.diagnostic.code, x.acceptedBy.map((b) => b.line)])).toEqual([["view-no-source", [7]], ["both-ends-of-a-flow/event-unread", [8]]]);
    expect(a.notes).toEqual([]);
  });

  it("notesConcerning keeps the notes whose bullet lists a ref under the slice", () => {
    const a = applyAcceptedBullets([], parsed(`- 2026-10-18: accepted: ${RULE} create-class/command.create-class — r`, `- 2026-10-18: accepted: ${RULE} rename-class — r`, "- 2026-10-18: accepted: — r"));
    expect(a.notes).toHaveLength(3);
    expect(notesConcerning(a.notes, "create-class").map((n) => n.line)).toEqual([7]);
    expect(notesConcerning(a.notes, "create")).toEqual([]);
  });
});

describe("acceptFindings: the state file beside the model", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "em-accepted-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const finding = diag(RULE, ["create-class"]);
  const bullet = `- 2026-10-18: shape-accepted: ${RULE} create-class — r`;

  it("reads `.event-modeling.md` in the model file's own directory, for a split model's root file too", () => {
    mkdirSync(join(dir, "storylines"));
    writeFileSync(join(dir, ".event-modeling.md"), state(bullet));
    const a = acceptFindings(join(dir, "model.em"), [finding]);
    expect(a.accepted).toHaveLength(1);
    expect(a.accepted[0].acceptedBy[0].line).toBe(7);
    // a storyline file is never the model file a command is given; the state file is not looked up beside it
    expect(acceptFindings(join(dir, "storylines", "main.em"), [finding]).accepted).toEqual([]);
  });

  it("with no state file accepts nothing, notes nothing and returns the same array", () => {
    const all = [finding];
    const a = acceptFindings(join(dir, "model.em"), all);
    expect(a).toEqual({ diagnostics: all, accepted: [], notes: [] });
    expect(a.diagnostics).toBe(all);
  });

  it("does not read a state file that describes another model file in the directory", () => {
    writeFileSync(join(dir, ".event-modeling.md"), state(bullet));
    expect(acceptFindings(join(dir, "model-asis.em"), [finding])).toEqual({ diagnostics: [finding], accepted: [], notes: [] });
    // no `Model file:` bullet at all (a hand-written file): the bullets are read
    writeFileSync(join(dir, ".event-modeling.md"), `## Decisions log\n${bullet}\n`);
    expect(acceptFindings(join(dir, "model-asis.em"), [finding]).accepted).toHaveLength(1);
  });

  it("names the state file's path in a note", () => {
    writeFileSync(join(dir, ".event-modeling.md"), state(bullet));
    const a = acceptFindings(join(dir, "model.em"), []);
    expect(a.notes[0].message).toContain(`accepted bullet at ${join(dir, ".event-modeling.md")}:7 (`);
  });
});

describe("computeSliceReadiness with accepted findings (the shared --slice-ready / MCP / engagement verdict)", () => {
  const SRC = 'slice "Add Other" {\n  ui Other Form\n  command Add Other\n  event Other Added\n}\n';
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "em-accepted-ready-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const verdict = (bullets: string[], src: string = SRC) => {
    const { model, refs, diagnostics } = compile(src);
    const acceptance = applyAcceptedBullets(diagnostics, parseAcceptedBullets(state(...bullets)));
    return computeSliceReadiness(model, refs, dir, "add-other", { file: join(dir, "model.em"), source: src, diagnostics }, acceptance.diagnostics, {}, acceptance.accepted);
  };

  it("lists an accepted shape finding under `accepted`, not under the scoped diagnostics, and only for the slice it concerns", () => {
    const base = verdict([]);
    expect(base.accepted).toEqual([]);
    const { model, refs, diagnostics } = compile(SRC);
    const shape = diag(RULE, ["add-other"]);
    const elsewhere = diag(RULE, ["another-slice"]);
    const acceptance = applyAcceptedBullets([...diagnostics, shape, elsewhere], parseAcceptedBullets(state(`- 2026-10-18: shape-accepted: ${RULE} add-other another-slice — r`)));
    const r = computeSliceReadiness(model, refs, dir, "add-other", { file: join(dir, "model.em"), source: SRC, diagnostics }, acceptance.diagnostics, {}, acceptance.accepted);
    expect(r.accepted.map((a) => a.diagnostic)).toEqual([shape]);
    expect(r.scoped).not.toContain(shape);
    expect(r.scoped.map((d) => d.code)).toEqual(base.scoped.map((d) => d.code));
    expect(r.blockedBy).toEqual(base.blockedBy);
  });

  it("GH #591: an accepted `event-unread` finding no longer blocks", () => {
    const code = "both-ends-of-a-flow/event-unread";
    const bullet = `- 2026-10-18: accepted: ${code} add-other — read by the reporting system, outside this model`;
    expect(verdict([]).blockedBy).toContain(code);
    const r = verdict([bullet]);
    expect(r.blockedBy).not.toContain(code);
    expect(r.scoped.map((d) => d.code)).not.toContain(code);
    expect(r.accepted.map((a) => a.diagnostic.code)).toEqual([code]);
  });

  it("an accepted finding of a gating rule that is not acceptable still blocks, until the rule is marked", () => {
    const code = "both-ends-of-a-flow/command-untriggered";
    const src = 'slice "Add Other" {\n  command Add Other\n  event Other Added\n}\nslice "Others" {\n  view Others from "Other Added"\n  ui Other List\n}\n';
    const bullet = `- 2026-10-18: accepted: ${code} add-other — issued by a batch job`;
    expect(verdict([], src).blockedBy).toContain(code);
    expect(verdict([bullet], src).blockedBy).toContain(code);
    withAcceptable(code, () => {
      const r = verdict([bullet], src);
      expect(r.blockedBy).not.toContain(code);
      expect(r.accepted.map((a) => a.diagnostic.code)).toEqual([code]);
    });
  });
});
