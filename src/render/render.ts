// SPDX-License-Identifier: MIT
// Renders a model to an image.
//
// Graphviz (bundled as WebAssembly) lays out the grid and renders boxes/labels
// to SVG; it does NOT route the arrows. We read each box's rectangle back out of
// that SVG, draw the edges ourselves (straight within a slice, curved across
// slices) plus the note markers, and inject them. SVG is written directly; PNG
// is rasterized in-process with resvg; PDF is composed in-process with pdfkit +
// svg-to-pdfkit (MIL-26 — both pure JS, no native deps, same "self-contained
// rendering" posture as resvg's PNG path). Any other format (ps, eps, ...) falls
// back to an optional system `rsvg-convert` if one is installed — genuinely rare
// formats aren't worth a bespoke in-process path. No system Graphviz is required.

import { spawn } from "node:child_process";
import { rename, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Graphviz } from "@hpcc-js/wasm-graphviz";
import { Resvg } from "@resvg/resvg-js";
import PDFDocument from "pdfkit";
import SVGtoPDF from "svg-to-pdfkit";
import { Element, NormalizedModel, sharedCellGroup } from "../model/model.js";
import { SliceDoc } from "../catalog/sliceDoc.js";
import { Grid, headerCellId } from "../layout/grid.js";
import { classifySlicePattern, slicePatternLabel } from "../catalog/classify.js";
import { fitCanvas, parseNodeRects, parseNodeTextRows, Rect } from "./svgGeometry.js";
import { buildEdgeOverlay, DrawOptions } from "./drawEdges.js";

export type { DrawOptions } from "./drawEdges.js";
import {
  buildNoteMarkers,
  buildIssueMarkers,
  buildDivergenceMarkers,
  buildLoopsToMarkers,
  buildOutsideSourceMarkers,
  appendNoteLegend,
} from "./drawNotes.js";
import { sliceOverlayIds, tagSliceAttrs, buildSliceOverlay } from "./sliceOverlay.js";
import { readSliceDocFiles } from "./sliceStatus.js";
import { applyStatusColors, appendStatusLegend } from "./statusOverlay.js";
import { buildStorylineBands, storylineBandIds } from "./storylineBands.js";
import { docDirOf } from "../model/sliceDocPath.js";

const RSVG_BIN = process.env.EM_RSVG || "rsvg-convert";

// The WASM Graphviz module is loaded once and reused across renders.
let graphvizModule: Promise<Graphviz> | undefined;
function graphviz(): Promise<Graphviz> {
  return (graphvizModule ??= Graphviz.load());
}

export function formatFromPath(outPath: string, fallback = "svg"): string {
  const ext = extname(outPath).replace(/^\./, "").toLowerCase();
  return ext || fallback;
}

/** Run the Graphviz WASM layout pass only — the part shared by every caller that
 *  needs to compose the same layout for more than one output location (a full
 *  diagram and a slice diagram of it, note hrefs recomputed for each — see
 *  buildCatalog and `em render --slice`), so it isn't paid for twice. */
export async function layoutDot(dot: string): Promise<string> {
  const gv = await graphviz();
  return gv.layout(dot, "svg", "dot");
}

/**
 * Compose a laid-out SVG with edges, notes, slice tags/metadata, and the legend —
 * the pure/string half of rendering, split out from layoutDot's WASM call. `outDir`
 * is where the composed SVG will ultimately be written; note links are authored
 * relative to `baseDir` (the .em file) and get rewritten relative to `outDir` here,
 * so a caller composing the *same* layout for two different output locations (e.g.
 * a full diagram and a slice diagram one directory deeper) must call this twice,
 * once per real outDir, rather than reuse one composed string for both.
 */
