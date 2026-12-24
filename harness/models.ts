/**
 * Routage des modèles de workflows et matrice de délégation (`models.json` du Home Repo).
 *
 * Absent, aucun modèle n'est imposé : chaque agent hérite du défaut du projet dans le moteur.
 * Présent, la résolution du modèle principal suit l'ordre :
 *   1. `projects[project].roles[role]`
 *   2. `projects[project].default`
 *   3. `roles[role]`
 *   4. `default`
 *   5. `undefined` (défaut du moteur)
 * Le fallback est la liste ordonnée de la spec qui fournit le principal : il n'est pas hérité d'un
 * niveau moins spécifique. Les rôles optionnels `design-review` et `verify-ui` replient sur `review`
 * s'ils ne sont déclarés nulle part.
 *
 * La section `delegation` décrit la matrice humaine (catégories, pièges à quota, exploration
 * gratuite) ; les workflows ne la lisent pas. `renderModelsMarkdown` la rend en Markdown.
 *
 * Version 2 : `allow` est une liste blanche fermée de couples provider/modèle exacts ; déclarée,
 * elle s'applique à tout routage (default, roles, projects, boosts, fallbacks), et `policy:
 * "regulated"` la rend obligatoire. Sans elle, le comportement historique reste inchangé.
 *
 * Versions : la version 1 (sans fallback ni délégation) reste lisible ; ses champs v2 sont refusés
 * avec un message qui demande de passer `"version": 2`.
 *
 * Aucune dépendance, aucun import de moteur (ADR 0001) : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MODELS_FILE = "models.json";
export const MODELS_VERSION = 2;
export const SUPPORTED_MODELS_VERSIONS = [1, 2] as const;
export type ModelsVersion = (typeof SUPPORTED_MODELS_VERSIONS)[number];

export const WORKFLOW_ROLES = ["implement", "verify", "verify-ui", "review", "design-review", "analyse"] as const;
export type WorkflowRole = (typeof WORKFLOW_ROLES)[number];

export type ModelOptionValue = string | boolean;

export interface ModelSpec {
  readonly provider: string;
  readonly model: string;
  readonly options?: Readonly<Record<string, ModelOptionValue>>;
}

/** Spec de rôle : le modèle principal et sa liste ordonnée de secours (version 2). */
export interface RoleModelSpec extends ModelSpec {
  readonly fallback?: ReadonlyArray<ModelSpec>;
}

export interface RoleModels {
  readonly default?: RoleModelSpec;
  readonly roles?: Readonly<Partial<Record<WorkflowRole, RoleModelSpec>>>;
}

/** Entrée humaine d'une catégorie de délégation (`label` et `note` sont rendus, pas routés). */
export interface DelegationModel extends ModelSpec {
  readonly label?: string;
  readonly note?: string;
}

/** Modèle piège à quota : la raison est rendue à côté du modèle. */
export interface DelegationAvoid extends ModelSpec {
  readonly label?: string;
  readonly reason: string;
}

export interface DelegationCategory {
  readonly id: string;
  readonly label: string;
  readonly primary: ReadonlyArray<DelegationModel>;
  readonly fallback?: ReadonlyArray<DelegationModel>;
  readonly notes?: ReadonlyArray<string>;
}

export interface DelegationConfig {
  readonly title?: string;
  readonly intro?: string;
  readonly categories: ReadonlyArray<DelegationCategory>;
  readonly avoid?: ReadonlyArray<DelegationAvoid>;
  readonly free?: ReadonlyArray<DelegationModel>;
}

export type ModelsPolicy = "regulated";

export interface ModelsConfig extends RoleModels {
  readonly version: ModelsVersion;
  readonly projects?: Readonly<Record<string, RoleModels>>;
  /** Surcouches explicites (ex. mode boost), validées comme les rôles routés. */
  readonly boosts?: Readonly<Record<string, RoleModels>>;
  readonly delegation?: DelegationConfig;
  /** Liste blanche fermée de couples provider/modèle exacts (version 2). */
  readonly allow?: ReadonlyArray<ModelSpec>;
  /** Marqueur de politique régulée : `allow` devient obligatoire (fail-closed). */
  readonly policy?: ModelsPolicy;
}

