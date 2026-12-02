# feat(harness): contrat `sandbox` dans `harness.json` et préflight fail-closed

**Status:** needs-triage
**Blocked by:** None (can start immediately)

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` constate que `ticket-to-pr` et `weekly-retro` lancent des agents en `runtimeMode: "full-access"` sans aucune frontière, et que `dispatch` hérite du mode via `core.startTicketRun`. Avant d'implémenter une sandbox, le contrat doit déclarer ce que le projet exige et refuser un run qui ne peut pas le tenir. Ce ticket ajoute le champ `sandbox` et le préflight ; il ne sandboxe encore rien.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un `harness.json` contenant `"sandbox": { "kind": "bwrap", "required": true }`, quand `just check-contract <dépôt>` s'exécute, alors le contrat est valide (code 0) et la sortie `--json` contient le bloc `sandbox` ; un `kind` inconnu (`"docker-rootful"`, `"chroot"`) ou un `required` non booléen échoue avec un message actionnable (code 1), observé via `tests/core.test.ts` et `scripts/check-contract.mjs`.
- [ ] AC-2 : Étant donné un `harness.json` sans bloc `sandbox`, quand un run `resolveTicket` démarre, alors le comportement actuel est conservé (`kind: "none"`, `required: false`) et un avertissement non bloquant est journalisé ; observé via `tests/core.test.ts`.
- [ ] AC-3 : Étant donné un projet avec `"sandbox": { "kind": "bwrap", "required": true }` sur une machine où `bwrap` est absent (état mesuré le 2026-12-02), quand `resolveTicket` s'exécute, alors il échoue **avant** `createWorktree` avec un message qui nomme le `kind`, la sonde (`command -v bwrap`) et le correctif attendu, et `git worktree list` ne contient aucun nouveau worktree ; observé via un test avec un faux `PATH` et par la sortie CLI.
- [ ] AC-4 : Étant donné un projet avec `"sandbox": { "kind": "none", "required": false }` ou `required` absent, quand `resolveTicket` s'exécute, alors le run démarre comme aujourd'hui ; observé via `tests/core.test.ts` et un lancement `t3 workflow start` sur un dépôt jetable.
- [ ] AC-5 : `just guard && just check` passent, et la documentation du contrat (`docs/specs/2026-11-27-contrat-capacites-harness-design.md` ou `docs/agents/issue-tracker.md` selon l'endroit retenu) décrit les valeurs `none`, `bwrap`, `container`, `environment`, leurs prérequis et le défaut ; observé par `just check`.

## Fichiers probables
- `harness/capabilities.ts` — schéma `sandbox` (kind, required, network optionnel), défauts et erreurs
- `harness/core.ts` — préflight dans `resolveTicket` avant `createWorktree`
- `scripts/check-contract.mjs` — validation et sortie `--json`
- `tests/core.test.ts` — matrice de contrats (absent, partiel, kind inconnu, requis indisponible)
- `templates/project-base/AGENTS.md` ou `docs/agents/` — une ligne sur le champ, sans dupliquer la spec
- `.agents/skills/init-project/SKILL.md` — écriture du bloc lors de l'initialisation (si le skill est dans le périmètre du ticket)

Note : `harness/`, `scripts/` et `tests/` sont protégés par `just guard` ; ce ticket exige une levée humaine (`allowGuardChanges: true` ou label `allow-guard-changes`).

## Hors périmètre
- Construire ou installer la sandbox (tickets 07 à 09).
- Modifier `runtimeMode` des workflows : il reste `full-access`, la frontière est le contrat.
- Choisir `bwrap` vs `container` : la décision est humaine (spec, « Arbitrages humains »).

## Preuve /verify attendue
- `tests/core.test.ts` avec les fixtures de contrat (absent, valide, kind inconnu, requis indisponible) ; sortie archivée dans `$VERIFY_ARTIFACTS_DIR/sandbox-contract.log`.
- `just check-contract` exécuté sur deux dépôts jetables (valide → 0, invalide → 1) ; logs dans `$VERIFY_ARTIFACTS_DIR/check-contract.log`.
- `resolveTicket` avec un faux `PATH` sans `bwrap` : message d'erreur et absence de worktree, dans `$VERIFY_ARTIFACTS_DIR/preflight.log`.
