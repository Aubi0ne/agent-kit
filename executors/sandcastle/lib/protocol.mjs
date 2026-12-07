/**
 * Contrat JSON de l'Exécuteur (ADR 0019) : une requête sur stdin, une réponse sur la DERNIÈRE
 * ligne de stdout (Sandcastle écrit ses bannières sur stdout). Toute erreur est une réponse JSON
 * `{ ok: false, error: { code, message } }`, jamais un code de sortie seul.
 */
import { assertPinnedSha } from "./cage.mjs";

export const EXECUTOR_OPS = ["loop", "resume", "exec", "gate", "harvest", "finish"];

export class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REQUIRED = {
  loop: ["repo", "runDir", "branch", "base", "image", "model", "prompt", "gateCommand", "authFile", "policyFile"],
  resume: ["runDir", "branch", "base", "image", "model", "prompt", "gateCommand", "authFile", "policyFile"],
  exec: ["runDir", "image", "command"],
  gate: ["runDir", "image", "base", "branch"],
  harvest: ["runDir", "branch", "base", "hostRepo"],
  finish: ["runDir"],
};

const field = (request, name) => {
  const value = request[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ProtocolError("EFIELD", `champ « ${name} » absent ou vide (opération ${String(request.op)})`);
  }
  return value;
};

/** Valide et normalise une requête ; les champs inconnus sont conservés pour l'avenir. */
export const parseRequest = (raw) => {
  let request;
  try {
    request = JSON.parse(raw);
  } catch {
    throw new ProtocolError("EJSON", "requête illisible : JSON attendu sur stdin");
  }
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    throw new ProtocolError("EJSON", "requête illisible : un objet JSON est attendu");
  }
  if (!EXECUTOR_OPS.includes(request.op)) {
    throw new ProtocolError("EOP", `opération « ${String(request.op)} » inconnue (attendu ${EXECUTOR_OPS.join(" | ")})`);
  }
  const runId = field(request, "runId");
  const step = field(request, "step");
  if (!RUN_ID.test(runId)) throw new ProtocolError("ERUNID", `runId invalide : ${JSON.stringify(runId)}`);
  if (!RUN_ID.test(step)) throw new ProtocolError("ESTEP", `step invalide : ${JSON.stringify(step)}`);
  for (const name of REQUIRED[request.op]) field(request, name);
  if (["loop", "resume", "gate", "harvest"].includes(request.op)) {
    try {
      assertPinnedSha(request.base);
    } catch (error) {
      throw new ProtocolError("EBASE", error.message);
    }
  } else if (request.base !== undefined) {
    try {
      assertPinnedSha(request.base);
    } catch (error) {
      throw new ProtocolError("EBASE", error.message);
    }
  }
  return request;
};

/** Dernière ligne JSON de stdout, même derrière les bannières de Sandcastle. */
export const parseResponseLine = (stdout) => {
  const line = stdout
    .split("\n")
    .map((candidate) => candidate.trim())
    .filter((candidate) => candidate.startsWith("{"))
    .pop();
  if (line === undefined) throw new ProtocolError("ERESP", "aucune réponse JSON sur la dernière ligne de stdout");
  try {
    return JSON.parse(line);
  } catch {
    throw new ProtocolError("ERESP", "la dernière ligne de stdout n'est pas un JSON valide");
  }
};

export const encodeResponse = (response) => `${JSON.stringify(response)}\n`;

export const errorResponse = (error) => ({
  ok: false,
  error: {
    code: typeof error?.code === "string" ? error.code : "EEXEC",
    message: error instanceof Error ? error.message : String(error),
  },
});
