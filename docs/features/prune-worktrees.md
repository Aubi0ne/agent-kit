---
globs:
  - scripts/prune-worktrees.mjs
  - templates/home/justfile
  - tests/prune-worktrees.test.mjs
  - justfile
---

# Rétention des worktrees terminés : `just prune-worktrees`

## Ce que ça fait

`just prune-worktrees` passe en revue les worktrees liés des Projets du Home et n'agit qu'avec
`--apply`. Sans option, c'est un **dry-run** : il affiche chaque worktree évalué, sa taille et le
motif de refus éventuel, sans supprimer ni modifier la liste `git worktree list`.

Un worktree n'est candidat que si **toutes** les conditions sont réunies :

- son chemin est sous `~/workspace/.worktrees/<projet>/` pour un `<projet>` listé dans
  `## Projets` du Home ;
- son dossier a plus de 7 jours (mtime du dossier du worktree) ;
- `git status --porcelain --ignored` est vide (ni modification, ni fichier non suivi, ni ignoré) ;
- aucun processus actif n'a son `cwd` ou sa ligne de commande qui référence le worktree ;
- une PR GitHub **mergée** de sa branche porte `headRefOid == HEAD` du worktree (une PR ouverte,
  absente, illisible ou mergée sur une autre tête refuse le worktree).

Avec `--apply`, chaque candidat est retiré par `git worktree remove <chemin>` **sans `--force`**
(la branche est conservée), puis `git worktree prune` est lancé sur chaque Projet. Tout refus est
loggé avec son motif et le worktree reste en place ; une lecture de PR impossible (forge non
GitHub, `gh` absent ou en erreur) refuse aussi le worktree au lieu de le supprimer.

La recette du Home délègue au kit (`--home <home>`), comme `just check-home` ou `just project-status`.
Elle n'est branchée dans aucun run, workflow T3, workflow GitHub ou timer : seul un humain ou une
commande explicite l'appelle.

## Pilotage et pièges

- Lancer d'abord `just prune-worktrees` depuis le Home, relire les lignes `candidat` et `refus`,
  puis relancer avec `just prune-worktrees --apply` pour ne supprimer que les candidats revus.
- Les worktrees sous `~/.t3/worktrees/` sont hors périmètre : T3 Code gère leur cycle de vie et ils
  sont affichés en `refus`.
- Un worktree récent, sale, ignoré, occupé par un processus (shell, serveur, agent) ou dont la PR
  n'est pas mergée au HEAD exact est conservé avec son motif.
- En cas d'échec de `git worktree remove`, la ligne `échec` explique le refus de git et les autres
  candidats continuent d'être traités.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Dry-run par défaut : candidats avec taille, motifs de refus, `git worktree list` inchangée et aucun dossier supprimé | `just check-prune-worktrees` | test « dry-run exhaustif, --apply supprime seul le candidat valide et garde les branches (#429) » vert |
| Refus couverts : sale, ignoré, PR ouverte, récent (dont 6,9 j), PR mergée sur une autre tête, sans PR, processus par cwd et par ligne de commande, T3, hors chemin, projet inconnu, prunable | `just check-prune-worktrees` | mêmes lignes `refus` assertées dans le test « dry-run exhaustif… » |
| `--apply` retire uniquement le candidat valide par `git worktree remove` sans `--force`, conserve la branche, lance `git worktree prune` et reste idempotent | `just check-prune-worktrees` | test « dry-run exhaustif… » vert (`supprimé`, branche `rev-parse --verify`, entrée prunable disparue) |
| Recette Home et kit câblées, aucun run ni workflow ne lance `prune-worktrees` par défaut, options invalides et PR illisible refusées | `just check-prune-worktrees` | tests « la recette reste opt-in… » et « options invalides et PR illisible échouent fermé » verts |
| Carte et navigation indexées, liens valides | `just check-docs` | `docs-index : OK` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Les worktrees `~/.t3/worktrees/` gérés par T3 Code.
- Toute suppression automatique sans dry-run ou sans PR mergée au même HEAD.
- La migration des scripts VPS dans `vps-tools` (ticket séparé).

## Risques connus

- Forge GitHub uniquement : un Projet GitLab ou sans remote est refusé (`forge non GitHub` ou
  `remote absent`), fail-closed.
- L'âge est mesuré sur le `mtime` du dossier du worktree : un dossier touché récemment est
  conservé plus longtemps ; un fichier modifié dans un dossier très ancien ne rajeunit pas le
  dossier, mais l'arbre sale le refuse de toute façon.
- Les processus d'un autre utilisateur dont `/proc/<pid>` est illisible échappent au contrôle ;
  un refus de `git worktree remove` sans `--force` reste le dernier garde-fou.
- Le calcul de taille parcourt récursivement chaque worktree (sans suivre les liens symboliques) et
  peut être lent sur un très gros `node_modules`.
