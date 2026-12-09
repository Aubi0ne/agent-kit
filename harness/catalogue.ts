/**
 * Catalogue T3 hors-ligne (`harness/t3-catalogue.json`) : la liste des couples
 * provider/model que T3 sait lancer, figée dans le kit pour que `just check` du Home
 * n'ait aucun réseau à joindre.
 *
 * Le manifeste est généré depuis les capacités T3 par `scripts/t3-catalogue.mjs`.
 * `validateModelsAgainstCatalogue` refuse un modèle routé absent du manifeste et un modèle
 * routé listé dans `delegation.avoid`. Seuls `default`, `roles` et `projects` sont routés :
 * la prose de `delegation` (catégories, `free`) reste libre, et `boosts.*` (#168) sera une
 * surcouche explicite hors de cette validation, puisqu'un boost peut dépenser sur un modèle
 * évité en temps normal.
 *
 * Aucune dépendance, aucun import de T3 (ADR 0001) : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MODELS_FILE,
  WORKFLOW_ROLES,
  type ModelSpec,
  type ModelsConfig,
  type RoleModelSpec,
} from "./models.ts";

export const T3_CATALOGUE_FILE = "t3-catalogue.json";
export const T3_CATALOGUE_VERSION = 1;
export const T3_CATALOGUE_SOURCE = "t3-capabilities";

export interface T3Catalogue {
  readonly version: typeof T3_CATALOGUE_VERSION;
  readonly source: typeof T3_CATALOGUE_SOURCE;
  readonly providers: Readonly<Record<string, ReadonlyArray<string>>>;
}

export interface CatalogueCheck {
  readonly ok: boolean;
  /** Chemin du manifeste, ou `t3-capabilities` pour une construction en mémoire. */
  readonly source: string;
  readonly catalogue?: T3Catalogue;
  readonly errors: ReadonlyArray<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const fail = (source: string, ...errors: ReadonlyArray<string>): CatalogueCheck => ({
  ok: false,
  source,
  errors,
});

const providerKey = (spec: ModelSpec): string => `${spec.provider}\u0000${spec.model}`;

/** Valide un manifeste déjà parsé ; `source` sert aux messages. */
export const parseT3Catalogue = (raw: unknown, source = T3_CATALOGUE_FILE): CatalogueCheck => {
  if (!isRecord(raw)) return fail(source, `${T3_CATALOGUE_FILE} : objet JSON attendu`);
  const errors: Array<string> = [];
  for (const key of Object.keys(raw)) {
    if (key !== "version" && key !== "source" && key !== "providers") {
      errors.push(
        `${T3_CATALOGUE_FILE} : clé "${key}" inconnue ; clés autorisées : version, source, providers`,
      );
    }
  }
  if (raw.version !== T3_CATALOGUE_VERSION) {
    errors.push(
      `${T3_CATALOGUE_FILE} : version ${String(raw.version)} inconnue ; attendu ${T3_CATALOGUE_VERSION}`,
    );
  }
  if (raw.source !== undefined && raw.source !== T3_CATALOGUE_SOURCE) {
    errors.push(
      `${T3_CATALOGUE_FILE} : "source" doit valoir "${T3_CATALOGUE_SOURCE}" (générer avec scripts/t3-catalogue.mjs)`,
    );
  }
  const providers: Record<string, Array<string>> = {};
  if (!isRecord(raw.providers)) {
    errors.push(`${T3_CATALOGUE_FILE} : "providers" doit être un objet provider → modèles`);
  } else if (Object.keys(raw.providers).length === 0) {
    errors.push(`${T3_CATALOGUE_FILE} : "providers" doit lister au moins un provider`);
  } else {
    for (const [provider, models] of Object.entries(raw.providers)) {
      const name = text(provider);
      if (name === undefined) {
        errors.push(`${T3_CATALOGUE_FILE} : "providers" contient un nom de provider vide`);
        continue;
      }
      if (!Array.isArray(models) || models.length === 0) {
        errors.push(`${T3_CATALOGUE_FILE} : "providers.${name}" doit être une liste non vide de modèles`);
        continue;
      }
      const seen = new Set<string>();
      const parsed: Array<string> = [];
      models.forEach((entry, index) => {
        const model = text(entry);
        if (model === undefined) {
          errors.push(`${T3_CATALOGUE_FILE} : "providers.${name}[${index}]" doit être une chaîne non vide`);
          return;
        }
        if (seen.has(model)) {
          errors.push(`${T3_CATALOGUE_FILE} : "providers.${name}" contient un doublon : ${model}`);
          return;
        }
        seen.add(model);
        parsed.push(model);
      });
      providers[name] = parsed;
    }
  }
  if (errors.length > 0) return { ok: false, source, errors };
  return {
    ok: true,
    source,
    catalogue: {
      version: T3_CATALOGUE_VERSION,
      source: T3_CATALOGUE_SOURCE,
      providers,
    },
    errors: [],
  };
};

interface CapabilitiesProvider {
  readonly providerInstanceId?: unknown;
  readonly models?: unknown;
}

/**
 * Construit le manifeste depuis une ou plusieurs réponses de capacités T3 (une
 * réponse par `search`, fusionnées). Les providers sans modèle sont omis ; les doublons sont
 * dédoublonnés et l'ordre est stable pour que `--check` ne dépende pas de l'ordre de T3.
 */
