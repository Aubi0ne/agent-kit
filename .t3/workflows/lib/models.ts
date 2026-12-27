import { resolveWorkflowDesignReviewModels, resolveWorkflowModel, resolveWorkflowModels, resolveWorkflowVerifyUiModels } from "../../../harness/core.ts";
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
 * Agent Sandcastle que la Cage lance pour un rôle (#293) : la règle du harness natif s'applique
 * aussi en Cage — un modèle propriétaire tourne dans son harness (`claudeAgent` → Claude Code,
 * `codex` → Codex), jamais via OpenCode. `model` est prêt pour l'agent : `provider/modèle#variante`
 * pour OpenCode (OpenCode 2.4 refuse `--variant`, que Sandcastle 0.19 passerait autrement), le
 * modèle **nu** pour Claude Code et Codex, dont `options.effort` (repli `options.variant`) devient
 * l'`effort` de l'agent. Un provider sans agent Cage (`antigravity`…) est refusé ici, au démarrage
 * du run, en nommant le rôle et le provider.
 */
export type CageAgentKind = "opencode" | "claudeCode" | "codex";

export interface CageAgentSpec {
  readonly agent: CageAgentKind;
  readonly provider: string;
  readonly model: string;
  readonly effort?: string;
}

const CAGE_AGENT_BY_PROVIDER: Readonly<Record<string, CageAgentKind>> = {
  opencode: "opencode",
  claudeAgent: "claudeCode",
  codex: "codex",
};

/** Agent Sandcastle d'un provider de route, `undefined` s'il n'en a pas (ex. `antigravity`). */
export const cageAgentKind = (provider: string): CageAgentKind | undefined => CAGE_AGENT_BY_PROVIDER[provider];

const optionString = (spec: ModelSpec, name: string): string | undefined => {
  const value = spec.options?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

/**
 * Traduit une spec de route vers l'agent de Cage. Sans spec, `undefined` : la Cage ne peut pas
 * démarrer un agent, l'appelant refuse explicitement. Un provider sans agent Cage lève une erreur
 * qui nomme le provider ; `cageAgent`/`designReviewCageAgent` y ajoutent le rôle.
 */
export const toCageAgent = (spec: ModelSpec | undefined): CageAgentSpec | undefined => {
  if (spec === undefined) return undefined;
  const agent = cageAgentKind(spec.provider);
  if (agent === undefined) {
    throw new Error(
      `models.json : provider « ${spec.provider} » sans agent Cage pour le modèle « ${spec.model} » (attendu opencode, claudeAgent ou codex)`,
    );
  }
  if (agent === "opencode") {
    const variant = optionString(spec, "variant");
    // `models.json` porte déjà le fournisseur d'OpenCode (`opencode-go/…`) ; `spec.provider` est
    // l'instance T3 et ne le remplace que pour un modèle nu.
    const model = spec.model.includes("/") ? spec.model : `${spec.provider}/${spec.model}`;
    return { agent, provider: spec.provider, model: variant === undefined ? model : `${model}#${variant}` };
  }
  const effort = optionString(spec, "effort") ?? optionString(spec, "variant");
  return { agent, provider: spec.provider, model: spec.model, ...(effort === undefined ? {} : { effort }) };
};

/** Modèle prêt pour l'agent de Cage (`toCageAgent` sans provider ni effort) ; conservé pour les appelants historiques. */
export const toCageModel = (spec: ModelSpec | undefined): string | undefined => toCageAgent(spec)?.model;

const cageAgentForRole = (role: string, spec: ModelSpec | undefined, missing: string): CageAgentSpec => {
  let agent: CageAgentSpec | undefined;
  try {
    agent = toCageAgent(spec);
  } catch (error) {
    throw new Error(`models.json : rôle « ${role} » non lançable en Cage — ${(error as Error).message}`);
  }
  if (agent === undefined) throw new Error(missing);
  return agent;
};

/** Agent de Cage obligatoire pour un rôle : un run sandboxé ne démarre pas sans routage lançable. */
export const cageAgent = (role: WorkflowRole, project?: string, home?: string): CageAgentSpec =>
  cageAgentForRole(
    role,
    resolveWorkflowModel(role, project, home),
    `models.json : aucun modèle pour le rôle « ${role} » (run sandboxé, ADR 0019) : définir le rôle ou le défaut du Home`,
  );

/** Modèle de Cage obligatoire pour un rôle : un run sandboxé ne démarre pas sans routage. */
export const cageModel = (role: WorkflowRole, project?: string, home?: string): string => cageAgent(role, project, home).model;

/** Agent de Cage du relecteur de design : `design-review` explicite, sinon repli sur `review` (AC-3). */
export const designReviewCageAgent = (project?: string, home?: string): CageAgentSpec =>
  cageAgentForRole(
    "design-review",
    resolveWorkflowDesignReviewModels(project, home).primary,
    'models.json : aucun modèle pour le relecteur de design (design-review, ni repli review) : définir roles.review ou roles["design-review"]',
  );

/** Modèle de Cage du relecteur de design : `design-review` explicite, sinon repli sur `review` (AC-3). */
export const designReviewCageModel = (project?: string, home?: string): string => designReviewCageAgent(project, home).model;

/** Agent de Cage du vérificateur UI : `verify-ui` explicite, sinon repli sur `review` (AC-1). */
export const verifyUiCageAgent = (project?: string, home?: string): CageAgentSpec =>
  cageAgentForRole(
    "verify-ui",
    resolveWorkflowVerifyUiModels(project, home).primary,
    'models.json : aucun modèle pour le vérificateur UI (verify-ui, ni repli review) : définir roles.review ou roles["verify-ui"]',
  );

/** Modèle de Cage du vérificateur UI : `verify-ui` explicite, sinon repli sur `review` (AC-1). */
export const verifyUiCageModel = (project?: string, home?: string): string => verifyUiCageAgent(project, home).model;
