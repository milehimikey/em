// SPDX-License-Identifier: MIT
// GH #596: `event A & B @Ctx` / `allof { … }` — ONE command records every one of the events, on
// one context, in one lane cell. The alternatives feature (GH #278, alternativeEvents.test.ts) is
// the model this mirrors; these tests also pin that the two are never mistaken for each other.
import { describe, it, expect } from "vitest";
import { parse } from "../src/parser/parser.js";
import { normalize } from "../src/model/model.js";
import { semanticEdges } from "../src/model/edges.js";
import { validate } from "../src/model/validate.js";
import { computeRefs } from "../src/model/refs.js";
import { layout } from "../src/layout/grid.js";
import { compile } from "../src/pipeline.js";
import { buildExportDoc } from "../src/emit/json.js";
import { composeSvg, layoutDot } from "../src/render/render.js";
import { emitDot } from "../src/emit/dot.js";
import { buildSliceRegions } from "../src/catalog/sliceSections.js";
import { buildSliceDocContent } from "../src/cli/sliceNew.js";
import { resolveResources } from "../src/model/resources.js";

// The issue's own model: starting a timer stops the one already running, in one transaction.
const TIMERS = `model "Timers"
context Time
slice "Start Timer" {
  ui Sheet
  command Start Timer { name: String }
  event Timer Stopped & Timer Started @Time public { name: String }
}
slice "Running Timer" {
  view Running Timer from "Timer Started", "Timer Stopped"
  ui Timer Screen
}
`;
const BLOCK = `model "Timers"
context Time
slice "Start Timer" {
  ui Sheet
  command Start Timer { name: String }
  allof {
    event Timer Stopped @Time note "a.md" { stoppedAt: DateTime }
    event Timer Started @Time public { name: String }
  }
  invariant INV-TMR-1 "one running timer"
}
slice "Running Timer" {
  view Running Timer from "Timer Started", "Timer Stopped"
  ui Timer Screen
}
`;
const modelFrom = (src: string) => normalize(parse(src));
const diagsFor = (src: string) => {
  const model = modelFrom(src);
  return validate(model, layout(model), computeRefs(model));
};
const eventsOf = (src: string) => modelFrom(src).slices[0].elements.filter((e) => e.kind === "event");
const inSlice = (body: string) => `model "M"\ncontext C\nslice "S" {\n command Do\n${body}\n}\n`;

