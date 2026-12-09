import { resolveWorkflowDesignReviewModels, resolveWorkflowModel, resolveWorkflowModels } from "../../../harness/core.ts";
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

/** Modèle d'un rôle tel que T3 le rapporte : `provider` (instance), `model` s'il est connu. */
export interface ReportedModel {
  readonly provider: string;
  readonly model?: string;
}

/**
 * Projection lisible de `agentModel` pour le corps de PR : le nom du modèle vient du routage réel,
 * jamais d'un texte libre. Un rôle sans modèle affiche le provider seul (AC-2).
 */
export const reportedModel = (role: WorkflowRole, project?: string, home?: string): ReportedModel => {
  const { model } = agentModel(role, project, home);
  return model === undefined ? { provider: "T3 Code" } : { provider: model.instanceId, model: model.model };
};

/**
 * Modèle principal et fallbacks T3 d'un rôle, prêts pour le secours sur `usage_limit` (issue #166).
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
 * Modèle de l'Exécuteur : `provider/modèle#variante`, forme acceptée par OpenCode 2.4 (Sandcastle
 * 0.19 passerait autrement `--variant`, refusé). Sans modèle configuré, `undefined` : la Cage ne
 * peut pas démarrer un agent, l'appelant refuse explicitement.
 */
export const toCageModel = (spec: ModelSpec | undefined): string | undefined => {
  if (spec === undefined) return undefined;
  const variant = typeof spec.options?.variant === "string" && spec.options.variant !== "" ? `#${spec.options.variant}` : "";
  return `${spec.provider}/${spec.model}${variant}`;
};

/** Modèle de Cage obligatoire pour un rôle : un run sandboxé ne démarre pas sans routage. */
export const cageModel = (role: WorkflowRole, project?: string, home?: string): string => {
  const model = toCageModel(resolveWorkflowModel(role, project, home));
  if (model === undefined) {
    throw new Error(`models.json : aucun modèle pour le rôle « ${role} » (run sandboxé, ADR 0019) : définir le rôle ou le défaut du Home`);
  }
  return model;
};

/** Modèle de Cage du relecteur de design : `design-review` explicite, sinon repli sur `review` (AC-3). */
export const designReviewCageModel = (project?: string, home?: string): string => {
  const model = toCageModel(resolveWorkflowDesignReviewModels(project, home).primary);
  if (model === undefined) {
    throw new Error(
      'models.json : aucun modèle pour le relecteur de design (design-review, ni repli review) : définir roles.review ou roles["design-review"]',
    );
  }
  return model;
};
