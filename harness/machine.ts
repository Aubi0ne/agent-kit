/**
 * Plafond de runs simultanés de la machine (`machine.json` du Home Repo).
 *
 * La RAM est une propriété de l'hôte : le plafond appartient au Home, pas à chaque Projet
 * (ADR 0019, frontière). Un Projet peut demander moins via `dispatch.wip` (`harness.json`),
 * jamais plus. Fichier absent ou `maxRuns` omis = aucun plafond : le comportement d'avant est
 * conservé.
 *
 * Aucune dépendance, aucun import externe : TypeScript effaçable uniquement.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MACHINE_FILE = "machine.json";
export const MACHINE_VERSION = 1;

export interface MachineConfig {
  readonly version: number;
  readonly maxRuns?: number;
}

export interface MachineCheck {
  readonly ok: boolean;
  /** `absent` si le Home ne déclare rien, sinon le chemin du fichier. */
  readonly source: string;
  readonly config?: MachineConfig;
  readonly errors: ReadonlyArray<string>;
}

const TOP_KEYS = new Set(["version", "maxRuns"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Lit `<home>/machine.json`. Absent = `{ ok: true }` sans plafond. */
export const readMachineConfig = (home: string): MachineCheck => {
  const file = join(home, MACHINE_FILE);
  if (!existsSync(file)) return { ok: true, source: "absent", errors: [] };
  const fail = (...errors: ReadonlyArray<string>): MachineCheck => ({ ok: false, source: file, errors });

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return fail(`machine.json : JSON invalide (${detail}) — corriger ${file}`);
  }
  if (!isRecord(raw)) return fail(`machine.json : objet JSON attendu — corriger ${file}`);

  const unknown = Object.keys(raw).filter((key) => !TOP_KEYS.has(key));
  if (unknown.length > 0) {
    return fail(
      `machine.json : clé inconnue « ${unknown.join(", ")} » (clés : version, maxRuns) — corriger ${file}`,
    );
  }
  if (raw.version !== MACHINE_VERSION) {
    return fail(
      `machine.json : version ${String(raw.version)} inconnue (attendu ${MACHINE_VERSION}) — corriger ${file}`,
    );
  }

  const maxRuns = raw.maxRuns;
  if (
    maxRuns !== undefined &&
    (typeof maxRuns !== "number" || !Number.isInteger(maxRuns) || maxRuns < 1)
  ) {
    return fail(
      `machine.json : maxRuns doit être un entier ≥ 1 (reçu ${JSON.stringify(maxRuns)}) — corriger ${file} ou retirer maxRuns`,
    );
  }

  return {
    ok: true,
    source: file,
    config: maxRuns === undefined ? { version: MACHINE_VERSION } : { version: MACHINE_VERSION, maxRuns },
  };
};
