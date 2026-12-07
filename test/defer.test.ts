// SPDX-License-Identifier: MIT
// Coverage for `em slice defer` (src/cli/defer.ts, MIL-275): pure text surgery (applyDefer,
// applyDeferStateFile, reopenDeferred), the fs orchestration, and the CLI acceptance fixture.
// MIL-281 adds `--from-issue`: removeIssueClause / applyDeferOrAppend (pure) and a CLI fixture
// whose slice carries `issue "..."` clauses on its own elements and on a sibling slice's.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyDefer, applyDeferOrAppend, applyDeferStateFile, removeIssueClause, reopenDeferred, signedRewriteRefusal, DeferInput } from "../src/cli/defer.js";

vi.setConfig({ testTimeout: 20_000 });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(ROOT, "src", "cli.ts");
function em(args: string[], cwd: string) {
  const res = spawnSync(process.execPath, [TSX, CLI, ...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

const BASE: DeferInput = {
  question: "retry policy",
  until: "v2",
  decision: "fail fast",
  by: "Alex",
  on: "2026-10-08",
  currentVersion: 1,
};
const DOC =
  "---\nversion: 1\n---\n# Slice\n\n## Open Questions\n\n- [ ] What is the retry policy?\n- [ ] Who owns billing?\n- [x] Settled thing\n\n## Notes\n\n- [ ] not a question\n";

describe("applyDefer (pure)", () => {
  it("rewrites the single matching unchecked item in place", () => {
    const r = applyDefer(DOC, BASE);
    expect(r).toMatchObject({ ok: true, changed: true });
    if (!r.ok) return;
    expect(r.content).toContain(
      "- [x] What is the retry policy? — v1: fail fast; deferred to v2 (2026-10-08, Alex)\n- [ ] Who owns billing?\n",
    );
    expect(r.content).toContain("- [ ] not a question"); // other section untouched
  });
  it("omits the by clause when --by is absent", () => {
    const r = applyDefer(DOC, { ...BASE, by: undefined });
    expect(r.ok && r.content).toContain("deferred to v2 (2026-10-08)\n");
  });
  it("preserves CRLF", () => {
    const crlf = DOC.replace(/\n/g, "\r\n");
    const r = applyDefer(crlf, BASE);
    expect(r.ok && r.content).toBe(
      crlf.replace("- [ ] What is the retry policy?", "- [x] What is the retry policy? — v1: fail fast; deferred to v2 (2026-10-08, Alex)"),
    );
  });
  it("is a no-op when already deferred to the same version", () => {
    const first = applyDefer(DOC, BASE);
    if (!first.ok) throw new Error("setup");
    const again = applyDefer(first.content, BASE);
    expect(again).toMatchObject({ ok: true, content: first.content, changed: false });
  });
  it("refuses: not found", () => {
    expect(applyDefer(DOC, { ...BASE, question: "nothing" })).toEqual({
      ok: false,
      message: 'no unchecked Open Question matching "nothing"',
    });
  });
  it("refuses: no Open Questions section", () => {
    expect(applyDefer("---\nversion: 1\n---\nbody\n", BASE)).toEqual({
      ok: false,
      message: 'no unchecked Open Question matching "retry policy"',
    });
  });
  it("refuses: ambiguous, naming candidates", () => {
    expect(applyDefer(DOC, { ...BASE, question: "?" })).toEqual({
      ok: false,
      message: "ambiguous — matches: What is the retry policy? | Who owns billing?",
    });
  });
  it("refuses: already checked", () => {
    expect(applyDefer(DOC, { ...BASE, question: "Settled" })).toEqual({
      ok: false,
      message: "already checked: Settled thing",
    });
  });
  it("refuses: --until not greater than current / malformed", () => {
    expect(applyDefer(DOC, { ...BASE, until: "v1" })).toEqual({
      ok: false,
      message: "--until v1 must be greater than the doc's current version v1",
    });
    expect(applyDefer(DOC, { ...BASE, until: "2" })).toEqual({
      ok: false,
      message: 'invalid --until "2" — expected v<n> (for example v2)',
    });
  });
  it("refuses control characters in --by", () => {
    expect(applyDefer(DOC, { ...BASE, by: "A\nB" })).toEqual({
      ok: false,
      message: "deferrer name must not be empty or contain control characters",
    });
  });
});

const STATE = "# State\n\n## Decisions log\n<!-- c -->\n- 2026-01-01: old — why\n\n## Open questions / parking lot\n<!-- c -->\n- [ ] x\n\n## Slice inventory\n";
const MIRROR = { question: "retry policy", sliceKey: "pay", until: 2, decision: "fail fast", by: "Alex", on: "2026-10-08", currentVersion: 1 };

describe("applyDeferStateFile (pure)", () => {
  it("appends both bullets at the end of their sections, idempotently", () => {
    const r = applyDeferStateFile(STATE, MIRROR);
    expect(r).toMatchObject({ ok: true, changed: true });
    if (!r.ok) return;
    expect(r.content).toContain(
      '- 2026-01-01: old — why\n- 2026-10-08: deferred "retry policy" on pay to v2 — v1: fail fast — by Alex\n\n## Open',
    );
    expect(r.content).toContain("- [ ] x\n- retry policy (from slice pay, deferred to v2)\n\n## Slice inventory");
    const again = applyDeferStateFile(r.content, MIRROR);
    expect(again).toEqual({ ok: true, content: r.content, changed: false });
  });
  it("preserves CRLF and appends at EOF when the section is last", () => {
    const crlf = "## Decisions log\r\n- a\r\n## Open questions / parking lot\r\n- b";
    const r = applyDeferStateFile(crlf, { ...MIRROR, by: undefined });
    expect(r.ok && r.content).toBe(
      '## Decisions log\r\n- a\r\n- 2026-10-08: deferred "retry policy" on pay to v2 — v1: fail fast\r\n' +
        "## Open questions / parking lot\r\n- b\r\n- retry policy (from slice pay, deferred to v2)\r\n",
    );
  });
  it("refuses a missing heading", () => {
    expect(applyDeferStateFile("## Decisions log\n", MIRROR)).toEqual({
      ok: false,
      message: '.event-modeling.md has no "## Open questions / parking lot" heading',
    });
    expect(applyDeferStateFile("## Open questions / parking lot\n", MIRROR)).toEqual({
      ok: false,
      message: '.event-modeling.md has no "## Decisions log" heading',
    });
  });
});

describe("reopenDeferred (pure)", () => {
  it("re-opens only items deferred to the reached version", () => {
    const a = applyDefer(DOC, BASE);
    const b = a.ok ? applyDefer(a.content, { ...BASE, question: "billing", until: "v3" }) : a;
    if (!b.ok) throw new Error("setup");
    const r = reopenDeferred(b.content, 2);
    expect(r.count).toBe(1);
    expect(r.content).toContain("- [ ] What is the retry policy?\n");
    expect(r.content).toContain("deferred to v3 (2026-10-08, Alex)");
    expect(reopenDeferred(r.content, 2).count).toBe(0);
  });
});

describe("em slice defer (CLI acceptance, MIL-275)", () => {
  let dir: string;
  const slicePath = () => join(dir, "slices", "pay.md");
  const ready = () => em(["validate", "model.em", "--slice-ready", "pay"], dir);
  const openQuestionsErr = () => ready().stderr.includes("Open Question");
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "em-cli-defer-"));
    mkdirSync(join(dir, "slices"));
    writeFileSync(
      slicePath(),
      // `reviewed`, not ratified: GH #236 queues (and never edits) a ratified doc — see deferQueue.test.ts.
      "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: reviewed\nversion: 1\n" +
        "reviewedBy: Sam\nreviewedOn: 2026-10-01\n---\n# Slice: Pay\n\n## Open Questions\n\n- [ ] What is the retry policy?\n",
    );
    writeFileSync(
      join(dir, "model.em"),
      'slice "Pay" {\n  ui Screen @Customer\n  command Pay Now note "slices/pay.md"\n  event Paid\n}\nslice "Read Model" {\n  view Paid List from "Paid"\n  ui List Screen @Customer\n}\n',
    );
    writeFileSync(join(dir, ".event-modeling.md"), STATE);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("complains of the open question, then defers it on the reviewed doc (the body is edited)", () => {
    expect(openQuestionsErr()).toBe(true);
    const d = em(["slice", "defer", "model.em", "pay", "retry policy", "--until", "v2", "--decision", "fail fast", "--by", "Alex", "--on", "2026-10-08"], dir);
    expect(d.stderr).toBe("");
    expect(d.stdout).toBe("deferred: slices/pay.md (retry policy → v2)\n");
    expect(readFileSync(slicePath(), "utf8")).toContain(
      "- [x] What is the retry policy? — v1: fail fast; deferred to v2 (2026-10-08, Alex)",
    );
    expect(openQuestionsErr()).toBe(false);
    const state = readFileSync(join(dir, ".event-modeling.md"), "utf8");
    expect(state).toContain("- What is the retry policy? (from slice pay, deferred to v2)");
    expect(state).toContain('- 2026-10-08: deferred "What is the retry policy?" on pay to v2 — v1: fail fast — by Alex');
  });
  it("a second identical run is a no-op", () => {
    const before = [readFileSync(slicePath(), "utf8"), readFileSync(join(dir, ".event-modeling.md"), "utf8")];
    const d = em(["slice", "defer", "model.em", "pay", "retry policy", "--until", "v2", "--decision", "fail fast", "--by", "Alex", "--on", "2026-10-08"], dir);
    expect(d.status).toBe(0);
    expect(d.stdout).toBe("already deferred (no-op): slices/pay.md\n");
    expect([readFileSync(slicePath(), "utf8"), readFileSync(join(dir, ".event-modeling.md"), "utf8")]).toEqual(before);
  });
  it("refuses with the exact message and exit 1 (checked item)", () => {
    const d = em(["slice", "defer", "model.em", "pay", "retry policy", "--until", "v3", "--decision", "x"], dir);
    expect(d.status).toBe(1);
    expect(d.stderr).toBe(
      "em slice defer: slices/pay.md: already checked: What is the retry policy? — v1: fail fast; deferred to v2 (2026-10-08, Alex)\n",
    );
  });
  it("refuses an invalid --on", () => {
    const a = em(["slice", "defer", "model.em", "pay", "q", "--until", "v2", "--decision", "x", "--on", "nope"], dir);
    expect(a.stderr).toBe('em slice defer: invalid --on date "nope" — expected YYYY-MM-DD\n');
    expect(a.status).toBe(1);
  });
  it("refuses when the state file is absent and writes nothing", () => {
    const d2 = mkdtempSync(join(tmpdir(), "em-cli-defer-nostate-"));
    try {
      mkdirSync(join(d2, "slices"));
      writeFileSync(join(d2, "slices", "pay.md"), "---\nversion: 1\nstatus: draft\nschemaVersion: 1\npattern: state-change\nswimlane: order\n---\n## Open Questions\n\n- [ ] q1\n");
      writeFileSync(join(d2, "model.em"), readFileSync(join(dir, "model.em"), "utf8"));
      const d = em(["slice", "defer", "model.em", "pay", "q1", "--until", "v2", "--decision", "x"], d2);
      expect(d.status).toBe(1);
      expect(d.stderr).toBe("em slice defer: no .event-modeling.md beside the model — defer mirrors into it and never creates it\n");
      expect(readFileSync(join(d2, "slices", "pay.md"), "utf8")).toContain("- [ ] q1");
    } finally {
      rmSync(d2, { recursive: true, force: true });
    }
  });
  it("reratify to v2 re-opens exactly that item and slice-ready fails again", () => {
    // Ship v1 by hand (this is a defer fixture, not a ratify one): since GH #486 a version number
    // moves only once that version has shipped, so v2 — and the questions deferred to it — opens
    // from a shipped doc.
    writeFileSync(slicePath(), readFileSync(slicePath(), "utf8").replace("status: reviewed", "status: implemented\nimplementedIn: https://github.com/org/repo/pull/1\nratifiedBy: Alex\nratifiedOn: 2026-10-02"));
    const r = em(["slice", "reratify", "model.em", "pay"], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("re-opened 1 deferred question(s)");
    expect(readFileSync(slicePath(), "utf8")).toContain("\n- [ ] What is the retry policy?\n");
    expect(ready().status).toBe(1);
  });
});

// --- MIL-281: --from-issue ---------------------------------------------------------------------

describe("removeIssueClause (pure, MIL-281)", () => {
  const EM =
    'slice "Pay" {\n' +
    '  ui Screen @Customer\n' +
    '  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\n' +
    "  event Paid {\n" +
    "    id: UUID\n" +
    '  } issue "Is Paid final?"\n' +
    '  issue "alone on its line"\n' +
    "}\n";
  it("cuts an inline clause out of the declaration line, keeping the other clauses", () => {
    const r = removeIssueClause(EM, 3, "What about chargebacks?");
    expect(r).toMatchObject({ ok: true, removedLine: 3 });
    expect(r.ok && r.content).toBe(EM.replace('  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\n', '  command Pay Now note "slices/pay.md"\n'));
  });
  it("scans forward from the declaration line to a clause trailing the field block's `}`", () => {
    const r = removeIssueClause(EM, 4, "Is Paid final?");
    expect(r).toMatchObject({ ok: true, removedLine: 6 });
    expect(r.ok && r.content).toBe(EM.replace('  } issue "Is Paid final?"\n', "  }\n"));
  });
  it("drops the whole line when the clause was alone on it", () => {
    const r = removeIssueClause(EM, 4, "alone on its line");
    expect(r).toMatchObject({ ok: true, removedLine: 7 });
    expect(r.ok && r.content).toBe(EM.replace('  issue "alone on its line"\n', ""));
  });
  it("matches the decoded text, so an escaped quote in the clause is found by its decoded form", () => {
    const em = 'slice "S" {\n  command Do issue "say \\"hi\\" twice"\n}\n';
    const r = removeIssueClause(em, 2, 'say "hi" twice');
    expect(r.ok && r.content).toBe('slice "S" {\n  command Do\n}\n');
  });
  it("preserves CRLF", () => {
    const crlf = EM.replace(/\n/g, "\r\n");
    const r = removeIssueClause(crlf, 3, "What about chargebacks?");
    expect(r.ok && r.content).toBe(crlf.replace('  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\r\n', '  command Pay Now note "slices/pay.md"\r\n'));
  });
  it("skips a different issue on the way and refuses when the text is never found", () => {
    expect(removeIssueClause(EM, 1, "nothing like this")).toEqual({
      ok: false,
      message: 'no `issue "nothing like this"` clause found at or after line 1',
    });
  });
});

describe("applyDeferOrAppend (pure, MIL-281)", () => {
  const INPUT = { until: "v2", decision: "manual review", by: "Alex", on: "2026-10-08", currentVersion: 1 };
  const ITEM = "- [x] What about chargebacks? — v1: manual review; deferred to v2 (2026-10-08, Alex)";
  it("appends the deferred item at the end of Open Questions", () => {
    const r = applyDeferOrAppend(DOC, "What about chargebacks?", INPUT);
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(r.ok && r.content).toContain(`- [x] Settled thing\n${ITEM}\n\n## Notes\n`);
  });
  it("defers an existing unchecked item in place instead of appending a duplicate", () => {
    const r = applyDeferOrAppend(DOC, "retry policy", INPUT);
    expect(r.ok && r.content).toContain("- [x] What is the retry policy? — v1: manual review; deferred to v2 (2026-10-08, Alex)\n- [ ] Who owns billing?\n");
    expect(r.ok && (r.content.match(/retry policy/g) ?? []).length).toBe(1);
  });
  it("opens an Open Questions section at EOF when the doc has none", () => {
    const r = applyDeferOrAppend("---\nversion: 1\n---\n# Slice\n\nbody", "What about chargebacks?", INPUT);
    expect(r.ok && r.content).toBe(`---\nversion: 1\n---\n# Slice\n\nbody\n\n## Open Questions\n\n${ITEM}\n`);
  });
  it("is idempotent once the item is there", () => {
    const first = applyDeferOrAppend(DOC, "What about chargebacks?", INPUT);
    if (!first.ok) throw new Error("setup");
    expect(applyDeferOrAppend(first.content, "What about chargebacks?", INPUT)).toMatchObject({ ok: true, content: first.content, changed: false });
  });
  it("still validates --until and --decision", () => {
    expect(applyDeferOrAppend(DOC, "x", { ...INPUT, until: "v1" })).toEqual({
      ok: false,
      message: "--until v1 must be greater than the doc's current version v1",
    });
  });
});

describe("em slice defer --from-issue (CLI acceptance, MIL-281)", () => {
  let dir: string;
  const modelPath = () => join(dir, "model.em");
  const slicePath = () => join(dir, "slices", "pay.md");
  const ready = () => em(["validate", "model.em", "--slice-ready", "pay"], dir);
  const issues = () => em(["validate", "model.em", "--list-issues"], dir).stdout;
  const defer = (...args: string[]) => em(["slice", "defer", "model.em", "pay", ...args, "--until", "v2", "--decision", "manual review", "--by", "Alex", "--on", "2026-10-08"], dir);
  const EM =
    'slice "Pay" {\n' +
    "  ui Screen @Customer\n" +
    '  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\n' +
    '  event Paid issue "Is Paid final?"\n' +
    "}\n" +
    'slice "Read Model" {\n' +
    '  view Paid List from "Paid" issue "Are chargebacks shown?"\n' +
    "  ui List Screen @Customer\n" +
    "}\n";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "em-cli-defer-issue-"));
    mkdirSync(join(dir, "slices"));
    writeFileSync(
      slicePath(),
      "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: reviewed\nversion: 1\n" +
        "reviewedBy: Sam\nreviewedOn: 2026-10-01\n---\n# Slice: Pay\n\n## Open Questions\n\n## Notes\n",
    );
    writeFileSync(modelPath(), EM);
    writeFileSync(join(dir, ".event-modeling.md"), STATE);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses both or neither of <question> and --from-issue", () => {
    const both = em(["slice", "defer", "model.em", "pay", "q", "--from-issue", "x", "--until", "v2", "--decision", "d"], dir);
    expect(both.status).toBe(1);
    expect(both.stderr).toBe('em slice defer: pass either "<question>" or --from-issue <text>, not both and not neither\n');
    const neither = em(["slice", "defer", "model.em", "pay", "--until", "v2", "--decision", "d"], dir);
    expect(neither.status).toBe(1);
    expect(neither.stderr).toBe(both.stderr);
  });
  it("refuses an ambiguous text, naming each candidate with its .em line; nothing written", () => {
    const d = defer("--from-issue", "?");
    expect(d.status).toBe(1);
    // The open-issue warnings themselves precede the refusal on stderr (printDiagnostics, like every command).
    expect(d.stderr.endsWith('em slice defer: ambiguous — matches: command "Pay Now" :3 issue "What about chargebacks?" | event "Paid" :4 issue "Is Paid final?"\n')).toBe(true);
    expect(readFileSync(modelPath(), "utf8")).toBe(EM);
  });
  it("refuses a text that matches no issue on THIS slice (a sibling slice's issue is not a candidate)", () => {
    const d = defer("--from-issue", "shown");
    expect(d.status).toBe(1);
    expect(d.stderr.endsWith('em slice defer: no open issue matching "shown" on slice "pay" (see `em validate --list-issues`)\n')).toBe(true);
  });
  it("promotes the issue: doc item appended, state mirrored, clause removed from the .em, --list-issues shrinks", () => {
    expect(issues()).toContain('issue :3 slice "Pay" command "Pay Now": What about chargebacks?');
    expect(ready().status).toBe(1); // open issues count against readiness
    const d = defer("--from-issue", "chargebacks");
    expect(d.stderr).not.toContain("em slice defer:"); // only the model's own open-issue warnings
    expect(d.status).toBe(0);
    expect(d.stdout).toBe('deferred: slices/pay.md (issue "What about chargebacks?" → v2; issue clause removed from model.em:3)\n');
    expect(readFileSync(modelPath(), "utf8")).toBe(EM.replace('  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\n', '  command Pay Now note "slices/pay.md"\n'));
    expect(readFileSync(slicePath(), "utf8")).toContain(
      "## Open Questions\n\n- [x] What about chargebacks? — v1: manual review; deferred to v2 (2026-10-08, Alex)\n\n## Notes\n",
    );
    const state = readFileSync(join(dir, ".event-modeling.md"), "utf8");
    expect(state).toContain("- What about chargebacks? (from slice pay, deferred to v2)");
    expect(state).toContain('- 2026-10-08: deferred "What about chargebacks?" on pay to v2 — v1: manual review — by Alex');
    const after = issues();
    expect(after).not.toContain("What about chargebacks?");
    expect(after).toContain("Are chargebacks shown?"); // the sibling slice's issue is untouched
  });
  it("a second identical run is a no-op on all three files", () => {
    const before = [modelPath(), slicePath(), join(dir, ".event-modeling.md")].map((p) => readFileSync(p, "utf8"));
    const d = defer("--from-issue", "chargebacks");
    expect(d.status).toBe(0);
    expect(d.stdout).toBe("already deferred (no-op): slices/pay.md\n");
    expect([modelPath(), slicePath(), join(dir, ".event-modeling.md")].map((p) => readFileSync(p, "utf8"))).toEqual(before);
  });
  it("deferring the slice's last open issue clears the issues; reratify re-opens both", () => {
    expect(defer("--from-issue", "final").status).toBe(0);
    expect(readFileSync(modelPath(), "utf8")).toContain("  event Paid\n");
    expect(ready().stderr).not.toContain("issue");
    // Ship v1 by hand (this is a defer fixture): v2 opens from a shipped doc (GH #486).
    writeFileSync(slicePath(), readFileSync(slicePath(), "utf8").replace("status: reviewed", "status: implemented\nimplementedIn: https://github.com/org/repo/pull/1\nratifiedBy: Alex\nratifiedOn: 2026-10-02"));
    const r = em(["slice", "reratify", "model.em", "pay"], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("re-opened 2 deferred question(s)");
    expect(readFileSync(slicePath(), "utf8")).toContain("- [ ] What about chargebacks?\n- [ ] Is Paid final?\n");
  });
  it("points at the positional form when the text matches a hand-written `- [ ]` item but no issue clause", () => {
    // After reratify the doc is at v2, both questions are back on it unchecked, and the .em
    // carries no clause.
    const d = em(["slice", "defer", "model.em", "pay", "--from-issue", "chargebacks", "--until", "v3", "--decision", "later"], dir);
    expect(d.status).toBe(1);
    expect(d.stderr.endsWith(
      'em slice defer: no open issue matching "chargebacks" on slice "pay" — but slices/pay.md has an unchecked Open Question containing it; ' +
        'defer that with the positional form: em slice defer <model> pay "chargebacks" --until v3 --decision "..."\n',
    )).toBe(true);
  });
});