export function composeSvg(
  rawSvg: string,
  model: NormalizedModel,
  grid: Grid,
  baseDir: string,
  outDir: string,
  draw: DrawOptions = {},
): string {
  // GH #421: a note path is relative to the file that declares the element — a storyline folder for
  // a storyline model's slice, the root for a root slice.
  const hrefOf = (el: Element) => noteHref(el.note ?? "", join(baseDir, docDirOf(model.slices[el.sliceIndex])), outDir);
  // MIL-153: a doc's own relative asset/link references (e.g. `![Diagram](./foo.svg)`, read
  // relative to slices/, the doc's own directory) need the same baseDir->outDir rewrite
  // noteHref gives a `note` path — otherwise an embedded <img src="./foo.svg"> resolves
  // against the live viewer's own page URL instead of slices/, and 404s.
  const files = readSliceDocFiles(model, baseDir);
  const docs = files.map((f) =>
    f ? { ...f.doc, html: rewriteDocLinks(f.doc.html, baseDir, outDir) } : null,
  );
  const docHrefs = files.map((f) => (f ? noteHref(f.path, baseDir, outDir) : null));
  return withOverlays(rawSvg, model, grid, hrefOf, docs, docHrefs, draw);
}

/** Serialize a composed SVG string to `outPath` in the requested format — split out
 *  so a caller can transform the composed string in between composing and writing it. */
