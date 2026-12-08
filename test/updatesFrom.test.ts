// SPDX-License-Identifier: MIT
// `updates from` on views (POC, 2026-11-03): the sources that keep rows current or remove
// them. Folded into `from` for every consumer; distinguished only by the edge source
// "updates-from", which the renderer lists in the legend and draws dashed (GH #589 reversed
// the "never drawn" half of GH #414; `--hide-updates-from` gives that picture back).
import { describe, it, expect } from "vitest";
import { parse, ParseError } from "../src/parser/parser.js";
import { compile } from "../src/pipeline.js";
import { semanticEdges } from "../src/model/edges.js";
import { layoutDot, composeSvg } from "../src/render/render.js";
import { buildExport } from "../src/emit/json.js";
import { buildSliceDiagram } from "../src/render/sliceDiagram.js";
import { buildStorylineDiagram } from "../src/render/storylineDiagram.js";
import { tint, UPDATES_STROKE_WIDTH, UPDATES_TINT } from "../src/render/drawEdges.js";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const FIXTURE = "test/fixtures/gh589/shed.em";

/** The drawn edges of a composed SVG, in document order. */
function edgePaths(svg: string): string[] {
  const group = /<g class="em-edges">([\s\S]*?)<\/g>/.exec(svg)![1];
  return group.match(/<path\b[^>]*\/>/g) ?? [];
}

// One storyline holding a view and both of its sources.
const INSIDE = `
model "Inside"
persona Neighbor
context Loans
storyline "Lend a tool" {
  slice "Check Out Tool" {
    ui Checkout @Neighbor
    command Check Out Tool { loanId: LoanId }
    event Tool Checked Out @Loans { loanId: LoanId }
  }
  slice "Return Tool" {
    ui Return @Neighbor
    command Return Tool { loanId: LoanId }
    event Tool Returned @Loans { loanId: LoanId }
  }
  slice "Tools Out" {
    view Tools Out from "Tool Checked Out" updates from "Tool Returned" { loanId: LoanId }
    ui Tools Out Screen @Neighbor
  }
}
`;

const SRC = `
model "Shed"
persona Neighbor
context Loans
slice "Check Out Tool" {
  ui Checkout @Neighbor
  command Check Out Tool { loanId: LoanId, dueDate: Date }
  event Tool Checked Out @Loans { loanId: LoanId, dueDate: Date }
}
slice "Extend Loan" {
  ui Extend @Neighbor
  command Extend Loan { loanId: LoanId, dueDate: Date }
  event Loan Extended @Loans { loanId: LoanId, dueDate: Date }
}
slice "Return Tool" {
  ui Return @Neighbor
  command Return Tool { loanId: LoanId }
  event Tool Returned @Loans { loanId: LoanId }
}
slice "Overdue Loans To Notify" {
  view Overdue Loans To Notify from "Tool Checked Out" updates from "Loan Extended", "Tool Returned" { loanId: LoanId, dueDate: Date }
}
slice "Send Overdue Notice" {
  processor Overdue Notifier from "Overdue Loans To Notify"
  command Send Overdue Notice { loanId: LoanId }
  event Overdue Notice Sent @Loans { loanId: LoanId }
}
slice "Overdue Loans To Notify — sent" {
  view Overdue Loans To Notify again from "Overdue Notice Sent"
  ui Notices @Neighbor
}
`;

