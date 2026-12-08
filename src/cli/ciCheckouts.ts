// SPDX-License-Identifier: MIT
// GH #616: the checkout steps a generated workflow needs when a model's code is in other
// repositories than the model. Two halves:
//
//  - Pure text: a `repos:` remote -> GitHub `owner/name` (`githubRepoOfRemote`), and one
//    `actions/checkout` step per repository (`repoCheckoutStep` / `repoCheckoutSteps`). GH #615
//    (the workflow of a code repository) generates the same steps from the same helpers.
//  - GH #615, a code repository's own workflow: the checkout of the MODEL's repository
//    (`modelRepoCheckoutStep`, whose remote is the model repository's `origin`, not an entry of
//    `repos:`) and what the workflow of one repo id covers (`codeRepoBindingsPlan`).
//  - Which repositories: `conformRepoCheckouts` reads, for each model, the repo ids its code map
//    resolves to — the places of its elements (codemap/modelPlaces.ts), not every `repos:` entry —
//    minus `self` and minus the ones `system.yaml` marks `deferred: true` (GH #587).
//
// Ruling (owner, 2026-12-07): every checkout of another repository reads with
// `secrets.EM_REPOS_TOKEN` when that secret is set and the workflow's own token otherwise.
// GitHub remotes only: a remote on any other host gets a commented placeholder, never a guess.

import { dirname } from "node:path";
import { loadCodeMap } from "../codemap/codeMapValidate.js";
import { loadModelPlaces } from "../codemap/modelPlaces.js";
import { hasErrors } from "../model/validate.js";
import { compileModelFile } from "../pipeline.js";
import { SELF_REPO_ID } from "../system/manifest.js";
import { loadDeclaredRepos } from "../system/systemRepos.js";

/** The `with: token:` of every generated checkout of another repository. An unset secret is the
 *  empty string in an expression, so `||` falls through to the workflow's own token — which reads
 *  the workflow's repository and public ones. */
export const EM_REPOS_TOKEN_SECRET = "EM_REPOS_TOKEN";
export const EM_REPOS_TOKEN_EXPR = `\${{ secrets.${EM_REPOS_TOKEN_SECRET} || github.token }}`;

/** Where the conformance job checks code repositories out, relative to the model repository's
 *  root (the workspace): `<CI_REPOS_DIR>/<repo id>`. `actions/checkout` only writes inside the
 *  workspace, so a sibling of the model repository is not available there. */
export const CI_REPOS_DIR = ".em/repos";

const GH_OWNER = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const GH_NAME = "[A-Za-z0-9._-]+";
/** `git@github.com:owner/name(.git)` — SCP-style, any user. */
const GH_SCP_RE = new RegExp(`^(?:[A-Za-z0-9._-]+@)?github\\.com:(${GH_OWNER})/(${GH_NAME})/?$`, "i");
/** `https://github.com/owner/name(.git)`, `ssh://git@github.com/owner/name.git`, `git://…`. */
const GH_URL_RE = new RegExp(`^(?:https?|ssh|git|git\\+ssh)://(?:[^@/]+@)?github\\.com(?::\\d+)?/(${GH_OWNER})/(${GH_NAME})/?$`, "i");

/**
 * The GitHub `owner/name` a `repos:` remote names, or `null` when the remote is not a repository
 * on github.com (another host, a GitHub Enterprise host, a local path, anything unrecognised).
 * Never guessed: `null` means "generate a placeholder", not "try the last two path segments".
 */
export function githubRepoOfRemote(remote: string): string | null {
  const r = remote.trim();
  const m = (r.includes("://") ? GH_URL_RE : GH_SCP_RE).exec(r);
  if (!m) return null;
  const name = m[2].replace(/\.git$/i, "");
  if (name === "" || name === "." || name === "..") return null;
  return `${m[1]}/${name}`;
}

/** One repository a generated job checks out. */
export interface RepoCheckout {
  /** The repo id (`system.yaml` `repos:` key). Used in the step name and comments. */
  id: string;
  /** The remote as `system.yaml` records it. */
  remote: string;
  /** Where the step puts the work tree, relative to the workspace. */
  path: string;
}

