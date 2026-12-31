/**
 * Cœur déterministe du harness, indépendant de tout moteur de workflows.
 *
 * Un moteur n'apporte que la durabilité : journal des étapes, threads d'agents, questions à
 * l'humain, stockage. Tous les verdicts sont calculés ici. Adapter fourni : T3 Code (.t3/workflows/).
 * Un autre système (Temporal, CI, simple boucle shell…) réimplémente seulement la séquence :
 *
 * ticket-to-pr
 *   resolveTicket → createWorktree → agent « implement » (TDD, dans le worktree)
 *   → runGate ; rouge ⇒ stderr seul à l'auteur, 3 corrections max, puis humain
 *   → runMutate (optionnel : `just mutate`) ; rouge ⇒ stderr seul à l'auteur, 3 corrections max
 *   → runVerify : `just verify` lancé par le harnais (pas par un agent), journal dans le dossier de preuve
 *     rouge ⇒ défaut sans agent ; interrompu ⇒ preuve incomplète ; code 69 (prérequis
 *     d'environnement absent) ⇒ humain direct, sans correction ni re-vérification
 *   → agent « verify » frais, boîte noire (plan.md par AC-n avant les sondes, sans lire src/), qui lit
 *     le journal machine et rend un verdict typé (pass | defect | incomplete)
 *     → checkProof (reclasse mécaniquement) → verifyRoute : defect ⇒ 1 correction + gate + re-verify,
 *       puis humain (renvoi à l'auteur borné ; re-vérifier sans commit seulement pour un défaut
 *       stable) ; incomplete ⇒ 1 re-vérification, puis PR avec raison si `just verify` est vert
 *   → review, 3 tours max : modifiedProofDiff non vide ⇒ agent « audit des preuves » (STD-034) ;
 *     agent frais → restoreIfTouched → combineReviews → mergeReview (blocker sans preuve
 *     recevable ⇒ rétrogradé en warning « non prouvé ») ;
 *     tours 2-3 seulement si blocker ouvert : fix auteur + gate, review du seul nouveau diff
 *   → re-verify si HEAD a bougé → humain (gate PR) → openPullRequest
 *     échec en `pr.gate: auto` (`/verify`, review, gate, mutation) : aucune PR, commit de sauvegarde,
 *     branche poussée, issue commentée avec le lien compare et `agent:failed` → résultat
 *     `{ failed, branch, compare }` (ADR 0020)
 * weekly-retro
 *   collectRetroFacts → agent « analyse » en lecture seule → humain → writeRetroTicket → ticket-to-pr
 *
 * Forges : GitHub (gh) et GitLab (glab). TypeScript effaçable uniquement (Node ≥ 22.18), aucune dépendance.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants as osConstants, homedir } from "node:os";
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPABILITIES_FILE, DEFAULT_CAPABILITIES, isGitlabHost, matchesUiPath, parseRemote, readCapabilities, validateProjectContract, type PrGate, type PrMerge, type SandboxCapabilities, type ShotsCapabilities, type ShotsPublish, type TicketsCapabilities } from "./capabilities.ts";
import { VERIFY_ENV_EXIT_CODE } from "./exit-codes.ts";
import { MODELS_FILE, readModelsConfig, resolveDesignReviewModels, resolveModels, resolveVerifyUiModels, type ModelSpec, type ResolvedModels, type WorkflowRole } from "./models.ts";
import { checkModelsAgainstCatalogue, readHomeT3Catalogue, readT3Catalogue } from "./catalogue.ts";
import { readMachineConfig, type MachineConfig } from "./machine.ts";
import { localTicketPath, ticketPort, type CommandRunner, type Ticket, type TicketComment } from "./tickets.ts";
import { markPrLinked, prNumberFromUrl, stateDir } from "./followup-state.ts";

export { VERIFY_ENV_EXIT_CODE };

/** Racine du kit : le parent de `harness/` (chemin réel, liens résolus). */
export const KIT_ROOT: string = resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), "..");

export const HOME_SCHEMA_VERSION = 1;
export const HOME_STATUSES = ["actif", "en pause", "archivé"] as const;

/** Racine du Home Repo actif : argument explicite, sinon `AGENT_HOME` (évalué à l'exécution). */
export const agentHome = (explicit?: string): string => {
  const value = explicit?.trim() || process.env.AGENT_HOME?.trim();
  if (!value) throw new Error("AGENT_HOME non défini : fixer AGENT_HOME=<chemin du home> (ex. dans ~/.t3/service.env) ou passer le chemin du home");
  return value.startsWith("~/") ? join(homedir(), value.slice(2)) : resolve(value);
};

export { stateDir };

const dispatchStateFile = (project: string): string =>
  join(stateDir(), "dispatch", `${project.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

/** Dernière passe de dispatch d'un projet (ISO), ou `undefined` s'il n'a jamais été dispatché. */
export const lastDispatch = (project: string): string | undefined => {
  const file = dispatchStateFile(project);
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { at?: unknown };
    return typeof raw.at === "string" ? raw.at : undefined;
  } catch {
    return undefined;
  }
};

/** Enregistre la dernière passe de dispatch d'un projet. */
export const recordDispatch = (project: string, at: string): void => {
  const file = dispatchStateFile(project);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ at }));
};

/** Journal des notifications déjà envoyées (clés de `harness/notify.ts` → ISO), hors dépôt. */
const notifyJournalFile = (): string => join(stateDir(), "dispatch", "notify.json");

/** Clés déjà notifiées ; fichier absent ou illisible = aucune (un doublon ponctuel vaut mieux qu'un tick rouge). */
export const readNotifyJournal = (): Record<string, string> => {
  const file = notifyJournalFile();
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === "string" && value.trim() !== "") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
};

/** Enregistre une clé après un envoi réussi ; un seul appel par notification envoyée. */
export const recordNotifySent = (key: string, at: string): void => {
  const file = notifyJournalFile();
  mkdirSync(dirname(file), { recursive: true });
  const current = readNotifyJournal();
  current[key] = at;
  writeFileSync(file, JSON.stringify(current));
};

/**
 * Écriture atomique (fichier temporaire dans le même dossier puis `rename`) : un lecteur ne voit
 * jamais un fichier à moitié écrit (snapshot Glance, page HTML du timer).
 */
export const writeFileAtomic = (file: string, content: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${String(process.pid)}-${String(Date.now())}-${Math.random().toString(16).slice(2)}`;
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
};

/** Snapshot Glance du Home (`status.json`), hors dépôt, à côté de l'état du dispatch. */
export const statusSnapshotFile = (): string => join(stateDir(), "status.json");

/** Écrit le snapshot Glance de façon atomique et rend son chemin. */
export const writeStatusSnapshot = (snapshot: unknown): string => {
  const file = statusSnapshotFile();
  writeFileAtomic(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return file;
};

export type StatusSnapshotRead =
  | { readonly status: "ok"; readonly file: string; readonly snapshot: unknown }
  | { readonly status: "absent"; readonly file: string }
  | { readonly status: "invalid"; readonly file: string; readonly error: string };

/** Lit `status.json` sans jamais inventer un état : absent, illisible ou objet JSON rendu tel quel. */
export const readStatusSnapshot = (): StatusSnapshotRead => {
  const file = statusSnapshotFile();
  if (!existsSync(file)) return { status: "absent", file };
  try {
    return { status: "ok", file, snapshot: JSON.parse(readFileSync(file, "utf8")) as unknown };
  } catch (error) {
    return { status: "invalid", file, error: error instanceof Error ? error.message : String(error) };
  }
};

/** Sentinelle de pause du dispatch : un fichier local, jamais un état T3 (le cœur reste indépendant).
 *  Hors du dossier `dispatch/` : un projet nommé « pause » y aurait le même chemin que son état. */
const dispatchPauseFile = (): string => join(stateDir(), "dispatch-pause.json");
const dispatchResumedFile = (): string => join(stateDir(), "dispatch-resumed.json");

export interface DispatchPause {
  /** Raison affichée par le workflow `dispatch` (jamais vide). */
  readonly reason: string;
  /** Date de pose (ISO), si la sentinelle la porte. */
  readonly at?: string;
  /** Notifier la pause sans attendre 30 min (disjoncteur : elle mérite un humain tout de suite). */
  readonly immediate?: boolean;
}

export interface DispatchPauseOptions {
  readonly immediate?: boolean;
}

/** Met le dispatch en pause : plus aucun tick ne démarre de run jusqu'à `dispatchResume`. */
export const dispatchPause = (reason: string, options: DispatchPauseOptions = {}): void => {
  const trimmed = reason.trim();
  if (trimmed === "") throw new Error("dispatchPause : raison requise (elle sera affichée au prochain tick)");
  const file = dispatchPauseFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      reason: trimmed,
      at: new Date().toISOString(),
      ...(options.immediate === true ? { immediate: true } : {}),
    }),
  );
};

/**
 * Date ISO de la dernière levée de pause du dispatch, ou `undefined`. Le disjoncteur ignore les
 * runs terminés avant cette reprise : une pause levée à la main ne se re-déclenche pas sur
 * l'historique qui l'avait posée.
 */
export const lastDispatchResume = (): string | undefined => {
  const file = dispatchResumedFile();
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { at?: unknown };
    return typeof raw.at === "string" && Number.isFinite(Date.parse(raw.at)) ? raw.at : undefined;
  } catch {
    return undefined;
  }
};

/** Lève la pause du dispatch ; sans pause posée, ne fait rien. */
export const dispatchResume = (): void => {
  const file = dispatchPauseFile();
  if (!existsSync(file)) return;
  rmSync(file, { force: true });
  const resumed = dispatchResumedFile();
  mkdirSync(dirname(resumed), { recursive: true });
  writeFileSync(resumed, JSON.stringify({ at: new Date().toISOString() }));
};

/**
 * Pause posée, ou `undefined`. Une sentinelle illisible reste une pause (fermé par défaut) : mieux
 * vaut un dispatch arrêté qu'un run de l'ancienne version démarré pendant une bascule.
 */
export const readDispatchPause = (): DispatchPause | undefined => {
  const file = dispatchPauseFile();
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { reason?: unknown; at?: unknown; immediate?: unknown };
    const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
    return {
      reason: reason === "" ? "sentinelle illisible (pause maintenue)" : reason,
      ...(typeof raw.at === "string" ? { at: raw.at } : {}),
      ...(raw.immediate === true ? { immediate: true } : {}),
    };
  } catch {
    return { reason: "sentinelle illisible (pause maintenue)" };
  }
};

export const tail = (text: string, max = 8_000): string =>
  text.length <= max ? text : `[… ${text.length - max} caractères tronqués]\n${text.slice(-max)}`;

// ── Processus ──────────────────────────────────────────────────────────────────

export interface Exec {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
export interface ExecOptions {
  readonly cwd: string;
  readonly env?: Record<string, string>;
  readonly timeoutMs?: number;
}

/** Lance une commande sans shell. Code ≠ 0 et timeout (code 124) sont des données ; seul un échec de lancement rejette. */
export const exec = (cmd: string, args: ReadonlyArray<string>, opts: ExecOptions): Promise<Exec> =>
  new Promise((done, fail) => {
    const timeout = opts.timeoutMs ?? 30 * 60_000;
    execFile(cmd, [...args], { cwd: opts.cwd, env: { ...process.env, ...opts.env }, timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error === null) return done({ code: 0, stdout, stderr });
      if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
      if (error.killed) return done({ code: 124, stdout, stderr: `${stderr}\n[timeout après ${timeout / 1000}s]` });
      fail(new Error(`${cmd} : ${error.message}`));
    });
  });

/** Délai court pour laisser le noyau livrer un signal de groupe puis reaper les orphelins. */
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const signalCode = (signal: NodeJS.Signals | null): number => {
  if (signal === null) return 1;
  const number = osConstants.signals[signal] ?? 0;
  return number === 0 ? 1 : 128 + number;
};

/**
 * Lance une commande dans son propre groupe et tue le groupe entier au délai (SIGTERM, puis
 * SIGKILL après 30 s). Après la mort du chef de groupe, attend que les descendants aient disparu :
 * `timeout` rendait la main dès que `just` était mort, alors qu'un petit-fils pouvait encore courir
 * ou rester zombie, et le test du groupe tué le voyait vivant. Code de délai : 124, comme `timeout`.
 */
const execGroup = (command: string, args: ReadonlyArray<string>, opts: ExecOptions): Promise<Exec> =>
  new Promise((done, fail) => {
    const timeout = opts.timeoutMs ?? 30 * 60_000;
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    let timedOut = false;
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const group = (signal: NodeJS.Signals): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        // Groupe déjà vide : rien à tuer.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      group("SIGTERM");
    }, timeout);
    const killer = setTimeout(() => group("SIGKILL"), timeout + 30_000);
    const settle = async (): Promise<void> => {
      clearTimeout(timer);
      clearTimeout(killer);
      const pgid = child.pid;
      // Un run normal ne tue pas un service laissé en fond par la recette : seul le délai nettoie.
      if (!timedOut || pgid === undefined) return;
      const alive = (): boolean => {
        try {
          process.kill(-pgid, 0);
          return true;
        } catch {
          return false;
        }
      };
      if (alive()) group("SIGKILL");
      const deadline = Date.now() + 5_000;
      while (alive() && Date.now() < deadline) await pause(10);
    };
    child.once("error", (error) => {
      clearTimeout(timer);
      clearTimeout(killer);
      fail(new Error(`${command} : ${error.message}`));
    });
    child.once("close", (code, signal) => {
      void settle().then(() => done({ code: timedOut ? 124 : code ?? signalCode(signal), stdout: "", stderr }));
    });
  });

/** Comme `exec`, mais rejette si le code ≠ 0 ; rend stdout sans espaces de bord. */
export const sh = async (cmd: string, args: ReadonlyArray<string>, opts: ExecOptions): Promise<string> => {
  const r = await exec(cmd, args, opts);
  if (r.code !== 0) throw new Error(`${cmd} ${args.join(" ")} → ${r.code}\n${tail(r.stderr, 2_000)}`);
  return r.stdout.trim();
};

// ── Projets et validation du Home Repo ─────────────────────────────────────────

export interface Project {
  readonly name: string;
  readonly path: string; // absolu
  readonly remote: string; // "" si aucun
  readonly base: string;
  readonly status: string; // actif | en pause | archivé
}

export interface HomeCheck {
  readonly ok: boolean;
  readonly home: string;
  readonly file: string;
  readonly schemaVersion: number | null;
  readonly projects: ReadonlyArray<Project>;
  /** Plafond machine déclaré par `machine.json`, ou absent. */
  readonly machine?: MachineConfig;
  readonly errors: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

const toPath = (p: string, home: string): string => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : resolve(home, p));

const cells = (line: string): Array<string> =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim().replace(/^`(.*)`$/, "$1"));

const projectsSection = (md: string): string | undefined => md.split(/^## /m).find((s) => /^Projets\b/.test(s));

const rowToProject = ([name = "", rawPath = "", remote = "", base = "", status = ""]: ReadonlyArray<string>, dir: string): Project => ({
  name,
  path: toPath(rawPath, dir),
  remote: remote === "—" || remote === "-" ? "" : remote,
  base: base || "main",
  status,
});

/** Fichier portant `## Projets` : nom configuré, sinon `AGENTS.md` (si `## Projets`), sinon `INSTANCE.md`. */
export const projectsFile = (home?: string, fileName?: string): string => {
  const dir = agentHome(home);
  const configured = fileName?.trim() || process.env.AGENT_HOME_PROJECTS_FILE?.trim();
  if (configured) return isAbsolute(configured) ? configured : join(dir, configured);
  const agentsMd = join(dir, "AGENTS.md");
  if (existsSync(agentsMd) && projectsSection(readFileSync(agentsMd, "utf8")) !== undefined) return agentsMd;
  const instanceMd = join(dir, "INSTANCE.md");
  if (existsSync(instanceMd)) return instanceMd;
  return agentsMd;
};

/** Colonnes : Nom | Chemin (relatif au Home Repo, `~/…` ou absolu) | Remote | Base | Statut. */
export const readProjects = (home?: string, fileName?: string): ReadonlyArray<Project> => {
  const dir = agentHome(home);
  const file = projectsFile(dir, fileName);
  if (!existsSync(file)) throw new Error(`fichier projets introuvable : ${file}`);
  const md = readFileSync(file, "utf8");
  const section = projectsSection(md);
  if (section === undefined) throw new Error(`section « ## Projets » absente de ${file}`);
  return section
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => rowToProject(cells(line), dir));
};

const parseDispatchProjects = (md: string): ReadonlyArray<string> => {
  const section = md.split(/^## /m).find((s) => /^Dispatch\b/.test(s));
  if (section === undefined) return [];
  return section
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => cells(line)[0] ?? "")
    .filter((name) => name.length > 0);
};

/** Projets de la section `## Dispatch` du home (table à une colonne `Nom`). Vide = dispatch manuel. */
export const readDispatchProjects = (home?: string, fileName?: string): ReadonlyArray<string> => {
  const dir = agentHome(home);
  const file = projectsFile(dir, fileName);
  if (!existsSync(file)) return [];
  return parseDispatchProjects(readFileSync(file, "utf8"));
};

const validateDispatchEntries = (
  content: string,
  projects: ReadonlyArray<Project>,
  missingPathNames: ReadonlySet<string>,
  errors: Array<string>,
  warnings: Array<string>,
): void => {
  const byName = new Map<string, Project>();
  for (const proj of projects) {
    if (!byName.has(proj.name)) byName.set(proj.name, proj);
  }
  const seen = new Set<string>();
  for (const name of parseDispatchProjects(content)) {
    if (seen.has(name)) {
      errors.push(`## Dispatch : projet en doublon « ${name} »`);
      continue;
    }
    seen.add(name);
    const proj = byName.get(name);
    if (proj === undefined) {
      errors.push(`## Dispatch : projet « ${name} » absent de ## Projets (l'ajouter à ## Projets ou le retirer de ## Dispatch)`);
      continue;
    }
    if (proj.status !== "actif") {
      errors.push(
        `## Dispatch : projet « ${name} » a le statut « ${proj.status || "vide"} » (seul « actif » peut être dispatché : passer le statut à « actif » ou retirer « ${name} » de ## Dispatch)`,
      );
      continue;
    }
    if (missingPathNames.has(name)) continue;
    if (!existsSync(proj.path)) {
      warnings.push(`## Dispatch : dossier local absent pour « ${name} » (${proj.path}) — validation de ${CAPABILITIES_FILE} ignorée`);
      continue;
    }
    const contract = readCapabilities(proj.path);
    const contractFile = join(proj.path, CAPABILITIES_FILE);
    if (!contract.ok || contract.capabilities === undefined) {
      errors.push(`## Dispatch : ${CAPABILITIES_FILE} invalide pour « ${name} » (${contract.errors.join(" ; ")}) — corriger ${contractFile}`);
      continue;
    }
    if (contract.capabilities.dispatch === undefined) {
      const fix = existsSync(contractFile)
        ? `ajouter "dispatch": { "every": "2 minutes", "wip": 1 } dans ${contractFile}`
        : `créer ${contractFile} avec un bloc "dispatch": { "every": "2 minutes", "wip": 1 }`;
      errors.push(`## Dispatch : projet « ${name} » — bloc « dispatch » absent (${fix} ou retirer « ${name} » de ## Dispatch)`);
    }
  }
};

const HOME_BRANCH_LINE = /^Branche servie\s*:\s*(.*)$/m;

/** Ligne dédiée `Branche servie : \`main\`` de `AGENTS.md` : branche attendue du checkout servi. */
const declaredHomeBranch = (content: string): { readonly value?: string; readonly problem?: string } => {
  const match = HOME_BRANCH_LINE.exec(content);
  if (match === null) return {};
  const raw = (match[1] ?? "").trim();
  const value = raw.startsWith("`") && raw.endsWith("`") && raw.length >= 2 ? raw.slice(1, -1).trim() : raw;
  if (value === "" || /\s/.test(value)) {
    return {
      problem: `branche servie invalide dans AGENTS.md : « ${raw} » (attendu « Branche servie : \`main\` »)`,
    };
  }
  return { value };
};

const gitValue = (dir: string, args: ReadonlyArray<string>): string | undefined => {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return undefined;
  }
};

/**
 * Signale sans bloquer l'état du checkout du Home : branche déclarée, upstream et arbre sale.
 * Les avertissements n'empêchent pas un run sur un fichier hors contrat ; hors dépôt git, silence.
 */