describe("skills carry the deferral sentence (MIL-275 grep gate)", () => {
  const SENTENCE =
    'A question this version will not answer is deferred with `em slice defer <model> <key> "<question>" --until v<n> --decision "<what this version does>"` — never left `- [ ]`, never deleted, never answered by guessing.';
  const FROM_ISSUE = '`em slice defer <model> <key> --from-issue "<text>" --until v<n> --decision "<what this version does>"`';
  for (const skill of ["event-modeling-design", "event-modeling-review"]) {
    it(`${skill} names em slice defer, both forms (MIL-275 + MIL-282)`, () => {
      const text = readFileSync(join(ROOT, ".claude", "skills", skill, "SKILL.md"), "utf8");
      expect(text).toContain(SENTENCE);
      expect(text).toContain(FROM_ISSUE);
      expect(text.replace(/\s+/g, " ")).toMatch(/never a deferral|Defer is never used to record an answer/);
    });
  }
  it("the review skill gives each question one of three endings before `em slice review`", () => {
    const review = readFileSync(join(ROOT, ".claude", "skills", "event-modeling-review", "SKILL.md"), "utf8").replace(/\s+/g, " ");
    for (const s of ["**Answered in the room**", "**Raised in the room, not for this version**", "**Already on the doc, not for this version**", "nothing left `- [ ]` and no open `issue`"]) {
      expect(review, s).toContain(s);
    }
  });
});

