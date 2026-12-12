---
globs:
  - harness/runs.ts
  - .t3/workflows/lib/t3-cli.ts
  - tests/runs.test.ts
---

# Runs observables : `just runs` et `just run <id>`

## Ce que ça fait

En lecture seule sur le store T3, sans ouvrir T3 :

- `just runs [--project <nom>] [--since <durée>] [--workflow <nom>] [--json]` liste les runs
  (`ticket-to-pr` par défaut), du plus récent au plus ancien : issue d'origine, statut, durée
  totale, étape courante ou en échec, tentatives et URL de PR. Les statuts `waiting`, `stopped`
  et `cancelled` (et tout statut porté par le store) apparaissent dans la liste.
- `just run <id> [--json]` affiche la chronologie d'un run : étapes dans l'ordre du store avec
  `kind` (`queue`/`step`/`agent`), statut, tentatives, horodatages, durée, `threadId` ou session
  de Cage, et pour les étapes d'agent le modèle demandé (routage du Home) et le modèle réellement
  exécuté (lu sur le thread). Quand le modèle réel n'est pas mesuré — run de Cage sans thread,
  par exemple — la sortie dit `unmeasured`, jamais `0`.

L'issue vient de `resolve.result.value.ticketUrl` (le `subject` du run est écrasé par l'URL de PR
en fin de run) ; la PR vient du résultat du run ou de l'étape `push-and-pr`, la branche restant
la trace quand aucune PR n'a été ouverte. Toute lecture du store passe par l'adapter
`.t3/workflows/lib/t3-cli.ts` ; la projection est du code pur dans `harness/runs.ts`, et un
canary de schéma refuse une liste ou une chronologie à qui il manque un champ attendu du contrat.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Projection sur fixtures anonymisées (run complet, échec, Cage, sans PR, ancien format à résultat sérialisé tronqué), adapter sur faux `t3` (arguments, tag, limite de 500, panne, champ manquant) | `just check-runs` | 15 tests verts dans `tests/runs.test.ts` |
| Vue réelle : l'attente d'un run `waiting` s'explique sans ouvrir T3 | `just runs --project agent-kit --since 7d` | Lignes `waiting` avec étape courante, tentatives et détail |
| Chronologie réelle d'un run en attente : étape, tentative et raison visibles | `just run <id>` | Étape `agent` en cours, tentative, détail du run, modèles demandé/réel |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- Journal métier append-only et runs de Cage hors T3 (tranche suivante, à cadrer avec #267).
- Coût, tokens, quota et digest de rétro.
- Lecture de `server.trace.ndjson` comme source de run.
- Dashboard web et export OTLP.

## Risques connus

- La liste du store plafonne à 500 runs : à ce plafond, un avertissement explicite est émis et
  les runs plus anciens peuvent manquer (le filtre par tag s'applique côté store, la période
  ensuite, sur les runs rendus).
- La liste enrichit chaque run retenu par son détail (`workflow show`) : sur un store chargé,
  `just runs` prend donc le temps de ces lectures bornées par lots.
- Le modèle réel n'est lu que sur les threads d'agent hôte : un run de Cage sans thread affiche
  `unmeasured`, jamais une estimation.
- Store absent ou en panne : erreur explicite et code de sortie non nul, jamais une liste vide.
