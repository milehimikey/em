// SPDX-License-Identifier: MIT
// Coverage for `em validate --slice-ready <key>`'s underlying check
// (src/catalog/sliceReadyValidate.ts, MIL-87): the handoff gate without the bridge. Real fs
// fixtures via mkdtempSync, same convention as test/lineageValidate.test.ts and
// test/frontmatterCoherenceValidate.test.ts. Doc resolution is note-bound (docJoin.ts, MIL-91),
// unlike lineage/frontmatter-coherence's filename-only readSliceDoc — every `.em` fixture below
// that expects a doc to be found declares `note "slices/<key>.md"` on an element.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/pipeline.js";
import { validateSliceReady, computeSliceReadyGates, computeSliceReadiness } from "../src/catalog/sliceReadyValidate.js";
import type { Diagnostic } from "../src/model/validate.js";
import { applyAcceptedBullets, parseAcceptedBullets } from "../src/catalog/acceptedFindings.js";
import { generateContract } from "../src/cli/api.js";
import { sliceDocBodyHash } from "../src/catalog/sliceDoc.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "em-slice-ready-validate-"));
  mkdirSync(join(dir, "slices"), { recursive: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function writeDoc(sliceKey: string, extraFrontmatter: string, body = "body\n"): void {
  writeFileSync(
    join(dir, "slices", `${sliceKey}.md`),
    `---\nschemaVersion: 1\npattern: state-change\nswimlane: order\n${extraFrontmatter}---\n${body}`,
  );
}

function readyDiagsOf(src: string, sliceKey: string) {
  const { model, refs, diagnostics } = compile(src);
  return validateSliceReady(model, refs, dir, sliceKey, { file: join(dir, "model.em"), source: src, diagnostics });
}

describe("slice-ready-unknown-slice", () => {
  it("errors when the given key names no slice in the model", () => {
    const diags = readyDiagsOf(`slice "Place" {\n  command Do Thing\n}`, "no-such-slice");
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-unknown-slice",
        refs: ["no-such-slice"],
      }),
    ]);
  });
});

describe("slice-ready-no-doc-bound", () => {
  it("warns when no element declares a note binding to the conventional doc path", () => {
    const diags = readyDiagsOf(`slice "Unbound" {\n  command Do Thing\n}`, "unbound");
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "slice-ready-no-doc-bound",
        refs: ["unbound"],
      }),
    ]);
  });
});

describe("binding-missing-file (reused from docJoin, not re-coded)", () => {
  it("warns when the note names a path but no file exists there", () => {
    const diags = readyDiagsOf(
      `slice "Ghost" {\n  command Do Thing note "slices/ghost.md"\n}`,
      "ghost",
    );
    expect(diags).toEqual([expect.objectContaining({ severity: "warning", code: "binding-missing-file" })]);
  });
});

describe("frontmatter-invalid (reused from docJoin, not re-coded)", () => {
  it("warns when the doc exists but has no frontmatter block", () => {
    writeFileSync(join(dir, "slices", "no-frontmatter.md"), "# Slice: No Frontmatter\n\nbody\n");
    const diags = readyDiagsOf(
      `slice "No Frontmatter" {\n  command Do Thing note "slices/no-frontmatter.md"\n}`,
      "no-frontmatter",
    );
    expect(diags).toEqual([expect.objectContaining({ severity: "warning", code: "frontmatter-invalid" })]);
  });
});

describe("slice-ready-status-not-ready", () => {
  it("warns when the doc is bound and usable but status isn't ready-to-implement", () => {
    writeDoc("draft-slice", "status: draft\nversion: 1\n");
    const diags = readyDiagsOf(
      `slice "Draft Slice" {\n  command Do Thing note "slices/draft-slice.md"\n}`,
      "draft-slice",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "slice-ready-status-not-ready",
        refs: ["draft-slice"],
      }),
    ]);
  });
});

