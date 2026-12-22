/**
 * Répartiteur du contrat JSON (ADR 0019). Il orchestre le clone, le proxy, la Cage, la boucle et la
 * récolte ; le driver Sandcastle et le proxy sont injectés pour que `just check` teste l'ordre sans
 * Docker ni dépendance. Toute réponse est écrite sur la dernière ligne de stdout.
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertGateCommand, buildCageSpec, shellQuote } from "./cage.mjs";
import {
  importBundle,
  safeHarvest,
  bundleInCage,
} from "./harvest.mjs";
import {
  createRunClone,
  finalizeRun,
  readMarker,
  sessionDir,
  sweepOrphans,
} from "./lifecycle.mjs";
import { runLoop } from "./loop.mjs";
import { parseRequest, encodeResponse, errorResponse } from "./protocol.mjs";
import { createProxyController, runSocketPaths } from "./proxy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const RELAY_FILE = resolve(HERE, "../relay.cjs");

/** Preuves par défaut à côté du run, jamais dedans : un succès supprime le clone, pas les preuves. */
export const defaultEvidenceOut = (runDir) => join(dirname(runDir), `${basename(runDir)}-proof`);

export class RunnerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "RunnerError";
    this.code = code;
  }
}

const noopProxy = { up: async () => {}, down: async () => {} };

const defaultCreateSandbox = async () => {
  throw new RunnerError("EDRIVER", "aucun driver de Cage injecté : l'Exécuteur réel passe par Sandcastle");
};

const defaults = (deps) => ({
  env: process.env,
  now: () => new Date(),
  sweepOrphans,
  createRunClone,
  finalizeRun,
  readMarker,
  sessionDir,
  createProxy: createProxyController,
  createSandbox: defaultCreateSandbox,
  bundleInCage,
  safeHarvest,
  importBundle,
  ...deps,
});

const isDirectory = (path) => existsSync(path);

const prepareRun = (request, deps) => {
  if (typeof request.runDir !== "string" || !request.runDir.startsWith("/")) {
    throw new RunnerError("ERUNDIR", "runDir doit être un chemin absolu");
  }
  const clone = join(request.runDir, "clone");
  if (isDirectory(clone)) {
    let marker;
    try {
      marker = deps.readMarker(request.runDir);
    } catch {
      marker = undefined;
    }
    return { runDir: request.runDir, clone, created: false, marker };
  }
  if (typeof request.repo !== "string" || request.repo === "") {
    throw new RunnerError("ECLONE", `clone absent dans ${request.runDir} et aucun dépôt source (repo) fourni`);
  }
  return deps.createRunClone({
    source: request.repo,
    runDir: request.runDir,
    branch: request.branch,
    base: request.base,
    ...(request.start === undefined ? {} : { start: request.start }),
    runId: request.runId,
    now: deps.now(),
  });
};

const specFor = (request, run, deps) => {
  const paths = runSocketPaths({ runId: request.runId, env: deps.env });
  const staging = join(run.runDir, "evidence");
  mkdirSync(staging, { recursive: true });
  mkdirSync(paths.dir, { recursive: true });
  return {
    paths,
    staging,
    spec: buildCageSpec({
      ...request,
      egressDir: paths.dir,
      socketName: "proxy.sock",
      relayFile: request.relayFile ?? RELAY_FILE,
      sessionsDir: deps.sessionDir(run.runDir),
      evidenceStaging: staging,
    }),
  };
};

const proxyFor = (request, deps, paths) =>
  deps.createProxy({ policyFile: request.policyFile, socket: paths.socket });

/**
 * Le staging `/run/evidence` appartient à l'appelant : il est pré-rempli avant la Cage et n'est
 * jamais effacé. Une graine hôte y est fusionnée ; ses fichiers remplacent leur version locale,
 * les autres preuves pré-remplies restent intactes.
 */
