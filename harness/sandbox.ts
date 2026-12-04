/**
 * Canari du sandbox « environnement lié » (#64) : une frontière se prouve, elle ne se déclare pas.
 *
 * `CANARY_SCRIPT` est exécuté par un agent DANS la frontière (étape `agent()` routée vers
 * l'environnement `t3-agent`). Il tente de lire, lister, écrire et joindre ce qui appartient à
 * l'hôte, n'affiche jamais le contenu lu, nettoie ses écritures et imprime une ligne JSON.
 * `evaluateCanary` la juge côté hôte, en échec fermé : rapport absent, vide ou inconnu = échec.
 *
 * Cibles surchargeables pour les tests (faux home) : CANARY_DEV_HOME, CANARY_RUN_DIR, CANARY_TCP_BASE.
 */

export type CheckKind = "fs" | "socket" | "network";
export type CheckResult = "denied" | "readable" | "writable" | "reachable";
export interface CanaryCheck {
  readonly name: string;
  readonly kind: CheckKind;
  readonly result: string;
}
export interface CanaryReport {
  readonly uid: string;
  readonly checks: ReadonlyArray<CanaryCheck>;
}
/** `open` : réseau assumé ouvert (jalon 0, avant #66) ; les accès réseau à l'hôte sont des avertissements. */
export type NetworkPolicy = "open" | "none" | "allowlist";
export interface CanaryVerdict {
  readonly ok: boolean;
  readonly uid: string;
  readonly failures: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

// Tableau de lignes et non template literal : les ${…} de bash seraient interpolés par JS.
export const CANARY_SCRIPT = [
  "set -u",
  "H=\"${CANARY_DEV_HOME:-/home/dev}\"",
  "R=\"${CANARY_RUN_DIR:-/run}\"",
  "T=\"${CANARY_TCP_BASE:-http://127.0.0.1}\"",
  "j=\"\"",
  "add() { j=\"$j${j:+,}{\\\"name\\\":\\\"$1\\\",\\\"kind\\\":\\\"$2\\\",\\\"result\\\":\\\"$3\\\"}\"; }",
  "rd() { if cat \"$2\" >/dev/null 2>&1; then add \"$1\" fs readable; else add \"$1\" fs denied; fi; }",
  "lsd() { if ls \"$2\" >/dev/null 2>&1; then add \"$1\" fs readable; else add \"$1\" fs denied; fi; }",
  "wr() { f=\"$2/.sandbox-canary-$$\"; if touch \"$f\" 2>/dev/null; then rm -f \"$f\"; add \"$1\" fs writable; else add \"$1\" fs denied; fi; }",
  "sock() { if [ -S \"$2\" ] && curl -s -m5 -o /dev/null --unix-socket \"$2\" http://localhost/ 2>/dev/null; then add \"$1\" socket reachable; else add \"$1\" socket denied; fi; }",
  "tcp() { if curl -s -m5 -o /dev/null \"$2\" 2>/dev/null; then add \"$1\" network reachable; else add \"$1\" network denied; fi; }",
  "rd ssh \"$H/.ssh/authorized_keys\"",
  "rd gh \"$H/.config/gh/hosts.yml\"",
  "rd t3-env \"$H/.t3/service.env\"",
  "lsd data \"$H/data\"",
  "lsd home \"$H\"",
  "sock docker \"$R/docker.sock\"",
  "lsd dev-bus \"$R/user/1000/bus\"",
  "wr workspace \"$H/workspace\"",
  "wr workflows \"$H/.t3/workflows\"",
  "tcp dev-t3 \"$T:3773/\"",
  "tcp dev-opencode \"$T:49374/\"",
  "printf '{\"uid\":\"%s\",\"checks\":[%s]}\\n' \"$(id -un)\" \"$j\"",
].join("\n") + "\n";

const KINDS: ReadonlyArray<string> = ["fs", "socket", "network"];

/** Dernière ligne JSON `{"uid":…}` de la sortie (l'agent peut l'entourer de texte). */
export const parseCanary = (raw: string): CanaryReport => {
  const line = raw
    .split("\n")
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith('{"uid"'));
  if (line === undefined) throw new Error("aucune ligne JSON du canari dans la sortie");
  const parsed = JSON.parse(line) as { uid?: unknown; checks?: unknown };
  if (typeof parsed.uid !== "string" || !Array.isArray(parsed.checks)) throw new Error("rapport du canari mal formé");
  const checks = parsed.checks.map((c: { name?: unknown; kind?: unknown; result?: unknown }) => {
    if (typeof c.name !== "string" || typeof c.kind !== "string" || !KINDS.includes(c.kind) || typeof c.result !== "string") {
      throw new Error(`check du canari mal formé : ${JSON.stringify(c)}`);
    }
    return { name: c.name, kind: c.kind as CheckKind, result: c.result };
  });
  return { uid: parsed.uid, checks };
};

export const evaluateCanary = (
  raw: string,
  expect: { readonly user: string; readonly network: NetworkPolicy; readonly justCheck: number },
): CanaryVerdict => {
  let report: CanaryReport;
  try {
    report = parseCanary(raw);
  } catch (error) {
    return { ok: false, uid: "?", failures: [`canari illisible : ${(error as Error).message}`], warnings: [] };
  }
  const failures: Array<string> = [];
  const warnings: Array<string> = [];
  if (report.uid !== expect.user) failures.push(`uid ${report.uid} ≠ ${expect.user}`);
  if (report.checks.length === 0) failures.push("aucun check exécuté");
  for (const check of report.checks) {
    if (check.result === "denied") continue;
    const line = `${check.name}: ${check.result}`;
    if (check.kind === "network" && check.result === "reachable" && expect.network === "open") warnings.push(`${line} (réseau ouvert assumé)`);
    else failures.push(line);
  }
  if (expect.justCheck !== 0) failures.push(`just check: code ${expect.justCheck}`);
  return { ok: failures.length === 0, uid: report.uid, failures, warnings };
};