/** Identité d'un couple provider/modèle : index commun allowlist, liste noire et catalogue. */
export const modelPairKey = (spec: ModelSpec): string => `${spec.provider}\u0000${spec.model}`;

export interface ModelsCheck {
  readonly ok: boolean;
  /** `défauts` si le fichier est absent, sinon son chemin. */
  readonly source: string;
  readonly config?: ModelsConfig;
  readonly errors: ReadonlyArray<string>;
}

/** Principal et secours résolus pour un rôle (et un projet optionnel). */
export interface ResolvedModels {
  readonly primary?: ModelSpec;
  readonly fallback: ReadonlyArray<ModelSpec>;
}

const TOP_KEYS_V1 = new Set(["version", "default", "roles", "projects"]);
const TOP_KEYS_V2 = new Set([...TOP_KEYS_V1, "delegation", "allow", "policy", "boosts"]);
const V2_ONLY_TOP_KEYS = new Set(["delegation", "allow", "policy", "boosts"]);
const ROLE_MODELS_KEYS = new Set(["default", "roles"]);
const BASE_SPEC_KEYS = ["provider", "model", "options"];
const DELEGATION_KEYS = new Set(["title", "intro", "categories", "avoid", "free"]);
const CATEGORY_KEYS = new Set(["id", "label", "primary", "fallback", "notes"]);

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

const parseModelSpec = (
  value: unknown,
  path: string,
  errors: Array<string>,
  extras: ReadonlyArray<string> = [],
): ModelSpec | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être un objet`);
    return undefined;
  }
  const allowed = [...BASE_SPEC_KEYS, ...extras];
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      errors.push(`${MODELS_FILE} : "${path}.${key}" inconnu ; clés autorisées : ${allowed.join(", ")}`);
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

const optionalText = (value: unknown, path: string, errors: Array<string>): string | undefined => {
  if (value === undefined) return undefined;
  const result = text(value);
  if (result === undefined) {
    errors.push(`${MODELS_FILE} : "${path}" doit être une chaîne non vide`);
  }
  return result;
};

const parseStringList = (
  value: unknown,
  path: string,
  errors: Array<string>,
): ReadonlyArray<string> | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être une liste de chaînes`);
    return undefined;
  }
  const out: Array<string> = [];
  value.forEach((entry, index) => {
    const str = text(entry);
    if (str === undefined) {
      errors.push(`${MODELS_FILE} : "${path}[${index}]" doit être une chaîne non vide`);
    } else {
      out.push(str);
    }
  });
  return out;
};

