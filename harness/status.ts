/**
 * Mesure sans état stocké l'avancement d'onboarding d'un Projet (8 étapes ordonnées).
 *
 * Aucune donnée de progression n'est persistée sur disque ni dans un moteur : chaque appel
 * recalcule le statut réel depuis le dépôt cible, le Home Repo et le tracker / la forge déclarés.
 *
 * TypeScript effaçable uniquement (Node ≥ 22.18), aucune dépendance, aucun import de moteur (ADR 0001).
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  CAPABILITIES_FILE,
  parseRemote,
  readCapabilities,
  validateProjectContract,
  type CapabilitiesCheck,
  type ContractCommandRunner,
} from "./capabilities.ts";
import {
  forgeOf,
  readDispatchProjects,
  readProjects,
  tail,
  type Forge,
  type Project,
} from "./core.ts";
import { ticketPort, type CommandResult } from "./tickets.ts";

export const ONBOARDING_STEPS = [
  "repo",
  "cadre",
  "socle",
  "contrat",
  "enregistre",
  "backlog",
  "prouve",
  "dispatche",
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

export const STEP_STATUSES = ["pass", "fail", "skipped", "na"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface StepResult {
  readonly id: OnboardingStepId;
  readonly status: StepStatus;
  readonly blocking: boolean;
  readonly detail: string;
  readonly action?: string;
}

export interface ProjectStatus {
  readonly target: string;
  readonly name: string;
  readonly path: string;
  readonly home?: string;
  readonly fast: boolean;
  readonly ok: boolean;
  readonly nextStep: OnboardingStepId | null;
  readonly nextAction: string | null;
  readonly steps: ReadonlyArray<StepResult>;
}

export interface StatusCommandRunner {
  (
    command: string,
    args: ReadonlyArray<string>,
    cwd: string,
    env?: Readonly<Record<string, string>>,
  ): Promise<CommandResult>;
}

export interface ProjectStatusOptions {
  readonly home?: string;
  readonly projectsFileName?: string;
  readonly fast?: boolean;
  readonly cwd?: string;
  readonly run?: StatusCommandRunner;
  readonly shell?: (command: string, cwd: string) => Promise<CommandResult>;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface RecipeSummary {
  readonly ok: boolean;
  readonly recipes: ReadonlyArray<string>;
  readonly error?: string;
}

interface ForgeQuerySpec {
  readonly forgeName: string;
  readonly itemLabel: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
  readonly targetName: string;
  readonly authHint: string;
  readonly branchOf: (entry: Record<string, unknown>) => string;
  readonly refOf: (entry: Record<string, unknown>) => string;
}

const TODO_MARKER = "TODO: CUSTOMIZE";
const MIN_GLOSSARY_TERMS = 3;
const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  ".worktrees",
  "dist",
  "build",
  "target",
  "__pycache__",
]);

const HOME_SCHEMA_MARKER = /<!--\s*home-schema:\s*\d+\s*-->/;
const IGNORED_GLOSSARY_SECTIONS = /^(relationships|relations|contexts|contextes)\b/i;
const AVOID_LINE = /^_(Avoid|À éviter|Éviter)_:/i;
const BOLD_TERM_COLON_OUTSIDE = /^\*\*([^*]+?)\*\*\s*:\s*(.*)$/;
const BOLD_TERM_COLON_INSIDE = /^\*\*([^*]+?):\*\*\s*(.*)$/;
const SUB_HEADING = /^#{3,6}\s+(.+)$/;
const TOP_HEADING = /^#{1,2}\s+(.+)$/;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const errnoCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;
const isFile = (filePath: string): boolean => existsSync(filePath) && statSync(filePath).isFile();

const makeStep = (
  id: OnboardingStepId,
  status: StepStatus,
  detail: string,
  opts: { readonly blocking?: boolean; readonly action?: string } = {},
): StepResult => ({
  id,
  status,
  blocking: opts.blocking ?? true,
  detail,
  ...(opts.action === undefined ? {} : { action: opts.action }),
});

const expandUserPath = (rawPath: string, baseDir: string): string =>
  rawPath.startsWith("~/") ? join(homedir(), rawPath.slice(2)) : resolve(baseDir, rawPath);

const canonicalPath = (targetPath: string): string => {
  const resolved = resolve(targetPath);
  try {
    return realpathSync(resolved);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return resolved;
    throw error;
  }
};

const isExplicitPath = (target: string): boolean =>
  target.includes("/") || target === "." || target === ".." || target.startsWith("~/");

const createDefaultRun =
  (baseEnv: Readonly<Record<string, string | undefined>>): StatusCommandRunner =>
  (command, args, cwd, extraEnv) =>
    new Promise((done, reject) => {
      const timeoutMs = 10 * 60_000;
      execFile(
        command,
        [...args],
        { cwd, env: { ...baseEnv, ...extraEnv }, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error === null) return done({ code: 0, stdout, stderr });
          if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
          if (error.killed) {
            return done({
              code: 124,
              stdout,
              stderr: `${stderr}\n[timeout après ${timeoutMs / 1000}s]`,
            });
          }
          reject(new Error(`${command} : ${error.message}`));
        },
      );
    });

type SafeRunResult =
  | { readonly ok: true; readonly result: CommandResult }
  | { readonly ok: false; readonly error: string };

const runSafely = async (
  run: StatusCommandRunner,
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
  extraEnv?: Readonly<Record<string, string>>,
): Promise<SafeRunResult> => {
  try {
    return { ok: true, result: await run(command, args, cwd, extraEnv) };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
};

const summarizeFailure = (result: CommandResult): string => {
  const output = result.stderr.trim() || result.stdout.trim();
  return output ? tail(output, 400).replace(/\s+/g, " ").trim() : `code ${result.code}`;
};

const resolveHomeDir = (
  options: ProjectStatusOptions,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  const explicit = options.home?.trim() || env.AGENT_HOME?.trim();
  if (explicit) return expandUserPath(explicit, cwd);
  const localAgents = join(cwd, "AGENTS.md");
  if (isFile(localAgents) && HOME_SCHEMA_MARKER.test(readFileSync(localAgents, "utf8"))) return cwd;
  return undefined;
};

const isPlaceholderText = (value: string): boolean => {
  const trimmed = value.trim();
  return (
    trimmed === "" ||
    trimmed.includes(TODO_MARKER) ||
    /^\{[^}]+\}$/.test(trimmed) ||
    /^<[^>]+>$/.test(trimmed)
  );
};

const isDefinitionLine = (line: string): boolean => {
  const trimmed = line.trim();
  if (trimmed === "" || AVOID_LINE.test(trimmed) || isPlaceholderText(trimmed)) return false;
  return !/^[-*_]{3,}$/.test(trimmed) && !trimmed.startsWith("|");
};

const parseBoldTerm = (line: string): { readonly term: string; readonly inlineDef: string } | undefined => {
  const match = BOLD_TERM_COLON_OUTSIDE.exec(line) ?? BOLD_TERM_COLON_INSIDE.exec(line);
  return match === null ? undefined : { term: (match[1] ?? "").trim(), inlineDef: (match[2] ?? "").trim() };
};

/** Compte les termes métier réellement définis dans `GLOSSARY.md`. */
const countGlossaryTerms = (content: string): number => {
  const lines = content.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const terms = new Set<string>();
  let inCodeFence = false;
  let inIgnoredSection = false;
  let activeTerm: { readonly key: string; hasDef: boolean } | undefined;
  let pendingHeading: string | undefined;

  const commitActive = () => {
    if (activeTerm?.hasDef) terms.add(activeTerm.key);
    activeTerm = undefined;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const top = TOP_HEADING.exec(trimmed);
    if (top !== null) {
      commitActive();
      pendingHeading = undefined;
      inIgnoredSection = trimmed.startsWith("## ") && IGNORED_GLOSSARY_SECTIONS.test(top[1] ?? "");
      continue;
    }
    if (inIgnoredSection) continue;

    const sub = SUB_HEADING.exec(trimmed);
    if (sub !== null) {
      commitActive();
      const heading = (sub[1] ?? "").trim();
      pendingHeading = isPlaceholderText(heading) ? undefined : heading.toLowerCase();
      continue;
    }

    const bold = parseBoldTerm(trimmed);
    if (bold !== undefined) {
      commitActive();
      pendingHeading = undefined;
      if (!isPlaceholderText(bold.term)) {
        activeTerm = { key: bold.term.toLowerCase(), hasDef: isDefinitionLine(bold.inlineDef) };
      }
      continue;
    }

    if (activeTerm !== undefined) {
      if (isDefinitionLine(trimmed)) activeTerm = { ...activeTerm, hasDef: true };
      continue;
    }

    if (pendingHeading !== undefined && isDefinitionLine(trimmed)) {
      terms.add(pendingHeading);
      pendingHeading = undefined;
    }
  }
  commitActive();
  return terms.size;
};

