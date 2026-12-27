/**
 * Contrat de capacités d'un dépôt cible (`harness.json`), lu par le harness.
 *
 * Absent, le fichier produit les défauts historiques : ticket fichier, pas de shots, pas de CI,
 * gate humain avant PR, run non sandboxé (`sandbox` absent : `required: false`, avertissement),
 * dispatch manuel, ratchet quotidien désactivé. Partiel, chaque section absente reprend son défaut. `kind` inconnu, version
 * future ou recette incomplète sont des erreurs actionnables, rendues avant le worktree.
 *
 * Aucune dépendance, aucun import de moteur (ADR 0001) : TypeScript effaçable uniquement.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, matchesGlob, relative, sep } from "node:path";

export const CAPABILITIES_FILE = "harness.json";
export const CAPABILITIES_VERSION = 1;

/** Champs lus dans `harness.json` (Reference : `docs/agents/contract.md`). Une clé absente reprend son
 *  défaut ; les clés inconnues sont ignorées. `sandbox.kind` est refusée (ADR 0019). */
export const CAPABILITIES_KEYS = [
  "version",
  "tickets",
  "tickets.kind",
  "tickets.label",
  "tickets.blockedBy",
  "tickets.labels",
  "tickets.labels.inProgress",
  "tickets.labels.prOpen",
  "tickets.labels.failed",
  "tickets.labels.allowGuardChanges",
  "tickets.comments",
  "tickets.comments.associations",
  "tickets.recipe",
  "tickets.recipe.list",
  "tickets.recipe.fetch",
  "tickets.recipe.isDone",
  "tickets.recipe.claim",
  "tickets.recipe.release",
  "tickets.recipe.linkPr",
  "tickets.recipe.fail",
  "tickets.recipe.reportHuman",
  "shots",
  "shots.kind",
  "shots.run",
  "shots.publish",
  "shots.uiPaths",
  "ci",
  "ci.kind",
  "ci.status",
  "ci.logs",
  "pr",
  "pr.gate",
  "pr.merge",
  "sandbox",
  "sandbox.required",
  "sandbox.network",
  "sandbox.profile",
  "dispatch",
  "dispatch.every",
  "dispatch.wip",
  "ratchet",
  "ratchet.files",
] as const;