const seedEvidence = (request, deps, staging) => {
  mkdirSync(staging, { recursive: true });
  if (typeof request.evidenceSeed !== "string" || request.evidenceSeed === "") return;
  if (resolve(request.evidenceSeed) === resolve(staging)) return;
  deps.safeHarvest({ source: request.evidenceSeed, dest: staging, paths: ["."], merge: true });
};

/**
 * Environnement commun du code du Projet dans la Cage : `AGENT_GUARD_BASE` ne reçoit que le SHA
 * figé, et `ALLOW_GUARD_CHANGES` n'est posé que sur demande explicite.
 */
const cageEnv = (request) => {
  const parts = [`export ALLOW_GUARD_CHANGES=${request.allowGuardChanges === true ? "1" : ""}`];
  if (typeof request.base === "string" && request.base !== "") {
    parts.unshift(`export AGENT_GUARD_BASE=${shellQuote(request.base)}`);
  }
  return `${parts.join("; ")}; `;
};

const harvested = (request, deps, staging) => {
  if (request.evidence === undefined) return {};
  const proofDir = request.evidenceOut ?? defaultEvidenceOut(request.runDir);
  if (request.evidenceOut === undefined) rmSync(proofDir, { recursive: true, force: true });
  const report = deps.safeHarvest({
    source: staging,
    dest: proofDir,
    paths: request.evidence.paths ?? ["."],
    maxFiles: request.evidence.maxFiles,
    maxBytes: request.evidence.maxBytes,
    merge: request.evidence.merge === true,
  });
  return { evidence: report, evidenceOut: proofDir };
};

const finish = (deps, runDir, status, patch) => {
  if (runDir === undefined || !isDirectory(runDir)) return;
  try {
    deps.finalizeRun({ runDir, status, now: deps.now(), patch });
  } catch {
    // Le marqueur a pu disparaître (succès déjà appliqué) : ne masque pas le résultat du run.
  }
};

const runCageLoop = async (request, deps, options = {}) => {
  const run = prepareRun(request, deps);
  const { paths, staging, spec } = specFor(request, run, deps);
  const proxy = options.proxy === false ? noopProxy : proxyFor(request, deps, paths);
  let sandbox;
  let loopResult;
  let failure;
  let bundleError;
  let harvestError;
  let bundle;
  let proof;

  try {
    await proxy.up();
    await deps.sweepOrphans({ runId: request.runId, step: request.step });
    seedEvidence(request, deps, staging);
    sandbox = await deps.createSandbox({
      request: { ...request, branch: request.branch ?? run.marker?.branch },
      spec,
      paths,
      clone: run.clone,
    });
    loopResult = await runLoop({
      sandbox,
      proxy,
      prompt: request.prompt,
      gateCommand: request.gateCommand,
      base: request.base,
      maxAttempts: request.maxAttempts,
      initialSession: options.initialSession,
    });
    try {
      await deps.bundleInCage({ sandbox, base: request.base, out: "/run/evidence/run.bundle" });
    } catch (error) {
      bundleError = error.message;
    }
  } catch (error) {
    failure = error;
  } finally {
    if (sandbox !== undefined) {
      try {
        await sandbox.close();
      } catch {
        // La récolte reste possible : le clone est sur l'hôte, pas dans la Cage.
      }
    }
    await proxy.down();
  }

  const proofDir = request.evidenceOut ?? defaultEvidenceOut(run.runDir);
  if (loopResult !== undefined && bundleError === undefined) {
    try {
      // Un dossier fourni par l'appelant n'est jamais effacé ici : la récolte refuse un dossier non
      // vide, et les preuves doivent survivre au succès qui supprime le clone.
      if (request.evidenceOut === undefined) rmSync(proofDir, { recursive: true, force: true });
      proof = deps.safeHarvest({
        source: staging,
        dest: proofDir,
        paths: request.evidence?.paths ?? ["."],
        maxFiles: request.evidence?.maxFiles,
        maxBytes: request.evidence?.maxBytes,
        merge: request.evidence?.merge === true,
      });
      bundle = deps.importBundle({
        bundle: join(proofDir, "run.bundle"),
        hostRepo: request.hostRepo ?? request.repo,
        branch: request.branch,
        runId: request.runId,
      });
    } catch (error) {
      harvestError = error.message;
    }
  }

  if (harvestError === undefined && bundleError === undefined && loopResult?.ok === true) {
    finish(deps, run.runDir, request.retain === true ? "ask" : "success", {
      sessionId: loopResult.sessionId,
    });
  } else {
    finish(deps, run.runDir, "failed", { sessionId: loopResult?.sessionId });
  }

  if (failure !== undefined) throw failure;
  if (bundleError !== undefined) {
    throw new RunnerError("EBUNDLE", `récolte de la branche impossible : ${bundleError}`);
  }
  if (harvestError !== undefined) {
    throw new RunnerError("EHARVEST", `récolte des preuves impossible : ${harvestError}`);
  }
  return {
    ok: loopResult.ok,
    runId: request.runId,
    base: request.base,
    branch: request.branch,
    head: bundle?.head,
    bundle,
    sessionId: loopResult.sessionId,
    attempts: loopResult.attempts,
    output: loopResult.output,
    evidence: proof,
    evidenceOut: proofDir,
    cloneKept: !loopResult.ok || request.retain === true,
  };
};