const listSpecMarkdownFiles = (repoPath: string): Array<string> => {
  const dir = join(repoPath, "docs", "specs");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .filter((name) => {
      const full = join(dir, name);
      return isFile(full) && readFileSync(full, "utf8").trim().length > 0;
    })
    .sort();
};

const findTodoCustomizeFiles = (repoPath: string): Array<string> => {
  const hits: Array<string> = [];
  const walk = (dir: string, prefix: string): void => {
    if (hits.length >= 5) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      let size = 0;
      try {
        size = statSync(full).size;
      } catch (error) {
        if (errnoCode(error) === "ENOENT") continue;
        throw error;
      }
      if (size === 0 || size > MAX_SCAN_BYTES) continue;
      const content = readFileSync(full);
      if (!content.includes(0) && content.toString("utf8").includes(TODO_MARKER)) {
        hits.push(rel);
        if (hits.length >= 5) return;
      }
    }
  };
  walk(repoPath, "");
  return hits;
};

const resolveForge = (remote: string, env: Readonly<Record<string, string | undefined>>): Forge | undefined => {
  const detected = forgeOf(remote);
  if (detected !== undefined) return detected;
  const parsed = parseRemote(remote);
  if (parsed === undefined) return undefined;
  const gitlabHosts = (env.GITLAB_HOSTS ?? "").split(/[\s,]+/).filter(Boolean);
  return gitlabHosts.includes(parsed.host) ? { kind: "gitlab", host: parsed.host, path: parsed.path } : undefined;
};