const validateHomeGit = (
  dir: string,
  file: string,
  declared: { readonly value?: string; readonly problem?: string },
  warnings: Array<string>,
): void => {
  if (declared.problem !== undefined || !existsSync(join(dir, ".git"))) return;
  const expected = declared.value ?? "main";
  if (declared.value === undefined) {
    warnings.push(
      `branche servie non déclarée dans ${file} : ajouter « Branche servie : \`${expected}\` » (défaut « ${expected} » contrôlé)`,
    );
  }
  const head = gitValue(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"])?.trim();
  if (head === undefined) {
    warnings.push(
      `branche servie : HEAD détaché au lieu de « ${expected} » (déclaré dans ${file}) — revenir sur ${expected}`,
    );
  } else if (head !== expected) {
    warnings.push(
      `branche servie : checkout sur « ${head} » au lieu de « ${expected} » (déclaré dans ${file}) — basculer sur ${expected} ou déclarer la branche`,
    );
  }
  const upstream = gitValue(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])?.trim();
  if (upstream !== undefined && upstream !== "") {
    const counts = gitValue(dir, ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"])?.trim();
    const [aheadText, behindText] = (counts ?? "").split(/\s+/);
    const ahead = Number.parseInt(aheadText ?? "", 10);
    const behind = Number.parseInt(behindText ?? "", 10);
    if (Number.isFinite(ahead) && Number.isFinite(behind) && (ahead > 0 || behind > 0)) {
      warnings.push(
        `branche ${head ?? "HEAD"} diverge de son upstream ${upstream} (${ahead} en avance, ${behind} en retard) — fusionner ou pousser avant de servir le Home`,
      );
    }
  }
  const status = gitValue(dir, ["status", "--porcelain", "--untracked-files=all"]);
  if (status !== undefined && status.trim() !== "") {
    const files = status
      .split(/\r?\n/)
      .filter((line) => line.length > 3)
      .map((line) => line.slice(3).trim())
      .filter((name) => name !== "");
    if (files.length > 0) {
      const shown = files.slice(0, 5).join(", ");
      const more = files.length > 5 ? `, +${files.length - 5} autre(s)` : "";
      warnings.push(
        `arbre sale : ${files.length} fichier(s) non commité(s) (${shown}${more}) — commiter ou ranger avant de servir le Home (ne bloque pas)`,
      );
    }
  }
};

/** Contrôle le contrat du Home Repo : existence, schéma, longueur AGENTS.md, import CLAUDE.md, tables ## Projets et ## Dispatch. */
export const validateHome = (home?: string, fileName?: string): HomeCheck => {
  const dir = agentHome(home);
  const errors: Array<string> = [];
  const warnings: Array<string> = [];
  if (!existsSync(dir)) {
    errors.push(`dossier home introuvable : ${dir}`);
    return { ok: false, home: dir, file: "", schemaVersion: null, projects: [], errors, warnings };
  }
  const file = projectsFile(dir, fileName);
  if (!existsSync(file)) {
    errors.push(`fichier projets introuvable : ${file}`);
    return { ok: false, home: dir, file, schemaVersion: null, projects: [], errors, warnings };
  }

  const content = readFileSync(file, "utf8");
  const marker = /<!--\s*home-schema:\s*(\d+)\s*-->/.exec(content);
  const schemaVersion = marker === null ? null : Number(marker[1]);
  if (schemaVersion !== null && schemaVersion !== HOME_SCHEMA_VERSION) {
    errors.push(`version de schéma home non supportée (v${schemaVersion}, le kit attend v${HOME_SCHEMA_VERSION}) : aligner kit_ref ou migrer le home`);
  } else if (schemaVersion === null) {
    if (basename(file) === "INSTANCE.md") {
      warnings.push(`format legacy INSTANCE.md sans marqueur <!-- home-schema: ${HOME_SCHEMA_VERSION} --> (migrer vers templates/home/)`);
    } else {
      errors.push(`marqueur <!-- home-schema: ${HOME_SCHEMA_VERSION} --> absent de ${file}`);
    }
  }

  const agentsPath = join(dir, "AGENTS.md");
  if (existsSync(agentsPath)) {
    const agentsMd = file === agentsPath ? content : readFileSync(agentsPath, "utf8");
    const lines = (agentsMd.match(/\n/g) ?? []).length;
    if (lines >= 120) errors.push(`AGENTS.md trop long (${lines} lignes, max 119)`);
  }

  const claudePath = join(dir, "CLAUDE.md");
  if (existsSync(claudePath)) {
    const claudeMd = readFileSync(claudePath, "utf8");
    if (!claudeMd.split(/\r?\n/).includes("@AGENTS.md")) errors.push("CLAUDE.md doit importer @AGENTS.md");
  }

  const projects: Array<Project> = [];
  const missingPathNames = new Set<string>();
  const section = projectsSection(content);
  if (section === undefined) {
    errors.push(`section « ## Projets » absente de ${file}`);
  } else {
    const tableLines = section.split(/\r?\n/).filter((line) => line.startsWith("|"));
    if (tableLines.length < 2) {
      errors.push(`table « ## Projets » incomplète dans ${file}`);
    } else {
      const header = cells(tableLines[0] ?? "").map((h) => h.toLowerCase());
      const expected = ["nom", "chemin", "remote", "base", "statut"];
      if (expected.some((col, i) => header[i] !== col)) {
        errors.push(`en-tête de table invalide dans ${file} : attendu « ${expected.join(" | ")} »`);
      }
      const sep = cells(tableLines[1] ?? "");
      if (sep.length < 5 || sep.slice(0, 5).some((c) => !/^:?-+:?$/.test(c))) {
        errors.push(`séparateur de table markdown invalide dans ${file}`);
      }
      const seen = new Set<string>();
      for (const line of tableLines.slice(2)) {
        const cols = cells(line);
        const [name = "", rawPath = "", , , status = ""] = cols;
        if (!name) errors.push(`ligne sans nom dans ## Projets de ${file}`);
        else if (seen.has(name)) errors.push(`projet en doublon dans ## Projets : ${name}`);
        if (name) seen.add(name);
        if (!rawPath) {
          errors.push(`chemin manquant pour « ${name || "?"} » dans ## Projets`);
          if (name) missingPathNames.add(name);
        }
        if (!HOME_STATUSES.includes(status as (typeof HOME_STATUSES)[number])) {
          errors.push(`statut invalide pour « ${name || "?"} » (${status || "vide"}) : attendu ${HOME_STATUSES.join(" | ")}`);
        }
        projects.push(rowToProject(cols, dir));
      }
    }
  }

  validateDispatchEntries(content, projects, missingPathNames, errors, warnings);

  const modelsCheck = readModelsConfig(dir);
  if (!modelsCheck.ok) {
    errors.push(...modelsCheck.errors);
  } else if (modelsCheck.config?.projects !== undefined) {
    const known = new Set(projects.map((p) => p.name));
    for (const name of Object.keys(modelsCheck.config.projects)) {
      if (!known.has(name)) {
        errors.push(
          `${MODELS_FILE} : projet « ${name} » absent de ## Projets (l'ajouter à ## Projets ou le retirer de ${MODELS_FILE})`,
        );
      }
    }
  }
  if (modelsCheck.ok && modelsCheck.config !== undefined) {
    // Un catalogue privé à la racine du Home remplace entièrement celui du kit (jamais fusion).
    const catalogue = readHomeT3Catalogue(dir) ?? readT3Catalogue(KIT_ROOT);
    if (!catalogue.ok) {
      errors.push(...catalogue.errors);
    } else if (catalogue.catalogue !== undefined) {
      const checked = checkModelsAgainstCatalogue(modelsCheck.config, catalogue.catalogue, catalogue.source);
      errors.push(...checked.errors);
      warnings.push(...checked.warnings);
    }
  }

  const machine = readMachineConfig(dir);
  if (!machine.ok) errors.push(...machine.errors);

  const declared = declaredHomeBranch(content);
  if (declared.problem !== undefined) errors.push(declared.problem);
  validateHomeGit(dir, file, declared, warnings);

  return {
    ok: errors.length === 0,
    home: dir,
    file,
    schemaVersion,
    projects,
    ...(machine.ok && machine.config !== undefined ? { machine: machine.config } : {}),
    errors,
    warnings,
  };
};

/** Résout le modèle principal et ses fallbacks depuis `$AGENT_HOME/models.json` (rôle et projet optionnels). */
export const resolveWorkflowModels = (
  role: WorkflowRole,
  project?: string,
  home?: string,
): ResolvedModels => {
  const check = readModelsConfig(agentHome(home));
  if (!check.ok) throw new Error(check.errors.join("\n"));
  return resolveModels(check.config, role, project);
};

/** Résout le modèle principal configuré dans `$AGENT_HOME/models.json` pour un rôle de workflow (et un projet optionnel). */
export const resolveWorkflowModel = (role: WorkflowRole, project?: string, home?: string): ModelSpec | undefined =>
  resolveWorkflowModels(role, project, home).primary;

/** Relecteur de design : rôle `design-review` explicite, sinon repli sur `review` (AC-3). */
export const resolveWorkflowDesignReviewModels = (project?: string, home?: string): ResolvedModels => {
  const check = readModelsConfig(agentHome(home));
  if (!check.ok) throw new Error(check.errors.join("\n"));
  return resolveDesignReviewModels(check.config, project);
};

/** Vérificateur UI : rôle `verify-ui` explicite, sinon repli sur `review`. */
export const resolveWorkflowVerifyUiModels = (project?: string, home?: string): ResolvedModels => {
  const check = readModelsConfig(agentHome(home));
  if (!check.ok) throw new Error(check.errors.join("\n"));
  return resolveVerifyUiModels(check.config, project);
};

/** Rôles d'un run `ticket-to-pr` journalisés dans la rétro (le rôle `analyse` n'y intervient pas). */
export const RUN_MODEL_ROLES = ["implement", "verify", "verify-ui", "review"] as const;
export type RunModelRole = (typeof RUN_MODEL_ROLES)[number];

/**
 * Modèle configuré par rôle pour un run, tel que `models.json` le résout au moment de
 * `record-findings` : la spec principale, pas le fallback effectivement utilisé sur quota.
 * `roles` restreint aux rôles réellement servis (ex. `verify-ui` seulement sur un diff UI).
 */
export const modelsByRole = (
  project?: string,
  home?: string,
  roles: ReadonlyArray<RunModelRole> = RUN_MODEL_ROLES,
): Partial<Record<RunModelRole, ModelSpec>> => {
  const check = readModelsConfig(agentHome(home));
  if (!check.ok) throw new Error(check.errors.join("\n"));
  const out: Partial<Record<RunModelRole, ModelSpec>> = {};
  for (const role of roles) {
    const spec = resolveModels(check.config, role, project).primary;
    if (spec !== undefined) out[role] = spec;
  }
  return out;
};

/** Un nom de la table, ou un chemin (absolu ou relatif au Home Repo). */
export const resolveProject = (nameOrPath: string, home?: string, fileName?: string): Project => {
  const dir = agentHome(home);
  const projects = readProjects(dir, fileName);
  const found = projects.find((p) => p.name === nameOrPath || p.path === toPath(nameOrPath, dir));
  if (found !== undefined) return found;
  if (!nameOrPath.includes("/")) {
    throw new Error(`projet « ${nameOrPath} » absent de la table ## Projets de ${projectsFile(dir, fileName)} (${projects.map((p) => p.name).join(", ")})`);
  }
  const path = toPath(nameOrPath, dir);
  return { name: basename(path), path, remote: "", base: "main", status: "hors table" };
};

// ── ticket-to-pr ───────────────────────────────────────────────────────────────

export interface Resolved {
  readonly name: string;
  readonly repo: string;
  readonly remote: string;
  readonly base: string;
  /** Fichier local ou référence stable (`#N`, `PROJ-42`) ; absent si le ticket n'en a pas. */
  readonly ticketFile?: string;
  /** URL de la forge quand elle existe (issue GitHub/GitLab, recette) : le corps de PR la cite. */
  readonly ticketUrl?: string;
  readonly ticket: string;
  readonly ticketTitle: string;
  /**
   * Commentaires allowlistés du ticket, figés à la résolution (`fetch` unique) : les briefs les
   * lisent tels quels, un commentaire posté pendant le run ne les modifie pas (AC-4 de #195).
   */
  readonly comments?: ReadonlyArray<TicketComment>;
  /** `pr.gate` du contrat ; absent dans les runs journalisés avant son ajout = `human`. */
  readonly prGate?: PrGate;
  /** Label de levée du guard du contrat (`tickets.labels.allowGuardChanges`, défaut `allow-guard-changes`). */
  readonly allowGuardLabel?: string;
  /** Exigence d'isolation du contrat ; absent des runs journalisés avant l'ADR 0019 = non sandboxé. */
  readonly sandbox?: SandboxCapabilities;
  /** Capacité de captures du contrat ; absent des runs journalisés avant #150 = aucune passe de design. */
  readonly shots?: ShotsCapabilities;
  /**
   * `docs/design/DESIGN.md` présent dans le dépôt à la résolution (#297) : calculé ici, jamais par
   * un brief (le brief reste pur) ; absent des runs journalisés avant #297 = pas de rappel design.
   */
  readonly hasDesign?: boolean;
}

/** Résout un ticket : fichier local, recette `just ticket <ref>` (Jira, Linear…), ou issue forge (#N / N / URL). */
const loadTicket = async (
  repo: string,
  remote: string,
  recipes: ReadonlyArray<string>,
  ref: string,
): Promise<{ ticketFile: string; ticket: string; ticketTitle: string }> => {
  const file = isAbsolute(ref) ? ref : join(repo, ref);
  if (existsSync(file)) {
    const ticket = readFileSync(file, "utf8");
    return { ticketFile: file, ticket, ticketTitle: /^#\s+(.+)$/m.exec(ticket)?.[1]?.trim() ?? basename(file) };
  }
  if (recipes.includes("ticket")) {
    const ticket = await sh("just", ["ticket", ref], { cwd: repo, timeoutMs: 60_000 });
    return { ticketFile: ref, ticket, ticketTitle: /^#\s+(.+)$/m.exec(ticket)?.[1]?.trim() ?? ref };
  }
  const num = /^(?:#|https?:\/\/.+\/issues\/)?(\d+)$/.exec(ref.trim())?.[1];
  if (num !== undefined) {
    const forge = forgeOf(remote);
    if (forge?.kind === "github") {
      const raw = JSON.parse(await sh("gh", ["issue", "view", num, "--repo", forge.slug, "--json", "title,body,url"], { cwd: repo, timeoutMs: 60_000 }));
      const ticketTitle = String(raw.title ?? `#${num}`).trim();
      const ticket = `# ${ticketTitle}\n\nSource : ${raw.url ?? `#${num}`}\n\n${String(raw.body ?? "").trim()}\n`;
      return { ticketFile: `#${num}`, ticket, ticketTitle };
    }
    if (forge?.kind === "gitlab") {
      const raw = await glabApi(forge.host, `${project(forge.path)}/issues/${num}`);
      const ticketTitle = String(raw.title ?? `#${num}`).trim();
      const ticket = `# ${ticketTitle}\n\nSource : ${raw.web_url ?? `#${num}`}\n\n${String(raw.description ?? "").trim()}\n`;
      return { ticketFile: `#${num}`, ticket, ticketTitle };
    }
  }
  throw new Error(`ticket introuvable : ${ref} (fichier local, issue #N de la forge, ou recette « just ticket »)`);
};

/** Port ticket du contrat ; `github` exige un remote GitHub (le slug vient du remote). */
const contractPort = (
  remote: string,
  tickets: TicketsCapabilities,
  run?: CommandRunner,
) => {
  let slug: string | undefined;
  if (tickets.kind === "github") {
    const forge = forgeOf(remote);
    if (forge?.kind !== "github") {
      throw new Error(
        `tickets.kind "github" mais le remote n'est pas GitHub (${remote || "aucun"}) : corriger harness.json ou le remote`,
      );
    }
    slug = forge.slug;
  }
  return ticketPort(tickets, {
    ...(slug === undefined ? {} : { slug }),
    ...(run === undefined ? {} : { run }),
  });
};

/** Ticket lu par le port du contrat (`harness.json`) : `ticketFile` est la référence stable du port. */
const loadTicketFromContract = async (
  repo: string,
  remote: string,
  ref: string,
  tickets: TicketsCapabilities,
): Promise<{ ticketFile?: string; ticketUrl?: string; ticket: string; ticketTitle: string }> => {
  const ticket = await contractPort(remote, tickets).fetch(repo, ref);
  return {
    ticketFile: ticket.ref,
    ...(ticket.url === undefined ? {} : { ticketUrl: ticket.url }),
    ticket: ticket.body,
    ticketTitle: ticket.title,
    ...(ticket.comments === undefined || ticket.comments.length === 0
      ? {}
      : { comments: ticket.comments }),
  };
};

export interface SandboxAvailability {
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * Sonde de l'Exécuteur, injectée par l'adapter (ADR 0019). `harness/` ne sonde jamais lui-même :
 * il ne connaît ni binaire, ni chemin. Sans port, le préflight reste fermé.
 */
export type ExecutorProbe = (run?: SandboxRun) => Promise<SandboxAvailability>;

/** Ce que la sonde doit savoir du run pour exiger les identifiants de chaque agent routé (#294). */
export interface SandboxRun {
  readonly project: string;
  /** La passe de design tournera-t-elle (`shots.kind: "recipe"`) ? */
  readonly designReview: boolean;
}

/** Aucun Exécuteur disponible : un run `sandbox.required` ne démarre pas. */
const noExecutor: ExecutorProbe = async () => ({
  ok: false,
  detail: "aucun Exécuteur installé (ADR 0019 : Sandcastle arrive avec le ticket #142)",
});

/**
 * Préflight du contrat `sandbox` : un run qui exige l'isolation ne démarre pas sans Exécuteur.
 * Fail-closed, avant tout clone ou worktree.
 */
const sandboxPreflight = async (
  sandbox: SandboxCapabilities,
  executorAvailable: ExecutorProbe,
  run: SandboxRun,
): Promise<void> => {
  if (!sandbox.required) return;
  const availability = await executorAvailable(run).catch(
    (error: unknown): SandboxAvailability => ({
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    }),
  );
  if (availability.ok) return;
  const profile = sandbox.profile === undefined ? "" : `, profile: "${sandbox.profile}"`;
  throw new Error(
    `sandbox requis (network: "${sandbox.network}"${profile}) mais Exécuteur indisponible (${availability.detail}) : le run est refusé avant tout clone ou worktree (ADR 0019). Repasser "sandbox.required" à false pour l'assumer explicitement, ou installer l'Exécuteur.`,
  );
};

interface ResolvedProject {
  readonly proj: Project;
  readonly repo: string;
  readonly remote: string;
  readonly recipes: ReadonlyArray<string>;
  readonly capabilities: import("./capabilities.ts").Capabilities;
}

/** Valide le projet et son contrat (just guard + just check + skill verify) ; partagé ticket/synthétique. */
const resolveProjectContract = async (
  repoPath: string,
  home?: string,
  executorAvailable: ExecutorProbe = noExecutor,
): Promise<ResolvedProject> => {
  const proj = resolveProject(repoPath, home);
  const modelsCheck = readModelsConfig(agentHome(home));
  if (!modelsCheck.ok) throw new Error(modelsCheck.errors.join("\n"));
  const repo = proj.path;
  if (!existsSync(join(repo, ".git"))) throw new Error(`${repo} absent ou non git : le cloner (AGENTS.md § Session)`);
  const recipes = (await sh("just", ["--summary"], { cwd: repo })).split(/\s+/).filter(Boolean);
  const missing = ["guard", "check"].filter((r) => !recipes.includes(r));
  if (missing.length > 0) throw new Error(`recettes just absentes (${missing.join(", ")}) : lancer /init-project en retrofit`);
  if (!existsSync(join(repo, ".agents/skills/verify/SKILL.md"))) throw new Error("skill /verify absent : lancer /init-project");
  const remote = proj.remote || (await exec("git", ["remote", "get-url", "origin"], { cwd: repo })).stdout.trim();
  const contract = await validateProjectContract(repo, { remote, recipes });
  if (!contract.ok || contract.capabilities === undefined) {
    throw new Error(contract.errors.join("\n"));
  }
  for (const warning of contract.warnings) console.warn(`WARN ${warning}`);
  await sandboxPreflight(contract.capabilities.sandbox, executorAvailable, {
    project: proj.name,
    designReview: contract.capabilities.shots.kind === "recipe",
  });
  return { proj, repo, remote, recipes, capabilities: contract.capabilities };
};

const resolvedBlank = (base: ResolvedProject, baseBranch: string | undefined, loaded: {
  ticketFile?: string;
  ticketUrl?: string;
  ticket: string;
  ticketTitle: string;
  comments?: ReadonlyArray<TicketComment>;
}): Resolved => ({
  name: base.proj.name,
  repo: base.repo,
  remote: base.remote,
  base: baseBranch ?? base.proj.base,
  prGate: base.capabilities.pr.gate,
  allowGuardLabel: base.capabilities.tickets.labels.allowGuardChanges ?? "allow-guard-changes",
  sandbox: base.capabilities.sandbox,
  shots: base.capabilities.shots,
  hasDesign: hasDesignContract(base.repo),
  ...loaded,
});

/** Résout le projet et valide son contrat (just guard + just check + skill verify). Rejette avec la consigne à suivre. */
export const resolveTicket = async (
  repoPath: string,
  ticketPath: string,
  baseBranch?: string,
  home?: string,
  executorAvailable: ExecutorProbe = noExecutor,
): Promise<Resolved> => {
  const base = await resolveProjectContract(repoPath, home, executorAvailable);
  const loaded = existsSync(join(base.repo, "harness.json"))
    ? await loadTicketFromContract(base.repo, base.remote, ticketPath, base.capabilities.tickets)
    : await loadTicket(base.repo, base.remote, base.recipes, ticketPath);
  return resolvedBlank(base, baseBranch, loaded);
};

/**
 * Résout un run sans ticket du tracker (ratchet quotidien, #233) : même validation de contrat,
 * mais le « ticket » est synthétique — référence stable `ref` (branche du worktree), titre et
 * corps fournis par l'appelant. Aucune lecture du tracker, aucun commentaire.
 */
export const resolveSyntheticTicket = async (
  repoPath: string,
  local: { readonly ref: string; readonly title: string; readonly body: string },
  baseBranch?: string,
  home?: string,
  executorAvailable: ExecutorProbe = noExecutor,
): Promise<Resolved> => {
  const base = await resolveProjectContract(repoPath, home, executorAvailable);
  return resolvedBlank(base, baseBranch, {
    ticketFile: local.ref,
    ticket: local.body,
    ticketTitle: local.title,
  });
};

export interface PrGateFacts {
  readonly openBlockers: number;
  readonly allowGuardChanges: boolean;
  /** La première preuve /verify a échoué et l'auteur a dû corriger. */
  readonly verifyRetried: boolean;
  /** Preuve livrée incomplète : `just verify` vert, aucun défaut observé, mais des AC-n non observés. */
  readonly proofIncomplete?: boolean;
  /** Rayon d'impact (`just risk`) ; seul `low` laisse `pr.gate: auto` ouvrir la PR prête. */
  readonly risk: BlastRisk;
}

export type BlastRisk = "low" | "medium" | "high" | "unknown";

/** Rayon d'impact du worktree depuis `base`, par le `scripts/risk.mjs` du projet ; fermé par défaut :
 *  script absent, base invalide ou sortie illisible = `unknown` (donc humain).
 *
 *  Un `Worktree` de Cage est refusé (`assertLocalWorktree`) : le risque d'un run sandboxé se
 *  recalcule sur l'hôte après import du bundle (`cage.hostRisk`), jamais dans un arbre de l'agent.
 *  Le chemin nu reste accepté pour les appels de forge et de rétro hors run. */
export const blastRadius = async (wt: Worktree | string, base: string): Promise<BlastRisk> => {
  if (typeof wt !== "string") assertLocalWorktree(wt);
  const cwd = typeof wt === "string" ? wt : wt.path;
  if (!existsSync(join(cwd, "scripts/risk.mjs"))) return "unknown";
  const out = await exec("node", ["scripts/risk.mjs", base, "--json"], { cwd, timeoutMs: 60_000 });
  if (out.code !== 0) return "unknown";
  try {
    const risk = (JSON.parse(out.stdout) as { risk?: unknown }).risk;
    return risk === "low" || risk === "medium" || risk === "high" ? risk : "unknown";
  } catch {
    return "unknown";
  }
};

/**
 * Recalcule le rayon d'impact d'une PR sur la base courante et la tête exacte, avec le
 * `scripts/risk.mjs` de la base : la tête doit être un commit local (sinon `undefined`, à traiter
 * comme inconnu). Worktree détaché temporaire hors du checkout, supprimé sans condition.
 */
export const mergeRiskAt = async (repo: string, base: string, head: string): Promise<BlastRisk | undefined> => {
  const headRef = head.trim();
  const baseName = base.trim();
  if (!/^[0-9a-f]{4,64}$/i.test(headRef) || baseName === "") return undefined;
  if ((await exec("git", ["-C", repo, "cat-file", "-e", `${headRef}^{commit}`], { cwd: repo })).code !== 0) {
    return undefined;
  }
  let baseRef: string | undefined;
  let script: string | undefined;
  const candidates = baseName.includes("/") ? [baseName] : [`origin/${baseName}`, baseName];
  for (const candidate of candidates) {
    const verify = await exec("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], { cwd: repo });
    if (verify.code !== 0) continue;
    const shown = await exec("git", ["-C", repo, "show", `${candidate}:scripts/risk.mjs`], { cwd: repo, timeoutMs: 60_000 });
    if (shown.code === 0) {
      baseRef = candidate;
      script = shown.stdout;
      break;
    }
  }
  if (baseRef === undefined || script === undefined) return undefined;
  mkdirSync(stateDir(), { recursive: true });
  const scratch = mkdtempSync(join(stateDir(), "merge-risk-"));
  const wt = join(scratch, "wt");
  const scriptFile = join(scratch, "risk.mjs");
  writeFileSync(scriptFile, script);
  try {
    const add = await exec(
      "git",
      ["-c", "core.hooksPath=/dev/null", "-C", repo, "worktree", "add", "--detach", "--quiet", wt, headRef],
      { cwd: repo, timeoutMs: 60_000 },
    );
    if (add.code !== 0) return undefined;
    const out = await exec("node", [scriptFile, baseRef, "--json"], { cwd: wt, timeoutMs: 60_000 });
    if (out.code !== 0 && out.code !== 2) return undefined;
    try {
      const risk = (JSON.parse(out.stdout) as { risk?: unknown }).risk;
      return risk === "low" || risk === "medium" || risk === "high" ? risk : "unknown";
    } catch {
      return undefined;
    }
  } finally {
    await exec("git", ["-C", repo, "worktree", "remove", "--force", wt], { cwd: repo, timeoutMs: 60_000 });
    rmSync(scratch, { recursive: true, force: true });
  }
};

/** Analyse dédiée du rayon d'impact : seulement pour `high` (les PRs low et medium n'en lancent pas). */
export const needsBlastRadius = (risk: BlastRisk): boolean => risk === "high";

/** Verdict de l'analyse `blast-radius` : le fait unique qui rend le changement sûr, son niveau de
 *  preuve (1→5) et ce qui reste non prouvé sous le niveau 4. */
export interface BlastVerdict {
  readonly fact: string;
  readonly proofLevel: ProofLevel;
  /** Angle mort du fait ; chaîne vide quand il est prouvé au niveau 4 ou 5. */
  readonly unproven: string;
}

const PROOF_INCOMPLETE_REASON =
  "preuve /verify incomplète : `just verify` vert ou absent, aucun défaut observé, des AC-n restent non observés (voir « Non prouvé »)";

/** Raisons de ne pas ouvrir la PR prête ; vide = PR prête. En `human`, la question est posée ; en `auto`,
 *  une raison ouvre la PR en brouillon (ADR 0020). */
export const prGateReasons = (gate: PrGate | undefined, facts: PrGateFacts): ReadonlyArray<string> => {
  if ((gate ?? "human") === "human") return ["pr.gate : human (validation avant toute PR)"];
  const reasons: Array<string> = [];
  if (facts.openBlockers > 0) reasons.push(`${facts.openBlockers} blocker(s) de review encore ouvert(s)`);
  if (facts.allowGuardChanges) reasons.push("levée du guard (allowGuardChanges) : fichiers protégés modifiés");
  if (facts.verifyRetried) reasons.push("/verify a échoué une première fois puis a été corrigé");
  if (facts.proofIncomplete === true) reasons.push(PROOF_INCOMPLETE_REASON);
  if (facts.risk !== "low") {
    reasons.push(`rayon d'impact ${facts.risk === "unknown" ? "inconnu (scripts/risk.mjs absent ou base invalide)" : facts.risk} : seul un rayon low s'ouvre prête (just risk)`);
  }
  return reasons;
};

export interface PrGateDecision {
  /** `human` pose la question ; `auto` n'en pose jamais. */
  readonly ask: boolean;
  /** `auto` avec au moins une raison : PR en brouillon. */
  readonly draft: boolean;
  readonly reasons: ReadonlyArray<string>;
}

/** Décision du gate PR : en `auto`, aucune question ; les raisons décident prête ou brouillon (ADR 0020). */
export const prGateDecision = (gate: PrGate | undefined, facts: PrGateFacts): PrGateDecision => {
  const reasons = prGateReasons(gate, facts);
  // Une preuve incomplète n'ouvre jamais une PR prête, même validée par un humain (ADR 0021).
  if ((gate ?? "human") === "human") {
    return facts.proofIncomplete === true ? { ask: true, draft: true, reasons: [...reasons, PROOF_INCOMPLETE_REASON] } : { ask: true, draft: false, reasons };
  }
  return { ask: false, draft: reasons.length > 0, reasons };
};

/** En `pr.gate: auto`, un échec soft du guard vaut délégation écrite : le run lève et continue (ADR 0020). */
export const autoLiftsSoftGuard = (gate: PrGate | undefined): boolean => (gate ?? "human") === "auto";

/** En `pr.gate: auto`, un run qui n'aboutit pas ne pose plus de question : il sauvegarde et signale
 *  (commit de sauvegarde, branche poussée, issue commentée, `agent:failed` ; ADR 0020). */
export const autoFailsRun = (gate: PrGate | undefined): boolean => (gate ?? "human") === "auto";

// ── Décision pure d'auto-merge borné (T3) ─────────────────────────────────────

export type MergeDecision = "refuse" | "would-merge" | "merge";

export interface MergeDecisionResult {
  readonly decision: MergeDecision;
  readonly reasons: ReadonlyArray<string>;
}

export interface MergeCheckFact {
  readonly name: string;
  readonly state: string;
}

export interface MergeDecisionPr {
  readonly issue?: string;
  readonly number?: string | number;
  readonly url?: string;
  readonly branch?: string;
  readonly base?: string;
  readonly head?: string;
  readonly isDraft?: boolean;
  readonly draft?: boolean;
  readonly merged?: boolean;
  readonly closed?: boolean;
  readonly body?: string;
  readonly labels?: ReadonlyArray<string | { readonly name?: string }>;
  readonly files?: ReadonlyArray<string | { readonly path?: string }>;
  readonly mergeable?: string;
  readonly behindBy?: number;
  readonly checks?: ReadonlyArray<MergeCheckFact>;
  readonly activeRework?: boolean;
  readonly activeRefresh?: boolean;
  readonly risk?: unknown;
}

export interface MergeProofFact {
  readonly complete?: boolean;
  readonly incomplete?: boolean;
  readonly verdict?: string;
  readonly proofLevel?: number;
  readonly retried?: boolean;
}

export interface MergeVisualProofFact {
  readonly shots?: boolean;
  readonly captures?: boolean;
  readonly designReview?: boolean | string;
  /** SHA de tête sur lequel portent les preuves visuelles ; requis pour accepter un diff UI. */
  readonly head?: string;
  readonly sha?: string;
  readonly shotsHead?: string;
  readonly capturesHead?: string;
  readonly designReviewHead?: string;
}

export interface MergeDecisionInput {
  readonly config?: {
    readonly gate?: string;
    readonly merge?: string;
    readonly shots?: ShotsCapabilities;
    readonly pr?: { readonly gate?: string; readonly merge?: string };
  };
  readonly capabilities?: {
    readonly pr?: { readonly gate?: string; readonly merge?: string };
    readonly shots?: ShotsCapabilities;
  };
  readonly pr?: MergeDecisionPr;
  readonly checks?: ReadonlyArray<MergeCheckFact>;
  readonly risk?: BlastRisk | { readonly risk?: BlastRisk; readonly base?: BlastRisk; readonly head?: BlastRisk };
  readonly baseRisk?: BlastRisk;
  readonly headRisk?: BlastRisk;
  readonly riskBase?: BlastRisk;
  readonly riskHead?: BlastRisk;
  readonly riskRecomputed?: boolean;
  readonly shots?: ShotsCapabilities;
  readonly uiPaths?: ReadonlyArray<string>;
  readonly activeRework?: boolean;
  readonly activeRefresh?: boolean;
  readonly activeReworkPrs?: ReadonlyArray<string | number>;
  readonly activeRefreshPrs?: ReadonlyArray<string | number>;
  readonly reworkRequired?: boolean;
  readonly refreshRequired?: boolean;
  readonly followupActions?: ReadonlyArray<unknown>;
  readonly openBlockers?: number;
  readonly allowGuardChanges?: boolean;
  readonly guardLabels?: ReadonlyArray<string>;
  readonly allowGuardLabel?: string;
  readonly vetoLabels?: ReadonlyArray<string>;
  readonly verifyRetried?: boolean;
  readonly proofIncomplete?: boolean;
  readonly proofComplete?: boolean;
  readonly proof?: boolean | MergeProofFact;
  readonly designReview?: boolean | string;
  readonly shotsCaptured?: boolean;
  readonly captures?: boolean;
  readonly visualProof?: boolean | MergeVisualProofFact;
  readonly visualHead?: string;
  readonly shotsHead?: string;
  readonly capturesHead?: string;
  readonly designReviewHead?: string;
  // Forme plate tolérée (appel direct avec l'état ou la PR).
  readonly gate?: string;
  readonly merge?: string;
  readonly issue?: string;
  readonly number?: string | number;
  readonly url?: string;
  readonly branch?: string;
  readonly base?: string;
  readonly head?: string;
  readonly isDraft?: boolean;
  readonly draft?: boolean;
  readonly merged?: boolean;
  readonly closed?: boolean;
  readonly body?: string;
  readonly labels?: ReadonlyArray<string | { readonly name?: string }>;
  readonly files?: ReadonlyArray<string | { readonly path?: string }>;
  readonly mergeable?: string;
  readonly behindBy?: number;
  readonly facts?: Record<string, unknown>;
}

type LooseRecord = Record<string, unknown>;

const asLoose = (value: unknown): LooseRecord | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as LooseRecord) : undefined;

const firstDefined = (...values: ReadonlyArray<unknown>): unknown => {
  for (const value of values) if (value !== undefined) return value;
  return undefined;
};

const looseString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

const looseBool = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;

const looseNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const normalizeRisk = (value: unknown): BlastRisk =>
  value === "low" || value === "medium" || value === "high" || value === "unknown" ? value : "unknown";

const looseLabels = (value: unknown): ReadonlyArray<string> => {
  if (!Array.isArray(value)) return [];
  const out: Array<string> = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim() !== "") out.push(entry.trim());
    else {
      const rec = asLoose(entry);
      const name = rec === undefined ? undefined : looseString(rec.name);
      if (name !== undefined) out.push(name);
    }
  }
  return out;
};

const looseFiles = (value: unknown): ReadonlyArray<string> => {
  if (!Array.isArray(value)) return [];
  const out: Array<string> = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim() !== "") out.push(entry.trim());
    else {
      const rec = asLoose(entry);
      const path = rec === undefined ? undefined : looseString(rec.path);
      if (path !== undefined) out.push(path);
    }
  }
  return out;
};

const looseChecks = (value: unknown): ReadonlyArray<MergeCheckFact> => {
  if (!Array.isArray(value)) return [];
  const out: Array<MergeCheckFact> = [];
  for (const entry of value) {
    const rec = asLoose(entry);
    if (rec === undefined) continue;
    const name = looseString(rec.name);
    if (name === undefined) continue;
    const rawState = (looseString(firstDefined(rec.state, rec.conclusion, rec.bucket)) ?? "").toLowerCase();
    const state =
      rawState === "pass" || rawState === "success"
        ? "pass"
        : rawState === "skipping" || rawState === "skipped" || rawState === "neutral"
          ? "skipping"
          : rawState === "pending" || rawState === "queued" || rawState === "in_progress"
            ? "pending"
            : rawState === "fail" || rawState === "failure" || rawState === "error" || rawState === "cancelled"
              ? "fail"
              : rawState;
    out.push({ name, state });
  }
  return out;
};

const blockerCountFromBody = (body: string): number => {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^##\s+Blockers ouverts\b/i.test(line.trim()));
  if (start < 0) return 0;
  const heading = lines[start] ?? "";
  const declared = Number(/\((\d+)\)/.exec(heading)?.[1] ?? Number.NaN);
  let bullets = 0;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s+/.test(line.trim())) break;
    if (/^\s*[-*]\s+\S/.test(line)) bullets++;
  }
  return Math.max(Number.isFinite(declared) ? declared : 0, bullets);
};

const UI_PATH_HINT = /(^|\/)(web|ui|components|styles)\/|\.(?:css|scss|svg|png|jpe?g|webp|gif|ico)$/i;

/**
 * Décision pure d'éligibilité à l'auto-merge borné (T3) : rien n'est lu ni écrit ici, tout l'état
 * observé est passé en entrée. `shadow` rend `would-merge` sans effet ; `auto` rend `merge` ; tout
 * refus nomme ses raisons. Une PR n'est acceptée que liée à une issue `agent:pr-open`, non
 * brouillon, sans `## À regarder` ni blocker, preuve `/verify` complète, rayon `low` recalculé,
 * sans levée de guard ni veto, conflit, retard, rework/refresh actif, avec tous les checks requis
 * en `pass` et, pour un diff UI, `shots` + revue de design vertes ; la config doit être
 * `shadow|auto` avec `pr.gate: auto`.
 */
