// SPDX-License-Identifier: MIT
// GH #277: `storyline "Name" [source "url"] [after "Other"] { slice … }` — parser, the composed
// timeline `after` reads (validate + from/again resolution), export, query, `em slice index`, the
// band render and the `--storyline` subset render.
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse, ParseError } from "../src/parser/parser.js";
import { normalize } from "../src/model/model.js";
import { resolveFromSource, semanticEdges } from "../src/model/edges.js";
import { validate } from "../src/model/validate.js";
import { computeRefs } from "../src/model/refs.js";
import { layout } from "../src/layout/grid.js";
import { compile } from "../src/pipeline.js";
import { buildExportDoc } from "../src/emit/json.js";
import { compileForQuery } from "../src/query/pipeline.js";
import { buildQuerySystem } from "../src/query/system.js";
import { querySlices } from "../src/query/verbs.js";
import { buildSliceIndexTable } from "../src/cli/sliceIndex.js";
import { composeSvg, layoutDot } from "../src/render/render.js";
import { buildStorylineDiagram, resolveStorylineArg } from "../src/render/storylineDiagram.js";
import { buildSliceDiagram } from "../src/render/sliceDiagram.js";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findStoryline, relationOnTimeline, storylineRuns } from "../src/model/storylines.js";

const modelFrom = (src: string) => normalize(parse(src));
const diagsFor = (src: string) => {
  const model = modelFrom(src);
  return validate(model, layout(model), computeRefs(model));
};
const exportDocOf = (src: string) => {
  const { model, refs, diagnostics } = compile(src);
  return buildExportDoc(model, refs, diagnostics, src, "stock.em").doc;
};
const codes = (src: string) => diagsFor(src).map((d) => d.code);

// Main journey + an unrelated storyline declared in between + a follow-up `after` the main one.
// Fully wired at both ends so the only diagnostics are the ones under test.
const THREE = `model "Stock"

context Inventory

storyline "Main" source "docs/stock.md#one" {
  slice "Receive" {
    ui Goods In @Clerk
    command Receive Stock
    event Stock Received @Inventory
  }
  slice "Catalog" {
    view Availability from "Stock Received"
    ui Stock Screen @Clerk
  }
}

storyline "Other" {
  slice "Adjust" {
    ui Adjust Form @Clerk
    command Adjust Stock
    event Stock Adjusted @Inventory
  }
  slice "Recount" {
    view Availability again from "Stock Adjusted"
    ui Recount Screen @Clerk
  }
}

storyline "Follow" after "Main" {
  slice "Watch" {
    automation Low Stock Alert from "Availability"
    command Raise Alert
    event Alert Raised @Inventory
  }
  slice "Alerts" {
    view Alert Board from "Alert Raised"
    ui Alert Screen @Clerk
  }
}
`;

describe("parser: storyline blocks", () => {
  it("groups slices, records source/after and keeps slices in file order", () => {
    const ast = parse(THREE);
    expect(ast.slices.map((s) => s.name)).toEqual(["Receive", "Catalog", "Adjust", "Recount", "Watch", "Alerts"]);
    expect(ast.slices.map((s) => s.storyline)).toEqual(["Main", "Main", "Other", "Other", "Follow", "Follow"]);
    expect(ast.storylines.map((s) => [s.name, s.source, s.after, s.sliceNames])).toEqual([
      ["Main", "docs/stock.md#one", undefined, ["Receive", "Catalog"]],
      ["Other", undefined, undefined, ["Adjust", "Recount"]],
      ["Follow", undefined, "Main", ["Watch", "Alerts"]],
    ]);
  });

  it("accepts source and after in either order, and an unquoted name", () => {
    const a = parse(`storyline "S" after "T" source "u" {\n slice "x" {\n }\n}\n`).storylines[0];
    expect([a.name, a.source, a.after]).toEqual(["S", "u", "T"]);
    const b = parse(`storyline Retire a product source "u" {\n}\n`).storylines[0];
    expect([b.name, b.source]).toEqual(["Retire a product", "u"]);
  });

  it("keeps a brace and the words source/after inside a quoted name or url", () => {
    const st = parse(`storyline "Sell after source" source "https://x/{id}" {\n}\n`).storylines[0];
    expect([st.name, st.source, st.after]).toEqual(["Sell after source", "https://x/{id}", undefined]);
  });

  it("allows slices outside any storyline", () => {
    const ast = parse(`storyline "S" {\n slice "a" {\n }\n}\nslice "b" {\n}\n`);
    expect(ast.slices.map((s) => s.storyline)).toEqual(["S", undefined]);
  });

  it("a second block with a declared name (case-insensitively) CONTINUES that storyline", () => {
    const ast = parse(`storyline "S" source "u" after "T" {\n slice "a" {\n }\n}\nstoryline "T" {\n slice "t" {\n }\n}\nstoryline "s" source "u" {\n slice "b" {\n }\n}\n`);
    expect(ast.storylines.map((s) => [s.name, s.sliceNames])).toEqual([["S", ["a", "b"]], ["T", ["t"]]]);
    expect(ast.slices.map((s) => s.storyline)).toEqual(["S", "T", "S"]);
  });

  it("a continuation block may not add or change source/after (storyline-clause-on-continuation)", () => {
    expect(() => parse(`storyline "S" source "u" {\n}\nstoryline "S" source "other" {\n}\n`)).toThrow(/storyline-clause-on-continuation/);
    expect(() => parse(`storyline "S" {\n}\nstoryline "S" after "T" {\n}\n`)).toThrow(/cannot add one/);
    expect(() => parse(`storyline "S" {\n}\nstoryline "S" source "x" {\n}\n`)).toThrow(ParseError);
  });

  it("rejects nesting, foreign declarations inside the block, and a missing close", () => {
    expect(() => parse(`storyline "A" {\n storyline "B" {\n}\n}\n`)).toThrow(/do not nest/);
    expect(() => parse(`storyline "A" {\n persona X\n}\n`)).toThrow(/not valid inside a storyline/);
    expect(() => parse(`storyline "A" {\n slice "x" {\n }\n`)).toThrow(/missing a closing/);
    // GH #421: a `storyline` line without a body is a storyline MODEL declaration, not an error
    expect(parse(`storyline "A"\n`).storylines[0]).toMatchObject({ name: "A", external: true, file: "a/a.em" });
    expect(() => parse(`storyline "A" after "" {\n}\n`)).toThrow(/non-empty/);
  });
});

