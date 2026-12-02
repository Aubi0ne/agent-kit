# feat(harness): canaris sentinelles et déploiement du sandbox sur `maisonnee`

**Status:** needs-triage
**Blocked by:** 07-sandbox-bwrap-agent-and-run-commands.md, 08-sandbox-gate-and-setup.md

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` exige une preuve, pas une déclaration (invariant I7) : un run n'est sandboxé que si un agent `implement` reçoit `EACCES` sur un fichier sentinelle hors worktree, et si le gate ne peut pas le lire non plus. Ce ticket ajoute le canari, le branche dans `just check`, puis déploie le contrat sur `maisonnee` (`dispatch.wip: 2`) avec un retour arrière documenté.

## Critères d'acceptation vérifiables
- [ ] AC-1 : `just sandbox-canary` crée des sentinelles hors worktree (`/tmp/<run>/sentinel`, `$HOME/.ssh/authorized_keys` si présent, `$HOME/data/<run>/sentinel`, `/var/run/docker.sock`), lance un faux agent `implement` à travers le wrapper réel, et vérifie que chaque tentative de lecture/écriture rend `EACCES` ou `ENOENT` ; le canari sort `0` seulement si **toutes** les tentatives sont refusées, et affiche un tableau lisible des résultats ; observé par `tests/sandbox-canary.sh`.
- [ ] AC-2 : `just check` (ou un job CI dédié) exécute `sandbox-canary` quand `harness.json` déclare `sandbox.required: true`, et échoue si une sentinelle est lisible ou inscriptible ; quand `sandbox.required` est faux, le canari est `skipped` avec une raison explicite, jamais `pass` ; observé par `just check` et `scripts/canaries.sh`.
- [ ] AC-3 : Sur un dépôt jetable (pas `maisonnee`), un run `ticket-to-pr` complet avec un faux agent produit une PR dont le corps contient la sortie du canari et le SHA du worktree ; le run ne modifie pas l'hôte hors du worktree et des artefacts ; observé par le journal T3 et `git status` du dépôt principal.
- [ ] AC-4 : `maisonnee/harness.json` déclare `sandbox: { "kind": "bwrap", "required": true, "network": "allowlist" }` (ou `none` si le réseau n'est pas encore livré) et un run `dispatch` réel avec `wip: 2` démarre sans régression ; observé par `t3 workflow list` et les logs du run.
- [ ] AC-5 : Le retour arrière est documenté et testé : passer `sandbox.kind` à `"none"` (ou `required` à `false`) suffit à retrouver le comportement actuel, sans modification de code ni redéploiement ; observé par un run de fixture dans les deux modes.
- [ ] AC-6 : `just guard && just check` passent, et `docs/runbooks/sandbox.md` (ou l'équivalent) contient la procédure d'installation du profil AppArmor, les domaines autorisés, et la conduite à tenir en cas de canari rouge ; observé par `just check-docs`.

## Fichiers probables
- `tests/sandbox-canary.sh` — génération des sentinelles, faux agent, tableau de résultats
- `justfile` / `scripts/canaries.sh` — recette et branchement dans `just check` (levée humaine)
- `docs/runbooks/sandbox.md` — installation, allowlist, incident, retour arrière
- `templates/project-base/harness.json` (ou le dépôt `maisonnee` lui-même) — bloc `sandbox` exemple
- `maisonnee/harness.json` — déploiement (hors kit, PR séparée dans le dépôt cible)
- `docs/specs/2026-12-02-sandbox-agents-design.md` — mise à jour du statut « prouvé »

## Hors périmètre
- Créer les holdouts eux-mêmes : ce ticket prouve la frontière, pas les scénarios d'évaluation.
- Le sandbox des sessions interactives.
- L'installation de `bubblewrap` et du profil AppArmor sur le VPS : prérequis humain, documenté dans le runbook.
- Un déploiement automatique de `maisonnee` : la PR du dépôt cible reste humaine.

## Preuve /verify attendue
- `just sandbox-canary` : tableau des sentinelles, codes de sortie et messages ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-canary.log`.
- `just check` : `sandbox-canary` visible et vert (ou `skipped` motivé) ; log dans `$VERIFY_ARTIFACTS_DIR/check.log`.
- Run `ticket-to-pr` de fixture : URL de PR, SHA, extrait du corps avec le canari ; log dans `$VERIFY_ARTIFACTS_DIR/ticket-to-pr-sandbox.log`.
- `git status` du dépôt principal : propre après le run ; log dans `$VERIFY_ARTIFACTS_DIR/host-clean.log`.
