import { resolveWorkflowModel } from "../../../harness/core.ts";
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

/** Option `{ model }` prête à étaler dans `T3.agent(...)`, ou `{}` si aucun routage n'est configuré. */
export const agentModel = (role: WorkflowRole, project?: string, home?: string): { readonly model?: T3Model } => {
  const model = toT3Model(resolveWorkflowModel(role, project, home));
  return model === undefined ? {} : { model };
};