const parseFallback = (
  value: unknown,
  path: string,
  errors: Array<string>,
): ReadonlyArray<ModelSpec> | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être une liste de modèles`);
    return undefined;
  }
  const out: Array<ModelSpec> = [];
  value.forEach((entry, index) => {
    const spec = parseModelSpec(entry, `${path}[${index}]`, errors);
    if (spec !== undefined) out.push(spec);
  });
  return out;
};

const parseRoleSpec = (
  value: unknown,
  path: string,
  errors: Array<string>,
  version: ModelsVersion,
): RoleModelSpec | undefined => {
  const spec = parseModelSpec(value, path, errors, ["fallback"]);
  if (spec === undefined || !isRecord(value) || value.fallback === undefined) return spec;
  if (version < 2) {
    errors.push(`${MODELS_FILE} : "${path}.fallback" réservé à la version 2 ; passer "version" à 2`);
    return spec;
  }
  const fallback = parseFallback(value.fallback, `${path}.fallback`, errors);
  return fallback === undefined ? spec : { ...spec, fallback };
};

const parseRoleFields = (
  record: Record<string, unknown>,
  prefix: string,
  errors: Array<string>,
  version: ModelsVersion,
): RoleModels => {
  const path = (field: string): string => (prefix ? `${prefix}.${field}` : field);
  const def = record.default === undefined ? undefined : parseRoleSpec(record.default, path("default"), errors, version);
  let roles: Partial<Record<WorkflowRole, RoleModelSpec>> | undefined;
  if (record.roles !== undefined) {
    if (!isRecord(record.roles)) {
      errors.push(`${MODELS_FILE} : "${path("roles")}" doit être un objet`);
    } else {
      const parsed: Partial<Record<WorkflowRole, RoleModelSpec>> = {};
      for (const [role, specRaw] of Object.entries(record.roles)) {
        if (!WORKFLOW_ROLES.includes(role as WorkflowRole)) {
          errors.push(
            `${MODELS_FILE} : "${path(`roles.${role}`)}" rôle inconnu ; valeurs : ${WORKFLOW_ROLES.join(", ")}`,
          );
          continue;
        }
        const spec = parseRoleSpec(specRaw, path(`roles.${role}`), errors, version);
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

const parseRoleModels = (
  value: unknown,
  prefix: string,
  errors: Array<string>,
  version: ModelsVersion,
): RoleModels | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${prefix}" doit être un objet`);
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!ROLE_MODELS_KEYS.has(key)) {
      errors.push(`${MODELS_FILE} : "${prefix}.${key}" inconnu ; clés autorisées : default, roles`);
    }
  }
  return parseRoleFields(value, prefix, errors, version);
};

const parseDelegationModels = (
  value: unknown,
  path: string,
  errors: Array<string>,
  extras: ReadonlyArray<string>,
): ReadonlyArray<DelegationModel> | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être une liste de modèles`);
    return undefined;
  }
  const out: Array<DelegationModel> = [];
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    const spec = parseModelSpec(entry, entryPath, errors, extras);
    if (spec === undefined || !isRecord(entry)) return;
    const label = optionalText(entry.label, `${entryPath}.label`, errors);
    const note = extras.includes("note") ? optionalText(entry.note, `${entryPath}.note`, errors) : undefined;
    out.push({
      ...spec,
      ...(label === undefined ? {} : { label }),
      ...(note === undefined ? {} : { note }),
    });
  });
  return out;
};

const parseAvoid = (
  value: unknown,
  path: string,
  errors: Array<string>,
): DelegationAvoid | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être un objet`);
    return undefined;
  }
  const spec = parseModelSpec(value, path, errors, ["label", "reason"]);
  if (spec === undefined) return undefined;
  const label = optionalText(value.label, `${path}.label`, errors);
  const reason = text(value.reason);
  if (reason === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.reason" doit être une chaîne non vide`);
    return undefined;
  }
  return { ...spec, ...(label === undefined ? {} : { label }), reason };
};

const parseAvoidList = (
  value: unknown,
  path: string,
  errors: Array<string>,
): ReadonlyArray<DelegationAvoid> | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être une liste de modèles`);
    return undefined;
  }
  const out: Array<DelegationAvoid> = [];
  value.forEach((entry, index) => {
    const item = parseAvoid(entry, `${path}[${index}]`, errors);
    if (item !== undefined) out.push(item);
  });
  return out;
};

const parseAllow = (
  value: unknown,
  errors: Array<string>,
): ReadonlyArray<ModelSpec> | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${MODELS_FILE} : "allow" doit être une liste de couples provider/modèle`);
    return undefined;
  }
  const out: Array<ModelSpec> = [];
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const path = `allow[${index}]`;
    const spec = parseModelSpec(entry, path, errors);
    if (spec === undefined) return;
    const key = modelPairKey(spec);
    if (seen.has(key)) {
      errors.push(`${MODELS_FILE} : "${path}" en doublon dans "allow" : ${spec.provider}/${spec.model}`);
      return;
    }
    seen.add(key);
    out.push(spec);
  });
  return out;
};

