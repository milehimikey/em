// SPDX-License-Identifier: MIT
// GH #588: a `$` before markup in a slice doc. The renderer spliced the slice overlay (each doc
// as escaped HTML) into the SVG with a replacement STRING, where `$&`, `$1`, `` $` `` and `$'`
// are patterns: a doc with a regex ending in `$` inside inline code pasted a second `<svg …>`
// tag into the metadata block, and the SVG no longer parsed.
import { describe, it, expect, afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rmTemp } from "./helpers/rmTemp.js";

vi.setConfig({ testTimeout: 60_000 });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(ROOT, "src", "cli.ts");

const MODEL =
  `slice "Place Order" {\n  ui Checkout @Customer\n  command Place Order note "slices/place-order.md"\n  event Order Placed\n}\n`;

const DOC = (body: string) =>
  `---\nschemaVersion: 1\npattern: state-change\nswimlane: order\nstatus: draft\nversion: 1\n---\n## Intent\n${body}\n`;

describe("GH #588: replacement patterns in a slice doc do not reach the SVG splice", () => {
  const dir = mkdtempSync(join(tmpdir(), "em-gh588-"));
  afterAll(() => rmTemp(dir));

  it.each([
    ["$&", "Must match `^\\d{4}$`."],
    ["$1", "Costs `$1` or more."],
    ["$`", "Ends in `$` `like this`."],
    ["$'", "Quoted as 'US$' in the feed."],
    ["$$", "Paid in $$ only."],
  ])("a doc carrying %s renders one well-formed <svg>", (_name, body) => {
    writeFileSync(join(dir, "shop.em"), MODEL);
    mkdirSync(join(dir, "slices"), { recursive: true });
    writeFileSync(join(dir, "slices", "place-order.md"), DOC(body));
    const out = join(dir, "shop.svg");
    const r = spawnSync(process.execPath, [TSX, CLI, "render", "shop.em", "-o", out], { cwd: dir, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const svg = readFileSync(out, "utf8");
    expect(svg.match(/<svg\b/g)?.length).toBe(1);
    expect(svg.match(/<\/svg>/g)?.length).toBe(1);
    // The metadata block is intact: opened once, closed once, and nothing but text inside it.
    const meta = svg.match(/<metadata id="em-slices">([\s\S]*?)<\/metadata>/);
    expect(meta).not.toBeNull();
    expect(meta![1]).not.toMatch(/<svg\b/);
  });
});
