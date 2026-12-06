# chore(bench): smoke fixture — vérifier la commande de test

**Status:** ready-for-agent
**Blocked by:** None

## Contexte
Ticket trivial de la fixture : prouver que le harnais résout le projet, crée un worktree et atteint
l'étape d'implémentation sans changer le comportement du panier. Il ne fait pas partie du corpus de
tâches de référence.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné la fixture, quand `just test` s'exécute, alors les trois tests d'origine
      passent et la commande sort `0` (observé via le log de `just test`).
- [ ] AC-2 : Étant donné `README.md`, quand on le lit, alors il contient une section `## Tests`
      qui cite la commande `just test` (observé via `grep -n '^## Tests' README.md` et
      `grep -n 'just test' README.md`).

## Fichiers probables
- `README.md` — une section `## Tests` avec la commande.

## Hors périmètre
- Tout changement dans `src/` ou `web/`.
- Toute dépendance nouvelle.

## Preuve /verify attendue
- `just test` dans le worktree, log dans `$VERIFY_ARTIFACTS_DIR/fixture-smoke.log`.
- `grep -n '^## Tests' README.md` et `grep -n 'just test' README.md` dans le même log.
