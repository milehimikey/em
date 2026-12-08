// SPDX-License-Identifier: MIT
// GH #527: `em validate`'s code-map rules. An fs-aware sibling of model/validate.ts (same shape
// as catalog/orphanedSliceDocValidate.ts and friends): it reads `code-map.yaml` beside the model
// and the system manifest above it, and checks the map against the model. A model with no
// `code-map.yaml` gets no diagnostic and no filesystem walk beyond one `existsSync`, so a project
// whose model and code share one repository sees no change.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { NormalizedModel } from "../model/model.js";
import { RefsResult } from "../model/refs.js";
import { Diagnostic } from "../model/validate.js";
import { pushDiag } from "../model/rules.js";
import { SELF_REPO_ID } from "../system/manifest.js";
import { loadDeclaredRepos } from "../system/systemRepos.js";
import { CODE_MAP_FILE, CodeMap, formatPlace, parseCodeMap, Place } from "./codeMap.js";
import { AUTOMATION_KINDS } from "../parser/ast.js";
import { derivePlaces } from "./places.js";
import { codeRootPlaces } from "./codeRoots.js";

export type LoadedCodeMap =
  /** No `code-map.yaml` beside the model, or one whose `model:` names another model file. */
  | { kind: "none" }
  | { kind: "ok"; path: string; map: CodeMap }
  | { kind: "invalid"; path: string; diagnostics: Diagnostic[] };

/**
 * Read the code map that describes `modelFile`: `code-map.yaml` in the model's directory. A map
 * whose `model:` names a different file is not this model's (same posture as the state file's
 * `Model file:` bullet: one file per directory, attributed to the model it names) — so a scratch
 * copy or a second model in the directory does not inherit it.
 */
export function loadCodeMap(modelFile: string): LoadedCodeMap {
  const path = join(dirname(modelFile), CODE_MAP_FILE);
  if (!existsSync(path)) return { kind: "none" };
  const diagnostics: Diagnostic[] = [];
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    pushDiag(diagnostics, "code-map-invalid", { message: `cannot read ${CODE_MAP_FILE}: ${(e as Error).message}` });
    return { kind: "invalid", path, diagnostics: diagnostics.map(inCodeMap) };
  }
  // Whose map is it? Asked first, so a map that names another model is never reported against
  // this one, even when the rest of it is malformed.
  const named = declaredModel(text);
  if (named !== null && named !== basename(modelFile)) {
    // The exact name, case included: on a case-insensitive file system `existsSync("Shop.em")` is
    // true for "shop.em", which would switch this model's map off without a word.
    const other = join(dirname(modelFile), named);
    if (existsSync(other) && readdirSync(dirname(other)).includes(basename(other))) return { kind: "none" };
    // It names no file here: a typo (or wrong case) that would otherwise switch the map off silently.
    pushDiag(diagnostics, "code-map-invalid", {
      message: `${CODE_MAP_FILE}: \`model: ${named}\` names no file in this directory — it must be the model file's exact name (this is "${basename(modelFile)}")`,
      line: named === null ? undefined : lineOfModelKey(text),
    });
    return { kind: "invalid", path, diagnostics: diagnostics.map(inCodeMap) };
  }
  const parsed = parseCodeMap(text);
  if (!parsed.ok) {
    for (const p of parsed.problems) pushDiag(diagnostics, "code-map-invalid", { message: `${CODE_MAP_FILE}: ${p.message}`, line: p.line });
    return { kind: "invalid", path, diagnostics: diagnostics.map(inCodeMap) };
  }
  return { kind: "ok", path, map: parsed.map };
}

/** The `model:` value of a code map, read tolerantly (the file may not shape-validate): a bare
 *  file name, or `null` when absent, not a plain name, or the YAML does not parse. */