describe("slice-ready-open-questions-unchecked", () => {
  it("warns with the unchecked/total count when Open Questions remain", () => {
    writeDoc(
      "unresolved",
      "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n",
      "## Open Questions\n- [ ] who validates this?\n- [x] already answered\n",
    );
    const diags = readyDiagsOf(
      `slice "Unresolved" {\n  command Do Thing note "slices/unresolved.md"\n}`,
      "unresolved",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "slice-ready-open-questions-unchecked",
        message: expect.stringContaining("1 of 2"),
        refs: ["unresolved"],
      }),
    ]);
  });

  it("combines with slice-ready-status-not-ready when both are true", () => {
    writeDoc("both-wrong", "status: draft\nversion: 1\n", "## Open Questions\n- [ ] unresolved\n");
    const diags = readyDiagsOf(
      `slice "Both Wrong" {\n  command Do Thing note "slices/both-wrong.md"\n}`,
      "both-wrong",
    );
    expect(diags.map((d) => d.code).sort()).toEqual([
      "slice-ready-open-questions-unchecked",
      "slice-ready-status-not-ready",
    ]);
  });
});

describe("cross-slice binding (MIL-121)", () => {
  // The ticket's own repro shape: a view-only slice ("Detect Unpaid Orders") with no doc of its
  // own, covered instead by the reaction slice's doc ("Request Payment") via a ratifying
  // `covers:` entry naming the view slice's key back.
  it("passes the view-only slice through to a ready, no-open-questions covering doc", () => {
    writeDoc(
      "request-payment",
      "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\ncovers: detect-unpaid-orders\n",
      "## Open Questions\n- [x] resolved before ratification\n",
    );
    const diags = readyDiagsOf(
      [
        'slice "Detect Unpaid Orders" {',
        '  view Unpaid Orders from "Order Placed" note "slices/request-payment.md"',
        "}",
        'slice "Request Payment" {',
        "  processor Payment Request Policy from \"Unpaid Orders\" note \"slices/request-payment.md\"",
        "  command Request Payment",
        "  event Payment Requested",
        "}",
      ].join("\n"),
      "detect-unpaid-orders",
    );
    expect(diags).toEqual([]);
  });

  it("reports status-not-ready from the covering doc when it isn't ready-to-implement", () => {
    writeDoc("draft-covering-doc", "status: draft\nversion: 1\ncovers: covered-by-draft\n");
    const diags = readyDiagsOf(
      `slice "Covered By Draft" {\n  view Covered By Draft from "Something" note "slices/draft-covering-doc.md"\n}`,
      "covered-by-draft",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "slice-ready-status-not-ready",
        refs: ["covered-by-draft"],
      }),
    ]);
  });

  it("a cross-note not ratified by the target doc's `covers` is still no-doc-bound", () => {
    writeDoc("uncovering-doc", "status: ready-to-implement\nversion: 1\n"); // no `covers:` at all
    const diags = readyDiagsOf(
      `slice "Not Covered" {\n  view Not Covered from "Something" note "slices/uncovering-doc.md"\n}`,
      "not-covered",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "slice-ready-no-doc-bound",
        refs: ["not-covered"],
      }),
    ]);
  });
});

