// SPDX-License-Identifier: MIT
// Which resource a command or a view belongs to (GH #612). A resource is a context: the unit
// `em api generate` groups operations by when the model header says `api per-resource`, and what
// `em api surface` reports as `context`/`resource` on every public command and view either way.
//
//  - A command's context is the context of the first event recorded in its slice. Commands carry
//    no `@Context` of their own; the events they record do. Its resource is always that context.
//  - A view's context is the context of its first source: the first `from` name that resolves to
//    an event, or, for a view with no `from`, the first event of its own slice. Its resource is
//    that context unless a `resource <Context>` clause names another one.
//  - A repeated view (`view X again`) is one read model: the first instance that carries a
//    `resource` clause, and the first instance that has a source, decide for all of them.
//
// One derivation, shared by `em validate` (the three rules below), the contract emitter
// (emit/api.ts), `em api surface` and `em api check` (cli/api.ts), so none re-derives it.

import { pascalCase } from "../util/slug.js";
import { resolveFromSource } from "./edges.js";
import type { Field } from "../parser/ast.js";
import { Element, NormalizedModel, TypeDecl, resolvePublicType } from "./model.js";

export interface ResolvedResource {
  /** The element's own context; `null` when it has none (a command whose slice records no
   *  event, a view with no source that resolves to an event). */
  context: string | null;
  /** The resource it belongs to: a view's `resource` clause as written when it has one,
   *  otherwise `context`. */
  resource: string | null;
}

/** The interface `em api generate` holds public events in, in both contract shapes. */
export const EVENTS_INTERFACE = "Events";

/** The interface name a resource gets in a per-resource contract: the context name in PascalCase. */
export function resourceInterfaceName(resource: string): string {
  return pascalCase(resource);
}

/** `Element.id` -> resolved context and resource, for every command and view in the model. */
export function resolveResources(model: NormalizedModel): Map<string, ResolvedResource> {
  const out = new Map<string, ResolvedResource>();
  const firstEventContext = (sliceIndex: number): string | null =>
    model.slices[sliceIndex]?.elements.find((e) => e.kind === "event")?.context ?? null;

  const viewHome = (v: Element): string | null => {
    const from = v.from ?? [];
    if (from.length === 0) return firstEventContext(v.sliceIndex);
    for (const name of from) {
      const src = resolveFromSource(model, v, name);
      if (src?.kind === "event" && src.context !== undefined) return src.context;
    }
    return null;
  };

  const viewsByLogicalId = new Map<string, Element[]>();
  for (const el of model.elements) {
    if (el.kind === "command") {
      const context = firstEventContext(el.sliceIndex);
      out.set(el.id, { context, resource: context });
    } else if (el.kind === "view") {
      const bucket = viewsByLogicalId.get(el.logicalId);
      if (bucket) bucket.push(el);
      else viewsByLogicalId.set(el.logicalId, [el]);
    }
  }
  for (const instances of viewsByLogicalId.values()) {
    let context: string | null = null;
    for (const v of instances) {
      context = viewHome(v);
      if (context !== null) break;
    }
    const declared = instances.find((v) => v.resource !== undefined)?.resource ?? null;
    const resolved = { context, resource: declared ?? context };
    for (const v of instances) out.set(v.id, resolved);
  }
  return out;
}

/** The public commands and views `em api generate` gives an operation, in timeline order. A
 *  repeated view contributes its first public instance only — the same rule as
 *  `publicSurfaceOf` (emit/api.ts), which reads the export instead of the model. */
export function publicOperations(model: NormalizedModel): { commands: Element[]; views: Element[] } {
  const commands: Element[] = [];
  const views: Element[] = [];
  const seenViews = new Set<string>();
  for (const slice of model.slices) {
    for (const el of slice.elements) {
      if (!el.public) continue;
      if (el.kind === "command") commands.push(el);
      else if (el.kind === "view") {
        const key = el.name.trim().toLowerCase();
        if (seenViews.has(key)) continue;
        seenViews.add(key);
        views.push(el);
      }
    }
  }
  return { commands, views };
}

/** PascalCase name -> what declares it, for every `model`/`scalar`/`enum` the generated contract
 *  holds: public commands, events and views, and the declared types, scalars and enums reachable
 *  from their fields. A resource interface may not take one of these names. */
