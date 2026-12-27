# Description de PR générée

## Ce que ça fait

À chaque PR ouverte par `ticket-to-pr`, le corps suit une forme de briefing mobile bornée à
**≤ 40 lignes visibles** hors `<details>` (hors `## Captures` UI et `## Blockers ouverts`) :
`## À regarder` en tête si brouillon, puis `## Problème` (1–2 phrases du ticket, listes numérotées
préservées), `## Changement` (diff-sketch ou résumé court) et `## Risque & Preuves` avec un
**unique** `Niveau de preuve` et un `Non prouvé` fusionné. Les journaux détaillés `/verify`, les
noms d'artefacts (jamais de chemin local absolu), la review agentique non bloquante et
`## Levée de guard` sont repliés dans `<details>`. Le corps se termine par l'attribution des
modèles du run — écrit, vérifié, relu, et `vérifié (verify-ui)` quand ce rôle a servi — lue au
routage réel (`agentModel`) ; un rôle sans modèle affiche le provider T3 seul. Le titre, le corps
et les commentaires d'échec masquent les secrets évidents avant publication.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Problème d'abord, modèles en pied, harnais seul si le modèle est inconnu | `just check-core` | `ok` sur « prBody : la dernière ligne… », « ticketProblem… » et « prBody : le problème… » |
| Briefing ≤ 40 lignes ouvertes, détails pliés, `Niveau de preuve` unique, aucun chemin local | `just check-core` | `ok` sur « prBody : briefing mobile… », « prBody : proofLevel unique… » et « ticketProblem : ne coupe pas… » |
| Titre, corps et commentaire d'échec filtrés | `just check-core` | `ok` sur « openPullRequest : titre… » et « texte publié… » |
| Modèle `verify-ui` nommé quand il a servi | `just check-core` | `ok` sur « prBody et modèles : verify-ui nommé… » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le gabarit de PR unifié (#86), la journalisation du modèle dans `ReviewRecord` (#98) et le scan de
secrets en CI (#111).

## Risques connus

L'attribution lit le modèle principal configuré (`agentModel`), pas le fallback réellement utilisé
sur quota. Le filtre anti-secrets reste limité aux motifs évidents (jetons de forge, clés cloud,
credentials d'URL) tant que #111 n'est pas livré.
