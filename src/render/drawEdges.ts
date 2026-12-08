// SPDX-License-Identifier: MIT
// Turns the model's semantic edges into SVG, drawn over the Graphviz grid.
//
// Coordinates come from parseNodeRects (same user space as the SVG). y grows
// downward, so the visually-upper box has the smaller cy. We draw:
//   - within a slice (same column): a straight vertical, facing-edge centre to
//     facing-edge centre.
//   - across slices: a cubic bezier that leaves/enters perpendicular to the
//     facing edges and arcs through the channel between the boxes.
// Arrowheads are per-colour markers referenced with marker-end; an edge is coloured by its
// SOURCE element's kind (emit/theme.ts) — a render concern, so it's decided here, not on the
// SemanticEdge (which carries only the graph fact and its provenance).

import { NormalizedModel } from "../model/model.js";
import { semanticEdges } from "../model/edges.js";
import { AUTOMATION_KINDS } from "../parser/ast.js";
import { edgeColorFor } from "../emit/theme.js";
import { Box, Rect } from "./svgGeometry.js";

const STROKE = 1.5;
// GH #589: an `updates from` link is drawn dashed, thinner and in a paler tint of the colour a
// `from` link out of the same element has, so it reads as "keeps rows current", apart from the
// solid link of the event that puts the row there.
export const UPDATES_STROKE_WIDTH = 1.2;
export const UPDATES_DASH = "5 4";
export const UPDATES_TINT = 0.35; // share of white mixed into the source kind's edge colour

/** What a render draws beyond the model itself. One object so every command that draws
 *  (`em render` and its --slice/--storyline/--map forms, `em watch`, `em catalog`) passes the
 *  same choice down to composeSvg and the slice diagram. */
export interface DrawOptions {
  /** `--hide-updates-from` (GH #589): leave `updates from` links out of the picture, as em
   *  1.21.0 to 1.24.0 drew it (GH #414). The "Kept current by" legend lists them either way. */
  hideUpdatesFrom?: boolean;
}
const MIN_BOW = 24;
const MAX_BOW = 90;
const SAME_ROW_EPS = 10; // |cy| difference under this counts as the same row
const GUTTER = 14; // clearance left when detouring around a box
const CORRIDOR_STEPS = 6; // heights probed across the gap between two rows

export interface EdgeOverlay {
  defs: string;
  group: string;
  /** Extent of everything drawn, so the caller can grow the canvas to fit a detour. */
  bbox: Box | null;
}

/** `anchors` (GH #324): for an event that shares its box with alternatives, the y of its own
 *  row inside that box (render.ts's alternativeRowAnchors). An edge leaving such an event
 *  departs from the box's right edge at that row, so "Done Jobs from Job Done" and "Failed
 *  Jobs from Job Failed" leave from different rows instead of one shared point. */
