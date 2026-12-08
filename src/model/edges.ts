// SPDX-License-Identifier: MIT
// The semantic edges of a model: which connections exist, and where each came from. This is
// the single source of truth for the graph — the renderer draws exactly these (colouring each
// by its source element's kind at the call site, render/drawEdges.ts), `em query`'s ModelIndex
// traverses exactly these (model/queryIndex.ts), and `em export` serializes exactly these as
// `model.edges` (emit/json.ts, schema 1.10 / MIL-191). One derivation, three consumers: the guards below (the misplaced-ui rule, the
// same-slice-only event->view rule, the pair dedup) are judgment calls invisible in the data,
// so a second walk re-deriving them would drift — it did once already (the MIL-162 portal
// spike re-derived independently).

import { AUTOMATION_KINDS, ElementKind } from "../parser/ast.js";
import { Element, NormalizedModel, normalizeName } from "./model.js";
import { isLaterOnTimeline, latestOnTimeline } from "./storylines.js";

/** Where an edge came from: inferred from a slice's pattern shape, resolved from an explicit
 *  `from "Name"` clause, declared by an `arrow`, or resolved from an event's `loops-to "View"`
 *  clause (MIL-199) — a later fact re-feeding an earlier read model, deliberately never drawn
 *  as an arrow (`render/drawEdges.ts` skips this source explicitly; see `render/drawNotes.ts`'s
 *  legend instead). First-wins on a duplicate (from, to) pair in exactly this order — an
 *  `arrow` restating an inferred connection is the same line. */
export type EdgeSource = "pattern" | "from" | "arrow" | "loops-to" | "updates-from";

export interface SemanticEdge {
  from: string;
  to: string;
  source: EdgeSource;
}

/** The six legal connection types, named by their endpoint kinds. */
export type ConnectionKind =
  | "ui->command"
  | "command->event"
  | "event->view"
  | "view->ui"
  | "view->reaction"
  | "reaction->command";

/** The legal connection type for an endpoint-kind pair, or undefined when no such connection
 *  is legal — the relationship is a pure function of the two kinds, so edges carry no `kind`
 *  of their own (validate.ts's illegal-pair rule and query's edge labels both derive from
 *  here). */
export function connectionKind(from: ElementKind, to: ElementKind): ConnectionKind | undefined {
  if (from === "ui") return to === "command" ? "ui->command" : undefined; // State Change
  if (from === "command") return to === "event" ? "command->event" : undefined; // State Change
  if (from === "event") return to === "view" ? "event->view" : undefined; // State View
  if (from === "view") {
    if (to === "ui") return "view->ui"; // State View
    if (AUTOMATION_KINDS.has(to)) return "view->reaction"; // Automation / Translation
    return undefined;
  }
  if (AUTOMATION_KINDS.has(from)) return to === "command" ? "reaction->command" : undefined; // reactions always go through a command
  return undefined;
}

