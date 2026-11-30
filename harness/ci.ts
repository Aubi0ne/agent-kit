/**
 * Adaptateurs CI du contrat (`harness.json` > `ci.kind`) : état du pipeline d'un SHA et logs des
 * jobs en échec.
 *
 * Un kind n'existe ici que s'il a un adaptateur testé ; les autres échouent explicitement (canary)
 * au lieu de rendre un faux vert. `none` rend « pas de CI » : l'appelant saute l'étape.
 *
 * TypeScript effaçable uniquement (Node ≥ 22.18), aucune dépendance, aucun import de moteur (ADR 0001).
 */
import { execFile } from "node:child_process";
import type { CiCapabilities } from "./capabilities.ts";
import { KIT_ROOT, forgeOf, tail } from "./core.ts";

export const CI_STATES = ["green", "red", "pending"] as const;
export type CiState = (typeof CI_STATES)[number];

export interface CiPipeline {
  /** `pending` couvre aussi « aucun pipeline encore visible » pour ce SHA. */
  readonly state: CiState;
  /** Lien web du pipeline ; absent tant qu'aucun pipeline n'existe. */
  readonly url?: string;
  /** Identifiant du pipeline chez la forge, pour relire ses jobs. */
  readonly id?: string;
}

export interface CiCommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CiCommandRunner {
  (
    command: string,
    args: ReadonlyArray<string>,
    cwd: string,
    env?: Readonly<Record<string, string>>,
  ): Promise<CiCommandResult>;
}

export interface CiOptions {
  readonly run?: CiCommandRunner;
  readonly cwd?: string;
}

const TIMEOUT_MS = 120_000;
const MAX_TRACE_CHARS = 20_000;

