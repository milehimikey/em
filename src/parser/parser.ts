// SPDX-License-Identifier: MIT
// Line-oriented parser for the `.em` slice-first DSL.
//
// Grammar (whitespace-tolerant, `#` starts a comment):
//
//   model "Name" [owner "Team"[, "Team 2" ...]] [namespace "TypeSpecNamespace"] [api per-resource]
//   persona Name
//   context Name
//   storyline "Name" [source "url"] [after "Other"] {   # groups the slices inside it (GH #277)
//     slice "Name" [source "url"] { … }
//   }
//   slice "Name" [source "url"] {
//     ui    <free text> [@Persona]
//     command <free text>
//     view  <free text> [from "Event"[, "Event2" ...]] [resource <Context>]
//     event <free text>[ | <free text>…] [@Context] [public] [loops-to "View"[ loops-to "View2" ...]]
//     event <free text> & <free text>[ & …] [@Context] …   # one command records ALL of them (GH #596)
//     oneof { event … event … }   allof { event … event … }   # block forms, per-event clauses
//     automation|processor|saga|translation <free text>
//     translation <free text> [consumes <modelKey>:<event|view>.<slug>[, ...]]
//     invariant INV-<MNEMONIC>-<n> ["rule"]   # standalone line after a command or event
//   }
//   arrow <From Element> -> <To Element>
//   type "Name" { field: Type, ... }
//   scalar Name: base   # identity alias over a public-scalar-table entry (GH #477)
//   enum Name { member, ... }   # closed named value set (GH #478)

import {
  ArrowNode,
  AUTOMATION_KINDS,
  ElementKind,
  ElementNode,
  EnumDeclNode,
  Field,
  InvariantDecl,
  ModelNode,
  ScalarDeclNode,
  SliceNode,
  StorylineNode,
  TypeDeclNode,
} from "./ast.js";
import { autoContinuationName, isContinuationShaped, liftedAgainViews } from "./againSugar.js";
import { kebabSlug } from "../util/slug.js";
import {
  decodeQuoted,
  hasUnterminatedQuote,
  indexOfUnquoted,
  lastIndexOfUnquoted,
  matchQuote,
  splitQuotedList,
  splitTopLevel,
  stripComment,
  unquote,
} from "./lexer.js";

export class ParseError extends Error {
  constructor(message: string, public line: number) {
    super(`line ${line}: ${message}`);
    this.name = "ParseError";
  }
}

const ELEMENT_KEYWORDS = new Set<ElementKind>([
  "ui",
  "command",
  "view",
  "event",
  "automation",
  "processor",
  "saga",
  "translation",
]);

/** Title used when a file declares no `model "Name"` line. */
export const DEFAULT_MODEL_NAME = "Event Model";

