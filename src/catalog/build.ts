// SPDX-License-Identifier: MIT
// Orchestrates `em catalog`'s static-site build — the only I/O in
// src/catalog/*. One output directory per input model (so slice keys from
// different files can never collide, even without a cross-file dedup pass):
//
//   <outDir>/
//     index.html
//     <model-key>/
//       diagram.svg (or .png)
//       slices/
//         <slice-key>.html
//         <slice-key>.svg   (this slice's own diagram — copied in if authored, else built)

import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { NormalizedModel } from "../model/model.js";
import { continuationOf } from "../model/continuation.js";
import { Grid } from "../layout/grid.js";
import { layoutDot, composeSvg, writeRendered } from "../render/render.js";
import { buildSliceDiagram } from "../render/sliceDiagram.js";
import { RefsResult } from "../model/refs.js";
import { Diagnostic } from "../model/validate.js";
import { dedupe, kebabSlug } from "../util/slug.js";
import { classifySlicePattern } from "./classify.js";
import { CoveringDoc, readCoverageDocsAll } from "./coverage.js";
import { docAbsPath, locateDoc } from "./docLocate.js";
import { detectSliceDocCollisions } from "./modelCollisionValidate.js";
import { parseSliceDoc } from "./sliceDoc.js";
import { renderIndexPage, renderSlicePage, CatalogModelSummary, CatalogSliceSummary } from "./pages.js";

export interface CatalogModelInput {
  /** The .em file as given on the command line — used for the doc-discovery path and display. */
  file: string;
  model: NormalizedModel;
  grid: Grid;
  dot: string;
  /** Already-computed by the same `compile()` call that produced `model`/`grid` (MIL-91) —
   *  never recomputed here, so its ref-collision diagnostics (already in `compile()`'s own
   *  `diagnostics`) aren't emitted a second time. */
  refs: RefsResult;
}

export interface CatalogOptions {
  outDir: string;
  format?: "svg" | "png";
  title?: string;
  /** Forwarded to buildSliceDiagram's fallback build so `--keep-empty-lanes`
   *  behaves the same way for a built-on-the-fly slice diagram as it does for
   *  the main one (which already gets it via the per-file compileFile call
   *  that produced `model`/`grid` in the first place). */
  keepEmptyLanes?: boolean;
  /** `--hide-updates-from` (GH #589): leave `updates from` links out of the main diagram and
   *  the slice diagrams built here. A slice diagram copied from an authored sibling file is
   *  copied as it is. */
  hideUpdatesFrom?: boolean;
}

export interface CatalogBuildResult {
  models: number;
  slices: number;
  /** Ref-collision warnings raised while assigning slice/element keys (same diagnostics
   *  `em export`/`em diff` surface via computeRefs), tagged by the input file they came from —
   *  a duplicate slice/element name still gets a stable `~2` key here, but the caller should
   *  print these the same way every other command does rather than build silently. */
  diagnostics: { file: string; diagnostics: Diagnostic[] }[];
}