export async function writeRendered(
  svg: string,
  outPath: string,
  format = formatFromPath(outPath),
): Promise<void> {
  // Write to a tmp sibling, then rename over outPath: rename within one directory
  // (same filesystem) is atomic, so a concurrent reader — the live viewer fetching
  // mid-render, an open editor preview — never sees a truncated file. On any
  // failure the tmp is unlinked best-effort so a crashed render leaves no litter.
  // The pid in the tmp name keeps concurrent em processes targeting the same
  // output (an `em watch --serve` plus a one-off `em render`) from promoting
  // each other's half-written bytes; within one process, watch already
  // serializes builds.
  const tmp = `${outPath}.${process.pid}.tmp`;
  try {
    if (format === "svg") {
      await writeFile(tmp, svg, "utf8");
    } else if (format === "png") {
      await writeFile(tmp, new Resvg(svg).render().asPng());
    } else if (format === "pdf") {
      await writeFile(tmp, await svgToPdfBuffer(svg));
    } else if (await hasBin(RSVG_BIN)) {
      // Anything else (ps, eps, …) isn't built in; a system rsvg-convert writes the
      // tmp itself (--format is explicit, so the .tmp extension doesn't mislead it)
      // and the rename below only happens after a clean exit.
      await rsvgConvert(svg, tmp, format);
    } else {
      throw new Error(
        `format '${format}' is not built in (svg, png, and pdf are). Install librsvg ` +
          `(provides '${RSVG_BIN}') to render '${format}', or use -o file.svg / -o file.png / -o file.pdf.`,
      );
    }
    await rename(tmp, outPath);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * Render a composed SVG string to a PDF buffer, in-process — pdfkit + svg-to-pdfkit,
 * both pure JS, no native deps or system binary (MIL-26). Page size matches the SVG's
 * own viewBox/width/height exactly (Graphviz's "pt" units already map 1:1 to PDF points),
 * so the PDF isn't cropped or rescaled relative to the PNG/SVG siblings of the same render.
 */
function svgToPdfBuffer(svg: string): Promise<Buffer> {
  const { width, height } = svgDimensions(svg);
  const doc = new PDFDocument({ size: [width, height], margin: 0, autoFirstPage: true });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  SVGtoPDF(doc, svg, 0, 0, {
    // Graphviz's own SVG output is in points already — treat px-less numeric
    // coordinates as pt directly instead of applying the library's default
    // 96dpi assumption, or the whole diagram would render at the wrong scale.
    assumePt: true,
    // svg-to-pdfkit's default warningCallback is `console.warn` — anything it can't
    // render (an unsupported feature, a malformed value) would otherwise print
    // straight to the terminal on every `em render -o file.pdf`. Swallow instead:
    // the composed SVG is em's own output, not untrusted input, so a best-effort
    // PDF sibling to the SVG/PNG outputs is the right default, not a build failure
    // or unsolicited console noise over one draw call it couldn't translate.
    warningCallback: () => {},
  });
  doc.end();
  return done;
}

/** Pixel/point dimensions of a composed SVG, from its viewBox (falls back to the
 *  width/height attributes if viewBox is somehow absent) — same regexes svgGeometry.ts
 *  uses for the same attributes, kept local since this is the only pdf-path consumer. */
function svgDimensions(svg: string): { width: number; height: number } {
  const vb = /viewBox="[\d.eE+-]+\s+[\d.eE+-]+\s+([\d.eE+-]+)\s+([\d.eE+-]+)"/.exec(svg);
  if (vb) return { width: +vb[1], height: +vb[2] };
  const w = /width="([\d.eE+-]+)pt"/.exec(svg);
  const h = /height="([\d.eE+-]+)pt"/.exec(svg);
  if (w && h) return { width: +w[1], height: +h[1] };
  throw new Error("svgToPdfBuffer: composed SVG has neither a viewBox nor width/height in pt");
}

export async function renderDot(
  dot: string,
  model: NormalizedModel,
  grid: Grid,
  outPath: string,
  format = formatFromPath(outPath),
  baseDir = process.cwd(),
  draw: DrawOptions = {},
): Promise<void> {
  const outDir = dirname(outPath);
  const raw = await layoutDot(dot);
  const svg = composeSvg(raw, model, grid, baseDir, outDir, draw);
  await writeRendered(svg, outPath, format);
}

/**
 * Resolve a note path (authored relative to the .em file) into an href relative
 * to the output SVG's directory, so links stay valid wherever the SVG is
 * written. URLs and absolute paths are passed through untouched.
 */
export function noteHref(note: string, baseDir: string, outDir: string): string {
  if (!note) return note;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(note) || isAbsolute(note)) return note;
  const rel = relative(outDir, resolve(baseDir, note)) || note;
  return rel.split(sep).join("/"); // posix separators for URLs
}

/**
 * Rewrite a slice doc's own relative link/asset references (`<img src>`, `<a href>` — e.g.
 * the `![Diagram](./foo.svg)` every slice-doc template carries) from being relative to the
 * doc's own directory (`baseDir/slices/`) to being relative to `outDir` — the same job
 * noteHref does for a `note` path, just applied to a whole rendered-HTML doc body instead of
 * one bare string. Without this, an `<img src="./foo.svg">` embedded verbatim in the live
 * viewer resolves against the page's own URL, not `slices/`, and 404s.
 * Fragment-only (`#...`), scheme'd (`http:`, `data:`, `mailto:`, ...), and absolute values
 * pass through untouched, same as noteHref does for those cases.
 */
function rewriteDocLinks(html: string, baseDir: string, outDir: string): string {
  const docsDir = join(baseDir, "slices");
  return html.replace(/\b(src|href)="([^"]*)"/g, (_m, attr: string, value: string) => {
    if (!value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(value) || isAbsolute(value)) {
      return `${attr}="${value}"`;
    }
    const rel = relative(outDir, resolve(docsDir, value)) || value;
    return `${attr}="${rel.split(sep).join("/")}"`;
  });
}

/** GH #324: where each alternative's own row sits inside the group's shared box — the y the
 *  box's title line for that alternative is drawn at (read back from the SVG's text rows, the
 *  same way rects are read back), so an arrow leaving that alternative, or its loops-to
 *  marker, can anchor to that row instead of to the shared box's edge. Only groups of two or
 *  more alternatives get anchors; a lone event keeps the plain box routing byte for byte. A
 *  row whose text can't be found (not something emit/dot.ts produces) simply gets no anchor
 *  and falls back to the shared box. */
