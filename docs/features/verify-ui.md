---
globs:
  - harness/models.ts
  - harness/core.ts
  - .t3/workflows/lib/models.ts
  - .t3/workflows/ticket-to-pr.ts
  - tests/core.test.ts
---

# Vérification UI : rôle `verify-ui` et preuve visuelle

## Ce que ça fait

`models.json` accepte un rôle optionnel `verify-ui`, avec repli automatique sur `review` s'il est
absent : les `models.json` existants restent valides. Sur un ticket dont le diff touche un glob
`shots.uiPaths` ou une carte `docs/features/` ciblée portant une référence visuelle,
`ticket-to-pr` envoie la preuve `/verify` à `verify-ui` au lieu de `verify` ; sinon `verify` reste
inchangé. Le brief exige une capture au viewport de la référence et une comparaison explicite ;
quand `verify-ui` a servi, son modèle est journalisé avec les rôles du run et nommé en pied de PR.
Le rôle servi nomme l'étape (`verify-ui/<label>`), donc `just run <id>` projette le modèle demandé
de `verify-ui`.
La table rendue par `just models` montre `design-review` et `verify-ui` avec leur repli réel sur
`review`. Sur un ticket UI, `design-review` (passe de design, ≤ 3 tours) et `verify-ui` (créneau
`verify`, jamais additif) peuvent tous deux router vers Opus ; ce recouvrement borné est documenté
dans `docs/agents/runs.md`.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| `verify-ui` optionnel, repli `review`, allowlist, projet et agents Cage | `just check-core` | `ok` sur « models.json : rôle verify-ui optionnel… », « rôle verify-ui : choisi sur diff uiPaths… » et « models : verify-ui en Cage… » |
| Choix `verify-ui` sur diff UI ou référence visuelle, `verify` inchangé sinon, modèle journalisé | `just check-core` | `ok` sur « workflow ticket-to-pr : le générateur… » |
| Table `just models` : `design-review` et `verify-ui` avec repli réel sur `review` | `just check-core` | `ok` sur « rendu de la matrice : rôles optionnels design-review et verify-ui… » |
| Modèle `verify-ui` nommé dans la PR quand il a servi | `just check-core` | `ok` sur « prBody et modèles : verify-ui nommé… » |
| Projection d'une étape `verify-ui` : rôle et modèle demandé | `just check-runs` | `ok` sur « projection : une étape verify-ui… » |
| Workflow `ticket-to-pr@30` aligné | `just check-workflows` | `ok` sur `ticket-to-pr.ts` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Faire tourner Claude dans la Cage (prérequis #293, #294) et produire les références visuelles
(specs UI, #299/#300). Le diff de pixels et les jugements de goût restent hors contrat.

## Risques connus

Le rôle `verify-ui` ne rend pas un modèle texte multimodal : la capacité visuelle relève du modèle
choisi dans `models.json` du Home. Sans référence visuelle sur la carte touchée, la vérification
UI ne peut pas comparer une capture à un contrat versionné ; un build vert ne vaut jamais preuve
visuelle. Sur un ticket UI, `design-review` et `verify-ui` peuvent consommer le même quota Opus :
le recouvrement est borné par `MAX_REVIEW_ROUNDS` (3) et le créneau `verify` (jamais une passe
supplémentaire), documenté dans `docs/agents/runs.md`.