const parsePolicy = (value: unknown, errors: Array<string>): ModelsPolicy | undefined => {
  if (value === undefined) return undefined;
  if (value !== "regulated") {
    errors.push(`${MODELS_FILE} : "policy" doit valoir "regulated"`);
    return undefined;
  }
  return value;
};

const parseBoosts = (
  value: unknown,
  errors: Array<string>,
  version: ModelsVersion,
): Record<string, RoleModels> | undefined => {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "boosts" doit être un objet`);
    return undefined;
  }
  const parsed: Record<string, RoleModels> = {};
  for (const [name, entry] of Object.entries(value)) {
    const cleanName = text(name);
    if (cleanName === undefined) {
      errors.push(`${MODELS_FILE} : "boosts" contient un nom vide`);
      continue;
    }
    const roleModels = parseRoleModels(entry, `boosts.${cleanName}`, errors, version);
    if (roleModels !== undefined) parsed[cleanName] = roleModels;
  }
  return Object.keys(parsed).length === 0 ? undefined : parsed;
};

const parseCategory = (
  value: unknown,
  path: string,
  errors: Array<string>,
  seenIds: Set<string>,
): DelegationCategory | undefined => {
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être un objet`);
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!CATEGORY_KEYS.has(key)) {
      errors.push(
        `${MODELS_FILE} : "${path}.${key}" inconnu ; clés autorisées : ${[...CATEGORY_KEYS].join(", ")}`,
      );
    }
  }
  const id = text(value.id);
  if (id === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.id" doit être une chaîne non vide`);
  } else if (seenIds.has(id)) {
    errors.push(`${MODELS_FILE} : "${path}.id" en doublon : ${id}`);
  } else {
    seenIds.add(id);
  }
  const label = text(value.label);
  if (label === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.label" doit être une chaîne non vide`);
  }
  let primary: ReadonlyArray<DelegationModel> | undefined;
  if (value.primary === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.primary" doit être une liste non vide de modèles`);
  } else {
    primary = parseDelegationModels(value.primary, `${path}.primary`, errors, ["label", "note"]);
    if (primary !== undefined && primary.length === 0) {
      errors.push(`${MODELS_FILE} : "${path}.primary" doit être une liste non vide de modèles`);
    }
  }
  const fallback = parseDelegationModels(value.fallback, `${path}.fallback`, errors, ["label", "note"]);
  const notes = parseStringList(value.notes, `${path}.notes`, errors);
  if (id === undefined || label === undefined || primary === undefined || primary.length === 0) return undefined;
  return {
    id,
    label,
    primary,
    ...(fallback === undefined || fallback.length === 0 ? {} : { fallback }),
    ...(notes === undefined || notes.length === 0 ? {} : { notes }),
  };
};

const parseDelegation = (value: unknown, errors: Array<string>): DelegationConfig | undefined => {
  const path = "delegation";
  if (!isRecord(value)) {
    errors.push(`${MODELS_FILE} : "${path}" doit être un objet`);
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!DELEGATION_KEYS.has(key)) {
      errors.push(
        `${MODELS_FILE} : "${path}.${key}" inconnu ; clés autorisées : ${[...DELEGATION_KEYS].join(", ")}`,
      );
    }
  }
  const title = optionalText(value.title, `${path}.title`, errors);
  const intro = optionalText(value.intro, `${path}.intro`, errors);
  const categories: Array<DelegationCategory> = [];
  if (value.categories === undefined) {
    errors.push(`${MODELS_FILE} : "${path}.categories" doit être une liste non vide de catégories`);
  } else if (!Array.isArray(value.categories)) {
    errors.push(`${MODELS_FILE} : "${path}.categories" doit être une liste de catégories`);
  } else {
    const seenIds = new Set<string>();
    value.categories.forEach((entry, index) => {
      const category = parseCategory(entry, `${path}.categories[${index}]`, errors, seenIds);
      if (category !== undefined) categories.push(category);
    });
    if (categories.length === 0) {
      errors.push(`${MODELS_FILE} : "${path}.categories" doit être une liste non vide de catégories`);
    }
  }
  const avoid = parseAvoidList(value.avoid, `${path}.avoid`, errors);
  const free = parseDelegationModels(value.free, `${path}.free`, errors, ["label", "note"]);
  if (categories.length === 0) return undefined;
  return {
    ...(title === undefined ? {} : { title }),
    ...(intro === undefined ? {} : { intro }),
    categories,
    ...(avoid === undefined || avoid.length === 0 ? {} : { avoid }),
    ...(free === undefined || free.length === 0 ? {} : { free }),
  };
};