describe("applyDefer matched text (GH #283)", () => {
  const doc = (...items: string[]) => `---\nversion: 1\n---\n# Slice\n\n## Open Questions\n\n${items.join("\n")}\n\n## Notes\n`;
  const matched = (d: string, q: string) => {
    const r = applyDefer(d, { ...BASE, question: q });
    return r.ok ? r.matched : `ERR ${r.message}`;
  };
  it("returns the whole item, not the match substring", () => {
    expect(matched(doc("- [ ] What is the retry policy?"), "retry policy")).toBe("What is the retry policy?");
  });
  it("returns the bold title when the item opens with one", () => {
    expect(matched(doc("- [ ] **Retry policy** — how many attempts before we give up?"), "attempts")).toBe("Retry policy");
  });
  it("ignores a checked item that also matches the fragment", () => {
    expect(matched(doc("- [x] Who owns retry config? — resolved: ops", "- [ ] What is the retry policy for charges?"), "retry")).toBe(
      "What is the retry policy for charges?",
    );
  });
  it("the idempotent no-op returns the label without the deferral suffix", () => {
    const first = applyDefer(doc("- [ ] What is the retry policy?"), BASE);
    expect(first.ok && first.changed).toBe(true);
    const again = first.ok ? applyDefer(first.content, BASE) : first;
    expect(again).toMatchObject({ ok: true, changed: false, matched: "What is the retry policy?" });
  });
  it("has no matched text when applyDeferOrAppend appends (nothing to match)", () => {
    const r = applyDeferOrAppend(doc("- [ ] x"), "brand new", { ...BASE });
    expect(r.ok && r.matched).toBeFalsy();
  });
});

