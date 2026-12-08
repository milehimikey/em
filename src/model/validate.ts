// SPDX-License-Identifier: MIT
// Event-modeling rule checks over the normalized model + grid.

import { AUTOMATION_KINDS, ElementKind } from "../parser/ast.js";
import { Grid } from "../layout/grid.js";
import {
  collectModelInvariants,
  collectTags,
  Element,
  EnumDecl,
  MODEL_INVARIANT_ID_RE,
  NormalizedModel,
  PUBLIC_SCALAR_TYPE_NAMES,
  PUBLIC_SCALAR_TYPES,
  ScalarDecl,
  TypeDecl,
  normalizeName,
  recordingCommandsOf,
  resolvePublicType,
  resolveTypeRef,
} from "./model.js";
import type { Field } from "../parser/ast.js";
import { pushDiag } from "./rules.js";
import type { RefsResult } from "./refs.js";
import { viewSourceNames } from "./continuation.js";
import { connectionKind, resolveLoopsToTarget, semanticEdges } from "./edges.js";
import {
  composedButRenderedBackward,
  findStoryline,
  isEarlierOnTimeline,
  isLaterOnTimeline,
  latestOnTimeline,
} from "./storylines.js";
import { classifySlicePattern } from "../catalog/classify.js";
import { shapeDiagnostics, writeReadDistanceDiagnostics } from "./shapeLint.js";
import { resourceProblems } from "./resources.js";
import { kebabSlug } from "../util/slug.js";

export type Severity = "error" | "warning";

export interface Diagnostic {
  severity: Severity;
  /** Stable, CI-matchable rule identifier (MIL-91) — the contract; `message` is prose and may
   *  be reworded freely. One code per distinct rule; nested under a docs/validation.md H3
   *  anchor (`both-ends-of-a-flow/...`, `fields-completeness/...`, `connection-legality/...`)
   *  where one exists and covers more than one rule. */
  code: string;
  message: string;
  line?: number;
  /** GH #421: the storyline model file `line` counts in (posix path relative to the root model's
   *  directory), when the entity sits in one; absent for the root file. Attributed after
   *  validation from the diagnostic's `refs` (model/loadModel.ts `attributeDiagnosticFiles`). */
  file?: string;
  /** Export-stable refs/keys (from `computeRefs()`) of every entity this diagnostic concerns —
   *  0, 1, or more (e.g. a duplicate-name collision concerns two elements). Omitted, not `[]`,
   *  at sites with no specific entity to point at. Never a second identifier scheme — always
   *  sourced from the same `RefsResult` `em export`/`em diff` use, except that invariant-scoped
   *  rules (`command-second-intent`) also list the bare `INV-…` ids they concern. */
  refs?: string[];
}

/** A GitHub user (`@alice`) or team (`@org/team`) — the shape CODEOWNERS accepts. */
export const OWNER_HANDLE_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)?$/;
/** An email address, the other owner shape CODEOWNERS accepts. */
export const OWNER_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Whether `owner` is usable in a CODEOWNERS line (MIL-234). */
export function isOwnerHandle(owner: string): boolean {
  return OWNER_HANDLE_RE.test(owner) || OWNER_EMAIL_RE.test(owner);
}

/** A field's declared type with a single trailing `[]` array marker stripped (`string[]` →
 *  `string`, `Option` → `Option`), trimmed. Empty string for a typeless field. The unit of
 *  comparison for a path source's leaf-type match (GH #383). */
/** GH #596: from 1.25.0 an unquoted `&` in an `event` line joins two events the command records
 *  together, so a model written before it with `event Terms & Conditions Accepted` now declares
 *  two events and every reference to the old one name stops resolving. When an unresolved name
 *  is exactly the events of one all-of group joined by `&`, say so and name the fix. */
function ampersandHint(model: NormalizedModel, name: string): string {
  if (!name.includes("&")) return "";
  const parts = name.split("&").map(normalizeName);
  const hit = model.elements.find((e) => {
    if (e.allOfGroup !== e.id) return false;
    const group = model.elements.filter((x) => x.sliceIndex === e.sliceIndex && x.allOfGroup === e.id);
    return group.length === parts.length && group.every((x, i) => normalizeName(x.name) === parts[i]);
  });
  if (!hit) return "";
  return (
    ` — line ${hit.line} declares ${parts.length} events joined by \`&\` (one command records all of them, from em 1.25.0); ` +
    `if "${name}" is ONE event, quote its name there: \`event "${name}"\``
  );
}

function baseFieldType(type: string | undefined): string {
  return (type ?? "").trim().replace(/\[\]$/, "").trim();
}

/** Two field types match for a path source (GH #383) when their base types (array markers
 *  stripped) are equal, compared case-insensitively like every other name/type in the model. */
function leafTypesMatch(leafType: string | undefined, fieldType: string | undefined): boolean {
  return normalizeName(baseFieldType(leafType)) === normalizeName(baseFieldType(fieldType));
}

/** Outcome of resolving a path source (GH #383) against a view's source events: the path
 *  resolved somewhere with a compatible leaf type (`ok`), resolved structurally on at least one
 *  event but never with a matching leaf type (`type-mismatch`, carrying the first mismatched
 *  leaf's declared type for the message), or never resolved at all (`not-found`). */
type PathResolution =
  | { status: "ok" }
  | { status: "type-mismatch"; leafType?: string }
  | { status: "not-found" };

/** Resolve a `derived from` source PATH (GH #383) — `values[].attributeValueId` — against a set
 *  of candidate source events. Each dotted segment names a field; a non-leaf segment must resolve
 *  to a declared `type` so the next segment has fields to match against. A segment's `[]` marker
 *  is ENFORCED, not cosmetic: a `[]`-marked segment must resolve to an array-typed field and an
 *  unmarked segment to a non-array one (for a non-leaf segment the declared type's arrayness; for
 *  the leaf the field's own `[]` suffix). EVERY candidate event is tried — the first on which the
 *  whole path resolves with a leaf type matching `fieldType` wins — so an event whose structure
 *  matches but whose leaf type doesn't never shadows a later event that matches outright. */
function resolveEventPath(
  path: string,
  fieldType: string | undefined,
  events: Element[],
  typesByName: Map<string, TypeDecl>,
): PathResolution {
  const segments = path.split(".").map((s) => {
    const t = s.trim();
    const array = t.endsWith("[]");
    return { name: array ? t.slice(0, -2).trim() : t, array };
  });
  let mismatchLeafType: string | undefined;
  let sawStructuralMatch = false;
  for (const evt of events) {
    let fields: Field[] | undefined = evt.fields;
    let leafType: string | undefined;
    let ok = true;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const f = (fields ?? []).find((x) => normalizeName(x.name) === normalizeName(seg.name));
      if (!f) {
        ok = false;
        break;
      }
      if (i === segments.length - 1) {
        if (((f.type ?? "").trim().endsWith("[]")) !== seg.array) {
          ok = false;
          break;
        }
        leafType = f.type;
      } else {
        const ref = resolveTypeRef(f.type, typesByName);
        if (!ref || ref.array !== seg.array) {
          ok = false;
          break;
        }
        fields = ref.typeDecl.fields;
      }
    }
    if (ok) {
      if (leafTypesMatch(leafType, fieldType)) return { status: "ok" };
      sawStructuralMatch = true;
      mismatchLeafType ??= leafType;
    }
  }
  return sawStructuralMatch
    ? { status: "type-mismatch", leafType: mismatchLeafType }
    : { status: "not-found" };
}