describe("all-of events — inline form (GH #596)", () => {
  it("parses one line into one full event per name, sharing context/clauses/fields", () => {
    const evs = eventsOf(TIMERS);
    expect(evs.map((e) => e.name)).toEqual(["Timer Stopped", "Timer Started"]);
    expect(evs.every((e) => e.context === "Time" && e.public === true)).toBe(true);
    expect(evs.map((e) => e.fields?.map((f) => f.name))).toEqual([["name"], ["name"]]);
    expect(evs.map((e) => e.allOfGroup)).toEqual([evs[0].id, evs[0].id]);
    expect(evs[1].fields).not.toBe(evs[0].fields);
  });

  it("is never an alternatives group", () => {
    expect(eventsOf(TIMERS).map((e) => e.alternativeGroup)).toEqual([undefined, undefined]);
    expect(eventsOf(BLOCK).map((e) => e.alternativeGroup)).toEqual([undefined, undefined]);
    const alt = eventsOf(inSlice(" event A | B @C"));
    expect(alt.map((e) => e.allOfGroup)).toEqual([undefined, undefined]);
  });

  it("validates clean and shares one lane cell (no grid-collision)", () => {
    expect(diagsFor(TIMERS)).toEqual([]);
    expect(layout(modelFrom(TIMERS)).collisions).toEqual([]);
  });

  it("model.edges: command -> each event", () => {
    const m = modelFrom(TIMERS);
    const cmd = m.elements.find((e) => e.kind === "command")!;
    const targets = semanticEdges(m).filter((e) => e.from === cmd.id).map((e) => m.byId.get(e.to)!.name);
    expect(targets).toEqual(["Timer Stopped", "Timer Started"]);
  });

  it("takes more than two events", () => {
    const evs = eventsOf(inSlice(" event A & B & C @C"));
    expect(evs.map((e) => e.name)).toEqual(["A", "B", "C"]);
    expect(new Set(evs.map((e) => e.allOfGroup))).toEqual(new Set([evs[0].id]));
    expect(layout(modelFrom(inSlice(" event A & B & C @C"))).collisions).toEqual([]);
  });

  it("a quoted name keeps a literal '&'; other kinds keep it unquoted", () => {
    const m = modelFrom(`model "M"\nslice "S" {\n ui Terms & Conditions\n command Accept Terms & Conditions\n event "Terms & Conditions Accepted"\n}\n`);
    expect(m.slices[0].elements.map((e) => e.name)).toEqual([
      "Terms & Conditions",
      "Accept Terms & Conditions",
      "Terms & Conditions Accepted",
    ]);
    expect(m.slices[0].elements.every((e) => e.allOfGroup === undefined)).toBe(true);
    const mixed = eventsOf(inSlice(` event "R & D Started" & Budget Reserved @C`));
    expect(mixed.map((e) => e.name)).toEqual(["R & D Started", "Budget Reserved"]);
  });

  it("an empty side is a parse error that names the quoting fix", () => {
    expect(() => parse(inSlice(" event A & @C"))).toThrow(/both sides of every '&'.*quote the name/);
    expect(() => parse(inSlice(" event & B @C"))).toThrow(/both sides of every '&'/);
  });

  it("refuses the same event twice", () => {
    expect(() => parse(inSlice(" event A & a @C"))).toThrow(/lists "a" twice/);
  });

  it("refuses `|` and `&` mixed on one line", () => {
    expect(() => parse(inSlice(" event A | B & C @C"))).toThrow(/`\|` and `&` cannot be mixed/);
    expect(() => parse(inSlice(" event A & B | C @C"))).toThrow(/`\|` and `&` cannot be mixed/);
  });

  it("refuses a context per event — events on different contexts are a fan, not a group", () => {
    expect(() => parse(inSlice(" event A @Alpha & B @Beta"))).toThrow(/share one context/);
    expect(() => parse(`model "M"\nslice "S" {\n command Do\n allof {\n  event A @X\n  event B @Y\n }\n}\n`)).toThrow(
      /share one context.*separate `event` lines/,
    );
  });

  it("a context whose own name has an '&' is still one context", () => {
    const evs = eventsOf(`model "M"\ncontext Sales & Marketing\nslice "S" {\n command Do\n event A & B @Sales & Marketing\n}\n`);
    expect(evs.map((e) => [e.name, e.context])).toEqual([
      ["A", "Sales & Marketing"],
      ["B", "Sales & Marketing"],
    ]);
  });

  it("standalone tag lines reach every event", () => {
    const evs = eventsOf(inSlice(" event A & B @C { k: String, j: String }\n tag grp from k, j"));
    expect(evs.map((e) => e.tags?.length)).toEqual([1, 1]);
  });
});

describe("all-of events — block form (GH #596)", () => {
  it("each event keeps its own fields and clauses, one group, one cell", () => {
    const m = modelFrom(BLOCK);
    const [a, b] = m.slices[0].elements.filter((e) => e.kind === "event");
    expect(a.fields?.map((f) => f.name)).toEqual(["stoppedAt"]);
    expect(b.fields?.map((f) => f.name)).toEqual(["name"]);
    expect(a.note).toBe("a.md");
    expect(a.public).toBeUndefined();
    expect(b.public).toBe(true);
    expect([a.allOfGroup, b.allOfGroup]).toEqual([a.id, a.id]);
    expect(layout(m).collisions).toEqual([]);
    expect(diagsFor(BLOCK).filter((d) => d.severity === "error")).toEqual([]);
  });

  it("supports multi-line field blocks", () => {
    const evs = eventsOf(inSlice(" allof {\n  event A @C {\n   x: String\n  }\n  event B @C {\n   y: String\n  }\n }"));
    expect(evs.map((e) => e.fields?.[0].name)).toEqual(["x", "y"]);
  });

  it("needs two events, holds only events, lists each once, and must close", () => {
    expect(() => parse(inSlice(" allof {\n  event A\n }"))).toThrow(/`allof` block needs at least two/);
    expect(() => parse(inSlice(" allof {\n  view A\n }"))).toThrow(/not valid inside an allof block/);
    expect(() => parse(inSlice(" allof {\n  event A\n  event A\n }"))).toThrow(/lists "A" twice/);
    expect(() => parse(inSlice(" allof"))).toThrow(/`allof` must be written `allof \{`/);
    expect(() => parse(`model "M"\nslice "S" {\n allof {\n  event A\n  event B\n`)).toThrow(/`allof` block is missing a closing/);
  });

  it("does not nest, in or with `oneof`, and takes no inline group of either kind", () => {
    expect(() => parse(inSlice(" allof {\n  allof {\n"))).toThrow(/`allof` blocks do not nest/);
    expect(() => parse(inSlice(" oneof {\n  allof {\n"))).toThrow(/`allof` is not valid inside `oneof`/);
    expect(() => parse(inSlice(" allof {\n  oneof {\n"))).toThrow(/`oneof` is not valid inside `allof`/);
    expect(() => parse(inSlice(" allof {\n  event A & B\n  event C\n }"))).toThrow(/inside `allof \{ … \}` write one `event` per line/);
    expect(() => parse(inSlice(" allof {\n  event A | B\n  event C\n }"))).toThrow(/not valid inside `allof/);
    expect(() => parse(inSlice(" oneof {\n  event A & B\n  event C\n }"))).toThrow(/not valid inside `oneof/);
  });

  it("an all-of group and an alternatives group can sit in one slice on different contexts", () => {
    const src = `model "M"\ncontext C\ncontext D\nslice "S" {\n command Do\n event A & B @C\n event X | Y @D\n}\n`;
    const m = modelFrom(src);
    expect(layout(m).collisions).toEqual([]);
    const evs = m.slices[0].elements.filter((e) => e.kind === "event");
    expect(evs.map((e) => (e.allOfGroup ? "and" : e.alternativeGroup ? "or" : "-"))).toEqual(["and", "and", "or", "or"]);
  });
});

