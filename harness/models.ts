/**
 * Routage optionnel des modèles de workflows (`models.json` du Home Repo).
 *
 * Absent, aucun modèle n'est imposé : chaque agent hérite du défaut du projet dans le moteur.
 * Présent, la résolution suit l'ordre :
 *   1. `projects[project].roles[role]`
 *   2. `projects[project].default`
 *   3. `roles[role]`
 *   4. `default`
 *   5. `undefined` (défaut du moteur)
 *
 * Aucune dépendance, aucun import de moteur (ADR 0001) : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MODELS_FILE = "models.json";
export const MODELS_VERSION = 1;

export const WORKFLOW_ROLES = ["implement", "verify", "review", "analyse"] as const;
export type WorkflowRole = (typeof WORKFLOW_ROLES)[number];

export type ModelOptionValue = string | boolean;

export interface ModelSpec {
  readonly provider: string;
  readonly model: string;
  readonly options?: Readonly<Record<string, ModelOptionValue>>;
}

export interface RoleModels {
  readonly default?: ModelSpec;
  readonly roles?: Readonly<Partial<Record<WorkflowRole, ModelSpec>>>;
}

export interface ModelsConfig extends RoleModels {
  readonly version: typeof MODELS_VERSION;
  readonly projects?: Readonly<Record<string, RoleModels>>;
}

export interface ModelsCheck {
  readonly ok: boolean;
  /** `défauts` si le fichier est absent, sinon son chemin. */
  readonly source: string;
  readonly config?: ModelsConfig;
  readonly errors: ReadonlyArray<string>;
}

const TOP_KEYS = new Set(["version", "default", "roles", "projects"]);
const ROLE_MODELS_KEYS = new Set(["default", "roles"]);
const SPEC_KEYS = new Set(["provider", "model", "options"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const fail = (source: string, ...errors: ReadonlyArray<string>): ModelsCheck => ({
  ok: false,
  source,
  errors,
});

const parseOptions = (
  value: unknown,
  path: string,
  errors: Array<string>,
): Readonly<Record<string, ModelOptionValue>> | undefined => {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}.options" doit être un objet`);
    return undefined;
  }
  const out: Record<string, ModelOptionValue> = {};
  for (const [rawKey, rawVal] of Object.entries(value)) {
    const key = text(rawKey);
    if (key === undefined) {
      errors.push(`${MODELS_FILE} : "${path}.options" contient une clé vide`);
      continue;
    }
    if (typeof rawVal === "boolean") {
      out[key] = rawVal;
      continue;
    }
    const str = text(rawVal);
    if (str === undefined) {
      errors.push(`${MODELS_FILE} : "${path}.options.${rawKey}" doit être une chaîne non vide ou un booléen`);
      continue;
    }
    out[key] = str;
  }
  return Object.keys(out).length === 0 ? undefined : out;
};

const parseModelSpec = (value: unknown, path: string, errors: Array<string>): ModelSpec | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être un objet`);
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!SPEC_KEYS.has(key)) {
      errors.push(`${MODELS_FILE} : "${path}.${key}" inconnu ; clés autorisées : provider, model, options`);
    }
  }
  const provider = text(value.provider);
  if (provider === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.provider" doit être une chaîne non vide`);
  }
  const model = text(value.model);
  if (model === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.model" doit être une chaîne non vide`);
  }
  const options = parseOptions(value.options, path, errors);
  if (provider === undefined || model === undefined) return undefined;
  return options === undefined ? { provider, model } : { provider, model, options };
};