describe("em slice defer --from-issue on a slice in a storyline model file (GH #608)", () => {
  let dir: string;
  const ROOT_EM = 'model "Shop"\npersona Customer\n\nslice "Browse" {\n  ui Shelf @Customer\n  command Pick Item\n  event Item Picked\n}\n\nstoryline "Checkout" in "checkout/checkout.em"\n';
  // The clause sits on line 5 of the storyline file. Line 5 of the root is `ui Shelf @Customer`.
  const STORY_EM =
    'storyline "Checkout"\n\n' +
    'slice "Pay" {\n' +
    "  ui Screen @Customer\n" +
    '  command Pay Now issue "What about chargebacks?" note "slices/pay.md"\n' +
    "  event Paid\n" +
    "}\n";
  const storyPath = () => join(dir, "checkout", "checkout.em");
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "em-cli-defer-storyline-"));
    mkdirSync(join(dir, "slices"));
    mkdirSync(join(dir, "checkout"));
    writeFileSync(
      join(dir, "slices", "pay.md"),
      "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: reviewed\nversion: 1\n" +
        "reviewedBy: Sam\nreviewedOn: 2026-10-01\n---\n# Slice: Pay\n\n## Open Questions\n\n## Notes\n",
    );
    writeFileSync(join(dir, "model.em"), ROOT_EM);
    writeFileSync(storyPath(), STORY_EM);
    writeFileSync(join(dir, ".event-modeling.md"), STATE);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("removes the clause from the storyline file, at that file's line, and leaves the root alone", () => {
    const d = em(["slice", "defer", "model.em", "pay", "--from-issue", "chargebacks", "--until", "v2", "--decision", "manual review", "--by", "Alex", "--on", "2026-10-08"], dir);
    expect(d.stderr).not.toContain("em slice defer:");
    expect(d.status).toBe(0);
    expect(d.stdout).toBe('deferred: slices/pay.md (issue "What about chargebacks?" → v2; issue clause removed from checkout/checkout.em:5)\n');
    expect(readFileSync(storyPath(), "utf8")).toBe(STORY_EM.replace(' issue "What about chargebacks?"', ""));
    expect(readFileSync(join(dir, "model.em"), "utf8")).toBe(ROOT_EM);
    expect(readFileSync(join(dir, "slices", "pay.md"), "utf8")).toContain("- [x] What about chargebacks? — v1: manual review; deferred to v2 (2026-10-08, Alex)");
    expect(em(["validate", "model.em", "--list-issues"], dir).stdout).not.toContain("chargebacks");
  });

  it("is a no-op the second time", () => {
    const d = em(["slice", "defer", "model.em", "pay", "--from-issue", "chargebacks", "--until", "v2", "--decision", "manual review", "--by", "Alex", "--on", "2026-10-08"], dir);
    expect(d.status).toBe(0);
    expect(d.stdout).toBe("already deferred (no-op): slices/pay.md\n");
  });
});