export const buildT3Catalogue = (payloads: ReadonlyArray<unknown>): CatalogueCheck => {
  const errors: Array<string> = [];
  if (payloads.length === 0) {
    return fail(T3_CATALOGUE_SOURCE, "capacités T3 : au moins une réponse est requise");
  }
  const providers = new Map<string, Set<string>>();
  payloads.forEach((payload, payloadIndex) => {
    if (!isRecord(payload) || !Array.isArray(payload.providers)) {
      errors.push(
        `capacites[${payloadIndex}] : "providers" doit être une liste de providers`,
      );
      return;
    }
    const payloadProviders = payload.providers as ReadonlyArray<CapabilitiesProvider>;
    payloadProviders.forEach((provider, providerIndex) => {
      if (!isRecord(provider) || !Array.isArray(provider.models)) {
        errors.push(
          `capacites[${payloadIndex}].providers[${providerIndex}] : "models" doit être une liste`,
        );
        return;
      }
      const instance = text(provider.providerInstanceId);
      if (instance === undefined) {
        errors.push(
          `capacites[${payloadIndex}].providers[${providerIndex}] : "providerInstanceId" doit être une chaîne non vide`,
        );
        return;
      }
      const models = providers.get(instance) ?? new Set<string>();
      const entries = provider.models;
      entries.forEach((entry, modelIndex) => {
        if (!isRecord(entry)) {
          errors.push(
            `capacites[${payloadIndex}].providers[${providerIndex}].models[${modelIndex}] : objet attendu`,
          );
          return;
        }
        const model = text(entry.id);
        if (model === undefined) {
          errors.push(
            `capacites[${payloadIndex}].providers[${providerIndex}].models[${modelIndex}].id doit être une chaîne non vide`,
          );
          return;
        }
        models.add(model);
      });
      if (models.size > 0) providers.set(instance, models);
    });
  });
  if (errors.length > 0) return { ok: false, source: T3_CATALOGUE_SOURCE, errors };
  const ordered: Record<string, Array<string>> = {};
  for (const provider of [...providers.keys()].sort()) {
    ordered[provider] = [...(providers.get(provider) ?? new Set<string>())].sort();
  }
  return parseT3Catalogue(
    { version: T3_CATALOGUE_VERSION, source: T3_CATALOGUE_SOURCE, providers: ordered },
    T3_CATALOGUE_SOURCE,
  );
};

/** Lit `harness/t3-catalogue.json` à la racine du kit ; un manifeste absent est une erreur fermée. */
export const readT3Catalogue = (kitRoot: string): CatalogueCheck => {
  const file = join(kitRoot, "harness", T3_CATALOGUE_FILE);
  if (!existsSync(file)) {
    return fail(
      file,
      `catalogue T3 introuvable : ${file} ; le régénérer avec node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from <capacites-t3.json>`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(file, `${T3_CATALOGUE_FILE} illisible : ${message}`);
  }
  return parseT3Catalogue(raw, file);
};

const checkSpec = (
  spec: RoleModelSpec | undefined,
  path: string,
  known: ReadonlyMap<string, ReadonlySet<string>>,
  avoided: ReadonlyMap<string, string>,
  errors: Array<string>,
): void => {
  if (spec === undefined) return;
  const checks: Array<readonly [ModelSpec, string]> = [
    [spec, path],
    ...(spec.fallback ?? []).map(
      (fallback, index) => [fallback, `${path}.fallback[${index}]`] as const,
    ),
  ];
  for (const [model, where] of checks) {
    const reason = avoided.get(providerKey(model));
    if (reason !== undefined) {
      errors.push(
        `${MODELS_FILE} : "${where}" utilise « ${model.provider}/${model.model} », listé dans delegation.avoid (« ${reason} ») : choisir un autre modèle ou le retirer de delegation.avoid`,
      );
      continue;
    }
    if (!known.get(model.provider)?.has(model.model)) {
      errors.push(
        `${MODELS_FILE} : "${where}" cite « ${model.provider}/${model.model} », absent du catalogue T3 (harness/${T3_CATALOGUE_FILE}) ; corriger le modèle ou régénérer le catalogue avec node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from <capacites-t3.json>`,
      );
    }
  }
};

/**
 * Valide les specs réellement routées (`default`, `roles`, `projects`) contre le catalogue et
 * la liste `avoid`. Ne regarde ni `delegation` (prose humaine), ni d'éventuels `boosts.*` :
 * un boost peut justement dépenser sur un modèle évité en temps normal (#168).
 */
export const validateModelsAgainstCatalogue = (
  config: ModelsConfig,
  catalogue: T3Catalogue,
): ReadonlyArray<string> => {
  const errors: Array<string> = [];
  const known = new Map<string, ReadonlySet<string>>(
    Object.entries(catalogue.providers).map(([provider, models]) => [provider, new Set(models)]),
  );
  const avoided = new Map<string, string>(
    (config.delegation?.avoid ?? []).map((item) => [providerKey(item), item.reason]),
  );
  checkSpec(config.default, "default", known, avoided, errors);
  for (const role of WORKFLOW_ROLES) {
    checkSpec(config.roles?.[role], `roles.${role}`, known, avoided, errors);
  }
  for (const project of Object.keys(config.projects ?? {}).sort()) {
    const entry = config.projects?.[project];
    if (entry === undefined) continue;
    checkSpec(entry.default, `projects.${project}.default`, known, avoided, errors);
    for (const role of WORKFLOW_ROLES) {
      checkSpec(entry.roles?.[role], `projects.${project}.roles.${role}`, known, avoided, errors);
    }
  }
  return errors;
};