describe("ready: the all-clear case", () => {
  it("produces zero diagnostics for a bound, usable, ready-to-implement doc with no open questions", () => {
    writeDoc(
      "ready-slice",
      "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n",
      "## Open Questions\n- [x] resolved before ratification\n",
    );
    const diags = readyDiagsOf(
      `slice "Ready Slice" {\n  command Do Thing note "slices/ready-slice.md"\n}`,
      "ready-slice",
    );
    expect(diags).toEqual([]);
  });

  it("produces zero diagnostics for a ready doc with no Open Questions section at all", () => {
    writeDoc("ready-no-questions", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n");
    const diags = readyDiagsOf(
      `slice "Ready No Questions" {\n  command Do Thing note "slices/ready-no-questions.md"\n}`,
      "ready-no-questions",
    );
    expect(diags).toEqual([]);
  });
});

describe("slice-ready-not-ratified (MIL-259)", () => {
  it("errors on a ready-to-implement doc with no ratifiedBy, with the exact message", () => {
    writeDoc("reratified-slice", "status: ready-to-implement\nversion: 2\n");
    const diags = readyDiagsOf(
      `slice "Reratified Slice" {\n  command Do Thing note "slices/reratified-slice.md"\n}`,
      "reratified-slice",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-not-ratified",
        message:
          'slice "reratified-slice" is ready-to-implement but carries no ratifiedBy — record the sign-off with `em slice ratify --by <name>`',
        refs: ["reratified-slice"],
      }),
    ]);
  });

  it("does not add the finding when the status is already not-ready (one blocker, not two)", () => {
    writeDoc("draft-unsigned", "status: draft\nversion: 1\n");
    const diags = readyDiagsOf(
      `slice "Draft Unsigned" {\n  command Do Thing note "slices/draft-unsigned.md"\n}`,
      "draft-unsigned",
    );
    expect(diags.map((d) => d.code)).toEqual(["slice-ready-status-not-ready"]);
  });
});

// MIL-238 — the API-first gate. Each case gets its own model directory so one case's contract
// file never satisfies another's.
describe("slice-ready-contract-stale (MIL-238)", () => {
  const PUBLIC_SRC =
    `model "Shop"\n` +
    `slice "Place Order" {\n  command Place Order public { orderId: uuid } note "slices/place-order.md"\n  event Order Placed public { orderId: uuid, total: decimal }\n}\n` +
    `slice "Audit" {\n  command Record Audit { note: free text } note "slices/audit.md"\n  event Audit Recorded\n}\n`;
  const READY = "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n";

  function modelDir(name: string): string {
    const d = join(dir, name);
    mkdirSync(join(d, "slices"), { recursive: true });
    for (const key of ["place-order", "audit"]) {
      writeFileSync(join(d, "slices", `${key}.md`), `---\nschemaVersion: 1\npattern: state-change\nswimlane: order\n${READY}---\nbody\n`);
    }
    return d;
  }

  function check(d: string, src: string, key: string) {
    const compiled = compile(src);
    const input = { file: join(d, "shop.em"), source: src, diagnostics: compiled.diagnostics };
    return {
      diags: validateSliceReady(compiled.model, compiled.refs, d, key, input),
      gates: computeSliceReadyGates(compiled.model, compiled.refs, d, key, input)!.gates,
    };
  }

  function writeContract(d: string, src: string): string {
    const compiled = compile(src);
    const generated = generateContract(join(d, "shop.em"), src, compiled);
    mkdirSync(join(d, "contracts"), { recursive: true });
    writeFileSync(generated.contractPath, generated.text);
    return generated.contractPath;
  }

  it("errors with the exact message when a public-touching slice's contract is missing", () => {
    const d = modelDir("contract-missing");
    const { diags, gates } = check(d, PUBLIC_SRC, "place-order");
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-contract-stale",
        message: `slice "place-order" touches the public surface but the contract ${join(d, "contracts", "shop.tsp")} is missing — run: em api generate ${join(d, "shop.em")}`,
        refs: ["place-order"],
      }),
    ]);
    expect(gates.contractCurrent).toBe(false);
  });

  it("passes once the contract is generated, and reports stale (exact message) after a public-surface edit", () => {
    const d = modelDir("contract-stale");
    writeContract(d, PUBLIC_SRC);
    expect(check(d, PUBLIC_SRC, "place-order")).toEqual({
      diags: [],
      gates: { docBound: true, frontmatterUsable: true, statusReady: true, noUncheckedOpenQuestions: true, ratified: true, contractCurrent: true },
    });
    const edited = PUBLIC_SRC.replace("total: decimal", "total: decimal, currency: string");
    const { diags, gates } = check(d, edited, "place-order");
    expect(diags.map((x) => x.message)).toEqual([
      `slice "place-order" touches the public surface but the contract ${join(d, "contracts", "shop.tsp")} is stale — run: em api generate ${join(d, "shop.em")}`,
    ]);
    expect(gates.contractCurrent).toBe(false);
  });

  it("an internal-only edit keeps the contract current (no source hash, R12)", () => {
    const d = modelDir("contract-internal-edit");
    writeContract(d, PUBLIC_SRC);
    const edited = PUBLIC_SRC.replace("note: free text", "note: free text, actor: who did it");
    expect(check(d, edited, "place-order").diags).toEqual([]);
  });

  it("leaves a slice with no public element alone, even with no contract at all", () => {
    const d = modelDir("contract-non-public");
    const { diags, gates } = check(d, PUBLIC_SRC, "audit");
    expect(diags).toEqual([]);
    expect(gates.contractCurrent).toBe(true);
  });

  it("is reported alongside the doc findings, even when the doc is not ready", () => {
    const d = modelDir("contract-with-doc-findings");
    writeFileSync(join(d, "slices", "place-order.md"), "---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: draft\nversion: 1\n---\nbody\n");
    const { diags, gates } = check(d, PUBLIC_SRC, "place-order");
    expect(diags.map((x) => x.code)).toEqual(["slice-ready-status-not-ready", "slice-ready-contract-stale"]);
    expect(gates.statusReady).toBe(false);
    expect(gates.contractCurrent).toBe(false);
  });
});

