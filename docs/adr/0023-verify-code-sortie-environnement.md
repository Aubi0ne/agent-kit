# /verify : un code de sortie réservé pour une panne d'environnement

Depuis la v8 (#177, ADR 0021), le harnais lance `just verify` et classe tout rouge en `defect` :
`verify-fix`, puis `verify-blocked` quand la correction n'aboutit pas. Le 2026-12-07, #163 et #143
ont bouclé sur « Sandcastle absent », une panne d'environnement qu'aucune correction de code ne
pouvait résoudre. Un motif dans le journal (ADR 0001) et un préflight dans `resolveTicket` ont été
écartés : le premier dépend d'un texte, le second ne voit que le démarrage du run.

Décision :

1. `just verify` réserve le code **69** (`VERIFY_ENV_EXIT_CODE`, `sysexits.h` `EX_UNAVAILABLE`)
   quand un prérequis manque : Docker, Sandcastle, navigateur. La recette propage le code rendu par
   `check-cage` et `check-executor` ; ces scripts sortent en 69 sur un prérequis absent, et gardent
   leur code réel (1) pour un échec de scénario.
2. `core.runVerify` classe 69 en `outcome: "env"`, ajouté à `MACHINE_OUTCOMES`. `machineGreen` reste
   fermée : `env` n'est jamais vert.
3. `core.machineProof` rend `verdict: "incomplete"`, jamais `defect`, avec le constat explicite
   « prérequis d'environnement absent, ne pas corriger le code ». `core.verifyRoute` rend `blocked`
   directement, sans `verify-fix` ni re-vérification.
4. `ticket-to-pr` teste `!core.machineGreen(machine.outcome)` au lieu des seuls `fail`/`interrupted`.
   La version du workflow est bumpée et son empreinte reportée dans `.t3/workflows/versions.json` ;
   un redémarrage de T3 est exigé après merge.

Conséquences : une panne d'environnement pose directement la question `verify-blocked` (humain),
sans coût de correction ni de re-vérification. Le rétablissement de l'environnement reste humain
(#179 pour l'installation des prérequis). Les preuves mécaniques sont
`tests/core.test.ts` (69 → `env`, `machineProof`, `verifyRoute`, `check-cage` sans Docker),
`tests/check-runner.test.sh` (propagation du code par `just verify`) et
`executors/sandcastle/test/check-executor-env.test.mjs` (`node_modules` retiré → 69).

Status: accepted