export const TICKET_KINDS = ["files", "github", "recipe"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

export const SHOTS_KINDS = ["none", "recipe"] as const;
export type ShotsKind = (typeof SHOTS_KINDS)[number];

export const SHOTS_PUBLISH = ["none", "orphan-branch", "pr-comment", "pr-attach"] as const;
export type ShotsPublish = (typeof SHOTS_PUBLISH)[number];

export const CI_KINDS = ["none", "github-actions", "gitlab-ci", "recipe"] as const;
export type CiKind = (typeof CI_KINDS)[number];

/** `human` : validation avant toute PR. `auto` : PR ouverte seule, l'humain garde le merge. */
export const PR_GATES = ["human", "auto"] as const;
export type PrGate = (typeof PR_GATES)[number];

/** Politique de merge : `human` (défaut), `shadow` (journalise sans effet), `auto` (merge délégué). */
export const PR_MERGES = ["human", "shadow", "auto"] as const;
export type PrMerge = (typeof PR_MERGES)[number];

/** Exigence d'isolation d'un run (ADR 0019) ; aucune frontière n'est construite par le harness. */
export const SANDBOX_NETWORKS = ["open", "none", "allowlist"] as const;
export type SandboxNetwork = (typeof SANDBOX_NETWORKS)[number];

/**
 * Exigence de la Cage, transmise à l'Exécuteur (ADR 0019). `required: true` refuse le run tant
 * qu'aucun Exécuteur disponible n'est injecté par l'adapter ; `network` et `profile` décrivent la
 * Cage demandée. `profile` absent = profil par défaut du Home.
 */
export interface SandboxCapabilities {
  readonly required: boolean;
  readonly network: SandboxNetwork;
  readonly profile?: string;
}

/** Bloc absent : run non sandboxé, comportement historique, avec un avertissement au resolve. */
export const DEFAULT_SANDBOX: SandboxCapabilities = { required: false, network: "open" };

export interface TicketLabels {
  readonly inProgress: string;
  readonly prOpen: string;
  readonly failed: string;
  /** Label humain qui lève le guard ; `dispatch` le transmet comme `allowGuardChanges`. */
  readonly allowGuardChanges?: string;
}

/** Commandes de la recette ticket : chacune écrit un JSON dans `{out}` (protocole `recipe`).
 *  `fail` et `reportHuman` sont optionnelles : absentes, l'arrêt du run est journalisé sans être
 *  signalé au tracker. */
export interface TicketRecipe {
  readonly list: string;
  readonly fetch: string;
  readonly isDone: string;
  readonly claim: string;
  readonly release: string;
  readonly linkPr: string;
  readonly fail?: string;
  readonly reportHuman?: string;
}

/**
 * Allowlist des commentaires qui entrent dans un brief (AC-1 de #195). Fermée par défaut :
 * seules les trois associations sûres de GitHub sont acceptées, et la config ne peut que les
 * restreindre (jamais ajouter `NONE` ou `CONTRIBUTOR`). Tableau vide = aucun commentaire.
 */
export const COMMENT_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"] as const;
export type CommentAssociation = (typeof COMMENT_ASSOCIATIONS)[number];

export interface TicketCommentsCapabilities {
  readonly associations: ReadonlyArray<CommentAssociation>;
}

export const DEFAULT_TICKET_COMMENTS: TicketCommentsCapabilities = {
  associations: COMMENT_ASSOCIATIONS,
};

interface TicketBase {
  readonly label: string;
  readonly blockedBy: string;
  readonly labels: TicketLabels;
  readonly comments: TicketCommentsCapabilities;
}

export type TicketsCapabilities =
  | (TicketBase & { readonly kind: "files" })
  | (TicketBase & { readonly kind: "github" })
  | (TicketBase & { readonly kind: "recipe"; readonly recipe: TicketRecipe });

export type ShotsCapabilities =
  | { readonly kind: "none" }
  | {
      readonly kind: "recipe";
      readonly run: string;
      readonly publish: ShotsPublish;
      /** Globs des chemins UI : un diff qui les touche déclenche la passe de design. */
      readonly uiPaths?: ReadonlyArray<string>;
    };

export type CiCapabilities =
  | { readonly kind: "none" }
  | { readonly kind: "github-actions" }
  | { readonly kind: "gitlab-ci" }
  | { readonly kind: "recipe"; readonly status: string; readonly logs?: string };

export interface PrCapabilities {
  readonly gate: PrGate;
  /** Défaut `human` ; `shadow` et `auto` exigent `pr.gate: auto`. */
  readonly merge: PrMerge;
}

export interface DispatchCapabilities {
  readonly every: string;
  readonly wip: number;
}

/**
 * Ratchet quotidien (#233) : un run par jour résorbe une entrée de la dette enregistrée dans les
 * baselines déclarées (`fichier<TAB>règle<TAB>compte`, format de `ratchet.sh debt`). Bloc absent
 * = tâche désactivée ; le Projet choisit ses propres listes d'exceptions, le kit ne choisit aucune
 * règle à activer.
 */
export interface RatchetCapabilities {
  readonly files: ReadonlyArray<string>;
}

export interface Capabilities {
  readonly version: typeof CAPABILITIES_VERSION;
  readonly tickets: TicketsCapabilities;
  readonly shots: ShotsCapabilities;
  readonly ci: CiCapabilities;
  readonly pr: PrCapabilities;
  /** Absent = `required: false`, `network: "open"` : run non sandboxé, avec un avertissement au resolve. */
  readonly sandbox: SandboxCapabilities;
  /** Absent = démarrage manuel uniquement. */
  readonly dispatch?: DispatchCapabilities;
  /** Absent = ratchet quotidien désactivé (#233). */
  readonly ratchet?: RatchetCapabilities;
}

export interface CapabilitiesCheck {
  readonly ok: boolean;
  /** `défauts` si le fichier est absent, sinon son chemin. */
  readonly source: string;
  readonly capabilities?: Capabilities;
  readonly errors: ReadonlyArray<string>;
  /** Constats non bloquants (ex. bloc `sandbox` absent), journalisés par `resolveTicket`. */
  readonly warnings: ReadonlyArray<string>;
}

const DEFAULT_LABELS: TicketLabels = {
  inProgress: "agent:in-progress",
  prOpen: "agent:pr-open",
  failed: "agent:failed",
  allowGuardChanges: "allow-guard-changes",
};

export const DEFAULT_CAPABILITIES: Capabilities = {
  version: CAPABILITIES_VERSION,
  tickets: {
    kind: "files",
    label: "ready-for-agent",
    blockedBy: "Bloqué par :",
    labels: DEFAULT_LABELS,
    comments: DEFAULT_TICKET_COMMENTS,
  },
  shots: { kind: "none" },
  ci: { kind: "none" },
  pr: { gate: "human", merge: "human" },
  sandbox: DEFAULT_SANDBOX,
};

const TICKET_RECIPE_COMMANDS = ["list", "fetch", "isDone", "claim", "release", "linkPr"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const fail = (source: string, ...errors: ReadonlyArray<string>): CapabilitiesCheck => ({
  ok: false,
  source,
  errors,
  warnings: [],
});

const parseLabels = (value: unknown, errors: Array<string>): TicketLabels => {
  if (value === undefined) return DEFAULT_LABELS;
  if (!isRecord(value)) {
    errors.push('harness.json : "tickets.labels" doit être un objet');
    return DEFAULT_LABELS;
  }
  const label = (key: keyof TicketLabels, fallback: string): string => {
    const raw = value[key];
    if (raw === undefined) return fallback;
    const parsed = text(raw);
    if (parsed === undefined) {
      errors.push(`harness.json : "tickets.labels.${key}" doit être une chaîne non vide`);
      return fallback;
    }
    return parsed;
  };
  return {
    inProgress: label("inProgress", DEFAULT_LABELS.inProgress),
    prOpen: label("prOpen", DEFAULT_LABELS.prOpen),
    failed: label("failed", DEFAULT_LABELS.failed),
    allowGuardChanges: label("allowGuardChanges", DEFAULT_LABELS.allowGuardChanges ?? "allow-guard-changes"),
  };
};

const parseTicketRecipe = (value: Record<string, unknown>, errors: Array<string>): TicketRecipe => {
  const missing: Array<string> = [];
  const command = (key: (typeof TICKET_RECIPE_COMMANDS)[number]): string => {
    const parsed = text(value[key]);
    if (parsed === undefined) missing.push(key);
    return parsed ?? "";
  };
  const recipe = {
    list: command("list"),
    fetch: command("fetch"),
    isDone: command("isDone"),
    claim: command("claim"),
    release: command("release"),
    linkPr: command("linkPr"),
  };
  if (missing.length > 0) {
    errors.push(
      `harness.json : "tickets.kind": "recipe" exige les commandes ${TICKET_RECIPE_COMMANDS.join(", ")} (manquantes : ${missing.join(", ")})`,
    );
  }
  // `fail` est optionnelle (AC-6) : une recette antérieure reste valide, l'échec est journalisé.
  const fail = text(value.fail);
  if (value.fail !== undefined && fail === undefined) {
    errors.push('harness.json : "tickets.fail" doit être une chaîne non vide');
  }
  // `reportHuman` est optionnelle au même titre (#313) : le passage à un humain est alors journalisé.
  const reportHuman = text(value.reportHuman);
  if (value.reportHuman !== undefined && reportHuman === undefined) {
    errors.push('harness.json : "tickets.reportHuman" doit être une chaîne non vide');
  }
  return {
    ...recipe,
    ...(fail === undefined ? {} : { fail }),
    ...(reportHuman === undefined ? {} : { reportHuman }),
  };
};

const parseTicketComments = (
  value: unknown,
  errors: Array<string>,
): TicketCommentsCapabilities => {
  if (value === undefined) return DEFAULT_TICKET_COMMENTS;
  if (!isRecord(value)) {
    errors.push('harness.json : "tickets.comments" doit être un objet');
    return DEFAULT_TICKET_COMMENTS;
  }
  if (value.associations === undefined) return DEFAULT_TICKET_COMMENTS;
  if (!Array.isArray(value.associations)) {
    errors.push('harness.json : "tickets.comments.associations" doit être un tableau');
    return DEFAULT_TICKET_COMMENTS;
  }
  const associations: Array<CommentAssociation> = [];
  for (const entry of value.associations) {
    const parsed = text(entry)?.toUpperCase();
    if (
      parsed === undefined ||
      !COMMENT_ASSOCIATIONS.includes(parsed as CommentAssociation)
    ) {
      errors.push(
        `harness.json : "tickets.comments.associations" : "${String(entry)}" inconnue ; valeurs : ${COMMENT_ASSOCIATIONS.join(", ")}`,
      );
      continue;
    }
    if (!associations.includes(parsed as CommentAssociation)) {
      associations.push(parsed as CommentAssociation);
    }
  }
  return { associations };
};

const parseTickets = (value: unknown, errors: Array<string>): TicketsCapabilities => {
  if (value === undefined) return DEFAULT_CAPABILITIES.tickets;
  if (!isRecord(value)) {
    errors.push('harness.json : "tickets" doit être un objet');
    return DEFAULT_CAPABILITIES.tickets;
  }
  const rawKind = value.kind === undefined ? "files" : text(value.kind);
  if (rawKind === undefined || !TICKET_KINDS.includes(rawKind as TicketKind)) {
    errors.push(
      `harness.json : "tickets.kind": "${String(value.kind)}" inconnu ; valeurs : ${TICKET_KINDS.join(", ")}`,
    );
    return DEFAULT_CAPABILITIES.tickets;
  }
  const kind = rawKind as TicketKind;
  const base = {
    label: text(value.label) ?? "ready-for-agent",
    blockedBy: text(value.blockedBy) ?? "Bloqué par :",
    labels: parseLabels(value.labels, errors),
    comments: parseTicketComments(value.comments, errors),
  };
  if (kind === "recipe") return { ...base, kind, recipe: parseTicketRecipe(value, errors) };
  return { ...base, kind };
};

const parseShots = (value: unknown, errors: Array<string>): ShotsCapabilities => {
  if (value === undefined) return { kind: "none" };
  if (!isRecord(value)) {
    errors.push('harness.json : "shots" doit être un objet');
    return { kind: "none" };
  }
  const rawKind = value.kind === undefined ? "none" : text(value.kind);
  if (rawKind === undefined || !SHOTS_KINDS.includes(rawKind as ShotsKind)) {
    errors.push(
      `harness.json : "shots.kind": "${String(value.kind)}" inconnu ; valeurs : ${SHOTS_KINDS.join(", ")}`,
    );
    return { kind: "none" };
  }
  if (rawKind === "none") return { kind: "none" };
  const run = text(value.run);
  if (run === undefined) errors.push('harness.json : "shots.kind": "recipe" exige "run"');
  const rawPublish = value.publish === undefined ? "none" : text(value.publish);
  if (rawPublish === undefined || !SHOTS_PUBLISH.includes(rawPublish as ShotsPublish)) {
    errors.push(
      `harness.json : "shots.publish": "${String(value.publish)}" inconnu ; valeurs : ${SHOTS_PUBLISH.join(", ")}`,
    );
  }
  let uiPaths: ReadonlyArray<string> | undefined;
  if (value.uiPaths !== undefined) {
    if (!Array.isArray(value.uiPaths)) {
      errors.push('harness.json : "shots.uiPaths" doit être une liste de chaînes (globs)');
    } else {
      const parsed: Array<string> = [];
      value.uiPaths.forEach((entry, index) => {
        const glob = text(entry);
        if (glob === undefined) {
          errors.push(`harness.json : "shots.uiPaths[${index}]" doit être un glob non vide`);
        } else {
          parsed.push(glob);
        }
      });
      if (parsed.length > 0) uiPaths = parsed;
    }
  }
  return {
    kind: "recipe",
    run: run ?? "",
    publish: (rawPublish as ShotsPublish | undefined) ?? "none",
    ...(uiPaths === undefined ? {} : { uiPaths }),
  };
};

const parseCi = (value: unknown, errors: Array<string>): CiCapabilities => {
  if (value === undefined) return { kind: "none" };
  if (!isRecord(value)) {
    errors.push('harness.json : "ci" doit être un objet');
    return { kind: "none" };
  }
  const rawKind = value.kind === undefined ? "none" : text(value.kind);
  if (rawKind === undefined || !CI_KINDS.includes(rawKind as CiKind)) {
    errors.push(
      `harness.json : "ci.kind": "${String(value.kind)}" inconnu ; valeurs : ${CI_KINDS.join(", ")}`,
    );
    return { kind: "none" };
  }
  if (rawKind === "none") return { kind: "none" };
  if (rawKind === "github-actions") return { kind: "github-actions" };
  if (rawKind === "gitlab-ci") return { kind: "gitlab-ci" };
  const status = text(value.status);
  if (status === undefined) errors.push('harness.json : "ci.kind": "recipe" exige "status"');
  const logs = text(value.logs);
  return { kind: "recipe", status: status ?? "", ...(logs === undefined ? {} : { logs }) };
};

const parsePr = (value: unknown, errors: Array<string>): PrCapabilities => {
  if (value === undefined) return DEFAULT_CAPABILITIES.pr;
  if (!isRecord(value)) {
    errors.push('harness.json : "pr" doit être un objet');
    return DEFAULT_CAPABILITIES.pr;
  }
  const gateRaw = value.gate === undefined ? DEFAULT_CAPABILITIES.pr.gate : text(value.gate);
  const mergeRaw = value.merge === undefined ? DEFAULT_CAPABILITIES.pr.merge : text(value.merge);
  let valid = true;
  if (gateRaw === undefined || !PR_GATES.includes(gateRaw as PrGate)) {
    errors.push(`harness.json : "pr.gate": "${String(value.gate)}" inconnu ; valeurs : ${PR_GATES.join(", ")}`);
    valid = false;
  }
  if (mergeRaw === undefined || !PR_MERGES.includes(mergeRaw as PrMerge)) {
    errors.push(`harness.json : "pr.merge": "${String(value.merge)}" inconnu ; valeurs : ${PR_MERGES.join(", ")}`);
    valid = false;
  }
  if (!valid) return DEFAULT_CAPABILITIES.pr;
  const gate = gateRaw as PrGate;
  const merge = mergeRaw as PrMerge;
  if (merge !== "human" && gate !== "auto") {
    errors.push(
      `harness.json : "pr.merge": "${merge}" exige "pr.gate": "auto" (sinon le merge reste humain) — passer "pr.gate" à "auto" ou "pr.merge" à "human"`,
    );
  }
  return { gate, merge };
};

const parseSandbox = (
  value: unknown,
  errors: Array<string>,
  warnings: Array<string>,
): SandboxCapabilities => {
  if (value === undefined) {
    warnings.push(
      'sandbox : bloc absent → run non sandboxé (défaut required: false, network: "open") ; ajouter un bloc "sandbox" pour déclarer l\'exigence (ADR 0019)',
    );
    return DEFAULT_SANDBOX;
  }
  if (!isRecord(value)) {
    errors.push('harness.json : "sandbox" doit être un objet');
    return DEFAULT_SANDBOX;
  }
  let valid = true;
  if (value.kind !== undefined) {
    errors.push(
      'harness.json : "sandbox.kind" n\'existe plus : le bloc déclare une exigence { required, network, profile? }, pas un outil (ADR 0019) ; retirer "kind" et préciser required/network',
    );
    valid = false;
  }
  if (typeof value.required !== "boolean") {
    errors.push('harness.json : "sandbox.required" obligatoire et booléen (true ou false) — ADR 0019 : l\'exigence ne se devine pas');
    valid = false;
  }
  const rawNetwork = text(value.network);
  if (rawNetwork === undefined || !SANDBOX_NETWORKS.includes(rawNetwork as SandboxNetwork)) {
    errors.push(
      `harness.json : "sandbox.network": ${value.network === undefined ? "obligatoire" : `"${String(value.network)}" inconnu`} ; valeurs : ${SANDBOX_NETWORKS.join(", ")}`,
    );
    valid = false;
  }
  let profile: string | undefined;
  if (value.profile !== undefined) {
    profile = text(value.profile);
    if (profile === undefined) {
      errors.push('harness.json : "sandbox.profile" doit être une chaîne non vide (profil d\'image de l\'Exécuteur)');
      valid = false;
    }
  }
  const required = value.required === true;
  const network = (
    rawNetwork !== undefined && SANDBOX_NETWORKS.includes(rawNetwork as SandboxNetwork)
      ? rawNetwork
      : DEFAULT_SANDBOX.network
  ) as SandboxNetwork;
  if (!valid) return { required, network, ...(profile === undefined ? {} : { profile }) };
  if (!required) {
    warnings.push(
      `sandbox : required: false → run non sandboxé (network: "${network}") ; passer required à true pour exiger l'Exécuteur (ADR 0019)`,
    );
  }
  return { required, network, ...(profile === undefined ? {} : { profile }) };
};

const parseDispatch = (value: unknown, errors: Array<string>): DispatchCapabilities | undefined => {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push('harness.json : "dispatch" doit être un objet');
    return undefined;
  }
  const every = text(value.every);
  if (every === undefined) {
    errors.push('harness.json : "dispatch.every" doit être une chaîne non vide (ex. "2 minutes")');
  }
  const wip = value.wip;
  if (typeof wip !== "number" || !Number.isInteger(wip) || wip < 1) {
    errors.push('harness.json : "dispatch.wip" doit être un entier ≥ 1');
  }
  return { every: every ?? "", wip: typeof wip === "number" ? wip : 0 };
};

const parseRatchet = (
  value: unknown,
  errors: Array<string>,
): RatchetCapabilities | undefined => {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push('harness.json : "ratchet" doit être un objet');
    return undefined;
  }
  if (!Array.isArray(value.files) || value.files.length === 0) {
    errors.push('harness.json : "ratchet.files" obligatoire et non vide (baselines de dette, ex. "lint-baseline.tsv")');
    return undefined;
  }
  const files: Array<string> = [];
  value.files.forEach((entry, index) => {
    const parsed = text(entry);
    if (parsed === undefined) {
      errors.push(`harness.json : "ratchet.files[${index}]" doit être une chaîne non vide`);
      return;
    }
    if (
      parsed.startsWith("/") ||
      parsed.startsWith("~") ||
      parsed.split("/").includes("..") ||
      parsed.includes("\\")
    ) {
      errors.push(`harness.json : "ratchet.files[${index}]" doit être un chemin relatif au dépôt : "${parsed}"`);
      return;
    }
    if (!files.includes(parsed)) files.push(parsed);
  });
  return { files };
};