export function validate(model: NormalizedModel, grid: Grid, refs: RefsResult): Diagnostic[] {
  const diags: Diagnostic[] = [];
  const refOf = (id: string): string => refs.refById.get(id)!;

  // Grid collisions: two elements of the same band landed in one slice cell.
  for (const c of grid.collisions) {
    const bothEvents = c.dropped.kind === "event" && c.kept.kind === "event";
    pushDiag(diags, "grid-collision", {
      message:
        `"${c.dropped.name}" collides with "${c.kept.name}" in the same ` +
        `slice/lane (${c.rowKey}); split them into separate slices` +
        (bothEvents
          ? ` — or, if they are two outcomes of one command on one context, write \`event A | B @Context\`` +
            `; if the one command records both, write \`event A & B @Context\``
          : ""),
      line: c.dropped.line,
      refs: [refOf(c.dropped.id), refOf(c.kept.id)],
    });
  }

  const eventFieldReported = new Set<string>();

  for (const slice of model.slices) {
    const command = slice.elements.find((e) => e.kind === "command");
    const commands = slice.elements.filter((e) => e.kind === "command");
    const events = slice.elements.filter((e) => e.kind === "event");
    const views = slice.elements.filter((e) => e.kind === "view");
    const auto = slice.elements.find((e) => AUTOMATION_KINDS.has(e.kind));

    // An automation/translation triggers its command in the same slice — the reaction is
    // to a command what a `ui` is in the State Change pattern, just in the automation band
    // instead of a persona row. An explicit arrow to a command elsewhere also counts (see
    // the command-untriggered check below for the symmetric case); this is the other half
    // of that same completeness pair, checked in the block below alongside `event-unproduced`.

    // A `ui` only ever triggers a `command` (State Change) — no pattern has a `ui`
    // triggering a reaction. If one sits in a reaction's slice, with no read model in the
    // same slice, it renders with no outgoing edge at all: a floating box nothing points
    // at — true whether or not that slice already has the reaction's own command. But a
    // `view` in the same slice draws `view -> ui` regardless of whether an automation also
    // reads it (edges.ts) — that ui IS connected, so stay quiet.
    if (auto && views.length === 0) {
      for (const ui of slice.elements.filter((e) => e.kind === "ui")) {
        pushDiag(diags, "ui-shares-slice-with-automation", {
          message:
            `ui "${ui.name}" shares slice "${slice.name}" with ${auto.kind} "${auto.name}"; ` +
            `a \`ui\` only wires to a \`command\` a person issues and renders disconnected here` +
            ((auto.from ?? []).length > 0
              ? ` (and it sits between the ${auto.kind} and the row below it, so the ${auto.kind}'s ` +
                `inbound edge has to be routed around it)`
              : ``) +
            ` — move it to the slice that displays the read model, or drop it`,
          line: ui.line,
          refs: [refOf(ui.id), refOf(auto.id)],
        });
      }
    }

    // GH #278: `event A | B @Ctx` alternatives are the outcomes of ONE command's decision.
    if (!command) {
      const alt = events.find((e) => e.alternativeGroup !== undefined);
      if (alt) {
        pushDiag(diags, "alternative-events-no-command", {
          message:
            `alternative events ${events.filter((e) => e.alternativeGroup === alt.alternativeGroup).map((e) => `"${e.name}"`).join(" | ")} share no command in slice "${slice.name}"; ` +
            `alternatives are the possible outcomes of one command — add the command that records one of them`,
          line: alt.line,
          refs: events.filter((e) => e.alternativeGroup === alt.alternativeGroup).map((e) => refOf(e.id)),
        });
      }
    }

    // GH #596: `event A & B @Ctx` says one command records every one of them.
    if (!command) {
      const lead = events.find((e) => e.allOfGroup !== undefined);
      if (lead) {
        const group = events.filter((e) => e.allOfGroup === lead.allOfGroup);
        pushDiag(diags, "all-of-events-no-command", {
          message:
            `all-of events ${group.map((e) => `"${e.name}"`).join(" & ")} share no command in slice "${slice.name}"; ` +
            `\`&\` says one command records every one of them — add that command`,
          line: lead.line,
          refs: group.map((e) => refOf(e.id)),
        });
      }
    }

    // A command should record at least one event.
    if (command && events.length === 0) {
      pushDiag(diags, "both-ends-of-a-flow/command-no-event", {
        message: `command "${command.name}" produces no event in slice "${slice.name}"`,
        line: command.line,
        refs: [refOf(command.id)],
      });
    }

    // A read model must derive from at least one event.
    for (const view of views) {
      const hasFrom = (view.from ?? []).length > 0;
      // GH #597: a bare `view X again` says a later screen reads a view that is already fed. Its
      // sources are the union across the view's instances, so it is not a view with no source.
      const fedElsewhere = view.again === true && viewSourceNames(model, view).length > 0;
      if (!hasFrom && events.length === 0 && !fedElsewhere) {
        pushDiag(diags, "view-no-source", {
          message:
            `read model "${view.name}" has no source event ` +
            `(add \`from "Event"\` or place it in a slice with an event)`,
          line: view.line,
          refs: [refOf(view.id)],
        });
      }
      for (const src of view.from ?? []) {
        const bucket = model.byName.get(normalizeName(src));
        const evt = bucket?.find((e) => e.kind === "event");
        if (!evt) {
          // Same courtesy as the reaction check below: if the name exists as
          // another kind, say so rather than calling it unknown.
          const other = bucket?.[0];
          pushDiag(diags, "view-from-unresolved", {
            message: other
              ? `read model "${view.name}" references "${src}", which is a ${other.kind}, not an event — ` +
                `\`from\` on a view names the events it projects`
              : `read model "${view.name}" references unknown event "${src}"` + ampersandHint(model, src),
            line: view.line,
            refs: other ? [refOf(view.id), refOf(other.id)] : [refOf(view.id)],
          });
        } else if (
          isLaterOnTimeline(model, evt.sliceIndex, view.sliceIndex) &&
          // GH #279: any recording site of the logical event on or before the view suffices.
          !(bucket ?? []).some(
            (e) => e.kind === "event" && e.logicalId === evt.logicalId && !isLaterOnTimeline(model, e.sliceIndex, view.sliceIndex),
          )
        ) {
          pushDiag(diags, "view-from-future-event", {
            message:
              `time flows left to right: event "${evt.name}" (slice ${evt.sliceIndex + 1}) happens ` +
              `after read model "${view.name}" (slice ${view.sliceIndex + 1}); move this source to a ` +
              `later \`view ${view.name} again\` instance`,
            line: view.line,
            refs: [refOf(view.id), refOf(evt.id)],
          });
        }
      }

      // Fields completeness: every view field should trace to a field on some
      // instance of a source event — but only once both sides opt in by declaring
      // `{ fields }`: the view, and *every* source event. A partially-declared
      // source set can't prove a gap (the fieldless event may well provide the
      // field), so it stays silent rather than warning on legitimate fields.
      // A field marked `derived` (MIL-200) opts out of this check entirely — it's the
      // model's own record that the field is computed from which events have landed, not
      // copied from a single source event's payload.
      if (view.fields && view.fields.length > 0) {
        // Instances of a repeated read model are one logical view (MIL-286): its sources are
        // the union of `from` across the originating instance and every `again` instance.
        const fromNames = viewSourceNames(model, view);
        const sourceEvents: Element[] = [];
        for (const src of fromNames) {
          const bucket = model.byName.get(normalizeName(src)) ?? [];
          for (const e of bucket) if (e.kind === "event") sourceEvents.push(e);
        }
        const sourcesDeclareFields =
          sourceEvents.length > 0 && sourceEvents.every((e) => (e.fields ?? []).length > 0);
        if (sourcesDeclareFields) {
          const fieldUnion = new Set<string>();
          for (const e of sourceEvents) {
            for (const f of e.fields ?? []) fieldUnion.add(normalizeName(f.name));
          }
          const eventList = fromNames.map((n) => `"${n}"`).join(", ");
          for (const f of view.fields) {
            // GH #383: a plain view field carrying a PATH source is never silently exempt — the
            // declared path is resolved against the view's source events exactly like a
            // collection element field's: it must exist on an event and its leaf type must
            // match. Checked before the bare/traced `derived` exemption below (the path form
            // sets `derived` too, so order matters).
            if (f.derivedPath) {
              const pathRes = resolveEventPath(f.derivedPath, f.type, sourceEvents, model.typesByName);
              if (pathRes.status === "not-found") {
                pushDiag(diags, "fields-completeness/view-field-no-source", {
                  message:
                    `view "${view.name}" field "${f.name}" has no source for path ` +
                    `"${f.derivedPath}" in ${eventList}`,
                  line: view.line,
                  refs: [refOf(view.id), ...sourceEvents.map((e) => refOf(e.id))],
                });
              } else if (pathRes.status === "type-mismatch") {
                pushDiag(diags, "fields-completeness/view-field-no-source", {
                  message:
                    `view "${view.name}" field "${f.name}" path "${f.derivedPath}" resolves to ` +
                    `type "${pathRes.leafType ?? "(none)"}" but the field is typed ` +
                    `"${f.type ?? "(none)"}" in ${eventList}`,
                  line: view.line,
                  refs: [refOf(view.id), ...sourceEvents.map((e) => refOf(e.id))],
                });
              }
              continue;
            }
            // `derived` (bare or traced, MIL-200) marks a field as computed from which events
            // have landed rather than copied from a single source event's payload — exempt
            // from this check entirely, same posture as `assigned` below for event fields.
            if (f.derived) continue;
            if (!fieldUnion.has(normalizeName(f.name))) {
              pushDiag(diags, "fields-completeness/view-field-no-source", {
                message: `view "${view.name}" field "${f.name}" has no source in ${eventList}`,
                line: view.line,
                refs: [refOf(view.id), ...sourceEvents.map((e) => refOf(e.id))],
              });
            }
          }
        }

        // `derived from "Event A", "Event B"` (view fields only, MIL-200): the traced form
        // still checks something — every named event must resolve among the view's ACTUAL
        // sources, its `from` names across every instance, or (for a `from`-less view) the events in its own slice.
        // Independent of `sourcesDeclareFields` above: this checks event *names*, not field
        // completeness, so it applies whether or not the sources declare `{ fields }`.
        const actualSourceEvents = fromNames.length > 0 ? sourceEvents : events;
        const actualSourceNames = new Set(actualSourceEvents.map((e) => normalizeName(e.name)));
        for (const f of view.fields) {
          for (const name of f.derivedFrom ?? []) {
            if (!actualSourceNames.has(normalizeName(name))) {
              const actualList =
                actualSourceEvents.length > 0
                  ? actualSourceEvents.map((e) => `"${e.name}"`).join(", ")
                  : "(none)";
              pushDiag(diags, "derived-from-unresolved", {
                message:
                  `view "${view.name}" field "${f.name}" is derived from unknown event "${name}" — ` +
                  `its actual sources are ${actualList}`,
                line: view.line,
                refs: [refOf(view.id), ...actualSourceEvents.map((e) => refOf(e.id))],
              });
            }
          }
        }

        // Collection fields (GH #288): `values: AttributeValue[] derived from "E1", "E2"` embeds a
        // child entity in the view. The field itself is exempt (derived), but each field of the
        // element type must trace to a field on at least one NAMED child event. Only checked when
        // every resolvable named event declares `{ fields }` (a fieldless one may be the provider),
        // and unresolved names are left to `derived-from-unresolved` above.
        for (const f of view.fields) {
          if (!f.derived || !f.derivedFrom || f.derivedFrom.length === 0) continue;
          const resolved = resolveTypeRef(f.type, model.typesByName);
          if (!resolved || !resolved.array) continue;
          const named: Element[] = [];
          for (const name of f.derivedFrom) {
            const evt = (model.byName.get(normalizeName(name)) ?? []).find((e) => e.kind === "event");
            if (evt) named.push(evt);
          }
          if (named.length === 0 || !named.every((e) => (e.fields ?? []).length > 0)) continue;
          const union = new Set<string>();
          for (const e of named) {
            for (const ef of e.fields ?? []) {
              union.add(normalizeName(ef.name));
              // GH #345: resolve ONE level through the declared element type of an array field
              // on the event (`optionValues: VariantOptionValue[]`): that type's fields count too.
              const nested = resolveTypeRef(ef.type, model.typesByName);
              if (nested?.array) for (const nf of nested.typeDecl.fields) union.add(normalizeName(nf.name));
            }
          }
          const list = named.map((e) => `"${e.name}"`).join(", ");
          for (const tf of resolved.typeDecl.fields) {
            // GH #383: an element field may declare its source by PATH into a named source event
            // (`attributeValueIds: string[] derived from values[].attributeValueId`) when the
            // event renamed or flattened the field, so same-name tracing can't reach it. The path
            // must resolve against at least one named event — EVERY named event is tried — and
            // its leaf field's type must match this element field's type (both array markers
            // stripped). Checked before the bare `derived` branch: the path form sets `derived` too.
            if (tf.derivedPath) {
              const pathRes = resolveEventPath(tf.derivedPath, tf.type, named, model.typesByName);
              if (pathRes.status === "not-found") {
                pushDiag(diags, "fields-completeness/view-field-no-source", {
                  message:
                    `view "${view.name}" collection field "${f.name}" (${f.type}) element field ` +
                    `"${tf.name}" of type "${resolved.typeDecl.name}" has no source for path ` +
                    `"${tf.derivedPath}" in ${list}`,
                  line: view.line,
                  refs: [refOf(view.id), ...named.map((e) => refOf(e.id))],
                });
              } else if (pathRes.status === "type-mismatch") {
                pushDiag(diags, "fields-completeness/view-field-no-source", {
                  message:
                    `view "${view.name}" collection field "${f.name}" (${f.type}) element field ` +
                    `"${tf.name}" of type "${resolved.typeDecl.name}" path "${tf.derivedPath}" resolves ` +
                    `to type "${pathRes.leafType ?? "(none)"}" but the field is typed "${tf.type ?? "(none)"}" in ${list}`,
                  line: view.line,
                  refs: [refOf(view.id), ...named.map((e) => refOf(e.id))],
                });
              }
              continue;
            }
            // GH #382: an element field marked `derived` is computed by the projection (e.g. an
            // audit stamp from event metadata), not copied from an event payload — exempt, like
            // a top-level derived field. A traced `derived from` still has its names checked.
            if (tf.derived) {
              for (const name of tf.derivedFrom ?? []) {
                if (actualSourceNames.has(normalizeName(name))) continue;
                const actualList =
                  actualSourceEvents.length > 0
                    ? actualSourceEvents.map((e) => `"${e.name}"`).join(", ")
                    : "(none)";
                pushDiag(diags, "derived-from-unresolved", {
                  message:
                    `view "${view.name}" collection field "${f.name}" (${f.type}) element field ` +
                    `"${tf.name}" of type "${resolved.typeDecl.name}" is derived from unknown event ` +
                    `"${name}" — its actual sources are ${actualList}`,
                  line: view.line,
                  refs: [refOf(view.id), ...actualSourceEvents.map((e) => refOf(e.id))],
                });
              }
              continue;
            }
            if (union.has(normalizeName(tf.name))) continue;
            pushDiag(diags, "fields-completeness/view-field-no-source", {
              message:
                `view "${view.name}" collection field "${f.name}" (${f.type}) element field ` +
                `"${tf.name}" of type "${resolved.typeDecl.name}" has no source in ${list}`,
              line: view.line,
              refs: [refOf(view.id), ...named.map((e) => refOf(e.id))],
            });
          }
        }
      }
    }

    // Fields completeness (GH #344): every event field should trace to a field on one of the
    // commands that RECORD the event — the union across every slice the event appears in
    // (a bare repeat inherits the first definition's fields, and its own slice's command may
    // provide only a subset; the other recording command provides the rest). Still silent
    // until the event declares `{ fields }` and *every* recording command does too — a
    // fieldless command may be the field's provider. A field marked `assigned` (MIL-148)
    // opts out entirely. A field no recording command provides stays a warning, reported once
    // per event (at its first instance in a slice with a command), not once per repeat.
    if (commands.length > 0) {
      for (const evt of events) {
        if (!evt.fields || evt.fields.length === 0) continue;
        const recording = recordingCommandsOf(model, evt.logicalId);
        if (!recording.every((c) => (c.fields ?? []).length > 0)) continue;
        const commandFieldUnion = new Set<string>();
        for (const c of recording) {
          for (const f of c.fields ?? []) commandFieldUnion.add(normalizeName(f.name));
        }
        const cmdList = recording.map((c) => `"${c.name}"`).join(", ");
        const byCommands = recording.length === 1 ? `command ${cmdList}` : `any of commands ${cmdList}`;
        for (const f of evt.fields) {
          // `assigned` fields (MIL-148) are system-assigned — set by the server/handler,
          // never supplied by the triggering command — so they never trace to a command
          // field and never warn here. They stay fully visible to the view<->event check
          // above, which is a separate loop this one doesn't touch.
          if (f.assigned) continue;
          if (commandFieldUnion.has(normalizeName(f.name))) continue;
          const key = `${evt.logicalId}\u0000${normalizeName(f.name)}`;
          if (eventFieldReported.has(key)) continue;
          eventFieldReported.add(key);
          pushDiag(diags, "fields-completeness/event-field-no-source", {
            message: `event "${evt.name}" field "${f.name}" not provided by ${byCommands}`,
            line: evt.line,
            refs: [refOf(evt.id), ...recording.map((c) => refOf(c.id))],
          });
        }
      }
    }
  }

  // Automation/translation consumes a read model via `from` — and must read one that
  // already exists on the timeline (forward-only).
  for (const el of model.elements) {
    if (!AUTOMATION_KINDS.has(el.kind)) continue;
    for (const src of el.from ?? []) {
      const bucket = model.byName.get(normalizeName(src));
      const views = bucket?.filter((e) => e.kind === "view") ?? [];
      if (views.length === 0) {
        // A name that exists but as the wrong kind reads like a typo without
        // saying so — call out the kind mismatch and the fix (project the
        // event into a view) instead of claiming the name is unknown.
        const asEvent = bucket?.find((e) => e.kind === "event");
        pushDiag(diags, "reaction-from-unresolved", {
          message: asEvent
            ? `${el.kind} "${el.name}" references "${src}", which is an event, not a read model — ` +
              `reactions watch read models; project the event into a view first ` +
              `(\`view <Pending Work> from "${src}"\`) and reference that view`
            : `${el.kind} "${el.name}" references unknown read model "${src}"`,
          line: el.line,
          refs: asEvent ? [refOf(el.id), refOf(asEvent.id)] : [refOf(el.id)],
        });
      } else if (!views.some((v) => !isLaterOnTimeline(model, v.sliceIndex, el.sliceIndex))) {
        pushDiag(diags, "reaction-from-future-view", {
          message:
            `time flows left to right: ${el.kind} "${el.name}" (slice ${el.sliceIndex + 1}) reads ` +
            `"${src}" before any instance of it exists; declare the view in or before that slice`,
          line: el.line,
          refs: [refOf(el.id)],
        });
      }
    }
  }

  // `loops-to "View"` (event only, MIL-199): a later fact re-feeding an earlier read model —
  // the one loop-back device forward-only `from`/`arrow` can't express. The target must
  // resolve to a `view` instance strictly EARLIER on the timeline; same-slice-or-later is
  // what `from` on a later `view … again` instance is for.
  for (const el of model.elements) {
    if (el.kind !== "event") continue;
    for (const name of el.loopsTo ?? []) {
      const bucket = model.byName.get(normalizeName(name));
      const views = bucket?.filter((e) => e.kind === "view") ?? [];
      if (views.length === 0) {
        // Same courtesy as the reaction/view `from` checks above: a name that exists but as
        // the wrong kind reads like a typo without saying so.
        const other = bucket?.[0];
        pushDiag(diags, "loops-to-unresolved", {
          message: other
            ? `event "${el.name}" loops-to "${name}", which is a ${other.kind}, not a read model — ` +
              `\`loops-to\` names the view this event re-feeds`
            : `event "${el.name}" loops-to unknown read model "${name}"`,
          line: el.line,
          refs: other ? [refOf(el.id), refOf(other.id)] : [refOf(el.id)],
        });
        continue;
      }
      const target = resolveLoopsToTarget(model, el, name);
      if (!target) {
        const nearest = views
          .filter((v) => !isEarlierOnTimeline(model, v.sliceIndex, el.sliceIndex))
          .sort((a, b) => a.sliceIndex - b.sliceIndex)[0];
        pushDiag(diags, "loops-to-forward", {
          message:
            `time flows left to right: event "${el.name}" (slice ${el.sliceIndex + 1}) loops-to ` +
            `"${name}" (slice ${nearest.sliceIndex + 1}), which is not earlier on the timeline — ` +
            `that's what \`from\` on a later \`view ${name} again\` instance is for`,
          line: el.line,
          refs: [refOf(el.id), refOf(nearest.id)],
        });
      }
    }
  }

  // A \`view X again\` instance needs an earlier declaration to continue.
  for (const el of model.elements) {
    if (el.kind === "view" && el.again && el.logicalId === el.id) {
      pushDiag(diags, "view-again-without-earlier", {
        message:
          `view "${el.name}" is marked \`again\` but has no earlier declaration; ` +
          `declare it plainly the first time it appears`,
        line: el.line,
        refs: [refOf(el.id)],
      });
    }
  }

  // Something must trigger every command. Information enters the system through a command, and
  // a command enters through a person on a screen or a reaction acting for them — one with
  // neither is a write nobody can start, the input-side mirror of an event nobody reads.
  for (const slice of model.slices) {
    for (const cmd of slice.elements.filter((e) => e.kind === "command")) {
      if (slice.elements.some((e) => e.kind === "ui")) continue; // State Change: ui -> command
      // Automation/Translation: the reaction triggers the command in this same slice.
      if (slice.elements.some((e) => AUTOMATION_KINDS.has(e.kind))) continue;
      const arrowed = model.arrows.some((a) => {
        const from = a.fromId ? model.byId.get(a.fromId) : undefined;
        return a.toId === cmd.id && !!from && (from.kind === "ui" || AUTOMATION_KINDS.has(from.kind));
      });
      if (arrowed) continue;
      pushDiag(diags, "both-ends-of-a-flow/command-untriggered", {
        message:
          `command "${cmd.name}" has nothing that triggers it; add the screen it is issued ` +
          `from (a \`ui\` in this slice) or the reaction that issues it (also in this slice)`,
        line: cmd.line,
        refs: [refOf(cmd.id)],
      });
    }
  }

  // The mirror case: a reaction that triggers no command. A processor/translation never
  // records an event itself (isLegalFlow allows no other producer downstream of a reaction
  // but a command) — one with no command in its slice and no explicit arrow to one is a
  // decision the system never acts on.
  for (const slice of model.slices) {
    for (const auto of slice.elements.filter((e) => AUTOMATION_KINDS.has(e.kind))) {
      if (slice.elements.some((e) => e.kind === "command")) continue;
      const arrowed = model.arrows.some((a) => {
        const to = a.toId ? model.byId.get(a.toId) : undefined;
        return a.fromId === auto.id && to?.kind === "command";
      });
      if (arrowed) continue;
      pushDiag(diags, "both-ends-of-a-flow/reaction-no-command", {
        message:
          `${auto.kind} "${auto.name}" triggers no command; add the command it issues ` +
          `(in this slice) or an explicit arrow to one`,
        line: auto.line,
        refs: [refOf(auto.id)],
      });
    }
  }

  // Something must produce every event. An event is only ever recorded by a command
  // (isLegalFlow allows no other producer) — one with no command in its slice and no
  // explicit arrow from one is a fact on the timeline with no traceable cause, the
  // record-side mirror of a command nothing triggers.
  for (const slice of model.slices) {
    if (slice.elements.some((e) => e.kind === "command")) continue;
    for (const evt of slice.elements.filter((e) => e.kind === "event")) {
      const arrowed = model.arrows.some((a) => {
        const from = a.fromId ? model.byId.get(a.fromId) : undefined;
        return a.toId === evt.id && from?.kind === "command";
      });
      if (arrowed) continue;
      pushDiag(diags, "both-ends-of-a-flow/event-unproduced", {
        message:
          `event "${evt.name}" has no producing command; add the command that records it ` +
          `(in this slice) or an explicit arrow from one`,
        line: evt.line,
        refs: [refOf(evt.id)],
      });
    }
  }

  // Every screen needs something behind it: a read model to display (State View,
  // view -> ui) or a command to issue (State Change, ui -> command). A `ui` with neither
  // is a screen modeled with nothing driving it — commonly a GET endpoint quietly dropped
  // during extraction because it doesn't fit the "each endpoint is a command" framing.
  // The reaction-slice case (a `ui` misplaced in an automation's slice with no read model)
  // already gets its own, more specific diagnostic above — skip it here to avoid a
  // duplicate warning for the same root cause.
  for (const slice of model.slices) {
    const autoInSlice = slice.elements.find((e) => AUTOMATION_KINDS.has(e.kind));
    const hasViewInSlice = slice.elements.some((e) => e.kind === "view");
    const hasCommandInSlice = slice.elements.some((e) => e.kind === "command");
    if (autoInSlice && !hasViewInSlice) continue;
    for (const ui of slice.elements.filter((e) => e.kind === "ui")) {
      if (hasViewInSlice || hasCommandInSlice) continue;
      const viewArrow = model.arrows.some((a) => {
        const from = a.fromId ? model.byId.get(a.fromId) : undefined;
        return a.toId === ui.id && from?.kind === "view";
      });
      const commandArrow = model.arrows.some((a) => {
        const to = a.toId ? model.byId.get(a.toId) : undefined;
        return a.fromId === ui.id && to?.kind === "command";
      });
      if (viewArrow || commandArrow) continue;
      pushDiag(diags, "both-ends-of-a-flow/ui-unbacked", {
        message:
          `ui "${ui.name}" has no read model backing it and issues no command; add a ` +
          `\`view\` it displays (event -> read model -> ui) or the command it triggers ` +
          `(ui -> command), or reconsider this screen`,
        line: ui.line,
        refs: [refOf(ui.id)],
      });
    }
  }

  // Every read model must be consumed. A view nothing displays or watches is the output-side
  // half-slice: information projected out of the system and then dropped on the floor. A
  // complete State View is event -> read model -> ui (or -> reaction, the Automation pattern).
  // `computeViewReaders` (below `validate()`) does the actual per-instance walk — shared with
  // MIL-215's `publicViewsWithoutInModelReader`, which needs the identical "does anything in
  // this model read this view instance" signal for `public` instances, just as an audit
  // annotation instead of a diagnostic.
  const { readByArrowOrFrom: consumedViews, slicesWithReader } = computeViewReaders(model);
  for (const [sliceIdx, slice] of model.slices.entries()) {
    if (slicesWithReader.has(sliceIdx)) continue;
    for (const view of slice.elements.filter((e) => e.kind === "view")) {
      if (consumedViews.has(view.id)) continue;
      // A `public` view is a published read API/webhook — its consumer is outside this
      // model, possibly outside this system entirely, so there's nothing local to point to.
      if (view.public) continue;
      pushDiag(diags, "both-ends-of-a-flow/view-unconsumed", {
        message:
          `read model "${view.name}" has no consumer; add the screen that displays it ` +
          `(a \`ui\` in this slice) or the reaction that watches it — or drop this instance`,
        line: view.line,
        refs: [refOf(view.id)],
      });
    }
  }

  // Every event must be read by something. Recording an event nothing projects is a write
  // with no reader — the mirror of a command that records no event, and a warning for the
  // same reason: a model in progress legitimately has a write slice whose read slice hasn't
  // been added yet, and errors block rendering (which would break `em watch` mid-session).
  const readEvents = new Set<string>();
  for (const el of model.elements) {
    if (el.kind !== "view") continue;
    const from = el.from ?? [];
    // A view with no `from` reads the events in its own slice (same rule the renderer uses).
    if (from.length) for (const name of from) readEvents.add(normalizeName(name));
    else
      for (const e of model.slices[el.sliceIndex]?.elements ?? []) {
        if (e.kind === "event") readEvents.add(normalizeName(e.name));
      }
  }
  for (const a of model.arrows) {
    const from = a.fromId ? model.byId.get(a.fromId) : undefined;
    const to = a.toId ? model.byId.get(a.toId) : undefined;
    if (from?.kind === "event" && to?.kind === "view") readEvents.add(normalizeName(from.name));
  }
  // A resolved `loops-to "View"` (MIL-199) counts as consumption too — the event re-feeds an
  // earlier read model instead of a new one, but it's still read by something. An unresolved
  // or forward target (already flagged above by its own rule) does not credit the event here;
  // it stays reported as unread on top of its loops-to diagnostic rather than silently passing.
  for (const el of model.elements) {
    if (el.kind !== "event") continue;
    for (const name of el.loopsTo ?? []) {
      if (resolveLoopsToTarget(model, el, name)) readEvents.add(normalizeName(el.name));
    }
  }
  for (const el of model.elements) {
    if (el.kind !== "event") continue;
    if (readEvents.has(normalizeName(el.name)) && !isSharedEventSite(model, el)) continue;
    // A `public` event is part of the published integration surface — its reader is
    // outside this model, possibly outside this system entirely, so there's nothing local
    // to project it into.
    if (el.public) continue;
    if (isSharedEventSite(model, el) && readEvents.has(normalizeName(el.name))) {
      // GH #279: every recording site of a shared event needs a reader at or after it.
      if (sharedSiteHasReader(model, el)) continue;
      const slice = model.slices[el.sliceIndex];
      pushDiag(diags, "both-ends-of-a-flow/event-unread", {
        message:
          `this recording of "${el.name}" (slice "${slice?.name ?? el.sliceIndex + 1}") has no reader after it; ` +
          `add \`view V again from "${el.name}"\` after it`,
        line: el.line,
        refs: [refOf(el.id)],
      });
      continue;
    }
    pushDiag(diags, "both-ends-of-a-flow/event-unread", {
      message:
        `event "${el.name}" is not read by any read model; project it into a view ` +
        `(\`view X from "${el.name}"\`), or reconsider recording it`,
      line: el.line,
      refs: [refOf(el.id)],
    });
  }

  // Explicit arrow endpoints must resolve — and point forward.
  for (const a of model.arrows) {
    if (a.fromId && a.toId) {
      const fromEl = model.byId.get(a.fromId);
      const toEl = model.byId.get(a.toId);
      if (fromEl && toEl && isEarlierOnTimeline(model, toEl.sliceIndex, fromEl.sliceIndex)) {
        pushDiag(diags, "arrow-backward", {
          message:
            `time flows left to right: arrow "${a.from}" -> "${a.to}" points backward ` +
            `(slice ${fromEl.sliceIndex + 1} -> ${toEl.sliceIndex + 1}); restructure so the target comes later`,
          line: a.line,
          refs: [refOf(fromEl.id), refOf(toEl.id)],
        });
      }
      // Inferred edges are legal by construction; a hand-written arrow is the one way an
      // illegal connection can enter a model, so check the kind pair against the patterns.
      if (fromEl && toEl && !isLegalFlow(fromEl.kind, toEl.kind)) {
        pushDiag(diags, "connection-legality/illegal-pair", {
          message:
            `arrow "${a.from}" -> "${a.to}" connects ${withArticle(fromEl.kind)} directly to ` +
            `${withArticle(toEl.kind)}: ${flowGuidance(fromEl.kind, toEl.kind)}`,
          line: a.line,
          refs: [refOf(fromEl.id), refOf(toEl.id)],
        });
      }
    }
    if (!a.fromId)
      pushDiag(diags, "arrow-unresolved-source", {
        message: `arrow source "${a.from}" does not match any element` + ampersandHint(model, a.from),
        line: a.line,
        ...(a.toId ? { refs: [refOf(a.toId)] } : {}),
      });
    if (!a.toId)
      pushDiag(diags, "arrow-unresolved-target", {
        message: `arrow target "${a.to}" does not match any element` + ampersandHint(model, a.to),
        line: a.line,
        ...(a.fromId ? { refs: [refOf(a.fromId)] } : {}),
      });
  }

  // Storylines (GH #277). Advisory grouping, plus the `after "<storyline>"` clause that composes
  // the timeline (model/storylines.ts) — whose misuse (unknown/cyclic reference, or a reference
  // that would draw right-to-left in the full-model render) is an error.
  const storylines = model.storylines ?? [];
  if (storylines.length > 0) {
    for (const slice of model.slices) {
      if (slice.storyline !== undefined) continue;
      pushDiag(diags, "slice-outside-storyline", {
        message:
          `slice "${slice.name}" belongs to no storyline, but this model declares ` +
          `${storylines.length} (${storylines.map((s) => `"${s.name}"`).join(", ")}); move it inside one`,
        line: slice.line,
        refs: [refs.sliceKeys[slice.index]],
      });
    }
    for (const st of storylines) {
      if (st.after === undefined) continue;
      const target = findStoryline(model, st.after);
      if (!target) {
        pushDiag(diags, "storyline-after-unknown", {
          message: `storyline "${st.name}" is declared \`after\` unknown storyline "${st.after}"`,
          line: st.line,
        });
        continue;
      }
      // A cycle (including `after` itself) leaves the storyline with no usable chain.
      let cur: typeof st | undefined = target;
      const seen = new Set<typeof st>();
      let cyclic = target === st;
      while (!cyclic && cur && cur.after !== undefined && !seen.has(cur)) {
        seen.add(cur);
        cur = findStoryline(model, cur.after);
        if (cur === st) cyclic = true;
      }
      if (cyclic) {
        pushDiag(diags, "storyline-after-cycle", {
          message:
            `storyline "${st.name}" is declared \`after\` "${st.after}", which (transitively) comes after ` +
            `"${st.name}" — a story cannot follow itself; remove one \`after\` clause`,
          line: st.line,
        });
      }
    }
    // The composed timeline may read a flow forward that the full-model render (file order)
    // draws right-to-left; that is an error, never a special render.
    for (const edge of semanticEdges(model)) {
      if (edge.source === "loops-to") continue;
      const from = model.byId.get(edge.from);
      const to = model.byId.get(edge.to);
      if (!from || !to || from.sliceIndex === to.sliceIndex) continue;
      if (!composedButRenderedBackward(model, from.sliceIndex, to.sliceIndex)) continue;
      const fromStory = model.slices[from.sliceIndex].storyline;
      const toStory = model.slices[to.sliceIndex].storyline;
      const toAfter = findStoryline(model, toStory ?? "")?.after;
      const fromSlice = model.slices[from.sliceIndex].name;
      pushDiag(diags, "storyline-after-out-of-order", {
        message:
          `time flows left to right: "${from.name}" (slice "${fromSlice}", storyline "${fromStory}") feeds ` +
          `"${to.name}" (slice "${model.slices[to.sliceIndex].name}", storyline "${toStory}"), but ` +
          (toAfter !== undefined ? `\`after "${toAfter}"\` ` : "the storyline's `after` clause ") +
          `places "${toStory}" later on the composed timeline than slice "${fromSlice}", while the file declares it above, ` +
          `so the full-model render would draw this arrow right-to-left; move this storyline block below slice "${fromSlice}"`,
        line: to.line,
        refs: [refOf(from.id), refOf(to.id)],
      });
    }
  }

  // Advisory shape lints (GH #292): outcome-split reactions, retry slices.
  shapeDiagnostics(model, refs, diags);

  // Open issues (`issue "text"`) are always surfaced as a warning — the red-note
  // device for a question that hasn't been resolved yet.
  for (const el of model.elements) {
    if (el.issue) {
      pushDiag(diags, "open-issue", {
        message: `open issue on "${el.name}": ${el.issue}`,
        line: el.line,
        refs: [refOf(el.id)],
      });
    }
  }

  // `divergence "text"` deliberately raises NO diagnostic — unlike `issue`, it records a
  // deviation that's already been reasoned about and accepted, not an open question. The
  // entire point of the annotation is that it stops re-firing as a warning (or as conform-loop
  // drift) on every run; a warning here would defeat that. Use `em validate --list-divergences`
  // to audit them on demand instead.

  // Two translations sharing a name but reading from different producers is a naming
  // collision waiting to confuse a reader — the timeline shows the same name twice for two
  // unrelated external messages. Unlike the general ambiguous-name check below, this fires
  // unconditionally (not gated on `isReferenced`): a translation is itself a producer, not
  // typically something else's `from` target, so the confusion is in reading the model, not
  // in resolving a reference.
  const translationsByName = new Map<string, Element[]>();
  for (const el of model.elements) {
    if (el.kind !== "translation") continue;
    const key = normalizeName(el.name);
    const bucket = translationsByName.get(key);
    if (bucket) bucket.push(el);
    else translationsByName.set(key, [el]);
  }
  for (const group of translationsByName.values()) {
    if (group.length < 2) continue;
    const producerSets = group.map((t) => new Set((t.from ?? []).map(normalizeName)));
    const first = producerSets[0];
    const allSameProducers = producerSets.every(
      (s) => s.size === first.size && [...s].every((v) => first.has(v)),
    );
    if (allSameProducers) continue; // same producers, just repeated for clarity — not a collision
    pushDiag(diags, "translation-name-collision", {
      message:
        `translation "${group[0].name}" is defined ${group.length} times with different ` +
        `producers (${group.map((t) => `"${(t.from ?? []).join(", ") || "none"}"`).join(" vs ")}); ` +
        `use a distinct name per producer to avoid confusion`,
      line: group[0].line,
      refs: group.map((t) => refOf(t.id)),
    });
  }

  // Event tag metadata (MIL-66): identity (inline field `tag`), composite (`tag X from a, b`),
  // and external (`tag X external "..."`) tag keys. Only ever populated on events (`tag`
  // clauses are a parse error on any other kind), so no kind filter is needed to make either
  // loop below a no-op elsewhere.
  for (const el of model.elements) {
    // A composite tag's field list must name fields that actually exist on the event — checked
    // against `el.tags` directly (not the merged `collectTags` view) since only composite
    // clauses carry a field list to validate, and each needs its own `line` for the diagnostic.
    const fieldNames = new Set((el.fields ?? []).map((f) => normalizeName(f.name)));
    for (const t of el.tags ?? []) {
      if (t.kind !== "composite") continue;
      for (const fname of t.fields ?? []) {
        if (fieldNames.has(normalizeName(fname))) continue;
        pushDiag(diags, "tag-composite-unknown-field", {
          message:
            `event "${el.name}" tag "${t.key}" names field "${fname}", which isn't declared ` +
            `on this event`,
          line: t.line,
          refs: [refOf(el.id)],
        });
      }
    }

    // Duplicate tag key — inline identity keys and element-level (composite/external) keys
    // counted together, since they all share one namespace on the event.
    const tags = collectTags(el);
    if (tags.length === 0) continue;
    const keyCounts = new Map<string, { display: string; count: number }>();
    for (const t of tags) {
      const k = normalizeName(t.key);
      const entry = keyCounts.get(k);
      if (entry) entry.count++;
      else keyCounts.set(k, { display: t.key, count: 1 });
    }
    for (const { display, count } of keyCounts.values()) {
      if (count <= 1) continue;
      // Anchor to the offending clause's own line, like `tag-composite-unknown-field` does,
      // rather than the event's header line — look up the LAST element-level `tag` clause
      // (`el.tags`, which carries a `line`) whose key normalizes to this duplicate, falling
      // back to `el.line` when every occurrence is an inline field `tag` instead (fields carry
      // no line of their own).
      const normalizedKey = normalizeName(display);
      const lastClause = [...(el.tags ?? [])].reverse().find((t) => normalizeName(t.key) === normalizedKey);
      pushDiag(diags, "tag-duplicate-key", {
        message: `event "${el.name}" declares tag key "${display}" ${count} times; tag keys must be unique per event`,
        line: lastClause?.line ?? el.line,
        refs: [refOf(el.id)],
      });
    }
  }

  // GH #279: a logical event recorded at several sites must agree on its declaration. Later
  // sites with no fields / tags / `public` inherited the first's (model.ts); one that declares
  // a different one is an error.
  const tagSig = (t?: { key: string; kind: string; fields?: string[]; description?: string }[]) =>
    JSON.stringify((t ?? []).map((x) => [x.key, x.kind, x.fields ?? null, x.description ?? null]));
  for (const el of model.elements) {
    if (el.kind !== "event" || el.logicalId === el.id) continue;
    const first = model.byId.get(el.logicalId);
    if (!first) continue;
    const differs: string[] = [];
    if (el.fields !== first.fields && JSON.stringify(el.fields ?? []) !== JSON.stringify(first.fields ?? []))
      differs.push("different fields");
    if (el.tags !== first.tags && tagSig(el.tags) !== tagSig(first.tags)) differs.push("different tags");
    if ((el.public === true) !== (first.public === true)) differs.push("a different public marker");
    if (differs.length === 0) continue;
    pushDiag(diags, "shared-event-field-mismatch", {
      message:
        `event "${el.name}" is recorded again in slice ${el.sliceIndex + 1} with ${differs.join(" and ")} ` +
        `than its first declaration (slice ${first.sliceIndex + 1}); repeat the event bare ` +
        `to inherit its fields, tags and public, or make them identical`,
      line: el.line,
      refs: [refOf(el.id), refOf(first.id)],
    });
  }

  // GH #278: one command repeated across slices — a column per outcome. Continuation slices
  // (every non-`ui` element an `again` view) declare no command, so none can contribute here.
  const commandSlices = new Map<string, Element[]>();
  for (const el of model.elements) {
    if (el.kind !== "command") continue;
    const k = normalizeName(el.name);
    const bucket = commandSlices.get(k);
    if (bucket) bucket.push(el);
    else commandSlices.set(k, [el]);
  }
  for (const els of commandSlices.values()) {
    const slices = [...new Set(els.map((e) => e.sliceIndex))];
    if (slices.length < 2) continue;
    pushDiag(diags, "command-repeated-across-slices", {
      message:
        `command "${els[0].name}" is declared in ${slices.length} slices (${slices.map((i) => `"${model.slices[i].name}"`).join(", ")}); ` +
        `one command with several possible outcomes is ONE slice — record them as ` +
        `\`event A | B @Context\` alternatives instead of one column per event`,
      line: els[1].line,
      refs: els.map((e) => refOf(e.id)),
    });
  }

  // Ambiguous names (used by arrows / view sources) get a heads-up.
  for (const [key, els] of model.byName) {
    // Later \`again\` instances of a view are the SAME logical read model reappearing on the
    // timeline — deliberate, not an ambiguity. Only warn when a duplicate is NOT an instance.
    // Likewise an event recorded again in the same context is one logical event (GH #279), so
    // only a same-name event in a DIFFERENT context (or a non-event) counts as a collision.
    const nonInstances = els.filter(
      (e, i) => i === 0 || !((e.kind === "view" && e.again) || (e.kind === "event" && e.logicalId !== e.id)),
    );
    if (nonInstances.length > 1 && isReferenced(model, key)) {
      pushDiag(diags, "duplicate-name", {
        message:
          `name "${els[0].name}" is defined ${nonInstances.length} times; ` +
          `references resolve to the first occurrence`,
        line: els[0].line,
        refs: nonInstances.map((e) => refOf(e.id)),
      });
    }
  }

  // MIL-235: public element names unique per kind. A consumer's contract ref
  // (`consumes <modelKey>:<kind>.<slug>`) carries no slice segment, so it is only unambiguous
  // when no two public elements of one kind slug alike. Compared by `kebabSlug` — the exact
  // slug the ref spells — which also catches names that differ only in case/punctuation. A
  // `view … again` instance is the same logical read model as its origin, never a second name.
  const publicBySlug = new Map<string, Element[]>();
  for (const el of model.elements) {
    if (el.public !== true || el.logicalId !== el.id) continue;
    const key = `${el.kind}.${kebabSlug(el.name)}`;
    const bucket = publicBySlug.get(key);
    if (bucket) bucket.push(el);
    else publicBySlug.set(key, [el]);
  }
  for (const [key, els] of publicBySlug) {
    if (els.length < 2) continue;
    pushDiag(diags, "public-name-not-unique", {
      message:
        `${els.length} public ${els[0].kind}s share the contract name "${key}" (${els.map((e) => `"${e.name}" line ${e.line}`).join(", ")}) ` +
        `— a consumer's \`consumes <model>:${key}\` could not tell them apart; rename one or drop \`public\` from it`,
      line: els[1].line,
      refs: els.map((e) => refOf(e.id)),
    });
  }

  // MIL-234: every `owner` entry on the header must be a CODEOWNERS handle (a GitHub user, an
  // `@org/team`, or an email) — otherwise `em system codeowners` has nothing to route review
  // to. A warning: the MIL-235 manifest migration writes free text here and 1.13 estates validate
  // clean. No line: the header's line is not carried on the model.
  for (const owner of model.owner ?? []) {
    if (isOwnerHandle(owner)) continue;
    pushDiag(diags, "owner-not-a-handle", {
      message:
        `model owner "${owner}" is not a CODEOWNERS handle — use a GitHub user or team ("@alice", "@org/team") ` +
        `or an email address ("name@example.com") so \`em system codeowners\` can route review to it`,
    });
  }

  // Duplicate `type` names always warn, unconditionally — unlike the element check above,
  // there's no legitimate unreferenced-duplicate case for a named type: any field anywhere
  // that resolves that name is ambiguous about which declaration it means, whether or not
  // anything happens to reference it *today*.
  const typesByNormalizedName = new Map<string, TypeDecl[]>();
  for (const t of model.types) {
    const key = normalizeName(t.name);
    const bucket = typesByNormalizedName.get(key);
    if (bucket) bucket.push(t);
    else typesByNormalizedName.set(key, [t]);
  }
  for (const decls of typesByNormalizedName.values()) {
    if (decls.length > 1) {
      pushDiag(diags, "duplicate-type-name", {
        message: `type "${decls[0].name}" is defined ${decls.length} times; references resolve to the first occurrence`,
        line: decls[0].line,
        refs: decls.map((t) => refs.refByTypeId.get(t.id)!),
      });
    }
  }

  // GH #477: `scalar Name: base` declarations — unlike a duplicate `type` name (a warning,
  // first-wins), these three are errors in the house style: a scalar is a wire-identity
  // declaration, so getting it wrong is a contract defect, not a cosmetic duplicate.
  const scalarsByNormalizedName = new Map<string, ScalarDecl[]>();
  for (const s of model.scalars) {
    const key = normalizeName(s.name);
    const bucket = scalarsByNormalizedName.get(key);
    if (bucket) bucket.push(s);
    else scalarsByNormalizedName.set(key, [s]);
  }
  for (const decls of scalarsByNormalizedName.values()) {
    if (decls.length > 1) {
      pushDiag(diags, "scalar-duplicate-name", {
        message: `scalar "${decls[0].name}" is declared ${decls.length} times (lines ${decls.map((d) => d.line).join(", ")}) — declare it once`,
        line: decls[0].line,
        refs: decls.map((s) => refs.refByScalarId.get(s.id)!),
      });
    }
  }
  for (const s of model.scalars) {
    const base = normalizeName(s.base);
    if (!Object.prototype.hasOwnProperty.call(PUBLIC_SCALAR_TYPES, base)) {
      pushDiag(diags, "scalar-unknown-base", {
        message:
          `scalar "${s.name}" names base "${s.base}", which is not a public scalar table entry — ` +
          `use ${PUBLIC_TYPE_TABLE_TEXT} (case-insensitive)`,
        line: s.line,
        refs: [refs.refByScalarId.get(s.id)!],
      });
    }
  }
  // A scalar and a declared `type` can never legitimately share a name — each resolves a field
  // to a different kind of thing (a wire-level identity alias vs. a nested structured shape).
  // Checked once per colliding name (not once per side), `refs` naming every entity involved.
  for (const [key, typeDecls] of typesByNormalizedName) {
    const scalarDecls = scalarsByNormalizedName.get(key);
    if (!scalarDecls) continue;
    const firstType = typeDecls[0];
    const firstScalar = scalarDecls[0];
    const firstLine = Math.min(firstType.line, firstScalar.line);
    pushDiag(diags, "scalar-type-name-collision", {
      message:
        `"${firstType.name}" names both a \`scalar\` (line ${firstScalar.line}) and a \`type\` ` +
        `(line ${firstType.line}) — a name can't mean both; rename one`,
      line: firstLine,
      refs: [
        ...typeDecls.map((t) => refs.refByTypeId.get(t.id)!),
        ...scalarDecls.map((s) => refs.refByScalarId.get(s.id)!),
      ],
    });
  }

  // GH #478: `enum Name { member, … }` declarations — same house-style posture as #477's
  // scalar errors above (a wire-identity value-set declaration, not a cosmetic duplicate).
  const enumsByNormalizedName = new Map<string, EnumDecl[]>();
  for (const e of model.enums) {
    const key = normalizeName(e.name);
    const bucket = enumsByNormalizedName.get(key);
    if (bucket) bucket.push(e);
    else enumsByNormalizedName.set(key, [e]);
  }
  for (const decls of enumsByNormalizedName.values()) {
    if (decls.length > 1) {
      pushDiag(diags, "enum-duplicate-name", {
        message: `enum "${decls[0].name}" is declared ${decls.length} times (lines ${decls.map((d) => d.line).join(", ")}) — declare it once`,
        line: decls[0].line,
        refs: decls.map((e) => refs.refByEnumId.get(e.id)!),
      });
    }
  }
  for (const e of model.enums) {
    if (e.members.length === 0) {
      pushDiag(diags, "enum-empty", {
        message: `enum "${e.name}" has no members — give it at least one`,
        line: e.line,
        refs: [refs.refByEnumId.get(e.id)!],
      });
    }
    const seen = new Map<string, string>();
    for (const m of e.members) {
      const key = normalizeName(m);
      const earlier = seen.get(key);
      if (earlier) {
        pushDiag(diags, "enum-duplicate-member", {
          message: `enum "${e.name}" has duplicate member "${earlier}"/"${m}" (case-insensitive) — remove or rename one`,
          line: e.line,
          refs: [refs.refByEnumId.get(e.id)!],
        });
      } else {
        seen.set(key, m);
      }
    }
  }
  // An enum can never legitimately share a name with a declared `type` or a declared `scalar`
  // — each resolves a field to a different kind of thing. Checked once per colliding name (not
  // once per side), `refs` naming every entity involved, both directions.
  for (const [key, typeDecls] of typesByNormalizedName) {
    const enumDecls = enumsByNormalizedName.get(key);
    if (!enumDecls) continue;
    const firstType = typeDecls[0];
    const firstEnum = enumDecls[0];
    const firstLine = Math.min(firstType.line, firstEnum.line);
    pushDiag(diags, "enum-name-collision", {
      message:
        `"${firstType.name}" names both an \`enum\` (line ${firstEnum.line}) and a \`type\` ` +
        `(line ${firstType.line}) — a name can't mean both; rename one`,
      line: firstLine,
      refs: [
        ...typeDecls.map((t) => refs.refByTypeId.get(t.id)!),
        ...enumDecls.map((e) => refs.refByEnumId.get(e.id)!),
      ],
    });
  }
  for (const [key, scalarDecls] of scalarsByNormalizedName) {
    const enumDecls = enumsByNormalizedName.get(key);
    if (!enumDecls) continue;
    const firstScalar = scalarDecls[0];
    const firstEnum = enumDecls[0];
    const firstLine = Math.min(firstScalar.line, firstEnum.line);
    pushDiag(diags, "enum-name-collision", {
      message:
        `"${firstScalar.name}" names both an \`enum\` (line ${firstEnum.line}) and a \`scalar\` ` +
        `(line ${firstScalar.line}) — a name can't mean both; rename one`,
      line: firstLine,
      refs: [
        ...scalarDecls.map((s) => refs.refByScalarId.get(s.id)!),
        ...enumDecls.map((e) => refs.refByEnumId.get(e.id)!),
      ],
    });
  }

  // Cyclic type references: recursion through declared types is allowed as a DAG (e.g. a
  // shared `Address` referenced twice is fine), but a cycle — a type transitively nesting
  // itself with no array to terminate it at runtime — can never be satisfied and is an error.
  for (const cycle of findTypeCycles(model)) {
    // cycle.path repeats its first name at the end (closing the loop) — dedupe by normalized
    // name before resolving to refs, so a 3-hop cycle reports 3 refs, not 4.
    const seen = new Set<string>();
    const cycleRefs: string[] = [];
    for (const name of cycle.path) {
      const key = normalizeName(name);
      if (seen.has(key)) continue;
      seen.add(key);
      const t = model.typesByName.get(key);
      if (t) cycleRefs.push(refs.refByTypeId.get(t.id)!);
    }
    pushDiag(diags, "type-cycle", {
      message: `type "${cycle.path[0]}" has a cyclic reference: ${cycle.path.join(" -> ")}`,
      line: cycle.line,
      refs: cycleRefs,
    });
  }

  for (const f of findUnresolvedPublicFieldTypes(model)) {
    pushDiag(diags, "public-field-type-unresolved", {
      message: formatUnresolvedPublicField(f),
      line: f.line,
      refs: [f.owner.kind === "type" ? refs.refByTypeId.get(f.owner.id)! : refs.refById.get(f.owner.id)!],
    });
  }

  // GH #612: a view's `resource` clause must name a context; under `api per-resource` every
  // public command and view needs a resource, and each resource a usable interface name.
  for (const p of resourceProblems(model)) {
    pushDiag(diags, p.code, {
      message: p.message,
      ...(p.element ? { line: p.element.line, refs: [refOf(p.element.id)] } : {}),
    });
  }

  // MIL-265: model-declared invariants. Both checks are silent on a model with no `invariant`
  // line (every 1.13 model), so they never turn a previously clean model red. The ID shape is
  // the documented `INV-<MNEMONIC>-<n>` convention, strict on the model side only — slice-doc
  // bodies keep the lenient `INV_TOKEN_RE` reader (a 1.13 doc's bare `INV-1` stays clean).
  const invariantsById = new Map<string, ReturnType<typeof collectModelInvariants>>();
  for (const inv of collectModelInvariants(model)) {
    if (!MODEL_INVARIANT_ID_RE.test(inv.id)) {
      pushDiag(diags, "invariants/malformed-id", {
        message:
          `invariant "${inv.id}" on ${inv.element.kind} "${inv.element.name}" does not match ` +
          `INV-<MNEMONIC>-<n> (a 2-4 character uppercase/digit mnemonic and a number, e.g. INV-ORD-1)`,
        line: inv.line,
        refs: [refOf(inv.element.id)],
      });
    }
    const bucket = invariantsById.get(inv.id);
    if (bucket) bucket.push(inv);
    else invariantsById.set(inv.id, [inv]);
  }
  for (const [id, decls] of invariantsById) {
    if (decls.length < 2) continue;
    const where = decls.map((d) => `${d.element.kind} "${d.element.name}" (line ${d.line})`).join(", ");
    pushDiag(diags, "invariants/duplicate-id", {
      message: `invariant "${id}" is declared ${decls.length} times in the model: ${where}`,
      line: decls[1].line,
      refs: [...new Set(decls.map((d) => refOf(d.element.id)))],
    });
  }

  const clustered = timelineEntityClustered(model, refs.sliceKeys);
  diags.push(...clustered);
  // GH #590: after the clustered runs are known, so a write one of them names is not reported twice.
  writeReadDistanceDiagnostics(model, refs, diags, new Set(clustered.flatMap((d) => d.refs ?? [])));

  return diags;
}