/**
 * Refuse tout modèle routé hors de la liste blanche `allow` quand elle est déclarée :
 * `default`, `roles.*`, `projects.*`, `boosts.*` et leurs fallbacks. Sans `allow`, aucun refus
 * (comportement historique).
 */
export const checkModelsAllowlist = (config: ModelsConfig): ReadonlyArray<string> => {
  const allow = config.allow;
  if (allow === undefined) return [];
  const allowed = new Set(allow.map(modelPairKey));
  const errors: Array<string> = [];
  const checkSpec = (spec: RoleModelSpec | undefined, path: string): void => {
    if (spec === undefined) return;
    const entries: Array<readonly [ModelSpec, string]> = [
      [spec, path],
      ...(spec.fallback ?? []).map(
        (fallback, index) => [fallback, `${path}.fallback[${index}]`] as const,
      ),
    ];
    for (const [model, where] of entries) {
      if (allowed.has(modelPairKey(model))) continue;
      errors.push(
        `${MODELS_FILE} : "${where}" utilise « ${model.provider}/${model.model} », absent de la liste blanche "allow" : ajouter le couple provider/modèle à "allow" ou router vers un modèle autorisé`,
      );
    }
  };
  const checkRoleModels = (scopes: Readonly<Record<string, RoleModels>> | undefined, prefix: string): void => {
    for (const name of Object.keys(scopes ?? {}).sort()) {
      const entry = scopes?.[name];
      if (entry === undefined) continue;
      checkSpec(entry.default, `${prefix}.${name}.default`);
      for (const role of WORKFLOW_ROLES) {
        checkSpec(entry.roles?.[role], `${prefix}.${name}.roles.${role}`);
      }
    }
  };
  checkSpec(config.default, "default");
  for (const role of WORKFLOW_ROLES) checkSpec(config.roles?.[role], `roles.${role}`);
  checkRoleModels(config.projects, "projects");
  checkRoleModels(config.boosts, "boosts");
  return errors;
};