/** Valide un contrat déjà parsé ; `source` sert aux messages (fichier ou `<défauts>`). */
export const parseCapabilities = (raw: unknown, source = CAPABILITIES_FILE): CapabilitiesCheck => {
  if (!isRecord(raw)) return fail(source, `${CAPABILITIES_FILE} : objet JSON attendu`);
  if (raw.version === undefined) {
    return fail(source, `${CAPABILITIES_FILE} : "version" obligatoire (${CAPABILITIES_VERSION})`);
  }
  if (raw.version !== CAPABILITIES_VERSION) {
    return fail(
      source,
      `${CAPABILITIES_FILE} : version ${String(raw.version)} inconnue ; ce kit lit la version ${CAPABILITIES_VERSION} (mettre à jour le kit ou corriger le fichier)`,
    );
  }
  const errors: Array<string> = [];
  const warnings: Array<string> = [];
  const capabilities: Capabilities = {
    version: CAPABILITIES_VERSION,
    tickets: parseTickets(raw.tickets, errors),
    shots: parseShots(raw.shots, errors),
    ci: parseCi(raw.ci, errors),
    pr: parsePr(raw.pr, errors),
    sandbox: parseSandbox(raw.sandbox, errors, warnings),
    ...(raw.dispatch === undefined ? {} : { dispatch: parseDispatch(raw.dispatch, errors) }),
    ...(raw.ratchet === undefined ? {} : { ratchet: parseRatchet(raw.ratchet, errors) }),
  };
  return errors.length === 0
    ? { ok: true, source, capabilities, errors: [], warnings }
    : { ok: false, source, errors, warnings: [] };
};