describe("all-of events — rules (GH #596)", () => {
  it("a standalone invariant binds to ALL events (both forms) and is declared once", () => {
    for (const src of [inSlice(' event A & B @C\n invariant INV-ABC-1 "r"'), BLOCK.replace("INV-TMR-1", "INV-ABC-1")]) {
      const evs = eventsOf(src);
      expect(evs.map((e) => e.invariants?.map((i) => i.id))).toEqual([["INV-ABC-1"], ["INV-ABC-1"]]);
      expect(diagsFor(src).map((d) => d.code)).not.toContain("invariants/duplicate-id");
    }
  });

  it("an invariant inside an allof binds to the event above it only, and the doc says so", () => {
    const src = inSlice(' allof {\n  event A @C\n  invariant INV-ABC-1 "first"\n  event B @C\n }\n invariant INV-ABC-2 "both"');
    expect(eventsOf(src).map((e) => e.invariants?.map((i) => i.id))).toEqual([["INV-ABC-1", "INV-ABC-2"], ["INV-ABC-2"]]);
    const inv = buildSliceRegions(compile(src).model, [0]).find((r) => r.kind === "invariants")!;
    expect(inv.body).toEqual(["- **INV-ABC-1** — first — binds to `A` only", "- **INV-ABC-2** — both"]);
  });

  it("errors when the group has no command, under its own code", () => {
    const diags = diagsFor(`model "M"\nslice "S" {\n event A & B @C\n}\n`);
    const d = diags.find((x) => x.code === "all-of-events-no-command")!;
    expect(d.severity).toBe("error");
    expect(d.message).toContain('"A" & "B"');
    expect(diags.map((x) => x.code)).not.toContain("alternative-events-no-command");
    expect(diagsFor(`model "M"\nslice "S" {\n event A | B @C\n}\n`).map((x) => x.code)).not.toContain("all-of-events-no-command");
  });

  it("two events on one context WITHOUT a group still collide, and the message offers both forms", () => {
    const d = diagsFor(inSlice(" event A @C\n event B @C")).find((x) => x.code === "grid-collision")!;
    expect(d.message).toContain("event A | B @Context");
    expect(d.message).toContain("event A & B @Context");
    const cmd = diagsFor(`model "M"\nslice "S" {\n command Do\n command Do2\n}\n`).find((x) => x.code === "grid-collision")!;
    expect(cmd.message).not.toContain("event A & B");
  });

  it("a third event beside the group on the same context collides", () => {
    expect(diagsFor(inSlice(" event A & B @C\n event D @C")).map((d) => d.code)).toContain("grid-collision");
  });

  it("an unresolved name that is the group joined by '&' points at the quoting fix", () => {
    // A model written before 1.25.0: one event whose name carried an unquoted `&`.
    const src = `model "M"\ncontext C\nslice "S" {\n command Accept\n event Terms & Conditions Accepted @C\n}\nslice "V" {\n view Accepted from "Terms & Conditions Accepted"\n ui Screen\n}\n`;
    const d = diagsFor(src).find((x) => x.code === "view-from-unresolved")!;
    expect(d.message).toContain("line 5 declares 2 events joined by `&`");
    expect(d.message).toContain('event "Terms & Conditions Accepted"');
    const other = diagsFor(src.replace('from "Terms & Conditions Accepted"', 'from "Fish & Chips"')).find((x) => x.code === "view-from-unresolved")!;
    expect(other.message).not.toContain("joined by");
  });

  it("the command's context is the group's one context (resources)", () => {
    const { model } = compile(TIMERS);
    const cmd = model.elements.find((e) => e.kind === "command")!;
    expect(resolveResources(model).get(cmd.id)?.context).toBe("Time");
  });

  it("an event of the group that is also recorded elsewhere is the one logical event (GH #279)", () => {
    const src = `model "M"\ncontext C\nslice "First" {\n command Stop\n event Timer Stopped @C { id: String }\n}\nslice "Second" {\n command Start\n allof {\n  event Timer Stopped @C\n  event Timer Started @C { name: String }\n }\n}\n`;
    const m = modelFrom(src);
    const [first] = m.slices[0].elements.filter((e) => e.kind === "event");
    const [again, other] = m.slices[1].elements.filter((e) => e.kind === "event");
    expect(again.logicalId).toBe(first.id);
    expect(again.fields?.map((f) => f.name)).toEqual(["id"]);
    expect([again.allOfGroup, other.allOfGroup]).toEqual([again.id, again.id]);
    expect(diagsFor(src).filter((d) => d.severity === "error")).toEqual([]);
  });
});