const evaluateRepoStep = (repoPath: string): { readonly ok: boolean; readonly step: StepResult } => {
  if (!existsSync(repoPath) || !statSync(repoPath).isDirectory()) {
    return {
      ok: false,
      step: makeStep("repo", "fail", `dossier du dépôt introuvable (${repoPath})`, {
        action: `Créer ou cloner le dépôt Git dans ${repoPath}.`,
      }),
    };
  }
  if (!existsSync(join(repoPath, ".git"))) {
    return {
      ok: false,
      step: makeStep("repo", "fail", `dépôt Git absent (.git introuvable dans ${repoPath})`, {
        action: `Initialiser Git (\`git -C "${repoPath}" init -b main\`) ou cloner le dépôt.`,
      }),
    };
  }
  return { ok: true, step: makeStep("repo", "pass", `dépôt Git présent (${repoPath})`) };
};

const evaluateCadreStep = (repoPath: string, repoOk: boolean): StepResult => {
  if (!repoOk) {
    return makeStep("cadre", "fail", "dépôt absent : cadrage non vérifiable", {
      action: "Créer le dépôt, puis rédiger une spec dans docs/specs/ et GLOSSARY.md.",
    });
  }
  const specs = listSpecMarkdownFiles(repoPath);
  const glossaryFile = join(repoPath, "GLOSSARY.md");
  const glossaryExists = isFile(glossaryFile);
  const termCount = glossaryExists ? countGlossaryTerms(readFileSync(glossaryFile, "utf8")) : 0;

  const missing: Array<string> = [];
  if (specs.length === 0) missing.push("aucun fichier .md non vide dans docs/specs/");
  if (!glossaryExists) missing.push("GLOSSARY.md absent");
  else if (termCount < MIN_GLOSSARY_TERMS) {
    missing.push(`GLOSSARY.md ne définit que ${termCount} terme(s) (minimum ${MIN_GLOSSARY_TERMS})`);
  }
  if (missing.length > 0) {
    return makeStep("cadre", "fail", missing.join(" ; "), {
      action: "Cadrer le projet (/grill-with-docs ou /wayfinder) puis produire une spec dans docs/specs/ et ≥ 3 termes dans GLOSSARY.md via /to-spec.",
    });
  }
  return makeStep("cadre", "pass", `${specs.length} spec(s) dans docs/specs/, ${termCount} terme(s) dans GLOSSARY.md`);
};