const DEFAULT_SANDBOX_WARNING =
  'sandbox : harness.json absent → run non sandboxé (défaut required: false, network: "open") ; créer harness.json avec un bloc "sandbox" pour déclarer l\'exigence (ADR 0019)';

/** Lit `harness.json` à la racine du dépôt ; absent = défauts, jamais une erreur. */
export const readCapabilities = (repo: string): CapabilitiesCheck => {
  const file = join(repo, CAPABILITIES_FILE);
  if (!existsSync(file)) {
    return {
      ok: true,
      source: "défauts",
      capabilities: DEFAULT_CAPABILITIES,
      errors: [],
      warnings: [DEFAULT_SANDBOX_WARNING],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(file, `${CAPABILITIES_FILE} illisible : ${message}`);
  }
  return parseCapabilities(raw, file);
};

/**
 * Lit le contrat tel qu'il est sur une référence git (ex. la branche de base d'une PR), jamais sur
 * le checkout courant : `pr.gate` et `pr.merge` ne se choisissent pas depuis la branche de la PR.
 * Fichier absent sur la référence = défauts ; référence introuvable ou JSON illisible = erreur.
 */
export const readCapabilitiesAt = (repo: string, ref: string): CapabilitiesCheck => {
  const source = `${ref.trim() || "?"}:${CAPABILITIES_FILE}`;
  const rev = ref.trim();
  if (rev === "") return fail(source, `${CAPABILITIES_FILE}@${ref} : référence git vide`);
  const git = (args: ReadonlyArray<string>): string | undefined => {
    try {
      return execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      return undefined;
    }
  };
  if (git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]) === undefined) {
    return fail(source, `référence git « ${rev} » introuvable dans ${repo} (impossible de lire ${CAPABILITIES_FILE})`);
  }
  const shown = git(["show", `${rev}:${CAPABILITIES_FILE}`]);
  if (shown === undefined) {
    // Fichier absent de la référence : si le checkout est exactement cette référence (base servie,
    // fichier local non commité dans un dépôt de test), le lire ; sinon défauts, jamais la branche PR.
    const head = git(["rev-parse", "HEAD"])?.trim();
    const target = git(["rev-parse", `${rev}^{commit}`])?.trim();
    if (head !== undefined && target !== undefined && head === target) return readCapabilities(repo);
    return {
      ok: true,
      source: "défauts",
      capabilities: DEFAULT_CAPABILITIES,
      errors: [],
      warnings: [DEFAULT_SANDBOX_WARNING],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(shown);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(source, `${CAPABILITIES_FILE} illisible sur ${rev} : ${message}`);
  }
  return parseCapabilities(raw, source);
};