export interface RepoCheckoutStepOptions {
  /** Leading spaces of the step's `- ` (default 6: a step of a job under `jobs:`). */
  indent?: number;
  /** `fetch-depth:` to write; omitted leaves `actions/checkout`'s default (1). `0` is the whole
   *  history, which a comparison with a recorded revision needs. */
  fetchDepth?: number;
}

/** Whether `repoCheckoutStep` writes a real step for this remote (true) or a placeholder. */
export function isGithubRemote(remote: string): boolean {
  return githubRepoOfRemote(remote) !== null;
}

/**
 * One step, no trailing newline. For a github.com remote: `actions/checkout@v4` of `owner/name`
 * into `path`, read with `EM_REPOS_TOKEN_EXPR`, credentials not left in the work tree (the token
 * may be a personal one, and later steps only read). For any other remote: comment lines saying
 * so, with a commented-out clone step to fill in.
 */
export function repoCheckoutStep(checkout: RepoCheckout, opts: RepoCheckoutStepOptions = {}): string {
  const pad = " ".repeat(opts.indent ?? 6);
  const github = githubRepoOfRemote(checkout.remote);
  if (github === null) {
    return [
      `${pad}# repo "${checkout.id}" (${checkout.remote}) is not on github.com, so no checkout was`,
      `${pad}# generated for it. Until a step puts it at ${checkout.path}, em reports its bindings`,
      `${pad}# as "has no checkout here". docs/ci.md#a-repository-that-is-not-on-github`,
      `${pad}# - name: Check out ${checkout.id}`,
      `${pad}#   run: git clone <url with read access> ${checkout.path}`,
    ].join("\n");
  }
  return githubCheckoutLines(pad, `Check out ${checkout.id}`, github, checkout.path, opts.fetchDepth).join("\n");
}

/** The `actions/checkout` step every generated checkout of another repository is. */
function githubCheckoutLines(pad: string, name: string, github: string, path: string, fetchDepth: number | undefined): string[] {
  const lines = [
    `${pad}- name: ${name}`,
    `${pad}  uses: actions/checkout@v4`,
    `${pad}  with:`,
    `${pad}    repository: ${github}`,
    `${pad}    path: ${path}`,
    `${pad}    token: ${EM_REPOS_TOKEN_EXPR}`,
  ];
  if (fetchDepth !== undefined) lines.push(`${pad}    fetch-depth: ${fetchDepth}`);
  lines.push(`${pad}    persist-credentials: false`);
  return lines;
}

/** The steps for several repositories under one comment that says how they are read. No trailing
 *  newline; `""` for an empty list. Order is the caller's. */
export function repoCheckoutSteps(checkouts: readonly RepoCheckout[], opts: RepoCheckoutStepOptions = {}): string {
  if (checkouts.length === 0) return "";
  const pad = " ".repeat(opts.indent ?? 6);
  const comment = [
    `${pad}# Other repositories are read with secrets.${EM_REPOS_TOKEN_SECRET} when that secret is set, and with`,
    `${pad}# this workflow's own token otherwise. The workflow's token reads public repositories only:`,
    `${pad}# for a private one, create the secret (docs/ci.md#the-token-that-reads-the-code-repositories).`,
  ].join("\n");
  return [comment, ...checkouts.map((c) => repoCheckoutStep(c, opts))].join("\n");
}

/** The warning `em ci init` prints for a repository `repoCheckoutStep` wrote a placeholder for. */
export function nonGithubRemoteWarning(checkout: RepoCheckout, workflow: string): string {
  return `repo "${checkout.id}" (${checkout.remote}) is not on github.com - ${workflow} has a commented placeholder where its checkout goes; add the clone step by hand (docs/ci.md#a-repository-that-is-not-on-github)`;
}

// ---- GH #615: the workflow of one code repository ----

/** Where a code repository's job checks the model's repository out, relative to the workspace:
 *  beside the code repository's own checkout, which goes to a directory named after its repo id.
 *  A repo id that is this very name gets the other one. */
export const CI_MODEL_DIR = "em-model";
export function ciModelDirFor(repoId: string): string {
  return repoId === CI_MODEL_DIR ? `${CI_MODEL_DIR}-repo` : CI_MODEL_DIR;
}