const evaluateSocleStep = async (
  repoPath: string,
  repoOk: boolean,
  fast: boolean,
  summary: RecipeSummary,
  run: StatusCommandRunner,
  baseBranch?: string,
): Promise<StepResult> => {
  if (!repoOk) {
    return makeStep("socle", "fail", "dépôt absent : socle non vérifiable", {
      action: "Poser le socle avec /init-project une fois le dépôt et le cadrage prêts.",
    });
  }
  const issues: Array<string> = [];
  const todoHits = findTodoCustomizeFiles(repoPath);
  if (todoHits.length > 0) issues.push(`${TODO_MARKER} présent dans ${todoHits.join(", ")}`);
  if (!summary.ok) {
    issues.push(`just --summary en échec (${summary.error ?? "erreur inconnue"})`);
  } else {
    const missingRecipes = ["guard", "check"].filter((r) => !summary.recipes.includes(r));
    if (missingRecipes.length > 0) issues.push(`recette(s) just manquante(s) : ${missingRecipes.join(", ")}`);
  }
  if (!isFile(join(repoPath, ".agents", "skills", "verify", "SKILL.md"))) {
    issues.push(".agents/skills/verify/SKILL.md absent");
  }
  if (issues.length > 0) {
    return makeStep("socle", "fail", issues.join(" ; "), {
      action: "Compléter le socle avec /init-project (0 TODO: CUSTOMIZE, recettes guard/check, skill /verify).",
    });
  }
  if (fast) {
    return makeStep("socle", "skipped", "contrôles structurels OK ; just guard && just check ignorés (--fast)", {
      action: "Relancer `just project-status` sans `--fast` pour exécuter `just guard && just check`.",
    });
  }

  const recipes: ReadonlyArray<readonly [string, Readonly<Record<string, string>> | undefined]> = [
    // `socle` mesure le dépôt, jamais une levée humaine : ne pas hériter d'ALLOW_GUARD_CHANGES (STD-023).
    ["guard", { ALLOW_GUARD_CHANGES: "", ...(baseBranch ? { AGENT_GUARD_BASE: baseBranch } : {}) }],
    ["check", undefined],
  ];
  for (const [recipe, extraEnv] of recipes) {
    const res = await runSafely(run, "just", [recipe], repoPath, extraEnv);
    if (!res.ok) {
      return makeStep("socle", "fail", `just ${recipe} impossible : ${res.error}`, {
        action: `Corriger l'environnement ou le justfile puis relancer \`just ${recipe}\`.`,
      });
    }
    if (res.result.code !== 0) {
      return makeStep("socle", "fail", `just ${recipe} en échec (${summarizeFailure(res.result)})`, {
        action: `Corriger les erreurs remontées par \`just ${recipe}\` dans le dépôt.`,
      });
    }
  }
  return makeStep("socle", "pass", "0 TODO: CUSTOMIZE, guard/check/verify présents, just guard && just check verts");
};

