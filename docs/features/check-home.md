---
globs:
  - harness/core.ts
  - scripts/check-home.mjs
  - templates/home/AGENTS.md
  - tests/core.test.ts
  - tests/home-template.test.sh
---

# Check-home : branche, upstream et arbre du Home servi

## Ce que ça fait

`just check-home` valide le contrat du Home Repo, puis signale par des avertissements non
bloquants (`WARN home :`, code 0) l'état du checkout servi par T3 : le checkout n'est pas sur la
branche déclarée dans `AGENTS.md` (`Branche servie : \`main\``) ou `HEAD` est détaché, il diverge
de son upstream configuré (`git rev-list --left-right --count HEAD...@{upstream}`, sans `fetch`),
ou l'arbre est sale (fichiers suivis modifiés et non suivis, y compris hors contrat). Une
déclaration absente avertit avec le défaut `main` contrôlé ; une déclaration mal formée est une
erreur de contrat ; hors dépôt git, aucune vérification d'état. Les avertissements n'empêchent
jamais un run sur un fichier hors contrat.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Branche déclarée, checkout dérivé, upstream divergent, fichier suivi sale et fichier hors contrat sale : avertissements non bloquants et CLI code 0 | `just check-core` | vert sur « home servi : branche déclarée, checkout dérivé, upstream divergent et arbre sale signalés sans bloquer (AC-1, AC-2) » |
| Faux Home sur branche dérivée et arbre sale via la recette `check-home` | `just check-kit` | `ok   home-template : branche dérivée et arbre sale signalés sans bloquer par check-home` |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

- `git fetch`, basculer la branche ou nettoyer l'arbre : geste humain.
- Bloquer un run ou faire échouer `just check` sur un fichier hors contrat.
- Vérifier la branche des Projets frères : chacun a ses propres gates.

## Risques connus

- Signaux locaux sans `fetch` : l'upstream lu est la dernière ref connue du dépôt.
- La branche attendue vient de la ligne déclarée par le Home, pas de `origin/HEAD`.
- Un arbre très sale n'affiche que les 5 premiers chemins, avec le compte total.