describe("slice-ready-structured-section-malformed (MIL-266)", () => {
  it("blocks a ready, ratified doc whose generated region is malformed, with the exact message", () => {
    writeDoc(
      "ready-malformed",
      "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n",
      "<!-- GENERATED:em-slice-command:start -->\n**Command:** `Do Thing`\n",
    );
    const diags = readyDiagsOf(
      `slice "Ready Malformed" {\n  command Do Thing note "slices/ready-malformed.md"\n}`,
      "ready-malformed",
    );
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-structured-section-malformed",
        message: 'slice "ready-malformed"\'s doc slices/ready-malformed.md: region "em-slice-command" has no end marker',
        refs: ["ready-malformed"],
      }),
    ]);
  });

  it("leaves a 1.13-style free-prose ready doc ready (no markers, no `### Scenario:`)", () => {
    writeDoc(
      "ready-legacy",
      "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n",
      "## Scenarios (Given / When / Then)\n- **Happy path**\n  - **Given:** a\n  - **When:** b\n  - **Then:** c\n## Open Questions\n- [x] done\n",
    );
    const diags = readyDiagsOf(
      `slice "Ready Legacy" {\n  command Do Thing note "slices/ready-legacy.md"\n}`,
      "ready-legacy",
    );
    expect(diags).toEqual([]);
  });
});

