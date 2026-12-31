#!/usr/bin/env node
// Rétention des worktrees terminés (#429) : liste les worktrees des Projets du Home et ne retire
// avec --apply que ceux qui sont sous ~/workspace/.worktrees/<projet>/, anciens (> 7 jours),
// propres (git status --porcelain --ignored vide), sans processus actif et dont la PR est mergée
// au HEAD exact. Dry-run par défaut, jamais exécuté par un run ou un workflow.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { forgeOf, readProjects } from "../harness/core.ts";

const USAGE = "usage : just prune-worktrees [--apply] [--home <chemin>]";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const readEnv = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };

const parseArgs = (argv) => {
  let apply = false;
  let home;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--apply") {
      apply = true;
      continue;
    }
    if (arg === "--home") {
      const value = argv[index + 1];
      if (value === undefined || value.trim() === "" || value.startsWith("-")) {
        throw new Error("--home exige un chemin");
      }
      home = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`option inconnue : ${arg}`);
    throw new Error(`argument inattendu : ${arg}`);
  }
  if (home === undefined) {
    const envHome = process.env.AGENT_HOME?.trim();
    if (!envHome) throw new Error("AGENT_HOME non défini : passer --home <chemin-du-home>");
    home = envHome;
  }
  return { apply, home: home.startsWith("~/") ? join(homedir(), home.slice(2)) : resolve(home) };
};

const run = (command, args, options = {}) =>
  spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });

/** Analyse la sortie `git worktree list --porcelain`. */
export const parseWorktreeList = (output) => {
  const entries = [];
  let current;
  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === "") {
      if (current !== undefined) entries.push(current);
      current = undefined;
      continue;
    }
    if (line.startsWith("worktree ")) {
      if (current !== undefined) entries.push(current);
      current = { path: line.slice("worktree ".length), head: "", branch: undefined, detached: false, bare: false, prunable: false };
      continue;
    }
    if (current === undefined) continue;
    if (line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length);
    else if (line.startsWith("branch ")) current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    else if (line === "detached") current.detached = true;
    else if (line === "bare") current.bare = true;
    else if (line.startsWith("prunable")) current.prunable = true;
  }
  if (current !== undefined) entries.push(current);
  return entries;
};