export function buildEdgeOverlay(
  model: NormalizedModel,
  rects: Map<string, Rect>,
  anchors: Map<string, number> = new Map(),
  opts: DrawOptions = {},
): EdgeOverlay {
  const paths: string[] = [];
  const updatePaths: string[] = [];
  const colors = new Set<string>();
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

  // GH #324: gutter lanes are handed out per column, not per source — a stacked continuation
  // column's views each route to their own screen past the boxes between, and two routes in
  // one lane drew as one trunk nobody could follow. A command fanning to its 2nd/3rd event is
  // the only other user and gets exactly the lanes it did before.
  const sideLaneByColumn = new Map<number, number>();
  const drawn = new Set<string>();
  const rectKey = new Map<Rect, string>();
  // GH #589: `updates from` links are routed after every other edge, so the gutter lanes and
  // the once-per-box-pair bookkeeping give the other edges exactly the paths they have with
  // the links hidden: showing them adds lines and moves none.
  const all = semanticEdges(model);
  const ordered = [
    ...all.filter((e) => e.source !== "updates-from"),
    ...(opts.hideUpdatesFrom ? [] : all.filter((e) => e.source === "updates-from")),
  ];
  for (const e of ordered) {
    // A `loops-to` edge (MIL-199) is never drawn as an arrow — the timeline's forward-only
    // laws stay intact; the loop is a numbered marker + legend entry instead
    // (render/drawNotes.ts's `buildLoopsToMarkers`/`appendNoteLegend`). It still exists in
    // `semanticEdges()` for `em query`/`em export` (the one shared derivation, model/edges.ts),
    // so it must be skipped here explicitly rather than never emitted at all.
    if (e.source === "loops-to") continue;
    const updates = e.source === "updates-from";
    const f = rects.get(e.from);
    const t = rects.get(e.to);
    if (!f || !t) continue;
    // GH #278: alternatives share one box (one rect object), so an edge to a second
    // alternative from the same source would repeat the first's path — draw it once.
    const drawnKey = `${e.from}>${rectKey.get(t) ?? (rectKey.set(t, e.to), e.to)}`;
    if (drawn.has(drawnKey)) continue;
    drawn.add(drawnKey);
    const base = edgeColorFor(model.byId.get(e.from)?.kind);
    const color = updates ? tint(base, UPDATES_TINT) : base;
    const fSlice = model.byId.get(e.from)?.sliceIndex;
    const tSlice = model.byId.get(e.to)?.sliceIndex;
    let d: string;
    const rowY = anchors.get(e.from);
    const fromRow = rowY !== undefined && fSlice !== tSlice ? rowExit(f, rowY, t, rects, e.from, e.to) : null;
    if (fSlice !== undefined && fSlice === tSlice) {
      // A straight vertical that would pass THROUGH another box in the column (the multi-event
      // fan case: command -> 2nd/3rd event) reads as a false event->event chain. Route those
      // around the column's right side instead, one gutter lane per fanned edge.
      if (isObstructed(model, rects, fSlice, e.from, e.to, f, t)) {
        const lane = sideLaneByColumn.get(fSlice) ?? 0;
        sideLaneByColumn.set(fSlice, lane + 1);
        d = sideRoute(f, t, lane);
      } else {
        d = straight(f, t);
      }
    } else if (fromRow) {
      // GH #324: leave the shared alternatives box from this alternative's own row, through
      // the right edge, so the reader sees which alternative feeds which view. Only when that
      // direct curve is clear; a blocked one falls back to the shared-box routing below, drawn
      // once per box pair like any other edge out of the shared box.
      d = cubic(...fromRow);
    } else {
      if (rowY !== undefined) {
        const sharedKey = `${rectKey.get(f) ?? (rectKey.set(f, e.from), e.from)}>${rectKey.get(t) ?? e.to}`;
        if (drawn.has(sharedKey)) continue;
        drawn.add(sharedKey);
      }
      // Across columns the direct curve can still run through boxes in the slices between —
      // a long span, or (before the CQRS check) a flat same-band edge sailing through a
      // command. Any box on the line reads as a connection that isn't in the model, so when
      // the direct path is blocked, arc around the obstacles instead.
      const blockers: Rect[] = [];
      for (const [id, r] of rects) if (id !== e.from && id !== e.to) blockers.push(r);
      const direct = curvePoints(f, t);
      let pts: Cubic | string = direct;
      if (hits(direct, blockers).length) {
        // Side entry is for exactly one shape (GH #254): a reaction whose bottom face has a
        // box stacked right under it (a `ui` sharing its slice). Everything else keeps the
        // established corridor / over / under routing.
        const kind = model.byId.get(e.to)?.kind;
        const sideOk = kind !== undefined && AUTOMATION_KINDS.has(kind) && bottomBlocked(t, blockers);
        const routed = detour(f, t, blockers, sideOk);
        if (routed) {
          pts = routed;
        } else {
          // Every detour still crosses something — draw the direct line rather than nothing,
          // but say so: a silently-drawn blocked arrow is exactly the misreading this file
          // exists to prevent.
          const fromName = model.byId.get(e.from)?.name ?? e.from;
          const toName = model.byId.get(e.to)?.name ?? e.to;
          console.warn(
            `  warn  no clear route for "${fromName}" -> "${toName}"; drawing it straight, ` +
              `which may cross a box it doesn't connect to`,
          );
        }
      }
      d = typeof pts === "string" ? pts : cubic(...pts);
    }
    colors.add(color);
    grow(box, d);
    if (updates) {
      updatePaths.push(
        `<path class="em-edge-updates" fill="none" stroke="${color}" stroke-width="${UPDATES_STROKE_WIDTH}" ` +
          `stroke-dasharray="${UPDATES_DASH}" d="${d}" marker-end="url(#${markerId(color)})"/>`,
      );
    } else {
      paths.push(
        `<path fill="none" stroke="${color}" stroke-width="${STROKE}" ` +
          `d="${d}" marker-end="url(#${markerId(color)})"/>`,
      );
    }
  }
  // The solid links go first and the dashed ones after them, in the same group: the arrowhead
  // markers are declared in first-use order, so the defs of a picture with the links hidden
  // are a prefix of the defs with them shown.
  paths.push(...updatePaths);

  const markers = [...colors].map(marker).join("");
  return {
    defs: markers ? `<defs>${markers}</defs>` : "",
    group: `<g class="em-edges">${paths.join("")}</g>`,
    bbox: paths.length ? box : null,
  };
}

