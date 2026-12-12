/**
 * Format du modèle par agent Cage (#293) : OpenCode prend `provider/modèle#variante` (OpenCode 2.4
 * refuse `--variant`, que Sandcastle 0.19 passerait autrement), Claude Code et Codex prennent le
 * modèle **nu** (`claude-opus-5-5`), l'effort voyageant dans son option propre. Un provider sans
 * agent Cage (`antigravity`, harness natif hors Cage) est refusé ici plutôt que lancé par OpenCode.
 */
export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ModelError";
    this.code = code;
  }
}

/** Provider de route → agent Sandcastle. `undefined` = les requêtes legacy, OpenCode par défaut. */
export const CAGE_AGENT_BY_PROVIDER = {
  opencode: "opencode",
  claudeAgent: "claudeCode",
  codex: "codex",
};

export const cageAgentKind = (provider) =>
  provider === undefined ? "opencode" : (CAGE_AGENT_BY_PROVIDER[provider] ?? undefined);

/** Efforts acceptés par `claudeCode(...)` et `codex(...)` chez Sandcastle 0.19. */
export const CAGE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export const assertEffort = (effort) => {
  if (effort === undefined || effort === "") return undefined;
  if (!CAGE_EFFORTS.includes(effort)) {
    throw new ModelError("EEFFORT", `effort invalide : ${JSON.stringify(effort)} (attendu ${CAGE_EFFORTS.join(" | ")})`);
  }
  return effort;
};

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const BARE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VARIANT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

const kindOf = (provider) => {
  const kind = cageAgentKind(provider);
  if (kind === undefined) {
    throw new ModelError(
      "EPROVIDER",
      `provider « ${String(provider)} » sans agent Cage (attendu opencode, claudeAgent ou codex)`,
    );
  }
  return kind;
};

export const parseModel = (model, provider) => {
  const kind = kindOf(provider);
  if (typeof model !== "string") {
    throw new ModelError(
      "EMODEL",
      kind === "opencode"
        ? `modèle invalide : ${JSON.stringify(model)} (attendu provider/modèle[#variante])`
        : `modèle invalide : ${JSON.stringify(model)} (attendu le modèle nu, sans provider)`,
    );
  }
  if (kind !== "opencode") {
    if (!BARE_MODEL.test(model)) {
      throw new ModelError("EMODEL", `modèle invalide : ${JSON.stringify(model)} (attendu le modèle nu, sans provider ni variante)`);
    }
    return { model };
  }
  const at = model.indexOf("#");
  const name = at === -1 ? model : model.slice(0, at);
  if (!MODEL.test(name)) {
    throw new ModelError("EMODEL", `modèle invalide : ${JSON.stringify(model)} (attendu provider/modèle[#variante])`);
  }
  if (at === -1) return { model };
  const variant = model.slice(at + 1);
  if (!VARIANT.test(variant)) {
    throw new ModelError("EVARIANT", `variante invalide : ${JSON.stringify(variant)}`);
  }
  return { model: model.slice(0, at), variant };
};

export const modelWithVariant = (model, variant, provider) => {
  const kind = kindOf(provider);
  if (kind !== "opencode") {
    if (variant !== undefined && variant !== "") {
      throw new ModelError(
        "EVARIANT",
        `variante ${JSON.stringify(variant)} inapplicable à ${kind} : passer l'effort par le champ effort`,
      );
    }
    if (typeof model !== "string" || !BARE_MODEL.test(model)) {
      throw new ModelError("EMODEL", `modèle invalide : ${JSON.stringify(model)} (attendu le modèle nu, sans provider ni variante)`);
    }
    return model;
  }
  if (typeof model !== "string" || !MODEL.test(model.includes("#") ? model.slice(0, model.indexOf("#")) : model)) {
    throw new ModelError("EMODEL", `modèle invalide : ${JSON.stringify(model)} (attendu provider/modèle[#variante])`);
  }
  if (model.includes("#")) {
    if (variant !== undefined && variant !== "") {
      throw new ModelError("EVARIANT", `variante déjà portée par le modèle ${model} : ne pas en passer une seconde`);
    }
    return model;
  }
  if (variant === undefined || variant === "") return model;
  if (!VARIANT.test(variant)) {
    throw new ModelError("EVARIANT", `variante invalide : ${JSON.stringify(variant)}`);
  }
  return `${model}#${variant}`;
};