describe("computeSliceReadiness (R34, MIL-268: the one verdict CLI, MCP and engagement plan share)", () => {
  const src = `slice "Ready Slice" {\n  command Do Thing note "slices/ready-slice.md"\n}\nslice "Other" {\n  command Other Thing\n}`;
  const run = (key: string, extra: Diagnostic[] = []) => {
    writeDoc("ready-slice", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const { model, refs, diagnostics } = compile(src);
    return computeSliceReadiness(model, refs, dir, key, { file: join(dir, "model.em"), source: src, diagnostics }, extra);
  };

  it("ready with no scoped diagnostics, gates attached", () => {
    const r = run("ready-slice");
    expect(r.ready).toBe(true);
    expect(r.scoped).toEqual([]);
    expect(r.result?.gates.statusReady).toBe(true);
  });

  it("scopes the caller's diagnostics to this slice: another slice's finding does not block it", () => {
    const other: Diagnostic = { severity: "warning", code: "frontmatter-invalid", message: "x", refs: ["other"] };
    const mine: Diagnostic = { severity: "warning", code: "frontmatter-invalid", message: "y", refs: ["ready-slice/command.do-thing"] };
    expect(run("ready-slice", [other]).ready).toBe(true);
    const r = run("ready-slice", [other, mine]);
    expect(r.ready).toBe(false);
    expect(r.scoped).toEqual([mine]);
  });

  it("an unknown key is not ready and has no gates", () => {
    const r = run("nope");
    expect(r.ready).toBe(false);
    expect(r.result).toBeNull();
    expect(r.scoped.map((d) => d.code)).toEqual(["slice-ready-unknown-slice"]);
  });
});

// MIL-284 — the ratified body has an identity: a doc edited after `em slice ratify` recorded
// `ratifiedHash:` is not the spec that was signed.
describe("slice-ready-body-changed-since-ratification (MIL-284)", () => {
  const SIGNED = "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n";
  const matchingHash = sliceDocBodyHash("---\nx: 1\n---\nbody\n"); // writeDoc's default body

  it("is silent when the body still matches ratifiedHash", () => {
    writeDoc("signed-intact", `${SIGNED}ratifiedHash: ${matchingHash}\n`);
    expect(readyDiagsOf(`slice "Signed Intact" {\n  command Do Thing note "slices/signed-intact.md"\n}`, "signed-intact")).toEqual([]);
  });

  it("errors, with the exact message, when the body moved after ratification", () => {
    writeDoc("signed-edited", `${SIGNED}ratifiedHash: ${matchingHash}\n`, "body\n\nAn edit after sign-off.\n");
    const diags = readyDiagsOf(`slice "Signed Edited" {\n  command Do Thing note "slices/signed-edited.md"\n}`, "signed-edited");
    expect(diags).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-body-changed-since-ratification",
        message:
          'slice "signed-edited"\'s doc slices/signed-edited.md was edited after ratification (body no longer matches ratifiedHash) — revert, re-sign a prose-only change in place (`em slice amend --by`), or re-ratify the new content',
        refs: ["signed-edited"],
      }),
    ]);
  });

  it("GH #256: --require-ratified-hash fails a ready doc with no hash (error, stable code), leaves a hashed one and other statuses alone; default unchanged", () => {
    const strict = (src: string, key: string) => {
      const { model, refs, diagnostics } = compile(src);
      return validateSliceReady(model, refs, dir, key, { file: join(dir, "model.em"), source: src, diagnostics }, { requireRatifiedHash: true });
    };
    writeDoc("strict-nohash", SIGNED);
    const src = `slice "Strict Nohash" {\n  command Do Thing note "slices/strict-nohash.md"\n}`;
    expect(readyDiagsOf(src, "strict-nohash")).toEqual([]); // default: a pre-1.15 doc is judged on ratifiedBy alone
    expect(strict(src, "strict-nohash")).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "slice-ready-missing-ratified-hash",
        message:
          'slice "strict-nohash"\'s doc slices/strict-nohash.md is ready-to-implement with no ratifiedHash — --require-ratified-hash is on: re-ratify it (`em slice revise --withdraw`, review, `em slice ratify --by`) so the signed body has an identity',
        refs: ["strict-nohash"],
      }),
    ]);
    writeDoc("strict-hashed", `${SIGNED}ratifiedHash: ${matchingHash}\n`);
    expect(strict(`slice "Strict Hashed" {\n  command Do Thing note "slices/strict-hashed.md"\n}`, "strict-hashed")).toEqual([]);
    writeDoc("strict-draft", "status: draft\nversion: 1\n");
    expect(strict(`slice "Strict Draft" {\n  command Do Thing note "slices/strict-draft.md"\n}`, "strict-draft").map((d) => d.code)).toEqual(["slice-ready-status-not-ready"]);
    // The one verdict helper threads the option through, so `ready` flips with it.
    const { model, refs, diagnostics } = compile(src);
    const contract = { file: join(dir, "model.em"), source: src, diagnostics };
    expect(computeSliceReadiness(model, refs, dir, "strict-nohash", contract, []).ready).toBe(true);
    const r = computeSliceReadiness(model, refs, dir, "strict-nohash", contract, [], { requireRatifiedHash: true });
    expect(r.ready).toBe(false);
    expect(r.scoped.map((d) => d.code)).toEqual(["slice-ready-missing-ratified-hash"]);
    expect(r.result?.gates.ratified).toBe(true); // gates gain no boolean: the verdict is the diagnostic
  });

  it("is silent on a doc with no ratifiedHash (ratified before em 1.15) and off the ready status", () => {
    writeDoc("pre-115", SIGNED, "anything\n");
    expect(readyDiagsOf(`slice "Pre 115" {\n  command Do Thing note "slices/pre-115.md"\n}`, "pre-115")).toEqual([]);
    writeDoc("draft-moved", `status: draft\nversion: 1\nratifiedHash: ${matchingHash}\n`, "moved\n");
    expect(readyDiagsOf(`slice "Draft Moved" {\n  command Do Thing note "slices/draft-moved.md"\n}`, "draft-moved").map((d) => d.code)).toEqual([
      "slice-ready-status-not-ready",
    ]);
  });
});