/** Minimum run length for `timeline-entity-clustered` (GH #281). A future config knob; the
 *  value is set by measurement (see the PR): no shipped example, skill em block or real model
 *  has a qualifying run even at 2, so 3 is conservative. */
export const TIMELINE_ENTITY_CLUSTER_MIN_RUN = 3;

/** `timeline-entity-clustered` (GH #281): a run of >= N consecutive State Change slices whose
 *  events all sit on ONE context, where the first view-bearing slice from the run onward reads
 *  only that context and no view fed by another context sits inside the run — the
 *  lifecycle-per-entity (CRUD-on-a-timeline) shape. Exempt below 2 distinct write contexts. A trailing
 *  `again` view is judged by the logical view's union of sources. Fires once per maximal run, with `refs`
 *  naming every slice key in the run. */
function timelineEntityClustered(model: NormalizedModel, sliceKeys: string[]): Diagnostic[] {
  const diags: Diagnostic[] = [];
  // Interleaving contexts is the fix, so a model with fewer than 2 distinct write contexts
  // (no `@Context` at all, or every event on one) has nothing to interleave: exempt.
  const writeContexts = new Set<string | undefined>();
  for (const slice of model.slices) for (const e of slice.elements) if (e.kind === "event") writeContexts.add(e.context);
  if (writeContexts.size < 2) return diags;
  const sliceInfo = model.slices.map((slice) => {
    const events = slice.elements.filter((e) => e.kind === "event");
    const views = slice.elements.filter((e) => e.kind === "view");
    const eventContexts = new Set<string | undefined>(events.map((e) => e.context));
    const viewCtx = new Set<string | undefined>();
    for (const v of views) {
      const names = viewSourceNames(model, v);
      if (names.length === 0) for (const c of eventContexts) viewCtx.add(c);
      for (const n of names) viewCtx.add(model.byName.get(normalizeName(n))?.find((e) => e.kind === "event")?.context);
    }
    const isStateChange = classifySlicePattern(slice) === "state-change" && events.length > 0;
    return {
      slice,
      views: views.length,
      viewCtx,
      // The single context this slice writes, or null when it is not a single-context State Change slice.
      context: isStateChange && eventContexts.size === 1 ? ([...eventContexts][0] ?? null) : null,
    };
  });

  let i = 0;
  while (i < sliceInfo.length) {
    const ctx = sliceInfo[i].context;
    if (ctx === null || ![...sliceInfo[i].viewCtx].every((c) => c === ctx)) { i++; continue; }
    let j = i;
    // Extend while the slice writes ctx and any view it carries reads only ctx.
    while (j < sliceInfo.length && sliceInfo[j].context === ctx && [...sliceInfo[j].viewCtx].every((c) => c === ctx)) j++;
    const run = sliceInfo.slice(i, j);
    if (run.length >= TIMELINE_ENTITY_CLUSTER_MIN_RUN) {
      const trailing = sliceInfo.slice(i).find((s) => s.views > 0);
      if (trailing && [...trailing.viewCtx].every((c) => c === ctx)) {
        const first = run[0].slice;
        const last = run[run.length - 1].slice;
        pushDiag(diags, "timeline-entity-clustered", {
          message:
            `${run.length} consecutive State Change slices ("${first.name}" through "${last.name}") all write ` +
            `context "${ctx}" and only that context is read next. If these are create/update/archive operations ` +
            `on one entity, order the slices by the business journey, interleaving contexts as the story does ` +
            `(see docs/storyline.md); if they are consecutive steps of one journey, show the screen the user ` +
            `sees between them (a view after each step)`,
          line: first.line,
          refs: run.map((s) => sliceKeys[s.slice.index]),
        });
      }
    }
    i = j;
  }
  return diags;
}