export interface ContractCommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ContractCommandRunner {
  (command: string, args: ReadonlyArray<string>, cwd: string): Promise<ContractCommandResult>;
}

export interface ValidateContractOptions {
  readonly remote?: string;
  readonly recipes?: ReadonlyArray<string>;
  readonly run?: ContractCommandRunner;
  /** Environnement de détection (`GITLAB_HOSTS`) ; défaut `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Extrait `{ host, path }` d'un remote Git (https, ssh ou scp-like), ou `undefined`. */
export const parseRemote = (remote: string): { readonly host: string; readonly path: string } | undefined => {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/]+@)([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(remote.trim());
  if (m === null) return undefined;
  return { host: m[1] ?? "", path: m[2] ?? "" };
};

/** Hôte GitLab : `gitlab.com`, tout hôte contenant « gitlab », ou déclaré dans `GITLAB_HOSTS` (casse ignorée). */
export const isGitlabHost = (
  host: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean => {
  const normalized = host.toLowerCase();
  const declared = (env.GITLAB_HOSTS ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((entry) => entry.toLowerCase());
  return normalized.includes("gitlab") || declared.includes(normalized);
};

/** Un remote peut embarquer des identifiants (`https://user:token@…`) : ne jamais les recopier dans une erreur. */
const redactRemote = (remote: string): string => remote.replace(/\/\/[^@/]+@/, "//");

const defaultRun: ContractCommandRunner = (command, args, cwd) =>
  new Promise((done, fail) => {
    execFile(
      command,
      [...args],
      { cwd, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) return done({ code: 0, stdout, stderr });
        if (typeof error.code === "number") return done({ code: error.code, stdout, stderr });
        if (error.killed) return done({ code: 124, stdout, stderr: `${stderr}\n[timeout]` });
        fail(new Error(`${command} : ${error.message}`));
      },
    );
  });

const JUST_VALUE_FLAGS = new Set([
  "-f",
  "--justfile",
  "-d",
  "--working-directory",
  "-F",
  "--dotenv-filename",
  "-E",
  "--dotenv-path",
  "--color",
  "--shell",
  "--shell-arg",
  "--chooser",
  "--tempdir",
  "--group",
  "--jobs",
  "--alias-style",
  "--ceiling",
  "--command-color",
  "--cygpath",
  "--dotenv-command",
  "--dump-format",
  "--evaluate-format",
  "--indentation",
  "--justfile-name",
  "--list-heading",
  "--list-prefix",
]);

const isEnvAssign = (token: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);

/** Nom de recette invoqué si la commande appelle `just <recette> …`, sinon `undefined`. */
const justRecipeName = (command: string): string | undefined => {
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && isEnvAssign(tokens[i] ?? "")) i++;
  const bin = tokens[i];
  if (bin === undefined || !/^(.+\/)?just$/.test(bin)) return undefined;
  i++;
  while (i < tokens.length) {
    const token = tokens[i] ?? "";
    if (token === "--set") {
      i += 3;
      continue;
    }
    if (JUST_VALUE_FLAGS.has(token)) {
      i += 2;
      continue;
    }
    if (token.startsWith("-") || isEnvAssign(token)) {
      i++;
      continue;
    }
    return token;
  }
  return undefined;
};

const hasGithubWorkflows = (repo: string): boolean => {
  const dir = join(repo, ".github", "workflows");
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
  return readdirSync(dir).some((entry) => {
    if (!/\.ya?ml$/i.test(entry)) return false;
    const full = join(dir, entry);
    return existsSync(full) && statSync(full).isFile();
  });
};

/** Fichiers du dépôt, chemins relatifs en `/`, hors `.git` et `node_modules` (assez pour les globs UI). */
const repoFiles = (repo: string): ReadonlyArray<string> => {
  const out: Array<string> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(relative(repo, full).split(sep).join("/"));
    }
  };
  walk(repo);
  return out;
};