export async function buildCatalog(
  inputs: CatalogModelInput[],
  opts: CatalogOptions,
): Promise<CatalogBuildResult> {
  const format = opts.format ?? "svg";
  const title = opts.title ?? "Event Model Catalog";
  const outDir = opts.outDir;

  await mkdir(outDir, { recursive: true });

  const usedModelKeys = new Set<string>();
  const modelSummaries: CatalogModelSummary[] = [];
  const diagnostics: { file: string; diagnostics: Diagnostic[] }[] = [];
  let sliceCount = 0;

  // MIL-160: catalog's own doc discovery below (existsSync+parseSliceDoc, deliberately not
  // routed through readSliceDoc.ts's `note`-aware convention — see this module's header
  // comment) reads straight off `dirname(file)/slices/<key>.md`, same as every other doc-aware
  // command — so two input models sharing a directory with overlapping slice keys would
  // silently mix up whose doc is whose here too. Checked once, up front, over every input.
  const collisions = detectSliceDocCollisions(inputs.map(({ file, refs }) => ({ file, sliceKeys: refs.sliceKeys })));
  for (const d of collisions) diagnostics.push({ file: d.refs?.[2] ?? "", diagnostics: [d] });

  for (const { file, model, grid, dot, refs } of inputs) {
    const modelKey = dedupe(kebabSlug(basename(file, extname(file))), usedModelKeys, "~");
    const modelDir = join(outDir, modelKey);
    const slicesDir = join(modelDir, "slices");
    await mkdir(slicesDir, { recursive: true });

    const diagramFile = `diagram.${format}`;
    // baseDir = dirname(file), same as `em render`/`em watch` — this is why note hrefs
    // embedded in the diagram still resolve correctly from the catalog's output location.
    const raw = await layoutDot(dot);
    const mainSvg = composeSvg(raw, model, grid, dirname(file), modelDir, { hideUpdatesFrom: opts.hideUpdatesFrom });
    await writeRendered(mainSvg, join(modelDir, diagramFile), format);

    if (refs.diagnostics.length > 0) diagnostics.push({ file, diagnostics: refs.diagnostics });
    const sliceSummaries: CatalogSliceSummary[] = [];
    // MIL-137: built lazily, only if some slice below actually lacks its own doc — same
    // shared scan (src/catalog/coverage.ts) the render pipeline's Slice Status legend uses
    // (src/render/sliceStatus.ts), so a covered slice never resolves to a different doc
    // depending on which command asked.
    let coverageDocs: Map<string, CoveringDoc> | null = null;

    for (let i = 0; i < model.slices.length; i++) {
      const slice = model.slices[i];
      const sliceKey = refs.sliceKeys[i];
      const pattern = classifySlicePattern(slice);

      // Look up the doc at the *deduped* key, not a fresh kebabSlug(slice.name): for the
      // (overwhelmingly common) case of a unique slice name they're identical, but if two
      // slices share a name (see the diagnostics above), only the first gets sliceKey ==
      // kebabSlug(name) — the doc a human actually authored on disk. The second slice's key
      // carries a "~2" suffix no doc file will ever match, so it honestly reports "no doc"
      // instead of silently rendering the first slice's doc content on both pages.
      const docRelPath = join("slices", `${sliceKey}.md`);
      // GH #421: a storyline model's slice keeps its doc in the storyline's own folder, so the
      // lookup goes through locateDoc like every other doc-aware command, not dirname(file) alone.
      const docPath = locateDoc(dirname(file), `slices/${sliceKey}.md`);
      const ownDoc = docPath ? parseSliceDoc(readFileSync(docPath, "utf8")) : null;

      // MIL-137: no own doc -> fall back to a sibling doc that ratifies coverage of this slice
      // (MIL-121 `covers:`). The covering doc's status/pattern act as this slice's own for the
      // index Status column and this page's header badge (same "one doc, one status" rule the
      // render pipeline's Slice Status legend already applies), but its BODY is never inlined —
      // the detail page shows a "documented as part of" banner linking to the covering slice's
      // own page instead, never the covering doc's content rendered under a different slice's
      // name.
      let doc = ownDoc;
      let coveredBy: { key: string; name: string; kind: "covers" | "continuation" } | null = null;
      if (!ownDoc) {
        coverageDocs ??= readCoverageDocsAll(dirname(file)); // GH #421: every doc folder
        const covering = coverageDocs.get(sliceKey);
        if (covering) {
          doc = covering.doc;
          const coveringIndex = refs.sliceKeys.indexOf(covering.key);
          coveredBy = { key: covering.key, name: coveringIndex >= 0 ? model.slices[coveringIndex].name : covering.key, kind: "covers" };
        } else {
          // MIL-208: still no doc — check whether this slice is a CONTINUATION (an again-view-
          // only slice) of another slice's own file, filename-convention resolution's own
          // fallback (mirrors render/sliceStatus.ts's readSliceDocs). Checked last, after both
          // the own-file and MIL-121 covers: lookups have already come up empty.
          const continuation = continuationOf(model, refs, i);
          if (continuation) {
            const originatingPath = locateDoc(dirname(file), `slices/${continuation.sliceKey}.md`); // GH #421
            if (originatingPath) {
              doc = parseSliceDoc(readFileSync(originatingPath, "utf8"));
              const originatingSlice = model.slices[continuation.sliceIndex];
              coveredBy = { key: continuation.sliceKey, name: originatingSlice.name, kind: "continuation" };
            }
          }
        }
      }

      // Same sibling-file convention as the doc lookup above, one extension over: a
      // slice diagram authored by `em render --slice` (per the event-modeling skill)
      // is copied in as-is so the catalog stays self-contained; otherwise built
      // fresh via buildSliceDiagram, written only into the catalog's own output
      // tree — `em catalog` never writes back into the source tree.
      const sliceSvgSrcPath = docAbsPath(dirname(file), `slices/${sliceKey}.svg`, model.slices[i]); // GH #421
      const sliceDiagramFile = `${sliceKey}.svg`;
      if (existsSync(sliceSvgSrcPath)) {
        await copyFile(sliceSvgSrcPath, join(slicesDir, sliceDiagramFile));
      } else {
        // One Graphviz WASM layout pass per slice lacking an authored sibling — unlike
        // the single shared pass the old crop-based approach paid for once per model.
        // Each pass is on a tiny 1-3-column graph, so this is fast in absolute terms
        // and the WASM module itself is loaded once and memoized (render.ts); a real,
        // deliberate trade-off, not an oversight — worth revisiting only if catalog
        // build time on a very-many-slice model actually becomes a complaint.
        const { model: sliceModel, grid: sliceGrid, dot: sliceDot } = buildSliceDiagram(model, i, {
          keepEmptyLanes: opts.keepEmptyLanes,
          hideUpdatesFrom: opts.hideUpdatesFrom,
        });
        const sliceRaw = await layoutDot(sliceDot);
        const sliceSvg = composeSvg(sliceRaw, sliceModel, sliceGrid, dirname(file), slicesDir, { hideUpdatesFrom: opts.hideUpdatesFrom });
        await writeFile(join(slicesDir, sliceDiagramFile), sliceSvg, "utf8");
      }

      const elementRefs = new Map<string, string>();
      for (const el of slice.elements) {
        const ref = refs.refById.get(el.id);
        if (ref) elementRefs.set(el.id, ref);
      }

      const page = renderSlicePage({
        modelName: model.name,
        diagramFile: `../${diagramFile}`,
        sliceDiagramFile,
        slice,
        sliceKey,
        pattern,
        elementRefs,
        doc,
        coveredBy,
        docExpectedPath: docRelPath,
      });
      await writeFile(join(slicesDir, `${sliceKey}.html`), page, "utf8");

      sliceSummaries.push({
        key: sliceKey,
        name: slice.name,
        pattern,
        hasDoc: doc !== null,
        status: doc?.status ?? null,
      });
      sliceCount++;
    }

    modelSummaries.push({ key: modelKey, name: model.name, file, diagramFile, slices: sliceSummaries });
  }

  const indexHtml = renderIndexPage(modelSummaries, title, format);
  await writeFile(join(outDir, "index.html"), indexHtml, "utf8");

  return { models: modelSummaries.length, slices: sliceCount, diagnostics };
}
