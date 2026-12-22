/**
 * Spécification pure d'une Cage (ADR 0019) : réseau `none`, capacités retirées sauf `CHOWN`,
 * `no-new-privileges`, `--init`, mémoire et processus plafonnés, étiquettes `agent-kit.run` /
 * `agent-kit.step`, `auth.json` dédié en lecture seule, socket du proxy monté, relais dans la Cage.
 * Aucune dépendance : le driver Sandcastle ne fait que traduire cette spec.
 */
import { assertEffort, cageAgentKind, modelWithVariant } from "./model.mjs";

export const CAGE_AUTH_PATH = "/home/agent/.local/share/opencode/auth.json";
/**
 * Identifiants de Claude Code (#294) : un fichier `NOM=valeur` du Home, monté en lecture seule et
 * sourcé DANS la Cage. Le kit n'en lit jamais le contenu : la valeur n'est ni dans une requête, ni
 * dans une commande, ni dans `docker inspect`.
 */
export const CAGE_CLAUDE_ENV_PATH = "/home/agent/claude.env";
export const CAGE_EGRESS_PATH = "/run/egress";
export const CAGE_RELAY_PATH = "/home/agent/relay.cjs";

export class CageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CageError";
    this.code = code;
  }
}

const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MEMORY = /^\d+(?:\.\d+)?[mg]$/;
const SOCKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const assertPinnedSha = (sha) => {
  if (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) {
    throw new CageError(
      "EBASE",
      `base invalide : ${JSON.stringify(sha)} ; un SHA figé (40 ou 64 hexadécimaux) est exigé, jamais un nom de branche`,
    );
  }
  return sha;
};

export const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

export const assertGateCommand = (command) => {
  if (typeof command !== "string" || command.trim() === "") {
    throw new CageError("EGATE", "commande de gate absente");
  }
  if (command.includes("AGENT_GUARD_BASE")) {
    throw new CageError("EGATE", "la commande de gate ne fixe pas AGENT_GUARD_BASE : l'Exécuteur le fait avec le SHA de base");
  }
  return command;
};

/** `AGENT_GUARD_BASE` reçoit uniquement le SHA figé ; une branche n'atteint jamais le gate. */
export const gateCommandFor = (command, base) => {
  assertGateCommand(command);
  assertPinnedSha(base);
  // `export` porte la variable à TOUTE la commande composée (`just guard && just check`), pas
  // seulement au premier mot comme une affectation préfixée.
  return `export AGENT_GUARD_BASE=${shellQuote(base)}; ${command}`;
};

const label = (name, value) => {
  if (typeof value !== "string" || !LABEL.test(value)) {
    throw new CageError("ELABEL", `${name} invalide pour une étiquette : ${JSON.stringify(value)}`);
  }
  return value;
};

const optionalMount = (request) => {
  if (request.evidenceStaging === undefined) return [];
  if (typeof request.evidenceStaging !== "string" || !request.evidenceStaging.startsWith("/")) {
    throw new CageError("EMOUNT", "evidenceStaging doit être un chemin absolu");
  }
  return [{ hostPath: request.evidenceStaging, sandboxPath: "/run/evidence", readonly: false }];
};

