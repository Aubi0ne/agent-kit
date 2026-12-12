/**
 * Ratchet quotidien (#233) : chaque jour, un run résorbe UNE entrée de la dette enregistrée d'un
 * Projet (une ligne « fichier, règle, compte » d'une baseline `*-baseline.tsv`, ADR 0004/0006).
 * Le déclencheur est l'horloge du tick de `dispatch` (au plus un run par jour et par Projet, jour
 * UTC) ; l'opt-in est le bloc `ratchet.files` de `harness.json`. Aucune entrée, aucune place ou
 * un run déjà lancé aujourd'hui : aucun run, et l'état local n'est pas consommé.
 *
 * Anti-doublon (AC-3) : le corps de la PR ouverte porte le marqueur `ratchet-entry: <clé>` ; une
 * entrée déjà marquée dans une PR ouverte est ignorée (la suivante est prise), de sorte que deux
 * PR ratchet ne portent jamais la même entrée. La mémoire locale (`lastRunDate`) borne la cadence
 * à un run par jour même si la PR est mergée dans la journée.
 *
 * Décision pure et testable ; la lecture des baselines et l'état local sont les seuls effets.
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateDir } from "./core.ts";

/** Une entrée de dette : un couple (fichier, règle) encore présent dans une baseline du Projet. */
export interface RatchetEntry {
  /** Baseline d'origine, telle que déclarée dans `ratchet.files` (ex. `lint-baseline.tsv`). */
  readonly baseline: string;
  readonly file: string;
  readonly rule: string;
  /** Violations encore enregistrées pour ce couple. */
  readonly count: number;
}

export interface RatchetState {
  /** Jour UTC (`AAAA-MM-JJ`) du dernier run ratchet lancé pour ce Projet. */
  readonly lastRunDate?: string;
}

export const emptyRatchetState: RatchetState = {};

/** Clé stable d'une entrée : `baseline:fichier:règle`. C'est elle que porte le marqueur de PR. */
export const ratchetEntryKey = (entry: RatchetEntry): string =>
  `${entry.baseline}:${entry.file}:${entry.rule}`;

/** Ligne de marqueur écrite en tête du corps de la PR ratchet ; c'est la preuve d'anti-doublon. */
export const ratchetEntryMarker = (entry: RatchetEntry): string =>
  `ratchet-entry: ${ratchetEntryKey(entry)}`;

/**
 * Référence synthétique du run (`ratchet-<slug>`, sans slash pour que `basename` la conserve) :
 * elle donne la branche `agent/ratchet-<slug>-<run>` du worktree.
 */
export const ratchetRef = (entry: RatchetEntry): string =>
  `ratchet-${ratchetEntryKey(entry).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}`;

/** Clé d'entrée portée par le corps d'une PR, ou `undefined` si la PR n'est pas un ratchet. */
export const parseRatchetEntryKey = (body: string): string | undefined =>
  /^ratchet-entry:\s*(\S+)\s*$/m.exec(body)?.[1];

const byEntry = (a: RatchetEntry, b: RatchetEntry): number =>
  a.baseline.localeCompare(b.baseline) || a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule);

/**
 * Lit une baseline au format `fichier<TAB>règle<TAB>compte` (format de `scripts/ratchet.sh debt`).
 * Compte absent = 1 ; compte nul, invalide ou ligne sans les deux premières colonnes : ignorés.
 * Le résultat est trié (baseline, fichier, règle) — l'ordre de prise est déterministe.
 */
export const parseRatchetBaseline = (content: string, baseline: string): ReadonlyArray<RatchetEntry> => {
  const entries: Array<RatchetEntry> = [];
  for (const line of content.split("\n")) {
    const [file, rule, rawCount] = line.replace(/\r$/, "").split("\t");
    if (file === undefined || rule === undefined || file.trim() === "" || rule.trim() === "") continue;
    const count = rawCount === undefined || rawCount.trim() === "" ? 1 : Number(rawCount);
    if (!Number.isInteger(count) || count <= 0) continue;
    entries.push({ baseline, file: file.trim(), rule: rule.trim(), count });
  }
  return entries.sort(byEntry);
};

/** Dette complète d'un Projet pour les baselines déclarées ; un fichier absent ne produit rien. */
export const readRatchetDebt = (repo: string, files: ReadonlyArray<string>): ReadonlyArray<RatchetEntry> =>
  files.flatMap((file) => {
    const path = join(repo, file);
    return existsSync(path) ? parseRatchetBaseline(readFileSync(path, "utf8"), file) : [];
  });