const runExec = async (request, deps) => {
  const execRequest = { ...request, branch: request.branch ?? `agent-kit/exec-${request.runId}` };
  const run = prepareRun(execRequest, deps);
  const { paths, staging, spec } = specFor(execRequest, run, deps);
  const proxy = request.proxy === true ? proxyFor(execRequest, deps, paths) : noopProxy;
  let sandbox;
  try {
    await proxy.up();
    await deps.sweepOrphans({ runId: request.runId, step: request.step });
    seedEvidence(execRequest, deps, staging);
    sandbox = await deps.createSandbox({ request: execRequest, spec, paths, clone: run.clone });
    const started = Date.now();
    const result = await sandbox.exec(`${cageEnv(execRequest)}${request.command}`);
    const head = await sandbox.exec("git rev-parse HEAD");
    return {
      ok: true,
      runId: request.runId,
      step: request.step,
      exitCode: typeof result.exitCode === "number" ? result.exitCode : result.code,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      head: (head.stdout ?? "").trim(),
      durationMs: Date.now() - started,
      ...harvested(execRequest, deps, staging),
    };
  } finally {
    if (sandbox !== undefined) await sandbox.close();
    await proxy.down();
  }
};

/**
 * Gate hors réseau dans une seule Cage : arbre propre, `just guard`, `just check`, HEAD. Chaque
 * commande reçoit le SHA de base figé ; le proxy n'est jamais démarré (Q8). Un gate rouge est une
 * donnée (`guard`/`check`), jamais une erreur de protocole.
 */
const runGate = async (request, deps) => {
  const guardCommand = request.guardCommand ?? "just guard";
  const checkCommand = request.checkCommand ?? "just check";
  // Une commande absente ou vide ne peut pas devenir un contrôle sauté : elle est refusée avant la Cage.
  assertGateCommand(guardCommand);
  assertGateCommand(checkCommand);
  const run = prepareRun(request, deps);
  const { spec, staging } = specFor(request, run, deps);
  let sandbox;
  try {
    await deps.sweepOrphans({ runId: request.runId, step: request.step });
    seedEvidence(request, deps, staging);
    sandbox = await deps.createSandbox({ request, spec, clone: run.clone });
    const env = cageEnv(request);
    const result = async (command) => {
      const out = await sandbox.exec(`${env}${command}`);
      return {
        exitCode: typeof out.exitCode === "number" ? out.exitCode : out.code ?? 1,
        stdout: out.stdout ?? "",
        stderr: out.stderr ?? "",
      };
    };
    const dirty = await result("git status --porcelain");
    const guard = await result(guardCommand);
    const check = await result(checkCommand);
    const head = await result("git rev-parse HEAD");
    return {
      ok: true,
      runId: request.runId,
      step: request.step,
      base: request.base,
      head: head.stdout.trim(),
      dirty: dirty.stdout,
      guard,
      check,
    };
  } finally {
    if (sandbox !== undefined) await sandbox.close();
  }
};