export const buildCageSpec = (request) => {
  const runId = label("runId", request.runId);
  const step = label("step", request.step);
  if (typeof request.image !== "string" || request.image.trim() === "" || /\s/.test(request.image)) {
    throw new CageError("EIMAGE", `image invalide : ${JSON.stringify(request.image)}`);
  }
  const memory = request.memory ?? "1500m";
  if (!MEMORY.test(memory)) throw new CageError("EMEMORY", `mémoire invalide : ${JSON.stringify(memory)}`);
  const pidsLimit = request.pidsLimit ?? 512;
  if (!Number.isInteger(pidsLimit) || pidsLimit < 1 || pidsLimit > 1_000_000) {
    throw new CageError("EPIDS", `pidsLimit invalide : ${JSON.stringify(pidsLimit)}`);
  }
  for (const name of ["relayFile", "egressDir"]) {
    if (typeof request[name] !== "string" || !request[name].startsWith("/")) {
      throw new CageError("EMOUNT", `${name} doit être un chemin absolu`);
    }
  }
  if (request.authFile !== undefined && (typeof request.authFile !== "string" || !request.authFile.startsWith("/"))) {
    throw new CageError("EMOUNT", "authFile doit être un chemin absolu");
  }
  if (request.claudeEnvFile !== undefined && (typeof request.claudeEnvFile !== "string" || !request.claudeEnvFile.startsWith("/"))) {
    throw new CageError("EMOUNT", "claudeEnvFile doit être un chemin absolu");
  }
  if (request.socketName !== undefined && (typeof request.socketName !== "string" || !SOCKET.test(request.socketName))) {
    throw new CageError("ESOCKET", `socketName invalide : ${JSON.stringify(request.socketName)}`);
  }
  const socketName = request.socketName ?? "proxy.sock";
  const agentKind = cageAgentKind(request.provider);
  const model = request.model === undefined ? undefined : modelWithVariant(request.model, request.variant, request.provider);
  // L'effort n'existe que pour Claude Code et Codex ; OpenCode porte sa variante dans le modèle.
  const effort = agentKind === "opencode" ? undefined : assertEffort(request.effort);
  // Seulement pour un tour d'agent Claude Code : ni gate, ni exec, ni OpenCode ne le voient.
  const claudeEnv = agentKind === "claudeCode" && model !== undefined ? request.claudeEnvFile : undefined;
  const mounts = [
    ...(request.authFile === undefined || agentKind !== "opencode"
      ? []
      : [{ hostPath: request.authFile, sandboxPath: CAGE_AUTH_PATH, readonly: true }]),
    ...(claudeEnv === undefined ? [] : [{ hostPath: claudeEnv, sandboxPath: CAGE_CLAUDE_ENV_PATH, readonly: true }]),
    { hostPath: request.egressDir, sandboxPath: CAGE_EGRESS_PATH, readonly: true },
    { hostPath: request.relayFile, sandboxPath: CAGE_RELAY_PATH, readonly: true },
    ...optionalMount(request),
  ];
  return {
    runId,
    step,
    image: request.image,
    // Un clone inscriptible, un `.git` du clone en lecture seule : le driver Sandcastle monte le
    // worktree du clone, jamais un worktree du dépôt principal.
    network: "none",
    capDrop: ["ALL"],
    runArgs: [
      "--security-opt",
      "no-new-privileges",
      "--init",
      "--cap-add",
      "CHOWN",
      "--label",
      `agent-kit.run=${runId}`,
      "--label",
      `agent-kit.step=${step}`,
    ],
    memory,
    pidsLimit,
    env: {
      HTTPS_PROXY: "http://127.0.0.1:3128",
      HTTP_PROXY: "http://127.0.0.1:3128",
      GIT_AUTHOR_NAME: "agent-kit",
      GIT_AUTHOR_EMAIL: "agent-kit@localhost",
      GIT_COMMITTER_NAME: "agent-kit",
      GIT_COMMITTER_EMAIL: "agent-kit@localhost",
    },
    mounts,
    relayCommand: `setsid nohup node ${CAGE_RELAY_PATH} ${CAGE_EGRESS_PATH}/${socketName} >/tmp/relay.log 2>&1 &`,
    model,
    provider: request.provider,
    agentKind,
    effort,
    claudeEnvPath: claudeEnv === undefined ? undefined : CAGE_CLAUDE_ENV_PATH,
    role: request.role ?? step,
    // Sandcastle 0.19 passerait `--variant` ; OpenCode 2.4 le refuse. La variante est déjà dans `model`.
    variantOption: undefined,
    sessionsDir: request.sessionsDir,
  };
};
