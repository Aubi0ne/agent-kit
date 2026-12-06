/**
 * Driver réel de la Cage (ADR 0019) : Sandcastle 0.19.0 est importé à la demande, jamais par les
 * tests de `just check` (dépendance d'hôte, ADR 0009 amendé). La spec pure de `cage.mjs` est
 * traduite telle quelle ; `opencode()` reçoit `provider/modèle#variante` et aucune option
 * `variant`, que son CLI 2.4 refuse.
 */
export const createSandcastle = async ({ request, spec, paths, clone }) => {
  let sandcastle;
  let docker;
  try {
    sandcastle = await import("@ai-hero/sandcastle");
    ({ docker } = await import("@ai-hero/sandcastle/sandboxes/docker"));
  } catch (error) {
    throw new Error(
      `Sandcastle introuvable : installer l'Exécuteur sur l'hôte (cd executors/sandcastle && npm ci) — ${error.message}`,
    );
  }
  const sandbox = await sandcastle.createSandbox({
    branch: request.branch,
    baseBranch: request.base,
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
  if (spec.model === undefined) {
    return {
      id: sandbox.sandboxId,
      head: paths?.socket,
      async run() {
        throw new Error("modèle absent : une Cage d'agent exige provider/modèle#variante");
      },
      exec: (command) => sandbox.exec(command),
      close: () => sandbox.close(),
      raw: sandbox,
    };
  }
  const agent = sandcastle.opencode(spec.model, {
    sessionStorage: { hostSessionsDir: spec.sessionsDir },
  });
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
