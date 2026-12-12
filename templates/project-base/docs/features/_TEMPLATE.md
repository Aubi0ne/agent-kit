---
# Optionnel : fichiers couverts par cette carte. /verify et review lisent en priorité les cartes
# dont un glob matche le diff ; `just features` refuse un glob qui ne matche aucun fichier.
globs: ["src/[TODO: CUSTOMIZE]/**"]
---

# <Nom de la capacité>

<!-- Copier vers docs/features/<feature>.md. Les quatre sections obligatoires sont vérifiées par
     `just features` (inclus dans `just check`). Le frontmatter `globs:` est optionnel. -->

## Ce que ça fait

3 à 5 lignes du point de vue de l'utilisateur. Pas de composants, pas de routes, pas de fichiers.

## Pilotage et pièges

Comment atteindre et piloter la capacité du point de vue utilisateur (commande, route, écran), puis
les pièges connus : données à préparer, état à éviter, limite déjà observée. Pas de fichiers ni de
composants internes.

<!-- Carte UI : déclarer la référence visuelle versionnée et son viewport, pour que /verify produise
     une capture au même viewport et liste les écarts avec la référence. La référence est la capture
     de la variante retenue du prototype UI (`prototype/UI.md`, cf. `docs/agents/specs.md`,
     « Écrans et états »), au format lu par `featureCardVisuals` :
- Référence visuelle : `docs/features/assets/<feature>.png` — viewport `1280x800`. -->

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Ce qui doit être vrai, en une phrase | `just check` | La sortie attendue |
| Un parcours complet | `just verify` | Le scénario joué et son résultat |
| L'apparence, si UI | [TODO: CUSTOMIZE] | Les captures produites |

## Hors périmètre

Ce que cette carte ne couvre pas, et le ticket qui le portera (`#N`).

## Risques connus

Comportements fragiles, findings non corrigés, limites assumées. Une ligne par risque, avec la
preuve qui le surveille — ou la mention qu'aucune ne le fait encore.
