---
globs:
  - harness/whats-new.ts
  - scripts/whats-new.mjs
  - tests/whats-new.test.ts
  - tests/fixtures/whats-new/journal.jsonl
  - tests/fixtures/whats-new/commits.json
  - justfile
---

# Nouveautés : `just whats-new`

## Ce que ça fait

`just whats-new [--project <nom>] [--all] [--ack] [--json]` affiche les nouveautés visibles depuis
le dernier passage : le journal local `after-merge` (`merges.jsonl`, hors dépôt) et, lancé dans un
dépôt, les commits visibles non journalisés depuis le dernier tag. Les types `feat`, `fix`, `perf`,
`revert` et breaking sont visibles ; `docs`, `chore`, `test`, `refactor` sont exclus, selon la même
règle que `cliff.toml`. Chaque entrée porte son Projet, son titre, son lien de PR, son mode
(`auto`/`human`) et son risque ; elle est marquée « à tester » avec la raison affichée si c'est un
changement visible `feat`/`fix`/`perf`/`revert`, un diff UI ou un `Non prouvé` non vide. Le calcul
est pur, sans LLM, sans réseau et sans aucune écriture dans le dépôt du Projet.

## Pilotage et pièges

- Le curseur « vu » vit par Projet dans l'état runtime du Home
  (`~/.local/state/home-repo/whats-new/<projet>.json`, ou `$XDG_STATE_HOME/home-repo/...`) :
  lecture seule par défaut, `--ack` l'avance de façon idempotente, `--all` l'ignore, `--project`
  filtre les entrées et les curseurs touchés. Une perte de curseur réaffiche au pire tout
  l'historique disponible.
- Sorties et codes distincts : journal absent → code `3` (`journal absent : …`) ; curseur absent →
  code `0` avec « curseur absent » et l'historique complet affiché ; rien de neuf → code `0` avec
  « rien de neuf depuis le curseur » ; source illisible (journal ou curseur JSON invalide) → code
  `2` sur stderr avec « source illisible ». Une option invalide sort en code `2`.
- `--json` rend un schéma stable `version: 1` (`state`, `message`, `all`, `project`, `journal`,
  `commits`, `cursor`, `entries`, `toTest`, `acknowledged`) ; chaque entrée porte `id`, `project`,
  `title`, `url`, `mode`, `risk`, `source`, `visible`, `ui`, `unproven`, `toTest`,
  `toTestReasons`, `at`.
- Les commits du dépôt sont lus en local (`git log` sans réseau ni écriture) entre le dernier tag
  atteignable et `HEAD`, comme `git-cliff --unreleased` ; un commit déjà journalisé (même titre
  normalisé ou même PR du Projet) n'est pas répété. Un commit sans métadonnées PR garde sa source
  `commit`, le mode `human` et le risque `unknown` au lieu d'inventer des valeurs.
- Le CHANGELOG de release n'est pas ce canal : `just whats-new` ne modifie ni le dépôt ni le
  journal.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Visibles vs exclus par la règle `cliff.toml`, « à tester » avec raisons feat/fix/perf/revert, diff UI et `Non prouvé` non vide, champs de journal dégradés | `just check-whats-new` | tests « whats-new : sélection visible/exclue… », « whats-new : champs absents du journal… » verts dans `tests/whats-new.test.ts` |
| Commits visibles non journalisés depuis le dernier tag, dédupliqués du journal, aucun fichier ni état écrit dans le dépôt | `just check-whats-new` | tests « whats-new : complète avec les commits visibles… », « whats-new : les commits du dépôt sont lus depuis le dernier tag… » verts |
| Curseur par Projet en lecture seule, `--ack` idempotent, `--all`, `--project`, `--json` stable, états journal absent / curseur absent / rien de neuf / source illisible distincts, recette `just whats-new` | `just check-whats-new` | tests « whats-new : curseur par Projet… », « whats-new : CLI --project/--all/--ack/--json… », « whats-new : source illisible… », « whats-new : CLI lancé dans un dépôt… » verts |
| Carte et navigation indexées, liens valides | `just check-docs` | `docs-index : OK` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Push quotidien groupé, page web ou dashboard, issue GitHub hebdomadaire « À tester ».
- Modification de `weekly-retro` ou des outcomes.
- Reconnaissance d'une PR sans journal (hors commits visibles complémentaires) et l'auto-merge
  (T3/T4 de la spec).
- Réécriture du CHANGELOG ou du dépôt à chaque merge.

## Risques connus

- La déduplication commit/journal repose sur le titre normalisé (`… (#N)` retiré) ou le couple
  numéro de PR + Projet : un titre de squash fortement réécrit peut produire un doublon ou masquer
  un commit déjà journalisé.
- Les commits sont lus depuis le dernier tag local atteignable, sans `fetch` : un tag ou un commit
  pas encore présent localement n'est pas vu.
- Un commit sans journal n'a pas les faits de la PR (risque, diff UI, `Non prouvé`) : il est marqué
  à tester par son type visible, jamais par une preuve inventée.
- La perte du curseur local (`whats-new/<projet>.json`) réaffiche l'historique disponible pour ce
  Projet, sans perte de données.
