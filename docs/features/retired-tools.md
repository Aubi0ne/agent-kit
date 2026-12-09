# Outils retirés

## Ce que ça fait

Une liste noire versionnée (`docs/agents/retired-tools.md`) empêche un outil retiré de revenir dans
le code, les templates ou les tests du Kit. `just check` échoue sur toute mention hors des ADR, des
specs et des archives datées : le nom reste lisible dans l'historique, jamais dans une proposition
d'agent.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Aucune mention hors historique | `just check-retired-tools` | `aucune mention hors historique` |
| Une mention nouvelle fait échouer le contrôle | `just check-guardrails` | `ok` sur « canary : une mention d'un outil retiré… » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le Home Repo : la ligne de son `AGENTS.md` qui cite un outil retiré relève de home-perso#20.

## Risques connus

Le scan ne voit que les fichiers suivis par git ; une mention dans une sortie générée ou un fichier
ignoré n'est pas détectée. Les ADR, specs et archives datées restent volontairement hors scan.