function declaredModel(text: string): string | null {
  const m = /^model:[ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^#\n]*?))[ \t]*(?:#.*)?$/m.exec(text);
  const value = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
  return value === "" || /[\\/]/.test(value) ? null : value;
}

function lineOfModelKey(text: string): number | undefined {
  const i = text.split(/\r?\n/).findIndex((l) => /^model:/.test(l));
  return i < 0 ? undefined : i + 1;
}

/** A diagnostic whose `line` counts in the code map, not in the `.em` file. */
function inCodeMap(d: Diagnostic): Diagnostic {
  return { ...d, file: CODE_MAP_FILE };
}

/**
 * Every code-map diagnostic for one model. `fallback` is the default place(s) outside the map
 * (see `derivePlaces`) — by default the state file's `Code roots:` (GH #530), so a map with no
 * `default:` beside a state file that declares code roots leaves nothing unplaced.
 */
export function validateCodeMap(
  model: NormalizedModel,
  refs: RefsResult,
  modelFile: string,
  fallbackOverride?: Place[],
): Diagnostic[] {
  const loaded = loadCodeMap(modelFile);
  if (loaded.kind === "none") return [];
  // Read the state file only once there is a map to apply it to.
  const fallback = fallbackOverride ?? codeRootPlaces(modelFile);
  if (loaded.kind === "invalid") return loaded.diagnostics;
  const { map } = loaded;
  const fileDiags: Diagnostic[] = [];

  // Repo ids: `self`, plus whatever the governing manifest declares.
  const rules = [...(map.default ? [{ key: "default", place: map.default.place, line: map.default.line }] : []), ...map.personas, ...map.contexts, ...map.elements];
  const named = rules.filter((r) => r.place.repo !== SELF_REPO_ID);
  if (named.length > 0) {
    const declared = loadDeclaredRepos(dirname(modelFile));
    const known = new Set(declared.kind === "ok" ? declared.repos.map((r) => r.id) : []);
    // Relative to the model's directory: a message must not carry one machine's checkout path.
    const manifest = declared.kind === "none" ? "" : relative(dirname(modelFile), declared.manifestPath).split(sep).join("/");
    const where =
      declared.kind === "none"
        ? "no system.yaml governs this model — a repo other than `self` must be declared under `repos:` in a system.yaml (systemSchemaVersion \"2.1\") at or above the model's directory"
        : declared.kind === "invalid"
          ? `${manifest} cannot be used (${declared.message})`
          : known.size === 0
            ? `${manifest} declares no \`repos:\``
            : `${manifest} declares: ${[...known].join(", ")}`;
    const reported = new Set<string>();
    for (const r of named) {
      if (known.has(r.place.repo) || reported.has(r.place.repo)) continue;
      reported.add(r.place.repo);
      pushDiag(fileDiags, "code-map-unknown-repo", { message: `${CODE_MAP_FILE}: unknown repo id "${r.place.repo}" — ${where}`, line: r.line });
    }
  }

  const hint = (name: string, known: string[]): string => {
    const near = known.find((k) => k.toLowerCase() === name.toLowerCase());
    return near ? ` (did you mean "${near}"?)` : known.length > 0 ? ` (the model has: ${known.join(", ")})` : "";
  };
  for (const r of map.personas) {
    if (!model.personas.includes(r.key)) {
      pushDiag(fileDiags, "code-map-unknown-persona", { message: `${CODE_MAP_FILE}: persona "${r.key}" is not in the model${hint(r.key, model.personas)}`, line: r.line });
    }
  }
  for (const r of map.contexts) {
    if (!model.contexts.includes(r.key)) {
      pushDiag(fileDiags, "code-map-unknown-context", { message: `${CODE_MAP_FILE}: context "${r.key}" is not in the model${hint(r.key, model.contexts)}`, line: r.line });
    }
  }
  const allRefs = new Set(refs.refById.values());
  for (const r of map.elements) {
    if (!allRefs.has(r.key)) {
      pushDiag(fileDiags, "code-map-unknown-element", {
        message: `${CODE_MAP_FILE}: element "${r.key}" is not in the model — an override is keyed by the element's export ref (<slice-key>/<kind>.<slug>, as \`em refs\` prints it)`,
        line: r.line,
      });
    }
  }

  const out = fileDiags.map(inCodeMap);
  const placement = derivePlaces(model, refs, map, fallback);
  model.elements.forEach((el, i) => {
    const p = placement.elements[i];
    if (p.places.length > 0) return;
    pushDiag(out, "code-map-element-unplaced", {
      message:
        `${el.kind} "${el.name}" has no place: ${p.unplacedReason} — add \`${p.ref}\` under \`elements:\` in ${CODE_MAP_FILE}` +
        // A default only helps an element nothing covers; it cannot settle two competing places.
        (p.unplacedReason?.includes("has no `default:`") ? ", or give the map a `default:` (or the state file a `Code roots:` bullet)" : ""),
      line: el.line,
      refs: [p.ref],
    });
  });

  // GH #613: a map that routes by persona, and a persona it does not name. Its `ui` falls to the
  // default place, which is right for a back-office screen served by the backend and wrong for a
  // frontend nobody added to the map; only an entry says which. A map with no `personas:` routes
  // nothing by persona and stays quiet, and so does a `ui` placed by its own `elements:` entry.
  if (map.personas.length > 0) {
    const named = new Set(map.personas.map((r) => r.key));
    const fallen = new Map<string, { count: number; places: string }>();
    model.elements.forEach((el, i) => {
      if (el.kind !== "ui" || el.persona === undefined || named.has(el.persona)) return;
      const p = placement.elements[i];
      if (p.placedBy !== "default" && p.placedBy !== "code-roots") return;
      const seen = fallen.get(el.persona);
      if (seen) seen.count++;
      else fallen.set(el.persona, { count: 1, places: p.places.map(formatPlace).join(", ") });
    });
    for (const [persona, f] of fallen) {
      const diags: Diagnostic[] = [];
      pushDiag(diags, "code-map-persona-unmapped", {
        message:
          `${CODE_MAP_FILE}: persona "${persona}" has no entry under \`personas:\`, so its ${f.count === 1 ? "ui is" : `${f.count} ui elements are`} ` +
          `placed by the default (${f.places}) — add \`${persona}:\` under \`personas:\`, naming that place if it is where they belong`,
        line: map.personas[0].line,
      });
      out.push(...diags.map(inCodeMap));
    }
  }

  // GH #614: a reaction is placed with what it reads (places.ts, rule 3), and the command it
  // issues with the events its slice records. When those are two repositories the slice is two
  // work units, which is right for a processor that runs beside the list it watches and wrong
  // for a connector that reads the list over HTTP and runs beside its command (GH #586); only a
  // person knows which. An `elements:` entry for the reaction is that decision recorded, whichever
  // place it names, so it is silent. A repository is what divides a slice into units: two roots
  // in one repository are one unit and one pull request, so only the repositories are compared.
  const repoIds = (places: Place[]): string[] => [...new Set(places.map((p) => p.repo))].sort();
  for (const slice of model.slices) {
    // The same pair model/edges.ts wires as reaction -> command: the first of each in the slice.
    const reaction = slice.elements.find((e) => AUTOMATION_KINDS.has(e.kind));
    const command = slice.elements.find((e) => e.kind === "command");
    if (!reaction || !command) continue;
    const r = placement.byRef.get(refs.refById.get(reaction.id)!)!;
    const c = placement.byRef.get(refs.refById.get(command.id)!)!;
    // An unplaced element has its own error, and nothing to compare.
    if (r.placedBy === "element" || r.places.length === 0 || c.places.length === 0) continue;
    if (repoIds(r.places).join("\n") === repoIds(c.places).join("\n")) continue;
    const fmt = (places: Place[]): string => places.map(formatPlace).join(", ");
    pushDiag(out, "code-map-reaction-apart", {
      message:
        `${reaction.kind} "${reaction.name}" is placed in ${fmt(r.places)}${r.placedBy === "reads" ? ", with what it reads," : ""} and the command it issues, ` +
        `"${command.name}", in ${fmt(c.places)}, so the slice is split across repositories — add \`${r.ref}\` under \`elements:\` in ${CODE_MAP_FILE}, ` +
        `naming the place where it runs: an entry settles it, whichever of the two it names`,
      line: reaction.line,
      refs: [r.ref],
    });
  }
  return out;
}