const parseRoleFields = (record: Record<string, unknown>, prefix: string, errors: Array<string>): RoleModels => {
  const path = (field: string): string => (prefix ? `${prefix}.${field}` : field);
  const def = record.default === undefined ? undefined : parseModelSpec(record.default, path("default"), errors);
  let roles: Partial<Record<WorkflowRole, ModelSpec>> | undefined;
  if (record.roles !== undefined) {
    if (!isRecord(record.roles)) {
      errors.push(`${MODELS_FILE} : "${path("roles")}" doit être un objet`);
    } else {
      const parsed: Partial<Record<WorkflowRole, ModelSpec>> = {};
      for (const [role, specRaw] of Object.entries(record.roles)) {
        if (!WORKFLOW_ROLES.includes(role as WorkflowRole)) {
          errors.push(
            `${MODELS_FILE} : "${path(`roles.${role}`)}" rôle inconnu ; valeurs : ${WORKFLOW_ROLES.join(", ")}`,
          );
          continue;
        }
        const spec = parseModelSpec(specRaw, path(`roles.${role}`), errors);
        if (spec !== undefined) parsed[role as WorkflowRole] = spec;
      }
      if (Object.keys(parsed).length > 0) roles = parsed;
    }
  }
  return {
    ...(def === undefined ? {} : { default: def }),
    ...(roles === undefined ? {} : { roles }),
  };
};

const parseRoleModels = (value: unknown, prefix: string, errors: Array<string>): RoleModels | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${prefix}" doit être un objet`);
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!ROLE_MODELS_KEYS.has(key)) {
      errors.push(`${MODELS_FILE} : "${prefix}.${key}" inconnu ; clés autorisées : default, roles`);
    }
  }
  return parseRoleFields(value, prefix, errors);
};

/** Valide une configuration de modèles déjà parsée ; `source` sert aux messages. */
export const parseModelsConfig = (raw: unknown, source = MODELS_FILE): ModelsCheck => {
  if (!isRecord(raw)) return fail(source, `${MODELS_FILE} : objet JSON attendu`);
  if (raw.version === undefined) {
    return fail(source, `${MODELS_FILE} : "version" obligatoire (${MODELS_VERSION})`);
  }
  if (raw.version !== MODELS_VERSION) {
    return fail(
      source,
      `${MODELS_FILE} : version ${String(raw.version)} inconnue ; ce kit lit la version ${MODELS_VERSION} (mettre à jour le kit ou corriger le fichier)`,
    );
  }
  const errors: Array<string> = [];
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.has(key)) {
      errors.push(`${MODELS_FILE} : clé racine "${key}" inconnue ; clés autorisées : version, default, roles, projects`);
    }
  }
  const rootRoles = parseRoleFields(raw, "", errors);
  let projects: Record<string, RoleModels> | undefined;
  if (raw.projects !== undefined) {
    if (!isRecord(raw.projects)) {
      errors.push(`${MODELS_FILE} : "projects" doit être un objet`);
    } else {
      const parsed: Record<string, RoleModels> = {};
      for (const [name, entry] of Object.entries(raw.projects)) {
        const cleanName = text(name);
        if (cleanName === undefined) {
          errors.push(`${MODELS_FILE} : "projects" contient un nom de projet vide`);
          continue;
        }
        const roleModels = parseRoleModels(entry, `projects.${name}`, errors);
        if (roleModels !== undefined) parsed[cleanName] = roleModels;
      }
      if (Object.keys(parsed).length > 0) projects = parsed;
    }
  }
  if (errors.length > 0) return { ok: false, source, errors };
  const config: ModelsConfig = {
    version: MODELS_VERSION,
    ...rootRoles,
    ...(projects === undefined ? {} : { projects }),
  };
  return { ok: true, source, config, errors: [] };
};

/** Lit `$AGENT_HOME/models.json` ; absent = succès sans surcharges, jamais une erreur. */
export const readModelsConfig = (homeDir: string): ModelsCheck => {
  const file = join(homeDir, MODELS_FILE);
  if (!existsSync(file)) {
    return { ok: true, source: "défauts", errors: [] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(file, `${MODELS_FILE} illisible : ${message}`);
  }
  return parseModelsConfig(raw, file);
};

/** Résout la spécification de modèle pour un rôle (et un projet optionnel) selon la priorité configurée. */
export const resolveModel = (
  config: ModelsConfig | undefined,
  role: WorkflowRole,
  project?: string,
): ModelSpec | undefined => {
  if (config === undefined) return undefined;
  const projectEntry = project === undefined ? undefined : config.projects?.[project];
  return projectEntry?.roles?.[role] ?? projectEntry?.default ?? config.roles?.[role] ?? config.default;
};