export function parse(source: string): ModelNode {
  const autoNamed = new Set<string>(); // auto-named continuation slices seen so far (GH #287)
  const model: ModelNode = {
    name: "",
    nameDeclared: false,
    personas: [],
    contexts: [],
    slices: [],
    storylines: [],
    arrows: [],
    types: [],
    scalars: [],
    enums: [],
    owner: [],
    namespace: null,
    api: null,
  };

  const rawLines = source.split(/\r?\n/);
  let currentSlice: SliceNode | null = null;
  let currentElement: ElementNode | null = null; // open `{ … }` field block
  let currentTypeDecl: TypeDeclNode | null = null; // open `type Name { … }` block
  let currentEnumDecl: EnumDeclNode | null = null; // open `enum Name { … }` block (GH #478)
  let currentStoryline: StorylineNode | null = null; // open `storyline "Name" { … }` block
  let storylineIsContinuation = false; // the open block reopens an already-declared storyline
  let oneofStart: number | null = null; // GH #278: index in currentSlice.elements where the open `oneof {` began
  let oneofLine = 0;
  // GH #596: `allof {` shares the block machinery — which of the two is open.
  let groupWord: "oneof" | "allof" = "oneof";

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const line = stripComment(rawLines[i]).trim();
    if (line.length === 0) continue;

    // End of a block: an element's field block closes before its slice, and a
    // top-level `type` block closes on its own (it has no enclosing container).
    // A multi-line field block's closing line may itself carry trailing
    // clauses, e.g. `}  note "slices/x.md"` — extract those before dropping
    // the open element. A `type` block supports no clauses at all, so any
    // trailing text after its `}` is a hard parse error.
    if (
      line === "}" ||
      (currentElement && line.startsWith("}")) ||
      (currentTypeDecl && line.startsWith("}")) ||
      (currentEnumDecl && line.startsWith("}"))
    ) {
      if (currentElement) {
        const trailing = line.slice(1).trim();
        if (trailing) {
          const leftover = extractClauses(currentElement, trailing, lineNo);
          if (leftover) {
            throw new ParseError(
              `unrecognized trailing text after '}': '${leftover}'`,
              lineNo,
            );
          }
        }
        currentElement = null;
        continue;
      }
      if (currentTypeDecl) {
        const trailing = line.slice(1).trim();
        if (trailing) {
          throw new ParseError(
            `unrecognized trailing text after '}': '${trailing}' (type declarations support no clauses)`,
            lineNo,
          );
        }
        model.types.push(currentTypeDecl);
        currentTypeDecl = null;
        continue;
      }
      if (currentEnumDecl) {
        const trailing = line.slice(1).trim();
        if (trailing) {
          throw new ParseError(
            `unrecognized trailing text after '}': '${trailing}' (enum declarations support no clauses)`,
            lineNo,
          );
        }
        model.enums.push(currentEnumDecl);
        currentEnumDecl = null;
        continue;
      }
      if (currentSlice && oneofStart !== null) {
        closeOneof(currentSlice, oneofStart, oneofLine, groupWord);
        oneofStart = null;
        continue;
      }
      if (currentSlice) {
        expandAlternativeEvents(currentSlice);
        expandAllOfEvents(currentSlice);
        finishSlice(currentSlice, autoNamed);
        model.slices.push(currentSlice);
        if (currentStoryline) currentStoryline.sliceNames.push(currentSlice.name);
        currentSlice = null;
        continue;
      }
      if (currentStoryline) {
        const trailing = line.slice(1).trim();
        if (trailing) {
          throw new ParseError(
            `unrecognized trailing text after '}': '${trailing}' (storylines support no trailing clauses)`,
            lineNo,
          );
        }
        if (!storylineIsContinuation) model.storylines.push(currentStoryline);
        currentStoryline = null;
        storylineIsContinuation = false;
        continue;
      }
      throw new ParseError("unexpected '}'", lineNo);
    }

    // Inside an open field block: each line is a field declaration — except a line that is
    // itself an element-level `tag <key> from …`/`tag <key> external "…` clause, which reads
    // as a standalone `tag` line's canonical position (after the event's closing `}`, MIL-66)
    // and would otherwise be silently swallowed as junk fields (e.g. a bare identifier list
    // parsed as one-field-per-name) with no diagnostic at all.
    if (currentElement) {
      if (isTagClauseLineShape(line)) {
        throw new ParseError(
          currentElement.kind === "event"
            ? "a `tag` clause belongs after the event's closing '}', not inside its field block " +
                "— move this line below the '}'"
            : "`tag` is only valid on event — identity/composite/external tags describe an " +
                `event's DCB tag, not a ${currentElement.kind} field`,
          lineNo,
        );
      }
      // MIL-265: same guard for a standalone `invariant INV-…` line written inside the block —
      // it would otherwise parse as a junk field. Narrowed to an `INV-` token so a 1.13 field
      // that merely starts with the word (`invariant check: Boolean`) keeps parsing as before.
      if (/^invariant\s+INV-/.test(line)) {
        throw new ParseError(
          "an `invariant` line belongs after the element's closing '}', not inside its field block " +
            "— move this line below the '}'",
          lineNo,
        );
      }
      for (const f of parseInlineFields(line, lineNo, currentElement.kind))
        (currentElement.fields ??= []).push(f);
      continue;
    }

    // Inside an open `type` block: each line is a field declaration too, with the same guard —
    // `tag` is events-only, so a `type` block never has a legal position for it at all.
    if (currentTypeDecl) {
      if (isTagClauseLineShape(line)) {
        throw new ParseError(
          "`tag` is only valid on event — identity/composite/external tags describe an event's " +
            "DCB tag, not a type field",
          lineNo,
        );
      }
      currentTypeDecl.fields.push(...parseInlineFields(line, lineNo, "type-decl"));
      continue;
    }

    // Inside an open `enum` block: each line is one or more comma-separated members (bare
    // identifiers or quoted strings) — no field syntax (no `:`), so no `tag`/`invariant` guard
    // is needed the way `type`'s block needs one.
    if (currentEnumDecl) {
      currentEnumDecl.members.push(...splitQuotedList(line));
      continue;
    }

    const [keyword, ...rest] = splitFirstWord(line);
    const remainder = rest.join(" ").trim();

    // Inside a slice: only element declarations are allowed, plus a standalone `tag ...` line
    // (MIL-66's canonical form), which attaches to the most recently declared element rather
    // than opening one of its own. Checked before the element-keyword gate below since `tag`
    // is not itself an ELEMENT_KEYWORD.
    if (currentSlice) {
      if (keyword === "tag") {
        const target = currentSlice.elements[currentSlice.elements.length - 1];
        if (!target) {
          throw new ParseError(
            "a standalone `tag` line must follow an event declared earlier in this slice",
            lineNo,
          );
        }
        if (target.kind !== "event") {
          throw new ParseError(
            `a standalone \`tag\` line must follow an event — "${target.name}" is a ${target.kind}`,
            lineNo,
          );
        }
        const leftover = extractTagClauses(target, `tag ${remainder}`, lineNo);
        if (leftover) {
          throw new ParseError(`unrecognized trailing text in 'tag' clause: '${leftover}'`, lineNo);
        }
        continue;
      }
      // MIL-265: a standalone `invariant INV-ORD-1 "rule"` line attaches to the most recently
      // declared element, the same continuation-line shape as `tag` above — commands and events
      // only, since an invariant guards the decision that records a fact.
      if (keyword === "invariant") {
        const target = currentSlice.elements[currentSlice.elements.length - 1];
        if (!target || (target.kind !== "command" && target.kind !== "event")) {
          throw new ParseError(
            "`invariant` is only valid after a command or event — a rule guards the decision that records a fact",
            lineNo,
          );
        }
        const inv = parseInvariantLine(remainder, lineNo);
        // GH #278: after a closed `oneof { … }` the rule binds to EVERY alternative (one rule set,
        // only the fact differs); inside the block it binds to the alternative above it. An inline
        // `A | B` lead carries it into every clone when the slice closes (expandAlternativeEvents).
        // GH #596: the same for an all-of group — one decision records all of its events.
        const group =
          oneofStart === null && target.alternativeGroup !== undefined
            ? currentSlice.elements.filter((e) => e.alternativeGroup === target.alternativeGroup)
            : oneofStart === null && target.allOfGroup !== undefined
              ? currentSlice.elements.filter((e) => e.allOfGroup === target.allOfGroup)
              : [target];
        for (const e of group) (e.invariants ??= []).push(structuredClone(inv));
        continue;
      }
      if (keyword === "oneof" || keyword === "allof") {
        if (oneofStart !== null) {
          throw new ParseError(
            keyword === groupWord
              ? `\`${keyword}\` blocks do not nest`
              : // GH #596: "one of (A and B) or C" and "A and one of (B or C)" are not modelled.
                `\`${keyword}\` is not valid inside \`${groupWord}\` — a group is either alternatives (one is recorded) or all-of ` +
                  "(every one is recorded), never both; if the command has two such outcomes, split the decision into two commands",
            lineNo,
          );
        }
        if (remainder !== "{") {
          throw new ParseError(
            keyword === "oneof"
              ? "`oneof` must be written `oneof {` on its own line, with the alternative `event` lines below"
              : "`allof` must be written `allof {` on its own line, with the `event` lines the command records below",
            lineNo,
          );
        }
        oneofStart = currentSlice.elements.length;
        oneofLine = lineNo;
        groupWord = keyword;
        continue;
      }
      if (oneofStart !== null && keyword !== "event") {
        throw new ParseError(
          groupWord === "oneof"
            ? `'${keyword}' is not valid inside a oneof block — it lists alternative \`event\`s of one command (close it with '}')`
            : `'${keyword}' is not valid inside an allof block — it lists the \`event\`s one command records together (close it with '}')`,
          lineNo,
        );
      }
      if (!ELEMENT_KEYWORDS.has(keyword as ElementKind)) {
        throw new ParseError(
          `'${keyword}' is not valid inside a slice (expected ui/command/view/event/automation/processor/saga/translation or '}')`,
          lineNo,
        );
      }
      // An element may open a `{ … }` field block (inline or multi-line). The brace
      // scan is quote-aware: a literal `{`/`}` inside a quoted clause (e.g.
      // `issue "PUT /widgets/{id}"`) is string content, never a block opener (MIL-122).
      const braceAt = indexOfUnquoted(remainder, "{");
      if (braceAt >= 0) {
        const el = parseElement(keyword as ElementKind, remainder.slice(0, braceAt).trim(), lineNo);
        el.fields = [];
        currentSlice.elements.push(el);
        const after = remainder.slice(braceAt + 1);
        const closeAt = indexOfUnquoted(after, "}");
        const inner = closeAt >= 0 ? after.slice(0, closeAt) : after;
        el.fields.push(...parseInlineFields(inner, lineNo, el.kind));
        if (closeAt < 0) {
          currentElement = el; // block stays open across lines
        } else {
          // Clauses may trail the closing brace on the same line, e.g.
          // `event X { a: UUID } issue "..."` — without this, `note`,
          // `issue`, `from`, `@Tag`, and `again` written after an inline
          // fields block were silently discarded (MIL-65, MIL-74).
          const trailing = after.slice(closeAt + 1).trim();
          if (trailing) {
            const leftover = extractClauses(el, trailing, lineNo);
            if (leftover) {
              throw new ParseError(
                `unrecognized trailing text after '{ … }' block: '${leftover}'`,
                lineNo,
              );
            }
          }
        }
        continue;
      }
      currentSlice.elements.push(
        parseElement(keyword as ElementKind, remainder, lineNo),
      );
      continue;
    }

    // Inside a storyline block (outside any slice): only `slice` blocks belong here — storylines
    // group slices, they don't nest and hold no other declaration (GH #277).
    if (currentStoryline && keyword !== "slice") {
      throw new ParseError(
        keyword === "storyline"
          ? "storylines do not nest — close the enclosing storyline with '}' first"
          : `'${keyword}' is not valid inside a storyline (expected 'slice' or '}')`,
        lineNo,
      );
    }

    // Top level.
    switch (keyword) {
      case "storyline": {
        const open = lastIndexOfUnquoted(remainder, "{");
        if (open < 0) {
          // GH #421: no body — a storyline MODEL declaration. Its slices live in their own file
          // (`in "path.em"`, default `<slug>/<slug>.em`), read by model/loadModel.ts and spliced
          // in at this position of the timeline. Only the root declares storylines this way.
          const node = parseStorylineHeader(remainder.trim(), lineNo);
          const dup = model.storylines.find((s) => s.name.trim().toLowerCase() === node.name.trim().toLowerCase());
          if (dup) {
            throw new ParseError(
              `storyline "${node.name}" is already declared at line ${dup.line} — a storyline model file is declared once; ` +
                `a continuation block cannot reopen it`,
              lineNo,
            );
          }
          node.external = true;
          node.file = node.file ?? `${kebabSlug(node.name)}/${kebabSlug(node.name)}.em`;
          node.insertAt = model.slices.length;
          model.storylines.push(node);
          break;
        }
        if (remainder.slice(open + 1).trim().length > 0) {
          throw new ParseError("a storyline's '{' must end its line — declare slices on the lines below", lineNo);
        }
        const node = parseStorylineHeader(remainder.slice(0, open).trim(), lineNo);
        if (node.file !== undefined) throw new ParseError("`in \"path.em\"` belongs on a storyline declaration without a `{ … }` body", lineNo);
        const dup = model.storylines.find((s) => s.name.trim().toLowerCase() === node.name.trim().toLowerCase());
        if (dup?.external) {
          throw new ParseError(
            `storyline "${dup.name}" is a storyline model (declared at line ${dup.line}, slices in ${dup.file}) — ` +
              `its slices belong in that file, not in a block here`,
            lineNo,
          );
        }
        if (dup) {
          // A second block with an already-declared name CONTINUES that storyline (its slices
          // join it, file order preserved). `source`/`after` belong to the first block: a later
          // block may repeat the same value but never change it.
          for (const clause of ["source", "after"] as const) {
            const again = node[clause];
            if (again !== undefined && again.trim() !== (dup[clause] ?? "").trim()) {
              throw new ParseError(
                `storyline-clause-on-continuation: storyline "${dup.name}" (first declared at line ${dup.line}) ` +
                  (dup[clause] === undefined
                    ? `declares no \`${clause}\`; a continuation block cannot add one — put it on the first block`
                    : `declares ${clause} "${dup[clause]}"; a continuation block cannot change it`),
                lineNo,
              );
            }
          }
          currentStoryline = dup;
          storylineIsContinuation = true;
        } else {
          currentStoryline = node;
        }
        break;
      }
      case "model": {
        const header = parseModelHeader(remainder, lineNo);
        model.name = header.name;
        model.owner = header.owner;
        model.namespace = header.namespace;
        model.api = header.api;
        model.nameDeclared = true;
        break;
      }
      case "persona":
        pushUnique(model.personas, unquote(remainder));
        break;
      case "context":
        pushUnique(model.contexts, unquote(remainder));
        break;
      case "slice": {
        // Quote-aware so a literal `{` inside a quoted `source "url"` (or the slice
        // name itself) is never mistaken for the block opener (MIL-122).
        const open = lastIndexOfUnquoted(remainder, "{");
        if (open < 0)
          throw new ParseError("slice must open a block with '{'", lineNo);
        let header = remainder.slice(0, open).trim();

        const node: SliceNode = { name: "", elements: [], line: lineNo };

        // `source "url"` clause (valid on any slice, order-independent relative
        // to the name): a link to the ticket/conversation this slice traces
        // back to, so the intake-loop audit chain is machine-traversable
        // through `em export` instead of living only in prose (MIL-69).
        const sourceClause = extractQuotedClause(header, "source", lineNo);
        if (sourceClause) {
          node.source = sourceClause.value;
          header = sourceClause.rest;
        }

        // GH #287: the name may be omitted on a continuation slice (auto-named at the closing
        // brace, once the elements are known); `finishSlice` rejects it on any other slice.
        node.name = unquote(header);
        if (currentStoryline) node.storyline = currentStoryline.name;
        currentSlice = node;
        break;
      }
      case "arrow":
        model.arrows.push(parseArrow(remainder, lineNo));
        break;
      case "type": {
        const braceAt = indexOfUnquoted(remainder, "{");
        if (braceAt < 0) throw new ParseError("type must open a block with '{'", lineNo);
        const name = unquote(remainder.slice(0, braceAt).trim());
        if (!name) throw new ParseError("type requires a name", lineNo);
        const decl: TypeDeclNode = { name, fields: [], line: lineNo };
        const after = remainder.slice(braceAt + 1);
        const closeAt = indexOfUnquoted(after, "}");
        const inner = closeAt >= 0 ? after.slice(0, closeAt) : after;
        decl.fields.push(...parseInlineFields(inner, lineNo, "type-decl"));
        if (closeAt < 0) {
          currentTypeDecl = decl; // block stays open across lines
        } else {
          const trailing = after.slice(closeAt + 1).trim();
          if (trailing) {
            throw new ParseError(
              `unrecognized trailing text after '{ … }' block: '${trailing}' (type declarations support no clauses)`,
              lineNo,
            );
          }
          model.types.push(decl);
        }
        break;
      }
      case "scalar": {
        // Quote-aware so a literal ':' can't hide inside a quoted name (there's no legitimate
        // reason for one, but the scan should still be consistent with the rest of the parser).
        const colonAt = indexOfUnquoted(remainder, ":");
        if (colonAt < 0) {
          throw new ParseError("scalar must name a base type after ':' (scalar Name: base)", lineNo);
        }
        const name = unquote(remainder.slice(0, colonAt).trim());
        if (!name) throw new ParseError("scalar requires a name", lineNo);
        const base = unquote(remainder.slice(colonAt + 1).trim());
        if (!base) throw new ParseError(`scalar "${name}" requires a base type after ':'`, lineNo);
        const decl: ScalarDeclNode = { name, base, line: lineNo };
        model.scalars.push(decl);
        break;
      }
      case "enum": {
        const braceAt = indexOfUnquoted(remainder, "{");
        if (braceAt < 0) throw new ParseError("enum must open a block with '{'", lineNo);
        const name = unquote(remainder.slice(0, braceAt).trim());
        if (!name) throw new ParseError("enum requires a name", lineNo);
        const decl: EnumDeclNode = { name, members: [], line: lineNo };
        const after = remainder.slice(braceAt + 1);
        const closeAt = indexOfUnquoted(after, "}");
        const inner = closeAt >= 0 ? after.slice(0, closeAt) : after;
        decl.members.push(...splitQuotedList(inner));
        if (closeAt < 0) {
          currentEnumDecl = decl; // block stays open across lines
        } else {
          const trailing = after.slice(closeAt + 1).trim();
          if (trailing) {
            throw new ParseError(
              `unrecognized trailing text after '{ … }' block: '${trailing}' (enum declarations support no clauses)`,
              lineNo,
            );
          }
          model.enums.push(decl);
        }
        break;
      }
      default:
        throw new ParseError(`unknown keyword '${keyword}'`, lineNo);
    }
  }

  if (oneofStart !== null) {
    throw new ParseError(`\`${groupWord}\` block is missing a closing '}'`, oneofLine);
  }
  if (currentElement) {
    throw new ParseError(
      `field block for "${currentElement.name}" is missing a closing '}'`,
      currentElement.line,
    );
  }
  if (currentTypeDecl) {
    throw new ParseError(
      `type "${currentTypeDecl.name}" is missing a closing '}'`,
      currentTypeDecl.line,
    );
  }
  if (currentEnumDecl) {
    throw new ParseError(
      `enum "${currentEnumDecl.name}" is missing a closing '}'`,
      currentEnumDecl.line,
    );
  }
  if (currentSlice) {
    throw new ParseError(
      `slice "${currentSlice.name}" is missing a closing '}'`,
      currentSlice.line,
    );
  }
  if (currentStoryline) {
    throw new ParseError(
      `storyline "${currentStoryline.name}" is missing a closing '}'`,
      currentStoryline.line,
    );
  }
  if (!model.name) {
    model.name = DEFAULT_MODEL_NAME;
    model.nameDeclared = false;
  }

  // GH #287: a `shown on "Screen"` takes its persona from the screen's own declaration, so the
  // screen must be declared (as a `ui`) somewhere in the model.
  const screens = new Set(model.slices.flatMap((sl) => sl.elements.filter((e) => e.kind === "ui").map((e) => e.name)));
  for (const sl of model.slices)
    for (const el of sl.elements)
      if (el.shownOn !== undefined && !screens.has(el.shownOn))
        throw new ParseError(
          `\`shown on "${el.shownOn}"\` names a screen declared nowhere in the model — declare \`ui ${el.shownOn} @Persona\` in a slice (it supplies the persona)`,
          el.line,
        );
  return model;
}