function alternativeRowAnchors(
  svg: string,
  model: NormalizedModel,
  leadByGroup: Map<string, string>,
  rects: Map<string, Rect>,
): Map<string, number> {
  const anchors = new Map<string, number>();
  const members = new Map<string, Element[]>();
  for (const el of model.elements) {
    const group = sharedCellGroup(el);
    if (group === undefined) continue;
    const key = `${el.sliceIndex}:${group}`;
    const list = members.get(key) ?? [];
    list.push(el);
    members.set(key, list);
  }
  for (const [key, alts] of members) {
    if (alts.length < 2) continue;
    const lead = leadByGroup.get(key);
    if (!lead || !rects.has(lead)) continue;
    const rows = parseNodeTextRows(svg, lead);
    let at = 0;
    for (const alt of alts) {
      // Rows are in box order and so are the alternatives: scan forward, never back, so two
      // alternatives with the same name (or a field named like an alternative) can't collide.
      const i = rows.findIndex((r, idx) => idx >= at && r.text === alt.name);
      if (i < 0) continue;
      at = i + 1;
      // The title line is 11pt bold; its baseline sits ~4px below the line's visual centre.
      anchors.set(alt.id, rows[i].y - 4);
    }
  }
  return anchors;
}

/** Draw the semantic edges and note markers into a Graphviz-rendered SVG. */
function withOverlays(
  svg: string,
  model: NormalizedModel,
  grid: Grid,
  hrefOf: (el: Element) => string,
  docs: (SliceDoc | null)[],
  docHrefs: (string | null)[] = docs.map(() => null),
  draw: DrawOptions = {},
): string {
  const rects = parseNodeRects(
    svg,
    new Set([...model.byId.keys(), ...sliceOverlayIds(grid), ...storylineBandIds(grid)]),
  );
  // GH #278: non-lead alternatives share the lead's box, so they share its rectangle. GH #596:
  // so do the events of an all-of group (`sharedCellGroup` covers both).
  const leadByGroup = new Map<string, string>();
  for (const el of model.elements) {
    const group = sharedCellGroup(el);
    if (group !== undefined && !leadByGroup.has(`${el.sliceIndex}:${group}`)) {
      leadByGroup.set(`${el.sliceIndex}:${group}`, el.id);
    }
  }
  for (const el of model.elements) {
    const group = sharedCellGroup(el);
    if (group === undefined) continue;
    const lead = leadByGroup.get(`${el.sliceIndex}:${group}`);
    const r = lead ? rects.get(lead) : undefined;
    if (lead && lead !== el.id && r) rects.set(el.id, r);
  }
  const anchors = alternativeRowAnchors(svg, model, leadByGroup, rects);
  const { defs, group, bbox } = buildEdgeOverlay(model, rects, anchors, draw);
  const notes = buildNoteMarkers(model, rects, hrefOf);
  const issues = buildIssueMarkers(model, rects);
  const divergences = buildDivergenceMarkers(model, rects);
  const loopsTo = buildLoopsToMarkers(model, rects, anchors);
  // GH #625: a storyline render marks each view fed from outside the storyline. With
  // `--hide-updates-from` it does not: that flag gives the picture em 1.21.0 to 1.24.0 drew.
  const outside = draw.hideUpdatesFrom ? { group: "", bbox: null } : buildOutsideSourceMarkers(model, rects);
  const bands = buildStorylineBands(model, grid, rects);
  const statuses = docs.map((doc) => doc?.status ?? null);

  // an edge detour can run outside the box grid Graphviz sized the canvas for, so make
  // room before anything else measures or appends to the viewBox
  let out = fitCanvas(fitCanvas(svg, bbox), outside.bbox);
  // recolor each slice's header cell per its doc status (src/render/sliceStatus.ts) —
  // a scoped string replace keyed on each header's own <title> id, independent of
  // tagSliceAttrs/buildSliceOverlay below, so the ordering here isn't load-bearing.
  out = applyStatusColors(out, grid, statuses);
  // tag each element's node group with data-slice="<index>" so the storyboard
  // viewer (`em watch --serve`) can highlight/zoom to one slice at a time
  // client-side, purely from what's already in the SVG.
  out = tagSliceAttrs(out, model);
  const sliceOverlay = buildSliceOverlay(out, grid, rects, docs);
  // arrowhead markers + slice metadata/style go just inside <svg …>
  // A function replacement: the inserted text carries slice docs, and `$&`, `$1`, `` $` `` or `$'` in a
  // replacement STRING would be read as a pattern (GH #588).
  out = out.replace(/(<svg\b[^>]*>)/, (m) => m + defs + sliceOverlay);
  // edges go under the boxes: just before the first node group
  const nodeAt = out.search(/<g\b[^>]*class="node"[^>]*>/);
  if (nodeAt >= 0) out = out.slice(0, nodeAt) + group + out.slice(nodeAt);
  else out = out.replace(/<\/svg>/, () => `${group}</svg>`);
  // note/issue/divergence/loops-to markers go on top of the boxes — inside the graph
  // transform group (so they share the box coordinate space) but after every node, as the
  // last children of that group, making them the topmost clickable layer.
  out = out.replace(/(<\/g>\s*)(<\/svg>)/, (m) => bands + notes + issues + divergences + loopsTo + outside.group + m);
  // grow the canvas and append the legend below the diagram (root coords)
  out = appendNoteLegend(out, model, hrefOf, !draw.hideUpdatesFrom);
  out = appendStatusLegend(out, grid, statuses);
  // last: every slice header becomes a link to its doc with a readable tooltip — after every
  // step that keys on the header's `<title>__hdr_N</title>` id (status colors, rect parsing)
  out = linkSliceHeaders(out, model, grid, docs, docHrefs);
  return out;
}