const evaluateContratStep = async (
  repoPath: string,
  repoOk: boolean,
  hasHarnessFile: boolean,
  remote: string,
  summary: RecipeSummary,
  run: StatusCommandRunner,
  env: Readonly<Record<string, string | undefined>>,
): Promise<StepResult> => {
  if (!repoOk) {
    return makeStep("contrat", "fail", "dépôt absent : harness.json non vérifiable", {
      action: `Générer et valider ${CAPABILITIES_FILE} via /init-project.`,
    });
  }
  if (!hasHarnessFile) {
    return makeStep("contrat", "fail", `${CAPABILITIES_FILE} absent à la racine du dépôt`, {
      action: `Créer ${CAPABILITIES_FILE} via /init-project puis valider avec \`just check-contract\`.`,
    });
  }
  const contractRun: ContractCommandRunner = async (cmd, args, cwd) => run(cmd, args, cwd);
  try {
    const check = await validateProjectContract(repoPath, {
      remote,
      env,
      ...(summary.ok ? { recipes: summary.recipes } : {}),
      run: contractRun,
    });
    if (!check.ok || check.capabilities === undefined) {
      return makeStep("contrat", "fail", check.errors.join(" ; "), {
        action: `Corriger ${CAPABILITIES_FILE} (ou le remote/recettes/workflows) puis valider avec \`just check-contract\`.`,
      });
    }
    return makeStep(
      "contrat",
      "pass",
      `${CAPABILITIES_FILE} valide (tickets=${check.capabilities.tickets.kind}, ci=${check.capabilities.ci.kind}, pr.gate=${check.capabilities.pr.gate})`,
    );
  } catch (error) {
    return makeStep("contrat", "fail", `validation du contrat impossible : ${errorText(error)}`, {
      action: `Vérifier ${CAPABILITIES_FILE} avec \`just check-contract\`.`,
    });
  }
};

const evaluateEnregistreStep = (
  homeDir: string | undefined,
  homeError: string | undefined,
  registeredProject: Project | undefined,
  name: string,
): StepResult => {
  if (homeDir === undefined) {
    return makeStep("enregistre", "fail", "Home Repo non résolu : définir AGENT_HOME ou passer --home <chemin>", {
      action: "Passer `--home <chemin>` ou définir `AGENT_HOME` pour vérifier ## Projets.",
    });
  }
  if (homeError !== undefined) {
    return makeStep("enregistre", "fail", `Home Repo illisible : ${homeError}`, {
      action: `Corriger ${homeDir} et vérifier avec \`just check-home\`.`,
    });
  }
  if (registeredProject === undefined) {
    return makeStep("enregistre", "fail", `projet « ${name} » absent de ## Projets (${homeDir})`, {
      action: `Ajouter « ${name} » dans ## Projets de ${homeDir}/AGENTS.md (statut actif).`,
    });
  }
  if (registeredProject.status !== "actif") {
    return makeStep(
      "enregistre",
      "fail",
      `statut dans ## Projets = « ${registeredProject.status || "vide"} » (attendu : actif)`,
      { action: `Passer le statut de « ${registeredProject.name} » à « actif » dans ## Projets.` },
    );
  }
  return makeStep("enregistre", "pass", `enregistré dans ## Projets (${registeredProject.name}, statut actif)`);
};

const forgeSpecOf = (forge: Forge): ForgeQuerySpec =>
  forge.kind === "github"
    ? {
        forgeName: "GitHub",
        itemLabel: "PR",
        command: "gh",
        args: ["pr", "list", "--repo", forge.slug, "--state", "all", "--limit", "100", "--json", "number,headRefName,state,url"],
        targetName: forge.slug,
        authHint: "Vérifier que `gh` est installé et authentifié.",
        branchOf: (entry) => String(entry.headRefName ?? ""),
        refOf: (entry) => String(entry.url ?? `#${String(entry.number ?? "?")}`),
      }
    : {
        forgeName: "GitLab",
        itemLabel: "MR",
        command: "glab",
        args: ["api", `projects/${encodeURIComponent(forge.path)}/merge_requests?state=all&per_page=100`],
        env: { GITLAB_HOST: forge.host },
        targetName: `${forge.host}/${forge.path}`,
        authHint: `Vérifier l'authentification \`glab\` sur ${forge.host}.`,
        branchOf: (entry) => String(entry.source_branch ?? ""),
        refOf: (entry) => String(entry.web_url ?? `!${String(entry.iid ?? "?")}`),
      };