const isWithin = (parent, child) => {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

const samePath = (a, b) => {
  const real = (value) => {
    try {
      return realpathSync(value);
    } catch {
      return resolve(value);
    }
  };
  return real(a) === real(b);
};

const isGitWorktreeDir = (path) => existsSync(join(path, ".git"));

/** Taille récursive sans suivre les liens symboliques ; dossier absent ou illisible = 0. */
export const sizeOf = (path) => {
  let total = 0;
  const walk = (entry) => {
    let info;
    try {
      info = lstatSync(entry);
    } catch {
      return;
    }
    if (info.isDirectory()) {
      let children = [];
      try {
        children = readdirSync(entry);
      } catch {
        return;
      }
      for (const child of children) walk(join(entry, child));
      return;
    }
    total += info.size;
  };
  walk(path);
  return total;
};

export const formatSize = (bytes) => {
  if (bytes < 1024) return `${bytes} o`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit += 1;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value.toFixed(1)} ${units[unit]}`;
};

/** Vrai si `text` référence `target` comme chemin (préfixe de chemin autorisé, pas de faux préfixe). */
export const referencesPath = (text, target) => {
  if (!text || !target) return false;
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(target, from);
    if (index === -1) return false;
    const before = index === 0 ? "" : text[index - 1];
    const after = text[index + target.length] ?? "";
    const beforeOk = before === "" || !/[A-Za-z0-9._/-]/.test(before);
    const afterOk = after === "" || !/[A-Za-z0-9._-]/.test(after);
    if (beforeOk && afterOk) return true;
    from = index + 1;
  }
  return false;
};

/** Cherche un processus dont le cwd ou la ligne de commande référence le worktree. */
export const findActiveProcess = (worktreePath) => {
  const targets = new Set([resolve(worktreePath)]);
  try {
    targets.add(realpathSync(worktreePath));
  } catch {
    // Dossier absent : le contrôle par chemin suffit.
  }
  let pids = [];
  try {
    pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return undefined;
  }
  for (const pid of pids) {
    let cwd;
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      cwd = "";
    }
    let cmdline = "";
    try {
      cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
        .split("\0")
        .filter((part) => part !== "")
        .join(" ");
    } catch {
      cmdline = "";
    }
    if (cwd === "" && cmdline === "") continue;
    for (const target of targets) {
      const cwdHit = cwd !== "" && (samePath(cwd, target) || isWithin(target, cwd));
      const cmdHit = cmdline !== "" && referencesPath(cmdline, target);
      if (cwdHit || cmdHit) return { pid: Number(pid), cwd, cmdline };
    }
  }
  return undefined;
};

const listWorktrees = (repo) => {
  const result = run("git", ["-C", repo, "worktree", "list", "--porcelain"], { env: readEnv });
  if (result.status !== 0) {
    return { entries: [], error: (result.stderr || result.stdout || `code ${String(result.status)}`).trim() };
  }
  return { entries: parseWorktreeList(result.stdout), error: undefined };
};

/** Découvre aussi les dossiers de worktrees hors listing git (projet inconnu, T3, non enregistré). */
const discoverLoose = (userHome, projects, seen) => {
  const loose = [];
  const add = (entry) => {
    const key = resolve(entry.path);
    if (seen.has(key)) return;
    seen.add(key);
    loose.push(entry);
  };
  const workspaceRoot = join(userHome, "workspace", ".worktrees");
  const known = new Map(projects.map((project) => [project.name, project]));
  if (existsSync(workspaceRoot)) {
    let names = [];
    try {
      names = readdirSync(workspaceRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch {
      names = [];
    }
    for (const name of names.sort()) {
      const projectDir = join(workspaceRoot, name);
      let children = [];
      try {
        children = readdirSync(projectDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
      } catch {
        children = [];
      }
      for (const child of children.sort()) {
        const path = join(projectDir, child);
        if (!isGitWorktreeDir(path)) continue;
        const project = known.get(name);
        if (project === undefined) {
          add({ path, project: undefined, projectName: name, reason: `projet « ${name} » absent de ## Projets` });
          continue;
        }
        add({ path, project, projectName: name, unregistered: true });
      }
    }
  }
  const t3Root = join(userHome, ".t3", "worktrees");
  const scanT3 = (dir, depth) => {
    if (depth > 2 || !existsSync(dir)) return;
    if (isGitWorktreeDir(dir) && !samePath(dir, t3Root)) {
      add({ path: dir, project: undefined, projectName: undefined, reason: "hors périmètre T3 (~/.t3/worktrees/)" });
      return;
    }
    let children = [];
    try {
      children = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch {
      children = [];
    }
    for (const child of children.sort()) {
      if (child === ".git") continue;
      scanT3(join(dir, child), depth + 1);
    }
  };
  scanT3(t3Root, 0);
  return loose;
};

const headShort = (sha) => (sha.length > 7 ? sha.slice(0, 7) : sha);