/** Un glob `shots.uiPaths` matche-t-il au moins un fichier du dépôt (mêmes règles que le trigger) ? */
export const matchesUiPath = (file: string, pattern: string): boolean => {
  try {
    return matchesGlob(file, pattern.replace(/^\.\//, ""));
  } catch {
    return false;
  }
};

const uiPathWarnings = (repo: string, shots: ShotsCapabilities): ReadonlyArray<string> => {
  if (shots.kind !== "recipe" || shots.uiPaths === undefined) return [];
  const files = repoFiles(repo);
  const warnings: Array<string> = [];
  for (const glob of shots.uiPaths) {
    if (!files.some((file) => matchesUiPath(file, glob))) {
      warnings.push(
        `harness.json : "shots.uiPaths" : le glob « ${glob} » ne correspond à aucun fichier du dépôt — la passe de design serait sautée en silence ; corriger le glob (cf. maisonnee#70)`,
      );
    }
  }
  return warnings;
};

interface RecipeRef {
  readonly field: string;
  readonly recipe: string;
}

const collectNeededRecipes = (caps: Capabilities, errors: Array<string>): Array<RecipeRef> => {
  const refs: Array<RecipeRef> = [];
  if (caps.shots.kind === "recipe") {
    const tokens = caps.shots.run.trim().split(/\s+/).filter(Boolean);
    const recipe = justRecipeName(caps.shots.run) ?? (!/^(.+\/)?just$/.test(tokens[0] ?? "") ? tokens[0] : undefined);
    if (!recipe) {
      errors.push(`${CAPABILITIES_FILE} : "shots.run" doit nommer une recette just (${caps.shots.run})`);
    } else {
      refs.push({ field: "shots.run", recipe });
    }
  }
  if (caps.ci.kind === "recipe") {
    const status = justRecipeName(caps.ci.status);
    if (status !== undefined) refs.push({ field: "ci.status", recipe: status });
    if (caps.ci.logs !== undefined) {
      const logs = justRecipeName(caps.ci.logs);
      if (logs !== undefined) refs.push({ field: "ci.logs", recipe: logs });
    }
  }
  if (caps.tickets.kind === "recipe") {
    for (const key of TICKET_RECIPE_COMMANDS) {
      const recipe = justRecipeName(caps.tickets.recipe[key]);
      if (recipe !== undefined) refs.push({ field: `tickets.${key}`, recipe });
    }
    if (caps.tickets.recipe.fail !== undefined) {
      const recipe = justRecipeName(caps.tickets.recipe.fail);
      if (recipe !== undefined) refs.push({ field: "tickets.fail", recipe });
    }
  }
  return refs;
};

/** Valide le contrat (`harness.json`) ET sa cohérence avec le dépôt (remote, workflows, recettes `just`). */
export const validateProjectContract = async (
  repo: string,
  options: ValidateContractOptions = {},
): Promise<CapabilitiesCheck> => {
  const file = join(repo, CAPABILITIES_FILE);
  if (!existsSync(repo) || !statSync(repo).isDirectory()) {
    return fail(file, `dossier du dépôt introuvable : ${repo}`);
  }
  const base = readCapabilities(repo);
  if (!base.ok || base.capabilities === undefined) return base;

  const caps = base.capabilities;
  const run = options.run ?? defaultRun;
  const errors: Array<string> = [];
  let remote: string | undefined;
  const remoteUrl = async (): Promise<string> => {
    if (remote !== undefined) return remote;
    remote =
      options.remote ??
      (await (async () => {
        const res = await run("git", ["remote", "get-url", "origin"], repo);
        return res.code === 0 ? res.stdout.trim() : "";
      })());
    return remote;
  };

  if (caps.tickets.kind === "github") {
    const found = await remoteUrl();
    if (parseRemote(found)?.host !== "github.com") {
      errors.push(
        `${CAPABILITIES_FILE} : "tickets.kind": "github" exige un remote github.com (trouvé : ${found || "aucun"}) — corriger ${CAPABILITIES_FILE} ou le remote git origin`,
      );
    }
  }

  if (caps.ci.kind === "github-actions" && !hasGithubWorkflows(repo)) {
    errors.push(
      `${CAPABILITIES_FILE} : "ci.kind": "github-actions" exige au moins un fichier workflow (.yml/.yaml) sous .github/workflows/ — créer le workflow ou corriger ${CAPABILITIES_FILE}`,
    );
  }

  if (caps.ci.kind === "gitlab-ci") {
    const found = await remoteUrl();
    const host = parseRemote(found)?.host;
    if (host === undefined || !isGitlabHost(host, options.env)) {
      errors.push(
        `${CAPABILITIES_FILE} : "ci.kind": "gitlab-ci" exige un remote GitLab (trouvé : ${redactRemote(found) || "aucun"}) — corriger ${CAPABILITIES_FILE}, le remote git origin, ou déclarer l'hôte dans GITLAB_HOSTS s'il est auto-hébergé`,
      );
    }
    const pipelineFile = join(repo, ".gitlab-ci.yml");
    if (!existsSync(pipelineFile) || !statSync(pipelineFile).isFile()) {
      errors.push(
        `${CAPABILITIES_FILE} : "ci.kind": "gitlab-ci" exige un fichier .gitlab-ci.yml à la racine — créer le pipeline ou corriger ${CAPABILITIES_FILE}`,
      );
    }
  }

  if (caps.ratchet !== undefined) {
    if (caps.dispatch === undefined) {
      errors.push(
        `${CAPABILITIES_FILE} : "ratchet" exige un bloc "dispatch" (le tick de dispatch est l'horloge du ratchet quotidien) — ajouter "dispatch" ou retirer "ratchet"`,
      );
    }
    for (const file of caps.ratchet.files) {
      const full = join(repo, file);
      if (!existsSync(full) || !statSync(full).isFile()) {
        errors.push(
          `${CAPABILITIES_FILE} : "ratchet.files" : le fichier « ${file} » est absent du dépôt — enregistrer la baseline dans le Projet (just debt-init) ou corriger ${CAPABILITIES_FILE}`,
        );
      }
    }
  }

  const neededRecipes = collectNeededRecipes(caps, errors);
  if (neededRecipes.length > 0) {
    let available: ReadonlyArray<string> | undefined = options.recipes;
    if (available === undefined) {
      const summary = await run("just", ["--summary"], repo);
      if (summary.code !== 0) {
        const detail = summary.stderr.trim() || summary.stdout.trim() || `code ${summary.code}`;
        errors.push(
          `${CAPABILITIES_FILE} : impossible de lister les recettes just (just --summary → ${detail}) pour vérifier : ${neededRecipes.map((r) => `${r.field} (${r.recipe})`).join(", ")}`,
        );
      } else {
        available = summary.stdout.trim().split(/\s+/).filter(Boolean);
      }
    }
    if (available !== undefined) {
      const known = new Set(available);
      for (const { field, recipe } of neededRecipes) {
        if (!known.has(recipe)) {
          errors.push(
            `${CAPABILITIES_FILE} : "${field}" référence la recette just « ${recipe} » absente de justfile — ajouter la recette « ${recipe} » ou corriger ${CAPABILITIES_FILE}`,
          );
        }
      }
    }
  }

  const warnings = [...base.warnings, ...uiPathWarnings(repo, caps.shots)];
  return errors.length === 0
    ? { ...base, warnings }
    : { ok: false, source: base.source, errors, warnings: [] };
};