/** One field on the public surface whose type does not resolve under R7 (MIL-237). */
export interface UnresolvedPublicField {
  owner:
    | { kind: "element"; id: string; elementKind: ElementKind; name: string }
    | { kind: "type"; id: string; name: string; reachedFrom: { elementKind: ElementKind; name: string } };
  field: string;
  /** The raw type string, or null when the field declares no type at all. */
  type: string | null;
  line: number;
}

const PUBLIC_TYPE_TABLE_TEXT = PUBLIC_SCALAR_TYPE_NAMES.join(", ");

/** The `public-field-type-unresolved` message, shared by `em validate` and `em upgrade`'s
 *  human item so the two never word the same finding differently. */
export function formatUnresolvedPublicField(f: UnresolvedPublicField): string {
  const where =
    f.owner.kind === "element"
      ? `public ${f.owner.elementKind} "${f.owner.name}" field "${f.field}"`
      : `type "${f.owner.name}" field "${f.field}" (reachable from public ${f.owner.reachedFrom.elementKind} "${f.owner.reachedFrom.name}")`;
  const what = f.type === null ? "has no type" : `has type "${f.type}", which is not a public type`;
  return `${where} ${what} — use ${PUBLIC_TYPE_TABLE_TEXT} (case-insensitive), X[] of one of these or of a declared type, or a declared type`;
}

