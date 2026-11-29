# feat(skills): ajouter le skill runbook /new-project piloté par project-status

> **Migré** vers l’issue #31 — ce fichier reste comme historique, il n’est plus le tracker (voir `harness.json` et `docs/agents/issue-tracker.md`).

**Status:** migrated
**Blocked by:** 02-project-status-recipe.md, 03-init-project-harness-and-forge.md

## Contexte
Selon `docs/specs/2026-11-29-onboarding-projet-design.md`, un skill fin `/new-project` doit unifier le parcours complet de création d'un Projet en s'appuyant exclusivement sur `just project-status` pour reprendre à la bonne étape sans jamais dupliquer d'état. Ce ticket crée `.agents/skills/new-project/SKILL.md` et le référence dans `README.md` et `AGENTS.md`.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `.agents/skills/new-project/SKILL.md`, quand on inspecte son frontmatter et sa structure, alors il déclare `name: new-project`, une `description:` explicite et `disable-model-invocation: true`, tient en une page concise sans aucun fichier d'état stocké, et démarre toute reprise sur un Projet existant par `just project-status <nom> --json` depuis `$AGENT_HOME` (observé via `just check-skills` et inspection du skill).
- [ ] AC-2 : Étant donné le runbook dans `.agents/skills/new-project/SKILL.md`, alors il enchaîne strictement l'ordre validé : cadrage d'abord (`/grill-with-docs` par défaut en 1 session, ou dépôt nu git + forge privée sur confirmation + `/wayfinder` si Projet gros/flou) convergeant vers `/to-spec` (`docs/specs/` + `GLOSSARY.md` ≥ 3 termes) → `/init-project` en une passe stricte → `/to-tickets` → vérification de l'enregistrement T3 Code (`t3_project_list` / `t3 project add`) → lancement manuel du premier `ticket-to-pr` (observé par inspection du skill).
- [ ] AC-3 : Étant donné la fin du runbook une fois l'étape `prouve` verte, alors `/new-project` affiche à l'humain la ligne exacte à ajouter dans `## Dispatch` de `$AGENT_HOME/AGENTS.md` (en rappelant `just check` dans `$AGENT_HOME`) avec interdiction explicite de modifier `## Dispatch` automatiquement (observé par inspection du skill).
- [ ] AC-4 : Étant donné les mises à jour de `README.md` et `AGENTS.md` (documentant `/new-project`, `just project-status` et `just check-contract`), quand `just guard && just check` s'exécutent sans levée humaine, alors `check-skills`, `check-docs` (`AGENTS.md` < 120 lignes) et l'ensemble de `just check` passent (observé via `just guard && just check`).

## Fichiers probables
- `.agents/skills/new-project/SKILL.md` — nouveau skill runbook sans état piloté par `just project-status`
- `README.md` — ajout des commandes `just check-contract`, `just project-status` et du flux `/new-project`
- `AGENTS.md` — mention concise de `/new-project` et `just project-status` en respectant `< 120` lignes

## Hors périmètre
- Création d'un workflow T3 Code d'onboarding ou stockage d'état dans T3 / sur disque.
- Modification directe de `home-perso` (qui consommera la nouveauté via `kit_ref` après release).
- Scripts ou code TypeScript dans `harness/`, `scripts/` ou `tests/`.

## Preuve /verify attendue
- Scénario `/verify` du Kit : `just guard` (sortie `0` sans `ALLOW_GUARD_CHANGES=1`) et `just check > "$VERIFY_ARTIFACTS_DIR/check.log" 2>&1` (incluant `check-skills` et `check-docs`), plus `$VERIFY_ARTIFACTS_DIR/scratch-guard.log`.
- Vérification des liens/skills : simulation isolée avec `./scripts/link-skills.sh` ou vérification via `tests/link-skills.test.sh` que `new-project` est bien détecté et lié sans erreur, consignée dans `$VERIFY_ARTIFACTS_DIR/new-project-skill.log`.