const queryForgeAgentPrs = async (
  repoPath: string,
  spec: ForgeQuerySpec,
  run: StatusCommandRunner,
): Promise<StepResult> => {
  const res = await runSafely(run, spec.command, spec.args, repoPath, spec.env);
  if (!res.ok) {
    return makeStep("prouve", "fail", `interrogation ${spec.forgeName} impossible : ${res.error}`, {
      action: spec.authHint,
    });
  }
  if (res.result.code !== 0) {
    return makeStep("prouve", "fail", `${spec.command} ${spec.args[0]} en échec (${summarizeFailure(res.result)})`, {
      action: spec.authHint,
    });
  }
  try {
    const parsed: unknown = JSON.parse(res.result.stdout);
    if (!Array.isArray(parsed)) throw new Error("tableau JSON attendu");
    const items = parsed.filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && spec.branchOf(item as Record<string, unknown>).startsWith("agent/"),
    );
    if (items.length > 0) {
      const first = items[0] ?? {};
      return makeStep(
        "prouve",
        "pass",
        `${items.length} ${spec.itemLabel} agent détectée(s) (${spec.refOf(first)}, ${String(first.state ?? "?")})`,
      );
    }
    return makeStep(
      "prouve",
      "fail",
      `aucune ${spec.itemLabel} issue de ticket-to-pr (branche agent/*) sur ${spec.targetName}`,
      { action: "Lancer manuellement un premier `ticket-to-pr` et vérifier son exécution." },
    );
  } catch (error) {
    return makeStep("prouve", "fail", `réponse JSON ${spec.command} invalide : ${errorText(error)}`, {
      action: spec.authHint,
    });
  }
};

const evaluateProuveStep = async (
  repoPath: string,
  repoOk: boolean,
  forge: Forge | undefined,
  run: StatusCommandRunner,
): Promise<StepResult> => {
  if (!repoOk) {
    return makeStep("prouve", "fail", "dépôt absent : impossible de vérifier les PR/MR agent", {
      action: "Terminer le dépôt et le socle avant de lancer un premier ticket-to-pr.",
    });
  }
  if (forge === undefined) {
    return makeStep("prouve", "na", "aucun remote forge GitHub/GitLab configuré — étape non applicable");
  }
  return queryForgeAgentPrs(repoPath, forgeSpecOf(forge), run);
};

const evaluateBacklogStep = async (
  repoPath: string,
  repoOk: boolean,
  capsCheck: CapabilitiesCheck | undefined,
  forge: Forge | undefined,
  prouveStep: StepResult,
  run: StatusCommandRunner,
  shell: ((command: string, cwd: string) => Promise<CommandResult>) | undefined,
): Promise<StepResult> => {
  if (!repoOk) {
    return makeStep("backlog", "fail", "dépôt absent : file de tickets non vérifiable", {
      action: "Préparer des tickets prêts une fois le dépôt et le contrat posés.",
    });
  }
  const caps = capsCheck ?? readCapabilities(repoPath);
  if (!caps.ok || caps.capabilities === undefined) {
    return makeStep("backlog", "fail", `contrat ${CAPABILITIES_FILE} invalide (${caps.errors.join(" ; ")})`, {
      action: `Corriger ${CAPABILITIES_FILE} avant d'interroger la file de tickets.`,
    });
  }
  const ticketsCaps = caps.capabilities.tickets;
  if (ticketsCaps.kind === "github" && forge?.kind !== "github") {
    return makeStep("backlog", "fail", 'tickets.kind "github" exige un remote github.com pour interroger les issues', {
      action: `Configurer un remote GitHub ou corriger tickets.kind dans ${CAPABILITIES_FILE}.`,
    });
  }
  try {
    const port = ticketPort(ticketsCaps, {
      ...(forge?.kind === "github" ? { slug: forge.slug } : {}),
      run: async (cmd, args, cwd) => run(cmd, args, cwd),
      ...(shell === undefined ? {} : { shell }),
    });
    const ready = await port.listReady(repoPath);
    if (ready.length > 0) {
      const preview = ready.slice(0, 3).map((t) => t.ref).join(", ");
      return makeStep(
        "backlog",
        "pass",
        `${ready.length} ticket(s) prêt(s) (${ticketsCaps.kind}) : ${preview}${ready.length > 3 ? "…" : ""}`,
      );
    }
    if (prouveStep.status === "pass") {
      return makeStep("backlog", "pass", `0 ticket prêt (${ticketsCaps.kind}), étape validée car prouve est vert`);
    }
    return makeStep("backlog", "fail", `0 ticket prêt (${ticketsCaps.kind}) et aucune PR/MR agent prouvée`, {
      action: "Découper au moins 1 ticket prêt avec /to-tickets.",
    });
  } catch (error) {
    return makeStep("backlog", "fail", `erreur du tracker (${ticketsCaps.kind}) : ${errorText(error)}`, {
      action: `Vérifier l'accès au tracker (${ticketsCaps.kind}) et sa configuration dans ${CAPABILITIES_FILE}.`,
    });
  }
};