/**
 * Strict public types (MIL-237, briefing R7): every field of a `public` command/event/view —
 * and of every declared `type` transitively reachable from one — must resolve via the fixed
 * scalar table (`PUBLIC_SCALAR_TYPES`) or a declared `type` (bare or `[]`). Internal elements
 * are never checked (their types stay free text). Element findings come first, in model
 * order; then reachable types, in declaration order, each attributed to the first public
 * element that reached it.
 */
export function findUnresolvedPublicFieldTypes(model: NormalizedModel): UnresolvedPublicField[] {
  const out: UnresolvedPublicField[] = [];
  const reachedFrom = new Map<string, { elementKind: ElementKind; name: string }>();
  const check = (fields: Field[] | undefined, owner: UnresolvedPublicField["owner"], line: number, origin: { elementKind: ElementKind; name: string }) => {
    for (const f of fields ?? []) {
      const resolved = resolvePublicType(f.type, model.typesByName, model.scalarsByName, model.enumsByName);
      if (!resolved) {
        out.push({ owner, field: f.name, type: f.type ?? null, line });
        continue;
      }
      if (resolved.kind === "declared") reach(resolved.typeDecl, origin);
    }
  };
  const reach = (t: TypeDecl, origin: { elementKind: ElementKind; name: string }) => {
    if (reachedFrom.has(t.id)) return;
    reachedFrom.set(t.id, origin);
    // Walk the type's own references now (so transitive reach is complete); its findings are
    // collected in a second pass below, in declaration order.
    for (const f of t.fields) {
      const r = resolvePublicType(f.type, model.typesByName, model.scalarsByName, model.enumsByName);
      if (r && r.kind === "declared") reach(r.typeDecl, origin);
    }
  };
  for (const el of model.elements) {
    if (!el.public) continue;
    const origin = { elementKind: el.kind, name: el.name };
    check(el.fields, { kind: "element", id: el.id, elementKind: el.kind, name: el.name }, el.line, origin);
  }
  for (const t of model.types) {
    const origin = reachedFrom.get(t.id);
    if (!origin) continue;
    for (const f of t.fields) {
      if (resolvePublicType(f.type, model.typesByName, model.scalarsByName, model.enumsByName)) continue;
      out.push({ owner: { kind: "type", id: t.id, name: t.name, reachedFrom: origin }, field: f.name, type: f.type ?? null, line: t.line });
    }
  }
  return out;
}

