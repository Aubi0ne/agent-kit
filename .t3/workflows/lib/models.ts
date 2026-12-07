import { resolveWorkflowModel, resolveWorkflowModels } from "../../../harness/core.ts";
import type { ModelSpec, WorkflowRole } from "../../../harness/models.ts";

export interface T3ModelOption {
  readonly id: string;
  readonly value: string | boolean;
}

export interface T3Model {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<T3ModelOption>;
}

export interface AgentModels {
  readonly model?: T3Model;
  readonly fallback: ReadonlyArray<T3Model>;
}

/** Convertit une sélection agnostique du harness vers le format `model` attendu par `T3.agent(...)`. */
export const toT3Model = (spec: ModelSpec | undefined): T3Model | undefined => {
  if (spec === undefined) return undefined;
  const entries = spec.options === undefined ? [] : Object.entries(spec.options).map(([id, value]) => ({ id, value }));
  return {
    instanceId: spec.provider,
    model: spec.model,
    ...(entries.length === 0 ? {} : { options: entries }),
  };
};

/** Convertit une liste ordonnée de specs en modèles T3, en conservant l'ordre. */
export const toT3Models = (specs: ReadonlyArray<ModelSpec>): ReadonlyArray<T3Model> =>
  specs.flatMap((spec) => {
    const model = toT3Model(spec);
    return model === undefined ? [] : [model];
  });

/** Option `{ model }` prête à étaler dans `T3.agent(...)`, ou `{}` si aucun routage n'est configuré. */
export const agentModel = (role: WorkflowRole, project?: string, home?: string): { readonly model?: T3Model } => {
  const model = toT3Model(resolveWorkflowModel(role, project, home));
  return model === undefined ? {} : { model };
};

/**
 * Modèle principal et fallbacks T3 d'un rôle, prêts pour le secours sur `usage_limit` (issue #130).
 * `agentModel` reste l'API historique des workflows : ce PR n'en change pas le comportement.
 */
export const agentModels = (role: WorkflowRole, project?: string, home?: string): AgentModels => {
  const resolved = resolveWorkflowModels(role, project, home);
  const model = toT3Model(resolved.primary);
  return {
    ...(model === undefined ? {} : { model }),
    fallback: toT3Models(resolved.fallback),
  };
};

/** Liste T3 ordonnée des fallbacks d'un rôle (sans le principal). */
export const agentFallbackModels = (role: WorkflowRole, project?: string, home?: string): ReadonlyArray<T3Model> =>
  agentModels(role, project, home).fallback;

/**
 * Modèle de la Cage (`provider/modèle#variante`) pour un rôle. L'Exécuteur ne parle qu'à OpenCode :
 * un rôle routé vers Claude Code ou Antigravity n'a pas de modèle de Cage et doit rester sur T3.
 */
export const cageModel = (role: WorkflowRole, project?: string, home?: string): string => {
  const spec = resolveWorkflowModel(role, project, home);
  if (spec === undefined) throw new Error(`models.json : aucun modèle pour le rôle « ${role} » (la Cage exige provider/modèle#variante)`);
  const variant = spec.options?.variant;
  return typeof variant === "string" && variant !== "" ? `${spec.model}#${variant}` : spec.model;
};
