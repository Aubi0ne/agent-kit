# Description de PR générée

## Ce que ça fait

À chaque PR ouverte par `ticket-to-pr`, le corps commence par le problème du ticket en une ou deux
phrases, puis expose le changement. Il se termine par l'attribution des modèles du run — écrit,
vérifié, relu — lue au routage réel (`agentModel`) ; un rôle sans modèle affiche le provider T3
seul. Le titre, le corps et les commentaires d'échec masquent les secrets évidents avant publication.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Problème d'abord, modèles en pied, harnais seul si le modèle est inconnu | `just check-core` | `ok` sur « prBody : la dernière ligne… », « ticketProblem… » et « prBody : le problème… » |
| Titre, corps et commentaire d'échec filtrés | `just check-core` | `ok` sur « openPullRequest : titre… » et « texte publié… » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le gabarit de PR unifié (#86), la journalisation du modèle dans `ReviewRecord` (#98) et le scan de
secrets en CI (#111).

## Risques connus

L'attribution lit le modèle principal configuré (`agentModel`), pas le fallback réellement utilisé
sur quota. Le filtre anti-secrets reste limité aux motifs évidents (jetons de forge, clés cloud,
credentials d'URL) tant que #111 n'est pas livré.