/** Per-view-instance "does anything in this model read it" — the same signal the
 *  `view-unconsumed` warning above fires on for a non-`public` instance: either its own slice
 *  also holds a `ui` or a reaction (same-slice consumption, no arrow needed — the renderer
 *  infers it the same way), or something's `from`/arrow explicitly reads it. Factored out so
 *  MIL-215's `publicViewsWithoutInModelReader` (below) can reuse the identical walk for
 *  `public` instances instead of duplicating it. */
function computeViewReaders(model: NormalizedModel): {
  readByArrowOrFrom: Set<string>;
  slicesWithReader: Set<number>;
} {
  const readByArrowOrFrom = new Set<string>();
  for (const el of model.elements) {
    // A `ui` reader credits the nearest instance at-or-before it (the snapshot that screen
    // shows); a reaction credits every instance of the logical view (MIL-75, then GH #365).
    if (el.kind === "view") continue;
    for (const name of el.from ?? []) {
      const bucket = model.byName.get(normalizeName(name));
      if (!bucket) continue;
      const views = bucket.filter((x) => x.kind === "view");
      if (AUTOMATION_KINDS.has(el.kind)) {
        // GH #365 (owner ruling 2026-10-22, option 1): a reaction watches the logical read model
        // as a whole, so it consumes EVERY instance of it — the fold instances before it
        // (MIL-75) and the continuations after it (`view X again from "E"`, which time-ordering
        // forces after the processor when E happens later in the story: the follow-on updates
        // of a to-do list the processor keeps working). Rendering still draws the reaction's
        // arrow to the nearest instance at-or-before it; only what counts as consumed broadens.
        for (const v of views) readByArrowOrFrom.add(v.id);
        continue;
      }
      const atOrBefore = views.filter((x) => !isLaterOnTimeline(model, x.sliceIndex, el.sliceIndex));
      if (atOrBefore.length === 0) {
        if (views[0]) readByArrowOrFrom.add(views[0].id);
      } else {
        readByArrowOrFrom.add(latestOnTimeline(model, atOrBefore, el.sliceIndex)!.id);
      }
    }
  }
  for (const a of model.arrows) {
    if (a.fromId && model.byId.get(a.fromId)?.kind === "view") readByArrowOrFrom.add(a.fromId);
  }
  const slicesWithReader = new Set<number>();
  for (const [i, slice] of model.slices.entries()) {
    if (slice.elements.some((e) => e.kind === "ui" || AUTOMATION_KINDS.has(e.kind))) {
      slicesWithReader.add(i);
    }
  }
  return { readByArrowOrFrom, slicesWithReader };
}

