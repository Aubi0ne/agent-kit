/**
 * Quotas des modèles : classer l'échec d'un agent, déduire le compartiment de quota d'un modèle et
 * partager un refroidissement borné entre les runs.
 *
 * Un provider peut vendre plusieurs modèles sur le même quota : OpenCode Go tient un seul pot pour
 * tous les modèles payants (les gratuits n'y comptent pas), Antigravity sépare Gemini et Claude, et
 * Claude Code n'a qu'un compartiment. Un modèle en `usage_limit` refroidit donc son compartiment,
 * pas seulement son provider : basculer sur un autre modèle du même pot ne libère rien.
 *
 * Le refroidissement est un journal append-only dans `core.stateDir()` : chaque ligne marque un
 * compartiment jusqu'à une borne, une ligne de levée le retire. Les runs concurrents n'écrasent donc
 * pas leurs écritures respectives. Aucune dépendance, aucun import de bibliothèque de workflows (ADR 0001).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateDir } from "./core.ts";
import type { ModelSpec } from "./models.ts";

export const QUOTA_STATE_FILE = "quota-cooldowns.jsonl";

/**
 * Durée d'évitement d'un compartiment épuisé. Elle couvre la plus longue fenêtre documentée (5 h
 * glissantes côté Claude et OpenCode Go) : un compartiment se libère au plus tard à la fin de sa
 * fenêtre, sans retaper le quota à chaque étape du run.
 */
export const QUOTA_COOLDOWN_MS = 5 * 60 * 60 * 1000;

export const AGENT_FAILURE_CLASSES = ["usage_limit", "transient", "other"] as const;
export type AgentFailureClass = (typeof AGENT_FAILURE_CLASSES)[number];