/** Valide une configuration de modèles déjà parsée ; `source` sert aux messages. */
export const parseModelsConfig = (raw: unknown, source = MODELS_FILE): ModelsCheck => {
  if (!isRecord(raw)) return fail(source, `${MODELS_FILE} : objet JSON attendu`);
  if (raw.version === undefined) {
    return fail(source, `${MODELS_FILE} : "version" obligatoire (${MODELS_VERSION})`);
  }
  if (raw.version !== 1 && raw.version !== 2) {
    return fail(
      source,
      `${MODELS_FILE} : version ${String(raw.version)} inconnue ; versions lues : ${SUPPORTED_MODELS_VERSIONS.join(", ")} (courante : ${MODELS_VERSION}) ; mettre à jour le kit ou corriger le fichier`,
    );
  }
  const version: ModelsVersion = raw.version;
  const errors: Array<string> = [];
  const topKeys = version === 1 ? TOP_KEYS_V1 : TOP_KEYS_V2;
  for (const key of Object.keys(raw)) {
    if (!topKeys.has(key)) {
      if (V2_ONLY_TOP_KEYS.has(key)) {
        errors.push(`${MODELS_FILE} : "${key}" réservé à la version 2 ; passer "version" à 2`);
      } else {
        errors.push(
          `${MODELS_FILE} : clé racine "${key}" inconnue ; clés autorisées : ${[...topKeys].join(", ")}`,
        );
      }
    }
  }
  const rootRoles = parseRoleFields(raw, "", errors, version);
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
        const roleModels = parseRoleModels(entry, `projects.${name}`, errors, version);
        if (roleModels !== undefined) parsed[cleanName] = roleModels;
      }
      if (Object.keys(parsed).length > 0) projects = parsed;
    }
  }
  const boosts = version >= 2 && raw.boosts !== undefined ? parseBoosts(raw.boosts, errors, version) : undefined;
  const delegation = version >= 2 && raw.delegation !== undefined ? parseDelegation(raw.delegation, errors) : undefined;
  const allow = version >= 2 && raw.allow !== undefined ? parseAllow(raw.allow, errors) : undefined;
  const policy = version >= 2 && raw.policy !== undefined ? parsePolicy(raw.policy, errors) : undefined;
  if (allow !== undefined && delegation?.avoid !== undefined) {
    const allowed = new Set(allow.map(modelPairKey));
    for (const item of delegation.avoid) {
      if (allowed.has(modelPairKey(item))) {
        errors.push(
          `${MODELS_FILE} : « ${item.provider}/${item.model} » figure à la fois dans "allow" et "delegation.avoid" (contradiction liste blanche / liste noire) : retirer l'entrée de l'une des deux listes`,
        );
      }
    }
  }
  if (policy === "regulated" && allow === undefined) {
    errors.push(
      `${MODELS_FILE} : "policy": "regulated" exige une liste blanche "allow" déclarée (fail-closed) : ajouter "allow": [...] ou retirer "policy"`,
    );
  }
  if (errors.length > 0) return { ok: false, source, errors };
  const config: ModelsConfig = {
    version,
    ...rootRoles,
    ...(projects === undefined ? {} : { projects }),
    ...(boosts === undefined ? {} : { boosts }),
    ...(delegation === undefined ? {} : { delegation }),
    ...(allow === undefined ? {} : { allow }),
    ...(policy === undefined ? {} : { policy }),
  };
  const allowErrors = checkModelsAllowlist(config);
  if (allowErrors.length > 0) return { ok: false, source, errors: allowErrors };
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

/** Refus fail-closed à la résolution si la liste blanche déclarée n'est pas respectée. */
const assertModelsAllowed = (config: ModelsConfig | undefined): void => {
  if (config === undefined) return;
  const errors = checkModelsAllowlist(config);
  if (errors.length > 0) throw new Error(errors.join("\n"));
};

const resolveStandardRoleSpec = (
  config: ModelsConfig | undefined,
  role: WorkflowRole,
  project?: string,
): RoleModelSpec | undefined => {
  if (config === undefined) return undefined;
  const projectEntry = project === undefined ? undefined : config.projects?.[project];
  return projectEntry?.roles?.[role] ?? projectEntry?.default ?? config.roles?.[role] ?? config.default;
};

/** Rôles optionnels : un rôle explicite (projet puis global) prime, sinon repli sur `review`. */
const OPTIONAL_ROLE_FALLBACKS: Readonly<Partial<Record<WorkflowRole, WorkflowRole>>> = {
  "design-review": "review",
  "verify-ui": "review",
};

const resolveRoleSpec = (
  config: ModelsConfig | undefined,
  role: WorkflowRole,
  project?: string,
): RoleModelSpec | undefined => {
  if (config === undefined) return undefined;
  const fallbackRole = OPTIONAL_ROLE_FALLBACKS[role];
  if (fallbackRole === undefined) return resolveStandardRoleSpec(config, role, project);
  const projectSpec = project === undefined ? undefined : config.projects?.[project]?.roles?.[role];
  const explicit = projectSpec ?? config.roles?.[role];
  return explicit ?? resolveStandardRoleSpec(config, fallbackRole, project);
};

