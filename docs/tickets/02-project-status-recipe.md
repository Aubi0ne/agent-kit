# feat(harness): mesurer l'onboarding d'un projet avec just project-status

> **Migré** vers l’issue #29 — ce fichier reste comme historique, il n’est plus le tracker (voir `harness.json` et `docs/agents/issue-tracker.md`).

**Status:** migrated
**Blocked by:** 01-check-home-dispatch-and-contract-validation.md

## Contexte
Selon `docs/specs/2026-11-29-onboarding-projet-design.md`, la reprise d'un onboarding sur plusieurs sessions ne doit s'appuyer sur aucun fichier de suivi ni état stocké, mais être recalculée à la demande depuis le dépôt, le Home Repo et la forge. Ce ticket ajoute le module pur `harness/status.ts`, le script `scripts/project-status.mjs` et la recette `project-status` côté Kit et `templates/home/justfile`. Note : ce ticket modifie des fichiers protégés (`harness/`, `scripts/`, `tests/`, `justfile`) et requiert la levée humaine (`allowGuardChanges: true` sur `ticket-to-pr` / `ALLOW_GUARD_CHANGES=1 just guard`).

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné le module pur `harness/status.ts` (TypeScript effaçable, zéro import de moteur selon ADR 0001, `CommandRunner` injectable), quand il évalue un Projet, alors il retourne l'état ordonné des 8 étapes (`repo`, `cadre`, `socle`, `contrat`, `enregistre`, `backlog`, `prouve`, `dispatche`) avec `dispatche` marqué non bloquant (`blocking: false`), `backlog` vert dès que `listReady` retourne ≥ 1 ticket ou que `prouve` est vert, et `prouve` en statut `na` sur dépôt sans remote forge (observé via `tests/core.test.ts`).
- [ ] AC-2 : Étant donné un Projet cible, quand `project-status` s'exécute sans `--fast`, alors l'étape `socle` vérifie zéro `TODO: CUSTOMIZE`, les recettes `guard`/`check`, `.agents/skills/verify/SKILL.md` et exécute réellement `just guard && just check` ; quand `--fast` est passé, alors les contrôles structurels s'exécutent mais `just guard && just check` sont marqués `skipped` avec raison explicite sans jamais afficher `pass` (observé via `tests/core.test.ts` et CLI).
- [ ] AC-3 : Étant donné `scripts/project-status.mjs <nom-ou-chemin> [--home <chemin>] [--fast] [--json]`, quand une étape bloquante est en échec ou `skipped`, alors la commande sort avec le code `1` et affiche la prochaine action recommandée (ou un JSON structuré sous `--json`) ; quand toutes les étapes bloquantes sont `pass` ou `na`, alors la commande sort avec le code `0` même si `dispatche` est rouge (observé via CLI et `tests/core.test.ts`).
- [ ] AC-4 : Étant donné les recettes `project-status` exposées dans `justfile` et `templates/home/justfile` ainsi que le contrôle de `scripts/project-status.mjs` dans `check-templates`, quand `just check` tourne (dont `check-core`, `check-workflows` et `check-kit`), alors toutes les suites passent sans appel réseau (observé via `just check` et `tests/home-template.test.sh`).

## Fichiers probables
- `harness/status.ts` — évaluation déterministe des 8 étapes et formatage du rapport
- `scripts/project-status.mjs` — CLI exécutable exposant `--home`, `--fast`, `--json`
- `justfile` — ajout de la recette `project-status` et validation dans `check-templates`
- `templates/home/justfile` — ajout de la recette `project-status` déléguant au Kit avec `--home`
- `tests/core.test.ts` — tests déterministes sur dépôts jetables (progression complète, `--fast`, `--json`, `backlog` vidé avec `prouve` vert, forge simulée sans réseau)
- `tests/home-template.test.sh` — preuve de bout en bout de `just project-status` depuis un Home Repo instancié

## Hors périmètre
- Mise à jour du skill `/init-project` (ticket `03-init-project-harness-and-forge.md`).
- Création du skill `/new-project` (ticket `04-new-project-skill.md`).
- Vérification de l'enregistrement interne T3 Code depuis `harness/` (interdit par ADR 0001 ; traité côté skill dans le ticket `04`).

## Preuve /verify attendue
- Scénario `/verify` du Kit (`just check > "$VERIFY_ARTIFACTS_DIR/check.log" 2>&1` et preuve du guard du template dans `$VERIFY_ARTIFACTS_DIR/scratch-guard.log`), complété par `ALLOW_GUARD_CHANGES=1 just guard` justifié par la levée humaine.
- Exécution CLI de `just project-status` sur un Projet jetable incomplet (`exit=1`) puis complet (`exit=0`, avec et sans `--json` / `--fast`), archivée dans `$VERIFY_ARTIFACTS_DIR/project-status.log`.