export const mergeDecision = (
  input: MergeDecisionInput | LooseRecord,
  other?: MergeDecisionInput | LooseRecord,
): MergeDecisionResult => {
  const left = asLoose(input) ?? {};
  const right = asLoose(other) ?? {};
  const state: LooseRecord = other === undefined ? left : { ...right, ...left };
  const facts = asLoose(state.facts) ?? {};
  const nestedPr = asLoose(state.pr) ?? asLoose(state.followupPr) ?? asLoose(state.followup) ?? {};
  const pr: LooseRecord = Object.keys(nestedPr).length > 0 ? nestedPr : state;

  const configCandidate =
    asLoose(state.config) ??
    asLoose(asLoose(state.contract)?.capabilities) ??
    asLoose(state.contract) ??
    asLoose(state.prCapabilities) ??
    asLoose(state.capabilities) ??
    {};
  const configPr = asLoose(configCandidate.pr) ?? configCandidate;
  const capabilities = asLoose(state.capabilities) ?? configCandidate;
  const gate = (looseString(firstDefined(configPr.gate, state.gate, state.prGate, nestedPr.gate)) ?? "human").toLowerCase();
  const mergeMode = (looseString(firstDefined(configPr.merge, state.merge, state.prMerge, nestedPr.merge)) ?? "human").toLowerCase();

  const issue = looseString(firstDefined(pr.issue, pr.linkedIssue, pr.issueRef, state.issue, state.linkedIssue, facts.issue));
  const numberRaw = firstDefined(pr.number, state.number, facts.number);
  const number = numberRaw === undefined ? "" : String(numberRaw).replace(/^#/, "");
  const branch = looseString(firstDefined(pr.branch, pr.headRefName, state.branch, state.headRefName, facts.branch)) ?? "";
  const head = looseString(firstDefined(pr.head, pr.headRefOid, state.head, state.headRefOid, facts.head)) ?? "";
  const bodyRaw = firstDefined(pr.body, state.body, state.prBody, facts.body);
  const body = typeof bodyRaw === "string" ? bodyRaw : "";
  const labels = [
    ...looseLabels(firstDefined(pr.labels, state.labels, state.prLabels, facts.labels)),
    ...looseLabels(firstDefined(pr.issueLabels, state.issueLabels, facts.issueLabels)),
  ];
  const loweredLabels = labels.map((label) => label.toLowerCase());
  const files = looseFiles(firstDefined(pr.files, state.files, state.changedFiles, facts.files));
  const checks = looseChecks(firstDefined(state.checks, state.requiredChecks, pr.checks, facts.checks));
  const draft = looseBool(firstDefined(pr.isDraft, pr.draft, state.isDraft, state.draft, facts.isDraft, facts.draft)) === true;
  const merged = looseBool(firstDefined(pr.merged, state.merged, facts.merged)) === true;
  const closed = looseBool(firstDefined(pr.closed, state.closed, facts.closed)) === true;
  const mergeable = looseString(firstDefined(pr.mergeable, state.mergeable, facts.mergeable))?.toLowerCase();
  const behindBy = looseNumber(firstDefined(pr.behindBy, state.behindBy, facts.behindBy));

  const shotsRaw = firstDefined(state.shots, configCandidate.shots, capabilities.shots, pr.shots, facts.shots);
  const shots = shotsRaw === undefined ? undefined : (shotsRaw as ShotsCapabilities);
  const uiPathsRaw = firstDefined(
    state.uiPaths,
    state.shotsUiPaths,
    pr.uiPaths,
    facts.uiPaths,
    shots?.kind === "recipe" ? shots.uiPaths : undefined,
  );
  const uiPaths = Array.isArray(uiPathsRaw)
    ? uiPathsRaw.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : [];

  const reasons: Array<string> = [];

  // Config : human reste le défaut ; shadow/auto exigent pr.gate: auto.
  if (mergeMode === "human") {
    reasons.push("pr.merge : human (défaut, merge humain)");
  } else if (mergeMode !== "shadow" && mergeMode !== "auto") {
    reasons.push(`pr.merge : valeur inconnue « ${mergeMode} » (attendu human, shadow ou auto)`);
  } else if (gate !== "auto") {
    reasons.push(`pr.merge: ${mergeMode} exige pr.gate: auto (actuel : ${gate})`);
  }

  if (merged) reasons.push("PR déjà mergée");
  if (closed) reasons.push("PR fermée");
  if (issue === undefined) reasons.push("PR non rattachée à une issue agent:pr-open");
  if (!branch.startsWith("agent/")) reasons.push(`branche « ${branch || "(vide)"} » hors agent/*`);
  if (draft) reasons.push("PR en brouillon");

  const bodyWatch = /^##\s+À regarder\s*$/m.test(body);
  if (bodyWatch) reasons.push("section « À regarder » présente");

  const explicitBlockers = looseNumber(firstDefined(state.openBlockers, state.blockersCount, pr.openBlockers)) ?? 0;
  const blockersArray = firstDefined(state.blockers, pr.blockers);
  const blockersList = Array.isArray(blockersArray) ? blockersArray.length : 0;
  const openBlockers = Math.max(blockerCountFromBody(body), explicitBlockers, blockersList);
  if (openBlockers > 0) reasons.push(`${openBlockers} blocker(s) ouvert(s)`);

  const proofRaw = firstDefined(state.proof, pr.proof, facts.proof);
  const proofRec = asLoose(proofRaw);
  const parsedRisk = parsePrProofFacts(body);
  const verifyMatch = /`\/verify`\s*`([A-Za-z_-]+)`/.exec(body);
  const bodyVerdict = verifyMatch?.[1]?.toLowerCase();
  const explicitComplete =
    looseBool(firstDefined(state.proofComplete, proofRec?.complete, proofRec?.passed)) ??
    (proofRaw === true ? true : proofRaw === false ? false : undefined);
  const explicitIncomplete = looseBool(firstDefined(state.proofIncomplete, proofRec?.incomplete));
  const proofVerdict = (looseString(firstDefined(state.verifyVerdict, proofRec?.verdict)) ?? bodyVerdict)?.toLowerCase();
  const proofRetried =
    looseBool(firstDefined(state.verifyRetried, proofRec?.retried)) === true ||
    /\/verify`?\s+a échoué/i.test(body) ||
    /\/verify a échoué/i.test(body);
  const proofLevel = looseNumber(firstDefined(state.proofLevel, proofRec?.proofLevel, parsedRisk.proofLevel));
  if (explicitComplete === false) reasons.push("preuve /verify incomplète");
  if (explicitIncomplete === true) reasons.push("preuve /verify incomplète (verdict incomplete)");
  if (proofRetried) reasons.push("/verify corrigé après échec");
  if (explicitComplete !== true) {
    if (proofVerdict === undefined) reasons.push("preuve /verify absente ou incomplète");
    else if (proofVerdict !== "pass") reasons.push(`preuve /verify ${proofVerdict} : seule une preuve pass est complète`);
    if (proofLevel !== undefined && proofLevel < 4) {
      reasons.push(`preuve /verify incomplète : niveau ${proofLevel}/5 (niveau 4 minimum)`);
    }
  }

  // Rayon recalculé sur la base et la tête : `low` uniquement.
  const riskRaw = firstDefined(state.risk, state.riskFacts, pr.risk, facts.risk);
  let risk: BlastRisk = "unknown";
  const riskRec = asLoose(riskRaw);
  if (riskRec !== undefined) {
    if ("risk" in riskRec) risk = normalizeRisk(riskRec.risk);
    else if ("base" in riskRec || "head" in riskRec) {
      const baseRisk = normalizeRisk(riskRec.base);
      const headRisk = normalizeRisk(riskRec.head);
      risk = baseRisk === "low" && headRisk === "low" ? "low" : baseRisk !== "low" ? baseRisk : headRisk;
    } else risk = "unknown";
  } else {
    const topBase = firstDefined(state.baseRisk, state.riskBase, facts.baseRisk, facts.riskBase, pr.baseRisk, pr.riskBase);
    const topHead = firstDefined(state.headRisk, state.riskHead, facts.headRisk, facts.riskHead, pr.headRisk, pr.riskHead);
    if (topBase !== undefined || topHead !== undefined) {
      const baseRisk = normalizeRisk(topBase ?? topHead);
      const headRisk = normalizeRisk(topHead ?? topBase);
      risk = baseRisk === "low" && headRisk === "low" ? "low" : baseRisk !== "low" ? baseRisk : headRisk;
    } else risk = normalizeRisk(riskRaw);
  }
  if (looseBool(firstDefined(state.riskRecomputed, facts.riskRecomputed)) === false) {
    reasons.push("rayon d'impact non recalculé sur la base et la tête");
  }
  if (risk !== "low") {
    reasons.push(
      risk === "unknown"
        ? "rayon d'impact inconnu : seul un rayon low recalculé sur la base et la tête est auto-mergable"
        : `rayon d'impact ${risk} : seul un rayon low recalculé sur la base et la tête est auto-mergable`,
    );
  }

  // Levée du guard et veto humain.
  const customGuardLabel = looseString(
    firstDefined(
      state.allowGuardLabel,
      configPr.allowGuardLabel,
      asLoose(asLoose(configCandidate.tickets)?.labels)?.allowGuardChanges,
    ),
  );
  const guardLabelSet = new Set(
    [
      "allow-guard-changes",
      "allow-protected-changes",
      ...(state.guardLabels === undefined ? [] : looseLabels(state.guardLabels)),
      ...(customGuardLabel === undefined ? [] : [customGuardLabel]),
    ].map((label) => label.toLowerCase()),
  );
  const guardHit = loweredLabels.find((label) => guardLabelSet.has(label));
  const guardSection = /^##\s+Levée de guard\s*$/m.test(body);
  const allowGuard = looseBool(firstDefined(state.allowGuardChanges, pr.allowGuardChanges, facts.allowGuardChanges)) === true;
  if (allowGuard || guardHit !== undefined || guardSection) {
    reasons.push(
      guardHit !== undefined
        ? `levée du guard (label ${guardHit})`
        : "levée du guard (allowGuardChanges ou section « Levée de guard »)",
    );
  }
  const vetoSet = new Set(
    ["no-auto-merge", "ready-for-human", ...(state.vetoLabels === undefined ? [] : looseLabels(state.vetoLabels))]
      .map((label) => label.toLowerCase()),
  );
  const vetoHit = loweredLabels.find((label) => vetoSet.has(label));
  if (vetoHit !== undefined) reasons.push(`veto humain (${vetoHit})`);

  // Conflit, retard, rework et refresh actifs ou requis.
  if (mergeable === "conflicting") reasons.push("conflit avec la base");
  else if (mergeable !== "mergeable") reasons.push("mergeabilité inconnue (conflit non exclu)");
  if (behindBy !== undefined && behindBy > 0) reasons.push(`retard de ${behindBy} commit(s) sur la base`);
  const containsNumber = (value: unknown): boolean =>
    Array.isArray(value) && number !== "" && value.some((entry) => String(entry).replace(/^#/, "") === number);
  const plannedFollowups = Array.isArray(state.followupActions) ? state.followupActions : [];
  const planned = (type: string): boolean =>
    plannedFollowups.some((entry) => {
      const rec = asLoose(entry);
      return rec?.type === type && String(asLoose(rec.pr)?.number ?? rec?.pr ?? "").replace(/^#/, "") === number;
    });
  const activeRework =
    looseBool(firstDefined(state.activeRework, state.reworkActive, pr.activeRework, facts.activeRework)) === true ||
    containsNumber(firstDefined(state.activeReworkPrs, facts.activeReworkPrs)) ||
    looseBool(firstDefined(state.reworkRequired, state.reworkPlanned, pr.reworkRequired, facts.reworkRequired)) === true ||
    planned("rework");
  const activeRefresh =
    looseBool(firstDefined(state.activeRefresh, state.refreshActive, pr.activeRefresh, facts.activeRefresh)) === true ||
    containsNumber(firstDefined(state.activeRefreshPrs, facts.activeRefreshPrs)) ||
    looseBool(firstDefined(state.refreshRequired, state.refreshPlanned, pr.refreshRequired, facts.refreshRequired)) === true ||
    planned("refresh");
  if (activeRework) reasons.push("rework actif ou requis sur la PR");
  if (activeRefresh) reasons.push("refresh actif ou requis sur la PR");

  // Checks requis : la lecture doit exposer la liste complète, non vide, et chaque check `pass`.
  if (checks.length === 0) {
    reasons.push("aucun check requis lu (liste vide : jamais vert par défaut)");
  } else {
    for (const check of checks) {
      if (check.state !== "pass") {
        reasons.push(`check requis « ${check.name} » en ${check.state || "état inconnu"} (attendu pass)`);
      }
    }
  }

  // Diff UI : shots configuré, captures et revue de design vertes sur la tête.
  const uiFiles = files.filter((file) => uiPaths.some((glob) => matchesUiPath(file, glob)) || UI_PATH_HINT.test(file));
  const uiTouched = uiFiles.length > 0;
  if (uiTouched) {
    if (shots === undefined || shots.kind !== "recipe") {
      reasons.push("diff UI sans recette shots configurée");
    } else if (uiPaths.length === 0) {
      reasons.push("diff UI sans shots.uiPaths configuré");
    }
    const sameHead = (proofHead: unknown): boolean => {
      const candidate = looseString(proofHead)?.toLowerCase();
      const current = head.toLowerCase();
      if (candidate === undefined || current === "") return false;
      return (
        candidate === current ||
        (Math.min(candidate.length, current.length) >= 7 &&
          (candidate.startsWith(current) || current.startsWith(candidate)))
      );
    };
    const visualRaw = firstDefined(state.visualProof, pr.visualProof, facts.visualProof);
    const visualRec = asLoose(visualRaw);
    const visualBool = typeof visualRaw === "boolean" ? visualRaw : undefined;
    const designRaw = firstDefined(
      state.designReview,
      state.designReviewPassed,
      pr.designReview,
      facts.designReview,
      visualRec?.designReview,
    );
    const parseDesign = (raw: unknown): boolean | undefined => {
      if (typeof raw === "boolean") return raw;
      const text = looseString(raw)?.toLowerCase();
      if (text === undefined) return undefined;
      if (["pass", "passed", "green", "vert", "verte", "ok", "yes"].includes(text)) return true;
      if (["fail", "failed", "missing", "incomplete", "absent", "red", "rouge", "no"].includes(text)) return false;
      return undefined;
    };
    const visualHead = firstDefined(visualRec?.head, visualRec?.sha, state.visualHead, facts.visualHead);
    const shotsHead = firstDefined(
      visualRec?.capturesHead,
      visualRec?.shotsHead,
      state.capturesHead,
      state.shotsHead,
      visualHead,
    );
    const designHead = firstDefined(
      visualRec?.designReviewHead,
      state.designReviewHead,
      visualHead,
    );
    let designPass = parseDesign(designRaw);
    if (designPass === undefined && visualBool !== undefined) designPass = visualBool;
    if (designPass === true) designPass = sameHead(designHead);
    if (designPass === undefined && checks.some((check) => /design/i.test(check.name))) {
      designPass = checks.filter((check) => /design/i.test(check.name)).every((check) => check.state === "pass");
    }
    const shotsFlagRaw = firstDefined(
      state.shotsCaptured,
      state.captures,
      pr.shotsCaptured,
      pr.captures,
      facts.shotsCaptured,
      visualRec?.shots,
      visualRec?.captures,
    );
    const shotsFlag = looseBool(shotsFlagRaw) ?? visualBool;
    const shotsPass = shotsFlag === true && sameHead(shotsHead);
    if (!shotsPass) reasons.push("diff UI sans captures shots sur la tête");
    if (designPass !== true) reasons.push("diff UI sans revue de design verte sur la tête");
  }

  if (reasons.length > 0) return { decision: "refuse", reasons };

  const decision: MergeDecision = mergeMode === "shadow" ? "would-merge" : "merge";
  const okReasons: Array<string> = [
    `pr.merge: ${mergeMode}${mergeMode === "shadow" ? " (shadow, aucun effet)" : ""}`,
    "PR liée à une issue agent:pr-open, non brouillon, sans À regarder ni blocker",
    "preuve /verify complète",
    "rayon d'impact low recalculé sur la base et la tête",
    "sans levée de guard ni veto humain",
    "sans conflit, retard, rework ni refresh actif",
    `checks requis non vides et tous pass (${checks.length})`,
    ...(uiTouched ? ["diff UI couvert par shots et revue de design vertes"] : []),
    "pr.gate: auto",
  ];
  return { decision, reasons: okReasons };
};

/** Rattache la PR au ticket par le port du contrat (label prOpen, lien) ; sans harness.json, rien à faire. */
export const linkTicketPr = async (r: Resolved, url: string): Promise<void> => {
  if (!existsSync(join(r.repo, "harness.json")) || r.ticketFile === undefined) return;
  const contract = readCapabilities(r.repo);
  if (!contract.ok || contract.capabilities === undefined) throw new Error(contract.errors.join("\n"));
  const port = contractPort(r.remote, contract.capabilities.tickets);
  await port.linkPr(r.repo, await port.fetch(r.repo, r.ticketFile), url);
  // Clé locale `linked:<PR>` : un retrait humain ou une escalade ready-for-human n'est pas combattu.
  const number = prNumberFromUrl(url);
  if (number !== undefined) markPrLinked(r.name, number);
};

export const ticketRelative = (r: Resolved): string => {
  const ref = r.ticketFile ?? r.ticketUrl ?? r.ticketTitle;
  return isAbsolute(ref) ? relative(r.repo, ref) : ref;
};

// ── Sorties de run : aucun run terminé ne laisse agent:in-progress (#313) ─────

/**
 * Incident du 2026-12-10 : 15 tickets ont gardé `agent:in-progress` sans run en cours, parce que
 * le `claim` du dispatch précède `resolve` et qu'aucune sortie des arrêts ne libérait le label.
 * Toute sortie d'un run `ticket-to-pr` transitionne donc le ticket AVANT de s'arrêter :
 * `failed` pour une panne de préflight/config, `human` pour un abandon qui attend une décision.
 */
export interface StopTransition {
  readonly outcome: "failed" | "human";
  /** Étape du workflow où le run s'arrête (question ou step), portée par le commentaire. */
  readonly step: string;
  /** Raison de l'arrêt, portée par le commentaire et par le message du `stop()`. */
  readonly reason: string;
}

const stopNote = (head: string, stop: StopTransition): string =>
  redactSecrets(
    [head, `Étape : ${stop.step}`, `Raison : ${tail(stop.reason.trim(), 6_000)}`]
      .filter((line) => line !== "")
      .join("\n\n"),
  );

/** Note d'échec d'un arrêt post-resolve ; le préfixe est reconnu par `isHarnessComment`. */
export const stoppedFailureNote = (stop: StopTransition): string => stopNote("Échec du run : arrêt avant la PR", stop);

/** Note de passage à un humain d'un arrêt post-resolve ; reconnue par `isHarnessComment`. */
export const stoppedHumanNote = (stop: StopTransition): string =>
  stopNote("Run arrêté — décision humaine requise :", stop);

export interface StopTicketOptions {
  /** Runner `gh` injecté (tests) ; par défaut le CLI de la forge. */
  readonly run?: CommandRunner;
}

/**
 * Transitionne le ticket d'un run qui s'arrête après `resolve`, sans PR ouverte : panne →
 * `port.fail` (`agent:failed`), abandon sur décision humaine → `port.reportHuman`
 * (`ready-for-human`). Sans `harness.json` ou sans `ticketFile`, rien à faire — le ticket n'est
 * pas porté par un tracker.
 */
export const transitionStoppedTicket = async (
  r: Resolved,
  stop: StopTransition,
  options: StopTicketOptions = {},
): Promise<void> => {
  if (!existsSync(join(r.repo, "harness.json")) || r.ticketFile === undefined) return;
  const contract = readCapabilities(r.repo);
  if (!contract.ok || contract.capabilities === undefined) throw new Error(contract.errors.join("\n"));
  const port = contractPort(r.remote, contract.capabilities.tickets, options.run);
  const ticket = await port.fetch(r.repo, r.ticketFile);
  if (stop.outcome === "failed") {
    await port.fail(r.repo, ticket, stoppedFailureNote(stop));
  } else {
    await port.reportHuman(r.repo, ticket, stoppedHumanNote(stop));
  }
};

/** Contrat de repli d'un signalement sans résolution : défauts déduits du remote ou du fichier. */
const resolveFailureCaps = (remote: string, repo: string, ticketPath: string): TicketsCapabilities | undefined => {
  if (forgeOf(remote)?.kind === "github") return { ...DEFAULT_CAPABILITIES.tickets, kind: "github" };
  return existsSync(localTicketPath(repo, ticketPath)) ? DEFAULT_CAPABILITIES.tickets : undefined;
};

/** Ticket minimal construit depuis la seule référence, quand le `fetch` échoue. */
const refTicket = (ticketsCaps: TicketsCapabilities, repo: string, ref: string): Ticket => ({
  ref,
  title: "",
  body: "",
  status: "",
  blockedBy: [],
  ...(ticketsCaps.kind === "files" ? { file: localTicketPath(repo, ref) } : {}),
});

/**
 * Signale un ticket dont le run est mort à `resolve` (#313, AC-1) : pose `agent:failed` et
 * commente la raison SANS exiger un `resolveTicket` réussi — le contrat du run (`models.json`
 * du Home, `harness.json` du Projet) est justement illisible. Le port vient du contrat du Projet
 * quand il se lit, sinon des défauts déduits du remote (GitHub) ou du fichier ticket. Best-effort :
 * rend `true` quand le ticket est signalé, `false` quand rien ne peut l'être — jamais un throw
 * qui masquerait la raison de l'échec de `resolve`.
 */
export const failResolveTicket = async (
  repoPath: string,
  ticketPath: string,
  reason: string,
  home?: string,
  options: StopTicketOptions = {},
): Promise<boolean> => {
  try {
    const proj = resolveProject(repoPath, home);
    const remote = proj.remote || (await exec("git", ["remote", "get-url", "origin"], { cwd: proj.path })).stdout.trim();
    const contract = readCapabilities(proj.path);
    const ticketsCaps = contract.capabilities?.tickets ?? resolveFailureCaps(remote, proj.path, ticketPath);
    if (ticketsCaps === undefined) {
      console.warn(`failResolveTicket : aucun tracker déductible pour ${ticketPath} — raison non signalée : ${reason}`);
      return false;
    }
    const port = contractPort(remote, ticketsCaps, options.run);
    const ticket = await port.fetch(proj.path, ticketPath).catch(() => refTicket(ticketsCaps, proj.path, ticketPath));
    await port.fail(proj.path, ticket, stoppedFailureNote({ outcome: "failed", step: "resolve", reason }));
    return true;
  } catch (error) {
    console.warn(
      `failResolveTicket : signalement impossible pour ${ticketPath} (${error instanceof Error ? error.message : String(error)})`,
    );
    return false;
  }
};

export interface Worktree {
  readonly path: string;
  readonly branch: string;
  readonly baseSha: string;
  readonly artifacts: string;
  /**
   * Cage du run (ADR 0019) : présent, `path` est le dépôt hôte (jamais un arbre de l'agent) et le
   * travail vit dans un clone jetable de l'Exécuteur. `headRef` est le ref importé du bundle.
   */
  readonly headRef?: string;
  readonly cage?: CageRef;
}

/**
 * Git de l'hôte sur un ref importé de Cage : hooks neutralisés (AC-6, ADR 0019). Un
 * `core.hooksPath` relatif du dépôt hôte exécuterait sinon un hook sur un push de ref de l'agent.
 */
const hostGitArgs = (wt: Worktree, args: ReadonlyArray<string>): ReadonlyArray<string> =>
  wt.headRef === undefined ? args : ["-c", "core.hooksPath=/dev/null", ...args];

/** Clone jetable de l'Exécuteur : tout le contexte d'un run sandboxé, figé à sa création. */
export interface CageRef {
  readonly runId: string;
  readonly runDir: string;
  readonly branch: string;
  /** SHA de base figé : une branche ne remplace jamais cette valeur (gate, risk, bundle). */
  readonly base: string;
  /** Tête de la PR reprise par un `rework`, figée ; absente = le clone part de `base`. */
  readonly start?: string;
  readonly image: string;
  /** Auth OpenCode dédiée : absente quand aucun rôle routé vers OpenCode ne tourne en Cage (#293). */
  readonly authFile?: string;
  /** Identifiants de Claude Code : chemin seulement, jamais la valeur (#294). */
  readonly claudeEnvFile?: string;
  readonly policyFile: string;
  readonly hostRepo: string;
  readonly artifacts: string;
}

/**
 * Un worktree de Cage n'a AUCUN arbre sur l'hôte : les fonctions locales (gate, mutate, verify,
 * restauration, diff des preuves, rayon d'impact) refusent, fail-closed. Le mode Cage passe par
 * `harness/cage.ts`.
 */
const assertLocalWorktree = (wt: Worktree): void => {
  if (wt.cage !== undefined) {
    throw new Error(`worktree de Cage (${wt.cage.runId}) : aucune commande du Projet sur l'hôte ; utiliser harness/cage.ts (ADR 0019)`);
  }
};

export interface WorktreeIdentity {
  readonly branch: string;
  readonly path: string;
  readonly slug: string;
  readonly id: string;
}

/** Branche et chemin déterministes d'un run (worktree local ou cage) : le rejeu retrouve les mêmes. */
export const worktreeIdentity = (r: Resolved, runId: string): WorktreeIdentity => {
  const id = runId.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const ref = r.ticketFile ?? r.ticketUrl ?? r.ticketTitle;
  const rawSlug = /^#\d+$/.test(ref) ? `issue-${ref.slice(1)}-${r.ticketTitle}` : basename(ref, ".md");
  const slug = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return {
    branch: `agent/${slug}-${id}`,
    path: join(dirname(r.repo), ".worktrees", r.name, `${slug}-${id}`),
    slug,
    id,
  };
};

/**
 * Preuve du run : le jeu de commentaires figé à la résolution, avec ses IDs (AC-4 de #195). Écrit
 * hors dépôt, dans le dossier d'artefacts du run ; les corps restent dans le brief et le journal T3,
 * la preuve ne garde que l'identité (id, auteur, association) pour l'audit.
 */
export const recordTicketComments = (artifacts: string, r: Resolved): void => {
  const comments = r.comments ?? [];
  if (comments.length === 0) return;
  writeFileSync(
    join(artifacts, "ticket-comments.json"),
    `${JSON.stringify(
      {
        ticket: ticketRelative(r),
        ids: comments.map((comment) => comment.id),
        comments: comments.map(({ id, author, association }) => ({ id, author, association })),
      },
      null,
      2,
    )}\n`,
  );
};

/** Crée (ou retrouve, si l'étape est rejouée) le worktree du run : `<parent du repo>/.worktrees/<projet>/<slug>-<id>`. */
export const createWorktree = async (r: Resolved, runId: string): Promise<Worktree> => {
  if (r.sandbox?.required === true) {
    throw new Error("run sandboxé (sandbox.required: true) : aucun worktree de l'agent sur l'hôte ; utiliser cage.createCageRun (ADR 0019)");
  }
  const { branch, path, id } = worktreeIdentity(r, runId);
  const hasOrigin = (await exec("git", ["remote", "get-url", "origin"], { cwd: r.repo })).code === 0;
  if (hasOrigin) await sh("git", ["fetch", "--quiet", "origin", r.base], { cwd: r.repo, timeoutMs: 120_000 });
  const start = hasOrigin ? `origin/${r.base}` : r.base;
  const listed = await sh("git", ["worktree", "list", "--porcelain"], { cwd: r.repo });
  if (!listed.split("\n").includes(`worktree ${path}`)) await sh("git", ["worktree", "add", "-b", branch, path, start], { cwd: r.repo });
  const recipes = (await sh("just", ["--summary"], { cwd: path })).split(/\s+/);
  if (recipes.includes("ci-setup")) await sh("just", ["ci-setup"], { cwd: path, timeoutMs: 10 * 60_000 });
  const artifacts = join(stateDir(), "runs", id);
  mkdirSync(artifacts, { recursive: true });
  recordTicketComments(artifacts, r);
  return { path, branch, baseSha: await sh("git", ["merge-base", start, "HEAD"], { cwd: path }), artifacts };
};

/** Git de l'hôte sans aucun hook : une fusion mécanique n'exécute jamais de code du Projet (ADR 0029). */
const NO_HOOKS: ReadonlyArray<string> = ["-c", "core.hooksPath=/dev/null"];

/**
 * Worktree d'un `rework` sur la branche existante d'une PR : fetch de la branche et de la base, puis
 * tête détachée sur `origin/<branche>` (aucun rebase, aucune réécriture de branche locale). Un
 * `pushNormal` ne peut donc que fast-forward la branche de la PR.
 */
export const createBranchWorktree = async (
  r: Resolved,
  branch: string,
  runId: string,
  options: { readonly setup?: boolean } = {},
): Promise<Worktree> => {
  // `setup: false` (refresh) n'exécute aucun code du Projet : seul git tourne, hooks neutralisés.
  if (r.sandbox?.required === true && options.setup !== false) {
    throw new Error("run sandboxé (sandbox.required: true) : aucun worktree de l'agent sur l'hôte ; utiliser cage.createCageRun (ADR 0019)");
  }
  const id = runId.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const slug = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(-40);
  const path = join(dirname(r.repo), ".worktrees", r.name, `${slug}-${id}`);
  const hasOrigin = (await exec("git", ["remote", "get-url", "origin"], { cwd: r.repo })).code === 0;
  if (hasOrigin) {
    await sh("git", ["fetch", "--quiet", "origin", r.base], { cwd: r.repo, timeoutMs: 120_000 });
    await sh("git", ["fetch", "--quiet", "origin", branch], { cwd: r.repo, timeoutMs: 120_000 });
  }
  const start = hasOrigin ? `origin/${branch}` : branch;
  const listed = await sh("git", ["worktree", "list", "--porcelain"], { cwd: r.repo });
  if (!listed.split("\n").includes(`worktree ${path}`)) {
    await sh("git", [...(options.setup === false ? NO_HOOKS : []), "worktree", "add", "--detach", path, start], { cwd: r.repo });
  }
  // `setup: false` (refresh) : une fusion mécanique n'a pas besoin des dépendances du Projet.
  if (options.setup !== false) {
    const recipes = (await sh("just", ["--summary"], { cwd: path })).split(/\s+/);
    if (recipes.includes("ci-setup")) await sh("just", ["ci-setup"], { cwd: path, timeoutMs: 10 * 60_000 });
  }
  const base = hasOrigin ? `origin/${r.base}` : r.base;
  const artifacts = join(stateDir(), "runs", id);
  mkdirSync(artifacts, { recursive: true });
  recordTicketComments(artifacts, r);
  return { path, branch, baseSha: await sh("git", ["merge-base", base, "HEAD"], { cwd: path }), artifacts };
};

/**
 * État d'une branche sur `origin`, interrogé chez le distant (`git ls-remote`) : `absent` seulement
 * si la référence n'existe plus (code 2 — branche supprimée après merge, cas du refresh/rework dont
 * le `git fetch` échouait en boucle avant de laisser le run en pause). Sans origin, on garde la
 * logique actuelle de `createBranchWorktree` (partir de la branche locale) : `present`. Toute autre
 * erreur (réseau, origin injoignable) lève une exception — le run se met en pause comme aujourd'hui,
 * jamais un absent silencieux.
 */
export const remoteBranchState = async (
  r: Resolved,
  branch: string,
): Promise<"present" | "absent"> => {
  const hasOrigin = (await exec("git", ["remote", "get-url", "origin"], { cwd: r.repo })).code === 0;
  if (!hasOrigin) return "present";
  // Référence complète obligatoire : un motif nu fait un suffix-match (`tail_match`) et rendrait
  // `present` pour une branche absente dont une autre partage le suffixe (revue Neon, B-1).
  const res = await exec("git", ["ls-remote", "--exit-code", "--heads", "--", "origin", `refs/heads/${branch}`], {
    cwd: r.repo,
    timeoutMs: 120_000,
  });
  if (res.code === 0) return "present";
  if (res.code === 2) return "absent";
  throw new Error(`git ls-remote origin ${branch} → ${res.code}\n${res.stderr}`);
};

/** Pousse un commit normal sur la branche d'une PR : jamais `--force`, le non-fast-forward échoue. */
export const pushNormal = async (wt: Worktree, branch: string, options: { readonly hooks?: boolean } = {}): Promise<void> => {
  assertLocalWorktree(wt);
  await sh("git", [...(options.hooks === false ? NO_HOOKS : []), "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`], {
    cwd: wt.path,
    timeoutMs: 120_000,
  });
};

export type MergeBaseResult =
  | { readonly outcome: "merged"; readonly sha: string }
  | { readonly outcome: "up-to-date"; readonly sha: string }
  | { readonly outcome: "conflict"; readonly detail: string }
  | { readonly outcome: "error"; readonly detail: string };

/**
 * Fusion mécanique de la base dans le worktree d'un refresh (ADR 0029) : `git merge --no-edit` de
 * la base distante, jamais de rebase ni de résolution de conflit. Un conflit (chemins non fusionnés)
 * avorte la fusion et laisse l'arbre propre — l'appelant escalade à un humain. Tout autre échec
 * (identité git absente, histoires sans lien) est rendu en `error`, jamais en conflit : le
 * commentaire « rebaser la branche » n'y aurait aucun sens. Le commit de merge reste local :
 * `pushNormal` le publie en fast-forward, ce qui relance la CI de la PR sur la tête à jour.
 */
export const mergeBase = async (wt: Worktree, base: string): Promise<MergeBaseResult> => {
  assertLocalWorktree(wt);
  const before = await headOf(wt);
  const hasOrigin = (await exec("git", ["remote", "get-url", "origin"], { cwd: wt.path })).code === 0;
  if (hasOrigin) await sh("git", ["fetch", "--quiet", "origin", base], { cwd: wt.path, timeoutMs: 120_000 });
  const target = hasOrigin ? `origin/${base}` : base;
  const merged = await exec("git", [...NO_HOOKS, "merge", "--no-edit", target], { cwd: wt.path, timeoutMs: 120_000 });
  if (merged.code !== 0) {
    const unmerged = await exec("git", ["diff", "--name-only", "--diff-filter=U"], { cwd: wt.path });
    await exec("git", ["merge", "--abort"], { cwd: wt.path });
    const detail = tail(`${merged.stdout}\n${merged.stderr}`, 2_000);
    return unmerged.stdout.trim() !== "" ? { outcome: "conflict", detail } : { outcome: "error", detail };
  }
  const sha = await headOf(wt);
  return sha === before ? { outcome: "up-to-date", sha } : { outcome: "merged", sha };
};

/** Borne du diff de reprise : un brief doit rester lisible par l'agent qui reprend. */
export const MAX_RESUME_DIFF = 20_000;

/**
 * Diff du travail courant (base..arbre de travail) pour un brief de reprise après quota : il porte
 * aussi les modifications non commitées de l'agent interrompu. Tronqué, jamais vide en cas d'erreur.
 */
export const worktreeDiff = async (wt: Worktree): Promise<string> => {
  const diff = await sh("git", ["diff", "--no-ext-diff", wt.baseSha], { cwd: wt.path });
  return diff.length > MAX_RESUME_DIFF ? `${diff.slice(0, MAX_RESUME_DIFF)}\n… (diff tronqué)` : diff;
};

// ── Run en échec : sauvegarde et signalement (ADR 0020) ────────────────────────

/** Raisons d'un run qui n'aboutit pas en `pr.gate: auto` : aucune PR, branche poussée, issue signalée. */
export const FAILURE_REASONS = ["verify", "review", "gate", "mutate"] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

const FAILURE_TITLES: Readonly<Record<FailureReason, string>> = {
  verify: "/verify n'aboutit pas après la correction de l'auteur",
  review: "review non convergente après le dernier tour",
  gate: "guard/check rouges après les corrections",
  mutate: "mutation rouge après correction",
};

/** Ce qui a fait échouer le run : raison, étape du workflow, résumé de preuve ou blockers. */
export interface RunFailure {
  readonly reason: FailureReason;
  readonly step: string;
  readonly detail: string;
}

/** Résultat d'un run en échec : ce que `t3 workflow show --json` doit porter (AC-5e). */
export interface FailureResult {
  readonly failed: FailureReason;
  readonly branch: string;
  readonly compare: string;
  /** Commit de sauvegarde créé ; absent si l'arbre était déjà propre. */
  readonly commit?: string;
}

/** Lien de comparaison base...branche, GitHub ou GitLab ; `undefined` pour une forge inconnue. */
export const compareUrl = (remote: string, base: string, branch: string): string | undefined => {
  const forge = forgeOf(remote);
  if (forge?.kind === "github") return `https://github.com/${forge.slug}/compare/${base}...${branch}`;
  if (forge?.kind === "gitlab") return `https://${forge.host}/${forge.path}/-/compare/${base}...${branch}`;
  return undefined;
};

/** Message du commit de sauvegarde (AC-5a), sur une seule ligne. */
export const failureCommitMessage = (runId: string, reason: FailureReason): string =>
  `wip: sauvegarde du run ${runId} (échec : ${reason})`;

/** Commentaire d'issue (AC-5c) : raison, étape, preuve ou blockers, lien compare. */
export const failureNote = (failure: RunFailure, branch: string, compare: string): string => {
  const detail = failure.detail.trim();
  return redactSecrets(
    [
      `Échec du run : ${FAILURE_TITLES[failure.reason]}`,
      `Étape : ${failure.step}`,
      detail === "" ? "" : tail(detail, 6_000),
      `Branche : \`${branch}\``,
      compare === "" ? "" : `Comparaison : ${compare}`,
    ]
      .filter((line) => line !== "")
      .join("\n\n"),
  );
};

export interface SaveFailureOptions {
  /** Runner `gh` injecté (tests) ; par défaut le CLI de la forge. */
  readonly run?: CommandRunner;
}

/**
 * Sortie d'échec d'un run `pr.gate: auto` (ADR 0020) : commit de sauvegarde des changements non
 * commités, push de la branche même sans commit propre, puis signalement du ticket (commentaire et
 * label `failed`). Aucune PR. Rend ce que le run doit porter : `{ failed, branch, compare }`.
 */
export const saveRunFailure = async (
  r: Resolved,
  wt: Worktree,
  failure: RunFailure,
  runId: string,
  options: SaveFailureOptions = {},
): Promise<FailureResult> => {
  const compare = compareUrl(r.remote, r.base, wt.branch) ?? "";
  // Cage : `wt.path` est le dépôt hôte, jamais l'arbre de l'agent. On ne commite ni ne stage rien
  // ici ; seul le ref importé du bundle est poussé. Le workflow récolte le clone avant d'appeler.
  const dirty = wt.cage === undefined ? await sh("git", ["status", "--porcelain"], { cwd: wt.path }) : "";
  let commit: string | undefined;
  if (dirty !== "") {
    await sh("git", ["add", "-A"], { cwd: wt.path });
    // Commit de sauvegarde : les hooks du projet ne doivent pas le refuser ni le réécrire. Un run en
    // échec a par définition `just guard`/`just lint` rouges (pre-commit) et `wip:` n'est pas un
    // Conventional Commit (commit-msg) : le snapshot doit passer tel quel, sans toucher à la config.
    await sh(
      "git",
      ["-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", failureCommitMessage(runId, failure.reason)],
      { cwd: wt.path },
    );
    commit = await sh("git", ["rev-parse", "HEAD"], { cwd: wt.path });
  }
  // Un worktree de Cage n'a pas de branche locale : le commit vient du ref importé (`headRef`).
  await sh(
    "git",
    hostGitArgs(
      wt,
      wt.headRef === undefined
        ? ["push", "--quiet", "-u", "origin", wt.branch]
        : ["push", "--quiet", "origin", `${wt.headRef}:refs/heads/${wt.branch}`],
    ),
    { cwd: wt.path, timeoutMs: 120_000 },
  );
  if (existsSync(join(r.repo, "harness.json")) && r.ticketFile !== undefined) {
    const contract = readCapabilities(r.repo);
    if (!contract.ok || contract.capabilities === undefined) throw new Error(contract.errors.join("\n"));
    const port = contractPort(r.remote, contract.capabilities.tickets, options.run);
    const ticket = await port.fetch(r.repo, r.ticketFile);
    await port.fail(r.repo, ticket, failureNote(failure, wt.branch, compare));
  }
  return {
    failed: failure.reason,
    branch: wt.branch,
    compare,
    ...(commit === undefined ? {} : { commit }),
  };
};


export interface Gate {
  readonly ok: boolean;
  readonly stderr: string; // seul retour fait à l'agent auteur
  readonly head: string;
  /** Échec du guard limité à des fichiers protégés : aucune correction d'agent ne peut le résoudre. */
  readonly soft?: GuardSoft;
  /** Constats « fichier protégé » couverts par la levée bornée du gate (gate vert). */
  readonly lifted?: GuardSoft;
  /** Le guard du projet ne comprend pas `ALLOW_GUARD_CHANGES=protected` : mise à jour requise. */
  readonly outdatedGuard?: boolean;
}

export interface GuardSoft {
  readonly findings: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
}

/** Constat de fichier protégé : le seul type que la levée bornée (`ALLOW_GUARD_CHANGES=protected`) lève. */
const PROTECTED_FINDING = /^fichier protégé (?:modifié|ajouté|supprimé|renommé) : (.+)$/;

/** Tous les constats sont des fichiers protégés ; sinon `undefined` (rien à lever en bloc). */
const protectedFindings = (findings: ReadonlyArray<string>): GuardSoft | undefined => {
  const files: Array<string> = [];
  for (const finding of findings) {
    const match = PROTECTED_FINDING.exec(finding);
    if (match === null) return undefined;
    files.push(match[1]);
  }
  return findings.length === 0 ? undefined : { findings, files };
};

/**
 * Sonde le stderr de `just guard` : un échec dont TOUS les constats sont des fichiers protégés est
 * levable (`ALLOW_GUARD_CHANGES=protected`), donc une décision humaine ; tout autre constat (ADR
 * existante modifiée, test désactivé, config lint, suppression inline…) reste à corriger par
 * l'auteur. Cet ensemble est exactement celui que lève la levée bornée du guard.
 */
export const softGuardFailure = (stderr: string): GuardSoft | undefined => {
  const lines = stderr.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("agent-guard: ÉCHEC"));
  if (start < 0) return undefined;
  const findings: Array<string> = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("agent-guard: corrige") || line.startsWith("error: recipe")) break;
    if (line.trim() === "") continue;
    findings.push(line.trimEnd());
  }
  return protectedFindings(findings);
};