/** Fold a path's coordinates into the running bounds. Control points bound the curve they
 *  describe, so this over-estimates slightly and never under-estimates. */
function grow(box: Box, d: string): void {
  for (const m of d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) {
    const x = +m[1];
    const y = +m[2];
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y);
    box.maxY = Math.max(box.maxY, y);
  }
}

/** True when any other box in the slice's column sits vertically between f and t on the
 *  centerline a straight edge would use. */
function isObstructed(
  model: NormalizedModel,
  rects: Map<string, Rect>,
  sliceIndex: number,
  fromId: string,
  toId: string,
  f: Rect,
  t: Rect,
): boolean {
  const top = Math.min(f.bottom, t.bottom);
  const bottom = Math.max(f.top, t.top);
  const x = (f.cx + t.cx) / 2;
  for (const el of model.slices[sliceIndex]?.elements ?? []) {
    if (el.id === fromId || el.id === toId) continue;
    const r = rects.get(el.id);
    if (!r || r === f || r === t) continue;
    if (r.left < x && r.right > x && r.top < bottom && r.bottom > top) return true;
  }
  return false;
}

/** Route around the column's right gutter, entering the target's right edge — used when the
 *  direct vertical would cross intermediate boxes (multi-event fans stay visually a fan). */
function sideRoute(f: Rect, t: Rect, lane: number): string {
  const gx = Math.max(f.right, t.right) + 10 + lane * 12;
  const s = t.cy > f.cy ? 1 : -1;
  const b = 14;
  return (
    `M${n(f.right)},${n(f.cy)} ` +
    `C${n(f.right + b)},${n(f.cy)} ${n(gx)},${n(f.cy)} ${n(gx)},${n(f.cy + s * b)} ` +
    `L${n(gx)},${n(t.cy - s * b)} ` +
    `C${n(gx)},${n(t.cy)} ${n(t.right + b)},${n(t.cy)} ${n(t.right)},${n(t.cy)}`
  );
}

/** Straight vertical between two same-column boxes, facing edge to facing edge. */
function straight(f: Rect, t: Rect): string {
  const x = (f.cx + t.cx) / 2;
  if (f.cy <= t.cy) {
    // f is upper: leave its bottom, enter t's top (arrow points down)
    return `M${n(x)},${n(f.bottom)} L${n(x)},${n(t.top)}`;
  }
  // f is lower: leave its top, enter t's bottom (arrow points up)
  return `M${n(x)},${n(f.top)} L${n(x)},${n(t.bottom)}`;
}

/** Control points of the direct cubic between two boxes in different columns. */
type Cubic = [number, number, number, number, number, number, number, number];

