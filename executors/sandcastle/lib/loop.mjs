/**
 * Boucle d'une phase (ADR 0019, AC-8) : agent, puis proxy COUPÉ, gate, proxy RELANCÉ, et reprise
 * de session pour la correction. Le `Sandbox` et le proxy sont injectés : `just check` prouve
 * l'ordre sans Docker ni dépendance.
 */
import { assertGateCommand, assertPinnedSha, gateCommandFor } from "./cage.mjs";
import { extractResult } from "./result.mjs";

export class LoopError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LoopError";
    this.code = code;
  }
}

const tail = (text, max = 4000) => (typeof text === "string" && text.length > max ? text.slice(-max) : text ?? "");

const correctionPrompt = (gate) => [
  `Le gate a échoué (code ${gate.exitCode}). Corrige le dépôt puis laisse le gate repasser.`,
  "Dernières lignes du gate :",
  tail(gate.stderr) || tail(gate.stdout) || "(aucune sortie)",
  "Termine par <result>{...}</result>.",
].join("\n");

export const runLoop = async ({
  sandbox,
  proxy,
  prompt,
  gateCommand,
  base,
  maxAttempts = 3,
  initialSession,
}) => {
  try {
    assertPinnedSha(base);
    assertGateCommand(gateCommand);
    gateCommandFor(gateCommand, base);
  } catch (error) {
    throw new LoopError(error.code ?? "ELOOP", error.message);
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new LoopError("EATTEMPTS", `maxAttempts invalide : ${JSON.stringify(maxAttempts)}`);
  }
  const attempts = [];
  let sessionId = initialSession;
  let output;
  let lastGate;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const run = await sandbox.run({
      prompt: attempt === 1 ? prompt : correctionPrompt(lastGate),
      ...(sessionId === undefined ? {} : { resumeSession: sessionId }),
    });
    output = extractResult(run.stdout);
    if (typeof run.sessionId === "string" && run.sessionId !== "") sessionId = run.sessionId;

    await proxy.down();
    let gate;
    try {
      gate = await sandbox.exec(gateCommandFor(gateCommand, base));
    } finally {
      await proxy.up();
    }
    lastGate = {
      exitCode: typeof gate.exitCode === "number" ? gate.exitCode : gate.code ?? 1,
      stdout: gate.stdout ?? "",
      stderr: gate.stderr ?? "",
    };
    attempts.push({ attempt, sessionId, output, gate: lastGate });
    if (lastGate.exitCode === 0) {
      return { ok: true, base, attempts, sessionId, output };
    }
  }
  return { ok: false, base, attempts, sessionId, output };
};