describe("GH #332: warning-severity diagnostics never flip ready", () => {
  const src = `model "Shop"

slice "Place Order" {
  ui "Checkout"
  command "PlaceOrder" note "slices/place-order.md"
  event "OrderPlaced" @Order
}

slice "Place Order (Backorder)" {
  ui "Checkout"
  command "PlaceOrder"
  event "OrderBackordered" @Order
}

slice "Orders" {
  view "Orders" from "OrderPlaced", "OrderBackordered"
  ui "Orders Page"
}`;
  const run = (text: string, extra = {}) => {
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const { model, refs, diagnostics } = compile(text);
    return computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: text, diagnostics }, diagnostics, extra);
  };

  it("ready is true with the command-repeated-across-slices warning present in diagnostics", () => {
    const r = run(src);
    expect(r.scoped.some((d) => d.code === "command-repeated-across-slices" && d.severity === "warning")).toBe(true);
    expect(r.scoped.some((d) => d.severity === "error")).toBe(false);
    expect(Object.values(r.result!.gates).every((g) => g === true)).toBe(true);
    expect(r.ready).toBe(true);
  });

  it("control: an error-severity diagnostic on the slice still makes ready false", () => {
    const err = { code: "x-error", severity: "error", message: "boom", refs: ["place-order"] } as unknown as Diagnostic;
    const { model, refs, diagnostics } = compile(src);
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const r = computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: src, diagnostics }, [...diagnostics, err]);
    expect(r.ready).toBe(false);
  });

  it("--strict: a promoted advisory gates as an error", () => {
    const adv = { code: "scenario-then-not-outcome", severity: "warning", message: "w", refs: ["place-order"] } as unknown as Diagnostic;
    const { model, refs, diagnostics } = compile(src);
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const call = (strict: boolean) =>
      computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: src, diagnostics }, [...diagnostics, adv], { strict });
    expect(call(false).ready).toBe(true);
    expect(call(true).ready).toBe(false);
    expect(call(true).scoped.find((d) => d.code === "scenario-then-not-outcome")?.severity).toBe("error");
  });

  const withExtra = (codes: string[]) => {
    const extra = codes.map((code) => ({ code, severity: "warning", message: "w", refs: ["place-order"] }) as unknown as Diagnostic);
    const { model, refs, diagnostics } = compile(src);
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    return computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: src, diagnostics }, [...diagnostics, ...extra]);
  };

  it.each([
    "both-ends-of-a-flow/command-untriggered",
    "fields-completeness/event-field-no-source",
    "invariants/public-command-without-invariants",
  ])("allowlist: a lone %s warning makes ready false with all gates true", (code) => {
    const r = withExtra([code]);
    expect(Object.values(r.result!.gates).every((g) => g === true)).toBe(true);
    expect(r.ready).toBe(false);
  });

  it("the issue comment's cases (view-field-no-source + timeline-entity-clustered) stay ready", () => {
    const r = withExtra(["fields-completeness/view-field-no-source", "timeline-entity-clustered"]);
    expect(r.scoped).toHaveLength(2 + r.scoped.filter((d) => d.code === "command-repeated-across-slices").length);
    expect(r.ready).toBe(true);
  });

  it("open-issue alone stays ready", () => {
    expect(withExtra(["open-issue"]).ready).toBe(true);
  });

  it("a real dangling slice (rule fires from the model, not injected) makes ready false with all gates true", () => {
    const real = `model "Shop"

slice "Place Order" {
  command "PlaceOrder" note "slices/place-order.md"
  event "OrderPlaced" @Order
}`;
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const { model, refs, diagnostics } = compile(real);
    const r = computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: real, diagnostics }, diagnostics);
    expect(r.scoped.some((d) => d.code.startsWith("both-ends-of-a-flow/") && d.severity === "warning")).toBe(true);
    expect(Object.values(r.result!.gates).every((g) => g === true)).toBe(true);
    expect(r.ready).toBe(false);
  });
});

