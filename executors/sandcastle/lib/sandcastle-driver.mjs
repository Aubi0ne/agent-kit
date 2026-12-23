/**
 * Driver réel de la Cage (ADR 0019) : Sandcastle 0.19.0 est importé à la demande, jamais par les
 * tests de `just check` (dépendance d'hôte, ADR 0009 amendé). La spec pure de `cage.mjs` est
 * traduite telle quelle ; le provider de la route choisit l'agent Sandcastle (#293) : OpenCode
 * reçoit `provider/modèle#variante` sans option `variant` (son CLI 2.4 la refuse), Claude Code
 * et Codex le modèle nu et l'effort en option propre. Les sessions Claude Code vivent sous
 * `sessionStorage.hostProjectsDir`, dans le dossier du run — jamais sous `~/.claude/projects`
 * de l'hôte. Le module Sandcastle est injectable pour prouver la traduction avec un faux agent.
 */
import { cageAgentKind } from "./model.mjs";

export { cageAgentKind };

/**
 * Source les identifiants montés avant `claude`. L'option `env` de Sandcastle les écrirait en clair
 * dans la commande (`export NOM='valeur'; …`), donc dans la liste des processus et les erreurs.
 */
const withClaudeEnv = (agent, path) =>
  path === undefined
    ? agent
    : {
        ...agent,
        buildPrintCommand: (options) => {
          const print = agent.buildPrintCommand(options);
          return { ...print, command: `set -a; . ${path} || exit 1; set +a; ${print.command}` };
        },
      };

/** Agent Sandcastle d'une spec de Cage ; un provider sans agent est refusé avant toute Cage. */
export const buildAgent = (sandcastle, spec) => {
  const kind = cageAgentKind(spec.provider);
  if (kind === undefined) {
    const error = new Error(
      `rôle « ${spec.role ?? spec.step ?? "?"} » : provider « ${String(spec.provider)} » sans agent Cage (attendu opencode, claudeAgent ou codex)`,
    );
    error.code = "EPROVIDER";
    throw error;
  }
  if (kind === "opencode") {
    return sandcastle.opencode(spec.model, {
      sessionStorage: { hostSessionsDir: spec.sessionsDir },
    });
  }
  if (kind === "claudeCode") {
    const agent = sandcastle.claudeCode(spec.model, {
      ...(spec.effort === undefined ? {} : { effort: spec.effort }),
      sessionStorage: { hostProjectsDir: spec.sessionsDir },
    });
    return withClaudeEnv(agent, spec.claudeEnvPath);
  }
  return sandcastle.codex(spec.model, {
    ...(spec.effort === undefined ? {} : { effort: spec.effort }),
    sessionStorage: { hostSessionsDir: spec.sessionsDir },
  });
};

export const createSandcastle = async ({ request, spec, paths, clone }, injected = {}) => {
  let sandcastle = injected.sandcastle;
  let docker = injected.docker;
  if (sandcastle === undefined || docker === undefined) {
    try {
      sandcastle ??= await import("@ai-hero/sandcastle");
      if (docker === undefined) ({ docker } = await import("@ai-hero/sandcastle/sandboxes/docker"));
    } catch (error) {
      throw new Error(
        `Sandcastle introuvable : installer l'Exécuteur sur l'hôte (cd executors/sandcastle && npm ci) — ${error.message}`,
      );
    }
  }
  // L'agent est construit avant la Cage : un provider sans agent Cage échoue au démarrage.
  const agent = spec.model === undefined ? undefined : buildAgent(sandcastle, spec);
  const sandbox = await sandcastle.createSandbox({
    branch: request.branch,
    baseBranch: request.start ?? request.base,
    cwd: clone ?? (request.runDir === undefined ? undefined : `${request.runDir}/clone`),
    sandbox: docker({
      imageName: spec.image,
      network: spec.network,
      capDrop: spec.capDrop,
      memory: spec.memory,
      pidsLimit: spec.pidsLimit,
      runArgs: spec.runArgs,
      env: spec.env,
      mounts: spec.mounts,
    }),
    hooks: {
      sandbox: {
        onSandboxReady: [{ command: spec.relayCommand }],
      },
    },
  });
  if (agent === undefined) {
    return {
      id: sandbox.sandboxId,
      head: paths?.socket,
      async run() {
        throw new Error("modèle absent : une Cage d'agent exige un modèle routé (provider/modèle pour OpenCode, modèle nu pour Claude Code et Codex)");
      },
      exec: (command) => sandbox.exec(command),
      close: () => sandbox.close(),
      raw: sandbox,
    };
  }
  return {
    id: sandbox.sandboxId,
    head: paths?.socket,
    async run({ prompt, resumeSession }) {
      const result = await sandbox.run({
        agent,
        prompt,
        ...(resumeSession === undefined ? {} : { resumeSession }),
      });
      return {
        stdout: result.stdout,
        // Le dernier tour porte la session ; Sandcastle ne la rend pas à la racine du run.
        sessionId: result.iterations?.at(-1)?.sessionId,
        commits: result.commits,
      };
    },
    exec: (command) => sandbox.exec(command),
    close: () => sandbox.close(),
    raw: sandbox,
  };
};