/** `public` views (MIL-215) with no `ui`/reaction reader anywhere on their timeline — the
 *  logical view's `logicalId`s (not individual instance ids), so a reader credited to ANY
 *  instance of a repeated (`again`, MIL-208 continuations included) view satisfies every
 *  instance of that same logical view, not just the one instance that happens to carry
 *  `public`.
 *
 *  Deliberately NOT a validate diagnostic, even though the shape mirrors `view-unconsumed`
 *  above. `em validate` compiles one model file at a time and has no visibility into another
 *  model's seam-side reaction; a genuinely cross-model `public` view's reader is a reaction in
 *  ANOTHER model by design (`seam-consumer-not-reaction`, checked by `em system <manifest>`'s
 *  `dangling-public-event` — the check that actually has seam knowledge). `em validate` has
 *  always stayed quiet here on purpose (docs/validation.md, "Seam manifest": "a `public` event
 *  with no reader in its own model ... is a legitimate single-model shape") — dsl.md's own
 *  canonical example (`view Order Summary public`) is annotated "no consumers in this model"
 *  as the EXPECTED case. A validate-time warning on this exact shape would false-positive on
 *  every textbook-correct use of `public`, the opposite of what MIL-215 asked for ("no false
 *  positives on legitimate seams"). Surfaced instead as a `--list-public` audit annotation
 *  (`em validate --list-public`/`--json`) — advisory only, same as every other `--list-public`
 *  entry, never affecting the exit code. */