/**
 * The step that checks the model's repository out in a code repository's job, under the comment
 * that says how it is read. No trailing newline. `remote` is the model repository's `origin`
 * (or `--model-remote`): `system.yaml` records the code repositories, not its own. Same rule as
 * `repoCheckoutStep`: a github.com remote is a real step, anything else a commented placeholder.
 */
export function modelRepoCheckoutStep(remote: string, path: string, opts: RepoCheckoutStepOptions = {}): string {
  const pad = " ".repeat(opts.indent ?? 6);
  const github = githubRepoOfRemote(remote);
  if (github === null) {
    return [
      `${pad}# The model's repository (${remote}) is not on github.com, so no checkout was generated`,
      `${pad}# for it. The job fails until a step puts it at ${path}.`,
      `${pad}# docs/ci.md#a-repository-that-is-not-on-github`,
      `${pad}# - name: Check out the model's repository`,
      `${pad}#   run: git clone <url with read access> ${path}`,
    ].join("\n");
  }
  return [
    `${pad}# The model's repository is read with secrets.${EM_REPOS_TOKEN_SECRET} when that secret is set, and with`,
    `${pad}# this workflow's own token otherwise. The workflow's token reads public repositories only:`,
    `${pad}# for a private one, create the secret (docs/ci.md#the-token-that-reads-the-models-repository).`,
    ...githubCheckoutLines(pad, "Check out the model's repository", github, path, opts.fetchDepth),
  ].join("\n");
}

/** The warning `em ci init --for-repo` prints when the model repository's remote is not on GitHub. */
export function modelRemoteWarning(remote: string, workflow: string): string {
  return `the model's repository (${remote}) is not on github.com - ${workflow} has a commented placeholder where its checkout goes; add the clone step by hand (docs/ci.md#a-repository-that-is-not-on-github)`;
}

export type CodeRepoBindingsPlan =
  | {
      ok: true;
      /** The remote `system.yaml` records for the repo id. */
      remote: string;
      /** The models, of those given, that place an element in the repository; given order. */
      modelFiles: string[];
      /** The roots those models place elements under in the repository, sorted, each once;
       *  `null` when one of them is the repository's root (so every path is the code's). */
      roots: string[] | null;
    }
  | { ok: false; message: string };

/**
 * What the bindings workflow of the code repository `repoId` covers: which of `modelFiles` have
 * code there, and under which roots. Refuses an id `system.yaml` does not declare, `self` (the
 * model's own repository has `em ci init` without `--for-repo`), a repository marked
 * `deferred: true` (nothing is built there yet, GH #587), and a repository no model places
 * anything in. Each model has to compile, as in `conformRepoCheckouts`.
 */
export function codeRepoBindingsPlan(modelFiles: readonly string[], repoId: string): CodeRepoBindingsPlan {
  if (repoId === SELF_REPO_ID) {
    return { ok: false, message: `--for-repo ${SELF_REPO_ID}: \`${SELF_REPO_ID}\` is the model's own repository - run \`em ci init\` without --for-repo for it` };
  }
  let remote: string | null = null;
  const withCode: string[] = [];
  const roots = new Set<string>();
  for (const modelFile of modelFiles) {
    const declared = loadDeclaredRepos(dirname(modelFile));
    if (declared.kind === "none") return { ok: false, message: `--for-repo ${repoId}: no system.yaml governs ${modelFile}, so no repository is declared - add \`repos:\` to a system.yaml in the model's repository (docs/multi-repo.md)` };
    if (declared.kind === "invalid") return { ok: false, message: `${declared.manifestPath} cannot be used to find repo "${repoId}": ${declared.message}` };
    const entry = declared.repos.find((r) => r.id === repoId);
    if (entry === undefined) {
      const known = declared.repos.map((r) => r.id);
      return { ok: false, message: `--for-repo ${repoId}: no repo "${repoId}" is declared under \`repos:\` in ${declared.manifestPath} (${known.length > 0 ? `declared: ${known.join(", ")}` : "none is declared"})` };
    }
    if (entry.deferred) {
      return { ok: false, message: `--for-repo ${repoId}: repo "${repoId}" is marked \`deferred: true\` in ${declared.manifestPath} - nothing is built there yet; remove the mark when it is (docs/multi-repo.md#a-repository-built-later)` };
    }
    remote = entry.remote;

    const cannot = (why: string): CodeRepoBindingsPlan => ({
      ok: false,
      message: `cannot work out which of ${modelFile}'s code is in repo "${repoId}": ${why} - fix it (\`em validate\`) and run this again`,
    });
    let compiled;
    try {
      compiled = compileModelFile(modelFile);
    } catch (e) {
      return cannot(`the model cannot be read (${(e as Error).message.trim()})`);
    }
    if (hasErrors(compiled.diagnostics)) return cannot("the model has errors");
    const places = loadModelPlaces(modelFile, compiled.model, compiled.refs);
    if (places.kind === "none") continue;
    if (places.kind === "invalid") return cannot(`its code-map.yaml is invalid (${places.diagnostics.map((d) => d.message).join("; ")})`);
    const here = places.all.filter((p) => p.repo === repoId);
    if (here.length === 0) continue;
    withCode.push(modelFile);
    for (const p of here) roots.add(p.root);
  }
  if (remote === null || withCode.length === 0) {
    return { ok: false, message: `--for-repo ${repoId}: no code map places an element in repo "${repoId}" (${modelFiles.join(", ")}), so there is nothing for its workflow to check - \`em query slices <model>\` shows each slice's places` };
  }
  return { ok: true, remote, modelFiles: withCode, roots: roots.has("") ? null : [...roots].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) };
}

