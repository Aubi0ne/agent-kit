# feat(harness): spike du point d'insertion d'une sandbox dans T3 Code

**Status:** needs-triage
**Blocked by:** None (can start immediately)

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` recommande bubblewrap, mais T3 Code 0.1.13 lance lui-même les CLI et `ProviderInstanceConfig` ne contient que `environment` : aucun `command`, `binary` ou `args` ne permet de déclarer un wrapper. Ce ticket est un **spike** : prouver par la mesure s'il existe un point d'insertion propre (shim `PATH` conditionnel, hook T3, environnement lié) avant d'écrire le wrapper. Il ne modifie aucun workflow de production et n'installe rien.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un faux provider exécutable (`scripts/spikes/fake-provider.sh`) qui lit une requête JSON sur stdin, écrit une réponse JSON sur stdout et sort avec un code contrôlé, quand il est lancé à travers `scripts/spikes/t3-provider-shim.sh`, alors le shim préserve stdin, stdout, stderr, le code de sortie et les variables d'environnement, et le test `tests/t3-sandbox-hook.test.sh` le prouve sans réseau.
- [ ] AC-2 : Le shim est testé avec un `PATH` contrôlé et un `HOME` temporaire ; il ne s'active que pour un worktree de run (par exemple `T3CODE_*` ou un chemin sous `.t3/worktrees`), et une session interactive avec le même binaire n'est pas enveloppée ; observé par deux exécutions dans le test, avec les lignes de commande archivées.
- [ ] AC-3 : `docs/spikes/2026-12-02-t3-sandbox-hook.md` conclut par **l'une** des trois réponses, avec les preuves : (a) le shim `PATH` fonctionne avec T3 (ligne `ps` du shim et de son enfant, `t3 workflow start` sur un workflow jetable, reprise `--resume`), (b) T3 n'offre aucun point d'insertion (champs de `ProviderInstanceConfig`, ligne `ps` de T3 lançant le CLI directement, absence de hook documentée), (c) seul un environnement lié fonctionne (procédure `t3 environment` et limites). La conclusion nomme la décision qui revient à l'humain (spec, question 3).
- [ ] AC-4 : Le spike ne touche ni `.t3/workflows/`, ni `harness/`, ni `justfile`, ni la configuration de T3 ; `git diff --stat origin/main...HEAD` ne montre que `docs/spikes/`, `scripts/spikes/` et `tests/t3-sandbox-hook.test.sh`. Aucun paquet n'est installé, aucun `sudo` n'est exécuté.

## Fichiers probables
- `docs/spikes/2026-12-02-t3-sandbox-hook.md` — constat, commandes, sorties, décision proposée
- `scripts/spikes/t3-provider-shim.sh` — shim expérimental, exécutable, sans dépendance
- `scripts/spikes/fake-provider.sh` — faux provider pour prouver stdio et exit code
- `tests/t3-sandbox-hook.test.sh` — test du shim et des deux modes (run vs interactif)
- `tests/check-workflows.mjs` ou `justfile` — seulement si le test doit être branché ; sinon hors périmètre

## Hors périmètre
- Implémenter la sandbox bwrap (ticket 07).
- Modifier T3 Code ou installer une version future.
- Choisir le shim comme solution définitive : le spike documente, l'humain arbitre.
- Tester avec un vrai modèle ou consommer des crédits API.

## Preuve /verify attendue
- `tests/t3-sandbox-hook.test.sh` : trois exécutions (shim inactif, shim actif, mauvais code de sortie), logs et codes dans `$VERIFY_ARTIFACTS_DIR/t3-sandbox-hook.log`.
- `docs/spikes/2026-12-02-t3-sandbox-hook.md` : la ligne `ps` exacte observée, la version de T3 (`t3 --version` → 0.1.13) et la conclusion (a), (b) ou (c).
