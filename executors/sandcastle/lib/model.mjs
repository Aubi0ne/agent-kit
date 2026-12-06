/**
 * Format du modèle pour OpenCode 2.4 : `provider/modèle#variante`. OpenCode 2.4 refuse
 * `--variant` ; Sandcastle 0.19 le passerait par son option `variant`. La variante voyage donc
 * dans l'identifiant du modèle (contournement mesuré au spike n° 2).
 */
export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ModelError";
    this.code = code;
  }
}

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const VARIANT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export const parseModel = (model) => {
  if (typeof model !== "string") {
    throw new ModelError("EMODEL", `modèle invalide : ${JSON.stringify(model)} (attendu provider/modèle[#variante])`);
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

export const modelWithVariant = (model, variant) => {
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