/** Lit les PR de la branche et exige une PR mergée dont `headRefOid` égale le HEAD du worktree. */
const mergedAtHead = (project, branch, head) => {
  let remote = project.remote;
  if (!remote) {
    const found = run("git", ["-C", project.path, "remote", "get-url", "origin"], { env: readEnv });
    if (found.status === 0) remote = found.stdout.trim();
  }
  if (!remote) return { ok: false, reason: "remote absent : PR non vérifiable" };
  const forge = forgeOf(remote);
  if (forge?.kind !== "github") return { ok: false, reason: `forge non GitHub (${remote}) : PR non vérifiable` };
  const result = run(
    "gh",
    [
      "pr",
      "list",
      "--repo",
      forge.slug,
      "--head",
      branch,
      "--state",
      "all",
      "--limit",
      "100",
      "--json",
      "number,url,state,headRefOid,mergedAt,headRefName",
    ],
    { cwd: project.path },
  );
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || `code ${String(result.status)}`).trim().split("\n")[0];
    return { ok: false, reason: `PR illisible : ${detail}` };
  }
  let prs;
  try {
    prs = JSON.parse(result.stdout);
  } catch {
    return { ok: false, reason: "PR illisible : réponse non JSON" };
  }
  if (!Array.isArray(prs)) return { ok: false, reason: "PR illisible : réponse inattendue" };
  const candidates = prs.filter(
    (pr) => typeof pr === "object" && pr !== null && (pr.headRefName === undefined || String(pr.headRefName) === branch),
  );
  const isMerged = (pr) =>
    String(pr.state ?? "").toUpperCase() === "MERGED" || (typeof pr.mergedAt === "string" && pr.mergedAt.trim() !== "");
  const match = candidates.find((pr) => isMerged(pr) && String(pr.headRefOid ?? "") === head);
  if (match !== undefined) return { ok: true, pr: match };
  const mergedOther = candidates.find(isMerged);
  if (mergedOther !== undefined) {
    return {
      ok: false,
      reason: `PR #${String(mergedOther.number ?? "?")} mergée sur ${headShort(String(mergedOther.headRefOid ?? ""))} ≠ HEAD ${headShort(head)}`,
    };
  }
  const open = candidates.find((pr) => String(pr.state ?? "").toUpperCase() === "OPEN");
  if (open !== undefined) return { ok: false, reason: `PR #${String(open.number ?? "?")} ouverte, non mergée` };
  return { ok: false, reason: `aucune PR mergée au HEAD ${headShort(head)} (branche ${branch})` };
};

const activeProcessReason = (path) => {
  const active = findActiveProcess(path);
  if (active === undefined) return undefined;
  return `processus actif (pid ${String(active.pid)}) référence le worktree`;
};

const evaluate = (entry, context) => {
  const { userHome, nowMs } = context;
  const path = resolve(entry.path);
  const sizeBytes = sizeOf(path);
  const refuse = (reason) => ({ path, project: entry.project, sizeBytes, status: "refused", reason });
  if (entry.reason !== undefined) return refuse(entry.reason);

  const t3Root = join(userHome, ".t3", "worktrees");
  if (samePath(path, t3Root) || isWithin(t3Root, path)) {
    return refuse("hors périmètre T3 (~/.t3/worktrees/)");
  }
  const project = entry.project;
  if (project === undefined) return refuse("projet absent de ## Projets");
  const expectedBase = join(userHome, "workspace", ".worktrees", project.name);
  if (!isWithin(expectedBase, path)) {
    return refuse(`chemin hors ~/workspace/.worktrees/${project.name}/`);
  }
  if (entry.unregistered === true) return refuse("répertoire non enregistré comme worktree git");
  if (!existsSync(path)) return refuse("dossier absent (worktree prunable)");

  let info;
  try {
    info = statSync(path);
  } catch (error) {
    return refuse(`dossier illisible : ${error instanceof Error ? error.message : String(error)}`);
  }
  const ageMs = nowMs - info.mtimeMs;
  if (ageMs <= MAX_AGE_MS) {
    const days = Math.max(0, ageMs) / DAY_MS;
    return refuse(`trop récent (${days.toFixed(1)} j ≤ 7 j)`);
  }

  const status = run("git", ["-C", path, "status", "--porcelain", "--ignored"], { env: readEnv });
  if (status.status !== 0) {
    const detail = (status.stderr || `code ${String(status.status)}`).trim().split("\n")[0];
    return refuse(`git status illisible : ${detail}`);
  }
  const dirtyLines = status.stdout.split(/\r?\n/).filter((line) => line !== "");
  if (dirtyLines.length > 0) {
    const ignored = dirtyLines.filter((line) => line.startsWith("!! "));
    const other = dirtyLines.filter((line) => !line.startsWith("!! "));
    if (other.length > 0) {
      const suffix = ignored.length > 0 ? " + fichiers ignorés" : "";
      return refuse(`arbre sale${suffix} : ${other[0].trim()}`);
    }
    return refuse(`fichiers ignorés présents : ${ignored[0].slice(3)}`);
  }

  const processReason = activeProcessReason(path);
  if (processReason !== undefined) return refuse(processReason);

  const branch = entry.branch;
  const head = entry.head;
  if (entry.detached || branch === undefined || branch === "") return refuse("HEAD détaché : aucune branche à vérifier");
  if (head === "") return refuse("HEAD illisible");
  const pr = mergedAtHead(project, branch, head);
  if (!pr.ok) return refuse(pr.reason);

  const ageDays = ageMs / DAY_MS;
  return {
    path,
    project,
    sizeBytes,
    status: "candidate",
    prNumber: String(pr.pr.number ?? "?"),
    head,
    ageDays,
    reason: `PR #${String(pr.pr.number ?? "?")} mergée au HEAD ${headShort(head)}, âge ${ageDays.toFixed(1)} j`,
  };
};