const evaluateDispatcheStep = (
  repoOk: boolean,
  hasHarnessFile: boolean,
  capsCheck: CapabilitiesCheck | undefined,
  homeDir: string | undefined,
  homeError: string | undefined,
  dispatchProjects: ReadonlyArray<string>,
  projectName: string,
): StepResult => {
  const reasons: Array<string> = [];
  if (homeDir === undefined) reasons.push("Home Repo non résolu");
  else if (homeError !== undefined) reasons.push("Home Repo illisible");
  else if (!dispatchProjects.includes(projectName)) {
    reasons.push(`absent de ## Dispatch dans ${homeDir}/AGENTS.md`);
  }

  if (!repoOk) reasons.push("dépôt absent");
  else if (!hasHarnessFile) reasons.push(`${CAPABILITIES_FILE} absent`);
  else if (!capsCheck?.ok || capsCheck.capabilities === undefined) reasons.push(`${CAPABILITIES_FILE} invalide`);
  else if (capsCheck.capabilities.dispatch === undefined) {
    reasons.push(`bloc "dispatch" absent de ${CAPABILITIES_FILE}`);
  }

  if (reasons.length === 0) {
    return makeStep(
      "dispatche",
      "pass",
      `inscrit dans ## Dispatch et configuré dans ${CAPABILITIES_FILE} (informatif, non bloquant)`,
      { blocking: false },
    );
  }
  return makeStep(
    "dispatche",
    "fail",
    `non dispatché : ${reasons.join(" ; ")} (informatif, non bloquant)`,
    {
      blocking: false,
      action: `Décision humaine : ajouter "dispatch" dans ${CAPABILITIES_FILE} et « ${projectName} » dans ## Dispatch de $AGENT_HOME/AGENTS.md.`,
    },
  );
};