/** GH #324: the direct curve out of an alternative's own row — leaving the shared box's right
 *  edge horizontally at `rowY`, entering `t` by the face that points back at that row (the
 *  same facing rule curvePoints uses). Null when the curve would pass through a box neither
 *  end connects to; the caller then falls back to the shared-box routing. */
function rowExit(f: Rect, rowY: number, t: Rect, rects: Map<string, Rect>, fromId: string, toId: string): Cubic | null {
  if (t.cx < f.cx) return null; // alternatives feed views to their right on the timeline
  const dy = t.cy - rowY;
  let pts: Cubic;
  if (Math.abs(dy) <= SAME_ROW_EPS) {
    const k = clamp(0.5 * Math.abs(t.cx - f.cx), MIN_BOW, MAX_BOW);
    pts = [f.right, rowY, f.right + k, rowY, t.left - k, t.cy, t.left, t.cy];
  } else {
    const k = clamp(0.6 * Math.abs(dy), MIN_BOW, MAX_BOW);
    pts =
      dy < 0
        ? [f.right, rowY, f.right + k, rowY, t.cx, t.bottom + k, t.cx, t.bottom]
        : [f.right, rowY, f.right + k, rowY, t.cx, t.top - k, t.cx, t.top];
  }
  const blockers: Rect[] = [];
  for (const [id, r] of rects) if (id !== fromId && id !== toId && r !== f && r !== t) blockers.push(r);
  return hits(pts, blockers).length ? null : pts;
}

function curvePoints(f: Rect, t: Rect): Cubic {
  const dy = t.cy - f.cy;

  if (Math.abs(dy) <= SAME_ROW_EPS) {
    // same band: leave/enter on the facing side, bow horizontally
    const k = clamp(0.5 * Math.abs(t.cx - f.cx), MIN_BOW, MAX_BOW);
    if (t.cx >= f.cx) {
      return [f.right, f.cy, f.right + k, f.cy, t.left - k, t.cy, t.left, t.cy];
    }
    return [f.left, f.cy, f.left - k, f.cy, t.right + k, t.cy, t.right, t.cy];
  }

  const k = clamp(0.6 * Math.abs(dy), MIN_BOW, MAX_BOW);
  if (dy < 0) {
    // t is above f: leave f's top, enter t's bottom
    return [f.cx, f.top, f.cx, f.top - k, t.cx, t.bottom + k, t.cx, t.bottom];
  }
  // t is below f: leave f's bottom, enter t's top
  return [f.cx, f.bottom, f.cx, f.bottom + k, t.cx, t.top - k, t.cx, t.top];
}

/** Leave `f` and enter `t` vertically, running flat at `y` in between. Each end exits by
 *  whichever face points at `y`, so the same shape serves a corridor, an over, and an under. */
function flatRoute(f: Rect, t: Rect, y: number): Cubic {
  const face = (r: Rect) => (y < r.top ? r.top : y > r.bottom ? r.bottom : r.cy);
  return [f.cx, face(f), f.cx, y, t.cx, y, t.cx, face(t)];
}

/** First clear route: through the corridor between the two rows if one fits, else arcing
 *  over everything, else under. Null when nothing clears within the try budget. */
function detour(f: Rect, t: Rect, boxes: Rect[], sideOk: boolean): Cubic | string | null {
  return (
    corridorRoute(f, t, boxes) ??
    (sideOk ? sideEntryRoute(f, t, boxes) : null) ??
    routeAround(f, t, boxes, -1) ??
    routeAround(f, t, boxes, 1)
  );
}

/** Run the flat middle in the gap between the two boxes' rows — the shortest detour, and the
 *  one that keeps a long cross-row span inside the channel it was already aiming for. */