describe("validate: storyline rules", () => {
  it("is clean for a well-formed three-storyline model", () => {
    expect(diagsFor(THREE)).toEqual([]);
  });

  it("warns slice-outside-storyline once any storyline exists, and never otherwise", () => {
    const withStory = THREE + `slice "Loose" {\n  view Loose View from "Stock Received"\n  ui Loose Screen @Clerk\n}\n`;
    const diag = diagsFor(withStory).filter((d) => d.code === "slice-outside-storyline");
    expect(diag).toHaveLength(1);
    expect(diag[0].severity).toBe("warning");
    expect(diag[0].message).toContain('"Loose"');
    // No storyline at all: the advisory never fires.
    expect(codes(`slice "a" {\n  ui U @P\n  command C\n  event E\n}\nslice "b" {\n  view V from "E"\n  ui W @P\n}\n`)).not.toContain(
      "slice-outside-storyline",
    );
  });

  it("errors on an unknown `after` target and on cycles (including self)", () => {
    expect(codes(`storyline "A" after "Nope" {\n}\n`)).toContain("storyline-after-unknown");
    const cycle = codes(`storyline "A" after "B" {\n}\nstoryline "B" after "A" {\n}\n`);
    expect(cycle.filter((c) => c === "storyline-after-cycle")).toHaveLength(2);
    expect(codes(`storyline "A" after "A" {\n}\n`)).toContain("storyline-after-cycle");
  });

  it("`after` without a cycle is not a cycle (chains of three are fine)", () => {
    const c = codes(`storyline "A" {\n}\nstoryline "B" after "A" {\n}\nstoryline "C" after "B" {\n}\n`);
    expect(c).not.toContain("storyline-after-cycle");
    expect(c).not.toContain("storyline-after-unknown");
  });

  it("a reaction reads the referenced storyline's end state, not a sibling's instance in between", () => {
    const model = modelFrom(THREE);
    const reaction = model.elements.find((e) => e.name === "Low Stock Alert")!;
    const resolved = resolveFromSource(model, reaction, "Availability")!;
    expect(model.slices[resolved.sliceIndex].name).toBe("Catalog"); // Main's instance
    // Without `after`, file order alone picks the nearest earlier instance: Other's.
    const plain = modelFrom(THREE.replace(' after "Main"', ""));
    const r2 = plain.elements.find((e) => e.name === "Low Stock Alert")!;
    expect(plain.slices[resolveFromSource(plain, r2, "Availability")!.sliceIndex].name).toBe("Recount");
  });

  it("a view in the referenced storyline reading an event of the storyline after it is a backward feed", () => {
    // `Follow` is declared ABOVE `Main` yet comes after it: file order alone would call the event
    // earlier, the composed timeline calls it later.
    const src = `storyline "Follow" after "Main" {
  slice "Raise" {
    ui Raise Form @Clerk
    command Raise Alert
    event Alert Raised
  }
}
storyline "Main" {
  slice "Board" {
    view Alert Board from "Alert Raised"
    ui Alert Screen @Clerk
  }
}
`;
    const c = codes(src);
    expect(c).toContain("view-from-future-event");
  });

  it("a flow the composed timeline reads forward but the file draws right-to-left is storyline-after-out-of-order", () => {
    const src = `storyline "Follow" after "Main" {
  slice "Watch" {
    automation Low Stock Alert from "Availability"
    command Raise Alert
    event Alert Raised
  }
  slice "Alerts" {
    view Alert Board from "Alert Raised"
    ui Alert Screen @Clerk
  }
}
storyline "Main" {
  slice "Receive" {
    ui Goods In @Clerk
    command Receive Stock
    event Stock Received
  }
  slice "Catalog" {
    view Availability from "Stock Received"
    ui Stock Screen @Clerk
  }
}
`;
    const c = codes(src);
    expect(c).toContain("storyline-after-out-of-order");
    expect(c).not.toContain("reaction-from-future-view"); // the composed timeline resolves it
    // Same model without `after`: plain file order, the reaction reads a future view.
    expect(codes(src.replace(' after "Main"', ""))).toContain("reaction-from-future-view");
  });

  it("without `after`, file order is the only timeline (a later storyline's event stays a future event)", () => {
    const src = `storyline "A" {
  slice "Early" {
    view Board from "Late Event"
    ui Screen @Clerk
  }
}
storyline "B" {
  slice "Late" {
    ui Form @Clerk
    command Do Late
    event Late Event
  }
}
`;
    expect(codes(src)).toContain("view-from-future-event");
  });

  it("arrow-backward and loops-to-forward use the composed timeline", () => {
    const base = (after: string) => `storyline "Follow"${after} {
  slice "Raise" {
    ui Raise Form @Clerk
    command Raise Alert
    event Alert Raised
  }
  slice "Board" {
    view Alert Board from "Alert Raised"
    ui Alert Screen @Clerk
  }
}
storyline "Main" {
  slice "Receive" {
    ui Goods In @Clerk
    command Receive Stock
    event Stock Received
  }
  slice "Catalog" {
    view Availability from "Stock Received"
    ui Stock Screen @Clerk
  }
}
arrow Alert Board -> Goods In
`;
    // File order: Board (slice 2) -> Goods In (slice 3) is forward, fine.
    expect(codes(base(""))).not.toContain("arrow-backward");
    // `Follow` after `Main`: Goods In (Main) is earlier than Board (Follow) — the arrow points backward.
    expect(codes(base(' after "Main"'))).toContain("arrow-backward");
  });
});

