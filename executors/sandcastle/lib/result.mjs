/** Extraction de la balise `<result>` du dernier tour, derrière les bannières de Sandcastle. */
export class ResultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ResultError";
    this.code = code;
  }
}

const TAG = /<result>([\s\S]*?)<\/result>/g;

export const extractResult = (stdout) => {
  if (typeof stdout !== "string") throw new ResultError("ETAG", "sortie de l'agent absente");
  const matches = [...stdout.matchAll(TAG)];
  const last = matches.at(-1);
  if (last === undefined) {
    throw new ResultError("ETAG", "aucune balise <result> dans la sortie de l'agent");
  }
  let value;
  try {
    value = JSON.parse(last[1].trim());
  } catch {
    throw new ResultError("EJSON", "la balise <result> ne contient pas un JSON valide");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ResultError("EOBJECT", "la balise <result> doit contenir un objet JSON");
  }
  return value;
};