/** Constats levés par la levée bornée, lus dans la sortie du guard (`ALLOW_GUARD_CHANGES=protected`).
 *  Absent si le gate n'a rien levé ou si un constat non protégé s'y est glissé. */
export const liftedGuardFindings = (stderr: string): GuardSoft | undefined => {
  const lines = stderr.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("agent-guard: levée bornée"));
  if (start < 0) return undefined;
  const findings: Array<string> = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("agent-guard:")) break;
    if (line.trim() === "") continue;
    findings.push(line.trimEnd());
  }
  return protectedFindings(findings);
};

export interface GuardLiftCheck {
  /** Fichiers protégés couverts par le gate courant (recalculés sur le diff courant). */
  readonly files: ReadonlyArray<string>;
  /** Fichiers protégés qu'aucune décision déjà prise ne couvre. */
  readonly pending: ReadonlyArray<string>;
}

/**
 * Levée bornée recalculée à chaque gate. `auto` (délégation du contrat) et `input` (label du ticket
 * ou rétro : décision prise avant le run) couvrent les fichiers protégés nouveaux sans rouvrir de
 * question ; `human` n'a validé que les fichiers nommés au gate, tout nouveau exige une décision.
 */
export const guardLiftCheck = (
  origin: "auto" | "human" | "input",
  approved: ReadonlyArray<string>,
  lifted: ReadonlyArray<string>,
): GuardLiftCheck => {
  const pending = origin === "human" ? lifted.filter((file) => !approved.includes(file)) : [];
  return { files: lifted, pending };
};

/** Le guard du projet doit être mis à jour : il ignore le mode borné et ne lèvera jamais rien. */
export const OUTDATED_GUARD_MESSAGE =
  "le guard du projet ne comprend pas ALLOW_GUARD_CHANGES=protected : mettre à jour scripts/agent-guard.sh depuis le template";

// ── Réutilisation d'un `just check` vert dans le même run ─────────────────────
// La clé est calculée par le Harness depuis le commit et la propreté de l'arbre ; le tampon vit
// dans les artefacts du run, hors du worktree : un fichier écrit par l'agent dans son arbre ne
// peut pas simuler un check vert. Un résultat n'est jamais partagé entre deux runs.
const CHECK_CACHE_FILE = "check-cache.json";
const CHECK_LOGS_DIR = "check-logs";

export interface GateCheckCache {
  readonly key: string;
  readonly sha: string;
  readonly log: string;
}

/** Clé de réutilisation : commit + arbre propre (`clean`). Un arbre sale ne réutilise rien. */
export const gateCheckKey = (sha: string, dirty: string): string => `${sha}:${dirty === "" ? "clean" : "dirty"}`;

const checkCacheFile = (wt: Worktree): string => join(wt.artifacts, CHECK_CACHE_FILE);

const checkLogFile = (wt: Worktree, sha: string): string => join(wt.artifacts, CHECK_LOGS_DIR, `${sha}.log`);

/** Écrit le journal complet d'un `just check` exécuté (sortie vide comprise) et rend son chemin. */
export const writeGateCheckLog = (
  wt: Worktree,
  sha: string,
  code: number,
  stdout: string,
  stderr: string,
): string => {
  const file = checkLogFile(wt, sha);
  mkdirSync(dirname(file), { recursive: true });
  const out = `${stdout}${stderr}`;
  const text =
    out.trim() === ""
      ? `[runGate] just check → code ${code} (sortie vide)\n`
      : `[runGate] just check → code ${code}\n${out}${out.endsWith("\n") ? "" : "\n"}`;
  writeFileSync(file, text);
  return file;
};

/** Dernier `just check` vert du run (jamais un autre run : le fichier vit dans `wt.artifacts`). */
export const readGateCheck = (wt: Worktree): GateCheckCache | undefined => {
  const file = checkCacheFile(wt);
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (
      typeof raw.key !== "string" ||
      typeof raw.sha !== "string" ||
      typeof raw.log !== "string" ||
      raw.sha === "" ||
      raw.key !== gateCheckKey(raw.sha, "") ||
      !isAbsolute(raw.log) ||
      !raw.log.startsWith(wt.artifacts) ||
      !existsSync(raw.log) ||
      !statSync(raw.log).isFile() ||
      statSync(raw.log).size === 0
    ) {
      return undefined;
    }
    return { key: raw.key, sha: raw.sha, log: raw.log };
  } catch {
    return undefined;
  }
};

export const recordGateCheck = (wt: Worktree, record: GateCheckCache): void => {
  mkdirSync(wt.artifacts, { recursive: true });
  writeFileSync(checkCacheFile(wt), `${JSON.stringify(record, null, 2)}\n`);
};

export const clearGateCheck = (wt: Worktree): void => {
  rmSync(checkCacheFile(wt), { force: true });
};

/** Arbre propre + `just guard` + `just check`. `allowGuardChanges` : levée humaine, transmise au
 *  guard en mode borné (`protected`) : seuls les fichiers protégés sont levés, à chaque gate.
 *  Un `just check` vert sur le même commit propre est réutilisé (rejeu du gate après levée,
 *  vérification machine) ; un arbre sale, un autre commit ou un check rouge ne réutilise rien. */
export const runGate = async (r: Resolved, wt: Worktree, allowGuardChanges: boolean): Promise<Gate> => {
  assertLocalWorktree(wt);
  const env = { AGENT_GUARD_BASE: r.base, ALLOW_GUARD_CHANGES: allowGuardChanges ? "protected" : "" };
  const errors: Array<string> = [];
  const head = await sh("git", ["rev-parse", "HEAD"], { cwd: wt.path });
  const dirty = await sh("git", ["status", "--porcelain"], { cwd: wt.path });
  if (dirty !== "") errors.push(`arbre non propre — commite ou ignore :\n${dirty}`);
  let soft: GuardSoft | undefined;
  let lifted: GuardSoft | undefined;
  const guard = await exec("just", ["guard"], { cwd: wt.path, env });
  if (guard.code !== 0) {
    errors.push(`just guard → code ${guard.code}\n${guard.stderr}`);
    soft = softGuardFailure(guard.stderr);
  } else {
    lifted = liftedGuardFindings(guard.stderr);
  }
  const key = gateCheckKey(head, dirty);
  const cached = dirty === "" ? readGateCheck(wt) : undefined;
  if (cached === undefined || cached.key !== key) {
    const check = await exec("just", ["check"], { cwd: wt.path, env });
    if (check.code !== 0) {
      errors.push(`just check → code ${check.code}\n${check.stderr}`);
      soft = undefined; // un check rouge se corrige d'abord : rien à lever tant qu'il échoue
      lifted = undefined;
      clearGateCheck(wt);
    } else if (dirty === "") {
      const log = writeGateCheckLog(wt, head, check.code, check.stdout, check.stderr);
      recordGateCheck(wt, { key, sha: head, log });
    } else {
      clearGateCheck(wt);
    }
  }
  if (dirty !== "") {
    soft = undefined;
    lifted = undefined;
  }
  // Un échec soft persiste alors que la levée bornée est active : ce guard ignore `protected`
  // (copie antérieure du template) et ne lèvera jamais rien. Le harnais s'arrête avec la consigne
  // de mise à jour, au lieu de rejouer un échec que la question humaine ne peut pas résoudre.
  const outdatedGuard = allowGuardChanges && soft !== undefined;
  if (outdatedGuard) errors.push(OUTDATED_GUARD_MESSAGE);
  return {
    ok: errors.length === 0,
    stderr: tail(errors.join("\n\n")),
    head,
    ...(soft === undefined ? {} : { soft }),
    ...(lifted === undefined ? {} : { lifted }),
    ...(outdatedGuard ? { outdatedGuard: true } : {}),
  };
};

/** Recettes `just` du worktree ; justfile illisible ⇒ aucune. */
const recipesOf = async (cwd: string): Promise<ReadonlyArray<string>> => {
  const summary = await exec("just", ["--summary"], { cwd });
  return summary.code === 0 ? summary.stdout.trim().split(/\s+/) : [];
};

/** Mutation testing incrémental (`just mutate`, optionnel) : absent ⇒ vert sans exécution. */
export const runMutate = async (r: Resolved, wt: Worktree, allowGuardChanges: boolean): Promise<Gate> => {
  assertLocalWorktree(wt);
  const head = await sh("git", ["rev-parse", "HEAD"], { cwd: wt.path });
  const recipes = await recipesOf(wt.path);
  if (!recipes.includes("mutate")) return { ok: true, stderr: "", head };
  const env = { AGENT_GUARD_BASE: r.base, ALLOW_GUARD_CHANGES: allowGuardChanges ? "protected" : "" };
  const out = await exec("just", ["mutate"], { cwd: wt.path, env, timeoutMs: 15 * 60_000 });
  if (out.code === 0) return { ok: true, stderr: "", head };
  const detail = [out.stderr.trim(), out.stdout.trim()].filter(Boolean).join("\n");
  return { ok: false, stderr: tail(`just mutate → code ${out.code}\n${detail}`), head };
};

/** HEAD du worktree, lu à l'instant (une réponse humaine peut avoir commité depuis la preuve). */
export const headOf = async (wt: Worktree): Promise<string> => {
  assertLocalWorktree(wt);
  return sh("git", ["rev-parse", "HEAD"], { cwd: wt.path });
};

/**
 * Vérificateurs et reviewers n'écrivent pas dans le worktree. S'ils l'ont fait, on le remet exactement
 * dans l'état audité (worktree jetable du run ; fichiers ignorés conservés) et on le signale.
 */
export const restoreIfTouched = async (wt: Worktree, expected: string): Promise<Array<string>> => {
  assertLocalWorktree(wt);
  const head = await headOf(wt);
  const dirty = await sh("git", ["status", "--porcelain"], { cwd: wt.path });
  if (head === expected && dirty === "") return [];
  await sh("git", ["reset", "--quiet", "--hard", expected], { cwd: wt.path });
  await sh("git", ["clean", "-fdq"], { cwd: wt.path });
  return [`worktree modifié (HEAD ${head.slice(0, 8)}, ${dirty.split("\n").filter(Boolean).length} fichier(s)) : restauré à ${expected.slice(0, 8)}`];
};

/** Niveau de preuve 1→5, du plus faible (rien d'exécuté) au plus fort (scénario + cas limite sur le commit livré). */
export type ProofLevel = 1 | 2 | 3 | 4 | 5;

/**
 * Verdict du vérificateur. `defect` : un comportement observé contredit le ticket, preuve à l'appui
 * (seul cas qui renvoie l'auteur corriger). `incomplete` : rien de faux observé, mais des AC-n n'ont
 * pas pu être observés (sonde coupée, environnement absent) : on re-vérifie, on ne corrige pas.
 */
export const VERDICTS = ["pass", "defect", "incomplete"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Défaut observé : l'AC-n contredit (ou `just verify`), l'artefact qui le montre, ce qui a été vu. */
export interface Defect {
  readonly ac: string;
  readonly artifact: string;
  readonly observed: string;
}

export interface Proof {
  readonly verdict: Verdict;
  readonly proofSummary: string;
  readonly artifacts: ReadonlyArray<string>;
  /** Obligatoire pour `defect` : sans artefact non vide qui montre le défaut, le verdict devient `incomplete`. */
  readonly defects?: ReadonlyArray<Defect>;
  /** AC-n du ticket non observés. Ceux marqués `[après merge]` dans le ticket ne font pas échouer la preuve. */
  readonly unprovenIds?: ReadonlyArray<string>;
  /** Niveau observé ; absent ou invalide ⇒ `prBody` le déduit de `passed`, des constats et des artefacts. */
  readonly proofLevel?: ProofLevel;
  /** État observé avant le changement ; absent ⇒ ligne omise du corps de PR. */
  readonly before?: string;
  /** État observé après le changement ; défaut : `proofSummary`. */
  readonly after?: string;
  /** Ce qui n'a pas été prouvé ; à défaut, extrait de `proofSummary` (« Non prouvé : … ») ou déduit. */
  readonly unproven?: string;
}
export interface Checked extends Proof {
  /** Verdict final === `pass` (le verdict est reclassé par `checkProof`). */
  readonly passed: boolean;
  readonly problems: ReadonlyArray<string>; // constats mécaniques qui invalident la preuve
  readonly sha: string; // commit vérifié
  /** Résultat de `just verify` lancé par le harnais ; absent = recette absente ou run antérieur. */
  readonly machine?: MachineOutcome;
}

// ── `just verify` lancé par le harnais ─────────────────────────────────────────
// Le vérificateur agentique coupait la commande longue (délai de son outil shell) puis soumettait
// `passed: false` : 8 premiers verify sur 14 en échec sans aucun bug (runs du 5-7 déc. 2026). Le
// déterministe passe donc par la machine, comme `runGate` ; l'agent lit le journal et ne garde que les
// sondes boîte noire propres au ticket.

export const MACHINE_OUTCOMES = ["pass", "fail", "interrupted", "env", "absent"] as const;
export type MachineOutcome = (typeof MACHINE_OUTCOMES)[number];

/** `just verify` vert, ou sans objet (recette absente, run antérieur) : seul socle qui laisse passer une preuve.
 *  Fermé : `env` (prérequis absent) et `interrupted` ne sont jamais verts. */
export const machineGreen = (m: MachineOutcome | undefined): boolean => m === undefined || m === "pass" || m === "absent";

export interface MachineVerify {
  readonly outcome: MachineOutcome;
  readonly code: number;
  /** Chemin absolu du journal complet (stdout + stderr) ; vide si la recette est absente. */
  readonly log: string;
  /** Fin du journal, seule partie rendue à l'auteur en cas d'échec. */
  readonly tail: string;
  readonly sha: string;
}

export const VERIFY_LOG = "verify.log";
export const VERIFY_TIMEOUT_MS = 45 * 60_000;
/** Codes d'une commande coupée : `timeout` (124), SIGKILL (137), SIGTERM (143). */
const INTERRUPTED_CODES: ReadonlyArray<number> = [124, 137, 143];

/** Citation ajoutée à `verify.log` quand l'appel interne à `just check` a été réutilisé. */
export const checkReuseCitation = (origin: string, sha: string, original: string): string =>
  `[runVerify] just check réutilisé : vert au gate sur ${sha.slice(0, 8)} (arbre propre)\n` +
  `journal d'origine : ${origin}\n` +
  `--- journal d'origine ---\n${original}${original.endsWith("\n") ? "" : "\n"}`;

/**
 * Enveloppe `just` fournie par le Harness (hors worktree) pour court-circuiter uniquement l'appel
 * interne `just check` d'une recette `verify` : le signal vient de l'environnement et de la clé
 * commit + arbre propre calculée par le Harness, jamais d'un fichier du worktree.
 */
export const CHECK_REUSE_JUST_WRAPPER = `#!/usr/bin/env bash
set -u
if [ "$#" -eq 1 ] && [ "$1" = "check" ] && [ -n "\${AGENT_KIT_CHECK_REUSE_KEY:-}" ] && [ -n "\${AGENT_KIT_CHECK_REUSE_LOG:-}" ]; then
  if head=$(git rev-parse HEAD 2>/dev/null) && status=$(git status --porcelain 2>/dev/null) && [ -n "$head" ]; then
    if [ -z "$status" ]; then key="$head:clean"; else key="$head:dirty"; fi
    if [ "$key" = "$AGENT_KIT_CHECK_REUSE_KEY" ] && [ -s "$AGENT_KIT_CHECK_REUSE_LOG" ]; then
      printf '%s\\n' "[runVerify] just check réutilisé : vert au gate sur \${head:0:8} (arbre propre)" >&2
      printf "journal d'origine : %s\\n" "$AGENT_KIT_CHECK_REUSE_LOG" >&2
      printf '%s\\n' "--- journal d'origine ---" >&2
      cat "$AGENT_KIT_CHECK_REUSE_LOG" >&2
      if [ -n "\${AGENT_KIT_CHECK_REUSE_MARKER:-}" ]; then : > "$AGENT_KIT_CHECK_REUSE_MARKER" || true; fi
      exit 0
    fi
  fi
fi
if [ -n "\${AGENT_KIT_REAL_JUST:-}" ]; then exec "$AGENT_KIT_REAL_JUST" "$@"; fi
echo "just introuvable pour le signal de réutilisation" >&2
exit 127
`;

/** Chemin absolu de `just` hors enveloppe, pour que l'enveloppe puisse lui déléguer le reste. */
const realJustPath = (): string => {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (dir === "") continue;
    const candidate = join(dir, "just");
    if (existsSync(candidate)) return candidate;
  }
  return "just";
};

/**
 * Lance `just verify` (s'il existe) dans le worktree, VERIFY_ARTIFACTS_DIR = `dir`, journal complet
 * dans `dir/verify.log`. `timeout` tue tout le groupe de processus : rien ne survit au délai.
 * La levée du guard n'est JAMAIS transmise (ALLOW_GUARD_CHANGES vidé, même hérité) : une preuve
 * peut vérifier que le guard mord (`just verify` du kit), comme le vérificateur agentique avant elle.
 * La recette tourne toujours ; seul son appel interne `just check` est court-circuité quand un
 * `just check` vert existe sur le même commit propre, par un signal d'environnement et une enveloppe
 * `just` hors worktree. `verify.log` cite alors le journal d'origine.
 */