/**
 * `model "Name" [owner "Team"[, "Team 2" …]] [namespace "Name"] [api per-resource]` (MIL-235,
 * GH #611, GH #612). A clause is only recognized AFTER the name — immediately after a quoted
 * name's closing quote, or anywhere in an unquoted one (`model Checkout owner "Storefront team"`)
 * — so a quoted name that merely contains a clause word (`model "Owner Portal"`,
 * `model "Namespace Tools"`, `model "Public api"`) is never split. The clauses are read left to
 * right, each at most once, in any order. Owners are free quoted text, kept as written: the
 * handle shape (`@org/team`) is MIL-234's to define, not the parser's. `namespace` is the
 * TypeSpec namespace `em api generate` writes instead of the model name; it must be a legal one
 * (`parseNamespaceValue`). `api` takes one bare word and the only value is `per-resource`: any
 * other value is a parse error. After an UNQUOTED name `api` is a clause only when its value
 * starts with `per-`, so `model Payments api gateway` keeps its name. Anything after a quoted
 * name that is NOT a clause keeps the pre-1.14 behaviour (the whole remainder is the name) so no
 * model that parsed before parses differently now.
 */
function parseModelHeader(
  remainder: string,
  line: number,
): { name: string; owner: string[]; namespace: string | null; api: "per-resource" | null } {
  const plain = { name: unquote(remainder), owner: [] as string[], namespace: null, api: null };
  let nameEnd = 0;
  if (remainder.startsWith('"')) {
    const close = matchQuote(remainder, 0);
    if (close < 0) return plain;
    nameEnd = close + 1;
  }
  // Where the first clause starts: right after a quoted name, or at the first clause keyword
  // of an unquoted one.
  let at: number;
  if (nameEnd > 0) {
    if (!/^\s+(?:(?:owner|namespace)\s+"|api(?:\s|$))/.test(remainder.slice(nameEnd))) return plain;
    at = nameEnd;
  } else {
    const first = remainder.match(/(?:^|\s)(?:(?:owner|namespace)\s+(?=")|api\s+per-\S*(?=\s|$))/);
    if (!first || first.index === undefined) return plain;
    at = first.index;
  }
  const prefix = remainder.slice(0, at);
  let owner: string[] | null = null;
  let namespace: string | null = null;
  let api: "per-resource" | null = null;
  let last: "owner" | "namespace" | "api" = "owner";
  for (;;) {
    const kw = remainder.slice(at).match(/^\s*(?:(owner|namespace)\s+(?=")|(api)(?:\s+([^\s"]\S*))?(?=\s|$))/);
    if (!kw) break;
    if (kw[2] !== undefined) {
      const value = kw[3];
      // After an unquoted name only `api per-…` is a clause; other text joins the name.
      if (nameEnd === 0 && !(value ?? "").startsWith("per-")) break;
      if (api !== null) break; // a repeat is trailing junk
      if (value !== "per-resource") {
        throw new ParseError(
          value === undefined
            ? "`api` needs a value — the only one is `per-resource` (`model \"Name\" api per-resource`)"
            : `unknown \`api\` value '${value}' — the only one is \`per-resource\` (\`model "Name" api per-resource\`)`,
          line,
        );
      }
      api = "per-resource";
      at += kw[0].length;
      last = "api";
      continue;
    }
    const keyword = kw[1] as "owner" | "namespace";
    if (keyword === "owner" ? owner !== null : namespace !== null) break; // a repeat is trailing junk
    let idx = at + kw[0].length;
    const values: string[] = [];
    for (;;) {
      const close = matchQuote(remainder, idx);
      if (close < 0) throw new ParseError(`unterminated string literal in '${keyword}' clause`, line);
      values.push(decodeQuoted(remainder.slice(idx + 1, close)));
      idx = close + 1;
      const comma = remainder.slice(idx).match(/^\s*,\s*(?=")/);
      if (!comma) break;
      idx += comma[0].length;
    }
    at = idx;
    last = keyword;
    if (keyword === "owner") {
      owner = values.map((v) => v.trim());
    } else {
      if (values.length > 1) {
        throw new ParseError("`namespace` takes one name — a model's contract has one namespace", line);
      }
      namespace = parseNamespaceValue(values[0], line);
    }
  }
  const rest = remainder.slice(at).trim();
  if (nameEnd > 0 && rest.length > 0) {
    throw new ParseError(`unrecognized text after the \`${last}\` clause: '${rest}'`, line);
  }
  if (owner !== null && owner.some((o) => o.length === 0)) {
    throw new ParseError("`owner` needs a non-empty team name in every quoted entry", line);
  }
  // An unquoted name is the bare words around the clauses (text after them joins the name, as
  // it has since 1.14).
  const name = unquote(nameEnd > 0 ? prefix : `${prefix} ${rest}`.trim());
  return { name, owner: owner ?? [], namespace, api };
}

/** Words TypeSpec reserves; none can be a namespace segment. From the TypeSpec language's
 *  keyword and reserved-keyword lists. Matching is case-sensitive, as TypeSpec's is, so
 *  `Model` and `Namespace` are legal. */
const TYPESPEC_RESERVED_WORDS = new Set([
  // keywords
  "import", "model", "scalar", "namespace", "using", "op", "enum", "alias", "is", "interface",
  "union", "projection", "else", "if", "dec", "fn", "const", "init", "extern", "extends", "true",
  "false", "return", "void", "never", "unknown", "valueof", "typeof",
  // reserved for future use
  "statemachine", "macro", "package", "metadata", "env", "arg", "declare", "array", "struct",
  "record", "module", "mod", "sym", "context", "prop", "property", "scenario", "pub", "sub",
  "typeref", "trait", "this", "self", "super", "keyof", "with", "implements", "impl", "satisfies",
  "flag", "auto", "partial", "private", "public", "protected", "internal", "sealed", "local",
  "async",
]);

/**
 * The value of a header `namespace "…"` clause (GH #611): one TypeSpec namespace name, written
 * exactly as it will appear after `namespace` in the generated contract. One or more
 * identifiers joined by dots (`OperationsApi`, `Acme.Operations`); each identifier is ASCII
 * letters, digits and `_`, does not start with a digit, and is not a word TypeSpec reserves.
 * The value is used as written — never re-cased — so what the model says is what the contract
 * says. A parse error rather than a validate rule: nothing useful can be generated from a
 * namespace TypeSpec would refuse.
 */
function parseNamespaceValue(raw: string, line: number): string {
  const value = raw.trim();
  const shape =
    "a TypeSpec namespace name: identifiers of letters, digits and `_` (not starting with a digit), " +
    'joined by dots, e.g. `namespace "OperationsApi"` or `namespace "Acme.Operations"`';
  if (value.length === 0) throw new ParseError(`\`namespace\` needs ${shape}`, line);
  const segments = value.split(".");
  if (!segments.every((seg) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(seg))) {
    throw new ParseError(`\`namespace "${value}"\` is not ${shape}`, line);
  }
  const reserved = segments.find((seg) => TYPESPEC_RESERVED_WORDS.has(seg));
  if (reserved !== undefined) {
    throw new ParseError(
      `\`namespace "${value}"\` uses \`${reserved}\`, a word TypeSpec reserves — pick another name (TypeSpec is case-sensitive, so \`${reserved[0].toUpperCase()}${reserved.slice(1)}\` is fine)`,
      line,
    );
  }
  return value;
}

/**
 * `storyline "Name" [source "url"] [after "Other"]` (GH #277) — the header text before the
 * block's `{`. The name comes first (quoted, or the bare words before the first clause); the
 * `source` clause reuses the slice header's `source "url"` grammar and `after` takes a quoted
 * storyline name. Clauses are order-independent after the name.
 */
function parseStorylineHeader(header: string, line: number): StorylineNode {
  let nameText = header;
  let tail = "";
  const quotedName = header.startsWith('"');
  if (quotedName) {
    const close = matchQuote(header, 0);
    if (close < 0) throw new ParseError("unterminated string literal in storyline name", line);
    nameText = header.slice(0, close + 1);
    tail = header.slice(close + 1).trim();
  }
  const node: StorylineNode = { name: "", sliceNames: [], line };
  let rest = quotedName ? tail : nameText;
  const sourceClause = extractQuotedClause(rest, "source", line);
  if (sourceClause) {
    node.source = sourceClause.value;
    rest = sourceClause.rest;
  }
  const afterClause = extractQuotedClause(rest, "after", line);
  if (afterClause) {
    node.after = afterClause.value;
    rest = afterClause.rest;
  }
  // GH #421: `in "path.em"` — where a storyline model's slices live (relative to the root).
  const inClause = extractQuotedClause(rest, "in", line);
  if (inClause) {
    if (!inClause.value.trim()) throw new ParseError("`in` needs a non-empty file path", line);
    node.file = inClause.value.trim();
    rest = inClause.rest;
  }
  if (quotedName) {
    if (rest.length > 0) throw new ParseError(`unrecognized text in storyline header: '${rest}'`, line);
    node.name = unquote(nameText);
  } else {
    node.name = unquote(rest);
  }
  if (!node.name.trim()) throw new ParseError("storyline requires a name", line);
  if (node.after !== undefined && !node.after.trim()) {
    throw new ParseError("`after` needs a non-empty storyline name", line);
  }
  return node;
}

/** One `consumes` ref: `<modelKey>:<event|view>.<slug>` — the same shape
 *  `model/qualifiedRef.ts`'s `CONTRACT_REF_RE` anchors (kept as a source fragment here so the
 *  clause regex can embed it unanchored). */
const CONSUMES_REF = "[a-z0-9]+(?:-[a-z0-9]+)*(?:~\\d+)?:(?:event|view)\\.[a-z0-9]+(?:-[a-z0-9]+)*";

/** `consumes ref[, ref …]` — the whole well-formed clause, bounded on the right by whitespace
 *  or end of text so a ref can never run into a following word. */
const CONSUMES_RE = new RegExp(`(?:^|\\s)consumes\\s+(${CONSUMES_REF}(?:\\s*,\\s*${CONSUMES_REF})*)(?=\\s|$)`);

/** What is left when a `consumes` clause was attempted but is not well-formed: the keyword
 *  followed by something carrying a `:` (the ref separator). A plain word `consumes` in a free-
 *  text name (`automation Billing consumes credits`) has no colon and stays part of the name. */
const CONSUMES_LEFTOVER_RE = /(?:^|\s)consumes\s+([^\s"]*:[^\s"]*)/;

/** GH #278: expand each `event A | B @Ctx` lead into one full event per alternative, in
 *  declaration order, all sharing the lead's clauses and field block (cloned) and tagged with
 *  the same `alternativeGroup` (the lead's name; model/model.ts turns it into the lead's id).
 *  Standalone `invariant` lines were attached to the lead and are cloned to every alternative. */
function expandAlternativeEvents(slice: SliceNode): void {
  if (!slice.elements.some((e) => e.alternativeNames)) return;
  const out: ElementNode[] = [];
  for (const el of slice.elements) {
    const names = el.alternativeNames;
    if (!names) {
      out.push(el);
      continue;
    }
    delete el.alternativeNames;
    el.alternativeGroup = el.name;
    out.push(el);
    for (const name of names) {
      out.push({
        ...structuredClone(el),
        name,
        alternativeGroup: el.name,
      });
    }
  }
  slice.elements = out;
}

/** GH #596: expand each `event A & B @Ctx` lead into one full event per name, exactly as
 *  `expandAlternativeEvents` does for `|`, tagged with the same `allOfGroup` instead. */
function expandAllOfEvents(slice: SliceNode): void {
  if (!slice.elements.some((e) => e.allOfNames)) return;
  const out: ElementNode[] = [];
  for (const el of slice.elements) {
    const names = el.allOfNames;
    if (!names) {
      out.push(el);
      continue;
    }
    delete el.allOfNames;
    el.allOfGroup = el.name;
    out.push(el);
    for (const name of names) out.push({ ...structuredClone(el), name, allOfGroup: el.name });
  }
  slice.elements = out;
}

/** GH #278: close a `oneof { event A @Ctx { … } event B @Ctx { … } }` block — its elements are the
 *  alternatives: each keeps its own clauses and fields, all must share one context. GH #596: an
 *  `allof { … }` block closes the same way; its events are all recorded by the one command. */
function closeOneof(slice: SliceNode, start: number, openLine: number, word: "oneof" | "allof"): void {
  const alts = slice.elements.slice(start);
  if (alts.length < 2) {
    throw new ParseError(
      word === "oneof" ? "a `oneof` block needs at least two alternative `event`s" : "an `allof` block needs at least two `event`s",
      openLine,
    );
  }
  for (const a of alts) {
    if (a.alternativeNames) {
      throw new ParseError(
        word === "oneof"
          ? "`event A | B` is the inline form — inside `oneof { … }` write one `event` per line"
          : "`event A | B` (alternatives) is not valid inside `allof { … }` — a group is either alternatives or all-of, never both",
        a.line,
      );
    }
    if (a.allOfNames) {
      throw new ParseError(
        word === "allof"
          ? "`event A & B` is the inline form — inside `allof { … }` write one `event` per line"
          : "`event A & B` (all-of) is not valid inside `oneof { … }` — a group is either alternatives or all-of, never both",
        a.line,
      );
    }
  }
  const ctx = alts[0].context ?? "";
  for (const a of alts) {
    if ((a.context ?? "") !== ctx) {
      const where = `("${a.name}" is on @${a.context ?? "(default)"}, "${alts[0].name}" on @${alts[0].context ?? "(default)"})`;
      throw new ParseError(
        word === "oneof"
          ? `alternatives share one context ${where} — ` +
            "for outcomes on different contexts use separate `event` lines (a fan, docs/timeline.md Law 1)"
          : `the events of an \`allof\` block share one context ${where} — events on different contexts need no group: ` +
            "write them as separate `event` lines (a fan, docs/timeline.md Law 1)",
        a.line,
      );
    }
  }
  if (word === "allof") {
    const seen = new Set<string>();
    for (const a of alts) {
      const k = a.name.trim().toLowerCase().replace(/\s+/g, " ");
      if (seen.has(k)) throw new ParseError(`an \`allof\` block lists "${a.name}" twice — one command records an event once`, a.line);
      seen.add(k);
    }
    for (const a of alts) a.allOfGroup = alts[0].name;
    return;
  }
  for (const a of alts) a.alternativeGroup = alts[0].name;
}

function parseElement(
  kind: ElementKind,
  raw: string,
  line: number,
): ElementNode {
  const node: ElementNode = { kind, name: "", line };
  const rest = extractClauses(node, raw, line);
  // GH #278: `event A | B @Ctx` — alternative events of one command on one context. `|` is
  // never part of a name in the unquoted form; a quoted name (`"A | B"`) keeps it literally.
  const SHARED_CTX =
    "alternatives share one context — write `event A | B @Context`; for outcomes on different contexts use " +
    "separate `event` lines (a fan, docs/timeline.md Law 1)";
  if (kind === "event" && (node.context ?? "").includes("|")) throw new ParseError(SHARED_CTX, line);
  // GH #596: `event A & B @Ctx` — one command records every one of them, on one context. Like
  // `|`, `&` is never part of an unquoted event name (from 1.25.0); a quoted name keeps it.
  const ALLOF_CTX =
    "the events of an all-of line share one context — write `event A & B @Context`; events on different contexts " +
    "need no `&`: write them as separate `event` lines (a fan, docs/timeline.md Law 1)";
  const QUOTE_AMP = 'to keep a literal `&` in one event\'s name, quote the name (`event "Terms & Conditions Accepted"`)';
  // `event A @X & B @Y`: the trailing-tag match took everything after the first `@` as the context.
  if (kind === "event" && /&.*\s@\S/.test(node.context ?? "")) throw new ParseError(ALLOF_CTX, line);
  if (kind === "event" && indexOfUnquoted(rest, "&") >= 0) {
    if (indexOfUnquoted(rest, "|") >= 0) {
      throw new ParseError(
        "`|` and `&` cannot be mixed on one `event` line — a group is either alternatives (`A | B`, one is recorded) or " +
          `all-of (\`A & B\`, every one is recorded); ${QUOTE_AMP}`,
        line,
      );
    }
    const names: string[] = [];
    let tail = rest;
    for (;;) {
      const at = indexOfUnquoted(tail, "&");
      names.push(unquote(at < 0 ? tail : tail.slice(0, at)));
      if (at < 0) break;
      tail = tail.slice(at + 1);
    }
    if (rest.split("&").slice(0, -1).some((part) => /(^|\s)@\S/.test(part))) throw new ParseError(ALLOF_CTX, line);
    if (names.some((n) => !n)) {
      throw new ParseError(`an all-of line needs an event name on both sides of every '&' — ${QUOTE_AMP}`, line);
    }
    const seen = new Set<string>();
    for (const n of names) {
      const k = n.trim().toLowerCase().replace(/\s+/g, " ");
      if (seen.has(k)) throw new ParseError(`an all-of line lists "${n}" twice — one command records an event once`, line);
      seen.add(k);
    }
    node.name = names[0];
    node.allOfNames = names.slice(1);
    return node;
  }
  if (kind === "event" && indexOfUnquoted(rest, "|") >= 0) {
    const names: string[] = [];
    let tail = rest;
    for (;;) {
      const at = indexOfUnquoted(tail, "|");
      names.push(unquote(at < 0 ? tail : tail.slice(0, at)));
      if (at < 0) break;
      tail = tail.slice(at + 1);
    }
    if (rest.split("|").slice(0, -1).some((part) => /(^|\s)@\S/.test(part))) throw new ParseError(SHARED_CTX, line);
    if (names.some((n) => !n)) {
      throw new ParseError("an alternative-events line needs a name on both sides of every '|'", line);
    }
    node.name = names[0];
    node.alternativeNames = names.slice(1);
    return node;
  }
  node.name = unquote(rest);
  if (!node.name) throw new ParseError(`${kind} requires a name`, line);
  return node;
}

/**
 * Pulls a `keyword "A", "B", ...` clause out of `rest`: `keywordPattern` (a regex source
 * fragment, e.g. `renamed\\s+from`) must be immediately followed by an opening quote, then a
 * quoted item, optionally followed by `,` + another quoted item, repeated for as many items as
 * are actually there. Unlike `extractQuotedClause`, this is deliberately NOT greedy to
 * end-of-line: it stops consuming as soon as the text after a closing quote isn't `, "` — so a
 * trailing `@Tag`/`public`/`{ … }` on the same line is left in `rest` for its own clause to
 * find (MIL-68's `renamed from "Old" @Payment { … }` needs the list to end cleanly before
 * `@Payment`). `keywordLabel` is the human-readable name used in the unterminated-string error.
 * Returns `null` if `keywordPattern` isn't immediately followed by a quote (clause absent).
 */
function extractQuotedListClause(
  rest: string,
  keywordPattern: string,
  keywordLabel: string,
  line: number,
): { values: string[]; rest: string } | null {
  const kwMatch = rest.match(new RegExp(`(?:^|\\s)${keywordPattern}\\s+(?=")`));
  if (!kwMatch || kwMatch.index === undefined) return null;
  let idx = kwMatch.index + kwMatch[0].length;
  const values: string[] = [];
  for (;;) {
    const close = matchQuote(rest, idx);
    if (close < 0)
      throw new ParseError(`unterminated string literal in '${keywordLabel}' clause`, line);
    values.push(decodeQuoted(rest.slice(idx + 1, close)));
    idx = close + 1;
    const commaMatch = rest.slice(idx).match(/^\s*,\s*(?=")/);
    if (!commaMatch) break;
    idx += commaMatch[0].length;
  }
  return {
    values,
    rest: (rest.slice(0, kwMatch.index) + rest.slice(idx)).trim(),
  };
}

/**
 * Pulls a `keyword "value"` clause out of `rest`, case-insensitively, honouring
 * `\"`/`\\` escapes inside the string (decoded in the returned `value`) and a
 * literal `{`/`}`/`#` anywhere inside it — string content is never re-interpreted
 * as block or comment syntax (MIL-122). Returns `null` if `keyword` isn't
 * immediately followed by an opening quote (clause absent; same as a failed regex
 * match, e.g. `keyword` appearing only as part of the element's free-text name).
 * Throws if the string never finds its closing quote, naming the real cause
 * instead of surfacing as a confusing downstream "unrecognized trailing text".
 */
function extractQuotedClause(
  rest: string,
  keyword: string,
  line: number,
): { value: string; rest: string } | null {
  const kwMatch = rest.match(new RegExp(`(?:^|\\s)${keyword}\\s+(?=")`, "i"));
  if (!kwMatch || kwMatch.index === undefined) return null;
  const openIdx = kwMatch.index + kwMatch[0].length;
  const closeIdx = matchQuote(rest, openIdx);
  if (closeIdx < 0)
    throw new ParseError(`unterminated string literal in '${keyword}' clause`, line);
  return {
    value: decodeQuoted(rest.slice(openIdx + 1, closeIdx)),
    rest: (rest.slice(0, kwMatch.index) + rest.slice(closeIdx + 1)).trim(),
  };
}

/** `extractQuotedClause` with a case-sensitive keyword — for a clause added after element
 *  names were already free text, so a title-cased word in a name is never taken for it. */
function extractQuotedClauseExact(
  rest: string,
  keyword: string,
  line: number,
): { value: string; rest: string } | null {
  const kwMatch = rest.match(new RegExp(`(?:^|\\s)${keyword}\\s+(?=")`));
  if (!kwMatch || kwMatch.index === undefined) return null;
  const openIdx = kwMatch.index + kwMatch[0].length;
  const closeIdx = matchQuote(rest, openIdx);
  if (closeIdx < 0) throw new ParseError(`unterminated string literal in '${keyword}' clause`, line);
  return {
    value: decodeQuoted(rest.slice(openIdx + 1, closeIdx)),
    rest: (rest.slice(0, kwMatch.index) + " " + rest.slice(closeIdx + 1)).trim(),
  };
}

/**
 * Pulls `note`/`issue`/`divergence`/`from`/`public`/`@Tag`/`again` clauses out
 * of `raw`, applying each to `node` and returning whatever text is left (the
 * element's name, when called on the text before a `{ … }` block —
 * otherwise anything unrecognized).
 *
 * Shared by `parseElement` (clauses before an inline field block, or on an
 * element with no field block at all) and the field-block handling in
 * `parse()` (clauses trailing a `{ … }` block's closing `}`, inline or
 * multi-line) — trailing clauses are matched the same way as leading ones so
 * `note`/`issue`/`divergence`/etc. are never silently dropped just because
 * they come after the fields.
 */
function extractClauses(
  node: ElementNode,
  raw: string,
  line: number,
): string {
  let rest = raw;

  // `note "path.md"` clause (valid on any element). Pulled off first because
  // the `from` clause below greedily consumes to end-of-line.
  const noteClause = extractQuotedClause(rest, "note", line);
  if (noteClause) {
    node.note = noteClause.value;
    rest = noteClause.rest;
  }

  // `issue "text"` clause (valid on any element): an open question flagged red on
  // the diagram, distinct from `note`'s file link. Extracted the same way, before
  // `from`, for the same reason.
  const issueClause = extractQuotedClause(rest, "issue", line);
  if (issueClause) {
    node.issue = issueClause.value;
    rest = issueClause.rest;
  }

  // `divergence "text"` clause (valid on any element): a reasoned, ratified
  // deviation between this element and its implementation — the *resolved*
  // sibling of `issue`'s open question. Extracted the same way, before
  // `from`, for the same reason.
  const divergenceClause = extractQuotedClause(rest, "divergence", line);
  if (divergenceClause) {
    node.divergence = divergenceClause.value;
    rest = divergenceClause.rest;
  }

  // Element-level `tag` clause(s) (event only, MIL-66): `tag <key> from a, b` (composite) or
  // `tag <key> external "text"` (external). Extracted before `from` below — though the two
  // never actually collide (this `from` is an unquoted bare-identifier list, the view/reaction
  // `from` below requires a quote immediately after — see `extractTagClauses`) — so both belong
  // in this same note/issue/divergence "extract before `from`" cluster. May match more than
  // once: `tag` clauses accumulate, unlike every other clause here.
  rest = extractTagClauses(node, rest, line);

  // `renamed from "Old1", "Old2"` clause (event or command only, MIL-68): the prior name(s)
  // this element was known as, for payload-conversion codegen. Extracted here, before the
  // plain `from` clause below, because `renamed from` itself ends in the word `from` — the
  // general clause's `from\s+(?=")` regex would otherwise match the `from "..."` inside this
  // one's own text. Non-greedy (see `extractQuotedListClause`), so a trailing `@Context`/
  // `public`/`{ … }` on the same header line is untouched. `em diff` deliberately does not
  // read this — it stays remove+add, no-inference (see docs/dsl.md).
  const renamedFromClause = extractQuotedListClause(rest, "renamed\\s+from", "renamed from", line);
  if (renamedFromClause) {
    if (node.kind !== "event" && node.kind !== "command")
      throw new ParseError(
        "`renamed from` is only valid on event or command — only elements with a wire/API " +
          "identity can be renamed",
        line,
      );
    node.renamedFrom = renamedFromClause.values;
    rest = renamedFromClause.rest;
  }

  // `loops-to "View"` clause(s) (event only, MIL-199): the name of an earlier read model this
  // event re-feeds — a poll/retry loop the timeline's forward-only `from`/`arrow` can't
  // express. Case-sensitive and quote-anchored, same discipline as `from` below (MIL-82): a
  // title-cased free-text event name (`event Widget Loops To Cabinet`) never collides, since
  // the hyphenated lowercase keyword never appears in it. Repeatable — `loops-to "A" loops-to
  // "B"` — so this loops on the extraction itself (unlike every single-shot clause above),
  // accumulating each hit's values onto `node.loopsTo` in declaration order. Extracted before
  // the plain `from` clause below only by convention (the two never actually collide: this
  // one is event-only, `from` is view/reaction-only). No arrow is ever drawn for this — see
  // `render/drawNotes.ts`'s legend instead.
  for (;;) {
    const loopsToClause = extractQuotedListClause(rest, "loops-to", "loops-to", line);
    if (!loopsToClause) break;
    if (node.kind !== "event")
      throw new ParseError(
        "`loops-to` is only valid on event — only a recorded fact can re-feed an earlier read model",
        line,
      );
    node.loopsTo = [...(node.loopsTo ?? []), ...loopsToClause.values];
    rest = loopsToClause.rest;
  }

  // `consumes <modelKey>:<kind>.<slug>[, …]` clause(s) (translation only, MIL-235): the other
  // models' `public` event/view this boundary-crossing reaction binds to. Unquoted refs, so it
  // is extracted here — BEFORE the greedy-to-EOL `from "…"` below (which would swallow it) and
  // BEFORE `public` (whose lookahead needs `again`/`@`/EOL after it). Repeatable like
  // `loops-to`; values accumulate in declaration order. Grammar only: whether the ref names a
  // real public element is `em system`'s question (compile isolation, MIL-194).
  for (;;) {
    const m = rest.match(CONSUMES_RE);
    if (!m || m.index === undefined) break;
    if (node.kind !== "translation") throw consumesKindError(line);
    node.consumes = [...(node.consumes ?? []), ...m[1].split(",").map((r) => r.trim())];
    rest = (rest.slice(0, m.index) + rest.slice(m.index + m[0].length)).trim();
  }
  const badConsumes = rest.match(CONSUMES_LEFTOVER_RE);
  if (badConsumes) {
    if (node.kind !== "translation") throw consumesKindError(line);
    throw new ParseError(
      `malformed \`consumes\` ref '${badConsumes[1]}' — expected <modelKey>:<kind>.<slug> with kind event or view, ` +
        "comma-separated (e.g. `consumes checkout:event.order-submitted`)",
      line,
    );
  }

  // `resource Orders` / `resource "Order Management"` (view only, GH #612): the context whose
  // resource this read model belongs to in a per-resource contract. Extracted here, before the
  // greedy-to-EOL `from "…"` below. The quoted form is unambiguous. The bare form is one word,
  // and only at a clause position (before `from "`/`updates from "`/`public`/`again`, or at the
  // end), lowercase like every other clause keyword — so `view Resource Usage` is a name. On any
  // other element kind the bare words stay part of the free-text name (`event Released resource
  // lock`); the quoted form there is an error, since nothing else could have been meant.
  const quotedResource = extractQuotedClauseExact(rest, "resource", line);
  if (quotedResource) {
    if (node.kind !== "view")
      throw new ParseError("`resource` is only valid on view — a command's resource is always its own context", line);
    if (quotedResource.value.trim().length === 0)
      throw new ParseError("`resource` needs a context name", line);
    node.resource = quotedResource.value.trim();
    rest = quotedResource.rest;
  } else if (node.kind === "view") {
    const bare = rest.match(
      /(?:^|\s)resource\s+([^\s"@][^\s"]*)(?=\s+(?:updates\s+)?from\s+"|\s+public(?:\s|$)|\s+again\s*$|\s*$)/,
    );
    if (bare && bare.index !== undefined) {
      node.resource = bare[1];
      rest = (rest.slice(0, bare.index) + rest.slice(bare.index + bare[0].length)).trim();
    }
  }

  // `shown on "Screen"` (view … again only, GH #287): names the consumer screen of the
  // continuation column synthesized from an `again` line inside an ordinary slice. Quote-anchored
  // like `from`, and extracted before it (whose operand runs to end of line).
  const shownOnClause = extractQuotedClause(rest, "shown\\s+on", line);
  if (shownOnClause) {
    if (node.kind !== "view")
      throw new ParseError("`shown on` is only valid on `view … again` written inside an ordinary slice", line);
    node.shownOn = shownOnClause.value;
    rest = shownOnClause.rest;
  }

  // `updates from "A", "B"` clause (view only): the events that change or remove rows the view
  // already owns, as opposed to `from`, the events that put work on the list. Extracted here,
  // before the plain `from` clause below, for the same reason `renamed from` is — it ends in
  // the word `from`. Non-greedy, so `view X from "A" updates from "B"` and the reverse order
  // both leave a clean `from "A"` behind. The names are folded into `node.from` after that
  // clause is read (see `node.updatesFrom` in ast.ts): the model keeps knowing every source.
  const updatesFromClause = extractQuotedListClause(rest, "updates\\s+from", "updates from", line);
  if (updatesFromClause) {
    if (node.kind !== "view")
      throw new ParseError(
        "`updates from` is only valid on view — only a read model has rows for an event to keep current",
        line,
      );
    node.updatesFrom = updatesFromClause.values;
    rest = updatesFromClause.rest;
  }

  // `from "A", "B"` clause (views and reactions). The keyword is case-sensitive
  // and its operand must open with a quote, so a capitalized `From` — or a bare
  // lowercase `from` — inside an element name (`event Widget Removed From
  // Cabinet`, `view Requests from partners from "Request Submitted"`) folds
  // into the free-text name instead of being mistaken for the clause.
  const fromMatch = rest.match(/(?:^|\s)from\s+(?=")(.+)$/);
  if (fromMatch && fromMatch.index !== undefined) {
    if (node.kind !== "view" && !AUTOMATION_KINDS.has(node.kind))
      throw new ParseError(
        "`from` is only valid on view or a reaction (automation/processor/saga/translation)",
        line,
      );
    if (hasUnterminatedQuote(fromMatch[1]))
      throw new ParseError("unterminated string literal in 'from' clause", line);
    node.from = splitQuotedList(fromMatch[1]);
    rest = rest.slice(0, fromMatch.index).trim();
  }
  // Fold the `updates from` names into `from` (after the `from` names, once each): clauses are
  // extracted from the header line and again from whatever trails an inline `{ … }` block,
  // so only the call that found the clause folds, and a name already in `from` is not repeated.
  if (updatesFromClause) {
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
    const have = new Set((node.from ?? []).map(norm));
    for (const v of updatesFromClause.values) if (!have.has(norm(v))) (node.from ??= []).push(v);
  }

  // `public` clause (command, event or view): marks this element as part of the published
  // integration surface — a command as the write API (MIL-237), an event as an AsyncAPI-style
  // contract, a view as the response shape of a public read API/webhook another team or
  // service consumes — as opposed to an internal-only command, fact or read model. Checked here, before `@Tag`/`again`, so `public` may be
  // written either as the true last token, immediately before a trailing `@Tag` (event), or
  // immediately before a trailing `again` (view) — either way the later token ends up the
  // trailing-most once `public` is excised, which is what those blocks below require.
  // Anywhere else in the line, a bare `public` is left alone and folds into the free-
  // text name, same as any other unrecognized word (matching `again`'s discipline).
  // Case-sensitive, like the top-level keyword table, so a title-cased `Public`
  // in a name (`event Account Made Public`) is never taken as the marker.
  const publicMatch = rest.match(/(?:^|\s)public(?=\s+again\s*$|\s+@\S.*$|\s*$)/);
  if (publicMatch && publicMatch.index !== undefined) {
    if (node.kind !== "command" && node.kind !== "event" && node.kind !== "view")
      throw new ParseError(
        "`public` is only valid on command, event or view — only the write API, recorded facts " +
          "and read models are promoted to the integration surface",
        line,
      );
    node.public = true;
    rest = (rest.slice(0, publicMatch.index) + rest.slice(publicMatch.index + publicMatch[0].length)).trim();
  }

  // Trailing `@Tag` (persona for ui, context for event). Captures everything from `@` to
  // end of line, not just the first word, so a multi-word persona/context (`@Pax8 Admin`,
  // declared as `persona Pax8 Admin` — declarations are already free multi-word text, see
  // the top-level `persona`/`context` handling) resolves correctly instead of silently
  // failing to match. A failed match here doesn't error — the `@`-prefixed text just folds
  // into the free-text name — so unquoted multi-word tags used to fail *silently*: the
  // element's `persona`/`context` stayed unset, and normalization's fallback (first-declared
  // persona/context) accepted it without complaint. Safe to capture greedily to end of line
  // because every clause that can trail an element (`note`/`issue`/`divergence`/`from`/
  // `public`) is already stripped from `rest` by this point; `again` is view-only and never
  // co-occurs with a tag (ui/event only).
  const tagMatch = rest.match(/(?:^|\s)@(\S.*?)\s*$/);
  if (tagMatch && tagMatch.index !== undefined) {
    const tag = tagMatch[1];
    if (node.kind === "ui") node.persona = tag;
    else if (node.kind === "event") node.context = tag;
    else
      throw new ParseError(
        `'@${tag}' tag is only valid on ui (persona) or event (context)`,
        line,
      );
    rest = rest.slice(0, tagMatch.index).trim();
  }

  // Trailing `again` (view only): a later timeline instance of an existing read model —
  // the Event Modeling device for keeping arrows forward as a view evolves.
  // Case-sensitive for the same reason as `public`: `view Backlog Again` is a name.
  const againMatch = rest.match(/(?:^|\s)again$/);
  if (againMatch && againMatch.index !== undefined) {
    if (node.kind !== "view")
      throw new ParseError("`again` is only valid on view — read models are the only elements that reappear along the timeline", line);
    node.again = true;
    rest = rest.slice(0, againMatch.index).trim();
  }
  if (node.shownOn !== undefined && node.again !== true)
    throw new ParseError("`shown on` is only valid on `view … again` — it names the screen of the synthesized continuation", line);

  return rest;
}

/** Slice close (GH #287): an unnamed slice is only legal as a continuation, which is auto-named
 *  `"<View> View: <Event>"` (two unnamed continuations for the same view + event are an error);
 *  a hand-written continuation slice takes no `shown on` (it already carries its own `ui`); a
 *  `view … again` line lifted out of a reaction slice must name its consumer with `shown on`. */
function finishSlice(slice: SliceNode, autoNamed: Set<string>): void {
  const continuation = isContinuationShaped(slice.elements);
  if (!slice.name) {
    if (!continuation) throw new ParseError("slice requires a name", slice.line);
    slice.name = autoContinuationName(slice.elements);
    if (autoNamed.has(slice.name)) {
      const v = slice.elements.find((el) => el.kind === "view")!;
      throw new ParseError(
        `two unnamed continuations for \`${v.name}\` after \`${(v.from ?? []).join(", ")}\` — name one`,
        slice.line,
      );
    }
    autoNamed.add(slice.name);
  }
  if (continuation) {
    // A hand-written continuation: `shown on "Screen"` names which of THIS slice's screens
    // displays the view; several views over several screens must say so on every view.
    const uis = slice.elements.filter((el) => el.kind === "ui");
    const views = slice.elements.filter((el) => el.kind === "view");
    for (const v of views) {
      if (v.shownOn === undefined) continue;
      if (!uis.some((u) => u.name === v.shownOn))
        throw new ParseError(
          `\`shown on "${v.shownOn}"\` names no \`ui\` of this continuation slice — declare \`ui ${v.shownOn}\` in it`,
          v.line,
        );
      v.consumer = v.shownOn;
    }
    if (views.length > 1 && uis.length > 1) {
      const bare = views.find((v) => v.shownOn === undefined);
      if (bare)
        throw new ParseError(
          `\`view ${bare.name} again\` in a continuation stacking several views over several screens needs \`shown on "Screen"\` — otherwise every view would be wired to every screen`,
          bare.line,
        );
    }
    return;
  }
  const lifted = liftedAgainViews(slice.elements);
  const stray = slice.elements.find((el) => el.shownOn !== undefined && !lifted.includes(el));
  if (stray)
    throw new ParseError(
      "`shown on` has no effect here — it names the consumer of a `view … again` line lifted into its own continuation column, and this line stays in its slice",
      stray.line,
    );
  const reaction = slice.elements.some((el) => AUTOMATION_KINDS.has(el.kind));
  const hasUi = slice.elements.some((el) => el.kind === "ui");
  if (reaction && !hasUi) {
    const bare = lifted.find((el) => el.shownOn === undefined && el.public !== true);
    if (bare)
      throw new ParseError(
        `\`view ${bare.name} again\` inside a reaction slice with no \`ui\` needs \`shown on "Screen"\` — the continuation column it becomes has no consumer otherwise`,
        bare.line,
      );
  }
}

function consumesKindError(line: number): ParseError {
  return new ParseError(
    "`consumes` is only valid on translation — only a boundary-crossing reaction binds to another model's public surface",
    line,
  );
}

/** Bare-identifier grammar shared by every element-level `tag` clause: the composite/external
 *  tag key itself, and each field name in a composite tag's field list. */
const TAG_IDENT = "[A-Za-z_][A-Za-z0-9_]*";

/** Matches an element-level composite tag clause, `tag <key> from a, b[, c …]`, anywhere in a
 *  clause-text string — group 1 is the key, group 2 the raw (still comma-joined) field list.
 *  The key is constrained to `TAG_IDENT`, not `\S+`: a quoted or punctuated key (`tag "x" from
 *  a, b`, `tag pro-duct from a, b`) must never silently match with the junk folded into the
 *  exported key — see `TAG_CLAUSE_LEFTOVER_RE` below. Shared between `extractTagClauses` (which
 *  matches anywhere via the `(?:^|\s)` alternation) and `isTagClauseLineShape` (which requires
 *  the match to start at index 0) so both recognize the exact same clause shape. */
const TAG_COMPOSITE_RE = new RegExp(
  `(?:^|\\s)tag\\s+(${TAG_IDENT})\\s+from\\s+(${TAG_IDENT}(?:\\s*,\\s*${TAG_IDENT})*)`,
);

/** Matches an element-level external tag clause, `tag <key> external "…`, anywhere in a
 *  clause-text string, up to (not including) the opening quote — same key constraint and
 *  sharing rationale as `TAG_COMPOSITE_RE`. */
const TAG_EXTERNAL_RE = new RegExp(`(?:^|\\s)tag\\s+(${TAG_IDENT})\\s+external\\s+(?=")`);

/** Catches a malformed tag key — quoted, punctuated, or otherwise not a bare identifier — that
 *  `TAG_COMPOSITE_RE`/`TAG_EXTERNAL_RE` deliberately never match, so it would otherwise sit
 *  unmentioned in a clause's leftover text (silently folding into the element's free-text name,
 *  or surfacing only as a confusing downstream "unrecognized trailing text"). Checked once,
 *  after `extractTagClauses`'s extraction loop has taken everything a well-formed clause could
 *  give it: anything still shaped like `tag <junk> from …`/`tag <junk> external …` at that point
 *  can only be a malformed key. */
const TAG_CLAUSE_LEFTOVER_RE = /(?:^|\s)tag\s+\S+\s+(?:from\b|external\b)/;

/** True when `line` — already trimmed, the full text of one field-block line — OPENS with an
 *  element-level `tag <key> from …`/`tag <key> external "…` clause shape. Used to reject a
 *  standalone element-level tag line written INSIDE an open element/type field block (MIL-66's
 *  canonical standalone form only follows the event's closing `}`, at the slice level, or
 *  trails an inline block on the same line) instead of silently swallowing it as junk fields.
 *  Anchored to the START of `line` — unlike `extractTagClauses`'s `(?:^|\s)` match-anywhere,
 *  which is right for scanning trailing clause text — so a field merely NAMED `tag` (bare
 *  `tag`, `tag: UUID`) or a field like `tagline: string` never trips this: neither has the
 *  clause shape starting at position 0. */
function isTagClauseLineShape(line: string): boolean {
  const c = line.match(TAG_COMPOSITE_RE);
  if (c && c.index === 0) return true;
  const e = line.match(TAG_EXTERNAL_RE);
  return !!e && e.index === 0;
}

/**
 * Pulls every element-level `tag <key> from a, b` (composite) or `tag <key> external "text"`
 * (external) clause out of `raw`, in a loop — `tag` clauses accumulate, unlike every other
 * clause `extractClauses` handles. Applies each to `node.tags` and returns whatever text is
 * left. Events only (event or nothing — same posture as the `public` kind check above); a
 * non-event `node` throws as soon as a `tag` clause is actually found, so an element that
 * merely has "tag" nowhere in its trailing text pays no penalty.
 *
 * Shared by `extractClauses` (the trailing-clause position, on the header line, after an
 * inline `{ … }` block, or on a multi-line block's closing `}` line) and the standalone
 * `tag ...` line handler in `parse()` (which prepends the literal `"tag "` back on before
 * calling this, so both entry points share one matcher/error-message implementation).
 *
 * The composite field list is a bounded bare-identifier grammar (`a`, `a, b`, `a, b, c`, …),
 * not "everything to end of line" the way the quoted `from`/`note`/etc. clauses are — so a
 * `tag` clause never has to be the line's last token; a trailing `public`/`@Context`/etc.
 * simply isn't valid identifier-list syntax and is left for those clauses to find afterward.
 */
function extractTagClauses(node: ElementNode, raw: string, line: number): string {
  let rest = raw;

  for (;;) {
    const cMatch = rest.match(TAG_COMPOSITE_RE);
    const eMatch = rest.match(TAG_EXTERNAL_RE);
    let which: "composite" | "external" | null = null;
    if (cMatch && eMatch) which = (cMatch.index ?? 0) <= (eMatch.index ?? 0) ? "composite" : "external";
    else if (cMatch) which = "composite";
    else if (eMatch) which = "external";
    if (!which) break;

    if (node.kind !== "event") {
      throw new ParseError(
        "`tag` is only valid on event — identity/composite/external tags describe an event's " +
          "DCB tag, not a command/view/ui",
        line,
      );
    }

    if (which === "composite") {
      const m = cMatch!;
      const key = m[1];
      const fields = m[2].split(",").map((s) => s.trim());
      if (fields.length < 2)
        throw new ParseError(
          `tag "${key}": a composite tag needs at least 2 fields (got ${fields.length})`,
          line,
        );
      (node.tags ??= []).push({ key, kind: "composite", fields, line });
      rest = (rest.slice(0, m.index) + rest.slice((m.index ?? 0) + m[0].length)).trim();
    } else {
      const m = eMatch!;
      const key = m[1];
      const openIdx = (m.index ?? 0) + m[0].length;
      const closeIdx = matchQuote(rest, openIdx);
      if (closeIdx < 0)
        throw new ParseError(`unterminated string literal in tag "${key}" external clause`, line);
      const description = decodeQuoted(rest.slice(openIdx + 1, closeIdx));
      (node.tags ??= []).push({ key, kind: "external", description, line });
      rest = (rest.slice(0, m.index) + rest.slice(closeIdx + 1)).trim();
    }
  }

  if (TAG_CLAUSE_LEFTOVER_RE.test(rest)) {
    throw new ParseError(
      "a `tag` clause's key must be a bare identifier (letters, digits, underscore) — " +
        "quoted or punctuated keys aren't supported",
      line,
    );
  }

  return rest;
}

/** Which enclosing block a field line lives in, passed down to `extractFieldClauses` so a
 *  field-level clause legal only on certain element kinds (e.g. `tag`, event-only) can reject
 *  it elsewhere. `"type-decl"` marks a field inside a top-level `type { … }` block — no
 *  enclosing element kind at all. */
type FieldClauseContext = ElementKind | "type-decl";

/** Trailing clauses recognized on a single field spec, extracted before the `name[: Type]`
 *  split. */
interface FieldClauses {
  /** Trailing `tag` keyword (event fields only): marks the field an identity tag. */
  tag?: boolean;
  /** Trailing `renamed from "Old1", "Old2"` clause (event/command fields only, MIL-68): the
   *  prior name(s) this field was known as. */
  renamedFrom?: string[];
  /** Trailing `assigned` keyword (event fields only, MIL-148): marks the field system-assigned. */
  assigned?: boolean;
  /** Trailing `derived` keyword, or `derived from "Event A", "Event B"` clause (view fields
   *  only, MIL-200): marks the field as computed from which events have landed. */
  derived?: boolean;
  /** The traced form's event name(s), when given (`derived from ...`); absent on the bare form. */
  derivedFrom?: string[];
  /** The source path of the unquoted `derived from values[].attributeValueId` form (GH #383),
   *  mutually exclusive with `derivedFrom`; absent on the bare and quoted-list forms. */
  derivedPath?: string;
}

/** A `derived from` source PATH (GH #383): an identifier, optionally suffixed `[]`, with more
 *  `.`-joined identifier (optionally `[]`) segments — `values[].attributeValueId`. Anchored
 *  individually below so a bare segment or a flat `a.b` works too. */
const DERIVED_PATH_SEGMENT = "[A-Za-z_][A-Za-z0-9_]*(?:\\[\\])?";
const DERIVED_PATH = `${DERIVED_PATH_SEGMENT}(?:\\.${DERIVED_PATH_SEGMENT})*`;

/**
 * Pulls a trailing unquoted `derived from <path>` clause off `rest` (GH #383). The path form
 * is the element-field flavour of `derived from`: instead of naming events (the quoted-list
 * form, `extractQuotedListClause`), it names a dotted path into the collection field's source
 * event (`values[].attributeValueId`). Only matched when the text after `from` is a bare path
 * rather than a quoted string, so it never shadows the quoted-list form (checked first). Must be
 * genuinely trailing. Returns `null` when the clause is absent (so the caller falls through to
 * the bare `derived` check).
 */
function extractDerivedPathClause(rest: string, _line: number): { path: string; rest: string } | null {
  const m = rest.match(new RegExp(`(?:^|\\s)derived\\s+from\\s+(${DERIVED_PATH})\\s*$`));
  if (!m || m.index === undefined) return null;
  return { path: m[1], rest: rest.slice(0, m.index).trim() };
}

/**
 * Pulls recognized trailing clauses off one field spec's raw text (a single comma-separated
 * entry from a `{ … }` block's inner text, BEFORE the `name`/`name: Type` split — a clause
 * trails the type, or the bare name for a typeless field). Returns the leftover text (still to
 * be split on `:`) plus whatever clauses were found.
 *
 * The reusable field-level counterpart to `extractClauses` (element-level) — kept a separate
 * step from the name/type split below so a second field clause slots in as a new case here
 * instead of a restructure. `context` is the enclosing block's element kind (or `"type-decl"`);
 * a clause legal only on certain kinds throws a ParseError naming the actual context, mirroring
 * `extractClauses`'s per-clause kind checks.
 *
 * Anchored as a genuinely TRAILING word requiring non-blank content before it (`/^(.*\S)\s+tag$/`)
 * so a field literally NAMED `tag` (bare `tag`, or `tag: UUID`) is a field declaration, never a
 * clause — the text "tag" alone can't satisfy "something, then whitespace, then tag" against
 * itself. Same discipline `extractClauses` uses for `public`/`again` against a same-named
 * element.
 *
 * Runs as a fixpoint loop over all clauses so `tag`, `renamed from`, and `assigned` may trail a
 * field in ANY order (`paymentId: UUID renamed from "id" tag` and `paymentId: UUID tag renamed
 * from "id"` both work, MIL-68): each pass tries whichever clause hasn't been found yet, and
 * stops once a pass finds nothing new. At most as many passes as there are clauses ever do real
 * work (each clause can only unblock another once), so this never loops meaningfully longer than
 * a fixed clause chain would.
 *
 * `derived from "Event A", "Event B"` (view fields, and `type` fields for collection elements, MIL-200 / GH #382) is checked in the same loop,
 * BEFORE the bare `derived` check below it — mirroring how the element-level `renamed from` is
 * extracted before the plain `from` clause (`extractClauses`) — so the two-word clause's own
 * "from"-adjacent text is never at risk of being mistaken for anything the bare form's regex
 * might otherwise reach into. (In practice the two never actually collide: the bare form's
 * `/^(.*\S)\s+derived$/` only matches text ending in the literal word "derived", and a traced
 * clause's text ends in a quoted list instead — but the ordering keeps this function's clauses
 * checked in the same "two-word form before its bare prefix" discipline throughout.)
 */
function extractFieldClauses(raw: string, line: number, context: FieldClauseContext): { rest: string; clauses: FieldClauses } {
  const clauses: FieldClauses = {};
  let rest = raw;

  for (;;) {
    let progressed = false;

    if (clauses.tag === undefined) {
      const tagMatch = rest.match(/^(.*\S)\s+tag$/);
      if (tagMatch) {
        if (context !== "event") {
          throw new ParseError(
            "`tag` is only valid on an event field — identity/composite/external tags describe " +
              `an event's DCB tag, not a ${context === "type-decl" ? "type" : context} field`,
            line,
          );
        }
        clauses.tag = true;
        rest = tagMatch[1];
        progressed = true;
      }
    }

    if (clauses.renamedFrom === undefined) {
      const renamedFromClause = extractQuotedListClause(rest, "renamed\\s+from", "renamed from", line);
      if (renamedFromClause) {
        if (context !== "event" && context !== "command") {
          throw new ParseError(
            "`renamed from` is only valid on an event or command field — only elements with a " +
              `wire/API identity can be renamed, not a ${context === "type-decl" ? "type" : context} field`,
            line,
          );
        }
        clauses.renamedFrom = renamedFromClause.values;
        rest = renamedFromClause.rest;
        progressed = true;
      }
    }

    if (clauses.assigned === undefined) {
      const assignedMatch = rest.match(/^(.*\S)\s+assigned$/);
      if (assignedMatch) {
        if (context !== "event") {
          throw new ParseError(
            "`assigned` is only valid on an event field — it marks a field the server/handler " +
              `sets, not one the triggering command supplies, so it can't describe a ${context === "type-decl" ? "type" : context} field`,
            line,
          );
        }
        clauses.assigned = true;
        rest = assignedMatch[1];
        progressed = true;
      }
    }

    // `derived from "Event A", "Event B"` (view fields only, MIL-200) — checked before the
    // bare `derived` keyword below, same "two-word form first" discipline as `renamed from`
    // vs. plain `from` at the element level.
    if (clauses.derived === undefined && clauses.derivedFrom === undefined && clauses.derivedPath === undefined) {
      const derivedFromClause = extractQuotedListClause(rest, "derived\\s+from", "derived from", line);
      if (derivedFromClause) {
        if (context !== "view" && context !== "type-decl") {
          throw new ParseError(
            "`derived from` is only valid on a view field or a `type` field — it names the events a computed " +
              `value's arrival depends on, so it can't describe a ${context} field`,
            line,
          );
        }
        clauses.derived = true;
        clauses.derivedFrom = derivedFromClause.values;
        rest = derivedFromClause.rest;
        progressed = true;
      } else {
        // GH #383: the unquoted path form `derived from values[].attributeValueId` — the same
        // clause keyword, but naming a path into the collection field's source event instead of
        // a quoted event list. Checked only after the quoted-list form declines, so the two
        // never collide.
        const derivedPathClause = extractDerivedPathClause(rest, line);
        if (derivedPathClause) {
          if (context !== "view" && context !== "type-decl") {
            throw new ParseError(
              "`derived from` is only valid on a view field or a `type` field — it names the events a computed " +
                `value's arrival depends on, so it can't describe a ${context} field`,
              line,
            );
          }
          clauses.derived = true;
          clauses.derivedPath = derivedPathClause.path;
          rest = derivedPathClause.rest;
          progressed = true;
        }
      }
    }

    if (clauses.derived === undefined) {
      const derivedMatch = rest.match(/^(.*\S)\s+derived$/);
      if (derivedMatch) {
        if (context !== "view" && context !== "type-decl") {
          throw new ParseError(
            "`derived` is only valid on a view field or a `type` field — it marks a field computed from which " +
              `events have landed, not copied from a triggering command or event payload, so ` +
              `it can't describe a ${context} field`,
            line,
          );
        }
        clauses.derived = true;
        rest = derivedMatch[1];
        progressed = true;
      }
    }

    if (!progressed) break;
  }

  // GH #383: the quoted event-list form and the unquoted path form of `derived from` are
  // mutually exclusive on one field. Once a `derived` clause is extracted the fixpoint loop
  // stops matching further ones, so a second `derived from` clause (either form, either order)
  // survives in `rest` — where it would silently leak into the field's TYPE string. Catch it
  // here instead: leftover text still shaped like a `derived from` clause is an error.
  if (
    clauses.derived &&
    new RegExp(`(?:^|\\s)derived\\s+from\\s+(?:"|${DERIVED_PATH}\\s*$)`).test(rest)
  ) {
    throw new ParseError(
      "a field may carry only one `derived from` clause — the quoted event-list form " +
        '(`derived from "Event A"`) and the unquoted path form (`derived from values[].attributeValueId`) ' +
        "are mutually exclusive",
      line,
    );
  }

  return { rest, clauses };
}

/** Split a trailing optional marker (`name?`, MIL-237) off a raw, not-yet-unquoted field
 *  name. Stripped BEFORE `unquote` so `"weird name"?` works and `name?` never survives as a
 *  literal field name. */
function splitOptionalMarker(rawName: string): { rawName: string; optional: boolean } {
  const t = rawName.trim();
  if (t.endsWith("?")) return { rawName: t.slice(0, -1).trim(), optional: true };
  return { rawName: t, optional: false };
}

/** Same-length copy of `s` with quoted spans and bracketed (`<…>`, `[…]`, `(…)`, `{…}`) contents
 *  blanked to `_`, so a scan for a second `name:` sees only top-level text and indices still
 *  line up with `s`. */
function maskQuotedAndBracketed(s: string): string {
  let out = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      const close = matchQuote(s, i);
      const end = close >= 0 ? close : s.length - 1;
      out += "_".repeat(end - i + 1);
      i = end;
    } else if ("<[({".includes(c)) {
      depth++;
      out += depth === 1 ? c : "_";
    } else if (">])}".includes(c) && depth > 0) {
      depth--;
      out += depth === 0 ? c : "_";
    } else {
      out += depth > 0 ? "_" : c;
    }
  }
  return out;
}

/** A second field's start inside a field's type: whitespace, a name (bare, or quoted and so
 *  already masked to `_`), an optional `?`, then `:` — `orderId: string  total: number`. Clause
 *  keywords (`tag`, `derived from "…"`, …) carry no colon, so they never match. Runs on the
 *  masked type. */
const SECOND_FIELD_START = /\s+(?=(?:[A-Za-z_][\w.-]*|_+)\??\s*:)/g;

/** Throws when a field's type swallowed a second field because inline fields were separated by
 *  whitespace instead of commas (GH #245) — otherwise `{ orderId: string  total: number }`
 *  parses silently as one field typed `string  total: number`. */
function assertNoSecondField(name: string, rawType: string, line: number): void {
  const type = rawType.trim();
  const starts = [...maskQuotedAndBracketed(type).matchAll(SECOND_FIELD_START)];
  if (starts.length === 0) return;
  let fixed = "";
  let last = 0;
  for (const m of starts) {
    fixed += type.slice(last, m.index) + ", ";
    last = m.index + m[0].length;
  }
  fixed += type.slice(last);
  throw new ParseError(
    `field "${name}" type \`${type}\` looks like two fields — inline fields are comma-separated: ` +
      `\`{ ${name}: ${fixed} }\``,
    line,
  );
}

/** Parse one field spec: `name`, `name: Type`, `name?: Type` or `name?` (optional, MIL-237),
 *  plus any trailing field-level clauses (`extractFieldClauses`). Returns null for blanks. */
function parseFieldSpec(raw: string, line: number, context: FieldClauseContext): Field | null {
  const s = raw.trim();
  if (!s) return null;
  const { rest, clauses } = extractFieldClauses(s, line, context);
  const spec = rest.trim();
  if (!spec) return null;

  const colon = spec.indexOf(":");
  let field: Field | null;
  let optional = false;
  if (colon >= 0) {
    const marker = splitOptionalMarker(spec.slice(0, colon));
    optional = marker.optional;
    const name = unquote(marker.rawName);
    const rawType = spec.slice(colon + 1).trim();
    if (name) assertNoSecondField(name, rawType, line);
    const type = unquote(rawType);
    field = name ? { name, ...(type ? { type } : {}) } : null;
  } else {
    const marker = splitOptionalMarker(spec);
    optional = marker.optional;
    const name = unquote(marker.rawName);
    field = name ? { name } : null;
  }
  if (field && optional) field.optional = true;
  if (field && clauses.tag) field.tag = true;
  if (field && clauses.renamedFrom) field.renamedFrom = clauses.renamedFrom;
  if (field && clauses.assigned) field.assigned = true;
  if (field && clauses.derived) field.derived = true;
  if (field && clauses.derivedFrom) field.derivedFrom = clauses.derivedFrom;
  if (field && clauses.derivedPath) field.derivedPath = clauses.derivedPath;
  return field;
}

/** Matches a fragment ending in an in-progress field-level quoted-list clause: `renamed from`
 *  or `derived from` (MIL-200 — the same hazard, same fix) followed by one or more quoted
 *  items, comma-separated, the LAST one flush against the fragment's end — exactly the shape
 *  `splitTopLevel` leaves on the fragment that owns the list once it's split the top-level
 *  commas BETWEEN list items apart (see `mergeQuotedListContinuations`). */
const QUOTED_LIST_CLAUSE_TAIL =
  /(?:^|\s)(?:renamed|derived)\s+from\s+"(?:[^"\\]|\\.)*"(?:\s*,\s*"(?:[^"\\]|\\.)*")*$/;

/** Matches a fragment that, trimmed, STARTS with a quoted string — capturing that leading
 *  quoted span so the caller can inspect what (if anything) follows it (see
 *  `mergeQuotedListContinuations`). */
const LEADING_QUOTED_STRING = /^"(?:[^"\\]|\\.)*"/;

/**
 * Re-merges `splitTopLevel`'s fragments across a field-level quoted-list clause's own internal
 * commas (MIL-68, hazard 4; extended to `derived from` by MIL-200 — the identical hazard on a
 * different keyword). `splitTopLevel` only treats a comma as literal WHILE INSIDE a single
 * quoted span — the commas BETWEEN two list items are themselves top-level separators, so
 * `{ a: X renamed from "A", "B", b: Y }` splits into THREE raw fragments (`a: X renamed from
 * "A"`, `"B"`, `b: Y`), not two fields, and `{ status: String derived from "A", "B" }` splits
 * the same way. Worse, a continuation fragment need not be JUST the quoted string —
 * `{ paymentId: UUID renamed from "id", "pid" tag }` splits into `paymentId: UUID renamed from
 * "id"` and `"pid" tag`, and that second fragment must fold in WHOLE (quote and trailing ` tag`
 * both) or the ` tag` survives as a fabricated field of its own — a phantom identity tag
 * flowing into the export with no diagnostic.
 *
 * A fragment whose trimmed text STARTS with a quoted string is folded back into the PREVIOUS
 * fragment in full (`prev + ", " + frag`) whenever both (a) that previous fragment's own
 * trailing text is itself an in-progress `renamed from`/`derived from` list, and (b) the text
 * right after the fragment's leading quote is not a `:` (allowing leading whitespace) —
 * otherwise it's left alone. Condition (b) preserves the documented escape hatch: a quoted
 * field name immediately followed by `: Type` (`{ a: X renamed from "A", "B": Type }`) is an
 * ordinary field with a quoted name, not a list continuation, unchanged from pre-MIL-68
 * behavior. Anything else trailing the quote (a bare quoted field, or trailing clause text
 * like ` tag`) is swept into the list fragment and left for `extractFieldClauses`'s fixpoint
 * loop to sort out — this makes the ambiguous case always resolve to "continuation of the
 * list", never "next field (or fields)"; see docs/dsl.md for the two escape hatches (multi-line
 * field blocks, or giving the quoted-name field a type).
 */
function mergeQuotedListContinuations(fragments: string[]): string[] {
  const merged: string[] = [];
  for (const raw of fragments) {
    const trimmed = raw.trim();
    const prev = merged.length > 0 ? merged[merged.length - 1] : undefined;
    const leadingQuote = trimmed.match(LEADING_QUOTED_STRING);
    const afterQuote = leadingQuote ? trimmed.slice(leadingQuote[0].length).trimStart() : undefined;
    if (
      prev !== undefined &&
      leadingQuote !== null &&
      !afterQuote!.startsWith(":") &&
      QUOTED_LIST_CLAUSE_TAIL.test(prev)
    ) {
      merged[merged.length - 1] = `${prev}, ${trimmed}`;
    } else {
      merged.push(trimmed);
    }
  }
  return merged;
}

/** Parse comma-separated field specs from the inner text of a `{ … }` block (or a single
 *  line inside an already-open one). Shared by element field blocks and `type` blocks —
 *  every field-bearing `{ … }` block in the grammar splits and parses fields the same way.
 *  The split is quote-aware (`splitTopLevel`, identical to native `.split(",")` when `inner`
 *  has no quotes at all) so a field clause carrying a quoted, comma-bearing list (MIL-68's
 *  `renamed from "Old1", "Old2"`, or MIL-200's `derived from "Event A", "Event B"`) isn't
 *  broken apart mid-string; `mergeQuotedListContinuations` then re-joins the fragments the
 *  split still leaves apart BETWEEN list items. */
function parseInlineFields(inner: string, line: number, context: FieldClauseContext): Field[] {
  const fields: Field[] = [];
  const fragments = mergeQuotedListContinuations(splitTopLevel(inner, ","));
  for (const spec of fragments) {
    const f = parseFieldSpec(spec, line, context);
    if (f) fields.push(f);
  }
  return fields;
}

function parseArrow(raw: string, line: number): ArrowNode {
  const parts = raw.split("->");
  if (parts.length !== 2)
    throw new ParseError("arrow must be of the form 'A -> B'", line);
  const from = unquote(parts[0].trim());
  const to = unquote(parts[1].trim());
  if (!from || !to) throw new ParseError("arrow endpoints required", line);
  return { from, to, line };
}

const INVARIANT_LINE_SHAPE_ERROR = "`invariant` expects an ID like INV-ORD-1, optionally followed by a quoted rule";

/** Parse the text after a standalone `invariant` keyword (MIL-265): a bare ID token, then
 *  optionally ONE quoted rule string, nothing else. The ID is kept verbatim — whether it
 *  follows the `INV-<MNEMONIC>-<n>` convention is `em validate`'s `invariants/malformed-id`
 *  check, which can name the convention; the parser only rejects a line it cannot split into
 *  that shape at all. An empty quoted rule (`""`) reads as no rule. */
function parseInvariantLine(raw: string, line: number): InvariantDecl {
  const text = raw.trim();
  const idMatch = text.match(/^[^\s"]+/);
  if (!idMatch) throw new ParseError(INVARIANT_LINE_SHAPE_ERROR, line);
  const id = idMatch[0];
  const after = text.slice(id.length).trim();
  if (after === "") return { id, rule: null, line };
  if (!after.startsWith('"')) throw new ParseError(INVARIANT_LINE_SHAPE_ERROR, line);
  const close = matchQuote(after, 0);
  if (close < 0) throw new ParseError("unterminated string literal in 'invariant' rule", line);
  if (after.slice(close + 1).trim() !== "") throw new ParseError(INVARIANT_LINE_SHAPE_ERROR, line);
  const rule = decodeQuoted(after.slice(1, close));
  return { id, rule: rule === "" ? null : rule, line };
}

function splitFirstWord(line: string): string[] {
  const idx = line.search(/\s/);
  if (idx < 0) return [line];
  return [line.slice(0, idx), line.slice(idx + 1)];
}

function pushUnique(arr: string[], v: string): void {
  if (v && !arr.includes(v)) arr.push(v);
}
/** What a storyline model file holds (GH #421): its `storyline "Name" [source "url"]` header and
 *  the slices declared under it, in order. */
export interface StorylineFile {
  header: StorylineNode;
  slices: SliceNode[];
}

/**
 * Parse a storyline model file (GH #421): the first significant line is a `storyline "Name"
 * [source "url"]` header with no `{`, and everything after it is slice blocks at the top level
 * (the file IS the block). `after` belongs to the root declaration — the flow between stories
 * is the root's — so it is a parse error here; so is any declaration other than a slice
 * (personas, contexts and types are the root's vocabulary). Implemented by wrapping the file in
 * the inline block grammar (` {` on the header line, `}` after the last line) and running the
 * ordinary parser, so slices parse identically either way and keep their own line numbers.
 */
export function parseStorylineFile(source: string): StorylineFile {
  const lines = source.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => stripComment(l).trim().length > 0);
  if (headerIdx < 0) throw new ParseError("a storyline model file starts with a `storyline \"Name\"` header", 1);
  const header = stripComment(lines[headerIdx]).trim();
  const m = /^storyline\b/.exec(header);
  if (!m) throw new ParseError("a storyline model file starts with a `storyline \"Name\"` header", headerIdx + 1);
  if (lastIndexOfUnquoted(header, "{") >= 0) {
    throw new ParseError("a storyline model file's header takes no `{` — the file is the block", headerIdx + 1);
  }
  const node = parseStorylineHeader(header.slice(m[0].length).trim(), headerIdx + 1);
  if (node.after !== undefined) {
    throw new ParseError("`after` belongs on the root model's `storyline` declaration, not in the storyline file", headerIdx + 1);
  }
  if (node.file !== undefined) throw new ParseError("`in` belongs on the root model's `storyline` declaration, not in the storyline file", headerIdx + 1);
  const wrapped = [...lines];
  wrapped[headerIdx] = `${lines[headerIdx]} {`;
  wrapped.push("}");
  const parsed = parse(wrapped.join("\n"));
  if (parsed.nameDeclared || parsed.personas.length > 0 || parsed.contexts.length > 0 || parsed.types.length > 0 || parsed.arrows.length > 0) {
    throw new ParseError("a storyline model file holds only its header and slices — personas, contexts, types and arrows are declared in the root model", headerIdx + 1);
  }
  const st = parsed.storylines[0];
  return { header: { ...st, name: node.name, source: node.source }, slices: parsed.slices };
}
