/**
 * Cycle de vie d'un run (ADR 0019, AC-7) : un clone jetable `git clone --no-hardlinks` par run,
 * jamais un worktree du dépôt principal ; les sessions vivent à côté du clone ; le clone est gardé
 * pendant un `ask`, supprimé au succès, et balayé après 7 jours en cas d'échec ou d'abandon.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertPinnedSha } from "./cage.mjs";

export const MARKER = ".agent-kit-run.json";
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const STATUSES = ["success", "failed", "ask", "running"];

export class LifecycleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LifecycleError";
    this.code = code;
  }
}

const docker = (args, run = (command, argv) => execFileSync(command, argv, { encoding: "utf8" })) =>
  run("docker", args);

const labelValue = (name, value) => {
  if (typeof value !== "string" || !RUN_ID.test(value)) {
    throw new LifecycleError(name === "runId" ? "ERUNID" : "ESTEP", `${name} invalide : ${JSON.stringify(value)}`);
  }
  return value;
};

export const cloneArgs = (source, clone) => ["clone", "--no-hardlinks", "--quiet", source, clone];

export const sessionDir = (runDir) => join(runDir, "sessions");

export const readMarker = (runDir) => {
  try {
    const parsed = JSON.parse(readFileSync(join(runDir, MARKER), "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || typeof parsed.runId !== "string") {
      throw new Error("forme inattendue");
    }
    return parsed;
  } catch (error) {
    throw new LifecycleError("EMARKER", `marqueur de run illisible dans ${runDir} : ${error.message}`);
  }
};

const writeMarker = (runDir, marker) => writeFileSync(join(runDir, MARKER), `${JSON.stringify(marker, null, 2)}\n`);

export const createRunClone = ({
  source,
  runDir,
  branch,
  base,
  start = base,
  runId,
  now = new Date(),
  exec = (command, args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
}) => {
  try {
    assertPinnedSha(base);
    assertPinnedSha(start);
  } catch (error) {
    throw new LifecycleError("EBASE", error.message);
  }
  if (typeof branch !== "string" || !BRANCH.test(branch) || branch.includes("..") || branch.includes("//")) {
    throw new LifecycleError("EBRANCH", `branche invalide : ${JSON.stringify(branch)}`);
  }
  labelValue("runId", runId);
  const clone = join(runDir, "clone");
  if (existsSync(clone)) {
    readMarker(runDir);
    return { runDir, clone, created: false };
  }
  mkdirSync(sessionDir(runDir), { recursive: true });
  try {
    exec("git", cloneArgs(source, clone));
    // `start` (rework) : tête de la PR à reprendre ; `base` reste la référence du guard et du bundle.
    // Le clone reste détaché au SHA : Sandcastle crée SON worktree sur la branche du run. Un clone
    // déjà sur cette branche empêcherait `git worktree add` (« already checked out »).
    exec("git", ["-C", clone, "checkout", "--quiet", "--detach", start]);
  } catch (error) {
    rmSync(runDir, { recursive: true, force: true });
    throw new LifecycleError("ECLONE", `clone du run impossible : ${String(error.stderr ?? error.message).trim()}`);
  }
  const marker = {
    runId,
    branch,
    base,
    ...(start === base ? {} : { start }),
    status: "running",
    createdAt: now.toISOString(),
  };
  writeMarker(runDir, marker);
  return { runDir, clone, created: true, marker };
};

export const finalizeRun = ({ runDir, status, now = new Date(), patch = {} }) => {
  if (!STATUSES.includes(status)) throw new LifecycleError("ESTATUS", `statut de run inconnu : ${JSON.stringify(status)}`);
  if (status === "success") {
    rmSync(runDir, { recursive: true, force: true });
    return { removed: true };
  }
  const marker = readMarker(runDir);
  writeMarker(runDir, { ...marker, ...patch, status, finishedAt: now.toISOString() });
  return { removed: false };
};

const AGE = /^(\d+)(ms|s|m|h|d|w)$/;
const UNIT = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

export const parseAge = (value) => {
  const match = AGE.exec(String(value));
  const amount = match === null ? 0 : Number(match[1]);
  if (match === null || amount <= 0) {
    throw new LifecycleError("EAGE", `âge invalide : ${JSON.stringify(value)} (attendu 7d, 12h, 30m…)`);
  }
  return amount * UNIT[match[2]];
};

/** Supprime les runs marqués plus vieux que `olderThan` ; ignore les dossiers non marqués et les liens. */
export const sweepRuns = ({ root, olderThan, now = Date.now(), remove = (dir) => rmSync(dir, { recursive: true, force: true }) }) => {
  const age = parseAge(olderThan);
  let entries;
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }
  const removed = [];
  for (const name of entries.sort()) {
    const dir = join(root, name);
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    let marker;
    try {
      marker = readMarker(dir);
    } catch {
      continue;
    }
    const created = Date.parse(marker.createdAt ?? "");
    if (!Number.isFinite(created) || now - created <= age) continue;
    remove(dir);
    removed.push(name);
  }
  return removed;
};

export const orphanFilters = (runId, step) => [
  "ps",
  "-aq",
  "--filter",
  `label=agent-kit.run=${labelValue("runId", runId)}`,
  "--filter",
  `label=agent-kit.step=${labelValue("step", step)}`,
];

export const sweepOrphans = ({
  runId,
  step,
  run = (command, args) => execFileSync(command, args, { encoding: "utf8" }),
  remove = (command, args) => execFileSync(command, args, { encoding: "utf8" }),
}) => {
  const output = docker(orphanFilters(runId, step), run);
  const ids = output
    .split("\n")
    .map((id) => id.trim())
    .filter((id) => id !== "");
  if (ids.length === 0) return [];
  docker(["rm", "-f", ...ids], remove);
  return ids;
};