describe("export, query and slice index", () => {
  it("export carries slice.storyline, model.storylines and schema 1.19", () => {
    const doc = exportDocOf(THREE);
    expect(doc.schemaVersion).toBe("1.24");
    expect(doc.model.slices.map((s) => s.storyline)).toEqual(["Main", "Main", "Other", "Other", "Follow", "Follow"]);
    expect(doc.model.storylines).toEqual([
      { name: "Main", source: "docs/stock.md#one", after: null, sliceKeys: ["receive", "catalog"], file: null },
      { name: "Other", source: null, after: null, sliceKeys: ["adjust", "recount"], file: null },
      { name: "Follow", source: null, after: "Main", sliceKeys: ["watch", "alerts"], file: null },
    ]);
  });

  it("export of a model with no storylines has storyline: null and storylines: []", () => {
    const doc = exportDocOf(`slice "a" {\n  ui U @P\n  command C\n  event E\n}\nslice "b" {\n  view V from "E"\n  ui W @P\n}\n`);
    expect(doc.model.storylines).toEqual([]);
    expect(doc.model.slices.every((s) => s.storyline === null)).toBe(true);
  });

  it("em query slices --storyline filters, carries storyline, and errors on an unknown name", () => {
    const compiled = compileForQuery(THREE, ".");
    const system = buildQuerySystem([{ file: "stock.em", model: compiled.model, refs: compiled.refs, index: compiled.index }]);
    const res = querySlices(system, { storyline: "follow" });
    expect(res.ok && res.results.map((r) => [r.name, r.storyline])).toEqual([
      ["Watch", "Follow"],
      ["Alerts", "Follow"],
    ]);
    const bad = querySlices(system, { storyline: "Nope" });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toContain('"Main"');
    const all = querySlices(system, {});
    expect(all.ok && all.results).toHaveLength(6);
  });

  it("storyline names normalise alike: query and findStoryline agree on case, outer and inner whitespace (GH #348)", () => {
    const compiled = compileForQuery(THREE, ".");
    const system = buildQuerySystem([{ file: "stock.em", model: compiled.model, refs: compiled.refs, index: compiled.index }]);
    const odd = "  fOLLOW  ";
    const spaced = querySlices(system, { storyline: odd });
    const plain = querySlices(system, { storyline: "Follow" });
    expect(spaced.ok && spaced.results.map((r) => r.ref)).toEqual(plain.ok && plain.results.map((r) => r.ref));
    expect(findStoryline(compiled.model, odd)?.name).toBe("Follow");
    const src = `model "W"
context Shop
storyline "Two  Words" {
  slice "S" {
    command Do S { id: UUID }
    event S Done { id: UUID }
  }
}
`;
    const two = compileForQuery(src, ".");
    const q2 = buildQuerySystem([{ file: "w.em", model: two.model, refs: two.refs, index: two.index }]);
    const r = querySlices(q2, { storyline: "two words" });
    expect(r.ok && r.results.map((x) => x.ref)).toEqual(["s"]);
    expect(findStoryline(two.model, "two words")?.name).toBe("Two  Words");
  });

  it("em slice index adds a Storyline column only for a model that declares storylines", () => {
    const withStories = compile(THREE);
    const table = buildSliceIndexTable(withStories.model, withStories.refs, ".", { full: true });
    const lines = table.markdown.split("\n");
    // --full: one section per storyline, the full header with a Storyline column in each
    expect(lines[0]).toBe("### Main");
    expect(lines[3]).toContain("| Slice | Storyline | Pattern |");
    expect(lines[4].startsWith("|---|-------|-----------|")).toBe(true);
    expect(lines[5]).toContain("| 1 | Receive | Main | ");
    expect(table.rows.map((r) => r.storyline)).toEqual(["Main", "Main", "Other", "Other", "Follow", "Follow"]);
    // the default (reader) table groups the same way, numbered within each story, five columns
    const reader = buildSliceIndexTable(withStories.model, withStories.refs, ".");
    expect(reader.markdown).toContain("### Follow\n_2 slices · [diagram](storylines/follow.svg)_\n\n| # | Slice | Pattern | Status | Design doc |");
    expect(reader.markdown).toContain("| 1 | Watch | ");
    expect(reader.storylinesMarkdown).toContain("| Main | 2 | 0 | [storylines/main.svg](storylines/main.svg) |");

    const plain = compile(`slice "a" {\n  ui U @P\n  command C\n  event E\n}\n`);
    const plainTable = buildSliceIndexTable(plain.model, plain.refs, ".");
    expect(plainTable.markdown.split("\n")[0]).not.toContain("Storyline");
  });
});

