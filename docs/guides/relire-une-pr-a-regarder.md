# Relire une PR à regarder

En `pr.gate: auto`, une PR peut s'ouvrir en brouillon, avec une section
`## À regarder` en tête du corps. Chaque puce de cette section est une raison
de ne pas l'avoir ouverte prête. Sur téléphone, rien ne dit quoi vérifier
pour chaque raison, ni où. Cette page associe chaque raison à la section de
la PR qui porte sa preuve.

À la fin : chaque raison a été relue à sa place, et la PR est passée prête et
mergée, ou renvoyée en correction, ou fermée.

## Étapes

1. **Lire `## À regarder` en premier, puis les checks de la PR.** Les raisons
   possibles, et l'effet d'au moins une raison sur l'état brouillon, vivent
   dans [Gate PR](../agents/runs.md#gate-pr). Notez chaque puce présente puis
   vérifiez-les une à une ci-dessous.

   ### Rayon d'impact non `low`

   - **Où :** `## Risque & Preuves`, ligne `**Risque :**` (valeur du rayon et
     commande `just risk <base>`). Si le rayon est `high`, les lignes
     `**Fait unique :**`, `**Niveau de preuve :**` (unique) et
     `**Non prouvé :**` y figurent directement ([Gate PR](../agents/runs.md#gate-pr)) ;
     le détail complet vit dans `<details>Détails du run</details>` s'il est
     tronqué. Pour `medium` ou `unknown`, il n'y a pas de ligne `Fait unique`.
   - **Vérifier :** le fait unique tient contre le diff de la PR (onglet des
     fichiers de la forge). Pour un rayon `high`, lisez « Non prouvé » comme
     la liste des angles morts que vous acceptez en mergant. Pour `medium`,
     relisez la porte nommée sous `**Risque :**` contre le diff. Pour `unknown`,
     la raison donne la cause (script absent ou base invalide) : ne la
     traitez pas comme un `low`.
   - **Renvoie en correction si :** le fait unique est contredit par le diff,
     un angle mort porte sur le cœur du changement, ou le rayon reste inconnu.

   ### Levée du guard

   - **Où :** `## Levée de guard` (repliée dans `<details>Détails du run</details>`),
     qui liste l'origine de la levée et les fichiers protégés couverts, et
     nomme le label posé sur la PR.
   - **Vérifier :** chaque fichier listé figure bien dans le diff, aucun
     fichier protégé du diff ne manque à la liste, et la justification
     couvre chaque fichier. Les conditions de la levée vivent dans
     [Levée du guard](../agents/runs.md#levée-du-guard) ; le pas-à-pas pour
     la rédiger est dans le guide
     [Lever le guard sur une PR de harnais](lever-le-guard-sur-une-pr-de-harnais.md).
   - **Renvoie en correction si :** un fichier listé n'est plus dans le diff,
     un fichier protégé du diff est absent de la liste, ou la justification
     ne couvre pas un fichier.

   ### `/verify` corrigé après un premier échec

   La raison dit : « /verify a échoué une première fois puis a été corrigé ».

   - **Où :** `## Risque & Preuves`. `**Après :**` résume le résultat
     corrigé, `**Non prouvé :**` ce qui reste ouvert, et le journal complet
     ainsi que les noms d'artefacts sont repliés dans `Détails du run`.
   - **Vérifier :** l'`Après` répond bien au défaut du premier échec, pas à
     autre chose. Le commit nommé sur la ligne `**Niveau de preuve :**` est
     la tête actuelle de la PR (`gh pr view <N> --json headRefOid`), et les
     checks requis de la forge sont verts sur cette tête.
   - **Renvoie en correction si :** l'`Après` ne montre pas la correction, le
     commit prouvé n'est plus la tête, ou un check requis est rouge.

   ### Preuve `/verify` incomplète

   La raison dit : « preuve /verify incomplète », avec des AC-n qui restent
   non observés (voir « Non prouvé »).

   - **Où :** `## Risque & Preuves`, ligne `**Non prouvé :**`, qui liste les
     AC-n non observés, sous l'unique `**Niveau de preuve :**` de la section.
   - **Vérifier :** chaque AC-n non observé, un par un. Celui que la PR
     elle-même permet d'observer — une page livrée, une commande de preuve —
     doit être observé avant le merge, pas accepté sur parole.
   - **Renvoie en correction si :** un AC-n non observé est observable depuis
     la PR, ou s'il porte sur le comportement livré par le changement.

   ### Blockers de review encore ouverts

   - **Où :** `## Blockers ouverts`, visible au-dessus du pli, qui liste
     chaque blocker avec sa règle, son `fichier:ligne` et sa preuve : une
     commande rejouée (observé/attendu) ou une citation.
   - **Vérifier :** chaque blocker ouvert contre sa preuve. Rejouez la
     commande citée, ou ouvrez le fichier et la ligne cités. Les blockers
     résolus et les non-bloquants sont repliés dans `Détails du run` : ils ne
     demandent pas de décision.
   - **Renvoie en correction si :** un blocker ouvert est réel. Un blocker
     dont la preuve est fausse ou hors sujet se conteste en commentaire,
     pas en mergant par-dessus.

2. **Décider, raison par raison.** Une raison non relue garde la PR en
   brouillon.

   - **Passer prête et merger :** chaque raison de `## À regarder` a été
     vérifiée à sa section et acceptée, les checks requis sont verts, et
     aucun blocker ouvert n'est réel. Passez la PR en prête dans l'interface
     de la forge, puis mergez. Seul un humain merge
     ([Gate PR](../agents/runs.md#gate-pr)).
   - **Demander une correction :** laissez la PR en brouillon. Commentez la
     raison précise, la section où la preuve manque ou contredit le diff, et
     ce qui est attendu. La PR reste ouverte ; rien n'est mergé.
   - **Fermer :** si le changement lui-même est refusé, fermez la PR sans la
     merger. Fermer ne remet pas le ticket prêt tout seul : les labels et
     leurs effets vivent dans
     [Labels du cycle de vie](../agents/runs.md#labels-du-cycle-de-vie).

## Résultat

- PR mergée : `gh pr view <N> --json state,isDraft` rend `"MERGED"`.
- Correction demandée : la PR reste `"OPEN"` et en brouillon (`isDraft`
  vrai), avec un commentaire qui nomme la raison et la preuve attendue.
- PR fermée : `gh pr view <N> --json state` rend `"CLOSED"`. Le ticket n'est
  prêt que lorsque son label d'état est retiré et `ready-for-agent` reposé
  ([Labels du cycle de vie](../agents/runs.md#labels-du-cycle-de-vie)).