// ---- which repositories the conformance job checks out ----

export type ConformCheckouts =
  | {
      ok: true;
      /** Sorted by repo id, each once: `[]` for a project with no `repos:` or no code map. */
      checkouts: RepoCheckout[];
      /** A place names a repo id `system.yaml` does not declare (`em validate` reports it). */
      undeclared: string[];
    }
  | { ok: false; message: string };

/**
 * The repositories the conformance job of these models checks out: the union, over the models,
 * of the repo ids each model's code map resolves to, without `self` and without deferred ones.
 *
 * A model governed by no `system.yaml`, by one with no `repos:`, or with no code map of its own
 * contributes nothing and is not even compiled — so a project that does not use any of this is
 * handled exactly as before, model file present or not. Otherwise the model has to compile:
 * which repositories it resolves to is a fact about its elements.
 */
export function conformRepoCheckouts(modelFiles: readonly string[]): ConformCheckouts {
  const byId = new Map<string, RepoCheckout>();
  const undeclared = new Set<string>();
  for (const modelFile of modelFiles) {
    const declared = loadDeclaredRepos(dirname(modelFile));
    if (declared.kind === "none") continue;
    if (declared.kind === "invalid") {
      // Whether it declares `repos:` is unknown, and guessing "none" would drop the checkouts.
      return { ok: false, message: `${declared.manifestPath} cannot be used to find ${modelFile}'s code repositories: ${declared.message}` };
    }
    if (declared.repos.length === 0) continue;
    if (loadCodeMap(modelFile).kind === "none") continue;

    const cannot = (why: string): ConformCheckouts => ({
      ok: false,
      message: `cannot work out which repositories ${modelFile}'s code is in: ${why} - fix it (\`em validate\`) and run this again`,
    });
    let compiled;
    try {
      compiled = compileModelFile(modelFile);
    } catch (e) {
      return cannot(`the model cannot be read (${(e as Error).message.trim()})`);
    }
    if (hasErrors(compiled.diagnostics)) return cannot("the model has errors");
    const places = loadModelPlaces(modelFile, compiled.model, compiled.refs);
    if (places.kind === "none") continue;
    if (places.kind === "invalid") return cannot(`its code-map.yaml is invalid (${places.diagnostics.map((d) => d.message).join("; ")})`);

    const remoteOf = new Map(declared.repos.map((r) => [r.id, r.remote] as const));
    for (const { repo } of places.all) {
      if (repo === SELF_REPO_ID || places.deferredRepos.includes(repo) || byId.has(repo)) continue;
      const remote = remoteOf.get(repo);
      if (remote === undefined) undeclared.add(repo);
      else byId.set(repo, { id: repo, remote, path: `${CI_REPOS_DIR}/${repo}` });
    }
  }
  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return { ok: true, checkouts: [...byId.values()].sort((a, b) => order(a.id, b.id)), undeclared: [...undeclared].sort(order) };
}