describe("all-of events — export, render and slice doc (GH #596)", () => {
  it("export carries allOfGroup under schema 1.24, null elsewhere, and no alternativeGroup", () => {
    const { model, refs, diagnostics } = compile(TIMERS);
    const { doc } = buildExportDoc(model, refs, diagnostics, TIMERS, "timers.em");
    const els = (doc as any).model.slices[0].elements;
    const cmd = els.find((e: any) => e.kind === "command");
    const [a, b] = els.filter((e: any) => e.kind === "event");
    expect((doc as any).schemaVersion).toBe("1.24");
    expect([a.allOfGroup, b.allOfGroup]).toEqual([a.ref, a.ref]);
    expect([a.alternativeGroup, b.alternativeGroup, cmd.alternativeGroup]).toEqual([null, null, null]);
    expect(cmd.allOfGroup).toBeNull();
  });

  it("an alternatives export has allOfGroup null on every element", () => {
    const src = inSlice(" event A | B @C");
    const { model, refs, diagnostics } = compile(src);
    const { doc } = buildExportDoc(model, refs, diagnostics, src, "m.em");
    expect((doc as any).model.slices[0].elements.map((e: any) => e.allOfGroup)).toEqual([null, null, null]);
  });

  it("renders the events in one box joined by 'and', never 'or'", async () => {
    const { model, grid } = compile(TIMERS);
    const dot = emitDot(model, grid);
    expect(dot).not.toMatch(/^\s*timer_started \[/im);
    const svg = composeSvg(await layoutDot(dot), model, grid, ".", ".");
    expect(svg).toContain("Timer Stopped");
    expect(svg).toContain("Timer Started");
    expect(svg).toContain(">and<");
    expect(svg).not.toContain(">or<");
  });

  it("draws one arrow from the command and one per event into the view that reads both", async () => {
    const { model, grid } = compile(TIMERS);
    const svg = composeSvg(await layoutDot(emitDot(model, grid)), model, grid, ".", ".");
    const paths = svg.slice(svg.indexOf('id="em-edges"') >= 0 ? svg.indexOf('id="em-edges"') : 0).match(/<path [^>]*marker-end/g) ?? [];
    // ui -> command, command -> the shared box (once), each event -> view, view -> ui.
    expect(paths).toHaveLength(5);
  });

  it("slice sync writes one event region headed 'Records all of' with a table per event", () => {
    const { model } = compile(BLOCK);
    const regions = buildSliceRegions(model, [0]).filter((r) => r.kind === "event");
    expect(regions).toHaveLength(1);
    expect(regions[0].name).toBe("em-slice-event");
    const body = regions[0].body.join("\n");
    expect(body).toContain("**Records all of:**");
    expect(body).not.toContain("Records one of");
    expect(body).toContain("**Event:** `Timer Stopped` → context `Time`");
    expect(body).toContain("**Event:** `Timer Started` → context `Time`");
    expect(body).toMatch(/\| stoppedAt /);
    expect(body).toMatch(/\| name /);
  });

  it("the scenario template keeps ONE happy path whose Then names every event", () => {
    const doc = buildSliceDocContent("S", "s", "State Change" as any, "Time", undefined, [], ["Timer Stopped", "Timer Started"]);
    expect(doc).toContain("### Scenario: Happy path");
    expect(doc).toContain("  - Timer Stopped is recorded\n  - Timer Started is recorded");
    expect(doc).not.toContain("### Scenario: Records Timer Stopped");
    expect(doc).not.toContain("{{event(s) recorded}}");
  });
});
