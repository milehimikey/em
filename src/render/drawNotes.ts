// SPDX-License-Identifier: MIT
// Draws "has notes", "has issues", "has an accepted divergence", and "loops back" affordances
// on top of a Graphviz-rendered SVG:
//   - a small folded-corner (dog-ear) marker per noted box, top-right, amber, carrying
//     a footnote number, linked to the note file;
//   - a small folded-corner marker per element with an open `issue`, top-left, red,
//     carrying its own footnote number — no link (there's nothing to open), just a
//     `<title>` tooltip, since the full text lives in the legend;
//   - a small folded-corner marker per element with a `divergence`, bottom-right, teal,
//     same tooltip-only treatment as `issue` (inline text, no file to link to) — the
//     *resolved* counterpart to issue's red: right side reads "documented" (note,
//     divergence), left reads "open" (issue);
//   - a small folded-corner marker per event with a `loops-to` clause (MIL-199), bottom-left,
//     indigo, carrying an ↩ glyph beside its footnote number — tooltip-only, same reasoning
//     as issue/divergence. This is the one family that never gets a drawn arrow: the loop is
//     declared by this marker and its legend row instead, so the timeline's forward-only laws
//     stay intact (see src/render/drawEdges.ts, which explicitly skips `source: "loops-to"`
//     edges for the same reason).
//   - a legend appended below the diagram: a "Notes" section mapping each amber number
//     to its element and note file, an "Issues" section mapping each red number to its
//     element and issue text, an "Accepted Divergences" section mapping each teal
//     number to its element and divergence text, and a "Loops" section mapping each
//     indigo number to the event and the view it re-feeds — each present only when non-empty.
//   - in a storyline render only (GH #625): a short stub arrow under the bottom edge of each
//     view that reads events recorded outside the storyline, in the event link colour, with its
//     own footnote number, and a "Fed from outside this storyline" legend section naming those
//     events and the storyline each is in. The events have no box in the picture, so without
//     the stub the view would read as unfed. Nothing is added to the layout.
// An element may carry a note, an issue, and a divergence all at once: note/issue sit on
// the top corners, divergence and loops-to sit on the bottom corners, so none of them
// overlap, and each keeps its own independent numbering (a "1" note, a "1" issue, a "1"
// divergence, and a "1" loops-to marker on the same box are unambiguous — distinct color,
// distinct corner, distinct legend section).
// In SVG the note markers/rows are anchors (click to open the markdown); issue, divergence,
// and loops-to markers/rows never are, since inline text has no file to link to. Raster
// output (PNG/PDF) can't carry links or tooltips either way, so the legend is what tells
// you which note, issue, divergence, or loop-back belongs to which element there.
//
// Marker coordinates come from parseNodeRects (the box coordinate space, inside
// Graphviz's transform group). The legend is laid out in the SVG's root/viewBox
// space, so it is appended after the diagram and the canvas is grown to fit.
//
// MIL-153: a note that's only a slice's own doc-binding self-reference (`note
// "slices/<key>.md"`, see catalog/docJoin.ts's NOTE_SLICE_PATH) never gets a marker or
// legend row — see notedElements()'s own comment. Since the live view's slice click
// (src/render/sliceOverlay.ts) opens that same doc directly, flagging the binding note
// too would just be clutter.

import { Element, NormalizedModel, OutsideSource } from "../model/model.js";
import { computeRefs } from "../model/refs.js";
import { Box, Rect } from "./svgGeometry.js";
import { edgeColorFor } from "../emit/theme.js";
import { tint, UPDATES_DASH, UPDATES_STROKE_WIDTH, UPDATES_TINT } from "./drawEdges.js";

