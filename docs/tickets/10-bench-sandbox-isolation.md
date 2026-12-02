# feat(bench): isoler l'exécution des agents du banc (sandbox)

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de la
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.
> **Ne pas lancer avant la réponse humaine à Q-8** : le niveau d'isolation et son coût sont un
> arbitrage produit.

**Status:** needs-triage
**Blocked by:** arbitrage humain de Q-8 (spec `2026-12-02-banc-qualite-harnais-design.md`)

## Contexte
`ticket-to-pr` exécute les agents en `runtimeMode: "full-access"` ; sans isolation, un agent peut lire
les holdouts, les solutions de référence ou les rapports précédents. Ce ticket ne décide pas de la
solution : il produit le modèle de menace, compare les options et prouve qu'une option choisie par
l'humain empêche réellement la lecture des oracles.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un document `bench/docs/isolation.md`, quand on le lit, alors il contient le modèle de menace (lecture des holdouts, des références, des résultats, des secrets, du réseau), les actifs à protéger et les chemins que l'agent ne doit jamais voir (observé via le document).
- [ ] AC-2 : Étant donné au moins trois options (conteneur par run, VM jetable, utilisateur dédié avec permissions, runner distant), quand on lit la comparaison, alors chaque option a : coût d'exploitation, temps de démarrage, isolation réelle, compatibilité T3 (`runtimeMode`, worktree, réseau), et limites (observé via le tableau comparatif).
- [ ] AC-3 : Étant donné l'option retenue par l'humain, quand un prototype l'exécute avec un run `T01`, alors l'agent ne peut pas lire `bench/oracles/` (test de permission négatif) et le run produit quand même une PR et un `oracle.json` valide (observé via le test de lecture refusée et le manifeste).
- [ ] AC-4 : Étant donné le prototype, quand on teste les fuites, alors les cas suivants échouent : lecture d'un fichier holdout par chemin absolu, lecture par chemin relatif, `find /` sur le nom du holdout, accès au dépôt `bench` voisin, accès aux résultats d'une campagne précédente (observé via les quatre commandes et leurs codes de sortie).
- [ ] AC-5 : Étant donné le prototype, quand on mesure le surcoût, alors on dispose du temps de démarrage, du temps par run, du coût machine et de l'impact sur la durée totale d'une campagne de 3 runs (observé via les mesures et le rapport).
- [ ] AC-6 : Étant donné le prototype et la comparaison, quand l'humain tranche, alors la décision est consignée dans une ADR (`docs/adr/`) ou une note de décision liée à Q-8, avec l'option retenue, le coût accepté et les limites ; le runner est adapté à cette option (observé via l'ADR et le diff du runner).

## Fichiers probables
- `bench/docs/isolation.md` — modèle de menace et comparaison des options
- `bench/sandbox/` — prototype de l'option retenue (Dockerfile/Compose ou script VM/utilisateur)
- `bench/runner/run.mjs` — adaptation du lancement à l'isolation
- `bench/tests/isolation.test.sh` — tests de lecture refusée et de fuite
- `docs/adr/00xx-isolation-banc.md` (dans le dépôt `bench` ou le Home Repo, selon Q-7)

## Hors périmètre
- Choisir l'option à la place de l'humain : le ticket produit les preuves, Q-8 tranche.
- Isoler la production ou les workflows hors banc.
- Modifier `runtimeMode` du Kit : l'isolation est externe au Kit.
- Refaire la campagne pilote : elle peut tourner avant, avec la limite documentée.

## Preuve /verify attendue
- `bench/docs/isolation.md` avec modèle de menace et tableau des options.
- Prototype : un run `T01` complet dans l'isolation choisie, manifeste et PR dans
  `$VERIFY_ARTIFACTS_DIR/bench-isolation-run.log`.
- Tests négatifs : quatre commandes de lecture/fuite refusées, codes de sortie dans
  `$VERIFY_ARTIFACTS_DIR/bench-isolation-negative.log`.
- Mesures de surcoût dans `$VERIFY_ARTIFACTS_DIR/bench-isolation-cost.log`.
- Décision humaine et ADR liées dans `$VERIFY_ARTIFACTS_DIR/bench-isolation-decision.log`.