function corridorRoute(f: Rect, t: Rect, boxes: Rect[]): Cubic | null {
  const [lo, hi] = t.cy < f.cy ? [t.bottom, f.top] : [f.bottom, t.top];
  const half = (hi - lo) / 2 - GUTTER;
  if (half <= 0) return null; // same band, or rows too close to thread between
  const mid = (lo + hi) / 2;
  for (let i = 0; i <= CORRIDOR_STEPS; i++) {
    const off = (half * i) / CORRIDOR_STEPS;
    for (const y of i === 0 ? [mid] : [mid - off, mid + off]) {
      const pts = flatRoute(f, t, y);
      if (!hits(pts, boxes).length) return pts;
    }
  }
  return null;
}

const SIDE_STUB = 10; // how far a side-entry route runs out of / into a box before turning
const SIDE_RADIUS = 6; // corner rounding for the polyline routes

/** True when a box sits within a few gutters directly beneath `t` — in the same column. */
function bottomBlocked(t: Rect, boxes: Rect[]): boolean {
  return boxes.some(
    (b) => b.left < t.cx && b.right > t.cx && b.top >= t.bottom && b.top - t.bottom <= 4 * GUTTER,
  );
}

/** Leave `f` and enter `t` through their facing SIDES, travelling in the narrow gutters beside
 *  the columns and crossing between them along the gap between two box rows. The vertical faces
 *  are no use when another box sits right against them — a `ui` stacked above a view, or
 *  between a processor and the row below it (GH #254) — and arcing over everything instead
 *  throws the edge thousands of px off the canvas. The gutters between columns are always empty,
 *  so this is the short path that never crosses a box it doesn't connect. */
function sideEntryRoute(f: Rect, t: Rect, boxes: Rect[]): string | null {
  const dir = t.cx >= f.cx ? 1 : -1;
  let sx = dir > 0 ? f.right + SIDE_STUB : f.left - SIDE_STUB;
  let tx = dir > 0 ? t.left - SIDE_STUB : t.right + SIDE_STUB;
  if ((tx - sx) * dir < 0) return null; // columns too close to leave a gutter each
  // Adjacent columns share one gutter: a single vertical in its middle, not an S-wiggle.
  if (Math.abs(tx - sx) < GUTTER) sx = tx = (sx + tx) / 2;
  // Leave the source off its centre line, toward the target, so the stub doesn't read as an
  // arrow to whatever sits beside it in the next column.
  const fy = f.cy + (t.cy < f.cy ? -1 : 1) * Math.min(10, (f.bottom - f.top) / 4);
  const a = dir > 0 ? f.right : f.left;
  const b = dir > 0 ? t.left : t.right;

  // Candidate flat heights: the middle of every gap between box rows, shortest trip first.
  const edges = [...new Set([f, t, ...boxes].flatMap((r) => [r.top, r.bottom]))].sort((p, q) => p - q);
  const ys = [f.cy, t.cy];
  for (let i = 0; i + 1 < edges.length; i++) {
    if (edges[i + 1] - edges[i] >= 2 * GUTTER) ys.push((edges[i] + edges[i + 1]) / 2);
  }
  const mid = (f.cy + t.cy) / 2;
  ys.sort((p, q) => Math.abs(p - f.cy) + Math.abs(p - t.cy) - (Math.abs(q - f.cy) + Math.abs(q - t.cy)) || Math.abs(p - mid) - Math.abs(q - mid));

  for (const y of ys) {
    const verts: [number, number][] = [[a, fy], [sx, fy], [sx, y], [tx, y], [tx, t.cy], [b, t.cy]];
    if (!polyHits(verts, boxes)) return roundedPath(verts);
  }
  return null;
}

/** True when any segment of the polyline passes through a box's interior. */
function polyHits(v: [number, number][], boxes: Rect[]): boolean {
  for (let i = 0; i + 1 < v.length; i++) {
    const [x0, y0] = v[i];
    const [x1, y1] = v[i + 1];
    for (let k = 1; k < SAMPLES; k++) {
      const s = k / SAMPLES;
      const x = x0 + (x1 - x0) * s;
      const y = y0 + (y1 - y0) * s;
      for (const r of boxes) if (x > r.left && x < r.right && y > r.top && y < r.bottom) return true;
    }
  }
  return false;
}