/**
 * Owner ruling 2026-11-03 ("slices easy to find"): wrap each slice's header cell in an `<a>`
 * to its design doc (`slices/<key>.md`, relative to the SVG's own location) and replace the
 * cell's Graphviz `<title>` (the `__hdr_N` id, which browsers showed as the tooltip) with a
 * readable one: `<Slice> — <Pattern> · <status>`. A slice with no doc keeps the tooltip and
 * gets no link. Must run last: everything else in this pipeline finds the header cell by that
 * id. Links only work in a browser (raster output and image viewers ignore them), same as
 * note markers.
 */
export function linkSliceHeaders(
  svg: string,
  model: NormalizedModel,
  grid: Grid,
  docs: (SliceDoc | null)[],
  docHrefs: (string | null)[],
): string {
  let out = svg;
  for (let c = 0; c < grid.cols; c++) {
    const slice = model.slices[c];
    if (!slice) continue;
    const id = headerCellId(c);
    const pattern = slicePatternLabel(classifySlicePattern(slice));
    const status = docs[c]?.status ?? (docs[c] ? "no status" : "no doc yet");
    const tip = escapeXml(`${slice.name} — ${pattern} · ${status}`);
    const href = docHrefs[c];
    const re = new RegExp(`(<g\\b[^>]*class="node"[^>]*>)(\\s*)<title>${id}</title>([\\s\\S]*?</g>)`);
    out = out.replace(re, (_m, open: string, ws: string, rest: string) => {
      const cell = `${open}${ws}<title>${tip}</title>${rest}`;
      if (!href) return cell;
      const h = escapeXml(href);
      return `<a xlink:href="${h}" href="${h}" class="em-slice-link">${cell}</a>`;
    });
  }
  return out;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Convert an SVG string to the requested format with an optional system rsvg-convert. */
function rsvgConvert(svg: string, outPath: string, format: string): Promise<void> {
  return new Promise((res, rej) => {
    const child = spawn(RSVG_BIN, [`--format=${format}`, "-o", outPath]);
    let err = "";
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", (e) => rej(new Error(`failed to run '${RSVG_BIN}': ${e.message}`)));
    child.on("close", (code) =>
      code === 0 ? res() : rej(new Error(`${RSVG_BIN} exited with code ${code}: ${err.trim()}`)),
    );
    child.stdin.write(svg);
    child.stdin.end();
  });
}

function hasBin(bin: string): Promise<boolean> {
  return new Promise((res) => {
    const child = spawn(bin, ["--version"]);
    child.on("error", () => res(false));
    child.on("close", (code) => res(code === 0));
  });
}