const line = (label, item, detail) =>
  `${label} ${item.path} (${formatSize(item.sizeBytes)}) : ${detail}`;

const main = () => {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`FAIL prune-worktrees : ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(2);
  }
  if (options.help === true) {
    console.log(USAGE);
    return;
  }
  const { apply, home } = options;
  let projects;
  try {
    projects = readProjects(home);
  } catch (error) {
    console.error(`FAIL prune-worktrees : ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const seen = new Set();
  const raw = [];
  const projectErrors = [];
  for (const project of projects) {
    const listed = listWorktrees(project.path);
    if (listed.error !== undefined) {
      projectErrors.push(`projet ${project.name} (${project.path}) : ${listed.error}`);
      continue;
    }
    for (let index = 0; index < listed.entries.length; index += 1) {
      const entry = listed.entries[index];
      if (index === 0 && samePath(entry.path, project.path)) continue;
      if (entry.bare) continue;
      const key = resolve(entry.path);
      if (seen.has(key)) continue;
      seen.add(key);
      raw.push({ ...entry, project, projectName: project.name });
    }
  }
  const userHome = homedir();
  raw.push(...discoverLoose(userHome, projects, seen));

  const nowMs = Date.now();
  const context = { userHome, nowMs };
  const items = raw
    .map((entry) => evaluate(entry, context))
    .sort((a, b) => a.path.localeCompare(b.path));
  const candidates = items.filter((item) => item.status === "candidate");
  const refused = items.filter((item) => item.status === "refused");

  for (const warning of projectErrors) console.error(`WARN prune-worktrees : ${warning}`);
  console.log(apply ? "mode : apply" : "mode : dry-run (aucune suppression ; relancer avec --apply)");
  for (const item of items) {
    if (item.status === "candidate") {
      if (apply) {
        const removed = run("git", ["-C", item.project.path, "worktree", "remove", item.path]);
        if (removed.status === 0) {
          console.log(line("supprimé", item, item.reason));
        } else {
          const detail = (removed.stderr || removed.stdout || `code ${String(removed.status)}`).trim().split("\n")[0];
          console.log(line("échec", item, `git worktree remove a refusé : ${detail}`));
        }
      } else {
        console.log(line("candidat", item, item.reason));
      }
    } else {
      console.log(line("refus", item, item.reason));
    }
  }

  if (apply) {
    for (const project of projects) {
      const pruned = run("git", ["-C", project.path, "worktree", "prune"]);
      if (pruned.status !== 0) {
        const detail = (pruned.stderr || pruned.stdout || `code ${String(pruned.status)}`).trim().split("\n")[0];
        console.log(`prune ${project.name} : échec (${detail})`);
      } else {
        console.log(`prune ${project.name} : git worktree prune`);
      }
    }
  }
  console.log(
    `${apply ? "apply" : "dry-run"} : ${String(candidates.length)} candidat(s), ${String(refused.length)} refusé(s)` +
      (apply ? "" : ", aucune suppression"),
  );
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