const FOLD = 13; // leg length of the dog-ear, in user units
const INSET = 5; // pull off the bounding corner so it clears rounded box corners
const FILL = "#F4C430"; // sticky-note amber (notes)
const STROKE = "#7A5200"; // dark amber — reads on light and orange fills alike
const ISSUE_FILL = "#E53935"; // red sticky (open issues)
const ISSUE_STROKE = "#8B0000"; // dark red
const DIVERGENCE_FILL = "#26A69A"; // muted teal (accepted divergences — settled, not open)
const DIVERGENCE_STROKE = "#00695C"; // dark teal
const LOOP_FILL = "#5C6BC0"; // indigo (MIL-199: loops-to — the one marker with no drawn arrow)
const LOOP_STROKE = "#283593"; // dark indigo
const UPDATES_STROKE = "#2E7D32"; // dark green (`updates from`: the "Kept current by" legend section)
const OUTSIDE_STROKE = "#8A5A0B"; // dark event amber (GH #625: the outside-source stub's number and legend section)
const OUTSIDE_STUB_X = 20; // the stub's distance from the view's left edge: clear of the centred arrows in
const OUTSIDE_STUB_LEN = 13; // how far the stub reaches below the view's bottom edge
const UPDATES_KEY_W = 26; // length of the dashed sample line that keys the section to the drawn links

/**
 * Elements carrying a note, in document order, EXCLUDING an element whose `.note` is its
 * own slice's canonical doc-binding self-reference (`note "slices/<key>.md"` naming this
 * same element's slice — see `catalog/docJoin.ts`'s `NOTE_SLICE_PATH`/`resolveSliceDocJoin`).
 * That's bookkeeping metadata for `em export`/`sliceReadyValidate` to join the element to
 * its slice's design doc, not a real annotation — since MIL-153 the doc itself is directly
 * reachable by clicking the slice in the live view, so flagging it here would just be
 * clutter. A `.note` naming any OTHER path (including a different slice's doc, e.g. a
 * MIL-121 cross-binding) is a genuine note and still renders normally.
 * Index + 1 is the footnote number.
 */
export function notedElements(model: NormalizedModel): Element[] {
  const { sliceKeys } = computeRefs(model);
  return model.elements.filter((el) => el.note && el.note !== `slices/${sliceKeys[el.sliceIndex]}.md`);
}

/** Elements carrying an open issue, in document order. Index + 1 is the footnote number. */
export function issuedElements(model: NormalizedModel): Element[] {
  return model.elements.filter((el) => el.issue);
}

/** Elements carrying an accepted divergence, in document order. Index + 1 is the footnote number. */
export function divergedElements(model: NormalizedModel): Element[] {
  return model.elements.filter((el) => el.divergence);
}

/** Events carrying one or more `loops-to` clauses, in document order (MIL-199). Index + 1 is
 *  the marker's footnote number — it identifies the EVENT, not each individual target: an
 *  event with several `loops-to` targets gets one marker but one legend row per target,
 *  every row sharing that same number (see `appendNoteLegend`'s "Loops" section). */
export function loopedElements(model: NormalizedModel): Element[] {
  return model.elements.filter((el) => (el.loopsTo ?? []).length > 0);
}

/** Views carrying an `updates from` clause, in document order: the events that keep their rows
 *  current or remove them. Listed in the legend's "Kept current by" section; the links
 *  themselves are drawn dashed by render/drawEdges.ts (GH #589), and there is no marker. */
export function updatedElements(model: NormalizedModel): Element[] {
  return model.elements.filter((el) => (el.updatesFrom ?? []).length > 0);
}

/** Views of a storyline render that read events recorded outside the storyline (GH #625), in
 *  document order. Index + 1 is the footnote number. Empty for every other render: only
 *  render/storylineDiagram.ts sets `outsideSources`. */
export function outsideFedElements(model: NormalizedModel): Element[] {
  const outside = model.outsideSources;
  if (!outside || outside.size === 0) return [];
  return model.elements.filter((el) => outside.has(el.id));
}

/** How to turn an element's note into the link href (default: the raw note path). */
export type HrefOf = (el: Element) => string;

const rawNote: HrefOf = (el) => el.note ?? "";

/** SVG group with a numbered corner marker per noted element (inside the graph group). */
export function buildNoteMarkers(
  model: NormalizedModel,
  rects: Map<string, Rect>,
  hrefOf: HrefOf = rawNote,
): string {
  const markers: string[] = [];

  notedElements(model).forEach((el, i) => {
    const r = rects.get(el.id);
    if (!r) return;
    markers.push(noteMarker(r, hrefOf(el), i + 1));
  });

  return `<g class="em-notes">${markers.join("")}</g>`;
}

/** SVG group with a numbered corner marker per element with an open issue. */
export function buildIssueMarkers(model: NormalizedModel, rects: Map<string, Rect>): string {
  const markers: string[] = [];

  issuedElements(model).forEach((el, i) => {
    const r = rects.get(el.id);
    if (!r) return;
    markers.push(issueMarker(r, el.issue ?? "", i + 1));
  });

  return `<g class="em-issues">${markers.join("")}</g>`;
}