describe("em slice defer on an item that was unchecked at sign-off (GH #607)", () => {
  const SIGNED =
    "---\nschemaVersion: 1\npattern: state-change\nstatus: ready-to-implement\nversion: 1\nratifiedBy: Alex\nratifiedOn: 2026-10-02\n---\n" +
    "# Slice: Pay\n\n## Open Questions\n\n- [ ] What about chargebacks?\n\n## Notes\n";
  const IN: DeferInput = { question: "chargebacks", until: "v2", decision: "manual review", by: "Alex", on: "2026-10-08", currentVersion: 1 };

  it("refuses the rewrite on a ratified doc and names the way to reopen it", () => {
    expect(signedRewriteRefusal(SIGNED, "pay", IN)).toBe(
      "this question was unchecked when the slice was signed, so it is part of the signed body and deferring it would change what was signed — " +
        "nothing written. To defer it, withdraw the sign-off with `em slice revise <model> pay --withdraw`, defer the question, then ratify again",
    );
  });

  it("on a shipped doc points at the next version", () => {
    const shipped = SIGNED.replace("status: ready-to-implement", "status: implemented");
    expect(signedRewriteRefusal(shipped, "pay", IN)).toContain("`em slice revise <model> pay` opens the next version with the question still open");
  });

  it("is silent when the deferral is an append: no such unchecked item on the doc", () => {
    expect(signedRewriteRefusal(SIGNED, "pay", { ...IN, question: "a question raised after sign-off" })).toBeNull();
    const alreadyDeferred = SIGNED.replace("- [ ] What about chargebacks?", "- [x] What about chargebacks? — v1: manual review; deferred to v2 (2026-10-08, Alex)");
    expect(signedRewriteRefusal(alreadyDeferred, "pay", IN)).toBeNull();
  });

  describe("CLI", () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "em-cli-defer-signed-"));
      mkdirSync(join(dir, "slices"));
      writeFileSync(join(dir, "model.em"), 'slice "Pay" {\n  ui Screen @Customer\n  command Pay Now note "slices/pay.md"\n  event Paid\n}\nslice "Read" {\n  view Paid List from "Paid"\n  ui List @Customer\n}\n');
      writeFileSync(
        join(dir, "slices", "pay.md"),
        "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: reviewed\nversion: 1\nreviewedBy: Sam\nreviewedOn: 2026-10-01\n---\n" +
          "# Slice: Pay\n\n## Open Questions\n\n- [ ] What about chargebacks?\n\n## Notes\n",
      );
      writeFileSync(join(dir, ".event-modeling.md"), STATE);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it("a doc ratified with an unchecked item: defer refuses with the reason, writes nothing, and no longer calls it a bug in em", () => {
      expect(em(["slice", "ratify", "model.em", "pay", "--by", "Alex", "--no-ref"], dir).status).toBe(0);
      const before = readFileSync(join(dir, "slices", "pay.md"), "utf8");
      const state = readFileSync(join(dir, ".event-modeling.md"), "utf8");
      const d = em(["slice", "defer", "model.em", "pay", "chargebacks", "--until", "v2", "--decision", "manual review", "--by", "Alex"], dir);
      expect(d.status).toBe(1);
      expect(d.stderr).toContain("em slice defer: slices/pay.md: this question was unchecked when the slice was signed");
      expect(d.stderr).toContain("em slice revise <model> pay --withdraw");
      expect(d.stderr).not.toContain("bug in em");
      expect(readFileSync(join(dir, "slices", "pay.md"), "utf8")).toBe(before);
      expect(readFileSync(join(dir, ".event-modeling.md"), "utf8")).toBe(state);
    });

    it("a question raised after sign-off is still appended, outside the hash", () => {
      const d = em(["slice", "defer", "model.em", "pay", "What about refunds?", "--until", "v2", "--decision", "manual review", "--by", "Alex", "--on", "2026-10-08"], dir);
      expect(d.status).toBe(0);
      expect(readFileSync(join(dir, "slices", "pay.md"), "utf8")).toContain("- [x] What about refunds? — v1: manual review; deferred to v2 (2026-10-08, Alex)");
    });
  });
});
