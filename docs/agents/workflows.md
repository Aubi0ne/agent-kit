# Workflows T3 : versionnage et redémarrage

## Pourquoi

T3 enregistre chaque workflow sous `name@version` (`engine_tag`). Sans bump, deux contrats
différents portent le même tag : les runs et les journaux ne permettent plus de dire quel schéma a
tourné.

Deux dérives silencieuses ont coûté des runs le 2026-12-02 :

- **Un schéma faux mais valide** : `Schema.Literal("low", "medium", "high", "unknown")` ne garde que
  `"low"` sous Effect v4. Le step `blast-radius` exigeait donc `"low"` pour tout run, et échouait
  après `implement`, `verify` et deux `review`, juste avant le gate
  ([#78](https://github.com/Aubi0ne/agent-kit/pull/78), corrigé par `Schema.Literals([...])` + un
  contrôle statique).
- **Une définition modifiée restée taguée `ticket-to-pr@1`** ([#77](https://github.com/Aubi0ne/agent-kit/issues/77)) :
  le tag ne distinguait plus l'ancien contrat du nouveau.

D'où la règle : un changement de contrat se date par un bump, et son empreinte est vérifiée avant le
merge. Le résultat d'un run (`engine_tag`, `blast-radius`) redevient interprétable.

## Règle

Toute modification d'un fichier `.t3/workflows/*.ts` (schéma, payload, ordre des steps, options,
même une correction de logique) exige, **dans le même commit** :

1. `version` +1 dans l'option de `workflow(...)`.
2. La mise à jour de `.t3/workflows/versions.json` : `{ "<name>": { "version": N, "sha256": "<empreinte>" } }`.
3. Après merge, un redémarrage du serveur T3 **avant** le premier run (voir plus bas).

L'empreinte est un SHA-256 du fichier **sans ses lignes de commentaire** : un commentaire seul ne
force pas de bump, tout changement de contrat si.

## Source : le checkout principal mergé

`just sync-workflows` lie `.t3/workflows/*.ts` dans le dossier surveillé par T3. Pour que le harnais
de prod n'exécute que du code mergé, la recette refuse :

- un worktree lié (`git rev-parse --git-dir` ≠ `git rev-parse --git-common-dir`) ou un chemin sous
  `.worktrees/` : relancer depuis le checkout principal, jamais depuis le worktree d'un ticket ;
- un `HEAD` différent de `origin/<branche par défaut>` après `git fetch` (l'écart est affiché).

`SYNC_WORKFLOWS_ALLOW_UNMERGED=1` ne lève que le second refus, jamais celui d'un worktree de ticket.
La preuve des trois cas est `tests/sync-workflows.test.sh`, exécutée par `just check`.

## Procédure

```bash
# 1. éditer le workflow et bumper `version`
# 2. le garde-fou échoue et affiche l'empreinte attendue
just check-workflows
# 3. reporter { "version": N, "sha256": "<empreinte>" } dans .t3/workflows/versions.json
# 4. rejouer
just check-workflows
```

`just check` exécute ce contrôle. Un canary prouve que l'écart d'empreinte à version constante est
refusé (et qu'un alignement passe).

## Redémarrage

Le serveur garde les définitions en mémoire : après merge d'un changement de workflow,

```bash
systemctl --user restart t3code
```

ou redémarrer T3 depuis l'application. Sans redémarrage, le nouveau `name@version` peut ne pas être
enregistré. Le redémarrage coupe les sessions en cours ; un run reprend à sa dernière étape
journalisée.

## Levée du guard : trois chemins

`ALLOW_GUARD_CHANGES=1` reste toujours une décision humaine. Trois entrées la portent :

1. **Rétro** : `weekly-retro` calcule la levée (`core.needsGuardOverride`) quand une décision
   appliquée touche `lint` ou `guard`, et la transmet au run.
2. **Label d'issue** : `dispatch` lit les labels du ticket et démarre `ticket-to-pr` avec
   `allowGuardChanges: true` quand le label vaut `tickets.labels.allowGuardChanges` de `harness.json`
   (défaut `allow-guard-changes`). Sans ce label, la levée n'est jamais transmise.
3. **Réponse à `gate-blocked`** : quand `just check` est vert et que le guard ne refuse que des
   fichiers protégés (échec « soft »), `ticket-to-pr` saute `gate-fix` — aucun agent ne peut corriger
   un fichier qu'on lui demande justement de modifier — et pose la question avec le choix
   « Lever le guard ». La levée vaut pour la suite du run ; la PR la mentionne (`prGateReasons`,
   `prBody`).

Un échec des règles 1-2 du guard (test désactivé, config lint/types sans opt-out) n'est jamais
levable : il reste à corriger par l'auteur.

## Portée

- `.t3/workflows/*.ts` et `versions.json` sont protégés par `just guard` : un bump est un changement
  de harnais et exige une levée humaine (`allow-guard-changes`), comme le reste du harnais.
- Les workflows des projets cibles (`.t3/workflows/` du projet) suivent la même règle ; le manifeste
  est créé avec le premier workflow.
