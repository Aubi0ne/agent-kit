/**
 * Client de l'Exécuteur (ADR 0019) : le seul module de l'adapter qui lance `node runner.mjs`.
 * Le cœur (`harness/cage.ts`) reçoit un port `CageExecutor` ; ce fichier traduit une requête JSON
 * sur stdin, lit la DERNIÈRE ligne de stdout (Sandcastle écrit ses bannières) et rend la réponse.
 *
 * `just check` ne l'exige jamais : sans Exécuteur installé, la sonde reste fermée et un run
 * `sandbox.required` est refusé avant tout clone (fail-closed).
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { CAGE_ENV, type CageExecutor, type CageRequest, type CageResponse } from "../../../harness/cage.ts";
import { exec, KIT_ROOT, type SandboxAvailability } from "../../../harness/core.ts";

const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Exécuteur par défaut : `executors/sandcastle/` à côté de `harness/`, sous la même racine (`KIT_ROOT`).
 * En prod, `KIT_ROOT` est le snapshot immuable servi (`~/.t3/workflow-releases/<sha>/`), donc le
 * runner vient du même commit que les workflows et ses dépendances ; `AGENT_KIT_EXECUTOR` reste un
 * override (tests, diagnostic).
 */
export const executorScript = (env: NodeJS.ProcessEnv = process.env): string =>
  env[CAGE_ENV.executor]?.trim() || join(KIT_ROOT, "executors/sandcastle/runner.mjs");

/** L'image de la Cage est-elle présente ? Un nettoyage Docker de l'hôte peut l'avoir supprimée. */
export const cageImagePresent = async (image: string): Promise<boolean> =>
  (await exec("docker", ["image", "inspect", image], { cwd: KIT_ROOT, timeoutMs: 15_000 })).code === 0;

/** Docker répond-il ? Séparé pour que les tests n'exigent pas le démon. */
export const dockerAvailable = async (): Promise<boolean> =>
  (await exec("docker", ["info"], { cwd: KIT_ROOT, timeoutMs: 15_000 })).code === 0;

/**
 * Sonde du préflight : runner, Sandcastle installé, configuration d'hôte complète, Docker vivant, image présente.
 * Fail-closed : un run `sandbox.required` ne démarre pas si l'une manque (avant tout clone).
 * L'auth OpenCode fait exception (#293, AC-4) : elle n'est exigée que si un rôle routé vers
 * `opencode` tourne en Cage — la sonde ne peut pas le savoir, le protocole la refuse alors au
 * premier tour OpenCode ; configurée, elle est validée comme la politique.
 */
export const executorAvailable = async (
  env: NodeJS.ProcessEnv = process.env,
  dockerProbe: () => Promise<boolean> = dockerAvailable,
  imageProbe: (image: string) => Promise<boolean> = dockerProbe === dockerAvailable ? cageImagePresent : async () => true,
): Promise<SandboxAvailability> => {
  const runner = executorScript(env);
  if (!existsSync(runner)) {
    return { ok: false, detail: `Exécuteur absent : ${runner} (installer executors/sandcastle/ et son runner.mjs)` };
  }
  if (!existsSync(join(dirname(runner), "node_modules/@ai-hero/sandcastle/package.json"))) {
    return {
      ok: false,
      detail: `Sandcastle non installé à côté de ${runner} : cd ${dirname(runner)} && npm ci --ignore-scripts`,
    };
  }
  const missing = [CAGE_ENV.image, CAGE_ENV.policy].filter((name) => (env[name]?.trim() ?? "") === "");
  if (missing.length > 0) {
    return {
      ok: false,
      detail: `configuration de l'Exécuteur absente (${missing.join(", ")}) : le Home fournit l'image du profil, l'auth.json dédié (si un rôle routé vers OpenCode tourne en Cage) et la politique d'egress (ADR 0019)`,
    };
  }
  const auth = env[CAGE_ENV.auth]?.trim() ?? "";
  const claudeEnv = env[CAGE_ENV.claudeEnv]?.trim() ?? "";
  for (const [name, value] of [
    ...(auth === "" ? [] : [[CAGE_ENV.auth, auth] as const]),
    ...(claudeEnv === "" ? [] : [[CAGE_ENV.claudeEnv, claudeEnv] as const]),
    [CAGE_ENV.policy, env[CAGE_ENV.policy]?.trim() ?? ""] as const,
  ]) {
    if (!isAbsolute(value)) return { ok: false, detail: `${name} doit être un chemin absolu : ${JSON.stringify(value)}` };
    if (!existsSync(value)) return { ok: false, detail: `${name} introuvable : ${value} (fichier fourni par le Home)` };
  }
  if (!(await dockerProbe().catch(() => false))) {
    return { ok: false, detail: "Docker indisponible pour l'Exécuteur (ADR 0019) : la Cage ne peut pas démarrer" };
  }
  const image = env[CAGE_ENV.image]?.trim() ?? "";
  if (!(await imageProbe(image).catch(() => false))) {
    return { ok: false, detail: `image de Cage absente : ${image} (supprimée par un nettoyage Docker ?) ; la reconstruire avec le script d'installation de l'Exécuteur du Home` };
  }
  return { ok: true, detail: `Exécuteur prêt (${runner})` };
};

const lastJson = (stdout: string): string | undefined =>
  stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .pop();

/**
 * Lance le runner : JSON sur stdin, dernière ligne JSON sur stdout. Une réponse `ok: false` avec
 * `error` est un échec ; une réponse `ok: false` sans `error` (gate rouge) reste une donnée.
 */
export const callExecutor = (request: CageRequest, env: NodeJS.ProcessEnv = process.env): Promise<CageResponse> =>
  new Promise((resolve, reject) => {
    const runner = executorScript(env);
    const timeout = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const child = execFile(
      // Jamais `process.execPath` : T3 est un binaire autonome, il relancerait `t3` au lieu du runner.
      "node",
      [runner],
      { cwd: KIT_ROOT, env: { ...process.env, ...env }, timeout, maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        const line = lastJson(stdout);
        if (line === undefined) {
          const detail = error === null ? "aucune réponse JSON" : `${error.message}${error.killed ? ` (délai ${timeout / 1000}s)` : ""}`;
          reject(new Error(`Exécuteur injoignable (${runner}) : ${detail}${String(stderr).trim() === "" ? "" : `\n${String(stderr).slice(-2_000)}`}`));
          return;
        }
        try {
          resolve(JSON.parse(line) as CageResponse);
        } catch {
          reject(new Error(`Exécuteur (${runner}) : la dernière ligne de stdout n'est pas un JSON valide`));
        }
      },
    );
    child.stdin?.end(JSON.stringify(request));
  });

/** Port injecté dans `harness/cage.ts`. */
export const createCageExecutor = (env: NodeJS.ProcessEnv = process.env): CageExecutor => (request) => callExecutor(request, env);
