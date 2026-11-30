// SPDX-License-Identifier: MIT
// GH #597: `view X again` with no new source, to say a later screen reads a view that is already
// fed. It drew `view-no-source`, and the only ways to quiet it were to claim a feed that does not
// exist or to drop the screen from the model.
import { describe, it, expect } from "vitest";
import { compile } from "../src/pipeline.js";

const model = (originFrom: string) =>
  [
    'slice "Start Timer" {',
    "  ui Sheet @Maker",
    "  command Start Timer",
    "  event Timer Started @Time",
    "}",
    'slice "Timers" {',
    `  view Timers${originFrom}`,
    "  ui Timer List @Maker",
    "}",
    'slice "Timers on home" {',
    "  view Timers again",
    "  ui Home @Maker",
    "}",
  ].join("\n");

const noSource = (src: string) => compile(src).diagnostics.filter((d) => d.code === "view-no-source");

describe("GH #597: a bare `view X again` whose view is fed elsewhere", () => {
  it("is not a view with no source", () => {
    expect(compile(model(' from "Timer Started"')).diagnostics).toEqual([]);
  });

  it("still warns, on every instance, when no instance of the view has a source", () => {
    expect(noSource(model("")).map((d) => d.line)).toEqual([7, 11]);
  });

  it("a plain view with no source still warns", () => {
    expect(noSource('slice "Orphans" {\n  view Orphans\n  ui List @Maker\n}\n')).toHaveLength(1);
  });
});
