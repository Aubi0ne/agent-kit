/**
 * Catalogue T3 hors-ligne (`harness/t3-catalogue.json`) : la liste des couples
 * provider/model que T3 sait lancer, figée dans le kit pour que `just check` du Home
 * n'ait aucun réseau à joindre.
 *
 * Le manifeste est généré depuis les capacités T3 par `scripts/t3-catalogue.mjs`.
 * `validateModelsAgainstCatalogue` refuse un modèle routé absent du manifeste et un modèle
 * routé listé dans `delegation.avoid`. Seuls `default`, `roles` et `projects` sont routés :
 * la prose de `delegation` (catégories, `free`) reste libre. `boosts.*` (#168) reste hors du
 * refus catalogue/`avoid` (un boost peut dépenser sur un modèle évité), mais la liste blanche
 * `allow` déclarée le couvre comme tout routage.
 *
 * Harness natif (#295) : un modèle dont le nom nu existe chez un provider natif du catalogue
 * (un provider qui liste ce nom tel quel, sans préfixe d'agrégateur) ne se route pas via un
 * autre provider, typiquement l'agrégateur `opencode` (`opencode-go/claude-haiku-5-5`) : le
 * check nomme la route et le harness attendu (`claudeAgent/claude-haiku-5-5`). Aucune liste
 * de familles de modèles n'est maintenue : le croisement se fait dans le manifeste. Un id
 * préfixé par l'éditeur (`anthropic/*`, `openai/*`, `openrouter/*`) est refusé de la même
 * façon, même si le provider natif manque au catalogue. Sur `delegation.categories` et
 * `free`, la même règle ne produit qu'un avertissement, et rien sur `avoid`.
 *
 * Aucune dépendance, aucun import de T3 (ADR 0001) : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MODELS_FILE,
  WORKFLOW_ROLES,
  checkModelsAllowlist,
  modelPairKey,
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

/** Résultat détaillé d'une validation contre le catalogue : erreurs de routage, avertissements de prose. */
export interface CatalogueValidation {
  readonly errors: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

/** Préfixes d'id d'agrégateur qui nomment l'éditeur du modèle (#295, AC-2). */
export const PUBLISHER_PREFIXES = ["anthropic", "openai", "openrouter"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const fail = (source: string, ...errors: ReadonlyArray<string>): CatalogueCheck => ({
  ok: false,
  source,
  errors,
});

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
  if (raw.source !== T3_CATALOGUE_SOURCE) {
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

const readCatalogueFile = (file: string): CatalogueCheck => {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(file, `${T3_CATALOGUE_FILE} illisible : ${message}`);
  }
  return parseT3Catalogue(raw, file);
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
  return readCatalogueFile(file);
};

/**
 * Catalogue T3 privé optionnel à la racine du Home (`$AGENT_HOME/t3-catalogue.json`). Présent,
 * il remplace entièrement celui du kit pour la validation de ce Home (jamais de fusion) ; absent,
 * `undefined` laisse l'appelant lire le catalogue du kit. Un fichier présent mais invalide est une
 * erreur fermée.
 */
export const readHomeT3Catalogue = (homeDir: string): CatalogueCheck | undefined => {
  const file = join(homeDir, T3_CATALOGUE_FILE);
  if (!existsSync(file)) return undefined;
  return readCatalogueFile(file);
};

/**
 * Providers natifs de chaque nom nu : ceux qui listent ce nom tel quel dans le catalogue, sans
 * préfixe d'agrégateur (`claude-haiku-5-5` chez `claudeAgent` ; les entrées préfixées de
 * l'agrégateur `opencode` n'y comptent pas). Croisement seul, aucune famille maintenue (#295).
 */
const bareOwnersOf = (catalogue: T3Catalogue): ReadonlyMap<string, ReadonlyArray<string>> => {
  const owners = new Map<string, Array<string>>();
  for (const [provider, models] of Object.entries(catalogue.providers)) {
    for (const model of models) {
      if (model.includes("/")) continue;
      const list = owners.get(model) ?? [];
      list.push(provider);
      owners.set(model, list);
    }
  }
  return new Map([...owners.entries()].map(([bare, providers]) => [bare, [...providers].sort()]));
};

/**
 * Détail du refus « harness natif » (#295), ou `undefined` si la route est dans son harness :
 * le nom nu existe chez un provider natif autre que le provider routé, sans que celui-ci soit
 * lui-même un des providers natifs de ce nom nu (co-propriété légitime, ex. `claude-opus-5-5`
 * listé tel quel par `antigravity` et `claudeAgent` : les deux routes natives passent), ou
 * l'id est préfixé par l'éditeur (`anthropic/*`, `openai/*`, `openrouter/*`), même si le
 * provider natif manque au catalogue.
 */
const nativeHarnessDetail = (
  spec: ModelSpec,
  bareOwners: ReadonlyMap<string, ReadonlyArray<string>>,
): string | undefined => {
  const parts = spec.model.split("/");
  const bare = parts.at(-1) ?? spec.model;
  const owners = bareOwners.get(bare) ?? [];
  if (owners.includes(spec.provider)) return undefined;
  const prefix = parts
    .slice(0, -1)
    .find((part) => (PUBLISHER_PREFIXES as ReadonlyArray<string>).includes(part));
  const publisher = prefix !== undefined && spec.provider !== prefix ? prefix : undefined;
  if (owners.length > 0) {
    const expected = owners.map((owner) => `« ${owner}/${bare} »`).join(", ");
    const viaPublisher = publisher === undefined ? "" : ` (préfixe éditeur « ${publisher} »)`;
    return `modèle à harness natif${viaPublisher} : utiliser le harness natif ${expected}, jamais via l'agrégateur « ${spec.provider} »`;
  }
  if (publisher !== undefined) {
    return `modèle à harness natif (préfixe éditeur « ${publisher} ») : utiliser le harness natif de l'éditeur « ${publisher} », jamais via l'agrégateur « ${spec.provider} »`;
  }
  return undefined;
};

const checkSpec = (
  spec: RoleModelSpec | undefined,
  path: string,
  known: ReadonlyMap<string, ReadonlySet<string>>,
  avoided: ReadonlyMap<string, string>,
  bareOwners: ReadonlyMap<string, ReadonlyArray<string>>,
  errors: Array<string>,
  cataloguePath: string,
): void => {
  if (spec === undefined) return;
  const checks: Array<readonly [ModelSpec, string]> = [
    [spec, path],
    ...(spec.fallback ?? []).map(
      (fallback, index) => [fallback, `${path}.fallback[${index}]`] as const,
    ),
  ];
  for (const [model, where] of checks) {
    const native = nativeHarnessDetail(model, bareOwners);
    if (native !== undefined) {
      errors.push(`${MODELS_FILE} : "${where}" cite « ${model.provider}/${model.model} », ${native}`);
      continue;
    }
    const reason = avoided.get(modelPairKey(model));
    if (reason !== undefined) {
      errors.push(
        `${MODELS_FILE} : "${where}" utilise « ${model.provider}/${model.model} », listé dans delegation.avoid (« ${reason} ») : choisir un autre modèle ou le retirer de delegation.avoid`,
      );
      continue;
    }
    if (!known.get(model.provider)?.has(model.model)) {
      errors.push(
        `${MODELS_FILE} : "${where}" cite « ${model.provider}/${model.model} », absent du catalogue T3 (${cataloguePath}) ; corriger le modèle ou régénérer le catalogue avec node "$AGENT_KIT_DIR/scripts/t3-catalogue.mjs" --from <capacites-t3.json>`,
      );
    }
  }
};

/** La règle du harness natif sur la prose (`categories`, `free`) : avertissement seulement ; `avoid` est muet. */
const checkDelegationHarness = (
  config: ModelsConfig,
  bareOwners: ReadonlyMap<string, ReadonlyArray<string>>,
  warnings: Array<string>,
): void => {
  const warn = (spec: ModelSpec, where: string): void => {
    const native = nativeHarnessDetail(spec, bareOwners);
    if (native !== undefined) {
      warnings.push(
        `${MODELS_FILE} : "${where}" cite « ${spec.provider}/${spec.model} », ${native} (prose de délégation : avertissement, jamais une erreur)`,
      );
    }
  };
  (config.delegation?.categories ?? []).forEach((category, categoryIndex) => {
    category.primary.forEach((spec, index) =>
      warn(spec, `delegation.categories[${categoryIndex}].primary[${index}]`),
    );
    (category.fallback ?? []).forEach((spec, index) =>
      warn(spec, `delegation.categories[${categoryIndex}].fallback[${index}]`),
    );
  });
  (config.delegation?.free ?? []).forEach((spec, index) => warn(spec, `delegation.free[${index}]`));
  // `delegation.avoid` reste muet (#295, AC-3) : y documenter un piège n'est pas un routage.
};

/**
 * Valide les specs réellement routées (`default`, `roles`, `projects`) contre le catalogue, la
 * liste `avoid` et la règle du harness natif (#295). La prose de `delegation.categories` et
 * `free` ne produit que des avertissements pour cette dernière règle ; `avoid` et d'éventuels
 * `boosts.*` restent hors de ce contrôle : un boost peut justement dépenser sur un modèle évité
 * en temps normal (#168).
 */
export const checkModelsAgainstCatalogue = (
  config: ModelsConfig,
  catalogue: T3Catalogue,
  cataloguePath = `harness/${T3_CATALOGUE_FILE}`,
): CatalogueValidation => {
  const errors: Array<string> = [...checkModelsAllowlist(config)];
  const warnings: Array<string> = [];
  const known = new Map<string, ReadonlySet<string>>(
    Object.entries(catalogue.providers).map(([provider, models]) => [provider, new Set(models)]),
  );
  const avoided = new Map<string, string>(
    (config.delegation?.avoid ?? []).map((item) => [modelPairKey(item), item.reason]),
  );
  const bareOwners = bareOwnersOf(catalogue);
  checkSpec(config.default, "default", known, avoided, bareOwners, errors, cataloguePath);
  for (const role of WORKFLOW_ROLES) {
    checkSpec(config.roles?.[role], `roles.${role}`, known, avoided, bareOwners, errors, cataloguePath);
  }
  for (const project of Object.keys(config.projects ?? {}).sort()) {
    const entry = config.projects?.[project];
    if (entry === undefined) continue;
    checkSpec(entry.default, `projects.${project}.default`, known, avoided, bareOwners, errors, cataloguePath);
    for (const role of WORKFLOW_ROLES) {
      checkSpec(entry.roles?.[role], `projects.${project}.roles.${role}`, known, avoided, bareOwners, errors, cataloguePath);
    }
  }
  checkDelegationHarness(config, bareOwners, warnings);
  return { errors, warnings };
};

/** Erreurs de routage contre le catalogue (API historique : les avertissements de prose sont dans {@link checkModelsAgainstCatalogue}). */
export const validateModelsAgainstCatalogue = (
  config: ModelsConfig,
  catalogue: T3Catalogue,
): ReadonlyArray<string> => checkModelsAgainstCatalogue(config, catalogue).errors;