describe("render: bands and the --storyline subset", () => {
  it("draws one labelled band per run of a storyline's columns above the header row", async () => {
    const { dot, model, grid } = compile(THREE);
    expect(grid.rows[0].band).toBe("storyline");
    expect(grid.rows[1].band).toBe("header");
    const svg = composeSvg(await layoutDot(dot), model, grid, ".", ".");
    expect((svg.match(/class="em-storyline-band"/g) ?? []).length).toBe(3);
    expect(svg).toContain('data-storyline="Main"');
    expect(svg).toContain(">Follow</text>");
    expect(svg).toContain("docs/stock.md#one"); // the source rides the band's tooltip
  });

  it("an interleaved storyline written in the DSL gets one band segment per run", async () => {
    const { model, dot, grid } = compile(`storyline "A" {
  slice "a1" {
    ui U1 @P
    command C1
    event E1
  }
}
storyline "B" {
  slice "b1" {
    view V1 from "E1"
    ui W1 @P
  }
}
storyline "A" {
  slice "a2" {
    ui U2 @P
    command C2
    event E2
  }
  slice "a3" {
    view V2 from "E2"
    ui W2 @P
  }
}
`);
    expect(model.storylines!.map((s) => [s.name, s.sliceIndexes])).toEqual([["A", [0, 2, 3]], ["B", [1]]]);
    expect(storylineRuns(model).map((r) => [r.storyline.name, r.fromCol, r.toCol])).toEqual([
      ["A", 0, 0],
      ["B", 1, 1],
      ["A", 2, 3],
    ]);
    const svg = composeSvg(await layoutDot(dot), model, grid, ".", ".");
    expect((svg.match(/class="em-storyline-band"/g) ?? []).length).toBe(3);
    expect(svg).toContain(">A (cont.)</text>");
  });

  it("`again` resolves on the composed timeline: B above A, B after A", () => {
    const src = `storyline "B" after "A" {
  slice "Later" {
    ui Later Form @Clerk
    command Later Do
    event Later Done
  }
  slice "Later View" {
    view Board again from "Later Done"
    ui Later Screen @Clerk
  }
}
storyline "A" {
  slice "First" {
    ui First Form @Clerk
    command First Do
    event First Done
  }
  slice "First View" {
    view Board from "First Done"
    ui First Screen @Clerk
  }
}
`;
    const model = modelFrom(src);
    const first = model.elements.find((e) => e.name === "Board" && !e.again)!;
    const again = model.elements.find((e) => e.name === "Board" && e.again)!;
    expect(again.logicalId).toBe(first.id);
    expect(first.logicalId).toBe(first.id);
    const c = codes(src);
    expect(c).not.toContain("view-again-without-earlier");
    // Plain file order (no `after`): the B instance is first, so its `again` has no earlier one.
    expect(codes(src.replace(' after "A"', ""))).toContain("view-again-without-earlier");
  });

  it("a model without storylines gets no band row and no band markup", async () => {
    const { dot, model, grid } = compile(`slice "a" {\n  ui U @P\n  command C\n  event E\n}\n`);
    expect(grid.rows.some((r) => r.band === "storyline")).toBe(false);
    const svg = composeSvg(await layoutDot(dot), model, grid, ".", ".");
    expect(svg).not.toContain("em-storyline-band");
  });

  it("--storyline: own slices in order and nothing from outside the storyline (no stub columns)", async () => {
    const { model } = compile(THREE);
    const found = resolveStorylineArg(model, "Follow");
    if ("error" in found) throw new Error(found.error);
    const sub = buildStorylineDiagram(model, found.storyline);
    // Main's end-state view (the reaction's `from`) is read from outside: it gets NO column here,
    // so the reaction's inbound arrow is simply not drawn (the storyline map carries that flow).
    expect(sub.model.slices.map((s) => s.name)).toEqual(["Watch", "Alerts"]);
    expect(sub.model.elements.map((e) => e.name)).not.toContain("Availability");
    const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
    expect(svg).not.toContain('opacity="0.4"');
    expect(svg).not.toContain(">Catalog<");
    expect((svg.match(/class="em-storyline-band"/g) ?? []).length).toBe(1);
    expect(svg).toContain(">Follow</text>");
  });

  it("--storyline joins a storyline's separated blocks into one run, without the slices between them", async () => {
    const src = `storyline "A" {
  slice "a1" {
    ui U1 @P
    command CA
    event EA
  }
}
storyline "B" {
  slice "b1" {
    view V from "EA"
    ui W1 @P
  }
  slice "b2" {
    ui U2 @P
    command CB
    event EB
  }
}
storyline "A" {
  slice "a2" {
    view V again from "EB"
    ui W2 @P
  }
}
`;
    const { model } = compile(src);
    const found = resolveStorylineArg(model, "A");
    if ("error" in found) throw new Error(found.error);
    const sub = buildStorylineDiagram(model, found.storyline);
    expect(sub.model.slices.map((sl) => sl.name)).toEqual(["a1", "a2"]);
    for (const e of semanticEdges(sub.model)) {
      const from = sub.model.byId.get(e.from)!;
      const to = sub.model.byId.get(e.to)!;
      expect(from.sliceIndex, `${from.name} -> ${to.name}`).toBeLessThanOrEqual(to.sliceIndex);
    }
    const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
    expect((svg.match(/class="em-storyline-band"/g) ?? []).length).toBe(1); // a1 | a2, one run
  });

  it("--storyline for an `after` storyline draws only its own slices, on the composed timeline", () => {
    const { model, diagnostics } = compile(`storyline "S" {
  slice "s1" {
    ui U1 @P
    command CS
    event ES
  }
}
storyline "A" {
  slice "a1" {
    view V from "ES"
    ui W1 @P
  }
}
storyline "C" after "A" {
  slice "c1" {
    ui U2 @P
    command CC
    event EC
  }
  slice "c2" {
    view V again from "EC"
    ui W2 @P
  }
  slice "c3" {
    view T from "ES"
    ui W3 @P
  }
}
`);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const found = resolveStorylineArg(model, "C");
    if ("error" in found) throw new Error(found.error);
    const sub = buildStorylineDiagram(model, found.storyline);
    expect(sub.model.slices.map((sl) => sl.name)).toEqual(["c1", "c2", "c3"]);
    for (const e of semanticEdges(sub.model)) {
      const from = sub.model.byId.get(e.from)!;
      const to = sub.model.byId.get(e.to)!;
      expect(from.sliceIndex, `${from.name} -> ${to.name}`).toBeLessThanOrEqual(to.sliceIndex);
    }
  });

  describe("the composed rank is a real total order (cyclic file-order vs after constraints)", () => {
    const files = ["test/fixtures/storyline-cyc.em", "test/fixtures/storyline-cyc2.em"];
    for (const file of files) {
      it(`${file}: strict total order, the storyline's own columns in composed order, stable under input permutations`, () => {
        const { model, diagnostics } = compile(readFileSync(file, "utf8"));
        expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        const n = model.slices.length;
        for (let a = 0; a < n; a++) {
          for (let b = 0; b < n; b++) {
            const ab = relationOnTimeline(model, a, b);
            const ba = relationOnTimeline(model, b, a);
            if (a === b) expect(ab).toBe("same");
            else expect(`${ab}/${ba}`).toMatch(/^(before\/after|after\/before)$/);
          }
        }
        const found = resolveStorylineArg(model, "C");
        if ("error" in found) throw new Error(found.error);
        const order = () => buildStorylineDiagram(model, found.storyline).model.slices.map((sl) => sl.name);
        const base = order();
        expect(base).toEqual(["c0", "c0b", "c3"]);
        const original = [...model.elements];
        const perms = [
          [...original].reverse(),
          [...original.slice(3), ...original.slice(0, 3)],
          [...original.slice(5), ...original.slice(0, 5)].reverse(),
        ];
        for (const perm of perms) {
          model.elements.splice(0, model.elements.length, ...perm);
          expect(order()).toEqual(base);
        }
        model.elements.splice(0, model.elements.length, ...original);
      });
    }
  });

  it("storyline-after-out-of-order wording for a pair not related by `after` (cyc3 fixture)", () => {
    const d = diagsFor(readFileSync("test/fixtures/storyline-cyc3.em", "utf8")).filter((x) => x.code === "storyline-after-out-of-order");
    expect(d.length).toBeGreaterThan(0);
    const m = d.find((x) => x.message.includes('"EX"'))!;
    expect(m.message).toContain('`after "A"` places "C" later on the composed timeline than slice "x1"');
    expect(m.message).toContain('move this storyline block below slice "x1"');
    expect(m.message).not.toContain("reads as forward");
  });

  it("storyline-after-out-of-order names the slice the storyline is declared above", () => {
    const src = `storyline "Follow" after "Main" {
  slice "Watch" {
    automation Low Alert from "Availability"
    command Raise Alert
    event Alert Raised
  }
}
storyline "Main" {
  slice "Catalog" {
    ui Goods In @Clerk
    command Receive Stock
    event Stock Received
  }
  slice "Board" {
    view Availability from "Stock Received"
    ui Stock Screen @Clerk
  }
}
`;
    const d = diagsFor(src).find((x) => x.code === "storyline-after-out-of-order")!;
    expect(d.message).toContain('`after "Main"` places "Follow" later on the composed timeline than slice "Board"');
    expect(d.message).toContain('move this storyline block below slice "Board"');
  });

  it("--storyline for a storyline with no outside reads is just its own slices", () => {
    const { model } = compile(THREE);
    const found = resolveStorylineArg(model, "Main");
    if ("error" in found) throw new Error(found.error);
    const sub = buildStorylineDiagram(model, found.storyline);
    expect(sub.model.slices.map((s) => s.name)).toEqual(["Receive", "Catalog"]);
  });

  it("--storyline names an unknown storyline in its error", () => {
    const { model } = compile(THREE);
    const res = resolveStorylineArg(model, "Nope");
    expect("error" in res && res.error).toContain('"Main", "Other", "Follow"');
    const none = resolveStorylineArg(compile(`slice "a" {\n  ui U @P\n  command C\n  event E\n}\n`).model, "x");
    expect("error" in none && none.error).toContain("no storylines");
  });

  it("the example model validates clean and renders bands plus each storyline alone", async () => {
    const src = readFileSync("examples/storylines.em", "utf8");
    const { dot, model, grid, diagnostics } = compile(src);
    expect(diagnostics).toEqual([]);
    const full = composeSvg(await layoutDot(dot), model, grid, "examples", ".");
    expect((full.match(/class="em-storyline-band"/g) ?? []).length).toBe(3);
    for (const st of model.storylines!) {
      const sub = buildStorylineDiagram(model, st);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, "examples", ".");
      expect(svg).toContain(`data-storyline="${st.name}"`);
    }
    // The `after` storyline draws its own slices only; the main storyline's end state is not in it.
    const retire = buildStorylineDiagram(model, model.storylines!.find((s) => s.name === "Retire a product")!);
    expect(retire.model.slices.map((s) => s.name)).toEqual(["Archive Product", "List Active Products"]);
  });

  // GH #625: a view fed from outside the storyline is marked, and the legend names its sources.
  describe("--storyline marks a view fed from outside the storyline (GH #625)", () => {
    const SHED = "test/fixtures/gh589/shed.em";
    const shed = () => compile(readFileSync(SHED, "utf8"));
    const chase = (model: ReturnType<typeof shed>["model"]) =>
      buildStorylineDiagram(model, model.storylines!.find((s) => s.name === "Chase an overdue loan")!);
    /** Every Graphviz node group (boxes, slice headers, lane labels, the band) keyed by its id. */
    const nodes = (svg: string) => svg.match(/<g id="node\d+" class="node"[\s\S]*?<\/g>/g) ?? [];
    const edges = (svg: string) => (/<g class="em-edges">([\s\S]*?)<\/g>/.exec(svg)![1].match(/<path\b[^>]*\/>/g) ?? []);
    const legendText = (svg: string) =>
      // The text between the tags of each <text> element, read out (not stripped by replace).
      (/<g class="em-note-legend">([\s\S]*?)<\/g>/.exec(svg)?.[1] ?? "")
        .split("</text>")
        .map((chunk) => [...`${chunk}<`.matchAll(/>([^<>]*)</g)].map((m) => m[1]).join(""))
        .join("\n")
        .trim()
        .split("\n");

    it("lists each view's outside sources with the storyline each is in, in `from` order", () => {
      const sub = chase(shed().model);
      const byView = [...sub.model.outsideSources!].map(([id, sources]) => [sub.model.byId.get(id)!.name, sources]);
      expect(byView).toEqual([
        [
          "Overdue Loans To Notify",
          [
            { name: "Tool Checked Out", storyline: "Lend a tool" },
            { name: "Loan Extended", storyline: "Lend a tool" },
            { name: "Tool Returned", storyline: "Lend a tool" },
            { name: "Loan Written Off", storyline: "Write off a loan" },
          ],
        ],
        ["Notices Sent", [{ name: "Loan Extended", storyline: "Lend a tool" }]],
      ]);
    });

    it("draws one numbered stub per marked view and a legend section above \"Kept current by\"", async () => {
      const sub = chase(shed().model);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
      const group = /<g class="em-outside-sources">([\s\S]*?)<\/g><\/g>/.exec(svg)![1];
      expect(group.match(/<title>[^<]*<\/title>/g)).toEqual([
        "<title>1. \"Overdue Loans To Notify\" is fed from outside this storyline: Tool Checked Out (storyline \"Lend a tool\"), " +
          "Loan Extended (storyline \"Lend a tool\"), Tool Returned (storyline \"Lend a tool\"), " +
          "Loan Written Off (storyline \"Write off a loan\")</title>",
        "<title>2. \"Notices Sent\" is fed from outside this storyline: Loan Extended (storyline \"Lend a tool\")</title>",
      ]);
      // one row per view and storyline; a view fed from two storylines keeps one number
      expect(legendText(svg)).toEqual([
        "Fed from outside this storyline",
        "1.Overdue Loans To Notify— Tool Checked Out, Loan Extended, Tool Returned (storyline \"Lend a tool\")",
        "1.Overdue Loans To Notify— Loan Written Off (storyline \"Write off a loan\")",
        "2.Notices Sent— Loan Extended (storyline \"Lend a tool\")",
        "Kept current by",
        "Overdue Loans To Notify— Loan Extended, Tool Returned, Loan Written Off",
        "Notices Sent— Loan Extended",
      ]);
    });

    it("moves nothing: every box, header, lane label and edge path is where em 1.24.0 drew it", async () => {
      const sub = chase(shed().model);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, "test/fixtures/gh589", "test/fixtures/gh589/storylines");
      // storyline.main.svg is this storyline as main rendered it before GH #589 and GH #625.
      const before = readFileSync("test/fixtures/gh589/storylines/storyline.main.svg", "utf8");
      expect(nodes(before).length).toBeGreaterThan(10);
      expect(nodes(svg)).toEqual(nodes(before));
      expect(edges(before).length).toBeGreaterThan(0);
      expect(edges(svg)).toEqual(edges(before));
      const band = (s: string) => /<g class="em-storyline-bands">[\s\S]*?<\/g>/.exec(s)?.[0];
      expect(band(svg)).toBe(band(before));
      // and no column was added for a source
      expect(sub.model.slices.map((s) => s.name)).toEqual(["Overdue Loans To Notify", "Send Overdue Notice", "Notices Sent"]);
      // the whole document differs from the old one by the stubs, the legend section and the canvas height only
      const stripped = svg
        .replace(/<g class="em-outside-sources">[\s\S]*?<\/g><\/g>/, "")
        .replace(/<text [^>]*>Fed from outside this storyline<\/text>(<text [^>]*><tspan [^>]*>\d+\.<\/tspan>[\s\S]*?<\/text>)+/, "");
      const sameButHeights = (s: string) =>
        s.replace(/height="[\d.]+pt"/, "").replace(/viewBox="[^"]*"/, "").replace(/<g class="em-note-legend">[\s\S]*$/, "");
      expect(sameButHeights(stripped)).toBe(sameButHeights(before));
    });

    it("--hide-updates-from draws no stub and no legend section: the 1.24.0 picture", async () => {
      const sub = chase(shed().model);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, "test/fixtures/gh589", "test/fixtures/gh589/storylines", {
        hideUpdatesFrom: true,
      });
      expect(svg).toBe(readFileSync("test/fixtures/gh589/storylines/storyline.main.svg", "utf8"));
    });

    it("an event in no storyline is named without one; a source inside the storyline is not listed", async () => {
      const src = `
persona Clerk
context Stock
slice "Receive" {
  ui Goods In @Clerk
  command Receive Stock
  event Stock Received @Stock
}
storyline "Count" {
  slice "Adjust" {
    ui Count Screen @Clerk
    command Adjust Stock
    event Stock Adjusted @Stock
  }
  slice "Board" {
    view Availability from "Stock Received", "Stock Adjusted"
    ui Stock Screen @Clerk
  }
}
`;
      const { model } = compile(src);
      const sub = buildStorylineDiagram(model, model.storylines![0]);
      expect([...sub.model.outsideSources!.values()]).toEqual([[{ name: "Stock Received", storyline: undefined }]]);
      const svg = composeSvg(await layoutDot(sub.dot), sub.model, sub.grid, ".", ".");
      expect(legendText(svg)).toEqual(["Fed from outside this storyline", "1.Availability— Stock Received"]);
    });

    it("a storyline with no outside source, the full render and --slice carry no marker", async () => {
      const { model, dot, grid } = shed();
      expect(model.outsideSources).toBeUndefined();
      expect(composeSvg(await layoutDot(dot), model, grid, ".", ".")).not.toContain("em-outside-sources");
      const lend = buildStorylineDiagram(model, model.storylines!.find((s) => s.name === "Lend a tool")!);
      expect(lend.model.outsideSources).toBeUndefined();
      const lendSvg = composeSvg(await layoutDot(lend.dot), lend.model, lend.grid, ".", ".");
      expect(lendSvg).not.toContain("outside");
      const slice = buildSliceDiagram(model, model.slices.findIndex((s) => s.name === "Overdue Loans To Notify"));
      expect(slice.model.outsideSources).toBeUndefined();
      const sliceSvg = composeSvg(await layoutDot(slice.dot), slice.model, slice.grid, ".", ".");
      expect(sliceSvg).not.toContain("outside");
    });
  });
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(ROOT, "src", "cli.ts");