export function publicViewsWithoutInModelReader(model: NormalizedModel): Set<string> {
  const { readByArrowOrFrom, slicesWithReader } = computeViewReaders(model);
  const byLogical = new Map<string, Element[]>();
  for (const el of model.elements) {
    if (el.kind !== "view") continue;
    const bucket = byLogical.get(el.logicalId);
    if (bucket) bucket.push(el);
    else byLogical.set(el.logicalId, [el]);
  }
  const result = new Set<string>();
  for (const [logicalId, instances] of byLogical) {
    if (!instances.some((v) => v.public)) continue;
    const hasReader = instances.some(
      (v) => readByArrowOrFrom.has(v.id) || slicesWithReader.has(v.sliceIndex),
    );
    if (!hasReader) result.add(logicalId);
  }
  return result;
}

/**
 * DFS with 3-color marking (white/gray/black) over the type-reference graph: an edge A -> B
 * exists when A has a *bare* (non-array) field resolving to B. Array-typed self/mutual
 * references (`children: TreeNode[]`) are deliberately not graph edges — an array can
 * terminate at runtime (empty array), so it can express legitimate recursive/tree shapes
 * (categories, org charts, comment threads, BOMs); only an unconditional bare self-nesting is
 * structurally impossible and gets rejected. Returns one entry per cycle found, each already
 * a JS closed loop that will not be re-reported when reached again through another path
 * (DFS invariant: a node is colored black once fully explored and never re-explored).
 */
function findTypeCycles(model: NormalizedModel): { path: string[]; line: number }[] {
  const color = new Map<string, 0 | 1 | 2>(); // 0 = white, 1 = gray (on stack), 2 = black (done)
  const cycles: { path: string[]; line: number }[] = [];
  const stack: TypeDecl[] = [];

  const dependenciesOf = (t: TypeDecl): TypeDecl[] =>
    t.fields
      .map((f) => resolveTypeRef(f.type, model.typesByName))
      .filter((r): r is NonNullable<typeof r> => r !== null && !r.array)
      .map((r) => r.typeDecl);

  function visit(t: TypeDecl): void {
    color.set(t.id, 1);
    stack.push(t);
    for (const dep of dependenciesOf(t)) {
      const c = color.get(dep.id) ?? 0;
      if (c === 0) {
        visit(dep);
      } else if (c === 1) {
        const idx = stack.findIndex((s) => s.id === dep.id);
        cycles.push({
          path: [...stack.slice(idx).map((s) => s.name), dep.name],
          line: stack[idx].line,
        });
      }
      // c === 2 (black): already fully explored via another path — not a new cycle.
    }
    stack.pop();
    color.set(t.id, 2);
  }

  for (const t of model.types) {
    if ((color.get(t.id) ?? 0) === 0) visit(t);
  }
  return cycles;
}

const isAuto = (k: ElementKind) => AUTOMATION_KINDS.has(k);

/** The only kind pairs a connection may take, per the four patterns: information enters the
 *  system through a command and leaves through a read model, and nothing skips a step. */
function isLegalFlow(from: ElementKind, to: ElementKind): boolean {
  // The six legal connections are a pure function of the endpoint kinds — edges.ts owns the
  // table (the renderer, `em query`, and this rule all read the same one).
  return connectionKind(from, to) !== undefined;
}

/** Why a given illegal pair is illegal, and what to put in the gap. */
function flowGuidance(from: ElementKind, to: ElementKind): string {
  if (from === "command" && to === "view")
    return "an event has to sit between them (command -> event -> read model)";
  if (from === "view" && to === "command")
    return "a reaction has to sit between them (read model -> processor -> command)";
  if (from === "event" && to === "command")
    return "project the event into a read model a reaction watches (event -> read model -> processor -> command)";
  if (from === "event" && to === "event")
    return "events never connect to events; each one is recorded by a command";
  if (from === "view" && to === "view")
    return "instances of one read model are never connected; repeat it with `view X again` and let its events show the change";
  if (from === "command" && to === "command")
    return "commands never chain; record the event, then react to it";
  if (isAuto(from) && to === "event")
    return "a reaction never records an event itself; route it through a command (reaction -> command -> event)";
  if (to === "ui" && from !== "view")
    return "a screen is fed by a read model (event -> read model -> ui)";
  return (
    "the patterns allow only ui -> command -> event -> read model -> ui, " +
    "plus read model -> reaction -> command"
  );
}

function kindLabel(kind: ElementKind): string {
  return kind === "view" ? "read model" : kind === "ui" ? "screen" : kind;
}

function withArticle(kind: ElementKind): string {
  const label = kindLabel(kind);
  return `${/^[aeiou]/.test(label) ? "an" : "a"} ${label}`;
}

/** True when the event is one of several recording sites of one logical event (GH #279). */
function isSharedEventSite(model: NormalizedModel, el: Element): boolean {
  if (el.kind !== "event") return false;
  return (model.byName.get(normalizeName(el.name)) ?? []).some(
    (x) => x.id !== el.id && x.kind === "event" && x.logicalId === el.logicalId,
  );
}

/** A recording site is read when a view at or after its slice names the event (`from`, or a
 *  `from`-less view in the same slice), a resolved `loops-to` leaves it, or an explicit arrow
 *  leads from the event to a view at or after it. */
function sharedSiteHasReader(model: NormalizedModel, site: Element): boolean {
  const key = normalizeName(site.name);
  for (const v of model.elements) {
    if (v.kind !== "view" || isEarlierOnTimeline(model, v.sliceIndex, site.sliceIndex)) continue;
    const from = v.from ?? [];
    if (from.length ? from.some((n) => normalizeName(n) === key) : v.sliceIndex === site.sliceIndex) return true;
  }
  for (const name of site.loopsTo ?? []) if (resolveLoopsToTarget(model, site, name)) return true;
  for (const a of model.arrows) {
    if (normalizeName(a.from) !== key) continue;
    const to = a.toId ? model.byId.get(a.toId) : undefined;
    if (to?.kind === "view" && !isEarlierOnTimeline(model, to.sliceIndex, site.sliceIndex)) return true;
  }
  return false;
}

function isReferenced(model: NormalizedModel, key: string): boolean {
  for (const a of model.arrows) {
    if (normalizeName(a.from) === key || normalizeName(a.to) === key) return true;
  }
  for (const el of model.elements) {
    for (const f of el.from ?? []) if (normalizeName(f) === key) return true;
  }
  return false;
}

export function hasErrors(diags: Diagnostic[]): boolean {
  return diags.some((d) => d.severity === "error");
}

/** Pretty one-line diagnostic for terminal output. */
export function formatDiagnostic(d: Diagnostic): string {
  const where = d.line ? `:${d.line}` : "";
  const tag = d.severity === "error" ? "error" : "warn ";
  return `  ${tag}${where} ${d.message}`;
}

/** The root printer's form (GH #421): a diagnostic whose `line` counts in a storyline model file
 *  reads `  warn :<file>:<line> <message>`; everything else exactly as `formatDiagnostic`. */
export function formatDiagnosticWithFile(d: Diagnostic): string {
  if (!d.file) return formatDiagnostic(d);
  const tag = d.severity === "error" ? "error" : "warn ";
  return `  ${tag}:${d.file}${d.line ? `:${d.line}` : ""} ${d.message}`;
}

/** JSON-shaped diagnostic — `line`/`refs` widened to explicit `null`/`[]`, same convention
 *  every other optional export field uses. Shared by `em export` (`emit/json.ts`) and `em
 *  diff --json` (`emit/diffJson.ts`, which spreads `{ side, ...serializeDiagnostic(d) }`) so
 *  the shape is defined once, next to the `Diagnostic` type it serializes. */
export function serializeDiagnostic(d: Diagnostic) {
  return { severity: d.severity, code: d.code, message: d.message, line: d.line ?? null, refs: d.refs ?? [] };
}

export type { Element };