export const runVerify = async (wt: Worktree, dir: string, timeoutMs = VERIFY_TIMEOUT_MS): Promise<MachineVerify> => {
  assertLocalWorktree(wt);
  const sha = await sh("git", ["rev-parse", "HEAD"], { cwd: wt.path });
  if (!(await recipesOf(wt.path)).includes("verify")) return { outcome: "absent", code: 0, log: "", tail: "", sha };
  const status = await sh("git", ["status", "--porcelain"], { cwd: wt.path });
  const cached = status === "" ? readGateCheck(wt) : undefined;
  mkdirSync(dir, { recursive: true });
  const log = join(dir, VERIFY_LOG);
  const reuse = cached !== undefined && cached.key === gateCheckKey(sha, status);
  if (status !== "") clearGateCheck(wt);
  let binDir: string | undefined;
  let marker: string | undefined;
  const env: Record<string, string> = { ALLOW_GUARD_CHANGES: "", VERIFY_ARTIFACTS_DIR: dir };
  if (reuse && cached !== undefined) {
    mkdirSync(wt.artifacts, { recursive: true });
    binDir = mkdtempSync(join(wt.artifacts, "reuse-bin-"));
    const wrapper = join(binDir, "just");
    writeFileSync(wrapper, CHECK_REUSE_JUST_WRAPPER);
    chmodSync(wrapper, 0o755);
    marker = join(wt.artifacts, "check-reuse.used");
    rmSync(marker, { force: true });
    env.PATH = `${binDir}:${process.env.PATH ?? ""}`;
    env.AGENT_KIT_REAL_JUST = realJustPath();
    env.AGENT_KIT_CHECK_REUSE_KEY = cached.key;
    env.AGENT_KIT_CHECK_REUSE_LOG = cached.log;
    env.AGENT_KIT_CHECK_REUSE_MARKER = marker;
  }
  let out: Exec;
  try {
    out = await execGroup("bash", ["-c", 'exec just verify >"$1" 2>&1', "run-verify", log], { cwd: wt.path, env, timeoutMs });
  } finally {
    if (binDir !== undefined) rmSync(binDir, { recursive: true, force: true });
  }
  const used = marker !== undefined && existsSync(marker);
  if (marker !== undefined) rmSync(marker, { force: true });
  let text = existsSync(log) ? readFileSync(log, "utf8") : "";
  if (text.trim() === "") {
    text = `[runVerify] just verify → code ${out.code} (sortie vide)\n`; // un journal vide n'est pas une preuve
  }
  if (used && cached !== undefined && !text.includes(`journal d'origine : ${cached.log}`)) {
    const original = readFileSync(cached.log, "utf8");
    const citation = checkReuseCitation(cached.log, sha, original);
    text = `${text}${text.endsWith("\n") ? "" : "\n"}${citation}`;
  }
  writeFileSync(log, text);
  const outcome: MachineOutcome =
    out.code === 0 ? "pass" : out.code === VERIFY_ENV_EXIT_CODE ? "env" : INTERRUPTED_CODES.includes(out.code) ? "interrupted" : "fail";
  const tailText = tail(`${text}${out.stderr.trim() === "" ? "" : `\n${out.stderr}`}`, 6_000);
  return { outcome, code: out.code, log, tail: tailText, sha };
};

/** Preuve rendue sans agent quand `just verify` est rouge (défaut), interrompu ou bloqué par
 *  l'environnement (incomplète dans les deux derniers cas, jamais un défaut). */
export const machineProof = (m: MachineVerify): Checked => {
  if (m.outcome === "fail") {
    return {
      verdict: "defect",
      passed: false,
      proofSummary: `\`just verify\` rouge (code ${m.code}) sur ${m.sha.slice(0, 8)} : journal ${m.log}`,
      artifacts: [m.log],
      defects: [{ ac: "just verify", artifact: m.log, observed: m.tail }],
      problems: [],
      sha: m.sha,
      machine: m.outcome,
    };
  }
  if (m.outcome === "env") {
    return {
      verdict: "incomplete",
      passed: false,
      proofSummary: `\`just verify\` n'a pas abouti (code ${m.code}) sur ${m.sha.slice(0, 8)} : prérequis d'environnement absent\nNon prouvé : prérequis d'environnement absent`,
      artifacts: m.log === "" ? [] : [m.log],
      problems: [`prérequis d'environnement absent, ne pas corriger le code (code ${m.code} : Docker, Sandcastle ou navigateur manquant) : rétablir l'environnement puis relancer`],
      sha: m.sha,
      machine: m.outcome,
    };
  }
  return {
    verdict: "incomplete",
    passed: false,
    proofSummary: `\`just verify\` interrompu (code ${m.code}) sur ${m.sha.slice(0, 8)}\nNon prouvé : \`just verify\` n'a pas fini`,
    artifacts: m.log === "" ? [] : [m.log],
    problems: [`just verify interrompu (code ${m.code} : délai dépassé ou processus tué) : relancer, ne pas corriger`],
    sha: m.sha,
    machine: m.outcome,
  };
};