describe("CLI: em render --storyline", () => {
  it("writes storylines/<slug>.svg next to the model by default and rejects --slice together", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-storyline-"));
    try {
      const em = (args: string[]) =>
        spawnSync(process.execPath, [TSX, CLI, ...args], { cwd: dir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      writeFileSync(join(dir, "m.em"), THREE);
      const ok = em(["render", "m.em", "--storyline", "Follow"]);
      expect(ok.status).toBe(0);
      expect(readFileSync(join(dir, "storylines", "follow.svg"), "utf8")).toContain("em-storyline-band");
      const both = em(["render", "m.em", "--storyline", "Follow", "--slice", "Watch"]);
      expect(both.status).toBe(1);
      expect(both.stderr).toContain("cannot be combined");
      const bad = em(["render", "m.em", "--storyline", "Nope"]);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("no storyline");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("marks a view fed from outside the storyline in the SVG and a raster format; --hide-updates-from leaves the mark out (GH #625)", () => {
    const dir = mkdtempSync(join(tmpdir(), "em-storyline-outside-"));
    try {
      const em = (args: string[]) =>
        spawnSync(process.execPath, [TSX, CLI, ...args], { cwd: dir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      writeFileSync(join(dir, "shed.em"), readFileSync(join(ROOT, "test/fixtures/gh589/shed.em"), "utf8"));
      expect(em(["render", "shed.em", "--storyline", "Chase an overdue loan"]).status).toBe(0);
      const svg = readFileSync(join(dir, "storylines", "chase-an-overdue-loan.svg"), "utf8");
      expect(svg).toContain('<g class="em-outside-sources">');
      expect(svg).toContain("Fed from outside this storyline");
      expect(em(["render", "shed.em", "--storyline", "Chase an overdue loan", "-o", "chase.png"]).status).toBe(0);
      expect(readFileSync(join(dir, "chase.png")).subarray(1, 4).toString()).toBe("PNG");
      expect(em(["render", "shed.em", "--storyline", "Chase an overdue loan", "--hide-updates-from", "-o", "old.svg"]).status).toBe(0);
      expect(readFileSync(join(dir, "old.svg"), "utf8")).toBe(
        readFileSync(join(ROOT, "test/fixtures/gh589/storylines/storyline.main.svg"), "utf8"),
      );
      // --map writes the same marked subset per storyline
      expect(em(["render", "shed.em", "--map"]).status).toBe(0);
      expect(readFileSync(join(dir, "storylines", "chase-an-overdue-loan.svg"), "utf8")).toBe(svg);
      expect(readFileSync(join(dir, "storylines", "lend-a-tool.svg"), "utf8")).not.toContain("em-outside-sources");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