const defaultRun: CiCommandRunner = (command, args, cwd, env) =>
  new Promise((done, fail) => {
    execFile(
      command,
      [...args],
      { cwd, env: { ...process.env, ...env }, timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) return done({ code: 0, stdout, stderr });
        if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
        if (error.killed) {
          return done({ code: 124, stdout, stderr: `${stderr}\n[timeout après ${TIMEOUT_MS / 1000}s]` });
        }
        fail(new Error(`${command} : ${error.message}`));
      },
    );
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const gitlab = (remote: string): { readonly host: string; readonly path: string } => {
  const forge = forgeOf(remote);
  if (forge?.kind !== "gitlab") {
    throw new Error(
      `ci gitlab-ci : remote GitLab requis (trouvé : ${redactRemote(remote) || "aucun"}) — corriger harness.json, le remote git origin, ou déclarer l'hôte dans GITLAB_HOSTS s'il est auto-hébergé`,
    );
  }
  return forge;
};

/** Texte brut de `glab api` (JSON ou trace) ; le code ≠ 0 devient une erreur actionnable. */
const glabApi = async (host: string, endpoint: string, options: CiOptions): Promise<string> => {
  const run = options.run ?? defaultRun;
  const res = await run("glab", ["api", endpoint, "--method", "GET"], options.cwd ?? KIT_ROOT, {
    GITLAB_HOST: host,
  });
  if (res.code !== 0) {
    throw new Error(`glab api ${endpoint} → ${res.code}\n${tail(res.stderr.trim() || res.stdout, 2_000)}`);
  }
  return res.stdout;
};

const json = (raw: string, what: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${what} : réponse glab non JSON (${message})`);
  }
};

const records = (raw: unknown, what: string): Array<Record<string, unknown>> => {
  if (!Array.isArray(raw) || !raw.every(isRecord)) throw new Error(`${what} : tableau JSON attendu`);
  return raw;
};

const projectEndpoint = (path: string, suffix: string): string =>
  `projects/${encodeURIComponent(path)}${suffix}`;

const RED_STATUSES = new Set(["failed", "canceled"]);

/** Seul `success` est vert ; tout le reste est relu plus tard (jamais un faux vert sur un statut inconnu). */
const stateOf = (status: string): CiState =>
  status === "success" ? "green" : RED_STATUSES.has(status) ? "red" : "pending";

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** Identifiant GitLab : entier positif. `".."` ou `""` ne doivent jamais finir dans un chemin d'API. */
const positiveId = (value: unknown): string | undefined => {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) return value;
  return undefined;
};

/** Un remote peut embarquer des identifiants (`https://user:token@…`) : ne jamais les recopier dans une erreur. */
const redactRemote = (remote: string): string => remote.replace(/\/\/[^@/]+@/, "//");

const JOB_PAGE_SIZE = 100;
const MAX_JOB_PAGES = 10;

/** Un échec réellement bloquant : GitLab met aussi les `allow_failure` dans `scope=failed`. */
const isBlockingFailure = (job: Record<string, unknown>): boolean =>
  job.status === "failed" && job.allow_failure !== true;

/** Jobs en échec bloquants d'un pipeline, paginés tant que la page est pleine. */
const blockingFailures = async (
  forge: { readonly host: string; readonly path: string },
  pipelineId: string,
  options: CiOptions,
): Promise<Array<Record<string, unknown>>> => {
  const jobs: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= MAX_JOB_PAGES; page++) {
    const query = `scope=failed&per_page=${JOB_PAGE_SIZE}${page === 1 ? "" : `&page=${page}`}`;
    const batch = records(
      json(
        await glabApi(
          forge.host,
          projectEndpoint(forge.path, `/pipelines/${encodeURIComponent(pipelineId)}/jobs?${query}`),
          options,
        ),
        "jobs",
      ),
      "jobs",
    );
    jobs.push(...batch.filter(isBlockingFailure));
    if (batch.length < JOB_PAGE_SIZE) break;
  }
  return jobs;
};

interface PipelineLookup {
  readonly pipeline: CiPipeline;
  /** Échecs bloquants déjà lus pour un pipeline `manual` : `ciFailureLogs` les réutilise. */
  readonly failures?: ReadonlyArray<Record<string, unknown>>;
}

/** Lit le dernier pipeline du SHA ; sonde les jobs quand GitLab rapporte `manual`. */
const lookupPipeline = async (
  capabilities: CiCapabilities,
  remote: string,
  sha: string,
  options: CiOptions,
): Promise<PipelineLookup | undefined> => {
  if (capabilities.kind === "none") return undefined;
  if (capabilities.kind !== "gitlab-ci") {
    throw new Error(`ciStatus : kind sans adaptateur : ${capabilities.kind}`);
  }
  const normalizedSha = sha.trim();
  if (normalizedSha === "") {
    throw new Error("ci gitlab-ci : SHA vide — fournir le commit à relire (sans SHA, l'API rendrait les pipelines de tout le projet)");
  }
  const forge = gitlab(remote);
  const raw = json(
    await glabApi(forge.host, projectEndpoint(forge.path, `/pipelines?sha=${encodeURIComponent(normalizedSha)}`), options),
    "pipelines",
  );
  const [pipeline] = records(raw, "pipelines");
  if (pipeline === undefined) return { pipeline: { state: "pending" } };
  const id = positiveId(pipeline.id);
  if (id === undefined) {
    throw new Error("pipelines : identifiant de pipeline absent ou invalide dans la réponse glab");
  }
  const status = nonEmpty(pipeline.status);
  if (status === undefined) {
    throw new Error(`pipelines : statut absent ou invalide pour le pipeline ${id}`);
  }
  const url = nonEmpty(pipeline.web_url);
  if (url === undefined) {
    throw new Error(`pipelines : URL web absente pour le pipeline ${id}`);
  }
  const state = stateOf(status);
  if (state === "pending" && status === "manual") {
    // GitLab rapporte « manual »/Blocked même en présence d'un job en échec : sonder les jobs pour ne pas
    // attendre indéfiniment un pipeline déjà rouge.
    const failures = await blockingFailures(forge, id, options);
    if (failures.length > 0) return { pipeline: { state: "red", url, id }, failures };
  }
  return { pipeline: { state, url, id } };
};

/**
 * État du dernier pipeline du SHA (`projects/:id/pipelines?sha=`) : `green | red | pending` + URL.
 * `none` rend `undefined` (capacité absente) ; un kind sans adaptateur lève.
 */
export const ciStatus = async (
  capabilities: CiCapabilities,
  remote: string,
  sha: string,
  options: CiOptions = {},
): Promise<CiPipeline | undefined> => (await lookupPipeline(capabilities, remote, sha, options))?.pipeline;

/**
 * Logs des jobs en échec du pipeline du SHA, préfixés par leur stage et leur nom.
 * Vide si le pipeline n'est pas rouge ou si aucun job bloquant n'a échoué.
 */
export const ciFailureLogs = async (
  capabilities: CiCapabilities,
  remote: string,
  sha: string,
  options: CiOptions = {},
): Promise<string> => {
  const lookup = await lookupPipeline(capabilities, remote, sha, options);
  if (lookup === undefined || lookup.pipeline.state !== "red") return "";
  const pipeline = lookup.pipeline;
  if (pipeline.id === undefined) {
    throw new Error("ci gitlab-ci : pipeline rouge sans identifiant, logs illisibles");
  }
  const forge = gitlab(remote);
  const jobs = lookup.failures ?? (await blockingFailures(forge, pipeline.id, options));
  const sections: Array<string> = [];
  for (const job of jobs) {
    const id = positiveId(job.id);
    if (id === undefined) {
      throw new Error(`jobs : identifiant absent ou invalide pour le job ${nonEmpty(job.name) ?? "?"}`);
    }
    const trace = await glabApi(
      forge.host,
      projectEndpoint(forge.path, `/jobs/${encodeURIComponent(id)}/trace`),
      options,
    );
    sections.push(`=== ${String(job.stage ?? "?")}/${String(job.name ?? "?")} (job ${id}) ===\n${tail(trace, MAX_TRACE_CHARS)}`);
  }
  return sections.join("\n\n");
};
