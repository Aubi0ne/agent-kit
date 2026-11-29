# fix(harness): valider ## Dispatch dans check-home et la cohérence du contrat harness.json

> **Migré** vers l’issue #28 — ce fichier reste comme historique, il n’est plus le tracker (voir `harness.json` et `docs/agents/issue-tracker.md`).

**Status:** migrated
**Blocked by:** None (can start immediately)

## Contexte
Selon `docs/specs/2026-11-29-onboarding-projet-design.md` et la décision 8 de `docs/specs/2026-11-27-contrat-capacites-harness-design.md`, `just check-home` ignore aujourd'hui la section `## Dispatch` et un `harness.json` incohérent avec le dépôt n'est pas bloqué dès l'initialisation. Ce ticket ferme ces deux trous dans le Harness et expose la validation croisée via `just check-contract`. Note : ce ticket modifie des fichiers protégés (`harness/`, `scripts/`, `tests/`, `justfile`) et requiert la levée humaine (`allowGuardChanges: true` sur `ticket-to-pr` / `ALLOW_GUARD_CHANGES=1 just guard`).

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un Home Repo dont la table `## Dispatch` référence un nom absent de `## Projets` ou dont le statut n'est pas `actif`, quand `validateHome` ou `just check-home` s'exécute, alors la validation échoue avec une erreur explicite indiquant le Projet en cause (observé via `tests/core.test.ts` et `scripts/check-home.mjs`).
- [ ] AC-2 : Étant donné un Projet `actif` listé dans `## Dispatch`, quand son dossier existe localement sans `harness.json` valide contenant un bloc `dispatch`, alors `validateHome` échoue avec le correctif attendu ; quand son dossier est absent localement (ex. CI du Home Repo seul), alors `validateHome` réussit avec un avertissement (`warnings`) non bloquant (observé via `tests/core.test.ts` et `tests/home-template.test.sh`).
- [ ] AC-3 : Étant donné une fonction partagée de validation croisée du contrat dans `harness/` (réutilisée par `resolveTicket` et exposée via `scripts/check-contract.mjs` et `just check-contract <chemin>`), quand `harness.json` est invalide ou contredit le dépôt (`tickets.kind: "github"` sans remote GitHub, `shots.kind: "recipe"` sans recette `just` correspondante, `ci.kind: "github-actions"` sans fichier sous `.github/workflows/`, `ci.kind: "recipe"` sans ses recettes `just`), alors la validation échoue avant tout worktree avec un message actionnable et code de sortie ≠ 0 (observé via `tests/core.test.ts` et `just check-contract`).
- [ ] AC-4 : Étant donné les tests unitaires et d'intégration ajoutés dans `tests/core.test.ts` et `tests/home-template.test.sh`, quand `just check` est exécuté, alors toutes les suites (`check-templates`, `check-core`, `check-workflows`, `check-skills`, `check-docs`, `check-kit`) passent sans réseau (observé via `just check`).

## Fichiers probables
- `harness/core.ts` — extension de `validateHome` (`## Dispatch`) et réutilisation de la validation croisée dans `resolveTicket`
- `harness/capabilities.ts` — fonction pure de validation croisée du contrat (avec exécution injectable de `just --summary` pour les tests)
- `scripts/check-contract.mjs` — CLI exécutable appelant la validation croisée sur un dépôt cible
- `justfile` — ajout de la recette `check-contract` et contrôle de `scripts/check-contract.mjs` dans `check-templates`
- `tests/core.test.ts` — cas nominaux et d'erreur pour `## Dispatch` et la validation croisée (dépôts jetables, sans réseau)
- `tests/home-template.test.sh` — preuve de rejet d'un `## Dispatch` incohérent sur un Home Repo issu de `templates/home/`

## Hors périmètre
- Calcul complet des 8 étapes de `just project-status` (ticket `02-project-status-recipe.md`).
- Mise à jour de `/init-project` et écriture de `harness.json` lors de l'initialisation (ticket `03-init-project-harness-and-forge.md`).
- Création du skill `/new-project` (ticket `04-new-project-skill.md`).

## Preuve /verify attendue
- Scénario `/verify` du Kit (`just check > "$VERIFY_ARTIFACTS_DIR/check.log" 2>&1` et preuve du guard du template dans `$VERIFY_ARTIFACTS_DIR/scratch-guard.log`), complété par la preuve de `ALLOW_GUARD_CHANGES=1 just guard` justifiée par la levée humaine.
- Vérification CLI directe de `just check-contract` sur un dépôt jetable valide (sortie `0`) et sur un dépôt jetable incohérent (`tickets.kind: "github"` sans remote GitHub → sortie `1`), archivée dans `$VERIFY_ARTIFACTS_DIR/check-contract.log`.