/** Infer pattern arrows from each slice plus cross-slice `from` sources. */
export function semanticEdges(model: NormalizedModel): SemanticEdge[] {
  const edges: SemanticEdge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string, source: EdgeSource) => {
    if (from === to) return;
    const key = `${from}>${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, source });
  };

  for (const slice of model.slices) {
    const uis = slice.elements.filter((e) => e.kind === "ui");
    const command = slice.elements.find((e) => e.kind === "command");
    const views = slice.elements.filter((e) => e.kind === "view");
    const view = views[0];
    const events = slice.elements.filter((e) => e.kind === "event");
    const auto = slice.elements.find((e) => AUTOMATION_KINDS.has(e.kind));

    // Input pattern: UI -> command -> event(s). No pattern has a `ui` and a reaction both
    // triggering the same command — that's not a real dual-trigger, it's a `ui` misplaced in
    // a reaction's slice — so skip the ui->command wire when an automation-kind element also
    // shares this slice, matching validate.ts's "renders disconnected here" diagnosis exactly.
    if (command) {
      if (!auto) for (const ui of uis) add(ui.id, command.id, "pattern");
      for (const ev of events) add(command.id, ev.id, "pattern");
    }

    // Automation/translation: it triggers the command in this same slice — the
    // reaction is to a command what a `ui` is in the State Change pattern. If it
    // also reads a read model that happens to share this slice, wire that too;
    // the far more common cross-slice case is handled by the `from` loop below.
    if (auto && command) add(auto.id, command.id, "pattern");
    if (auto && view) add(view.id, auto.id, "pattern");

    // Output pattern: view -> UI (read model feeds the screen)
    // GH #287: a continuation slice may stack several `again` views — each feeds the ui(s).
    for (const v of views) {
      // A view of a synthesized continuation column is displayed only by its own screen (GH #287).
      for (const ui of uis) if (v.consumerId === undefined || v.consumerId === ui.id) add(v.id, ui.id, "pattern");
      if ((v.from ?? []).length === 0) {
        for (const ev of events) add(ev.id, v.id, "pattern");
      }
    }
  }

  // Cross-slice `from` wiring:
  //   view       from event(s)      -> event -> view
  //   automation from read model(s) -> view  -> automation
  // An `updates from` source (view only) is the same resolved event -> view connection with
  // source "updates-from": the event keeps rows current or removes them instead of putting
  // work on the list, so the renderer lists it in the legend and draws it dashed (GH #589;
  // render/drawEdges.ts, `--hide-updates-from` leaves it out). `from` holds the union, with the
  // `updates from` names last, so a name in both lists keeps its solid "from" edge.
  for (const el of model.elements) {
    const updates = new Set((el.updatesFrom ?? []).map(normalizeName));
    for (const name of el.from ?? []) {
      const source: EdgeSource = updates.has(normalizeName(name)) ? "updates-from" : "from";
      for (const src of resolveFromSources(model, el, name)) add(src.id, el.id, source);
    }
  }

  // Loop-back wiring (MIL-199): an event's `loops-to "View"` clause re-feeds an earlier read
  // model — validate.ts has already confirmed each name resolves to a `view` strictly earlier
  // on the timeline before this ever runs (a model with diagnostics still compiles/exports;
  // an event whose target doesn't resolve simply contributes no loop edge here). Added after
  // the pattern/`from` wiring above, in `model.elements` declaration order, so a model's edge
  // list stays deterministic regardless of how many loops-to clauses exist or where they land.
  for (const el of model.elements) {
    if (el.kind !== "event") continue;
    for (const name of el.loopsTo ?? []) {
      const target = resolveLoopsToTarget(model, el, name);
      if (target) add(el.id, target.id, "loops-to");
    }
  }

  // Note: instances of the same logical read model (`view X again`) are deliberately NOT
  // connected to one another. Repeating a view is an ergonomic device for showing it at
  // successive points on the timeline; continuity is implied by the shared name, and the
  // inbound event arrows are what show how the view changes over time. A view->view arrow
  // would be a modelling error — and, since commands and read models share the API lane,
  // it also renders as a flat line through any command box between the two instances,
  // reading as an illegal command->read-model connection. (Traversal that needs to follow a
  // read model across its instances — `em query`'s closures — does so via `logicalId`, as a
  // query-engine rule, not as an edge.)

  // Explicit arrows from the DSL.
  for (const a of model.arrows) {
    if (a.fromId && a.toId) add(a.fromId, a.toId, "arrow");
  }

  return edges;
}

/**
 * Resolve one `from "Name"` reference to the Element it points at — the same rule
 * for every caller that needs to follow a cross-slice reference (semanticEdges here,
 * and src/render/sliceDiagram.ts's single-slice pattern renderer, which needs the
 * full source Element — not just its id — to draw it as a local context box).
 * A `view`'s sources are events (or, failing that, whatever the bucket's first
 * entry is); anything else (in practice unused today — only `view` populates
 * `from`) resolves to the nearest view at-or-before its own slice, since a
 * reaction reads whatever read-model state exists at that point in the timeline.
 */
export function resolveFromSource(model: NormalizedModel, el: Element, name: string): Element | undefined {
  const bucket = model.byName.get(normalizeName(name));
  if (!bucket) return undefined;
  return el.kind === "view"
    ? bucket.find((x) => x.kind === "event") ?? bucket[0]
    : nearestViewAtOrBefore(model, bucket, el.sliceIndex) ?? bucket.find((x) => x.kind === "view") ?? bucket[0];
}

/**
 * Like `resolveFromSource`, but a `view`'s event source resolves to the recording sites of that
 * logical event (GH #279: one event recorded by several commands) that this view instance
 * reads. GH #328 rule: each recording site feeds the NEAREST instance of the reading view at or
 * after it, so an instance draws arrows only from the sites recorded since the previous
 * instance of the same view that also reads this event (the first such instance keeps every
 * site at or before it). "Previous" means the previous instance that reads the event, not any
 * earlier instance — the dual of the per-site `event-unread` check. Law 2 (forward-only) still
 * applies per occurrence. An empty window (an `again` naming the event with no new site since
 * the previous reading instance — a cumulative `from`) keeps every reachable site, as before.
 * When no occurrence is at or before the view (a `view-from-future-event` error), falls back
 * to the first occurrence.
 */
export function resolveFromSources(model: NormalizedModel, el: Element, name: string): Element[] {
  const first = resolveFromSource(model, el, name);
  if (!first) return [];
  if (el.kind !== "view" || first.kind !== "event") return [first];
  const sites = (model.byName.get(normalizeName(name)) ?? []).filter(
    (x) => x.kind === "event" && x.logicalId === first.logicalId,
  );
  const reachable = sites.filter((x) => !isLaterOnTimeline(model, x.sliceIndex, el.sliceIndex));
  if (reachable.length === 0) return [first];
  const key = normalizeName(name);
  const previousReaders = model.elements.filter(
    (v) =>
      v.kind === "view" &&
      v.id !== el.id &&
      v.logicalId === el.logicalId &&
      readsEvent(model, v, key),
  );
  const previous = latestOnTimeline(model, previousReaders, el.sliceIndex, true);
  if (!previous) return reachable;
  const window = reachable.filter((x) => isLaterOnTimeline(model, x.sliceIndex, previous.sliceIndex));
  return window.length > 0 ? window : reachable;
}

/** Whether a view instance reads the event (normalized name `key`), mirroring validate.ts's
 *  `sharedSiteHasReader`: its `from` names it, or it has no `from` and its own slice records
 *  it, or an explicit `arrow` from the event lands on it. */
function readsEvent(model: NormalizedModel, v: Element, key: string): boolean {
  const from = v.from ?? [];
  if (from.length > 0) {
    if (from.some((n) => normalizeName(n) === key)) return true;
  } else if (
    // exactly `sharedSiteHasReader`: same slice only. A from-less `view … again` lifted into a
    // synthesized continuation column (GH #287) is in its own slice and gets no edge from the
    // host's event, so it never counts as a previous reader.
    (model.slices[v.sliceIndex]?.elements ?? []).some((e) => e.kind === "event" && normalizeName(e.name) === key)
  ) {
    return true;
  }
  return model.arrows.some((a) => a.toId === v.id && normalizeName(a.from) === key);
}

/** Latest view instance at-or-before the given slice on the model's timeline (reactions read
 *  what exists) — file order, composed with any storyline `after` (see model/storylines.ts). */
function nearestViewAtOrBefore(model: NormalizedModel, bucket: Element[], sliceIndex: number): Element | undefined {
  return latestOnTimeline(model, bucket.filter((x) => x.kind === "view"), sliceIndex);
}

/**
 * Resolve one event's `loops-to "View"` target (MIL-199): the LATEST `view` instance strictly
 * EARLIER on the timeline (`sliceIndex < event.sliceIndex`) sharing the normalized name — the
 * opposite selection direction from a reaction's `from` (which wants the nearest instance
 * at-or-before its own slice, `nearestViewAtOrBefore` above): a loop back must land on a
 * genuinely earlier instance, never the same slice, since same-slice-or-later is what an
 * ordinary forward `from` on a later `view … again` instance is for. Returns `undefined` both
 * when no view of that name exists at all and when one exists but only at-or-after the
 * event's own slice — `validate.ts` tells those two cases apart for its own error messages by
 * checking whether ANY view shares the name before calling this.
 */
export function resolveLoopsToTarget(model: NormalizedModel, event: Element, name: string): Element | undefined {
  const bucket = model.byName.get(normalizeName(name));
  if (!bucket) return undefined;
  return latestOnTimeline(model, bucket.filter((x) => x.kind === "view"), event.sliceIndex, true);
}
