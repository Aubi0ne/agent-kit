# feat(bench): runner de campagne, manifeste de run et collecte des traces

> **Brouillon** : ce ticket sera créé en issue GitHub après arbitrage des questions ouvertes de la
> `docs/specs/2026-12-02-banc-qualite-harnais-design.md`. Il n'est pas encore dans le tracker.

**Status:** needs-triage
**Blocked by:** 05-bench-fixture-figer.md, 06-bench-corpus-taches-oracles.md

## Contexte
Le corpus et les oracles existent, mais rien ne lance les runs de façon répétable : il faut cloner la
fixture au bon tag, injecter le `kit_ref` et le `models.json` de l'arm, lancer `ticket-to-pr`, isoler
l'état T3, collecter le run et archiver un manifeste. Ce ticket fournit ce runner et rend un run
rejouable à partir de ses seules traces.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `just bench-run --kit v1.11.0 --models bench/arms/models-a.json --task T01 --rep 1 --out bench/campaigns/<id>`, quand la commande s'exécute sur la fixture `bench-fixture-v1`, alors elle clone la fixture dans un répertoire neuf, crée une branche `bench/<campaign>/T01/1`, lance `t3 workflow start ticket-to-pr` avec `allowGuardChanges: false`, et n'écrit rien dans `bench-agentes` (observé via le log, `git -C bench-agentes status --porcelain` vide, et le manifeste).
- [ ] AC-2 : Étant donné un run terminé, quand on inspecte `runs/<runId>/`, alors on trouve `manifest.json`, `run.json` (`t3 workflow show --json`), `pr-body.md` (ou `null` si abandon), `oracle.json`, le diff (`diff.patch`) et les logs de gate/verify/scénario/mutants ; le manifeste contient tous les champs minimaux de la spec (`bench_version`, `campaign`, `arm`, `fixture`, `task`, `repetition`, `order`, dates, versions, `outcome`, `oracle`, `review`, `cost`, `duration`, `diff`) (observé via `jq` et le schéma JSON).
- [ ] AC-3 : Étant donné deux lancements avec la même clé `<campaign>/<task>/<rep>`, quand le second s'exécute, alors il refuse de dupliquer le run (même clé idempotente) et pointe le run existant ; un rejeu explicite crée `runs/<runId>-rerun1` sans éditer le premier (observé via les deux commandes et les chemins produits).
- [ ] AC-4 : Étant donné un run qui dépasse le timeout de campagne ou qui reste bloqué sur une question humaine, quand le runner le termine, alors le manifeste porte `outcome: "timeout"` ou `"aborted_gate"` / `"aborted_verify"` / `"aborted_review"`, les étapes franchies, et aucun oracle n'est marqué vert par défaut ; le runner continue la campagne (observé via un run artificiel bloqué et le manifeste).
- [ ] AC-5 : Étant donné un run avec PR, quand l'évaluateur s'exécute, alors il travaille sur un clone neuf du HEAD de l'agent (pas sur le worktree), applique les holdouts, restaure les tests et le guard de la fixture depuis le tag, et écrit `oracle.json` avec les verdicts O1…O8 et les logs ; le worktree de l'agent n'est jamais modifié par l'évaluation (observé via `git status` du worktree avant/après et le manifeste).
- [ ] AC-6 : Étant donné un run, quand l'audit de contamination s'exécute, alors il grep le diff et les transcripts des noms de fichiers holdout, des chemins `bench/oracles/` et des identifiants de `reference.patch` ; il écrit `diff.contaminated: true/false` et la liste des correspondances (observé via un run normal à `false` et un run artificiel contenant `oracles/` à `true`).
- [ ] AC-7 : Étant donné un répertoire de campagne, quand `just bench-replay <runId>` s'exécute, alors il recalcule les oracles depuis les artefacts archivés (sans réseau ni T3) et rend le même `oracle.json` (hash identique) ; un artefact modifié fait échouer le replay (observé via deux exécutions et la comparaison des hashes).

## Fichiers probables
- `bench/runner/run.mjs` — CLI `bench-run`, clone, lancement T3, collecte
- `bench/runner/manifest.mjs` — schéma, écriture atomique, hash du plan
- `bench/runner/evaluate.mjs` — clone d'évaluation, holdouts, suite pristine, mutants, scénario
- `bench/runner/audit.mjs` — audit de diff et de contamination
- `bench/runner/replay.mjs` — rejeu des oracles depuis les artefacts
- `bench/justfile` — recettes `bench-run`, `bench-replay`, `bench-list-tasks`, `bench-oracle-hash`
- `bench/arms/models-a.json`, `models-b.json` — exemples d'arms (jamais les secrets)

## Hors périmètre
- L'agrégation des métriques et le rapport de campagne (ticket `08-bench-metriques-rapport.md`).
- La campagne pilote et ses conclusions (ticket `09-bench-campagne-pilote.md`).
- L'implémentation d'une sandbox : le runner documente la limite et fonctionne avec l'isolation
  disponible (Q-8, ticket `10-bench-sandbox-isolation.md`).
- Toute modification du Kit `agent-kit` ou de `bench-agentes`.

## Preuve /verify attendue
- Dry-run `T01` × `models-a` × 1 répétition : log complet et manifeste dans
  `$VERIFY_ARTIFACTS_DIR/bench-dry-run.log` et `$VERIFY_ARTIFACTS_DIR/bench-dry-run-manifest.json`.
- Validation de schéma : `jq` ou `node bench/runner/manifest.mjs --validate` sur le manifeste, sortie
  `0`, dans `$VERIFY_ARTIFACTS_DIR/bench-manifest-schema.log`.
- Idempotence : deux lancements de la même clé, chemins et codes dans
  `$VERIFY_ARTIFACTS_DIR/bench-idempotence.log`.
- Rejeu : `just bench-replay <runId>` deux fois, hashes identiques dans
  `$VERIFY_ARTIFACTS_DIR/bench-replay.log`.
- Audit de contamination : run normal `false` et run artificiel `true` dans
  `$VERIFY_ARTIFACTS_DIR/bench-contamination.log`.