/** Dossier de preuves d'une vérification, créé avant de lancer l'agent. */
export const proofDir = (wt: Worktree, label: string): string => {
  const dir = join(wt.artifacts, "verify", label.replace(/\//g, "-"));
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** Plan boîte noire du vérificateur, écrit avant toute sonde (un artefact parmi les autres). */
export const VERIFY_PLAN = "plan.md";

/** Identifiants `AC-n` d'un ticket, dans l'ordre d'apparition, sans doublon. */
export const acceptanceIds = (ticket: string): ReadonlyArray<string> => [...new Set(ticket.match(/\bAC-\d+\b/g) ?? [])];

/** Marqueur, sur la ligne d'un critère du ticket, d'un comportement observable seulement après le merge. */
export const POST_MERGE_MARK = "[après merge]";

/**
 * AC-n marqués `[après merge]` sur leur ligne du ticket (le changement porte sur le workflow qui
 * exécute le run, un déploiement, une tâche planifiée) : leur preuve est le test qui les rejoue,
 * exécuté par `just verify`, pas une observation en direct. C'est l'auteur du ticket qui décide.
 */
export const postMergeIds = (ticket: string): ReadonlyArray<string> => [
  ...new Set(
    ticket
      .split(/\r?\n/)
      .filter((line) => line.toLowerCase().includes(POST_MERGE_MARK))
      .flatMap((line) => line.match(/\bAC-\d+\b/g) ?? []),
  ),
];

const isFileAt = (a: string): boolean => isAbsolute(a) && existsSync(a) && statSync(a).isFile();
const nonEmptyFile = (a: string): boolean => isFileAt(a) && statSync(a).size > 0;

/** Clé d'une entrée de `unprovenIds` : son AC-n (casse et annotation ignorées), sinon l'entrée elle-même. */
const unprovenKey = (entry: string): string => entry.match(/\bAC-\d+\b/i)?.[0].toUpperCase() ?? entry.trim();

/**
 * Contrôle mécanique d'une preuve /verify et reclassement du verdict :
 * - constats : worktree intact, artefacts absolus présents et non vides ; avec le ticket, `plan.md`
 *   figure parmi les artefacts et cite chaque `AC-n` (plan décidé depuis le ticket, pas le code) ;
 * - `defect` sans artefact non vide qui montre le défaut ⇒ `incomplete` (on ne fait pas corriger
 *   l'auteur sur une affirmation) ;
 * - `pass` avec un constat, ou un AC-n non observé hors `[après merge]` ⇒ `incomplete` ;
 * - `incomplete` dont seuls des AC `[après merge]` manquent, sans constat, `just verify` vert ⇒ `pass`.
 */
export const checkProof = async (
  wt: Worktree,
  v: Proof,
  sha: string,
  ticket?: string,
  machine?: MachineOutcome,
  restore: (expected: string) => Promise<Array<string>> = (expected) => restoreIfTouched(wt, expected),
): Promise<Checked> => {
  const problems = await restore(sha);
  const missing = v.artifacts.filter((a) => !nonEmptyFile(a));
  if (v.artifacts.length === 0) problems.push("aucun artefact rendu");
  if (missing.length > 0) problems.push(`artefacts absents ou vides : ${missing.join(", ")}`);
  const ids = ticket === undefined ? [] : acceptanceIds(ticket);
  if (ticket !== undefined) {
    const plan = v.artifacts.find((a) => basename(a) === VERIFY_PLAN && isFileAt(a));
    if (plan === undefined) problems.push(`${VERIFY_PLAN} absent des artefacts : le plan boîte noire s'écrit avant les sondes`);
    else {
      const text = readFileSync(plan, "utf8");
      const uncovered = ids.filter((id) => !new RegExp(`\\b${id}\\b`).test(text));
      if (uncovered.length > 0) problems.push(`${VERIFY_PLAN} ne couvre pas : ${uncovered.join(", ")}`);
    }
  }
  const postMerge = ticket === undefined ? [] : postMergeIds(ticket);
  // Fermé par défaut : toute entrée compte ; seule une entrée dont l'AC-n est [après merge] ne bloque pas.
  const unproven = (v.unprovenIds ?? []).map(unprovenKey).filter((key) => key !== "");
  const blocking = unproven.filter((id) => !postMerge.includes(id));
  const machineOk = machineGreen(machine);
  let verdict: Verdict = VERDICTS.includes(v.verdict) ? v.verdict : "incomplete";
  if (verdict === "defect") {
    const shown = (v.defects ?? []).filter((d) => nonEmptyFile(d.artifact));
    if (shown.length === 0) {
      verdict = "incomplete";
      problems.push("défaut déclaré sans artefact non vide qui le montre : reclassé incomplet");
    }
  } else if (verdict === "pass") {
    if (problems.length > 0) verdict = "incomplete";
    else if (blocking.length > 0) {
      verdict = "incomplete";
      problems.push(`AC non observés hors [après merge] : ${blocking.join(", ")}`);
    }
  } else if (problems.length === 0 && unproven.length > 0 && blocking.length === 0 && machineOk) {
    verdict = "pass"; // seuls des AC [après merge] manquent : leur rejeu est dans `just verify`
  }
  if (!machineOk && verdict === "pass") verdict = "incomplete";
  return { ...v, verdict, passed: verdict === "pass", problems, sha, ...(machine === undefined ? {} : { machine }) };
};

/** Réponses humaines à la question `verify-blocked`. */
export type VerifyBlockedChoice = "send" | "reverify" | "abandon";

/** Nombre maximal de renvois à l'auteur après un défaut qui persiste (#187 AC-3). */
export const MAX_VERIFY_SENDS = 2;

/** Essais déjà consommés par le routage d'une preuve (`verifyRoute`). */
export interface VerifyTried {
  readonly fixed: boolean;
  readonly reverified: boolean;
  /** Renvois à l'auteur déjà accordés par un humain sur `verify-blocked`. */
  readonly sent?: number;
}

/** Question `verify-blocked` : réponses proposées, bornées par le verdict et les renvois déjà accordés. */
export interface VerifyBlocked {
  readonly choices: ReadonlyArray<VerifyBlockedChoice>;
}

/**
 * Réponses de la question `verify-blocked` : « Renvoyer à l'auteur » n'existe que sur un défaut et
 * tant que `MAX_VERIFY_SENDS` n'est pas atteint ; « Re-vérifier » et « Abandonner » restent toujours
 * proposés (un « Re-vérifier » sans nouveau commit repose la question, cf. `reverifyRoute`).
 */
export const verifyBlocked = (c: Checked, tried: VerifyTried): VerifyBlocked => ({
  choices: c.verdict === "defect" && (tried.sent ?? 0) < MAX_VERIFY_SENDS ? ["send", "reverify", "abandon"] : ["reverify", "abandon"],
});

/**
 * Suite d'un « Re-vérifier » humain. Le court-circuit `unchanged` ne vaut que pour un défaut de code
 * stable sur le même commit (#187 AC-2) : `env` (environnement rétabli, ADR 0023), `interrupted`
 * (machine libérée) et `incomplete` (un autre verdict reste possible) se rejouent sans nouveau
 * commit ; sinon `reverify` après un commit, qui donne quelque chose de neuf à observer.
 */
export const reverifyRoute = (c: Checked, head: string): "unchanged" | "reverify" => {
  const stableDefect = c.verdict === "defect" && c.machine !== "env" && c.machine !== "interrupted";
  return stableDefect && c.sha === head ? "unchanged" : "reverify";
};

/** Titre de la question `verify-blocked` ; `unchangedNotice` dit qu'un « Re-vérifier » vient de ne
 *  rien changer (#187 AC-2). */
export const verifyBlockedTitle = (c: Checked, unchangedNotice: boolean): string => {
  if (unchangedNotice) return `rien n'a changé depuis le blocage (commit ${c.sha.slice(0, 8)})`;
  return c.verdict === "defect" ? "/verify observe un défaut après correction" : "`just verify` n'aboutit pas";
};

/** Suite à donner à une preuve. */
export type VerifyRoute = "accept" | "reverify" | "fix" | "blocked";

/**
 * Routage déterministe d'une preuve vérifiée, pour qu'aucun faux échec ne coûte une correction :
 * - `env` (prérequis d'environnement absent) ⇒ blocked direct : ni correction ni re-vérification ;
 * - `pass` ⇒ accept ;
 * - `defect` ⇒ fix (une fois), puis blocked (humain) ;
 * - `incomplete` ⇒ reverify (une fois, vérificateur frais), puis accept si `just verify` est vert ou
 *   absent (PR avec la raison « preuve incomplète »), sinon blocked.
 *
 * `answer` porte le choix humain rendu à la question `verify-blocked` : `send` (« Renvoyer à
 * l'auteur ») rouvre une correction (`fix`) tant que `MAX_VERIFY_SENDS` n'est pas atteint (#187 AC-1,
 * AC-3) ; au-delà, la réponse reste `blocked`. Un `send` ne vaut jamais sur un `incomplete` : il n'y a
 * pas de défaut à corriger. « Re-vérifier » est décidé par `reverifyRoute` avant tout relance.
 */
export const verifyRoute = (c: Checked, tried: VerifyTried, answer?: VerifyBlockedChoice): VerifyRoute => {
  if (c.machine === "env") return "blocked";
  if (c.verdict === "pass" && c.passed) return "accept";
  if (c.verdict === "defect") {
    if (!tried.fixed) return "fix";
    if (answer === "send" && (tried.sent ?? 0) < MAX_VERIFY_SENDS) return "fix";
    return "blocked";
  }
  if (!tried.reverified) return "reverify";
  return machineGreen(c.machine) ? "accept" : "blocked";
};

// ── Cartes de feature ciblées par le diff ──────────────────────────────────────

const CARD_FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const CARD_GLOBS_KEY = /^globs\s*:\s*(.*)$/;
const CARD_LIST_ITEM = /^\s*-\s*(.*?)\s*$/;
const CARD_COMMENT = /^\s*#/;
const CARD_VISUAL_LINE = /^\s*-\s*référence\s+visuelle\s*:/i;
const CARD_VIEWPORT = /(\d{2,5})\s*[x×]\s*(\d{2,5})/;
const CARD_IMAGE = /\.(png|jpe?g|webp|gif|svg|mp4|webm)$/i;
const CARD_FILE = /^docs\/features\/[^/]+\.md$/;

const unquoteCard = (value: string): string => {
  const trimmed = value.trim();
  const match = /^(["'])(.*)\1$/.exec(trimmed);
  return match === null ? trimmed : (match[2] as string);
};

/** Découpe une liste YAML en ligne (`[a, b]`) sans casser un motif `{ts,tsx}`. */
const splitCardFlowList = (value: string): ReadonlyArray<string> => {
  const items: Array<string> = [];
  let current = "";
  let quote = "";
  let depth = 0;
  for (const char of value) {
    if (quote !== "") {
      current += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "[" || char === "{") depth++;
    if (char === "]" || char === "}") depth--;
    if (char === "," && depth === 0) {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "") items.push(current);
  return items.map(unquoteCard).filter((item) => item !== "");
};

/** Motifs `globs:` du frontmatter d'une carte, liste vide si absent. La validation est celle de `just features`. */
export const featureCardGlobs = (markdown: string): ReadonlyArray<string> => {
  const front = CARD_FRONTMATTER.exec(markdown);
  if (front === null) return [];
  const lines = (front[1] ?? "").split(/\r?\n/);
  const index = lines.findIndex((line) => CARD_GLOBS_KEY.test(line));
  if (index === -1) return [];
  const value = CARD_GLOBS_KEY.exec(lines[index] ?? "")?.[1]?.trim() ?? "";
  if (value !== "") {
    if (!value.startsWith("[") || !value.endsWith("]")) return [];
    return splitCardFlowList(value.slice(1, -1));
  }
  const globs: Array<string> = [];
  for (const line of lines.slice(index + 1)) {
    if (CARD_COMMENT.test(line) || line.trim() === "") continue;
    const item = CARD_LIST_ITEM.exec(line);
    if (item?.[1] === undefined) break;
    globs.push(unquoteCard(item[1]));
  }
  return globs.filter((glob) => glob !== "");
};

/** Lignes d'une section `## <nom>` d'une carte, sans le titre. */
const cardSection = (markdown: string, name: string): ReadonlyArray<string> => {
  const body: Array<string> = [];
  let current = "";
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) {
      current = match[1];
      continue;
    }
    if (current === name) body.push(line);
  }
  return body;
};

/** Chemin d'image cité entre backticks, sinon nu dans la ligne. */
const visualPath = (line: string): string | undefined => {
  const quoted = [...line.matchAll(/`([^`]+)`/g)]
    .map((match) => (match[1] ?? "").trim())
    .find((path) => CARD_IMAGE.test(path));
  if (quoted !== undefined) return quoted;
  return line
    .split(/\s+/)
    .map((token) => token.replace(/^[("'`]+|[)"'`,.;:]+$/g, ""))
    .find((token) => CARD_IMAGE.test(token));
};

/** Référence visuelle déclarée dans `## Pilotage et pièges` : chemin versionné + viewport. */
export const featureCardVisual = (markdown: string): { readonly reference: string; readonly viewport: string } | undefined => {
  for (const line of cardSection(markdown, "Pilotage et pièges")) {
    if (!CARD_VISUAL_LINE.test(line)) continue;
    const reference = visualPath(line);
    const viewport = CARD_VIEWPORT.exec(line);
    if (reference !== undefined && viewport !== null) return { reference, viewport: `${viewport[1]}x${viewport[2]}` };
  }
  return undefined;
};

const gitText = (repo: string, args: ReadonlyArray<string>): string | undefined => {
  try {
    return execFileSync("git", [...args], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch {
    return undefined;
  }
};

/** Cartes d'un commit (`ref`), ou de l'arbre de travail si `ref` est omis. */
const featureCardNames = (repo: string, ref?: string): ReadonlyArray<string> => {
  if (ref === undefined) {
    const dir = join(repo, "docs/features");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md") && name !== "README.md" && name !== "_TEMPLATE.md")
      .map((name) => `docs/features/${name}`)
      .toSorted((a, b) => a.localeCompare(b));
  }
  const listed = gitText(repo, ["ls-tree", "--name-only", "-r", ref, "--", "docs/features"]);
  if (listed === undefined) return [];
  return listed
    .split("\n")
    .filter((name) => CARD_FILE.test(name) && !name.endsWith("/README.md") && !name.endsWith("/_TEMPLATE.md"))
    .toSorted((a, b) => a.localeCompare(b));
};

const featureCardText = (repo: string, file: string, ref?: string): string => {
  if (ref === undefined) {
    try {
      return readFileSync(join(repo, file), "utf8");
    } catch {
      return "";
    }
  }
  return gitText(repo, ["show", `${ref}:${file}`]) ?? "";
};

const fileAt = (repo: string, file: string, ref?: string): boolean =>
  ref === undefined ? existsSync(join(repo, file)) : gitText(repo, ["cat-file", "-e", `${ref}:${file}`]) !== undefined;

const diffFiles = (repo: string, baseRef: string, headRef?: string): ReadonlyArray<string> => {
  const listed = gitText(
    repo,
    headRef === undefined
      ? ["diff", "--name-only", "--no-renames", baseRef]
      : ["diff", "--name-only", "--no-renames", `${baseRef}..${headRef}`],
  );
  return listed === undefined ? [] : listed.split("\n").filter((file) => file !== "");
};

const matchesCardGlob = (file: string, pattern: string): boolean => {
  try {
    return matchesGlob(file, pattern.replace(/^\.\//, ""));
  } catch {
    return false;
  }
};

/** Références visuelles des cartes ciblées, lues dans l'arbre de travail ou au commit `ref`. */
export interface FeatureCardVisual {
  readonly card: string;
  readonly reference: string;
  readonly viewport: string;
}

export const featureCardVisuals = (repoPath: string, cards: ReadonlyArray<string>, ref?: string): ReadonlyArray<FeatureCardVisual> => {
  const repo = resolve(repoPath);
  const visuals: Array<FeatureCardVisual> = [];
  for (const card of cards) {
    const visual = featureCardVisual(featureCardText(repo, card, ref));
    if (visual !== undefined) visuals.push({ card, ...visual });
  }
  return visuals;
};

/** Choix du rôle de vérification : `verify-ui` sur un diff UI ou une carte à référence visuelle. */
export interface VerifyRoleInput {
  readonly files: ReadonlyArray<string>;
  readonly shots?: ShotsCapabilities;
  readonly visuals: ReadonlyArray<FeatureCardVisual>;
}

export type VerifyRoleName = "verify" | "verify-ui";

export const verifyRole = (input: VerifyRoleInput): VerifyRoleName => {
  const globs = input.shots?.kind === "recipe" ? input.shots.uiPaths ?? [] : [];
  if ((input.visuals ?? []).length > 0) return "verify-ui";
  return uiFilesTouched(input.files ?? [], globs).length > 0 ? "verify-ui" : "verify";
};

/**
 * Cartes de feature dont un glob `globs:` matche un fichier du diff (`baseRef..headRef`, ou arbre de
 * travail si `headRef` est omis). Lecture seule et fermée par défaut : sans carte concernée, sans
 * frontmatter ou diff illisible, rend `docs/features/README.md` s'il existe.
 */
export const matchFeatureCards = (repoPath: string, baseRef: string, headRef?: string): ReadonlyArray<string> => {
  const repo = resolve(repoPath);
  const files = diffFiles(repo, baseRef, headRef);
  const matched = featureCardNames(repo, headRef)
    .filter((card) =>
      featureCardGlobs(featureCardText(repo, card, headRef)).some((pattern) =>
        files.some((file) => matchesCardGlob(file, pattern)),
      ),
    );
  if (matched.length > 0) return matched;
  const readme = "docs/features/README.md";
  return fileAt(repo, readme, headRef) || existsSync(join(repo, readme)) ? [readme] : [];
};

// ── Passe de design sur captures (`shots`, #150) ──────────────────────────────

/** Documents du contrat de design, lus dans le dépôt cible (jamais devinés par le kit). */
export const DESIGN_FILE = "docs/design/DESIGN.md";
export const DESIGN_REVIEW_FILE = "docs/agents/design-review.md";

/** Contrat de design présent dans le dépôt : calculé hors des briefs, qui restent purs (#297). */
export const hasDesignContract = (repo: string): boolean => existsSync(join(repo, DESIGN_FILE));

/** Fichiers du diff (`base..head`, ou arbre de travail sans `headRef`), triés par Git. */
export const changedFiles = (repo: string, base: string, head?: string): ReadonlyArray<string> =>
  diffFiles(resolve(repo), base, head);

/** Fichiers du diff qui matchent un glob `shots.uiPaths` (mêmes règles que `validateProjectContract`). */
export const uiFilesTouched = (files: ReadonlyArray<string>, globs: ReadonlyArray<string>): ReadonlyArray<string> =>
  files.filter((file) => globs.some((glob) => matchesUiPath(file, glob)));

export interface DesignPassInput {
  readonly shots?: ShotsCapabilities;
  /** La recette `shots` ne tourne jamais sur l'hôte : elle exige l'Exécuteur (ADR 0019). */
  readonly sandboxed: boolean;
  readonly repo: string;
  readonly files: ReadonlyArray<string>;
}

export interface DesignPassPlan {
  readonly run: boolean;
  /** Renseigné quand la passe est sautée : le journal du run le dit (AC-6). */
  readonly reason: string;
}

/**
 * Décide de la passe de design, sans effet : `shots` configuré, diff qui touche `uiPaths`, Cage
 * disponible, `DESIGN.md` et `design-review.md` présents. Tout le reste est un saut journalisé.
 */
export const designPassPlan = (input: DesignPassInput): DesignPassPlan => {
  const shots = input.shots;
  if (shots === undefined || shots.kind !== "recipe") {
    return { run: false, reason: 'design : sautée — shots.kind: "none" (aucune capture configurée)' };
  }
  const globs = shots.uiPaths ?? [];
  if (globs.length === 0) {
    return { run: false, reason: "design : sautée — shots.uiPaths absent (aucun chemin UI à surveiller)" };
  }
  if (uiFilesTouched(input.files, globs).length === 0) {
    return { run: false, reason: `design : sautée — le diff ne touche aucun shots.uiPaths (${globs.join(", ")})` };
  }
  const missing = [DESIGN_FILE, DESIGN_REVIEW_FILE].filter((file) => !existsSync(join(input.repo, file)));
  if (missing.length > 0) {
    return { run: false, reason: `design : sautée — ${missing.join(" et ")} absent(s) du dépôt` };
  }
  if (!input.sandboxed) {
    return { run: false, reason: "design : sautée — la recette shots exige l'Exécuteur Sandcastle (sandbox.required: true, ADR 0019)" };
  }
  return { run: true, reason: "" };
};

/** Capture publiée en PR : chemin hôte et légende déterministe (nom de fichier sans extension). */
export interface ShotCapture {
  readonly path: string;
  readonly caption: string;
}

const captureFiles = (dir: string): ReadonlyArray<string> => {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const found: Array<string> = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.png$/i.test(entry.name)) found.push(full);
    }
  };
  walk(dir);
  return found.sort();
};

/** Captures PNG d'un dossier de preuves (triées par chemin) ; une légende par fichier. */
export const shotCaptures = (dir: string): ReadonlyArray<ShotCapture> =>
  captureFiles(dir).map((path) => ({ path, caption: basename(path).replace(/\.png$/i, "") }));

/** Fichiers de tokens déclarés par le projet (`docs/design/tokens.*`), triés. */
export const designTokenFiles = (repo: string): ReadonlyArray<string> => {
  const dir = join(repo, "docs/design");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((name) => /^tokens\.[A-Za-z0-9]+$/.test(name))
    .map((name) => `docs/design/${name}`)
    .sort();
};

// ── Audit des preuves existantes (STD-034) ──────────────────────────────────────

/** Preuves : fichiers de test (même motif que `tests` dans agent-guard.sh) et cartes de feature. */
const PROOF_FILE =
  /(^|\/)(tests?|__tests__|specs?|e2e)\/|(\.|_)(test|spec)s?\.[A-Za-z0-9]+$|(^|\/)test_[^/]*\.py$|Tests?\.(java|kt|cs|swift|php)$|(^|\/)docs\/features\/(?!README\.md$|_TEMPLATE\.md$)[^/]+\.md$/;
export const MAX_AUDIT_DIFF = 60_000;

/** Fichiers de preuve modifiés (lignes retirées ou réécrites) d'un `git diff --numstat` : le filtre
 *  STD-034 partagé par l'hôte et la Cage, où seul `git diff` change de lieu d'exécution. */
export const modifiedProofFiles = (numstat: string): Array<string> =>
  numstat
    .split("\n")
    .map((l) => l.split("\t"))
    .filter(([, deleted, path]) => path !== undefined && deleted !== "0" && PROOF_FILE.test(path))
    .map(([, , path]) => path as string);

/**
 * Diff des preuves EXISTANTES (tests, cartes de feature) dont des lignes sont retirées ou réécrites
 * entre `from` et `to`. Vide ⇒ rien à affaiblir, l'audit n'est pas lancé (coût nul). Une preuve
 * ajoutée n'y est pas ; une preuve supprimée est déjà refusée par le guard (règle 3).
 */
export const modifiedProofDiff = async (wt: Worktree, from: string, to: string): Promise<string> => {
  assertLocalWorktree(wt);
  const numstat = await sh("git", ["diff", "--numstat", "--no-renames", "--diff-filter=M", `${from}..${to}`], { cwd: wt.path });
  const files = modifiedProofFiles(numstat);
  if (files.length === 0) return "";
  const diff = await sh("git", ["diff", "--no-renames", `${from}..${to}`, "--", ...files], { cwd: wt.path });
  return diff.length > MAX_AUDIT_DIFF ? `${diff.slice(0, MAX_AUDIT_DIFF)}\n… (diff tronqué)` : diff;
};

/** Plafond du diff de review lu pour vérifier ses citations : au-delà, fail-closed. */
export const MAX_REVIEW_DIFF = 250_000;

/**
 * Contexte de vérification des preuves `citation` d'un tour de review : diff du range relu
 * (`from..to`) et texte de la grille de design au SHA relu. Absent ou tronqué ⇒ la citation
 * n'est pas vérifiable et le blocker est rétrogradé « non prouvé ».
 */
export interface CitationEvidence {
  readonly diff?: string;
  readonly diffTruncated?: boolean;
  readonly designGrid?: string;
}

/** Diff `from..to` et grille design au SHA `to`, lus dans un worktree local (aucune commande du Projet). */
export const reviewCitationEvidence = async (wt: Worktree, from: string, to: string): Promise<CitationEvidence> => {
  assertLocalWorktree(wt);
  const diffResult = await exec("git", ["diff", "--no-ext-diff", "--no-renames", `${from}..${to}`], { cwd: wt.path });
  if (diffResult.code !== 0) throw new Error(`git diff ${from}..${to} → ${diffResult.code}\n${tail(diffResult.stderr, 2_000)}`);
  const full = diffResult.stdout;
  const diffTruncated = full.length > MAX_REVIEW_DIFF;
  const gridResult = await exec("git", ["show", `${to}:${DESIGN_REVIEW_FILE}`], { cwd: wt.path });
  const designGrid = gridResult.code === 0 ? gridResult.stdout : undefined;
  return {
    diff: diffTruncated ? full.slice(0, MAX_REVIEW_DIFF) : full,
    ...(diffTruncated ? { diffTruncated: true } : {}),
    ...(designGrid === undefined ? {} : { designGrid }),
  };
};

// ── Review (alignée sur standards/CODING_STANDARDS.md) ─────────────────────────

export const SEVERITIES = ["blocker", "warning", "nit"] as const;
export const BUG_CLASSES = [
  "logic",
  "error-handling",
  "boundary",
  "contract",
  "data-integrity",
  "concurrency",
  "security",
  "test-gap",
  "spec-drift",
  "performance",
  "maintainability",
  "design",
] as const;

export interface Finding {
  readonly id: string;
  readonly severity: (typeof SEVERITIES)[number];
  readonly bugClass: (typeof BUG_CLASSES)[number];
  readonly file: string;
  readonly line: number;
  readonly rule: string; // STD-xxx | AGENTS.md#… | INV-xx (standards) — AC-n (spec)
  readonly summary: string;
  /** Preuve obligatoire pour un `blocker` : `mergeReview` rétrograde un blocker sans preuve. */
  readonly proof?: FindingProof;
}

/**
 * Preuve d'un finding : une commande exécutée avec sa sortie observée (`run`), ou un extrait exact
 * du diff (`citation`). La citation est réservée aux fautes graves qu'aucune commande ne prouve
 * (secret, assertion affaiblie, invariant violé).
 */
export type FindingProof =
  | { readonly kind: "run"; readonly command: string; readonly observed: string; readonly expected: string }
  | { readonly kind: "citation"; readonly file: string; readonly line: number; readonly excerpt: string };

/** Règles dont une citation suffit : fautes graves non prouvables par une commande. */
export const CITABLE_PROOF_RULES = ["STD-034", "STD-040", "STD-041", "STD-042", "STD-044"] as const;

/** Une citation n'est recevable que sur la liste fermée ci-dessus, un invariant `INV-*` ou un point
 *  de grille de design `DR-n` (relecture de captures, AC-5). */
export const citableProofRule = (rule: string): boolean =>
  typeof rule === "string" &&
  ((CITABLE_PROOF_RULES as ReadonlyArray<string>).includes(rule) || rule.startsWith("INV-") || /^DR-\d+$/.test(rule));

const filledProofField = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

const codeCitableRule = (rule: string): boolean =>
  (CITABLE_PROOF_RULES as ReadonlyArray<string>).includes(rule) || rule.startsWith("INV-");

const normalizeCitationPath = (path: string): string => path.replace(/^\.\//, "");

const diffHeaderPath = (raw: string, prefix: "a/" | "b/"): string | undefined => {
  const header = raw.split("\t")[0] ?? "";
  if (header === "/dev/null") return undefined;
  const unquoted = header.startsWith('"') && header.endsWith('"') ? header.slice(1, -1).replace(/\\(["\\])/g, "$1") : header;
  return normalizeCitationPath(unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted);
};

interface DiffCitationLine {
  readonly file: string;
  readonly side: "old" | "new";
  readonly line: number;
  readonly text: string;
}

/** Lignes citables d'un diff unifié : `excerpt` littéral avec préfixe ; `line` nouveau pour `+`/contexte, ancien pour `-`. */
const diffCitationLines = (diff: string): ReadonlyArray<DiffCitationLine> => {
  const parsed: Array<DiffCitationLine> = [];
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      oldPath = undefined;
      newPath = undefined;
      continue;
    }
    if (!inHunk && raw.startsWith("--- ")) {
      oldPath = diffHeaderPath(raw.slice(4), "a/");
      continue;
    }
    if (!inHunk && raw.startsWith("+++ ")) {
      newPath = diffHeaderPath(raw.slice(4), "b/");
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk !== null) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith("\\")) continue;
    if (raw === "") {
      inHunk = false;
      continue;
    }
    const marker = raw[0];
    if (marker === "+" && newPath !== undefined) {
      parsed.push({ file: newPath, side: "new", line: newLine, text: raw });
      newLine++;
    } else if (marker === "-" && oldPath !== undefined) {
      parsed.push({ file: oldPath, side: "old", line: oldLine, text: raw });
      oldLine++;
    } else if (marker === " ") {
      const path = newPath ?? oldPath;
      if (path !== undefined) parsed.push({ file: path, side: "new", line: newLine, text: raw });
      oldLine++;
      newLine++;
    } else {
      inHunk = false;
    }
  }
  return parsed;
};

const codeCitationProblem = (proof: Extract<FindingProof, { kind: "citation" }>, evidence: CitationEvidence): string | undefined => {
  if (evidence.diff === undefined) return "diff de la review indisponible";
  if (evidence.diffTruncated === true) return "diff de la review tronqué";
  const expectedSide = proof.excerpt.startsWith("-") ? "old" : proof.excerpt.startsWith("+") || proof.excerpt.startsWith(" ") ? "new" : undefined;
  const file = normalizeCitationPath(proof.file);
  const verified =
    expectedSide !== undefined &&
    diffCitationLines(evidence.diff).some((line) => line.file === file && line.side === expectedSide && line.line === proof.line && line.text === proof.excerpt);
  return verified ? undefined : `citation non vérifiée dans le diff (${proof.file}:${proof.line})`;
};

const designCitationProblem = (f: Finding, proof: Extract<FindingProof, { kind: "citation" }>, evidence: CitationEvidence): string | undefined => {
  if (normalizeCitationPath(proof.file) !== DESIGN_REVIEW_FILE) return `citation design hors grille (${proof.file})`;
  if (evidence.designGrid === undefined) return "grille design indisponible";
  const line = evidence.designGrid.split(/\r?\n/)[proof.line - 1];
  if (line === undefined || line.trim() === "" || line.trim() !== proof.excerpt.trim()) {
    return `citation design non vérifiée dans la grille (${proof.file}:${proof.line})`;
  }
  return undefined;
};

/** Ce qui manque à la preuve d'un finding : `undefined` si elle est recevable (forme et, pour une
 *  citation, correspondance avec le diff ou la grille de design). */
const proofProblem = (f: Finding, axis: "standards" | "spec" | "design", evidence: CitationEvidence): string | undefined => {
  const proof = f.proof;
  if (proof === undefined) return "aucune preuve fournie";
  switch (proof.kind) {
    case "run": {
      const missing = [
        ...(filledProofField(proof.command) ? [] : ["command"]),
        ...(filledProofField(proof.observed) ? [] : ["observed"]),
        ...(filledProofField(proof.expected) ? [] : ["expected"]),
      ];
      return missing.length === 0 ? undefined : `preuve run incomplète (${missing.join(", ")})`;
    }
    case "citation": {
      if (axis === "design") {
        if (!/^DR-\d+$/.test(f.rule)) return `citation design interdite sur la règle ${f.rule} (DR-n attendu)`;
      } else if (!codeCitableRule(f.rule)) {
        return `citation interdite sur la règle ${f.rule} (réservée à ${CITABLE_PROOF_RULES.join(", ")} ou INV-*)`;
      }
      const missing = [
        ...(filledProofField(proof.file) ? [] : ["file"]),
        ...(Number.isInteger(proof.line) && proof.line > 0 ? [] : ["line"]),
        ...(filledProofField(proof.excerpt) ? [] : ["excerpt"]),
      ];
      if (missing.length > 0) return `preuve citation incomplète (${missing.join(", ")})`;
      return axis === "design" ? designCitationProblem(f, proof, evidence) : codeCitationProblem(proof, evidence);
    }
    default:
      return "preuve de type inconnu";
  }
};

/** « A finding survives only when a run proves it » : un blocker sans preuve recevable devient un
 *  warning marqué « non prouvé », donc ne déclenche aucun tour de `review-fix`. */
const provenOrWarning = (f: Finding, axis: "standards" | "spec" | "design", evidence: CitationEvidence): Finding => {
  if (f.severity !== "blocker") return f;
  const problem = proofProblem(f, axis, evidence);
  return problem === undefined ? f : { ...f, severity: "warning", summary: `${f.summary} (non prouvé : ${problem})` };
};

export interface Review {
  readonly standardsIssues: ReadonlyArray<Finding>;
  readonly specIssues: ReadonlyArray<Finding>;
  /** Findings de la passe de design (captures vs DESIGN.md) ; absents des reviews de code. */
  readonly designIssues?: ReadonlyArray<Finding>;
  readonly resolvedIds: ReadonlyArray<string>; // blockers précédents corrigés par le diff audité
}
export interface Tracked extends Finding {
  readonly axis: "standards" | "spec" | "design";
  readonly round: number;
  readonly status: "open" | "resolved";
}

/**
 * Fusion déterministe d'une review dans le registre : seuls des blockers ouverts peuvent être résolus
 * (ids inconnus ignorés) ; un finding au même endroit (fichier, ligne, classe) qu'un finding connu est
 * écarté ; un blocker sans preuve recevable (citation vérifiée contre le diff ou la grille de design)
 * est rétrogradé en warning « non prouvé » ; les nouveaux reçoivent un id stable `R<tour>-<n>`.
 */
export const mergeReview = (
  ledger: ReadonlyArray<Tracked>,
  review: Review,
  round: number,
  evidence: CitationEvidence = {},
): ReadonlyArray<Tracked> => {
  const resolved = new Set(review.resolvedIds);
  const updated = ledger.map((f) => (f.status === "open" && f.severity === "blocker" && resolved.has(f.id) ? { ...f, status: "resolved" as const } : f));
  const fresh = [
    ...review.standardsIssues.map((f) => ({ ...provenOrWarning(f, "standards", evidence), axis: "standards" as const })),
    ...review.specIssues.map((f) => ({ ...provenOrWarning(f, "spec", evidence), axis: "spec" as const })),
    ...(review.designIssues ?? []).map((f) => ({ ...provenOrWarning(f, "design", evidence), axis: "design" as const })),
  ]
    .filter((f) => !ledger.some((k) => k.file === f.file && k.line === f.line && k.bugClass === f.bugClass))
    .map((f, i) => ({ ...f, id: `R${round}-${i + 1}`, round, status: "open" as const }));
  return [...updated, ...fresh];
};

/** Deux reviews d'un même tour en une seule, pour un seul `mergeReview` (ids `R<tour>-n` uniques). */
export const combineReviews = (a: Review, b: Review): Review => ({
  standardsIssues: [...a.standardsIssues, ...b.standardsIssues],
  specIssues: [...a.specIssues, ...b.specIssues],
  ...((a.designIssues?.length ?? 0) + (b.designIssues?.length ?? 0) === 0
    ? {}
    : { designIssues: [...(a.designIssues ?? []), ...(b.designIssues ?? [])] }),
  resolvedIds: [...new Set([...a.resolvedIds, ...b.resolvedIds])],
});

export const resolvedBlockers = (ledger: ReadonlyArray<Tracked>): ReadonlyArray<Tracked> =>
  ledger.filter((f) => f.status === "resolved" && f.severity === "blocker");

export const openBlockers = (ledger: ReadonlyArray<Tracked>): ReadonlyArray<Tracked> =>
  ledger.filter((f) => f.status === "open" && f.severity === "blocker");

/** Barème 1→5 affiché dans le corps de PR, aligné sur les modèles PR/MR. */
const PROOF_LEVELS: Readonly<Record<ProofLevel, string>> = {
  1: "aucune preuve exécutée",
  2: "déclarative (`just check` seul, aucun artefact)",
  3: "artefact ciblé",
  4: "scénario AC-n observé",
  5: "scénario + cas limite/erreur sur le commit livré",
};

/** Porte du changement : seul un rayon low s'ouvre prête en `pr.gate: auto`. */
const RISK_DOORS: Readonly<Record<BlastRisk, string>> = {
  low: "porte réversible (UI, docs ou tests ajoutés)",
  medium: "porte réversible sous réserve de relecture (API, outillage ou contrat)",
  high: "porte à sens unique (données, déploiement, dépendances, CI, gate ou auth)",
  unknown: "porte inconnue (scripts/risk.mjs absent ou base invalide) : humain",
};

const explicitProofLevel = (level: ProofLevel | undefined): ProofLevel | undefined =>
  level === 1 || level === 2 || level === 3 || level === 4 || level === 5 ? level : undefined;

/** Fermé par défaut : échec ou constat = 1 ; incomplète sans constat = 3 avec un artefact (journal
 *  `just verify`), sinon 2 ; sans artefact = 2 ; plan.md (scénario) = 4 ; sinon 3. */
const deduceProofLevel = (p: Checked): ProofLevel => {
  const explicit = explicitProofLevel(p.proofLevel);
  if (explicit !== undefined) return explicit;
  if (p.verdict === "incomplete" && p.problems.length === 0) return p.artifacts.length > 0 ? 3 : 2;
  if (!p.passed || p.problems.length > 0) return 1;
  if (p.artifacts.length === 0) return 2;
  return p.artifacts.some((a) => basename(a) === VERIFY_PLAN) ? 4 : 3;
};

const NEUTRAL_UNPROVEN = /^(?:rien|aucun|aucune|néant|none|n\/a|-|—)\.?$/i;

const stripUnprovenPrefix = (text: string): string => {
  let out = text.trim();
  while (/^Non prouvé\s*:\s*/i.test(out)) out = out.replace(/^Non prouvé\s*:\s*/i, "").trim();
  return out;
};

const isNeutralUnproven = (text: string): boolean => text.trim() === "" || NEUTRAL_UNPROVEN.test(text.trim());

interface Compacted {
  readonly text: string;
  readonly truncated: boolean;
}

const EMPTY_COMPACTED: Compacted = { text: "", truncated: false };
const WORD_CUT_MIN_RATIO = 0.6;
const FENCE_CLOSE_RESERVE_CHARS = 5; // "\n```"
const MIN_TRUNCATED_LINE_CHARS = 24;
const MIN_FENCE_OPEN_LINES = 3; // ouverture + contenu + fermeture

/** Plafond d'une ligne visible du briefing PR : aplatit les retours à la ligne et coupe au mot. */
const compactLine = (text: string, maxChars: number): Compacted => {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return { text: flat, truncated: false };
  const slice = flat.slice(0, Math.max(1, maxChars - 1));
  const cut = slice.lastIndexOf(" ");
  const head = cut >= Math.floor(maxChars * WORD_CUT_MIN_RATIO) ? slice.slice(0, cut) : slice;
  return { text: `${head.trimEnd()}…`, truncated: true };
};

const compactOptional = (text: string | undefined, maxChars: number): Compacted => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? EMPTY_COMPACTED : compactLine(trimmed, maxChars);
};

/**
 * Plafond d'un bloc multi-lignes (ex. diff-sketch dans `## Changement`) : conserve les sauts de
 * ligne et referme tout bloc ``` laissé ouvert par la coupe, en tenant dans `maxLines`.
 */
const compactBlock = (text: string, maxLines: number, maxChars: number): Compacted => {
  const trimmed = text.replace(/\r\n/g, "\n").trim();
  if (trimmed === "") return EMPTY_COMPACTED;
  const allLines = trimmed.split("\n");
  if (allLines.length <= maxLines && trimmed.length <= maxChars) {
    return { text: trimmed, truncated: false };
  }
  const kept: Array<string> = [];
  let chars = 0;
  let inFence = false;
  let fenceContentLines = 0;
  for (const raw of allLines) {
    const isFence = /^\s*```/.test(raw);
    const sep = kept.length === 0 ? 0 : 1;
    if (!inFence && isFence) {
      if (kept.length + MIN_FENCE_OPEN_LINES > maxLines) break;
      if (chars + sep + raw.length + FENCE_CLOSE_RESERVE_CHARS + 2 > maxChars) break;
      kept.push(raw);
      chars += sep + raw.length;
      inFence = true;
      fenceContentLines = 0;
      continue;
    }
    const reserveLines = inFence && !isFence ? 1 : 0;
    if (kept.length + 1 + reserveLines > maxLines) break;
    const reserveChars = reserveLines > 0 ? FENCE_CLOSE_RESERVE_CHARS : 0;
    if (chars + sep + raw.length + reserveChars > maxChars) {
      const remaining = maxChars - chars - sep - reserveChars;
      if (!isFence && remaining >= MIN_TRUNCATED_LINE_CHARS) {
        kept.push(compactLine(raw, remaining).text);
        if (inFence) fenceContentLines += 1;
      } else if (!isFence && kept.length === 0) {
        kept.push(compactLine(raw, Math.max(1, maxChars - reserveChars)).text);
      }
      break;
    }
    kept.push(raw);
    chars += sep + raw.length;
    if (isFence) {
      inFence = false;
      fenceContentLines = 0;
    } else if (inFence) {
      fenceContentLines += 1;
    }
  }
  if (inFence) {
    if (fenceContentLines === 0) kept.pop();
    else kept.push("```");
  }
  const joined = kept.join("\n").trimEnd();
  return { text: joined === "" ? compactLine(trimmed, maxChars).text : joined, truncated: true };
};

const GENERIC_UNPROVEN_FALLBACK = "scénario de bout en bout non observé (niveau de preuve < 4)";

const deducedUnproven = (p: Checked, level: ProofLevel): string => {
  const ids = p.unprovenIds ?? [];
  const parts = [...p.problems, ...(ids.length > 0 ? [`AC non observés : ${ids.join(", ")}`] : [])];
  if (parts.length > 0) return parts.join(" ; ");
  return level < 4 ? GENERIC_UNPROVEN_FALLBACK : "";
};

/** `Après`, journal complet et `Non prouvé` explicite/extrait (sans fallback générique ni neutres). */
const proofText = (p: Checked): { after: string; detail: string; unproven: string } => {
  const kept: Array<string> = [];
  const extracted: Array<string> = [];
  for (const line of p.proofSummary.split(/\r?\n/)) {
    const match = /^\s*Non prouvé\s*:\s*(.*)$/i.exec(line);
    if (match === null) kept.push(line);
    else {
      const cleaned = stripUnprovenPrefix(match[1] ?? "");
      if (cleaned !== "" && !isNeutralUnproven(cleaned)) extracted.push(cleaned);
    }
  }
  const detail = kept.join("\n").trim();
  const after = p.after?.trim() || detail;
  const explicitRaw = p.unproven === undefined ? "" : stripUnprovenPrefix(p.unproven);
  const explicitMeaningful = isNeutralUnproven(explicitRaw) ? "" : explicitRaw;
  const unproven = explicitMeaningful !== "" ? explicitMeaningful : extracted.join(" ; ");
  return { after, detail, unproven };
};

/** Origine de la levée du guard : `auto` = délégation écrite du contrat, `human` = choix au gate,
 *  `input` = label du ticket ou rétro. */
export interface GuardOverride {
  readonly files: ReadonlyArray<string>;
  readonly origin: "auto" | "human" | "input";
  /** Label de levée posé sur la PR (`tickets.labels.allowGuardChanges`, défaut `allow-guard-changes`). */
  readonly label?: string;
}

export interface PrBodyInput {
  readonly summary: string;
  /** Problème du ticket (1-2 phrases) : ouvre la description avant la solution (AC-3). */
  readonly problem?: string;
  readonly ticket: string;
  readonly ticketUrl?: string;
  /** Remote git du dépôt cible : permet de n'abréger une URL d'issue GitHub en Closes #N que pour le même dépôt. */
  readonly remote?: string;
  /** Rayon d'impact (`just risk`) du commit livré : porte à sens unique ou réversible. */
  readonly risk: BlastRisk;
  /** Verdict de l'analyse `blast-radius` (rayon high uniquement) ; absent = section omise. */
  readonly blastRadius?: BlastVerdict;
  readonly proof: Checked;
  readonly rounds: number;
  readonly ledger: ReadonlyArray<Tracked>;
  readonly allowGuardChanges: boolean;
  /** Raisons d'ouvrir la PR en brouillon, listées en tête (`## À regarder`). */
  readonly draftReasons?: ReadonlyArray<string>;
  /** Fichiers protégés couverts par la levée du guard, et son origine. */
  readonly guardOverride?: GuardOverride;
  /** Modèles du run par rôle, projetés du routage réel (`agentModel`) : dernière ligne (AC-1/AC-2/AC-3). */
  readonly models?: PrModels;
  /** Captures `shots` du commit livré, publiées en pièces jointes quand `shots.publish` vaut `pr-attach`. */
  readonly captures?: ReadonlyArray<ShotCapture>;
  readonly runRef: string; // ex. « T3 run_123 »
}

const GUARD_ORIGINS: Readonly<Record<GuardOverride["origin"], string>> = {
  auto: "délégation écrite par `pr.gate: auto` (ADR 0020)",
  human: "levée validée par un humain dans le workflow",
  input: "levée accordée avant le run (label du ticket ou rétro)",
};

const guardOverrideSection = (p: PrBodyInput): string => {
  if (!p.allowGuardChanges) return "";
  const origin = p.guardOverride === undefined ? "levée accordée pour ce run" : GUARD_ORIGINS[p.guardOverride.origin];
  const files = p.guardOverride?.files ?? [];
  const listed = files.length === 0 ? "" : `\n\n${files.map((f) => `- \`${f}\``).join("\n")}`;
  const label = p.guardOverride?.label ?? "allow-guard-changes";
  return `## Levée de guard\n\`ALLOW_GUARD_CHANGES=protected\` — ${origin}.${listed}\n\nLabel \`${label}\` posé sur la PR.`;
};

const ISSUE_REF = /^#([1-9]\d*)$/;
const GITHUB_ISSUE_PATH = /^\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/issues\/([1-9]\d*)\/?$/;

/** Analyse une URL d'issue GitHub canonique ; rejette tout autre hôte, port ou chemin. */
const parseGithubIssueUrl = (
  ref: string | undefined,
): { readonly slug: string; readonly number: string; readonly url: string } | undefined => {
  const value = ref?.trim() ?? "";
  if (!/^https?:\/\//i.test(value)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.toLowerCase() !== "github.com" ||
    parsed.port !== ""
  ) {
    return undefined;
  }
  const match = GITHUB_ISSUE_PATH.exec(parsed.pathname);
  if (match === null) return undefined;
  const [, slug, number] = match;
  if (slug === undefined || number === undefined) return undefined;
  return { slug, number, url: `https://github.com/${slug}/issues/${number}` };
};

/**
 * Ligne `Closes` de la PR :
 * - `#N` seul ferme `#N` sur GitHub/GitLab ; si `ticketUrl` est présente sur GitHub, elle fait foi ;
 * - une URL GitHub ferme `#N` uniquement si elle appartient au dépôt de la PR, sinon `Closes <URL>` ;
 * - toute URL non-GitHub (Redmine, GitLab avec `/issues/N`, etc.) n'invente jamais `Closes #N`.
 */
const closingLine = (p: Pick<PrBodyInput, "ticket" | "ticketUrl" | "remote">): string => {
  const prForge = p.remote === undefined ? undefined : forgeOf(p.remote);
  const prGithubSlug = prForge?.kind === "github" ? prForge.slug.toLowerCase() : undefined;
  const urlIssue = parseGithubIssueUrl(p.ticket) ?? parseGithubIssueUrl(p.ticketUrl);
  const bare = ISSUE_REF.exec(p.ticket.trim())?.[1];
  const hasTicketUrl = (p.ticketUrl?.trim() ?? "") !== "";
  if (urlIssue !== undefined) {
    if (prForge !== undefined && prForge.kind !== "github") return "";
    if (prGithubSlug !== undefined && urlIssue.slug.toLowerCase() === prGithubSlug) {
      return `\nCloses #${urlIssue.number}`;
    }
    if (bare !== undefined && prGithubSlug === undefined && bare === urlIssue.number) {
      return `\nCloses #${bare}`;
    }
    return `\nCloses ${urlIssue.url}`;
  }
  if (bare !== undefined) {
    if (prForge?.kind === "github" && hasTicketUrl) return "";
    return `\nCloses #${bare}`;
  }
  return "";
};

// ── Texte publié : attribution des modèles, problème d'abord, secrets ──────────

/** Modèle d'un rôle tel que le provider T3 le rapporte : le provider seul quand le modèle est inconnu. */
export interface RoleModel {
  readonly provider: string;
  readonly model?: string;
}
/** Attribution par rôle d'un run (`implement`, `verify`/`verify-ui`, `review`), lue au routage `agentModel`. */
export type PrModels = Partial<Record<RunModelRole, RoleModel>>;

const roleModelLabel = (m: RoleModel | undefined): string => {
  const provider = m?.provider.trim() ?? "";
  const model = m?.model?.trim() ?? "";
  if (model === "") return provider === "" ? "provider inconnu" : provider;
  return provider === "" ? model : `${model} (${provider})`;
};

/** Dernière ligne du corps de PR : les modèles du run, jamais un nom deviné (AC-1, AC-2, AC-3). */
export const modelAttribution = (models: PrModels | undefined): string | undefined => {
  if (models === undefined) return undefined;
  const verifyUi = models["verify-ui"];
  const verified =
    verifyUi === undefined
      ? `vérifié par ${roleModelLabel(models.verify)}`
      : models.verify === undefined
        ? `vérifié (verify-ui) par ${roleModelLabel(verifyUi)}`
        : `vérifié par ${roleModelLabel(models.verify)}, vérifié (verify-ui) par ${roleModelLabel(verifyUi)}`;
  return `Écrit par ${roleModelLabel(models.implement)}, ${verified}, relu par ${roleModelLabel(models.review)}`;
};

const INLINE_MARKDOWN: ReadonlyArray<readonly [RegExp, string]> = [
  [/<!--[\s\S]*?-->/g, " "],
  [/!\[[^\]]*\]\([^)]*\)/g, " "],
  [/\[([^\]]+)\]\([^)]*\)/g, "$1"],
  [/`([^`]+)`/g, "$1"],
  [/\*\*([^*]+)\*\*/g, "$1"],
  [/__([^_]+)__/g, "$1"],
  [/\*([^*]+)\*/g, "$1"],
  [/<\/?[a-z][^>]*>/gi, " "],
];

const TICKET_PROBLEM_MAX_CHARS = 600;
const PROBLEM_MAX_CHARS = 320;
const SUMMARY_MAX_LINES = 8;
const SUMMARY_MAX_CHARS = 280;
const FACT_MAX_CHARS = 120;
const BEFORE_MAX_CHARS = 80;
const AFTER_MAX_CHARS = 120;
const UNPROVEN_MAX_CHARS = 120;

/** Texte courant d'un fragment Markdown : balises, liens, marqueurs de liste et emphases retirés. */
const plainProse = (text: string): string => {
  let out = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(\d+)\.\s+/gm, "$1) ")
    .replace(/([:;.!?]\s+)(\d+)\.\s+/g, "$1$2) ");
  for (const [pattern, replacement] of INLINE_MARKDOWN) out = out.replace(pattern, replacement);
  return out.replace(/\s+/g, " ").trim();
};

const proseParagraph = (text: string): string | undefined => {
  for (const chunk of text.split(/\n[ \t]*\n/)) {
    const lines = chunk
      .split(/\r?\n/)
      .filter((line) => !/^\s*(\*\*)?(?:Status|Statut|Blocked by|Bloqué par)\s*:?/i.test(line))
      .filter((line) => !/^\s*Source\s*:/i.test(line))
      .filter((line) => !/^\s*#{1,6}\s+/.test(line));
    const paragraph = lines.join("\n").trim();
    if (paragraph !== "") return paragraph;
  }
  return undefined;
};

/**
 * Jusqu'à `max` phrases : coupe uniquement sur une ponctuation suivie d'un espace ou de la fin.
 * Les points internes (`v4.1`, `core.ts`, une URL) et les ordinaux de liste (`1. foo`) restent
 * dans leur phrase.
 */
const firstSentences = (text: string, max = 2): string => {
  let end = text.length;
  let count = 0;
  for (const match of text.matchAll(/[.!?…]+(?=\s|$)/g)) {
    const index = match.index ?? 0;
    const before = text.slice(0, index);
    const after = text.slice(index + match[0].length);
    if (match[0] === "." && /(?:^|\s)\d+$/.test(before) && /^\s+[a-zà-öø-ÿ]/.test(after)) continue;
    count += 1;
    end = index + match[0].length;
    if (count >= max) break;
  }
  const picked = text.slice(0, end).replace(/\s+/g, " ").trim();
  return picked.length > TICKET_PROBLEM_MAX_CHARS ? compactLine(picked, TICKET_PROBLEM_MAX_CHARS).text : picked;
};

/**
 * Problème d'un ticket pour ouvrir la PR : première ou deuxième phrase du `## Contexte`, sinon du
 * premier paragraphe du corps, sinon du titre. Le markdown est retiré (AC-3).
 */
export const ticketProblem = (ticket: string): string => {
  const lines = ticket.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+(?:contexte|context)\s*$/i.test(line));
  let context: string | undefined;
  if (start >= 0) {
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^#{1,6}\s+/.test(line));
    context = (end < 0 ? rest : rest.slice(0, end)).join("\n");
  }
  const paragraph = proseParagraph(context ?? ticket) ?? proseParagraph(ticket);
  const title = /^#\s+(.+)$/m.exec(ticket)?.[1] ?? "";
  return firstSentences(plainProse(paragraph ?? title));
};

/**
 * Motifs de secrets assez spécifiques pour ne pas mordre la prose : jetons de forge, clés cloud,
 * credentials dans une URL, clé privée. #111 portera le scan complet ; en attendant, aucun texte
 * publié (titre, corps, commentaire) ne recopie un secret évident (AC-4).
 */
const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\/[^\s:/@]+:[^\s@/]+@[^\s/]+/g,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
];

export const REDACTED_SECRET = "[secret masqué]";

/** Masque les secrets évidents d'un texte avant publication (AC-4). */
export const redactSecrets = (text: string): string =>
  SECRET_PATTERNS.reduce((out, pattern) => out.replace(pattern, REDACTED_SECRET), text);

const formatFindingLine = (f: Tracked): string => {
  const proof =
    f.proof === undefined
      ? ""
      : f.proof.kind === "run"
        ? ` — preuve : \`${f.proof.command}\` → observé : ${f.proof.observed} ; attendu : ${f.proof.expected}`
        : ` — preuve : citation \`${f.proof.file}:${f.proof.line}\` « ${f.proof.excerpt} »`;
  return `- \`${f.id}\` ${f.severity} · ${f.rule} · \`${f.file}:${f.line}\` — ${f.summary}${proof}`;
};

interface ResolvedProofView {
  readonly effectiveLevel: ProofLevel;
  readonly deduced: string;
  readonly verifyVerdict: string;
  readonly rawBefore: string;
  readonly rawAfter: string;
  readonly verifyDetail: string;
  readonly fullUnproven: string;
}