/** SVG group with a numbered corner marker per element with an accepted divergence. */
export function buildDivergenceMarkers(model: NormalizedModel, rects: Map<string, Rect>): string {
  const markers: string[] = [];

  divergedElements(model).forEach((el, i) => {
    const r = rects.get(el.id);
    if (!r) return;
    markers.push(divergenceMarker(r, el.divergence ?? "", i + 1));
  });

  return `<g class="em-divergences">${markers.join("")}</g>`;
}

/** SVG group with a numbered corner marker per event carrying a `loops-to` clause (MIL-199).
 *  Bottom-left — the one corner none of the other three marker families use — so it never
 *  overlaps a note/issue/divergence marker on the same box. */
export function buildLoopsToMarkers(
  model: NormalizedModel,
  rects: Map<string, Rect>,
  anchors: Map<string, number> = new Map(),
): string {
  const markers: string[] = [];

  loopedElements(model).forEach((el, i) => {
    const r = rects.get(el.id);
    if (!r) return;
    markers.push(loopsToMarker(r, el, i + 1, anchors.get(el.id)));
  });

  return `<g class="em-loops-to">${markers.join("")}</g>`;
}

/**
 * The stub arrow under each view fed from outside the storyline (GH #625), or an empty string
 * when there is none, so a render without such a view is what it was to the byte. `bbox` is the
 * extent drawn, for the caller to make sure the canvas holds it.
 */
export function buildOutsideSourceMarkers(
  model: NormalizedModel,
  rects: Map<string, Rect>,
): { group: string; bbox: Box | null } {
  const markers: string[] = [];
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

  outsideFedElements(model).forEach((el, i) => {
    const r = rects.get(el.id);
    if (!r) return;
    const x = Math.min(r.left + OUTSIDE_STUB_X, (r.left + r.right) / 2 - 12);
    const tail = r.bottom + OUTSIDE_STUB_LEN;
    markers.push(outsideSourceMarker(el, model.outsideSources?.get(el.id) ?? [], i + 1, x, r.bottom, tail));
    box.minX = Math.min(box.minX, x - 16);
    box.maxX = Math.max(box.maxX, x + 4);
    box.minY = Math.min(box.minY, r.bottom);
    box.maxY = Math.max(box.maxY, tail + 3);
  });

  if (markers.length === 0) return { group: "", bbox: null };
  return { group: `<g class="em-outside-sources">${markers.join("")}</g>`, bbox: box };
}

/** One stub: an open ring (the source is somewhere else), a short line up from it and an
 *  arrowhead touching the view's bottom edge, with the footnote number beside the ring. Drawn
 *  as paths, so it needs no glyph from a font. Tooltip-only, like issue and divergence. */
function outsideSourceMarker(el: Element, sources: OutsideSource[], num: number, x: number, bottom: number, tail: number): string {
  const color = edgeColorFor("event");
  const named = sources.map((s) => esc(s.name) + (s.storyline ? ` (storyline "${esc(s.storyline)}")` : "")).join(", ");
  const tip = bottom + 1;
  const head = `M${n(x)},${n(tip)} L${n(x - 3.5)},${n(tip + 6)} L${n(x + 3.5)},${n(tip + 6)} Z`;
  const shaft = `M${n(x)},${n(tail - 3)} L${n(x)},${n(tip + 5)}`;
  return (
    `<g><title>${num}. "${esc(el.name)}" is fed from outside this storyline: ${named}</title>` +
    `<path d="${shaft}" fill="none" stroke="${color}" stroke-width="1.5"/>` +
    `<path d="${head}" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/>` +
    `<circle cx="${n(x)}" cy="${n(tail)}" r="3" fill="#FFFFFF" stroke="${color}" stroke-width="1.5"/>` +
    `<text x="${n(x - 6)}" y="${n(tail + 3)}" text-anchor="end" font-family="Helvetica" ` +
    `font-weight="bold" font-size="10" fill="${OUTSIDE_STROKE}" stroke="#FFFFFF" stroke-width="2.5" ` +
    `paint-order="stroke" stroke-linejoin="round">${num}</text></g>`
  );
}