interface FailureFacts {
  readonly texts: Array<string>;
  readonly classes: Array<string>;
  readonly codes: Array<string>;
  retryable: boolean | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Collecte bornée des textes, classes et codes d'une erreur T3 (texte, Error, objet structuré). */
const collectFailure = (
  value: unknown,
  facts: FailureFacts,
  seen: WeakSet<object>,
  depth = 0,
): void => {
  if (depth > 6 || value === undefined || value === null) return;
  if (typeof value === "string") {
    facts.texts.push(value);
    return;
  }
  if (typeof value === "number") {
    facts.texts.push(String(value));
    return;
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (value instanceof Error) {
    facts.texts.push(value.message);
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectFailure(entry, facts, seen, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of ["class", "kind", "category", "type"] as const) {
    if (typeof record[key] === "string") facts.classes.push(record[key].toLowerCase());
  }
  for (const key of ["code", "status", "statusCode", "error_status", "api_error_status"] as const) {
    const raw = record[key];
    if (typeof raw === "string" || typeof raw === "number") facts.codes.push(String(raw));
  }
  if (typeof record.retryable === "boolean") facts.retryable = record.retryable;
  for (const key of ["reason", "message", "detail", "error", "cause", "failure", "output", "text", "body", "api_error"] as const) {
    if (record[key] !== undefined) collectFailure(record[key], facts, seen, depth + 1);
  }
};

const hasClass = (facts: FailureFacts, ...needles: ReadonlyArray<string>): boolean =>
  facts.classes.some((name) => needles.some((needle) => name.includes(needle)));

// « You've hit your 5-hour limit », « Resets at … », « quota épuisé » : les fenêtres annoncées par
// Claude, Antigravity et OpenCode Go. Un nombre 429 ne compte que dans un contexte d'erreur ou de
// code HTTP : « 429 assertions » n'est pas un quota.
const USAGE_LIMIT_TEXT =
  /(?:usage|rate)[\s_-]*limit|\bhit your [^\n.]{0,48}\blimit\b|\blimit (?:will reset|resets|reset)\b|quota(?:[\s_-]*(?:exceeded|exhausted|reached|limit))?|insufficient[\s_-]*quota|resource[\s_-]*exhausted|too many requests|throttl(?:ed|ing)|out of credits|credits? (?:exhausted|exceeded)|payment required|\(\s*429\s*\)|\b(?:error|http|status|code)[\s:_(-]*429\b|\b429\s+(?:too many requests|rate[\s_-]*limit)/i;
const USAGE_LIMIT_CODE = /(?:^|\D)429(?:\D|$)/;
const TRANSIENT_TEXT =
  /\b(?:timeout|timed out|etimedout|econnreset|econnrefused|econnaborted|epipe|socket hang up|network error|connection (?:reset|refused|lost|closed)|temporarily unavailable|service unavailable|bad gateway|gateway timeout|overloaded|try again|retry(?:ing)?|interrupted|cut short|could not be started)\b/i;

/**
 * Classe un échec d'agent : `usage_limit` justifie une bascule de modèle, `transient` garde la
 * relance sur place, `other` suit le comportement actuel. Accepte le `reason` de `agent.try`, un
 * message de thread T3, ou un objet typé `{ class, message, code, retryable }`.
 */
export const classifyAgentFailure = (failure: unknown): AgentFailureClass => {
  const facts: FailureFacts = { texts: [], classes: [], codes: [], retryable: undefined };
  collectFailure(failure, facts, new WeakSet<object>());
  if (hasClass(facts, "usage_limit", "usage-limit", "rate_limit", "rate-limit", "quota_exceeded", "insufficient_quota")) {
    return "usage_limit";
  }
  if (facts.codes.some((code) => USAGE_LIMIT_CODE.test(code))) return "usage_limit";
  const text = [...facts.texts, ...facts.codes].join("\n");
  if (USAGE_LIMIT_TEXT.test(text)) return "usage_limit";
  if (hasClass(facts, "transport_error", "timeout", "transient")) return "transient";
  if (facts.retryable === true && hasClass(facts, "provider_error")) return "transient";
  if (TRANSIENT_TEXT.test(text)) return "transient";
  return "other";
};

const FREE_MODEL = /(?:^|[-_/])free(?:$|[-_/])|^opencode-go\/beam-contributor$|^beam-contributor$/i;

/**
 * Compartiment de quota d'un modèle, ou `undefined` quand il n'en consomme aucun (modèle gratuit).
 * OpenCode Go : un pot commun pour tous les modèles payants. Antigravity : Gemini et Claude séparés.
 * Les autres providers restent un compartiment par provider, fermé par défaut.
 */
export const quotaCompartment = (spec: ModelSpec): string | undefined => {
  const provider = spec.provider.trim().toLowerCase();
  const model = spec.model.trim().toLowerCase();
  if (provider === "opencode" || provider === "opencode-go") {
    const go = provider === "opencode-go" || model.startsWith("opencode-go/");
    if (FREE_MODEL.test(model)) return undefined;
    return go ? "opencode-go" : "opencode";
  }
  if (provider === "claudeagent" || provider === "claude-agent" || provider === "claude") {
    return "claude-code";
  }
  if (provider === "antigravity" || provider === "antigravity-agent") {
    if (model.includes("claude")) return "antigravity-claude";
    if (model.includes("gemini")) return "antigravity-gemini";
    return "antigravity";
  }
  return `provider:${provider || "inconnu"}`;
};

/** Vrai quand le compartiment du modèle est encore refroidi. */
export const isQuotaCooling = (spec: ModelSpec, cooling: ReadonlySet<string>): boolean => {
  const compartment = quotaCompartment(spec);
  return compartment !== undefined && cooling.has(compartment);
};

/** Modèles disponibles, dans l'ordre déclaré ; un modèle gratuit reste toujours disponible. */
export const availableModels = (
  models: ReadonlyArray<ModelSpec>,
  cooling: ReadonlySet<string>,
): ReadonlyArray<ModelSpec> => models.filter((spec) => !isQuotaCooling(spec, cooling));

/** Raison de pause quand aucun secours n'est disponible : explicite, sans boucle. */
export const quotaExhaustedReason = (models: ReadonlyArray<ModelSpec>): string => {
  const unique = [...new Set(models.map((spec) => `${spec.provider}/${spec.model}`))];
  return unique.length === 0
    ? "quotas épuisés : aucun modèle disponible (aucun secours configuré)"
    : `quotas épuisés : ${unique.join(", ")} ; run en pause, il reprendra après le reset ou un resume`;
};

interface CooldownRecord {
  readonly compartment?: unknown;
  readonly until?: unknown;
  readonly clear?: unknown;
  readonly at?: unknown;
}

const quotaStateFile = (dir: string): string => join(dir, QUOTA_STATE_FILE);

/**
 * Compartiments encore refroidis à `now`, relus depuis `dir` (défaut `core.stateDir()`).
 * Le journal est append-only : la dernière levée gagne, sinon la borne la plus lointaine.
 */
export const activeQuotaCooldowns = (now = Date.now(), dir = stateDir()): ReadonlyArray<string> => {
  const file = quotaStateFile(dir);
  if (!existsSync(file)) return [];
  let source = "";
  try {
    source = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const untils = new Map<string, number>();
  for (const line of source.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let record: CooldownRecord;
    try {
      record = JSON.parse(line) as CooldownRecord;
    } catch {
      continue;
    }
    if (!isRecord(record)) continue;
    const compartment = typeof record.compartment === "string" ? record.compartment.trim() : "";
    if (compartment === "") continue;
    if (record.clear === true) {
      untils.delete(compartment);
      continue;
    }
    if (typeof record.until !== "string") continue;
    const until = Date.parse(record.until);
    if (!Number.isFinite(until)) continue;
    const previous = untils.get(compartment);
    if (previous === undefined || until > previous) untils.set(compartment, until);
  }
  return [...untils.entries()]
    .filter(([, until]) => until > now)
    .map(([compartment]) => compartment)
    .sort();
};

const appendCooldown = (dir: string, record: Readonly<Record<string, unknown>>): void => {
  const file = quotaStateFile(dir);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
};

/** Marque le compartiment du modèle épuisé jusqu'à `now + durationMs` (défaut 5 h). */
export const markQuotaExhausted = (
  spec: ModelSpec,
  now = Date.now(),
  dir = stateDir(),
  durationMs = QUOTA_COOLDOWN_MS,
): void => {
  const compartment = quotaCompartment(spec);
  if (compartment === undefined) return;
  const duration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : QUOTA_COOLDOWN_MS;
  appendCooldown(dir, {
    compartment,
    until: new Date(now + duration).toISOString(),
    at: new Date(now).toISOString(),
  });
};

/** Lève le refroidissement d'un compartiment (un appel au même pot a réussi). */
export const clearQuotaCooldown = (spec: ModelSpec, now = Date.now(), dir = stateDir()): void => {
  const compartment = quotaCompartment(spec);
  if (compartment === undefined) return;
  appendCooldown(dir, { compartment, clear: true, at: new Date(now).toISOString() });
};
