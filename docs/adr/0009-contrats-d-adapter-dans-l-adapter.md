# Contrats d'adapter dans l'adapter, kit agnostique

Le Home Repo est un kit : il ne choisit ni la stack, ni le linter, ni le moteur d'un dépôt cible.
Les contrats d'un moteur vivent donc dans son adapter (T3 Code : `.t3/workflows/lib/`), pas dans
`harness/` ni dans `templates/stacks/`. `tests/check-workflows.mjs` charge les définitions avec les
globals du moteur et vérifie les options de `workflow(...)` contre
`.t3/workflows/lib/t3-workflow-options.json`, avec un canary ; la preuve autoritaire reste le
chargement réel dans le moteur (`/verify`, étape 3).

Un dépôt cible qui utilise T3 Code **et** oxlint peut matérialiser ce contrat en règle custom lors
de `/init-project`, à partir du même fichier. La règle et son canary vivent dans le dépôt cible ;
`templates/stacks/ts/` ne contient aucune règle T3.

Écarté : ajouter oxlint au root du Home Repo, ou une règle T3 dans le profil `ts` générique.
Pourquoi : le kit doit rester clonable et vérifiable sans installation, et chaque dépôt cible
choisit son outillage à l'initialisation. Le contrat partagé est une donnée, pas une dépendance.