type Corner = "left" | "right";
type VAlign = "top" | "bottom";

/** The dog-ear glyph + footnote number, anchored at one corner of the box. `glyph` (default
 *  none) prepends a fixed marker to the footnote number itself — MIL-199's `loops-to` marker
 *  is the one family that uses it, carrying "↩" beside its number so the glyph reads as
 *  "loops back" even before the legend is consulted. */
function cornerGlyph(
  r: Rect,
  num: number,
  corner: Corner,
  vAlign: VAlign,
  fill: string,
  stroke: string,
  glyph: string = "",
  rowY?: number,
): string {
  const x = corner === "right" ? r.right - INSET : r.left + INSET;
  const foldX = corner === "right" ? x - FOLD : x + FOLD;
  // y grows downward: a top marker nudges down from the top edge and folds further down;
  // a bottom marker nudges up from the bottom edge and folds further up. GH #324: a marker
  // for one row of a shared alternatives box sits on that row instead of the box's corner —
  // a bottom-aligned glyph centred on the row.
  const y = rowY !== undefined ? rowY + FOLD / 2 : vAlign === "top" ? r.top + INSET : r.bottom - INSET;
  const foldY = vAlign === "top" ? y + FOLD : y - FOLD;
  const tri = `M${n(foldX)},${n(y)} L${n(x)},${n(y)} L${n(x)},${n(foldY)} Z`;
  const crease = `M${n(foldX)},${n(y)} L${n(x)},${n(foldY)}`;
  const numX = corner === "right" ? foldX - 2 : foldX + 2;
  const numY = vAlign === "top" ? y + 9 : y - 5;
  const anchor = corner === "right" ? "end" : "start";
  return (
    // MIL-26 (theming): a white halo behind the triangle, independent of note/issue/
    // divergence/loops-to color, so the marker reads clearly on every element-kind fill —
    // amber-on-orange (a note on an `event` box) was the specific low-contrast case
    // that motivated this; the halo fixes it for all five box colors at once instead
    // of special-casing that one pairing.
    `<path d="${tri}" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="${tri}" fill="${fill}" stroke="${stroke}" stroke-width="1" stroke-linejoin="round"/>` +
    `<path d="${crease}" fill="none" stroke="${stroke}" stroke-width="0.7"/>` +
    `<text x="${n(numX)}" y="${n(numY)}" text-anchor="${anchor}" font-family="Helvetica" ` +
    `font-weight="bold" font-size="10" fill="${stroke}">${glyph}${num}</text>`
  );
}

/** A folded-corner glyph + footnote number at the box's top-right, linked to the note. */
function noteMarker(r: Rect, note: string, num: number): string {
  const href = esc(note);
  return (
    `<a xlink:href="${href}" href="${href}" target="_blank">` +
    `<title>${num}. ${href}</title>` +
    cornerGlyph(r, num, "right", "top", FILL, STROKE) +
    `</a>`
  );
}

/**
 * A folded-corner glyph + footnote number at the box's top-left, marking an open
 * issue. Unlike a note there's nothing to link to, so this carries a `<title>`
 * tooltip instead of an `<a>` wrapper — the legend below is the reliable way to
 * read the full issue text (tooltips don't survive rasterization either).
 */
function issueMarker(r: Rect, issue: string, num: number): string {
  return `<g><title>${num}. ${esc(issue)}</title>${cornerGlyph(r, num, "left", "top", ISSUE_FILL, ISSUE_STROKE)}</g>`;
}

/**
 * A folded-corner glyph + footnote number at the box's bottom-right, marking an
 * accepted divergence — the resolved counterpart to `issueMarker`'s open question.
 * Same tooltip-only treatment (no link target); the legend is the reliable read.
 */
function divergenceMarker(r: Rect, divergence: string, num: number): string {
  return (
    `<g><title>${num}. ${esc(divergence)}</title>` +
    `${cornerGlyph(r, num, "right", "bottom", DIVERGENCE_FILL, DIVERGENCE_STROKE)}</g>`
  );
}

/**
 * A folded-corner glyph + ↩ + footnote number at the box's bottom-left, marking an event with
 * one or more `loops-to` clauses (MIL-199) — the loop is declared here and in the "Loops"
 * legend section, never as a drawn arrow. Tooltip-only, same reasoning as issue/divergence;
 * the tooltip lists every target this footnote number covers.
 */