describe("GH #377: blockedBy names what flipped ready", () => {
  const issue = `model "Shop"

slice "Place Order" {
  ui "Checkout"
  command "PlaceOrder" note "slices/place-order.md"
  event "OrderPlaced" @Order
  event "OrderAudited" @Audit
}

slice "Orders" {
  view "Orders" from "OrderPlaced"
  ui "Orders Page"
}`;
  const ready = (text: string, extra: Diagnostic[] = []) => {
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const { model, refs, diagnostics } = compile(text);
    return computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: text, diagnostics }, [...diagnostics, ...extra]);
  };
  const warn = (code: string): Diagnostic => ({ code, severity: "warning", message: "w", refs: ["place-order"] }) as unknown as Diagnostic;

  it("the issue's repro: every gate true, ready false, blockedBy names the event-unread warning", () => {
    const r = ready(issue);
    expect(Object.values(r.result!.gates).every((g) => g === true)).toBe(true);
    expect(r.ready).toBe(false);
    expect(r.blockedBy).toEqual(["both-ends-of-a-flow/event-unread"]);
  });

  it("is empty exactly when ready", () => {
    const r = ready(issue.replace('  event "OrderAudited" @Audit\n', ""));
    expect(r.ready).toBe(true);
    expect(r.blockedBy).toEqual([]);
  });

  it("lists errors and gating warnings once each, in first-appearance order; non-gating warnings never appear", () => {
    const err = { code: "x-error", severity: "error", message: "boom", refs: ["place-order"] } as unknown as Diagnostic;
    const r = ready(issue, [warn("command-repeated-across-slices"), err, warn("invariants/public-command-without-invariants"), err]);
    expect(r.blockedBy).toEqual(["both-ends-of-a-flow/event-unread", "x-error", "invariants/public-command-without-invariants"]);
    expect(r.scoped.some((d) => d.code === "command-repeated-across-slices")).toBe(true);
  });

  it("--strict: a promoted advisory shows up as the blocker", () => {
    const clean = issue.replace('  event "OrderAudited" @Audit\n', "");
    writeDoc("place-order", "status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n");
    const { model, refs, diagnostics } = compile(clean);
    const adv = { code: "scenario-then-not-outcome", severity: "warning", message: "w", refs: ["place-order"] } as unknown as Diagnostic;
    const r = computeSliceReadiness(model, refs, dir, "place-order", { file: join(dir, "model.em"), source: clean, diagnostics }, [...diagnostics, adv], { strict: true });
    expect(r.blockedBy).toEqual(["scenario-then-not-outcome"]);
  });
});

