// SPDX-License-Identifier: MIT
// Coverage for the rule registry itself (src/model/rules.ts, MIL-92). The core invariant —
// every code a validator actually pushes is registered — is already enforced twice over by the
// production code, not just asserted here: TypeScript's RuleCode type rejects an unregistered
// code literal at compile time (npm run typecheck), and makeDiag()/pushDiag() throw at runtime
// as defense-in-depth for any non-literal code. This file covers what those two mechanisms
// don't: registry-level sanity (no drift between the opt-in set and sliceReadyValidate.ts,
// no malformed docAnchor, no empty title/fix), and that the runtime guard actually fires.
import { describe, it, expect } from "vitest";
import { makeDiag, pushDiag, RULES, RuleCode, RuleDef } from "../src/model/rules.js";

// `RULES`'s inferred type (from `as const satisfies Record<...>`) is a union of each entry's
// own narrow literal shape, not `RuleDef` — fine for the registry's own call sites (each key
// access narrows correctly), but iterating with Object.entries() loses that per-key narrowing.
// Widen once here rather than casting at every access below.
const RULE_ENTRIES = Object.entries(RULES) as Array<[RuleCode, RuleDef]>;

const KNOWN_DOC_ANCHORS = new Set([
  "code-map",
  "connection-legality",
  "storylines",
  "lineage",
  "both-ends-of-a-flow",
  "fields-completeness",
  "frontmatter-coherence",
  "slice-readiness",
  "note-binding-mismatch",
  "doc-model-consistency",
  "orphaned-slice-doc",
  "seam-manifest",
  "seam-scope",
  "model-version-stale",
  "strict-public-types",
  "invariants",
  "structured-sections",
  "generated-region-placeholders",
  "duplicate-scenario-titles",
  "scenario-quality",
  "signed-bodies",
  "shape",
]);

const SLICE_READY_CODES = [
  "slice-ready-unknown-slice",
  "slice-ready-no-doc-bound",
  "slice-ready-status-not-ready",
  "slice-ready-open-questions-unchecked",
  "slice-ready-not-ratified",
  "slice-ready-body-changed-since-ratification",
  "slice-ready-missing-ratified-hash",
  "slice-ready-contract-stale",
  "slice-ready-structured-section-malformed",
  "ratified-by-not-in-roster",
  "reviewed-by-not-in-roster",
  "roster-invalid",
  "policy-invalid",
].sort();

describe("RULES registry", () => {
  it("finds every registered rule (guards against a silently empty/truncated table)", () => {
    expect(Object.keys(RULES).length).toBe(139); // GH #596: +all-of-events-no-command; GH #612: +view-resource-unknown-context, api-resource-unresolved, api-resource-name-collision; GH #590: +write-far-from-read, again-batches-writes; GH #614: +code-map-reaction-apart; GH #613: +code-map-persona-unmapped; GH #527: +code-map-invalid, code-map-unknown-repo, code-map-unknown-persona, code-map-unknown-context, code-map-unknown-element, code-map-element-unplaced; GH #493: +policy-invalid; GH #478: +enum-empty, enum-duplicate-member, enum-duplicate-name, enum-name-collision, duplicate-enum-ref; GH #477: +scalar-unknown-base, scalar-duplicate-name, scalar-type-name-collision, duplicate-scalar-ref; GH #411: +frontmatter-status-unrecognized; GH #424: +again-restates-sources; GH #420: +storyline-reads-without-after; GH #398: +view-lookup-source; GH #368: +slice-doc/scenario-title-duplicate; GH #347: +slice-doc/generated-region-placeholder; GH #292: +automation-split-by-outcome, retry-slice-of;  GH #259: +reviewed-by-not-in-roster; // GH #259: +ratified-by-not-in-roster, roster-invalid; // GH #294: +doc-names-unfed-event, doc-omits-fed-event; GH #293: +scenario-when-not-command, scenario-then-not-outcome, invariant-without-scenario; GH #278: +command-repeated-across-slices, alternative-events-no-command; GH #286: +command-second-intent; GH #279: +shared-event-field-mismatch; GH #281: +timeline-entity-clustered; GH #277: +slice-outside-storyline, storyline-after-unknown, storyline-after-cycle, storyline-after-out-of-order; GH #257: +slice-body-changed-since-ratification; GH #256: +slice-ready-missing-ratified-hash; MIL-284: +slice-ready-body-changed-since-ratification; MIL-266: +slice-doc/structured-section-malformed, slice-ready-structured-section-malformed; MIL-238: +slice-ready-contract-stale; MIL-240: +seam-crossing, seam-crossing-greenfield, multi-model-change-set, code-spans-seam; MIL-239: +consumer-not-adapted; // MIL-234: +owner-not-a-handle; MIL-259: +slice-ready-not-ratified; MIL-235: +public-name-not-unique, system-manifest-outdated, consumes-unknown-model, consumes-unknown-element; MIL-237: +public-field-type-unresolved MIL-265: +5 invariants/*
  });

  it("marks exactly the flag-gated codes as optIn — sliceReadyValidate.ts's 8 plus the roster's 3 (GH #259) and --check-signed-bodies' one (GH #257) — nothing else", () => {
    const optInCodes = RULE_ENTRIES
      .filter(([, r]) => r.optIn)
      .map(([code]) => code)
      .sort();
    expect(optInCodes).toEqual([...SLICE_READY_CODES, "slice-body-changed-since-ratification"].sort());
  });

  it("every rule has a non-empty title and fix hint", () => {
    for (const [code, rule] of RULE_ENTRIES) {
      expect(rule.title.trim(), `${code}'s title`).not.toBe("");
      expect(rule.fix.trim(), `${code}'s fix`).not.toBe("");
    }
  });

  it("every rule has a non-empty usageCategory (docs/usage-data.md's fixed vocabulary, MIL-97)", () => {
    for (const [code, rule] of RULE_ENTRIES) {
      expect(rule.usageCategory.trim(), `${code}'s usageCategory`).not.toBe("");
    }
  });

  it("every docAnchor (when present) names a real docs/validation.md section", () => {
    for (const [code, rule] of RULE_ENTRIES) {
      if (rule.docAnchor) expect(KNOWN_DOC_ANCHORS.has(rule.docAnchor), `${code}'s docAnchor "${rule.docAnchor}"`).toBe(true);
    }
  });

  it("every code's severity matches error|warning (RuleDef contract)", () => {
    for (const [code, rule] of RULE_ENTRIES) {
      expect(["error", "warning"], code).toContain(rule.severity);
    }
  });
});

describe("makeDiag / pushDiag", () => {
  it("builds a diagnostic with severity looked up from the registry", () => {
    const d = makeDiag("grid-collision", { message: "test message", line: 5, refs: ["a", "b"] });
    expect(d).toEqual({ severity: "error", code: "grid-collision", message: "test message", line: 5, refs: ["a", "b"] });
  });

  it("pushDiag appends the same shape makeDiag returns", () => {
    const diags: ReturnType<typeof makeDiag>[] = [];
    pushDiag(diags, "open-issue", { message: "an open question" });
    expect(diags).toEqual([{ severity: "warning", code: "open-issue", message: "an open question" }]);
  });

  it("throws on an unregistered code — the runtime defense-in-depth net for a non-literal code", () => {
    // Bypasses RuleCode's compile-time guard on purpose, simulating what a dynamically-built
    // (not string-literal) code could still let through the type system.
    const bogus = "not-a-real-code" as unknown as RuleCode;
    expect(() => makeDiag(bogus, { message: "x" })).toThrow(/unknown rule code "not-a-real-code"/);
  });
});