/** Réconcilie le niveau de preuve unique et le bloc `Non prouvé` entre `/verify` et `blast-radius`. */
const resolveProofView = (p: PrBodyInput): ResolvedProofView => {
  const verifyLevel = deduceProofLevel(p.proof);
  const { after: rawAfter, detail: verifyDetail, unproven: verifyUnproven } = proofText(p.proof);
  const effectiveLevel: ProofLevel =
    p.blastRadius === undefined
      ? verifyLevel
      : p.proof.passed
        ? p.blastRadius.proofLevel
        : p.blastRadius.proofLevel <= verifyLevel
          ? p.blastRadius.proofLevel
          : verifyLevel;
  const deduced = p.blastRadius === undefined && explicitProofLevel(p.proof.proofLevel) === undefined ? " (déduit)" : "";
  const verifyVerdict = p.proof.verdict ?? (p.proof.passed ? "pass" : "defect");

  const blastUnprovenRaw = p.blastRadius === undefined ? "" : stripUnprovenPrefix(p.blastRadius.unproven);
  const blastUnproven = isNeutralUnproven(blastUnprovenRaw) ? "" : blastUnprovenRaw;
  const unprovenParts: Array<string> = [];
  const pushUnique = (value: string) => {
    if (value !== "" && !isNeutralUnproven(value) && !unprovenParts.includes(value)) unprovenParts.push(value);
  };
  pushUnique(blastUnproven);
  pushUnique(verifyUnproven);
  const ids = p.proof.unprovenIds ?? [];
  for (const problem of p.proof.problems) pushUnique(problem);
  if (ids.length > 0) pushUnique(`AC non observés : ${ids.join(", ")}`);
  const fullUnproven =
    unprovenParts.length > 0
      ? unprovenParts.join(" ; ")
      : effectiveLevel < 4
        ? deducedUnproven(p.proof, effectiveLevel)
        : "";

  return {
    effectiveLevel,
    deduced,
    verifyVerdict,
    rawBefore: p.proof.before?.trim() ?? "",
    rawAfter,
    verifyDetail,
    fullUnproven,
  };
};

interface RunDetailsInput {
  readonly input: PrBodyInput;
  readonly fullProblem: string;
  readonly visibleProblem: Compacted;
  readonly fullSummary: string;
  readonly visibleSummary: Compacted;
  readonly fullFact: string;
  readonly visibleFact: Compacted;
  readonly proofView: ResolvedProofView;
  readonly visibleBefore: Compacted;
  readonly visibleAfter: Compacted;
  readonly visibleUnproven: Compacted;
  readonly open: ReadonlyArray<Tracked>;
  readonly resolved: ReadonlyArray<Tracked>;
  readonly nonBlocking: ReadonlyArray<Tracked>;
}

/** Section `<details>` unique : champs tronqués, artefacts (basenames seuls), review et guard. */
const buildRunDetails = (d: RunDetailsInput): string => {
  const detailParts: Array<string> = [];
  const detailTags: Array<string> = [];
  if (d.visibleProblem.truncated) {
    detailParts.push(`### Problème complet\n${d.fullProblem}`);
    detailTags.push("problème");
  }
  if (d.visibleSummary.truncated) {
    detailParts.push(`### Changement complet\n${d.fullSummary}`);
    detailTags.push("changement");
  }
  if (d.visibleFact.truncated) {
    detailParts.push(`### Fait unique complet\n${d.fullFact}`);
  }
  const { rawBefore, rawAfter, verifyDetail, fullUnproven } = d.proofView;
  const distinctDetail = verifyDetail !== "" && verifyDetail !== rawAfter;
  if (d.visibleBefore.truncated || d.visibleAfter.truncated || distinctDetail) {
    const verifyBlocks = [
      d.visibleBefore.truncated ? `**Avant :** ${rawBefore}` : "",
      d.visibleAfter.truncated ? (distinctDetail ? `**Après :** ${rawAfter}` : rawAfter) : "",
      distinctDetail ? verifyDetail : "",
    ].filter(Boolean);
    detailParts.push(`### Journal /verify\n${verifyBlocks.join("\n\n")}`);
    detailTags.push("verify");
  }
  if (d.visibleUnproven.truncated) {
    detailParts.push(`### Non prouvé complet\n${fullUnproven}`);
  }
  if (d.visibleFact.truncated || d.visibleUnproven.truncated) {
    detailTags.push("blast-radius");
  }
  if (d.input.proof.artifacts.length > 0) {
    detailParts.push(
      `### Artefacts (${d.input.proof.artifacts.length})\n${d.input.proof.artifacts.map((a) => `- \`${basename(a)}\``).join("\n")}`,
    );
    detailTags.push(`${d.input.proof.artifacts.length} artefact(s)`);
  }
  if (d.input.ledger.length > 0) {
    const foldedFindings = [...d.resolved, ...d.nonBlocking];
    const header = `### Review agentique (${d.input.rounds} tour(s))\nBlockers résolus : ${d.resolved.length} · ouverts : ${d.open.length}`;
    detailParts.push(
      foldedFindings.length > 0 ? `${header}\n${foldedFindings.map(formatFindingLine).join("\n")}` : header,
    );
    detailTags.push(`review (${d.input.rounds} tour(s))`);
  }
  const guardSection = guardOverrideSection(d.input);
  if (guardSection !== "") {
    detailParts.push(guardSection);
    const guardCount = d.input.guardOverride?.files.length ?? 0;
    detailTags.push(guardCount > 0 ? `levée de guard : ${guardCount} fichier(s)` : "levée de guard");
  }
  if (detailParts.length === 0) return "";
  const summary = detailTags.length > 0 ? `Détails du run (${detailTags.join(" · ")})` : "Détails du run";
  return `<details><summary>${summary}</summary>\n\n${detailParts.join("\n\n")}\n</details>`;
};

export const prBody = (p: PrBodyInput): string => {
  const open = openBlockers(p.ledger);
  const resolved = resolvedBlockers(p.ledger);
  const nonBlocking = p.ledger.filter((f) => f.severity !== "blocker");
  const risk = p.risk ?? "unknown";
  const proofView = resolveProofView(p);

  const fullProblem = p.problem?.trim() ?? "";
  const visibleProblem = compactOptional(fullProblem, PROBLEM_MAX_CHARS);
  const fullSummary = p.summary.trim();
  const visibleSummary = compactBlock(fullSummary, SUMMARY_MAX_LINES, SUMMARY_MAX_CHARS);
  const fullFact = p.blastRadius?.fact.trim() ?? "";
  const visibleFact = compactOptional(fullFact, FACT_MAX_CHARS);
  const visibleBefore = compactOptional(proofView.rawBefore, BEFORE_MAX_CHARS);
  const visibleAfter = compactOptional(proofView.rawAfter, AFTER_MAX_CHARS);
  const visibleUnproven = compactOptional(proofView.fullUnproven, UNPROVEN_MAX_CHARS);

  const riskProofLines = [
    `- **Risque :** **${risk}** — \`just risk <base>\` : ${RISK_DOORS[risk]}.`,
    visibleFact.text === "" ? "" : `- **Fait unique :** ${visibleFact.text}`,
    `- **Niveau de preuve : ${proofView.effectiveLevel}/5** — ${PROOF_LEVELS[proofView.effectiveLevel]}${proofView.deduced} · \`/verify\` \`${proofView.verifyVerdict}\` (\`${p.proof.sha.slice(0, 8)}\`)`,
    visibleBefore.text === "" ? "" : `- **Avant :** ${visibleBefore.text}`,
    visibleAfter.text === "" ? "" : `- **Après :** ${visibleAfter.text}`,
    visibleUnproven.text === "" ? "" : `- **Non prouvé :** ${visibleUnproven.text}`,
  ].filter(Boolean);

  const detailsSection = buildRunDetails({
    input: p,
    fullProblem,
    visibleProblem,
    fullSummary,
    visibleSummary,
    fullFact,
    visibleFact,
    proofView,
    visibleBefore,
    visibleAfter,
    visibleUnproven,
    open,
    resolved,
    nonBlocking,
  });

  const watch = p.draftReasons ?? [];
  const ticketTarget = p.ticketUrl ?? `\`${p.ticket}\``;
  const closes = closingLine(p);
  const captures = p.captures ?? [];
  const capturesSection =
    captures.length === 0
      ? ""
      : `## Captures\n${captures.map((capture) => `![${capture.caption}](./${basename(capture.path)})`).join("\n")}`;
  const attribution = modelAttribution(p.models);
  const footer = [`${p.runRef} · \`ticket-to-pr\``, attribution ?? ""].filter(Boolean).join("\n");

  return redactSecrets(
    [
      watch.length === 0 ? "" : `## À regarder\n${watch.map((reason) => `- ${reason}`).join("\n")}`,
      visibleProblem.text === "" ? "" : `## Problème\n${visibleProblem.text}`,
      `Ticket : ${ticketTarget}${closes}`,
      visibleSummary.text === "" ? "" : `## Changement\n${visibleSummary.text}`,
      `## Risque & Preuves\n${riskProofLines.join("\n")}`,
      capturesSection,
      open.length === 0 ? "" : `## Blockers ouverts (${open.length})\n${open.map(formatFindingLine).join("\n")}`,
      detailsSection,
      footer,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
};

// ── Forges : GitHub (`gh`) et GitLab (`glab`, gitlab.com ou auto-hébergé) ─────────
// Seules deux opérations dépendent de la forge : ouvrir la PR/MR, lister les PR/MR mergées.
// GitLab auto-hébergé : hôte contenant « gitlab », sinon le déclarer dans GITLAB_HOSTS (séparés par
// des espaces ou des virgules). `glab` doit être authentifié sur cet hôte.

export type Forge =
  | { readonly kind: "github"; readonly slug: string }
  | { readonly kind: "gitlab"; readonly host: string; readonly path: string };

/** Forge d'un remote (https://hôte/chemin.git ou git@hôte:chemin.git), ou undefined. `env` porte `GITLAB_HOSTS`. */
export const forgeOf = (
  remote: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Forge | undefined => {
  const parsed = parseRemote(remote);
  if (parsed === undefined) return undefined;
  const { host, path } = parsed;
  if (host === "github.com") return { kind: "github", slug: path };
  if (isGitlabHost(host, env)) return { kind: "gitlab", host, path };
  return undefined;
};

export const githubSlug = (remote: string): string | undefined => {
  const f = forgeOf(remote);
  return f?.kind === "github" ? f.slug : undefined;
};

/** URL http(s) valide et nettoyée, ou `undefined` (pour déclarer un sujet de run). */
export const webUrl = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!/^https?:\/\//.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? trimmed : undefined;
  } catch {
    return undefined;
  }
};

const unsupported = (remote: string) =>
  new Error(`forge non reconnue (${remote || "aucun remote"}) : GitHub (gh) ou GitLab (glab) ; GitLab auto-hébergé sans « gitlab » dans l'hôte → GITLAB_HOSTS`);
const forgeOrFail = (remote: string): Forge => forgeOf(remote) ?? (() => { throw unsupported(remote); })();

/** `glab api` sur l'hôte du projet ; rend le JSON décodé. */
const glabApi = async (host: string, endpoint: string, fields: Record<string, string> = {}, method = "GET"): Promise<any> => {
  const args = ["api", endpoint, "--method", method, ...Object.entries(fields).flatMap(([k, v]) => ["-f", `${k}=${v}`])];
  return JSON.parse(await sh("glab", args, { cwd: KIT_ROOT, env: { GITLAB_HOST: host }, timeoutMs: 120_000 }));
};
const project = (path: string) => `projects/${encodeURIComponent(path)}`;

/** Options de création : brouillon (GitHub `--draft`, GitLab `Draft:`), labels à poser après coup. */
export interface PullRequestOptions {
  readonly draft?: boolean;
  readonly labels?: ReadonlyArray<string>;
  /** Captures `shots` : `pr-attach` les joint à la PR GitHub ou les téléverse sur GitLab (AC-8). */
  readonly shots?: { readonly publish: ShotsPublish; readonly captures: ReadonlyArray<ShotCapture> };
}

const capturesToPublish = (options: PullRequestOptions): ReadonlyArray<ShotCapture> =>
  options.shots?.publish === "pr-attach" ? options.shots.captures : [];

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Remplace chaque image de capture par un texte explicite : jamais de lien mort dans la PR (AC-8). */
export const captureTextFallback = (
  body: string,
  captures: ReadonlyArray<ShotCapture>,
  uploaded: ReadonlyMap<string, string> = new Map(),
): string => {
  let out = body;
  for (const capture of captures) {
    const file = basename(capture.path);
    const link = uploaded.get(capture.path);
    const replacement =
      link === undefined
        ? `- ${capture.caption} — capture non publiée (échec d'attachement de la forge) : \`./${file}\``
        : `![${capture.caption}](${link})`;
    out = out.replace(new RegExp(`^!\\[${escapeRegExp(capture.caption)}\\]\\(\\.\\/${escapeRegExp(file)}\\)$`, "m"), replacement);
  }
  return out;
};

/** Téléverse un fichier sur GitLab (`projects/:id/uploads`) ; `undefined` si l'upload échoue. */
const glabUpload = async (host: string, path: string, file: string): Promise<string | undefined> => {
  const result = await exec("glab", ["api", `${project(path)}/uploads`, "--method", "POST", "-F", `file=@${file}`], {
    cwd: KIT_ROOT,
    env: { GITLAB_HOST: host },
    timeoutMs: 120_000,
  });
  if (result.code !== 0) return undefined;
  const line = result.stdout
    .split("\n")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("{"))
    .pop();
  if (line === undefined) return undefined;
  try {
    const parsed = JSON.parse(line) as { url?: unknown };
    return typeof parsed.url === "string" && parsed.url !== "" ? parsed.url : undefined;
  } catch {
    return undefined;
  }
};

const draftMrTitle = (title: string): string => (/^draft:\s*/i.test(title) ? title : `Draft: ${title}`);

/** Une PR existante repasse en brouillon (rejeu) ; déjà brouillon, ne fait rien. */
const ensureDraftGithubPullRequest = async (url: string, cwd: string): Promise<void> => {
  const view = await exec("gh", ["pr", "view", url, "--json", "isDraft", "--jq", ".isDraft"], { cwd, timeoutMs: 60_000 });
  if (view.code !== 0) throw new Error(`gh pr view ${url} --json isDraft → ${view.code}\n${tail(view.stderr, 2_000)}`);
  if (view.stdout.trim() === "true") return;
  await sh("gh", ["pr", "ready", "--undo", url], { cwd, timeoutMs: 60_000 });
};

/** Pose les labels sur la PR/MR créée ou retrouvée ; sans label, ne fait rien. */
const addPullRequestLabels = async (
  forge: Forge,
  cwd: string,
  target: { readonly url?: string; readonly iid?: unknown },
  labels: ReadonlyArray<string>,
): Promise<void> => {
  if (labels.length === 0) return;
  if (forge.kind === "gitlab") {
    if (target.iid === undefined) throw new Error("MR GitLab sans iid : label non posé (relancer pour retrouver la MR)");
    await glabApi(forge.host, `${project(forge.path)}/merge_requests/${String(target.iid)}`, { add_labels: labels.join(",") }, "PUT");
    return;
  }
  if (target.url === undefined) throw new Error("PR GitHub sans URL : label non posé");
  await sh("gh", ["pr", "edit", target.url, ...labels.flatMap((label) => ["--add-label", label])], { cwd, timeoutMs: 60_000 });
};

/** Push + PR (GitHub) ou MR (GitLab), idempotent : une PR/MR ouverte pour la branche est réutilisée
 *  (et repasse en brouillon si demandé). Rend l'URL. */
export const openPullRequest = async (
  r: Resolved,
  wt: Worktree,
  title: string,
  body: string,
  options: PullRequestOptions = {},
): Promise<string> => {
  const forge = forgeOrFail(r.remote);
  const labels = options.labels ?? [];
  // AC-4 : tout texte publié passe le filtre anti-secrets (le corps est aussi filtré par `prBody`).
  const safeTitle = redactSecrets(title);
  const safeBody = redactSecrets(body);
  const captures = capturesToPublish(options);
  // Cage : le commit vient du bundle importé (refs/agent-kit/…), jamais d'un arbre de l'agent.
  await sh(
    "git",
    hostGitArgs(
      wt,
      wt.headRef === undefined
        ? ["push", "--quiet", "-u", "origin", wt.branch]
        : ["push", "--quiet", "origin", `${wt.headRef}:refs/heads/${wt.branch}`],
    ),
    { cwd: wt.path, timeoutMs: 120_000 },
  );
  if (forge.kind === "gitlab") {
    // GitLab n'attache pas les fichiers à la création : uploader PUIS insérer le lien Markdown.
    // Un upload en échec ne bloque pas la MR : la capture devient un texte explicite (AC-8).
    let description = safeBody;
    if (captures.length > 0) {
      const uploaded = new Map<string, string>();
      for (const capture of captures) {
        const url = await glabUpload(forge.host, forge.path, capture.path);
        if (url !== undefined) uploaded.set(capture.path, url);
      }
      description = redactSecrets(captureTextFallback(safeBody, captures, uploaded));
    }
    const open: Array<any> = await glabApi(forge.host, `${project(forge.path)}/merge_requests?state=opened&source_branch=${encodeURIComponent(wt.branch)}`);
    if (open.length > 0) {
      const fields: Record<string, string> = {};
      if (options.draft === true && open[0].draft !== true) fields.title = draftMrTitle(safeTitle);
      if (labels.length > 0) fields.add_labels = labels.join(",");
      if (captures.length > 0) fields.description = description;
      if (Object.keys(fields).length > 0) {
        await glabApi(forge.host, `${project(forge.path)}/merge_requests/${String(open[0].iid)}`, fields, "PUT");
      }
      return String(open[0].web_url);
    }
    const mr = await glabApi(forge.host, `${project(forge.path)}/merge_requests`, { source_branch: wt.branch, target_branch: r.base, title: options.draft === true ? draftMrTitle(safeTitle) : safeTitle, description, remove_source_branch: "true", squash: "true" }, "POST");
    await addPullRequestLabels(forge, wt.path, { iid: mr.iid }, labels);
    return String(mr.web_url);
  }
  const existing = await exec("gh", ["pr", "view", wt.branch, "--json", "url", "--jq", ".url"], { cwd: wt.path });
  if (existing.code === 0 && existing.stdout.trim() !== "") {
    const url = existing.stdout.trim();
    if (options.draft === true) await ensureDraftGithubPullRequest(url, wt.path);
    await addPullRequestLabels(forge, wt.path, { url }, labels);
    return url;
  }
  const bodyFile = join(wt.artifacts, "pr-body.md");
  writeFileSync(bodyFile, safeBody);
  const args = ["pr", "create", "--base", r.base, "--head", wt.branch, "--title", safeTitle, "--body-file", bodyFile];
  if (options.draft === true) args.push("--draft");
  for (const capture of captures) args.push("--attach", `${capture.path}#${capture.caption}`);
  const created = await exec("gh", args, { cwd: wt.path, timeoutMs: 180_000 });
  if (created.code !== 0) {
    // `gh pr create` peut sortir non-0 après avoir créé la PR (pièce jointe refusée) : on retrouve
    // l'URL puis on réécrit un corps sans lien mort, sans jamais bloquer l'ouverture (AC-8).
    const view = await exec("gh", ["pr", "view", wt.branch, "--json", "url", "--jq", ".url"], { cwd: wt.path });
    const url = view.code === 0 ? view.stdout.trim() : "";
    if (url === "") throw new Error(`gh pr create → code ${created.code}\n${tail(created.stderr, 2_000)}`);
    const fallbackFile = join(wt.artifacts, "pr-body-fallback.md");
    writeFileSync(fallbackFile, redactSecrets(captureTextFallback(safeBody, captures)));
    await exec("gh", ["pr", "edit", url, "--body-file", fallbackFile], { cwd: wt.path, timeoutMs: 60_000 });
    await addPullRequestLabels(forge, wt.path, { url }, labels);
    return url;
  }
  const url = created.stdout.trim();
  await addPullRequestLabels(forge, wt.path, { url }, labels);
  return url;
};

const clip = (text: unknown, max = 600) => tail(String(text ?? ""), max);

/**
 * PR/MR mergées depuis `since`, même forme pour les deux forges : reviews, commentaires et
 * commentaires inline (tronqués), plus corps, branche de tête, SHA de merge et fichiers —
 * la matière des outcomes post-merge (#311). Fichiers et SHA sont best-effort par PR.
 */
export const mergedPullRequests = async (remote: string, since: string): Promise<Array<Record<string, unknown>>> => {
  const forge = forgeOrFail(remote);
  if (forge.kind === "gitlab") {
    const mrs: Array<any> = await glabApi(forge.host, `${project(forge.path)}/merge_requests?state=merged&updated_after=${encodeURIComponent(since)}&per_page=50`);
    const out: Array<Record<string, unknown>> = [];
    for (const mr of mrs.filter((m) => String(m.merged_at ?? "") >= since)) {
      const notes: Array<any> = (await glabApi(forge.host, `${project(forge.path)}/merge_requests/${mr.iid}/notes?per_page=100`)).filter((n: any) => !n.system);
      let files: Array<string> = [];
      try {
        const diffs: unknown = await glabApi(forge.host, `${project(forge.path)}/merge_requests/${mr.iid}/diffs?per_page=100`);
        if (Array.isArray(diffs)) {
          files = diffs
            .map((d: any) => String(d?.new_path ?? d?.old_path ?? d?.path ?? ""))
            .filter((path: string) => path !== "");
        }
      } catch {
        files = [];
      }
      const mergeSha = typeof mr.merge_commit_sha === "string" && mr.merge_commit_sha !== "" ? mr.merge_commit_sha : typeof mr.squash_commit_sha === "string" && mr.squash_commit_sha !== "" ? mr.squash_commit_sha : undefined;
      out.push({
        number: mr.iid,
        title: mr.title,
        url: mr.web_url,
        mergedAt: mr.merged_at,
        body: typeof mr.description === "string" ? mr.description : "",
        headRefName: typeof mr.source_branch === "string" ? mr.source_branch : "",
        ...(mergeSha === undefined ? {} : { mergeCommitSha: mergeSha }),
        files,
        reviews: [],
        comments: notes.filter((n) => !n.position).map((n) => ({ author: n.author?.username, body: clip(n.body) })),
        inlineComments: notes.filter((n) => n.position).map((n) => ({ path: n.position.new_path, line: n.position.new_line, author: n.author?.username, body: clip(n.body) })),
      });
    }
    return out;
  }
  const slug = forge.slug;
  const opts = { cwd: KIT_ROOT, timeoutMs: 120_000 };
  const fields = "number,title,url,mergedAt,reviews,comments,body,headRefName,closingIssuesReferences";
  const prs: Array<any> = JSON.parse(await sh("gh", ["pr", "list", "--repo", slug, "--state", "merged", "--search", `merged:>=${since.slice(0, 10)}`, "--limit", "50", "--json", fields], opts));
  for (const pr of prs) {
    const inline = await exec("gh", ["api", `repos/${slug}/pulls/${pr.number}/comments?per_page=100`], opts);
    pr.inlineComments = inline.code === 0 ? JSON.parse(inline.stdout).map((c: any) => ({ path: c.path, line: c.line, author: c.user?.login, body: clip(c.body) })) : [];
    const filesResult = await exec("gh", ["api", `repos/${slug}/pulls/${pr.number}/files?per_page=100`], opts);
    pr.files =
      filesResult.code === 0
        ? (JSON.parse(filesResult.stdout) as Array<any>)
            .map((f: any) => String(f?.filename ?? f?.path ?? ""))
            .filter((path: string) => path !== "")
        : [];
    const mergeResult = await exec("gh", ["api", `repos/${slug}/pulls/${pr.number}`], opts);
    if (mergeResult.code === 0) {
      try {
        const detail = JSON.parse(mergeResult.stdout) as { merge_commit_sha?: unknown };
        if (typeof detail?.merge_commit_sha === "string" && detail.merge_commit_sha !== "") pr.mergeCommitSha = detail.merge_commit_sha;
      } catch {
        // Réponse non-objet (fake, forge partielle) : le SHA reste inconnu, les autres liens priment.
      }
    }
    pr.reviews = (pr.reviews ?? []).map((v: any) => ({ state: v.state, author: v.author?.login, body: clip(v.body) }));
    pr.comments = (pr.comments ?? []).map((c: any) => ({ author: c.author?.login, body: clip(c.body) }));
  }
  return prs;
};

/** Issues `bug` de la forge (GitHub par label, GitLab par label), best-effort chez l'appelant. */
const bugIssuesOf = async (remote: string): Promise<ReadonlyArray<OutcomeBugIssue>> => {
  const forge = forgeOrFail(remote);
  if (forge.kind === "gitlab") {
    const raw: unknown = await glabApi(forge.host, `${project(forge.path)}/issues?state=all&labels=bug&per_page=50`);
    if (!Array.isArray(raw)) return [];
    return raw.map((issue: any) => ({
      number: String(issue.iid ?? ""),
      title: String(issue.title ?? ""),
      ...(typeof issue.web_url === "string" && issue.web_url !== "" ? { url: issue.web_url } : {}),
      ...(typeof issue.created_at === "string" ? { createdAt: issue.created_at } : {}),
      ...(typeof issue.description === "string" ? { body: issue.description } : {}),
      labels: Array.isArray(issue.labels) ? issue.labels.map((label: unknown) => String(label)) : ["bug"],
    })).filter((issue: OutcomeBugIssue) => issue.number !== "");
  }
  const opts = { cwd: KIT_ROOT, timeoutMs: 120_000 };
  const raw: Array<any> = JSON.parse(
    await sh("gh", ["issue", "list", "--repo", forge.slug, "--label", "bug", "--state", "all", "--limit", "50", "--json", "number,title,url,createdAt,body,labels"], opts),
  );
  return raw.map((issue: any) => ({
    number: String(issue.number ?? ""),
    title: String(issue.title ?? ""),
    ...(typeof issue.url === "string" && issue.url !== "" ? { url: issue.url } : {}),
    ...(typeof issue.createdAt === "string" ? { createdAt: issue.createdAt } : {}),
    ...(typeof issue.body === "string" ? { body: issue.body } : {}),
    labels: Array.isArray(issue.labels)
      ? issue.labels.map((label: any) => String(typeof label === "string" ? label : (label?.name ?? "")).trim()).filter((label: string) => label !== "")
      : ["bug"],
  })).filter((issue: OutcomeBugIssue) => issue.number !== "");
};

/** Commits de la semaine dans le clone local ; fichiers lus seulement pour les candidats revert/fix. */
const outcomeCommitsOf = async (repoPath: string, since: string, until: string): Promise<ReadonlyArray<OutcomeCommit>> => {
  const raw = await sh("git", ["log", `--since=${since}`, `--until=${until}`, "--format=%H%x1f%s%x1f%cI%x1f%b%x1e"], {
    cwd: repoPath,
    timeoutMs: 60_000,
  });
  const commits: Array<OutcomeCommit> = [];
  for (const chunk of raw.split("\x1e")) {
    const text = chunk.replace(/^\r?\n+/, "").trimEnd();
    if (text.trim() === "") continue;
    const [sha = "", subject = "", at = "", ...rest] = text.split("\x1f");
    if (sha.trim() === "" || Number.isNaN(Date.parse(at))) continue;
    commits.push({ sha: sha.trim(), subject: subject.trim(), body: rest.join("\x1f").trim(), at, files: [] });
  }
  const out: Array<OutcomeCommit> = [];
  for (const commit of commits) {
    if (!REVERT_SUBJECT.test(commit.subject) && !FIX_SUBJECT.test(commit.subject)) {
      out.push(commit);
      continue;
    }
    const shown = await exec("git", ["show", "--pretty=format:", "--name-only", commit.sha], { cwd: repoPath, timeoutMs: 60_000 });
    const files = shown.code === 0 ? shown.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "") : [];
    out.push({ ...commit, files });
  }
  return out;
};