function loopsToMarker(r: Rect, el: Element, num: number, rowY?: number): string {
  const targets = (el.loopsTo ?? []).map((t) => `"${esc(t)}"`).join(", ");
  // GH #324: on a shared alternatives box the marker sits on the looping alternative's own
  // row and its tooltip names that alternative, so the badge says which one loops.
  const who = rowY !== undefined ? `"${esc(el.name)}" ` : "";
  return (
    `<g><title>${num}. ${who}loops back to ${targets}</title>` +
    `${cornerGlyph(r, num, "left", "bottom", LOOP_FILL, LOOP_STROKE, "↩", rowY)}</g>`
  );
}

// ---- legend ----

const PAD_X = 16;
const PAD_TOP = 14;
const HEAD_H = 22;
const LINE_H = 18;
const PAD_BOTTOM = 14;

/** One "Loops" legend entry: which event (by its marker's footnote number) re-feeds which
 *  target view — one entry per `loops-to` target, so an event with several targets produces
 *  several entries sharing the same `num`. */
interface LoopRow {
  el: Element;
  target: string;
  num: number;
}

/** Flatten `loopedElements(model)` into one row per `loops-to` target, in document order,
 *  numbering by EVENT (`loopedElements`' own index) rather than by row. */
function loopRows(model: NormalizedModel): LoopRow[] {
  return loopedElements(model).flatMap((el, i) =>
    (el.loopsTo ?? []).map((target) => ({ el, target, num: i + 1 })),
  );
}

/** One "Fed from outside this storyline" legend entry (GH #625): the events of one storyline
 *  (or of no storyline) that a marked view reads. A view fed from several storylines produces
 *  several entries sharing the same `num`, as a `loops-to` event with several targets does. */
interface OutsideRow {
  el: Element;
  names: string[];
  storyline?: string;
  num: number;
}

/** Flatten `outsideFedElements(model)` into one row per view and storyline, numbering by VIEW.
 *  Storylines come in the order the view's `from` list first reaches them. */
function outsideRows(model: NormalizedModel): OutsideRow[] {
  return outsideFedElements(model).flatMap((el, i) => {
    const rows: OutsideRow[] = [];
    for (const s of model.outsideSources?.get(el.id) ?? []) {
      const found = rows.find((r) => r.storyline === s.storyline);
      if (found) found.names.push(s.name);
      else rows.push({ el, names: [s.name], storyline: s.storyline, num: i + 1 });
    }
    return rows;
  });
}

/**
 * Grow the canvas and append a legend below the diagram: a "Notes" section (if any
 * element has a note), an "Issues" section (if any element has an open issue), an
 * "Accepted Divergences" section (if any element has one), and a "Loops" section (if any
 * event has a `loops-to` clause), then the two sections about what feeds a view: "Fed from outside
 * this storyline" (a storyline render with such a view, GH #625; left out with `updatesDrawn`
 * false, see render.ts) and "Kept current by" (any `updates from`). Returns the SVG unchanged if there's nothing to show or
 * the dimensions can't be parsed.
 */
