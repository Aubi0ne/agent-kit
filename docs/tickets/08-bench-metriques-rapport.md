# feat(bench): métriques, rapport versionné et comparaison de deux campagnes

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de la
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.

**Status:** needs-triage
**Blocked by:** 07-bench-runner-manifeste.md

## Contexte
Les runs produisent des traces brutes ; il faut en extraire les métriques de la spec (oracle,
blockers, tours de review, mutants, durée, coût), produire un `report.md` lisible et un `report.json`
comparable, puis refuser de comparer deux campagnes qui ne partagent pas les mêmes constantes. Sans
cette couche, les chiffres restent dans des logs et chaque comparaison est manuelle.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un `pr-body.md` réel au format de `prBody` (`## Review agentique (N tour(s))`, findings `- \`R1-1\` blocker · STD-xxx · \`fichier:ligne\` — …`, blockers résolus repliés), quand l'extracteur s'exécute, alors il rend `review_rounds`, `blockers_open`, `blockers_resolved`, `warnings`, `nits` et la liste des findings avec `severity`, `axis`, `file`, `line`, `summary` (observé via un test unitaire sur un fixture de PR et un `pr-body.md` archivé).
- [ ] AC-2 : Étant donné un run sans PR (abandon ou timeout), quand l'extracteur s'exécute, alors il lit le store T3 (`review-findings/<projet>/<runId>`) ou les étapes `review/*` ; si aucune source n'est disponible, il écrit `null` et jamais `0` (observé via deux runs artificiels : un avec store, un sans).
- [ ] AC-3 : Étant donné les `pr-body.md` d'une campagne dans un `XDG_STATE_HOME` dédié, quand `just bench-guardrail <campagne>` s'exécute, alors il appelle `just guardrail-mine --dir <stateDir> --out <campagne>/guardrail.md` (script pristine du template), écrit le rapport, et ne lit jamais l'état de production `~/.local/state/home-repo` (observé via le chemin du fichier et l'absence de findings de production).
- [ ] AC-4 : Étant donné les runs d'une campagne, quand l'agrégateur s'exécute, alors `report.md` contient dans l'ordre : identité de la campagne (arms, hashes, fixture, oracle, T3), tableau par tâche (réussite, O1…O8, blockers, rounds, mutants, durée, coût, outcome), agrégat par arm avec médiane et IC 95 %, top des findings récurrents, incidents et limites ; `report.json` contient les mêmes données avec un schéma versionné (observé via `jq` et une comparaison de sections).
- [ ] AC-5 : Étant donné deux campagnes qui partagent `bench_version`, `fixture_sha`, `oracle_hash`, les hashes de tickets et la version T3, quand `just bench-compare A B` s'exécute, alors il apparie par (tâche, répétition), produit `comparison.md` avec les deltas de réussite, blockers, mutants, coût et durée, les IC et les paires discordantes, et un verdict mécanique (`A meilleur`, `B meilleur`, `non concluant`) (observé via deux rapports synthétiques dont le résultat attendu est écrit dans le test).
- [ ] AC-6 : Étant donné deux campagnes dont un constante diffère (fixture, oracle, hash de ticket ou version T3), quand `just bench-compare A B` s'exécute, alors il refuse avec un code ≠ 0 et nomme le champ divergent ; `--allow-constant-drift` produit un rapport marqué `NON COMPARABLE` et ne rend jamais de verdict (observé via les deux exécutions).
- [ ] AC-7 : Étant donné une campagne sans source de coût fiable, quand le rapport est généré, alors `cost.usd` vaut `null` ou une estimation, `cost_source` vaut `estimated` (ou `unavailable`), et le rapport indique explicitement qu'aucune conclusion de coût n'est possible ; il n'additionne jamais `estimated` et `provider` (observé via un test unitaire et le rendu du rapport).
- [ ] AC-8 : Étant donné des rapports synthétiques couvrant un gain, une régression, une égalité et une variance forte, quand `just bench-test-report` s'exécute, alors les quatre cas produisent les verdicts attendus et les IC attendus, sans réseau ni T3 (observé via `node --test bench/tests/report.test.mjs`).

## Fichiers probables
- `bench/runner/metrics.mjs` — extraction PR/run/store, blockers, rounds, durées
- `bench/runner/guardrail.mjs` — appel à `guardrail-mine` sur l'état de campagne
- `bench/runner/report.mjs` — `report.md` + `report.json`
- `bench/runner/compare.mjs` — appariement, deltas, IC, verdict mécanique
- `bench/runner/stats.mjs` — bootstrap, McNemar, IC (sans dépendance)
- `bench/tests/report.test.mjs` — cas synthétiques
- `bench/justfile` — `bench-report`, `bench-compare`, `bench-guardrail`, `bench-test-report`

## Hors périmètre
- La campagne pilote et l'interprétation produit (ticket `09-bench-campagne-pilote.md`).
- Le choix de la règle de décision de release (Q-1, Q-2) : l'outil rend un verdict mécanique, pas une
  décision de release.
- La collecte des tokens si le moteur ou le fournisseur ne l'expose pas : le ticket documente la
  provenance `estimated`, il n'invente pas de facturation.
- Toute modification du Kit ou de la fixture.

## Preuve /verify attendue
- Tests unitaires : `node --test bench/tests/report.test.mjs`, sortie verte, dans
  `$VERIFY_ARTIFACTS_DIR/bench-report-tests.log`.
- Extraction sur un `pr-body.md` réel et un run sans PR : deux JSON dans
  `$VERIFY_ARTIFACTS_DIR/bench-metrics.log`.
- `just bench-guardrail <campagne>` : rapport `guardrail.md` et chemin de l'état dédié dans
  `$VERIFY_ARTIFACTS_DIR/bench-guardrail.log`.
- `just bench-compare` sur deux rapports synthétiques : `comparison.md` avec verdict et IC dans
  `$VERIFY_ARTIFACTS_DIR/bench-compare.log` ; le cas de constante divergente doit sortir ≠ 0.
- Rapport généré pour une campagne de test : `report.md` et `report.json` dans
  `$VERIFY_ARTIFACTS_DIR/bench-report/`.