/** Contexte d'origine d'une PR mergée : risque/preuve du corps, `bugClass` du run lié par `Closes`. */
const prOutcomeContext = (repo: string, pr: Record<string, unknown>, recorded: ReadonlyArray<RecordedReview>): OutcomePrContext => {
  const body = typeof pr.body === "string" ? pr.body : "";
  const proof = parsePrProofFacts(body);
  const closes = new Set<string>(closingIssueNumbers(body));
  if (Array.isArray(pr.closingIssuesReferences)) {
    for (const ref of pr.closingIssuesReferences as Array<any>) {
      const num = ref?.number;
      if (typeof num === "number" || (typeof num === "string" && num !== "")) closes.add(String(num));
    }
  }
  const bugClasses = [
    ...new Set(
      recorded
        .filter((record) => record.repo === repo && closes.has(/^#?(\d+)$/.exec(record.ticket.trim())?.[1] ?? ""))
        .flatMap((record) => record.findings.map((finding) => finding.bugClass)),
    ),
  ].sort(compareText);
  const headRef = typeof pr.headRefName === "string" ? pr.headRefName : "";
  return {
    repo,
    number: String(pr.number ?? ""),
    title: String(pr.title ?? ""),
    ...(typeof pr.url === "string" && pr.url !== "" ? { url: pr.url } : {}),
    ...(typeof pr.mergedAt === "string" && pr.mergedAt !== "" ? { mergedAt: pr.mergedAt } : {}),
    files: Array.isArray(pr.files) ? (pr.files as Array<unknown>).map(String).filter((file) => file !== "") : [],
    ...proof,
    bugClasses,
    agent: headRef.startsWith("agent/") || body.includes("`ticket-to-pr`"),
    ...(typeof pr.mergeCommitSha === "string" && pr.mergeCommitSha !== "" ? { mergeCommitSha: pr.mergeCommitSha } : {}),
  };
};

/** PR/MR ouverte dont la branche commence par `agent/` : elle retient une place de WIP. */
export interface AgentPr {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly isDraft: boolean;
  /** SHA de tête (GitHub `headRefOid`, GitLab `sha`) : la clé de dédoublonnage est (PR, SHA). */
  readonly headSha: string;
  /** Corps brut, pour la section `## À regarder` (`harness/notify.ts`). */
  readonly body: string;
  /** Branche de tête (`headRefName` / `source_branch`). */
  readonly headRef: string;
}

/** PR/MR `agent/` ouvertes, avec le détail utile aux notifications ; `openAgentPrs` en est le compte. */
export const listOpenAgentPrs = async (repo: string, remote: string): Promise<Array<AgentPr>> => {
  const forge = forgeOf(remote);
  if (forge?.kind === "github") {
    const raw: Array<Record<string, unknown>> = JSON.parse(
      await sh(
        "gh",
        ["pr", "list", "--repo", forge.slug, "--state", "open", "--limit", "100", "--json", "number,title,url,isDraft,headRefName,headRefOid,body"],
        { cwd: repo, timeoutMs: 60_000 },
      ),
    );
    return raw
      .filter((pr) => String(pr.headRefName ?? "").startsWith("agent/"))
      .map((pr) => ({
        number: Number(pr.number),
        title: String(pr.title ?? ""),
        url: String(pr.url ?? ""),
        isDraft: pr.isDraft === true,
        headSha: String(pr.headRefOid ?? ""),
        body: String(pr.body ?? ""),
        headRef: String(pr.headRefName ?? ""),
      }));
  }
  if (forge?.kind === "gitlab") {
    const raw: Array<Record<string, unknown>> = await glabApi(
      forge.host,
      `${project(forge.path)}/merge_requests?state=opened&per_page=100`,
    );
    return raw
      .filter((mr) => String(mr.source_branch ?? "").startsWith("agent/"))
      .map((mr) => {
        const title = String((mr as { title?: unknown }).title ?? "");
        const draft =
          (mr as { draft?: unknown }).draft === true ||
          (mr as { work_in_progress?: unknown }).work_in_progress === true ||
          /^\s*draft:/i.test(title);
        const diffRefs = (mr as { diff_refs?: { head_sha?: unknown } }).diff_refs;
        return {
          number: Number((mr as { iid?: unknown }).iid),
          title,
          url: String((mr as { web_url?: unknown }).web_url ?? ""),
          isDraft: draft,
          headSha: String((mr as { sha?: unknown }).sha ?? diffRefs?.head_sha ?? ""),
          body: String((mr as { description?: unknown }).description ?? ""),
          headRef: String(mr.source_branch ?? ""),
        };
      });
  }
  return [];
};

/** PR/MR ouvertes dont la branche commence par `agent/` : elles comptent dans le WIP du dispatch. */
export const openAgentPrs = async (repo: string, remote: string): Promise<number> =>
  (await listOpenAgentPrs(repo, remote)).length;

// ── weekly-retro ──────────────────────────────────────────────────────────────

/**
 * Compteurs de corrections d'un run `ticket-to-pr`, nommés comme les métriques du banc (#71) :
 * chaque étape `gate-fix/*`, `mutate-fix/*`, `verify-fix/*`, `review-fix/*` réellement exécutée
 * incrémente le sien. Zéro est une mesure (« aucune correction ») ; absent ne l'est pas (run legacy).
 */
export const RETRY_KEYS = ["gate_fixes", "mutate_fixes", "verify_retries", "review_fixes"] as const;
export type RetryKey = (typeof RETRY_KEYS)[number];
export type RetryCounts = Readonly<Record<RetryKey, number>>;
export const zeroRetries: RetryCounts = { gate_fixes: 0, mutate_fixes: 0, verify_retries: 0, review_fixes: 0 };

const RETRY_PREFIXES: ReadonlyArray<readonly [string, RetryKey]> = [
  ["gate-fix/", "gate_fixes"],
  ["mutate-fix/", "mutate_fixes"],
  ["verify-fix/", "verify_retries"],
  ["review-fix/", "review_fixes"],
];

/** Compteur visé par une étape de correction (`gate-fix/…`), ou `undefined` pour une étape ordinaire. */
export const retryKind = (stepName: string): RetryKey | undefined =>
  RETRY_PREFIXES.find(([prefix]) => stepName.startsWith(prefix))?.[1];

/** Incrémente le compteur de l'étape de correction exécutée ; toute autre étape rend les compteurs inchangés. */
export const countRetry = (counts: RetryCounts, stepName: string): RetryCounts => {
  const kind = retryKind(stepName);
  if (kind === undefined) return counts;
  const next: Record<RetryKey, number> = { ...counts };
  next[kind] += 1;
  return next;
};

export interface RecordedReview {
  readonly repo: string;
  readonly ticket: string;
  readonly finishedAt: string;
  readonly rounds: number;
  readonly findings: ReadonlyArray<Tracked>;
  /** Modèles configurés par rôle au moment du run ; absents des runs journalisés avant #98. */
  readonly modelByRole?: Partial<Record<RunModelRole, ModelSpec>>;
  /** Corrections réellement exécutées ; absent (non mesuré) pour les runs journalisés avant #98. */
  readonly retries?: RetryCounts;
}
export interface RetroFacts {
  readonly since: string;
  readonly dir: string;
  readonly file: string;
  readonly prs: number;
  readonly findings: number;
  readonly skipped: ReadonlyArray<string>;
  /** Outcomes post-merge observés dans la semaine (`outcomes` de `facts.json`). */
  readonly outcomes: OutcomeFacts;
}

// ── Outcomes post-merge (#311) ─────────────────────────────────────────────────
// Boucle externe sur les PR mergées : revert, fix-forward et issue `bug` qui surviennent
// après le merge disent si `risk: low` et la review attrapent ce qui casse. Les événements
// comptés sont ceux de la semaine de rétro ; leurs PR d'origine sont cherchées jusqu'à
// `OUTCOME_WINDOW_DAYS` avant la semaine (un fix peut atterrir cette semaine pour une PR
// mergée il y a trois semaines). Aucun outcome ne s'attribue sans preuve de lien.

/** Fenêtre (jours) pendant laquelle un `fix(…)` compte comme fix-forward d'une PR mergée. */
export const OUTCOME_WINDOW_DAYS = 30;

export const OUTCOME_KINDS = ["revert", "fix-forward", "bug-issue"] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

/** PR mergée candidate comme origine d'outcome, avec les faits enregistrés au moment de la PR. */
export interface OutcomePrContext {
  readonly repo: string;
  readonly number: string;
  readonly title: string;
  readonly url?: string;
  readonly mergedAt?: string;
  readonly files: ReadonlyArray<string>;
  /** Rayon `risk.mjs` enregistré dans le corps de la PR ; absent = `unknown` sur l'outcome. */
  readonly risk?: BlastRisk;
  /** Niveau de preuve enregistré dans le corps de la PR. */
  readonly proofLevel?: ProofLevel;
  /** `bugClass` des findings de review du run à l'origine de la PR. */
  readonly bugClasses?: ReadonlyArray<string>;
  /** PR agent (branche `agent/…` ou corps produit par le harness) ; `false` = jamais origine. */
  readonly agent?: boolean;
  readonly mergeCommitSha?: string;
}

export interface OutcomeCommit {
  readonly sha: string;
  readonly subject: string;
  readonly body?: string;
  readonly at: string;
  readonly files: ReadonlyArray<string>;
}

export interface OutcomeBugIssue {
  readonly number: string;
  readonly title: string;
  readonly url?: string;
  /** Date de création (ISO) ; `at` est l'alias lu par le builder pour les fixtures. */
  readonly at?: string;
  readonly createdAt?: string;
  readonly body?: string;
  /** Absent = déjà filtré par l'appelant (label `bug` de la forge) ; présent = vérifié ici. */
  readonly labels?: ReadonlyArray<string>;
}

export interface Outcome {
  readonly kind: OutcomeKind;
  readonly repo: string;
  /** SHA du commit, ou `#N` de l'issue `bug`. */
  readonly id: string;
  readonly subject: string;
  readonly at: string;
  /** PR d'origine (`#N`), absente si le lien n'est pas prouvé. */
  readonly pr?: string;
  readonly prUrl?: string;
  /** Rayon de la PR d'origine ; `unknown` sans PR liée ou sans risque enregistré. */
  readonly risk: BlastRisk;
  readonly proofLevel?: ProofLevel;
  /** `bugClass` croisés avec les findings de la PR d'origine (jamais inventés). */
  readonly bugClasses: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
  readonly daysAfterMerge?: number;
}

export interface OutcomeKindCount {
  readonly count: number;
  /** Identifiants `<repo>:<id>` : le comptage s'explique par sa liste, jamais seul. */
  readonly ids: ReadonlyArray<string>;
}

export interface OutcomeFacts {
  readonly window_days: number;
  readonly total: number;
  readonly by_kind: Record<OutcomeKind, OutcomeKindCount>;
  readonly by_risk: Record<BlastRisk, number>;
  readonly unlinked: number;
  /** Tous les identifiants `<repo>:<id>`, dans l'ordre des outcomes. */
  readonly ids: ReadonlyArray<string>;
  readonly outcomes: ReadonlyArray<Outcome>;
  /** Sources illisibles (forge, git local) : la semaine reste comptée, le trou est nommé. */
  readonly skipped: ReadonlyArray<string>;
}

const REVERT_SUBJECT = /^Revert\s+"(.*)"\s*$/;
const FIX_SUBJECT = /^fix(?:\([A-Za-z0-9._/-]+\))?!?:\s+\S/;
const PR_REF = /(?:^|[\s(])#(\d+)\b|\/pull\/(\d+)\b|\bpull\/(\d+)\b/g;

/** Numéros de PR référencés dans un texte (`#N`, `pull/N`, URL `/pull/N`). */
const prRefsOf = (text: string): ReadonlySet<string> =>
  new Set([...text.matchAll(PR_REF)].flatMap((m) => [m[1], m[2], m[3]].filter((n): n is string => n !== undefined)));

const shaMatches = (a: string | undefined, b: string | undefined): boolean => {
  if (a === undefined || b === undefined || a === "" || b === "") return false;
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left === right || (Math.min(left.length, right.length) >= 7 && (left.startsWith(right) || right.startsWith(left)));
};

const normalizedTitle = (title: string): string => title.trim().replace(/\s+\(#\d+\)$/, "").replace(/\s+/g, " ");

const daysAfter = (from: string | undefined, to: string): number | undefined => {
  if (from === undefined) return undefined;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end)) return undefined;
  return Math.floor((end - start) / 86_400_000);
};

/** Risque et niveau de preuve enregistrés par `prBody` dans le corps de la PR à son ouverture. */
export const parsePrProofFacts = (body: string | undefined): { readonly risk?: BlastRisk; readonly proofLevel?: ProofLevel } => {
  const text = body ?? "";
  const risk = /\*\*Risque :\*\*\s*\*\*(low|medium|high|unknown)\*\*/.exec(text)?.[1] as BlastRisk | undefined;
  const level = /\*\*Niveau de preuve :\s*([1-5])\/5\*\*/.exec(text)?.[1];
  return {
    ...(risk === undefined ? {} : { risk }),
    ...(level === undefined ? {} : { proofLevel: Number(level) as ProofLevel }),
  };
};

/** Issues fermées par le corps de la PR (`Closes #N` ou URL `/issues/N`), sans inventer de lien. */
export const closingIssueNumbers = (body: string | undefined): ReadonlyArray<string> => [
  ...new Set(
    [...(body ?? "").matchAll(/\bCloses\s+(?:https?:\/\/\S+\/issues\/(\d+)|\s*#(\d+))/g)].flatMap((m) =>
      [m[1], m[2]].filter((n): n is string => n !== undefined),
    ),
  ),
];

const byRecentPr = (a: OutcomePrContext, b: OutcomePrContext): number => {
  const timeA = Date.parse(a.mergedAt ?? "");
  const timeB = Date.parse(b.mergedAt ?? "");
  const order = (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
  return order !== 0 ? order : Number(b.number) - Number(a.number);
};

interface OutcomeLinkInput {
  readonly repo: string;
  readonly kind: OutcomeKind;
  readonly id: string;
  readonly subject: string;
  readonly at: string;
  readonly files: ReadonlyArray<string>;
}

const linkedOutcome = (base: OutcomeLinkInput, pr: OutcomePrContext): Outcome => ({
  ...base,
  pr: `#${pr.number}`,
  ...(pr.url === undefined ? {} : { prUrl: pr.url }),
  risk: pr.risk ?? "unknown",
  ...(pr.proofLevel === undefined ? {} : { proofLevel: pr.proofLevel }),
  bugClasses: pr.bugClasses ?? [],
  ...(daysAfter(pr.mergedAt, base.at) === undefined ? {} : { daysAfterMerge: daysAfter(pr.mergedAt, base.at) }),
});

const unlinkedOutcome = (base: OutcomeLinkInput): Outcome => ({ ...base, risk: "unknown", bugClasses: [] });

/**
 * Outcomes d'un dépôt pour les événements de `[since, until]` : revert (`Revert "…"` de
 * `conventional.sh`, relié par SHA reverti, référence ou titre), fix-forward (`fix(…)` dans
 * les `windowDays` suivant le merge, touchant ses fichiers ou la référençant) et issue `bug`
 * référençant une PR agent. Le squash d'une PR n'est jamais son propre fix-forward.
 */
export const buildRepoOutcomes = (input: {
  readonly repo: string;
  readonly prs: ReadonlyArray<OutcomePrContext>;
  readonly commits: ReadonlyArray<OutcomeCommit>;
  readonly bugs: ReadonlyArray<OutcomeBugIssue>;
  readonly since: string;
  readonly until: string;
  readonly windowDays?: number;
}): ReadonlyArray<Outcome> => {
  const windowDays = input.windowDays ?? OUTCOME_WINDOW_DAYS;
  const since = Date.parse(input.since);
  const until = Date.parse(input.until);
  const inWeek = (at: string): boolean => {
    const time = Date.parse(at);
    return !Number.isNaN(time) && time >= since && time <= until;
  };
  const candidates = input.prs
    .filter((pr) => pr.agent !== false && (pr.repo === undefined || pr.repo === input.repo))
    .sort(byRecentPr);
  const mergedNotAfter = (pr: OutcomePrContext, at: string): boolean => {
    if (pr.mergedAt === undefined) return true;
    const merged = Date.parse(pr.mergedAt);
    return Number.isNaN(merged) || merged <= Date.parse(at);
  };
  const outcomes: Array<Outcome> = [];
  const seenCommits = new Set<string>();
  for (const commit of input.commits) {
    if (seenCommits.has(commit.sha) || !inWeek(commit.at)) continue;
    seenCommits.add(commit.sha);
    const base: OutcomeLinkInput = {
      repo: input.repo,
      kind: "revert",
      id: commit.sha,
      subject: commit.subject,
      at: commit.at,
      files: commit.files,
    };
    const revert = REVERT_SUBJECT.exec(commit.subject.trim());
    if (revert !== null) {
      const body = commit.body ?? "";
      const revertedSha = /this reverts commit ([0-9a-f]{7,40})/i.exec(body)?.[1];
      const bySha = candidates.find((pr) => mergedNotAfter(pr, commit.at) && shaMatches(pr.mergeCommitSha, revertedSha));
      const refs = prRefsOf(`${commit.subject} ${body}`);
      const byRef = candidates.find((pr) => mergedNotAfter(pr, commit.at) && refs.has(pr.number));
      const inner = normalizedTitle(revert[1] ?? "");
      const byTitle = candidates.find((pr) => mergedNotAfter(pr, commit.at) && normalizedTitle(pr.title) === inner);
      const pr = bySha ?? byRef ?? byTitle;
      outcomes.push(pr === undefined ? unlinkedOutcome(base) : linkedOutcome(base, pr));
      continue;
    }
    if (!FIX_SUBJECT.test(commit.subject.trim())) continue;
    const refs = prRefsOf(`${commit.subject} ${commit.body ?? ""}`);
    const pr = candidates.find((candidate) => {
      if (candidate.mergedAt === undefined || shaMatches(candidate.mergeCommitSha, commit.sha)) return false;
      const merged = Date.parse(candidate.mergedAt);
      const at = Date.parse(commit.at);
      if (Number.isNaN(merged) || at <= merged || (at - merged) / 86_400_000 > windowDays) return false;
      return refs.has(candidate.number) || candidate.files.some((file) => commit.files.includes(file));
    });
    // Un `fix` n'est un événement que s'il peut se rattacher à une PR mergée dans la fenêtre
    // (fichiers ou référence) : hors fenêtre ou sans PR concernée, ce n'est pas un outcome —
    // ni lié, ni « non lié ». Rattaché seulement à une PR non-agent, il compte non lié.
    // Le squash qui LAND une PR ne se rattache pas à elle-même (`at > mergedAt` faux à l'instant
    // du merge) ; s'il retouche une PR antérieure dans la fenêtre, il reste son fix-forward.
    const matchesAnyPr = input.prs.some((candidate) => {
      if (candidate.mergedAt === undefined || shaMatches(candidate.mergeCommitSha, commit.sha)) return false;
      const merged = Date.parse(candidate.mergedAt);
      const at = Date.parse(commit.at);
      if (Number.isNaN(merged) || at <= merged || (at - merged) / 86_400_000 > windowDays) return false;
      return refs.has(candidate.number) || candidate.files.some((file) => commit.files.includes(file));
    });
    if (pr === undefined && !matchesAnyPr) continue;
    outcomes.push(pr === undefined ? unlinkedOutcome({ ...base, kind: "fix-forward" }) : linkedOutcome({ ...base, kind: "fix-forward" }, pr));
  }
  const seenBugs = new Set<string>();
  for (const bug of input.bugs) {
    const at = bug.at ?? bug.createdAt ?? "";
    if (seenBugs.has(bug.number) || !inWeek(at)) continue;
    seenBugs.add(bug.number);
    if (bug.labels !== undefined && !bug.labels.some((label) => /(^|[:\s-])bug($|[:\s-])/i.test(label))) continue;
    const base: OutcomeLinkInput = { repo: input.repo, kind: "bug-issue", id: `#${bug.number}`, subject: bug.title, at, files: [] };
    const refs = prRefsOf(`${bug.title} ${bug.body ?? ""}`);
    const pr = candidates.find((candidate) => mergedNotAfter(candidate, at) && refs.has(candidate.number));
    outcomes.push(pr === undefined ? unlinkedOutcome(base) : linkedOutcome(base, pr));
  }
  return outcomes;
};

/** Agrège les outcomes de tous les dépôts : totaux explicites, identifiants toujours joints. */
export const summarizeOutcomes = (outcomes: ReadonlyArray<Outcome>, skipped: ReadonlyArray<string> = []): OutcomeFacts => {
  const kindOrder = (kind: OutcomeKind): number => OUTCOME_KINDS.indexOf(kind);
  const sorted = [...outcomes].sort(
    (a, b) =>
      compareText(a.repo, b.repo) ||
      compareText(a.at, b.at) ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      compareText(a.id, b.id),
  );
  const by_kind = Object.fromEntries(
    OUTCOME_KINDS.map((kind) => [kind, { count: 0, ids: [] as Array<string> }]),
  ) as Record<OutcomeKind, { count: number; ids: Array<string> }>;
  const by_risk: Record<BlastRisk, number> = { low: 0, medium: 0, high: 0, unknown: 0 };
  for (const outcome of sorted) {
    const bucket = by_kind[outcome.kind];
    bucket.count += 1;
    bucket.ids.push(`${outcome.repo}:${outcome.id}`);
    by_risk[outcome.risk] += 1;
  }
  return {
    window_days: OUTCOME_WINDOW_DAYS,
    total: sorted.length,
    by_kind,
    by_risk,
    unlinked: sorted.filter((outcome) => outcome.pr === undefined).length,
    ids: sorted.map((outcome) => `${outcome.repo}:${outcome.id}`),
    outcomes: sorted,
    skipped,
  };
};

export interface RetryStat {
  readonly median: number;
  readonly total: number;
}

/** Agrégat d'un couple `{rôle, provider/model}` sur les runs mesurés de la semaine. */
export interface RoleModelFacts {
  readonly role: RunModelRole;
  readonly provider: string;
  readonly model: string;
  readonly options?: NonNullable<ModelSpec["options"]>;
  readonly runs: number;
  readonly retries: Readonly<Record<RetryKey, RetryStat>>;
  readonly review_rounds: RetryStat;
}

export interface ModelFacts {
  /** Runs dont le modèle ou les compteurs manquent : jamais comptés comme zéro. */
  readonly unmeasured_runs: number;
  readonly by_role_model: ReadonlyArray<RoleModelFacts>;
}

type MeasuredReview = RecordedReview & {
  readonly retries: RetryCounts;
  readonly modelByRole: Partial<Record<RunModelRole, ModelSpec>>;
};

const isMeasured = (record: RecordedReview): record is MeasuredReview =>
  record.retries !== undefined && record.modelByRole !== undefined;

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const optionEntries = (options: ModelSpec["options"]): ReadonlyArray<readonly [string, string | boolean]> =>
  Object.entries(options ?? {}).sort(([a], [b]) => compareText(a, b));

const modelGroupKey = (role: RunModelRole, spec: ModelSpec): string =>
  [role, spec.provider, spec.model, JSON.stringify(optionEntries(spec.options))].join("\u0000");

const medianOf = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

const statOf = (values: ReadonlyArray<number>): RetryStat => ({
  median: medianOf(values),
  total: values.reduce((sum, value) => sum + value, 0),
});

/**
 * Agrège les runs mesurés par `{rôle, provider/model, options}` : nombre de runs, médiane et total
 * de chaque compteur de retries, et rounds de review. Un run legacy (champs absents) n'entre dans
 * aucun groupe et alimente `unmeasured_runs` : il ne compte jamais comme zéro.
 */
const modelFacts = (recorded: ReadonlyArray<RecordedReview>): ModelFacts => {
  const groups = new Map<string, { role: RunModelRole; spec: ModelSpec; records: Array<MeasuredReview> }>();
  let measured = 0;
  for (const record of recorded) {
    if (!isMeasured(record)) continue;
    measured++;
    for (const role of RUN_MODEL_ROLES) {
      const spec = record.modelByRole[role];
      if (spec === undefined) continue;
      const key = modelGroupKey(role, spec);
      const group = groups.get(key) ?? { role, spec, records: [] };
      group.records.push(record);
      groups.set(key, group);
    }
  }
  const roleOrder = (role: RunModelRole): number => RUN_MODEL_ROLES.indexOf(role);
  const by_role_model = [...groups.values()]
    .sort(
      (a, b) =>
        roleOrder(a.role) - roleOrder(b.role) ||
        compareText(a.spec.provider, b.spec.provider) ||
        compareText(a.spec.model, b.spec.model) ||
        compareText(JSON.stringify(optionEntries(a.spec.options)), JSON.stringify(optionEntries(b.spec.options))),
    )
    .map((group): RoleModelFacts => {
      const options = Object.fromEntries(optionEntries(group.spec.options));
      return {
        role: group.role,
        provider: group.spec.provider,
        model: group.spec.model,
        ...(Object.keys(options).length === 0 ? {} : { options }),
        runs: group.records.length,
        retries: Object.fromEntries(RETRY_KEYS.map((key) => [key, statOf(group.records.map((r) => r.retries[key]))])) as Record<RetryKey, RetryStat>,
        review_rounds: statOf(group.records.map((r) => r.rounds)),
      };
    });
  return { unmeasured_runs: recorded.length - measured, by_role_model };
};

/**
 * Faits de la semaine pour les projets `actif`, écrits sur disque (le brief de l'analyste reste
 * court). `outcomes` couvre les événements post-merge de la semaine ; leurs PR d'origine sont
 * cherchées depuis `since - OUTCOME_WINDOW_DAYS` pour attraper les fix-forwards d'une PR mergée
 * avant la semaine. Une source illisible (forge, git local) est nommée dans `outcomes.skipped`,
 * jamais convertie en zéro.
 */
export const collectRetroFacts = async (until: string, recorded: ReadonlyArray<RecordedReview>, home?: string): Promise<RetroFacts> => {
  const homeDir = agentHome(home);
  const since = new Date(Date.parse(until) - 7 * 86_400_000).toISOString();
  const outcomeSince = new Date(Date.parse(since) - OUTCOME_WINDOW_DAYS * 86_400_000).toISOString();
  const dir = join(stateDir(), "retro", until.slice(0, 10));
  const skipped: Array<string> = [];
  const outcomeSkipped: Array<string> = [];
  const repos: Array<unknown> = [];
  const allOutcomes: Array<Outcome> = [];
  let prs = 0;
  for (const project of readProjects(homeDir).filter((p) => p.status === "actif")) {
    let mergedWeek: Array<Record<string, unknown>>;
    try {
      mergedWeek = await mergedPullRequests(project.remote, since);
      prs += mergedWeek.length;
      repos.push({ name: project.name, path: project.path, prs: mergedWeek });
    } catch (error) {
      skipped.push(`${project.name} : ${clip((error as Error).message, 300)}`);
      continue;
    }
    try {
      let origin = mergedWeek;
      try {
        origin = await mergedPullRequests(project.remote, outcomeSince);
      } catch (error) {
        outcomeSkipped.push(`${project.name} : PR d'origine des outcomes illisibles (${clip((error as Error).message, 200)})`);
      }
      const byNumber = new Map<string, Record<string, unknown>>();
      for (const pr of origin) byNumber.set(String(pr.number ?? ""), pr);
      for (const pr of mergedWeek) byNumber.set(String(pr.number ?? ""), pr);
      const contexts = [...byNumber.values()]
        .filter((pr) => String(pr.number ?? "") !== "")
        .map((pr) => prOutcomeContext(project.name, pr, recorded));
      let bugs: ReadonlyArray<OutcomeBugIssue> = [];
      try {
        bugs = await bugIssuesOf(project.remote);
      } catch (error) {
        outcomeSkipped.push(`${project.name} : issues bug illisibles (${clip((error as Error).message, 200)})`);
      }
      let commits: ReadonlyArray<OutcomeCommit> = [];
      try {
        commits = await outcomeCommitsOf(project.path, since, until);
      } catch (error) {
        outcomeSkipped.push(`${project.name} : commits locaux illisibles (${clip((error as Error).message, 200)})`);
      }
      allOutcomes.push(
        ...buildRepoOutcomes({
          repo: project.name,
          prs: contexts,
          commits,
          bugs,
          since,
          until,
          windowDays: OUTCOME_WINDOW_DAYS,
        }),
      );
    } catch (error) {
      outcomeSkipped.push(`${project.name} : outcomes illisibles (${clip((error as Error).message, 200)})`);
    }
  }
  const findings = recorded.filter((r) => r.finishedAt >= since);
  const outcomes = summarizeOutcomes(allOutcomes, outcomeSkipped);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "facts.json");
  writeFileSync(file, JSON.stringify({ since, until, repos, findings, models: modelFacts(findings), outcomes }, null, 2));
  return { since, dir, file, prs, findings: findings.length, skipped, outcomes };
};

/** Empreinte (HEAD + status) du Home Repo, pour constater qu'un agent en lecture seule n'y a rien écrit. */
export const homeState = (home?: string): Promise<string> =>
  sh("bash", ["-c", "git rev-parse HEAD 2>/dev/null; git status --porcelain"], { cwd: agentHome(home) });

export interface Proposal {
  readonly id: string;
  readonly repo: string; // nom de la table ## Projets
  readonly target: "standards" | "lint" | "guard" | "verify" | "prune";
  readonly file: string;
  readonly change: string;
  readonly rationale: string;
  readonly evidence: ReadonlyArray<string>;
}

/** Titre du ticket de rétro, partagé par l'écriture et la commande manuelle. */
export const retroTicketTitle = (facts: RetroFacts): string =>
  `chore(harness): durcissements de la rétro du ${facts.since.slice(0, 10)}`;

export interface RetroDispatchPlan {
  readonly mode: "auto" | "manual";
  readonly path: string;
}

/**
 * Mode de dispatch d'un ticket de rétro : GitHub exige une issue créée par un humain (aucun run ne
 * part d'un fichier `.md`), `files` et `recipe` gardent le run automatique. Tout projet absent ou au
 * contrat illisible reste manuel : la rétro ne devine pas.
 */
export const retroDispatchPlan = (name: string, home?: string): RetroDispatchPlan => {
  const project = readProjects(home).find((p) => p.name === name);
  if (project === undefined) return { mode: "manual", path: name };
  const check = readCapabilities(project.path);
  if (!check.ok || check.capabilities === undefined) return { mode: "manual", path: project.path };
  return {
    mode: check.capabilities.tickets.kind === "github" ? "manual" : "auto",
    path: project.path,
  };
};

/** Ticket (format du template) regroupant les durcissements validés pour un dépôt. Rend son chemin. */
export const writeRetroTicket = (facts: RetroFacts, repo: string, proposals: ReadonlyArray<Proposal>): string => {
  const dir = join(facts.dir, "tickets");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${repo}.md`);
  writeFileSync(
    file,
    `# ${retroTicketTitle(facts)}

## Contexte
Durcissements validés par un humain en weekly-retro, à partir des retours de review de la semaine.

## Critères d'acceptation vérifiables
${proposals.map((p, i) => `- [ ] AC-${i + 1} (${p.id}, ${p.target}) : \`${p.file}\` — ${p.change}\n  Pourquoi : ${p.rationale} Preuves : ${p.evidence.join(", ")}`).join("\n")}

## Fichiers probables
${[...new Set(proposals.map((p) => p.file))].map((f) => `- \`${f}\``).join("\n")}

## Hors périmètre
- Toute correction du code existant que la nouvelle règle signalerait : tickets séparés.

## Preuve /verify attendue
- Pour chaque règle lint/guard ajoutée : un cas qui la viole est rejeté et le code actuel passe.
`,
  );
  return file;
};

/** Les cibles lint/guard touchent des fichiers protégés : leur levée découle de la validation humaine. */
export const needsGuardOverride = (proposals: ReadonlyArray<Proposal>): boolean => proposals.some((p) => p.target === "lint" || p.target === "guard");