/** A polyline with each interior corner rounded by a cubic whose control points sit on the corner. */
function roundedPath(v: [number, number][]): string {
  const pts = v.filter((p, i) => i === 0 || p[0] !== v[i - 1][0] || p[1] !== v[i - 1][1]);
  let d = `M${n(pts[0][0])},${n(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1];
    const [x, y] = pts[i];
    if (i === pts.length - 1) {
      d += ` L${n(x)},${n(y)}`;
      break;
    }
    const [nx, ny] = pts[i + 1];
    const r = Math.min(SIDE_RADIUS, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const l1 = Math.hypot(x - px, y - py) || 1;
    const l2 = Math.hypot(nx - x, ny - y) || 1;
    const ax = x - ((x - px) / l1) * r;
    const ay = y - ((y - py) / l1) * r;
    const bx = x + ((nx - x) / l2) * r;
    const by = y + ((ny - y) / l2) * r;
    d += ` L${n(ax)},${n(ay)} C${n(x)},${n(y)} ${n(x)},${n(y)} ${n(bx)},${n(by)}`;
  }
  return d;
}

/** Arc over (dir -1) or under (dir 1) everything, widening past whatever it still hits. Each
 *  failed try pushes `y` beyond every box that blocked it, so a box can only ever be the one
 *  that triggers a widen once — the box set is finite, so `boxes.length` widenings is always
 *  enough to either clear everything or prove nothing more can be gained by widening further. */
function routeAround(f: Rect, t: Rect, boxes: Rect[], dir: -1 | 1): Cubic | null {
  let y = dir < 0 ? Math.min(f.top, t.top) - GUTTER : Math.max(f.bottom, t.bottom) + GUTTER;
  for (let i = 0; i < boxes.length + 1; i++) {
    const pts = flatRoute(f, t, y);
    const blocked = hits(pts, boxes);
    if (!blocked.length) return pts;
    y =
      dir < 0
        ? Math.min(y, ...blocked.map((b) => b.top)) - GUTTER
        : Math.max(y, ...blocked.map((b) => b.bottom)) + GUTTER;
  }
  return null;
}

/** Boxes whose interior the cubic passes through, found by sampling along it. Approximate, not
 *  exact: SAMPLES points along the curve, not a true curve/rectangle intersection — good enough
 *  at these box sizes, matching this file's other approximations (see grow()'s comment). */
function hits(p: Cubic, boxes: Rect[]): Rect[] {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = p;
  const found = new Set<Rect>();
  for (let i = 1; i < SAMPLES; i++) {
    const s = i / SAMPLES;
    const x = bezier(x0, x1, x2, x3, s);
    const y = bezier(y0, y1, y2, y3, s);
    for (const b of boxes) {
      if (x > b.left && x < b.right && y > b.top && y < b.bottom) found.add(b);
    }
  }
  return [...found];
}

const SAMPLES = 96;

function bezier(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

function cubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): string {
  return `M${n(x0)},${n(y0)} C${n(x1)},${n(y1)} ${n(x2)},${n(y2)} ${n(x3)},${n(y3)}`;
}

function marker(color: string): string {
  return (
    `<marker id="${markerId(color)}" markerWidth="9" markerHeight="9" refX="6.5" refY="3" ` +
    `orient="auto" markerUnits="userSpaceOnUse">` +
    `<path d="M0,0 L7,3 L0,6 Z" fill="${color}"/></marker>`
  );
}

/** `color` (#RRGGBB) with `share` of white mixed in: a solid paler colour, not an opacity, so
 *  the PNG and PDF outputs match the SVG without relying on stroke-opacity support. */
export function tint(color: string, share: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  const mix = (h: string) =>
    Math.round(parseInt(h, 16) * (1 - share) + 255 * share)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${mix(m[1])}${mix(m[2])}${mix(m[3])}`;
}

function markerId(color: string): string {
  return `em-arrow-${color.replace(/[^0-9a-z]/gi, "")}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function n(v: number): number {
  return Math.round(v * 100) / 100;
}