function contractDeclarationNames(model: NormalizedModel): Map<string, string> {
  const names = new Map<string, string>();
  const note = (name: string, what: string) => {
    const key = pascalCase(name);
    if (!names.has(key)) names.set(key, what);
  };
  const seenTypes = new Set<string>();
  const walk = (fields: Field[] | undefined) => {
    for (const f of fields ?? []) {
      const r = resolvePublicType(f.type, model.typesByName, model.scalarsByName, model.enumsByName);
      if (!r) continue;
      if (r.kind === "identity") note(r.scalarDecl.name, `scalar "${r.scalarDecl.name}"`);
      else if (r.kind === "enum") note(r.enumDecl.name, `enum "${r.enumDecl.name}"`);
      else if (r.kind === "declared") reach(r.typeDecl);
    }
  };
  const reach = (t: TypeDecl) => {
    if (seenTypes.has(t.id)) return;
    seenTypes.add(t.id);
    note(t.name, `type "${t.name}"`);
    walk(t.fields);
  };
  for (const el of model.elements) {
    if (!el.public || (el.kind !== "command" && el.kind !== "event" && el.kind !== "view")) continue;
    note(el.name, `${el.kind} "${el.name}"`);
    walk(el.fields);
  }
  return names;
}

export interface ResourceProblem {
  code: "view-resource-unknown-context" | "api-resource-unresolved" | "api-resource-name-collision";
  message: string;
  /** The element the diagnostic points at; absent for a collision that concerns a context. */
  element?: Element;
}

/**
 * What `em validate` reports about resources.
 *  - `view-resource-unknown-context`, always: a `resource` clause names no context of the model.
 *  - `api-resource-unresolved`, only under `api per-resource`: a public command or view has no
 *    resource, so no interface could hold its operation.
 *  - `api-resource-name-collision`, only under `api per-resource`: a resource's interface name is
 *    `Events`, or the name of another resource's interface, or of a model, scalar or enum the
 *    contract declares. Refused rather than renamed: an interface name is what a binding file
 *    writes, so em never picks a different one silently.
 */
export function resourceProblems(model: NormalizedModel): ResourceProblem[] {
  const out: ResourceProblem[] = [];
  const contexts = new Set(model.contexts);
  for (const el of model.elements) {
    if (el.kind !== "view" || el.resource === undefined || contexts.has(el.resource)) continue;
    out.push({
      code: "view-resource-unknown-context",
      message:
        `view "${el.name}" has \`resource ${el.resource}\`, but the model has no context "${el.resource}" — ` +
        `its contexts are ${model.contexts.map((c) => `"${c}"`).join(", ")}` +
        (/\s/.test(el.resource) ? "" : ' (quote a name of several words: `resource "Order Management"`)'),
      element: el,
    });
  }
  if (model.api !== "per-resource") return out;

  const resolved = resolveResources(model);
  const ops = publicOperations(model);
  const firstUse = new Map<string, Element>();
  for (const el of [...ops.commands, ...ops.views]) {
    const resource = resolved.get(el.id)?.resource ?? null;
    if (resource === null) {
      out.push({
        code: "api-resource-unresolved",
        message:
          el.kind === "command"
            ? `public command "${el.name}" has no resource: its slice records no event, so it has no context — ` +
              "`api per-resource` needs one to choose the command's interface"
            : `public view "${el.name}" has no resource: it has no source event to take a context from — ` +
              "add `resource <Context>` to the view (`api per-resource` needs one to choose its interface)",
        element: el,
      });
      continue;
    }
    if (contexts.has(resource) && !firstUse.has(resource)) firstUse.set(resource, el);
  }

  const declared = contractDeclarationNames(model);
  const takenBy = new Map<string, string>();
  for (const context of model.contexts) {
    const el = firstUse.get(context);
    if (!el) continue; // no public command or view: no interface
    const name = resourceInterfaceName(context);
    const clash =
      name === EVENTS_INTERFACE
        ? "`interface Events`, which holds the model's public events"
        : takenBy.has(name)
          ? `the interface of context "${takenBy.get(name)}"`
          : declared.has(name)
            ? `the contract's declaration for ${declared.get(name)}`
            : null;
    if (clash !== null) {
      out.push({
        code: "api-resource-name-collision",
        message:
          `context "${context}" would generate \`interface ${name}\`, the same name as ${clash} — ` +
          "rename one of them (`api per-resource` names each interface after its context)",
        element: el,
      });
      continue;
    }
    takenBy.set(name, context);
  }
  return out;
}