export interface RatchetTickInput {
  /** `false` = bloc `ratchet` absent de `harness.json` : la tâche quotidienne est désactivée. */
  readonly enabled: boolean;
  /** Dette lue sur le checkout du Projet (`readRatchetDebt`). */
  readonly entries: ReadonlyArray<RatchetEntry>;
  /** PR ouvertes `agent/` du Projet : leurs marqueurs désignent les entrées déjà en PR. */
  readonly openPrs?: ReadonlyArray<{ readonly body: string }>;
  readonly state: RatchetState;
  /** Instant du tick (ISO) ; le jour retenu est sa date UTC. */
  readonly now: string;
  /** Places libres ce tick (pool et plafond machine, après les suivis) ; absent = pas de plafond. */
  readonly slots?: number;
  /** Un run ratchet tourne déjà pour ce Projet (lu par l'adapter dans le store T3). */
  readonly activeRuns?: number;
  /** Projet `sandbox.required: true` : pas de Cage pour cette tâche, aucun run (comme `rework`). */
  readonly sandboxRequired?: boolean;
}

export interface RatchetAction {
  readonly entry: RatchetEntry;
  /** Clé de run T3 : `ratchet:<jour>:<clé d'entrée>` — un rejeu le même jour ne relance rien. */
  readonly key: string;
  /** Jour UTC du run (`AAAA-MM-JJ`). */
  readonly date: string;
}

export interface RatchetPlan {
  readonly action?: RatchetAction;
  readonly skipped: ReadonlyArray<{ readonly ref: string; readonly reason: string }>;
  /** État à persister si le run démarre : `lastRunDate` du jour seulement sur un lancement. */
  readonly state: RatchetState;
}

const utcDate = (now: string): string | undefined => {
  const ms = Date.parse(now);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : undefined;
};

/**
 * Plan déterministe d'un tick ratchet. Au plus une entrée par jour : la première entrée triée qui
 * n'est pas déjà en PR. Aucune action ne consomme le jour — le tick suivant (ou le lendemain)
 * repart sur le même état, sauf le lancement effectif qui pose `lastRunDate`.
 */
export const planRatchet = (input: RatchetTickInput): RatchetPlan => {
  const unchanged = (ref: string, reason: string): RatchetPlan => ({
    skipped: [{ ref, reason }],
    state: input.state,
  });
  if (!input.enabled) {
    return unchanged("ratchet", "ratchet non activé (harness.json sans ratchet)");
  }
  if (input.sandboxRequired === true) {
    return unchanged("ratchet", "sandbox.required : pas de Cage pour le ratchet, aucun run");
  }
  if (input.entries.length === 0) {
    return unchanged("ratchet", "dette vide : aucun run ratchet");
  }
  const date = utcDate(input.now);
  if (date === undefined) {
    return unchanged("ratchet", `horloge illisible : ${input.now}`);
  }
  if (input.state.lastRunDate === date) {
    return unchanged("ratchet", "run ratchet déjà lancé aujourd'hui");
  }
  if ((input.activeRuns ?? 0) > 0) {
    return unchanged("ratchet", "run ratchet déjà en cours");
  }
  const openKeys = new Set(
    (input.openPrs ?? []).flatMap((pr) => {
      const key = parseRatchetEntryKey(pr.body);
      return key === undefined ? [] : [key];
    }),
  );
  const skipped: Array<{ ref: string; reason: string }> = [];
  for (const entry of [...input.entries].sort(byEntry)) {
    const key = ratchetEntryKey(entry);
    if (openKeys.has(key)) {
      skipped.push({ ref: key, reason: "entrée déjà en PR" });
      continue;
    }
    if ((input.slots ?? Number.POSITIVE_INFINITY) < 1) {
      skipped.push({ ref: key, reason: "aucune place pour un ratchet" });
      return { skipped, state: input.state };
    }
    return {
      action: { entry, key: `ratchet:${date}:${key}`, date },
      skipped,
      state: { lastRunDate: date },
    };
  }
  return { skipped, state: input.state };
};

// ── Mémoire locale ──────────────────────────────────────────────────────────────

const stateFile = (project: string): string =>
  join(stateDir(), "ratchet", `${project.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

/** État local du ratchet d'un Projet ; un fichier absent ou illisible repart de zéro. */
export const readRatchetState = (project: string): RatchetState => {
  const file = stateFile(project);
  if (!existsSync(file)) return emptyRatchetState;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { lastRunDate?: unknown };
    return typeof raw.lastRunDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastRunDate)
      ? { lastRunDate: raw.lastRunDate }
      : emptyRatchetState;
  } catch {
    return emptyRatchetState;
  }
};

export const writeRatchetState = (project: string, state: RatchetState): void => {
  const file = stateFile(project);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
};