describe("GH #591: view-no-source gates, and an accepted finding un-blocks it and event-unread", () => {
  const state = (...bullets: string[]) => `# Shop\n\n- **Model file:** \`model.em\`\n\n## Decisions log\n\n${bullets.join("\n")}\n`;
  const READY_DOC = ["status: ready-to-implement\nversion: 1\nratifiedBy: Alex Rivera\n", "## Open Questions\n- [x] done\n"] as const;
  const verdict = (text: string, key: string, bullets: string[] = []) => {
    writeDoc(key, ...READY_DOC);
    const { model, refs, diagnostics } = compile(text);
    const acceptance = applyAcceptedBullets(diagnostics, parseAcceptedBullets(state(...bullets)));
    const r = computeSliceReadiness(model, refs, dir, key, { file: join(dir, "model.em"), source: text, diagnostics }, acceptance.diagnostics, {}, acceptance.accepted);
    return { ...r, notes: acceptance.notes, plain: diagnostics };
  };
  const orphans = `model "Shop"

slice "Place Order" {
  ui "Checkout"
  command "PlaceOrder"
  event "OrderPlaced" @Order
}

slice "Orders" {
  view "Orders" from "OrderPlaced"
  ui "Orders Page"
}

slice "Orphans" {
  view "Orphans" note "slices/orphans.md"
  ui "Orphans Page"
}`;
  const unread = `model "Shop"

slice "Place Order" {
  ui "Checkout"
  command "PlaceOrder" note "slices/place-order.md"
  event "OrderPlaced" @Order
}`;

  it("a view with no source blocks its slice with every named gate true; it is still a warning in plain validate", () => {
    const r = verdict(orphans, "orphans");
    expect(Object.values(r.result!.gates).every((g) => g === true)).toBe(true);
    expect(r.ready).toBe(false);
    expect(r.blockedBy).toEqual(["view-no-source"]);
    expect(r.plain.filter((d) => d.code === "view-no-source").map((d) => [d.severity, d.refs])).toEqual([["warning", ["orphans/view.orphans"]]]);
    expect(r.plain.some((d) => d.severity === "error")).toBe(false);
  });

  it("blocks only the slice the view is in", () => {
    const { model, refs, diagnostics } = compile(orphans);
    const r = computeSliceReadiness(model, refs, dir, "orders", { file: join(dir, "model.em"), source: orphans, diagnostics }, diagnostics);
    expect(r.blockedBy).not.toContain("view-no-source");
  });

  it("an accepted bullet for view-no-source makes the slice ready and lists the finding as accepted", () => {
    const r = verdict(orphans, "orphans", ["- 2026-12-07: accepted: view-no-source orphans — fed by a nightly import, outside this model"]);
    expect(r.notes).toEqual([]);
    expect(r.ready).toBe(true);
    expect(r.blockedBy).toEqual([]);
    expect(r.scoped.map((d) => d.code)).not.toContain("view-no-source");
    expect(r.accepted.map((a) => [a.diagnostic.code, a.acceptedBy.map((b) => b.reason)])).toEqual([["view-no-source", ["fed by a nightly import, outside this model"]]]);
  });

  it("event-unread: blocked without a bullet, ready with one", () => {
    const code = "both-ends-of-a-flow/event-unread";
    const before = verdict(unread, "place-order");
    expect(before.ready).toBe(false);
    expect(before.blockedBy).toEqual([code]);
    const r = verdict(unread, "place-order", [`- 2026-12-07: accepted: ${code} place-order/event.orderplaced — read by the reporting system`]);
    expect(r.notes).toEqual([]);
    expect(r.ready).toBe(true);
    expect(r.blockedBy).toEqual([]);
    expect(r.accepted.map((a) => a.diagnostic.code)).toEqual([code]);
  });

  it("a bullet for another slice, or for the other rule, un-blocks nothing and is stale", () => {
    const r = verdict(orphans, "orphans", ["- 2026-12-07: accepted: view-no-source orders — wrong slice", "- 2026-12-07: accepted: both-ends-of-a-flow/event-unread orphans — wrong rule"]);
    expect(r.blockedBy).toEqual(["view-no-source"]);
    expect(r.notes.map((n) => n.kind)).toEqual(["stale", "stale"]);
  });
});
