/**
 * Identifiants de la suite `just check-executor`. Chaque invocation porte un jeton unique : deux
 * vérifications concurrentes (ou une relance après un serveur interrompu) ne se balaient pas
 * mutuellement par les étiquettes `agent-kit.run`.
 */
export const CHECK_RUN_PREFIX = "check-executor-";
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export const suiteToken = ({ pid = process.pid, nonce } = {}) => {
  const suffix = nonce ?? Math.random().toString(36).slice(2, 10);
  const token = `${pid}-${suffix.replaceAll(/[^A-Za-z0-9._-]/g, "").slice(0, 8)}`;
  if (!TOKEN.test(token)) throw new Error(`jeton de suite invalide : ${JSON.stringify(token)}`);
  return token;
};

export const checkRunId = (name, token) => {
  if (!NAME.test(name)) throw new Error(`nom de scénario invalide : ${JSON.stringify(name)}`);
  if (!TOKEN.test(token)) throw new Error(`jeton de suite invalide : ${JSON.stringify(token)}`);
  const id = `${CHECK_RUN_PREFIX}${token}-${name}`;
  if (id.length > 64) throw new Error(`runId de suite trop long : ${id}`);
  return id;
};

export const isCheckRun = (runId) => typeof runId === "string" && runId.startsWith(CHECK_RUN_PREFIX);