describe("`updates from` (view only)", () => {
  it("parses into `updatesFrom` and folds the names into `from` after the `from` names, once each", () => {
    const ast = parse(SRC);
    const view = ast.slices.flatMap((s) => s.elements).find((e) => e.name === "Overdue Loans To Notify" && !e.again)!;
    expect(view.updatesFrom).toEqual(["Loan Extended", "Tool Returned"]);
    expect(view.from).toEqual(["Tool Checked Out", "Loan Extended", "Tool Returned"]);
  });

  it("accepts the clause before `from`, and trailing an inline fields block, without repeating a name", () => {
    const ast = parse(`
context Loans
slice "A" {
  command Do { x: Int }
  event Done @Loans { x: Int }
}
slice "B" {
  command Redo { x: Int }
  event Redone @Loans { x: Int }
}
slice "V" {
  view Work updates from "Redone" from "Done" { x: Int } updates from "Redone", "Done"
}
`);
    const view = ast.slices[2].elements[0];
    expect(view.from).toEqual(["Done", "Redone"]);
    expect(view.updatesFrom).toEqual(["Redone", "Done"]);
  });

  it("is a parse error on anything but a view", () => {
    expect(() =>
      parse(`
context Loans
slice "S" {
  processor P updates from "X"
}
`),
    ).toThrow(ParseError);
    expect(() =>
      parse(`
context Loans
slice "S" {
  processor P updates from "X"
}
`),
    ).toThrow(/`updates from` is only valid on view/);
  });

  it("keeps every source for validation: the model is clean and `Loan Extended`/`Tool Returned` are read", () => {
    const { diagnostics } = compile(SRC);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagnostics.filter((d) => /unread|no reader/i.test(d.message))).toEqual([]);
  });

  it("emits the resolved edges with source \"updates-from\", keeping the trigger's edge as \"from\"", () => {
    const { model } = compile(SRC);
    const es = semanticEdges(model);
    const view = model.byName.get("overdue loans to notify")![0].id;
    const id = (name: string) => model.byName.get(name)![0].id;
    expect(es.find((e) => e.from === id("tool checked out") && e.to === view)?.source).toBe("from");
    expect(es.find((e) => e.from === id("loan extended") && e.to === view)?.source).toBe("updates-from");
    expect(es.find((e) => e.from === id("tool returned") && e.to === view)?.source).toBe("updates-from");
  });

  it("draws an `updates-from` edge dashed and paler than a `from` edge; the legend still lists the view under \"Kept current by\" (GH #589)", async () => {
    const { dot, model, grid } = compile(SRC);
    const svg = composeSvg(await layoutDot(dot), model, grid, ".", ".");
    expect(svg).toContain("Kept current by");
    expect(svg).toContain("Overdue Loans To Notify");
    expect(svg).toContain("— Loan Extended, Tool Returned");
    const all = semanticEdges(model);
    const updates = all.filter((e) => e.source === "updates-from");
    expect(updates).toHaveLength(2);
    const paths = edgePaths(svg);
    expect(paths).toHaveLength(all.length);
    const dashed = paths.filter((p) => p.includes("stroke-dasharray="));
    expect(dashed).toHaveLength(updates.length);
    // An event's `from` link is #B7791F at 1.5; its `updates from` link is a paler tint, thinner.
    const paler = tint("#B7791F", UPDATES_TINT);
    expect(paler).not.toBe("#B7791F");
    for (const p of dashed) {
      expect(p).toContain('class="em-edge-updates"');
      expect(p).toContain(`stroke="${paler}"`);
      expect(p).toContain(`stroke-width="${UPDATES_STROKE_WIDTH}"`);
      expect(p).toContain(`marker-end="url(#em-arrow-${paler.slice(1)})"`);
    }
    expect(svg).toContain(`<marker id="em-arrow-${paler.slice(1)}"`);
    // The legend keys the section to the links with a sample in the same style.
    expect(svg).toMatch(new RegExp(`<line class="em-edge-updates-key"[^>]*stroke="${paler}"[^>]*stroke-dasharray=`));
  });

  it("showing the links moves nothing: every other edge keeps the path it has with them hidden (GH #589)", async () => {
    for (const src of [SRC, readFileSync(FIXTURE, "utf8")]) {
      const { dot, model, grid } = compile(src);
      const raw = await layoutDot(dot);
      const shown = edgePaths(composeSvg(raw, model, grid, ".", "."));
      const hidden = edgePaths(composeSvg(raw, model, grid, ".", ".", { hideUpdatesFrom: true }));
      expect(hidden.length).toBeGreaterThan(0);
      expect(shown.filter((p) => !p.includes("stroke-dasharray="))).toEqual(hidden);
      expect(shown.length).toBeGreaterThan(hidden.length);
    }
  });

  // The *.main.svg files are what main rendered before GH #589 (em 1.24.0, the 1.21.0 picture),
  // made with `em render` in test/fixtures/gh589/ and committed unchanged.
  describe("--hide-updates-from gives the 1.21.0 picture back, byte for byte (GH #589)", () => {
    const fixtureDir = dirname(FIXTURE);
    const hide = { hideUpdatesFrom: true };
    const golden = (rel: string) => readFileSync(join(fixtureDir, rel), "utf8");
    const fixture = () => compile(readFileSync(FIXTURE, "utf8"));

    it("full render", async () => {
      const { dot, model, grid } = fixture();
      const svg = composeSvg(await layoutDot(dot), model, grid, fixtureDir, fixtureDir, hide);
      expect(svg).toBe(golden("full.main.svg"));
      // and the default picture is a different one: it draws the four links
      const shown = composeSvg(await layoutDot(dot), model, grid, fixtureDir, fixtureDir);
      expect(edgePaths(shown).filter((p) => p.includes("stroke-dasharray="))).toHaveLength(4);
    });

    it("--slice of a State View: no column for an `updates from` source", async () => {
      const { model } = fixture();
      const i = model.slices.findIndex((s) => s.name === "Overdue Loans To Notify");
      const sub = buildSliceDiagram(model, i, hide);
      expect(sub.model.slices.map((s) => s.name)).toEqual(["Check Out Tool", "Overdue Loans To Notify"]);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, fixtureDir, join(fixtureDir, "slices"), hide);
      expect(svg).toBe(golden("slices/slice-view.main.svg"));
    });

    it("--slice of an Automation", async () => {
      const { model } = fixture();
      const i = model.slices.findIndex((s) => s.name === "Send Overdue Notice");
      const sub = buildSliceDiagram(model, i, hide);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, fixtureDir, join(fixtureDir, "slices"), hide);
      expect(svg).toBe(golden("slices/slice-automation.main.svg"));
    });

    it("--storyline", async () => {
      const { model } = fixture();
      const sub = buildStorylineDiagram(model, model.storylines!.find((s) => s.name === "Chase an overdue loan")!);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, fixtureDir, join(fixtureDir, "storylines"), hide);
      expect(svg).toBe(golden("storylines/storyline.main.svg"));
    });

    it("`em render --hide-updates-from` writes those same files (full, --slice, --storyline)", async () => {
      const dir = mkdtempSync(join(tmpdir(), "em-gh589-"));
      try {
        copyFileSync(FIXTURE, join(dir, "shed.em"));
        const run = (...args: string[]) =>
          execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "render", join(dir, "shed.em"), "--hide-updates-from", ...args], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          });
        run("-o", join(dir, "full.svg"));
        run("--slice", "Overdue Loans To Notify", "-o", join(dir, "slices", "view.svg"));
        run("--storyline", "Chase an overdue loan", "-o", join(dir, "storylines", "story.svg"));
        expect(readFileSync(join(dir, "full.svg"), "utf8")).toBe(golden("full.main.svg"));
        expect(readFileSync(join(dir, "slices", "view.svg"), "utf8")).toBe(golden("slices/slice-view.main.svg"));
        expect(readFileSync(join(dir, "storylines", "story.svg"), "utf8")).toBe(golden("storylines/storyline.main.svg"));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  });

  it("--slice of a State View gives each `updates from` source its column and draws its link dashed (GH #589)", async () => {
    const { model } = compile(readFileSync(FIXTURE, "utf8"));
    const i = model.slices.findIndex((s) => s.name === "Overdue Loans To Notify");
    const sub = buildSliceDiagram(model, i);
    expect(sub.model.slices.map((s) => s.name)).toEqual([
      "Check Out Tool",
      "Extend Loan",
      "Return Tool",
      "Write Off Loan",
      "Overdue Loans To Notify",
    ]);
    // one hop only: the source event, not the rest of its slice
    expect(sub.model.elements.map((e) => e.name)).toEqual([
      "Tool Checked Out",
      "Loan Extended",
      "Tool Returned",
      "Loan Written Off",
      "Overdue Loans To Notify",
    ]);
    const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
    const paths = edgePaths(svg);
    expect(paths).toHaveLength(4);
    expect(paths.filter((p) => p.includes("stroke-dasharray="))).toHaveLength(3);
  });

  it("a storyline render draws the links whose source is in the storyline and no other; the legend names them all (GH #589, stub is GH #625)", async () => {
    const { model } = compile(readFileSync(FIXTURE, "utf8"));
    const sub = buildStorylineDiagram(model, model.storylines!.find((s) => s.name === "Chase an overdue loan")!);
    const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
    // Every `updates from` source of this storyline's two views lives in another storyline.
    expect(edgePaths(svg).filter((p) => p.includes("stroke-dasharray="))).toEqual([]);
    expect(svg).toContain("— Loan Extended, Tool Returned, Loan Written Off");

    const lend = buildStorylineDiagram(compile(INSIDE).model, compile(INSIDE).model.storylines![0]);
    const inside = composeSvg(await layoutDot(lend.dot), lend.model, lend.grid, ".", ".");
    expect(edgePaths(inside).filter((p) => p.includes("stroke-dasharray="))).toHaveLength(1);
  });

  it("exports `updatesFrom` beside the full `from` list, and the edge source, at schema 1.20", () => {
    const { model, refs, diagnostics } = compile(SRC);
    const doc = JSON.parse(buildExport(model, refs, diagnostics, SRC, "model.em").text);
    expect(doc.schemaVersion).toBe("1.24");
    const view = doc.model.slices.flatMap((s: { elements: { name: string; again: boolean; from: { name: string }[]; updatesFrom: { name: string; ref: string | null }[] | null }[] }) => s.elements)
      .find((e: { name: string; again: boolean }) => e.name === "Overdue Loans To Notify" && !e.again);
    expect(view.from.map((f: { name: string }) => f.name)).toEqual(["Tool Checked Out", "Loan Extended", "Tool Returned"]);
    expect(view.updatesFrom.map((f: { name: string; ref: string | null }) => [f.name, f.ref])).toEqual([
      ["Loan Extended", "extend-loan/event.loan-extended"],
      ["Tool Returned", "return-tool/event.tool-returned"],
    ]);
    expect(doc.model.edges.filter((e: { source: string }) => e.source === "updates-from")).toHaveLength(2);
  });
});