/** Évalue de façon déterministe l'état des 8 étapes d'onboarding d'un Projet. */
export const evaluateProjectStatus = async (
  target: string,
  options: ProjectStatusOptions = {},
): Promise<ProjectStatus> => {
  const trimmedTarget = target.trim();
  if (!trimmedTarget) throw new Error("cible projet manquante : passer <nom-ou-chemin>");

  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const fast = options.fast === true;
  const run = options.run ?? createDefaultRun(env);

  const homeDir = resolveHomeDir(options, cwd, env);
  const projectsFileName = options.projectsFileName ?? env.AGENT_HOME_PROJECTS_FILE;

  let homeProjects: ReadonlyArray<Project> = [];
  let dispatchProjects: ReadonlyArray<string> = [];
  let homeError: string | undefined;

  if (homeDir !== undefined) {
    try {
      homeProjects = readProjects(homeDir, projectsFileName);
      dispatchProjects = readDispatchProjects(homeDir, projectsFileName);
    } catch (error) {
      homeError = errorText(error);
    }
  }

  let registeredProject: Project | undefined;
  let repoPath: string;
  let name: string;

  if (!isExplicitPath(trimmedTarget)) {
    registeredProject = homeProjects.find((p) => p.name === trimmedTarget);
    if (registeredProject !== undefined) {
      repoPath = registeredProject.path;
      name = registeredProject.name;
    } else {
      repoPath = resolve(cwd, trimmedTarget);
      const canon = canonicalPath(repoPath);
      registeredProject = homeProjects.find((p) => canonicalPath(p.path) === canon);
      name = registeredProject?.name ?? trimmedTarget;
    }
  } else {
    repoPath = expandUserPath(trimmedTarget, cwd);
    const canon = canonicalPath(repoPath);
    registeredProject = homeProjects.find((p) => canonicalPath(p.path) === canon);
    name = registeredProject?.name ?? basename(repoPath);
  }

  const repoEval = evaluateRepoStep(repoPath);

  let gitOriginRemote = "";
  let summary: RecipeSummary = { ok: false, recipes: [], error: "dépôt absent" };

  if (repoEval.ok) {
    const remoteRes = await runSafely(run, "git", ["remote", "get-url", "origin"], repoPath);
    if (remoteRes.ok && remoteRes.result.code === 0) gitOriginRemote = remoteRes.result.stdout.trim();
    const summaryRes = await runSafely(run, "just", ["--summary"], repoPath);
    if (!summaryRes.ok) summary = { ok: false, recipes: [], error: summaryRes.error };
    else if (summaryRes.result.code !== 0) {
      summary = { ok: false, recipes: [], error: summarizeFailure(summaryRes.result) };
    } else {
      summary = { ok: true, recipes: summaryRes.result.stdout.trim().split(/\s+/).filter(Boolean) };
    }
  }

  const remote = registeredProject?.remote || gitOriginRemote;
  const forge = resolveForge(remote, env);
  const hasHarnessFile = repoEval.ok && isFile(join(repoPath, CAPABILITIES_FILE));
  const capsCheck = hasHarnessFile ? readCapabilities(repoPath) : undefined;

  const cadreStep = evaluateCadreStep(repoPath, repoEval.ok);
  const socleStep = await evaluateSocleStep(repoPath, repoEval.ok, fast, summary, run, registeredProject?.base);
  const contratStep = await evaluateContratStep(repoPath, repoEval.ok, hasHarnessFile, remote, summary, run, env);
  const enregistreStep = evaluateEnregistreStep(homeDir, homeError, registeredProject, name);
  const prouveStep = await evaluateProuveStep(repoPath, repoEval.ok, forge, run);
  const backlogStep = await evaluateBacklogStep(repoPath, repoEval.ok, capsCheck, forge, prouveStep, run, options.shell);
  const dispatcheStep = evaluateDispatcheStep(
    repoEval.ok,
    hasHarnessFile,
    capsCheck,
    homeDir,
    homeError,
    dispatchProjects,
    registeredProject?.name ?? name,
  );

  const steps: ReadonlyArray<StepResult> = [
    repoEval.step,
    cadreStep,
    socleStep,
    contratStep,
    enregistreStep,
    backlogStep,
    prouveStep,
    dispatcheStep,
  ];

  const firstBlocking = steps.find((step) => step.blocking && step.status !== "pass" && step.status !== "na");
  return {
    target: trimmedTarget,
    name,
    path: repoPath,
    ...(homeDir === undefined ? {} : { home: homeDir }),
    fast,
    ok: firstBlocking === undefined,
    nextStep: firstBlocking?.id ?? null,
    nextAction: firstBlocking ? (firstBlocking.action ?? firstBlocking.detail) : null,
    steps,
  };
};

/** Formate un rapport humain lisible avec prochaine action recommandée. */
export const formatProjectStatus = (status: ProjectStatus): string => {
  const lines: Array<string> = [
    `project-status : ${status.name} (${status.path})${status.fast ? " [--fast]" : ""}`,
  ];
  for (const step of status.steps) {
    const tag = step.status.padEnd(7, " ");
    const id = step.id.padEnd(11, " ");
    const scope = step.blocking ? "" : "[info] ";
    lines.push(`  ${tag} ${id} ${scope}${step.detail}`);
  }
  lines.push(
    status.ok
      ? "Statut : prêt (toutes les étapes bloquantes sont validées)."
      : `Prochaine action (${status.nextStep}) : ${status.nextAction}`,
  );
  return lines.join("\n");
};
