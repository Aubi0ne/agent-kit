/**
 * Mémoire locale des suivis par Projet (`followups/<projet>.json`) : tentatives de rework et clés
 * déjà traitées. Module sans dépendance du cœur pour être lu aussi par `core.linkTicketPr` sans
 * cycle d'import ; le format reste celui des suivis (`{ attempts, handled }`).
 *
 * Aucune dépendance, aucun import d'adapter : TypeScript effaçable uniquement.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface FollowupAttempt {
  /** Clé `rework:<PR>:<SHA>:<check>` déjà tentée. */
  readonly key: string;
  readonly pr: string;
  readonly check: string;
  readonly head: string;
}

/** Mémoire locale (par Projet) des tentatives et des clés déjà traitées. */
export interface FollowupState {
  readonly attempts: ReadonlyArray<FollowupAttempt>;
  readonly handled: ReadonlyArray<string>;
}

export const emptyFollowupState: FollowupState = { attempts: [], handled: [] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** État local des runs (preuves, faits de rétro, suivis), hors de tout dépôt. */
export const stateDir = (): string =>
  join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "home-repo");

const stateFile = (project: string): string =>
  join(stateDir(), "followups", `${project.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

/** État local du suivi d'un Projet ; un fichier absent ou illisible repart de zéro. */
export const readFollowupState = (project: string): FollowupState => {
  const file = stateFile(project);
  if (!existsSync(file)) return emptyFollowupState;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      attempts?: unknown;
      handled?: unknown;
    };
    const attempts = Array.isArray(raw.attempts)
      ? raw.attempts.filter(isRecord).flatMap((attempt) =>
          typeof attempt.key === "string" &&
          typeof attempt.pr === "string" &&
          typeof attempt.check === "string" &&
          typeof attempt.head === "string"
            ? [{ key: attempt.key, pr: attempt.pr, check: attempt.check, head: attempt.head }]
            : [],
        )
      : [];
    const handled = Array.isArray(raw.handled) ? raw.handled.filter((key): key is string => typeof key === "string") : [];
    return { attempts, handled };
  } catch {
    return emptyFollowupState;
  }
};

export const writeFollowupState = (project: string, state: FollowupState): void => {
  const file = stateFile(project);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
};

/** Numéro de PR extrait d'une URL GitHub/GitLab ou d'une référence `#N` / `N`. */
export const prNumberFromUrl = (value: string): string | undefined => {
  const trimmed = value.trim();
  const plain = /^#?(\d+)$/.exec(trimmed)?.[1];
  if (plain !== undefined) return plain;
  return /\/(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/.exec(trimmed)?.[1];
};

/** Clé d'idempotence locale du rattachement d'une PR (`linked:<PR>`). */
export const linkedKey = (pr: string | number): string => {
  const number = prNumberFromUrl(String(pr)) ?? String(pr).replace(/^#/, "");
  return `linked:${number}`;
};

/** Vrai quand la PR a déjà été rattachée une fois : aucun retrait humain n'est combattu. */
export const isPrLinked = (project: string, pr: string | number): boolean =>
  readFollowupState(project).handled.includes(linkedKey(pr));

/** Enregistre `linked:<PR>` dans `handled` sans toucher aux tentatives existantes (idempotent). */
export const markPrLinked = (project: string, pr: string | number): void => {
  const state = readFollowupState(project);
  const key = linkedKey(pr);
  if (state.handled.includes(key)) return;
  writeFollowupState(project, { attempts: state.attempts, handled: [...state.handled, key] });
};