export function appendNoteLegend(
  svg: string,
  model: NormalizedModel,
  hrefOf: HrefOf = rawNote,
  updatesDrawn = false,
): string {
  const noted = notedElements(model);
  const issued = issuedElements(model);
  const diverged = divergedElements(model);
  const loops = loopRows(model);
  const updated = updatedElements(model);
  const outside = updatesDrawn ? outsideRows(model) : [];
  if (
    noted.length === 0 &&
    issued.length === 0 &&
    diverged.length === 0 &&
    loops.length === 0 &&
    updated.length === 0 &&
    outside.length === 0
  ) {
    return svg;
  }

  const vb = /viewBox="([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)"/.exec(svg);
  const hpt = /height="([\d.eE+-]+)pt"/.exec(svg);
  if (!vb || !hpt) return svg; // can't safely resize — leave markers only

  const minX = +vb[1];
  const minY = +vb[2];
  const vw = +vb[3];
  const vh = +vb[4];

  const notesH = noted.length > 0 ? HEAD_H + noted.length * LINE_H : 0;
  const issuesH = issued.length > 0 ? HEAD_H + issued.length * LINE_H : 0;
  const divergencesH = diverged.length > 0 ? HEAD_H + diverged.length * LINE_H : 0;
  const loopsH = loops.length > 0 ? HEAD_H + loops.length * LINE_H : 0;
  const updatedH = updated.length > 0 ? HEAD_H + updated.length * LINE_H : 0;
  const outsideH = outside.length > 0 ? HEAD_H + outside.length * LINE_H : 0;
  const legendH = PAD_TOP + notesH + issuesH + divergencesH + loopsH + outsideH + updatedH + PAD_BOTTOM;
  const newVh = vh + legendH;
  const newHpt = (+hpt[1]) * (newVh / vh); // keep the pt:viewBox ratio (handles scaling)
  const top = minY + vh; // legend sits just below the diagram, in root coords

  let out = svg;
  out = out.replace(hpt[0], `height="${n(newHpt)}pt"`);
  out = out.replace(vb[0], `viewBox="${vb[1]} ${vb[2]} ${vb[3]} ${n(newVh)}"`);

  let sectionY = top + PAD_TOP;
  let sections = "";

  if (noted.length > 0) {
    sections +=
      `<text x="${n(minX + PAD_X)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="#202124">Notes</text>`;
    sections += noted
      .map((el, i) =>
        row(el, hrefOf(el), i + 1, minX + PAD_X, sectionY + HEAD_H + i * LINE_H + 13, "note"),
      )
      .join("");
    sectionY += notesH;
  }

  if (issued.length > 0) {
    sections +=
      `<text x="${n(minX + PAD_X)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="${ISSUE_STROKE}">Issues</text>`;
    sections += issued
      .map((el, i) =>
        row(el, el.issue ?? "", i + 1, minX + PAD_X, sectionY + HEAD_H + i * LINE_H + 13, "issue"),
      )
      .join("");
    sectionY += issuesH;
  }

  if (diverged.length > 0) {
    sections +=
      `<text x="${n(minX + PAD_X)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="${DIVERGENCE_STROKE}">Accepted Divergences</text>`;
    sections += diverged
      .map((el, i) =>
        row(
          el,
          el.divergence ?? "",
          i + 1,
          minX + PAD_X,
          sectionY + HEAD_H + i * LINE_H + 13,
          "divergence",
        ),
      )
      .join("");
    sectionY += divergencesH;
  }

  if (loops.length > 0) {
    sections +=
      `<text x="${n(minX + PAD_X)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="${LOOP_STROKE}">Loops</text>`;
    sections += loops
      .map((r, i) => loopRow(r, minX + PAD_X, sectionY + HEAD_H + i * LINE_H + 13))
      .join("");
    sectionY += loopsH;
  }

  if (outside.length > 0) {
    // GH #625: directly above "Kept current by", so the two sections about a view's sources read
    // as one block: first the events that have no box here, then the ones that only update rows.
    sections +=
      `<text x="${n(minX + PAD_X)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="${OUTSIDE_STROKE}">Fed from outside this storyline</text>`;
    sections += outside
      .map((r, i) => outsideRow(r, minX + PAD_X, sectionY + HEAD_H + i * LINE_H + 13))
      .join("");
    sectionY += outsideH;
  }

  if (updated.length > 0) {
    // GH #589: when the links are drawn, a dashed sample in their style sits before the heading
    // and keys it to them. With the links hidden the section is what it was before, to the byte.
    let headX = minX + PAD_X;
    if (updatesDrawn) {
      const color = tint(edgeColorFor("event"), UPDATES_TINT);
      sections +=
        `<line class="em-edge-updates-key" x1="${n(headX)}" y1="${n(sectionY + 10)}" x2="${n(headX + UPDATES_KEY_W)}" ` +
        `y2="${n(sectionY + 10)}" stroke="${color}" stroke-width="${UPDATES_STROKE_WIDTH}" stroke-dasharray="${UPDATES_DASH}"/>`;
      headX += UPDATES_KEY_W + 6;
    }
    sections +=
      `<text x="${n(headX)}" y="${n(sectionY + 14)}" font-family="Helvetica" ` +
      `font-weight="bold" font-size="12" fill="${UPDATES_STROKE}">Kept current by</text>`;
    sections += updated
      .map((el, i) => updatesRow(el, minX + PAD_X, sectionY + HEAD_H + i * LINE_H + 13))
      .join("");
    sectionY += updatedH;
  }

  const legend =
    `<g class="em-note-legend">` +
    `<rect x="${n(minX)}" y="${n(top)}" width="${n(vw)}" height="${n(legendH)}" fill="#FFFFFF"/>` +
    `<line x1="${n(minX)}" y1="${n(top)}" x2="${n(minX + vw)}" y2="${n(top)}" stroke="#D0D0D0" stroke-width="1"/>` +
    sections +
    `</g>`;

  return out.replace(/(<\/g>\s*)(<\/svg>)/, (_m, g: string, end: string) => g + legend + end);
}

