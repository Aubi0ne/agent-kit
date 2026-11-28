/**
 * Contrat de capacités d'un dépôt cible (`harness.json`), lu par le harness.
 *
 * Absent, le fichier produit les défauts historiques : ticket fichier, pas de shots, pas de CI,
 * gate humain avant PR, dispatch manuel. Partiel, chaque section absente reprend son défaut. `kind` inconnu, version
 * future ou recette incomplète sont des erreurs actionnables, rendues avant le worktree.
 *
 * Aucune dépendance, aucun import de moteur (ADR 0001) : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CAPABILITIES_FILE = "harness.json";
export const CAPABILITIES_VERSION = 1;

export const TICKET_KINDS = ["files", "github", "recipe"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

export const SHOTS_KINDS = ["none", "recipe"] as const;
export type ShotsKind = (typeof SHOTS_KINDS)[number];

export const SHOTS_PUBLISH = ["none", "orphan-branch", "pr-comment"] as const;
export type ShotsPublish = (typeof SHOTS_PUBLISH)[number];

export const CI_KINDS = ["none", "github-actions", "recipe"] as const;
export type CiKind = (typeof CI_KINDS)[number];

/** `human` : validation avant toute PR. `auto` : PR ouverte seule, l'humain garde le merge. */
export const PR_GATES = ["human", "auto"] as const;
export type PrGate = (typeof PR_GATES)[number];

export interface TicketLabels {
  readonly inProgress: string;
  readonly prOpen: string;
  readonly failed: string;
}

/** Commandes de la recette ticket : chacune écrit un JSON dans `{out}` (protocole `recipe`). */
export interface TicketRecipe {
  readonly list: string;
  readonly fetch: string;
  readonly isDone: string;
  readonly claim: string;
  readonly release: string;
  readonly linkPr: string;
}

interface TicketBase {
  readonly label: string;
  readonly blockedBy: string;
  readonly labels: TicketLabels;
}

export type TicketsCapabilities =
  | (TicketBase & { readonly kind: "files" })
  | (TicketBase & { readonly kind: "github" })
  | (TicketBase & { readonly kind: "recipe"; readonly recipe: TicketRecipe });

export type ShotsCapabilities =
  | { readonly kind: "none" }
  | { readonly kind: "recipe"; readonly run: string; readonly publish: ShotsPublish };

export type CiCapabilities =
  | { readonly kind: "none" }
  | { readonly kind: "github-actions" }
  | { readonly kind: "recipe"; readonly status: string; readonly logs?: string };

export interface PrCapabilities {
  readonly gate: PrGate;
}

export interface DispatchCapabilities {
  readonly every: string;
  readonly wip: number;
}

export interface Capabilities {
  readonly version: typeof CAPABILITIES_VERSION;
  readonly tickets: TicketsCapabilities;
  readonly shots: ShotsCapabilities;
  readonly ci: CiCapabilities;
  readonly pr: PrCapabilities;
  /** Absent = démarrage manuel uniquement. */
  readonly dispatch?: DispatchCapabilities;
}

export interface CapabilitiesCheck {
  readonly ok: boolean;
  /** `défauts` si le fichier est absent, sinon son chemin. */
  readonly source: string;
  readonly capabilities?: Capabilities;
  readonly errors: ReadonlyArray<string>;
}

const DEFAULT_LABELS: TicketLabels = {
  inProgress: "agent:in-progress",
  prOpen: "agent:pr-open",
  failed: "agent:failed",
};

export const DEFAULT_CAPABILITIES: Capabilities = {
  version: CAPABILITIES_VERSION,
  tickets: { kind: "files", label: "ready-for-agent", blockedBy: "Bloqué par :", labels: DEFAULT_LABELS },
  shots: { kind: "none" },
  ci: { kind: "none" },
  pr: { gate: "human" },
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
  return recipe;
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
  return { kind: "recipe", run: run ?? "", publish: (rawPublish as ShotsPublish | undefined) ?? "none" };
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
  const gate = value.gate === undefined ? DEFAULT_CAPABILITIES.pr.gate : text(value.gate);
  if (gate === undefined || !PR_GATES.includes(gate as PrGate)) {
    errors.push(`harness.json : "pr.gate": "${String(value.gate)}" inconnu ; valeurs : ${PR_GATES.join(", ")}`);
    return DEFAULT_CAPABILITIES.pr;
  }
  return { gate: gate as PrGate };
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
  const capabilities: Capabilities = {
    version: CAPABILITIES_VERSION,
    tickets: parseTickets(raw.tickets, errors),
    shots: parseShots(raw.shots, errors),
    ci: parseCi(raw.ci, errors),
    pr: parsePr(raw.pr, errors),
    ...(raw.dispatch === undefined ? {} : { dispatch: parseDispatch(raw.dispatch, errors) }),
  };
  return errors.length === 0
    ? { ok: true, source, capabilities, errors: [] }
    : { ok: false, source, errors };
};

/** Lit `harness.json` à la racine du dépôt ; absent = défauts, jamais une erreur. */
export const readCapabilities = (repo: string): CapabilitiesCheck => {
  const file = join(repo, CAPABILITIES_FILE);
  if (!existsSync(file)) {
    return { ok: true, source: "défauts", capabilities: DEFAULT_CAPABILITIES, errors: [] };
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
