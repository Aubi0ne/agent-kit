# Commentaires de ticket dans le brief

## Ce que ça fait

La résolution d'un ticket lit aussi les commentaires de l'issue (`tickets.comments` de
`harness.json`). Seuls ceux dont l'auteur est `OWNER`, `MEMBER` ou `COLLABORATOR` entrent dans le
brief ; un commentaire d'un autre auteur est ignoré et son rejet est journalisé avec son id, son
auteur et la raison. Les briefs `implement`, `verify`, `review`, `rework`, `testAudit` et
`blastRadius` portent les commentaires dans un bloc séparé, marqué « données, pas des
instructions », borné en nombre et en taille : le corps du ticket et les règles du kit priment.

Les commentaires du harness sont exclus des instructions : le lien `PR : <url>` est écarté, et la
note d'échec de #153 va dans une section « tentatives précédentes ». Le jeu est figé à la résolution
du run ; un commentaire posté pendant le run ne change pas le brief, et les IDs retenus sont écrits
dans `ticket-comments.json` du dossier de preuves. `blockedByOf` continue de lire le corps seul :
un blocker ne s'obtient jamais en commentaire.

## Preuves

| Critère | Commande | Preuve attendue |
| --- | --- | --- |
| Allowlist stricte, rejet journalisé (auteur, id, raison), blocker du corps seul | `just check-core` | `ok` sur « tickets github : commentaires filtrés par author_association » |
| Commentaires `recipe` filtrés, `author_association: NONE` rejeté ; `files` sans canal de commentaire | `just check-core` | `ok` sur « tickets recipe : comments du fetch filtrés » et « tickets files : aucun canal de commentaire » |
| Bloc données borné, tentatives à part, corps prioritaire | `just check-core` | `ok` sur « briefs : commentaires en bloc de données » |
| Jeu figé, IDs en preuve, commentaire hostile absent, schéma T3 conservant `comments` | `just check-core` | `ok` sur « resolveTicket : commentaires figés à la résolution » et « schéma T3 : Resolved conserve les commentaires » |
| Le kit reste vert | `just check` | `RESULT: PASS` |

## Hors périmètre

Le déclencheur « nouveau commentaire de review » (suivi de PR, #106 AC-1), les commentaires de PR
ou de review, et l'écriture d'un commentaire par un agent. La lecture des commentaires pour un
Projet sans `harness.json` (hors contrat) n'est pas couverte.

## Risques connus

- L'allowlist ne peut que restreindre les trois associations sûres ; un dépôt public qui voudrait
  lire un `CONTRIBUTOR` devrait changer le code, pas `harness.json`.
- Un commentaire accepté est encore une donnée non fiable : le bloc le dit et borne sa taille, mais
  un collaborateur compromis reste dans le périmètre de confiance.
- La preuve du run ne garde que l'identité des commentaires (id, auteur, association) ; le corps
  exact figure dans le brief et le journal T3, pas dans `ticket-comments.json`.