/** One "Fed from outside this storyline" legend row: `N. View — Event A, Event B (storyline
 *  "Other")`; events recorded in no storyline are named without one. Same shape as a "Kept
 *  current by" row, which follows it. */
function outsideRow(r: OutsideRow, x: number, y: number): string {
  const where = r.storyline ? ` (storyline "${esc(r.storyline)}")` : "";
  return (
    `<text x="${n(x)}" y="${n(y)}" font-family="Helvetica" font-size="11" fill="#202124">` +
    `<tspan font-weight="bold" fill="${OUTSIDE_STROKE}">${r.num}.</tspan>` +
    `<tspan dx="6">${esc(r.el.name)}</tspan>` +
    `<tspan dx="6" fill="#5F6368">— ${esc(r.names.join(", "))}${where}</tspan>` +
    `</text>`
  );
}

/** One "Kept current by" legend row: `<View> — Event A, Event B` (no number: the row names the
 *  sources of the view's dashed links, including any that have no box in this picture or that
 *  `--hide-updates-from` left undrawn). */
function updatesRow(el: Element, x: number, y: number): string {
  return (
    `<text x="${n(x)}" y="${n(y)}" font-family="Helvetica" font-size="11" fill="#202124">` +
    `<tspan font-weight="bold" fill="${UPDATES_STROKE}">${esc(el.name)}</tspan>` +
    `<tspan dx="6" fill="#5F6368">— ${esc((el.updatesFrom ?? []).join(", "))}</tspan>` +
    `</text>`
  );
}

/**
 * One legend row: "N.  Element name — text". Notes rows link to the note file;
 * issue and divergence rows carry their full text and have no link target.
 */
function row(
  el: Element,
  hrefOrText: string,
  num: number,
  x: number,
  y: number,
  kind: "note" | "issue" | "divergence" = "note",
): string {
  const color = kind === "issue" ? ISSUE_STROKE : kind === "divergence" ? DIVERGENCE_STROKE : STROKE;
  const label = esc(kind === "issue" ? el.issue ?? "" : kind === "divergence" ? el.divergence ?? "" : el.note ?? ""); // readable text
  const name = esc(el.name);
  const text =
    `<text x="${n(x)}" y="${n(y)}" font-family="Helvetica" font-size="11" fill="#202124">` +
    `<tspan font-weight="bold" fill="${color}">${num}.</tspan>` +
    `<tspan dx="6">${name}</tspan>` +
    `<tspan dx="6" fill="#5F6368">— ${label}</tspan>` +
    `</text>`;
  if (kind === "issue" || kind === "divergence") return text; // nothing to link to
  const href = esc(hrefOrText); // resolved link target
  return `<a xlink:href="${href}" href="${href}" target="_blank">${text}</a>`;
}

/**
 * One "Loops" legend row: `↩ N.  Event re-feeds "View"` (MIL-199). `num` identifies the
 * EVENT (`loopRows()`'s numbering), not the target — an event with several `loops-to`
 * clauses produces several rows sharing the same number, one per target. No link target,
 * same reasoning as issue/divergence rows.
 */
function loopRow(r: LoopRow, x: number, y: number): string {
  const name = esc(r.el.name);
  const target = esc(r.target);
  return (
    `<text x="${n(x)}" y="${n(y)}" font-family="Helvetica" font-size="11" fill="#202124">` +
    `<tspan font-weight="bold" fill="${LOOP_STROKE}">↩ ${r.num}.</tspan>` +
    `<tspan dx="6">${name}</tspan>` +
    `<tspan dx="6" fill="#5F6368">re-feeds "${target}"</tspan>` +
    `</text>`
  );
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function n(v: number): number {
  return Math.round(v * 100) / 100;
}