const bareSpec = (spec: ModelSpec | undefined): ModelSpec | undefined => {
  if (spec === undefined) return undefined;
  return spec.options === undefined
    ? { provider: spec.provider, model: spec.model }
    : { provider: spec.provider, model: spec.model, options: spec.options };
};

/** Résout la spécification de modèle pour un rôle (et un projet optionnel) selon la priorité configurée. */
export const resolveModel = (
  config: ModelsConfig | undefined,
  role: WorkflowRole,
  project?: string,
): ModelSpec | undefined => {
  assertModelsAllowed(config);
  return bareSpec(resolveRoleSpec(config, role, project));
};

/**
 * Résout le principal et sa liste de fallbacks. Le fallback appartient à la spec gagnante : une
 * surcharge de projet sans fallback n'hérite pas du fallback global (la répéter si nécessaire).
 */
export const resolveModels = (
  config: ModelsConfig | undefined,
  role: WorkflowRole,
  project?: string,
): ResolvedModels => {
  assertModelsAllowed(config);
  const spec = resolveRoleSpec(config, role, project);
  return {
    ...(spec === undefined ? {} : { primary: bareSpec(spec) }),
    fallback: spec?.fallback ?? [],
  };
};

/**
 * Résout le relecteur de design : rôle `design-review` explicite (projet puis global) s'il existe,
 * sinon repli automatique sur `review`. Les `models.json` existants restent valides (AC-3) : le
 * fallback du rôle retenu est celui de sa spec, jamais hérité d'un niveau moins spécifique.
 */
export const resolveDesignReviewModels = (config: ModelsConfig | undefined, project?: string): ResolvedModels =>
  resolveModels(config, "design-review", project);

/**
 * Résout le vérificateur UI : rôle `verify-ui` explicite (projet puis global) s'il existe, sinon
 * repli automatique sur `review` (même résolution et même fallback que le rôle retenu).
 */
export const resolveVerifyUiModels = (config: ModelsConfig | undefined, project?: string): ResolvedModels =>
  resolveModels(config, "verify-ui", project);

const renderOptions = (options: Readonly<Record<string, ModelOptionValue>> | undefined): string | undefined => {
  if (options === undefined) return undefined;
  const entries = Object.entries(options);
  return entries.length === 0 ? undefined : entries.map(([key, value]) => `\`${key}: ${String(value)}\``).join(", ");
};

const renderInlineModel = (spec: ModelSpec & { readonly label?: string }): string => {
  const options = renderOptions(spec.options);
  if (spec.label !== undefined) {
    const details = `\`${spec.provider}\` / \`${spec.model}\`${options === undefined ? "" : `, ${options}`}`;
    return `**${spec.label}** (${details})`;
  }
  return options === undefined ? `\`${spec.model}\`` : `\`${spec.model}\` (${options})`;
};

/** Ajoute une raison/note sans doubler la parenthèse d'un modèle déjà libellé. */
const renderModelWithNote = (
  spec: ModelSpec & { readonly label?: string },
  note: string | undefined,
): string => {
  if (note === undefined) return renderInlineModel(spec);
  return spec.label === undefined ? `${renderInlineModel(spec)} (${note})` : `${renderInlineModel(spec)} — ${note}`;
};

const renderModelList = (
  specs: ReadonlyArray<ModelSpec & { readonly label?: string; readonly note?: string }>,
  separator: string,
): string => specs.map((spec) => renderModelWithNote(spec, spec.note)).join(separator);

const renderAllowlistModel = (spec: ModelSpec): string => {
  const options = renderOptions(spec.options);
  return `\`${spec.provider}\` / \`${spec.model}\`${options === undefined ? "" : ` (${options})`}`;
};

