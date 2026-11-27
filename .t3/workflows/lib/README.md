# Contrat T3 de l'adapter

`t3-workflow-options.json` liste les options que T3 Code v0.1.13 accepte sur `workflow(...)`.
Source : `checkOptions` de `apps/server/src/workflows/workflow.ts` ; à mettre à jour avec la version de T3.

Consommé par `tests/check-workflows.mjs` : les définitions sont chargées avec les globals T3, puis
leurs options sont comparées à cette liste, avec un canary qui prouve que le contrôle mord.

Le Home Repo reste sans linter root. Un dépôt cible qui utilise T3 Code **et** oxlint peut
matérialiser ce contrat en règle custom lors de `/init-project`, à partir de ce fichier. La règle
et son canary vivent dans le dépôt cible ; `templates/stacks/ts/` reste agnostique et ne contient
aucune règle T3. La preuve autoritaire reste le chargement réel dans le moteur (`/verify`, étape 3).
