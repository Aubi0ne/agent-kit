# <Nom de la capacité>

<!-- Copier vers docs/features/<feature>.md. Les quatre sections obligatoires sont vérifiées par
     `just features` (inclus dans `just check`). -->

## Ce que ça fait

3 à 5 lignes du point de vue de l'utilisateur. Pas de composants, pas de routes, pas de fichiers.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Ce qui doit être vrai, en une phrase | `just test` | La sortie attendue |
| Un parcours complet | `just verify` | `VERIFY: PASS` et les artefacts |
| L'apparence, si UI | `just verify` | La page servie et le total affiché |

## Hors périmètre

Ce que cette carte ne couvre pas, et le ticket qui le portera (`#N`).

## Risques connus

Comportements fragiles, findings non corrigés, limites assumées. Une ligne par risque, avec la
preuve qui le surveille — ou la mention qu'aucune ne le fait encore.