const OPTIONAL_ROLES = ["design-review", "verify-ui"] as const;

const renderTableModel = (spec: ModelSpec | undefined): string => {
  if (spec === undefined) return "—";
  const options = renderOptions(spec.options);
  return `\`${spec.provider}\` / \`${spec.model}\`${options === undefined ? "" : ` (${options})`}`;
};

const renderOptionalRoleRow = (
  role: (typeof OPTIONAL_ROLES)[number],
  primary: ModelSpec | undefined,
  fallback: ReadonlyArray<ModelSpec>,
  explicit: boolean,
): string => {
  const options = primary === undefined ? undefined : renderOptions(primary.options);
  const fallbacks = fallback.length === 0 ? "—" : fallback.map(renderTableModel).join("<br>");
  return `| ${role} | ${primary === undefined ? "—" : `\`${primary.provider}\``} | ${primary === undefined ? "—" : `\`${primary.model}\``} | ${options ?? "—"} | ${fallbacks} | ${explicit ? "explicite" : "repli `review`"} |`;
};

/**
 * Rend la section lue par toutes les sessions : catégories humaines (principal, secours, notes),
 * modèles à éviter et modèles gratuits. Le routage des workflows et les surcharges par projet n'y
 * sont pas recopiés : seul `models.json` les porte, et seul le harness les lit. Fonction pure : le
 * script `scripts/render-models.mjs` l'insère entre les marqueurs.
 */
export const renderModelsMarkdown = (config: ModelsConfig | undefined): string => {
  const lines: Array<string> = [];
  const delegation = config?.delegation;
  lines.push(`# ${delegation?.title ?? "Déléguer : quel modèle pour quoi"}`, "");
  if (delegation?.intro !== undefined) lines.push(delegation.intro, "");
  for (const category of delegation?.categories ?? []) {
    lines.push(`- **${category.label}** : ${renderModelList(category.primary, " ou ")}.`);
    if (category.fallback !== undefined && category.fallback.length > 0) {
      lines.push(`  - Secours : ${renderModelList(category.fallback, " puis ")}.`);
    }
    for (const note of category.notes ?? []) lines.push(`  - ${note}`);
  }
  const avoid = delegation?.avoid ?? [];
  if (avoid.length > 0) {
    lines.push(`- **À éviter** : ${avoid.map((item) => renderModelWithNote(item, item.reason)).join(", ")}.`);
  }
  const free = delegation?.free ?? [];
  if (free.length > 0) {
    lines.push(`- **Gratuits (0 % de quota)** : ${free.map((item) => renderModelWithNote(item, item.note)).join(", ")}.`);
  }
  if (config?.policy === "regulated") {
    lines.push("- **Politique régulée** : liste blanche `allow` obligatoire (fail-closed).");
  }
  if (config?.allow !== undefined) {
    const rendered = config.allow.length === 0
      ? "aucun modèle (tout routage est refusé)"
      : config.allow.map(renderAllowlistModel).join(", ");
    lines.push(`- **Modèles autorisés (liste blanche)** : ${rendered}.`);
  }
  if (lines.at(-1) !== "") lines.push("");
  if (config !== undefined) {
    lines.push(
      "### Rôles optionnels (repli `review`)",
      "",
      "| Rôle optionnel | Provider | Modèle | Options | Fallback | Origine |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
    );
    for (const role of OPTIONAL_ROLES) {
      const resolved = resolveModels(config, role);
      const primary = resolved.primary;
      const explicit = config.roles?.[role] !== undefined;
      lines.push(
        renderOptionalRoleRow(
          role,
          primary,
          resolved.fallback,
          explicit,
        ),
      );
    }
    lines.push("");
  }
  lines.push(
    "Rôles des workflows et secours : `models.json` du Home, source unique. Cette section se régénère avec `just models`.",
  );
  return lines.join("\n");
};