/**
 * Fin d'un run réussi : supprime le clone et ses sessions. Idempotent : un second appel sur un
 * dossier absent ne recrée rien et rend `removed: false`. Un dossier non marqué n'est jamais
 * supprimé.
 */
const runFinish = async (request, deps) => {
  if (typeof request.runDir !== "string" || !request.runDir.startsWith("/")) {
    throw new RunnerError("ERUNDIR", "runDir doit être un chemin absolu");
  }
  if (!existsSync(request.runDir)) {
    return { ok: true, runId: request.runId, runDir: request.runDir, removed: false };
  }
  deps.readMarker(request.runDir);
  await deps.sweepOrphans({ runId: request.runId, step: request.step });
  deps.finalizeRun({ runDir: request.runDir, status: "success", now: deps.now() });
  return { ok: true, runId: request.runId, runDir: request.runDir, removed: true };
};

const runHarvest = async (request, deps) => {
  const run = prepareRun(request, deps);
  const { spec, staging } = specFor(request, run, deps);
  let sandbox;
  try {
    await deps.sweepOrphans({ runId: request.runId, step: request.step });
    seedEvidence(request, deps, staging);
    sandbox = await deps.createSandbox({ request, spec, clone: run.clone });
    await deps.bundleInCage({ sandbox, base: request.base, out: "/run/evidence/run.bundle" });
  } finally {
    if (sandbox !== undefined) await sandbox.close();
  }
  const proof = request.evidenceOut ?? defaultEvidenceOut(run.runDir);
  if (request.evidenceOut === undefined) rmSync(proof, { recursive: true, force: true });
  const report = deps.safeHarvest({
    source: staging,
    dest: proof,
    paths: request.evidence?.paths ?? ["."],
    maxFiles: request.evidence?.maxFiles,
    maxBytes: request.evidence?.maxBytes,
    merge: request.evidence?.merge === true,
  });
  const bundle = deps.importBundle({
    bundle: join(proof, "run.bundle"),
    hostRepo: request.hostRepo,
    branch: request.branch,
    runId: request.runId,
  });
  return { ok: true, runId: request.runId, base: request.base, head: bundle.head, bundle: bundle.ref, evidence: report, evidenceOut: proof };
};

export const runRequest = async (request, injected = {}) => {
  const deps = defaults(injected);
  switch (request.op) {
    case "loop":
      return runCageLoop(request, deps);
    case "resume": {
      const run = prepareRun(request, deps);
      const initialSession = request.sessionId ?? run.marker?.sessionId;
      return runCageLoop({ ...request, repo: request.repo ?? undefined }, deps, { initialSession });
    }
    case "exec":
      return runExec(request, deps);
    case "gate":
      return runGate(request, deps);
    case "harvest":
      return runHarvest(request, deps);
    case "finish":
      return runFinish(request, deps);
    default:
      throw new RunnerError("EOP", `opération inconnue : ${request.op}`);
  }
};

const readAll = async (stdin) => {
  if (typeof stdin === "string") return stdin;
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  return raw;
};

/** Point d'entrée : une requête, une réponse JSON sur la dernière ligne, code 0 ou 1. */
export const main = async ({ stdin = process.stdin, stdout = process.stdout, deps = {} } = {}) => {
  try {
    const request = parseRequest(await readAll(stdin));
    const result = await runRequest(request, deps);
    stdout.write(encodeResponse({ ...result, op: request.op }));
    return 0;
  } catch (error) {
    stdout.write(encodeResponse(errorResponse(error)));
    return 1;
  }
};
