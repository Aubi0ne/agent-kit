# feat(harness): exécuter le gate et `ci-setup` dans la frontière du run

**Status:** needs-triage
**Blocked by:** 05-sandbox-contract-and-preflight.md, 07-sandbox-bwrap-agent-and-run-commands.md

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` (menace M6) montre que sandboxer l'agent ne suffit pas : `core.runGate` (`harness/core.ts:547`) exécute `just guard` et `just check` sur l'hôte, et `createWorktree` (`harness/core.ts:534`) exécute `just ci-setup`. Or `just check` lance des tests et des scripts écrits par l'agent : c'est du code arbitraire hors frontière, même si l'agent a été sandboxé. Ce ticket branche le runner du ticket 07 sur ces commandes.

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné un projet de fixture dont la recette `check` exécute `cat "$SENTINEL"` (fichier hors worktree, lisible par l'utilisateur), quand `core.runGate` s'exécute avec `sandbox.kind: "bwrap"`, alors le gate échoue (`ok: false`), le stderr contient `Permission denied` ou `No such file`, et le contenu du sentinelle n'apparaît nulle part dans `gate.stderr` ; observé par `tests/core.test.ts` et `tests/sandbox-gate.test.sh`.
- [ ] AC-2 : Étant donné le même fixture avec une recette `check` normale (`echo ok`), quand `runGate` s'exécute, alors `ok: true` et `head` est le SHA attendu ; la sémantique de `Gate` (arbre propre, code de sortie, `stderr` tronqué) est inchangée ; observé par `tests/core.test.ts`.
- [ ] AC-3 : Étant donné `createWorktree` sur un dépôt de fixture qui déclare `ci-setup`, quand l'étape s'exécute, alors `just ci-setup` tourne dans la même frontière, un `ci-setup` qui tente d'écrire hors du worktree échoue, et un `ci-setup` normal réussit ; observé par `tests/core.test.ts` avec un `justfile` de fixture.
- [ ] AC-4 : `restoreIfTouched` et `checkProof` gardent leur comportement (un vérificateur qui modifie le worktree est restauré) ; aucun nouveau chemin d'écriture hors worktree n'est introduit ; observé par `tests/core.test.ts` et `tests/sandbox.test.sh`.
- [ ] AC-5 : `just guard && just check` passent, et le journal du run indique `sandbox: bwrap` (ou `none`) pour le gate ; observé par le log de `runGate`.

## Fichiers probables
- `harness/core.ts` — `runGate`, `createWorktree` (`ci-setup`) passent par le runner de sandbox
- `harness/sandbox.ts` — fonction `exec` (argv + cwd + env) réutilisable par le harness
- `tests/core.test.ts` — fixtures de gate et de `ci-setup`
- `tests/sandbox-gate.test.sh` — sentinelle et recette `check` piégée
- `justfile` — branchement du test (levée humaine)

## Hors périmètre
- Le sandbox du processus agent (ticket 07) : ce ticket consomme le runner, il ne le crée pas.
- Le réseau du gate (ticket 09) : `just check` peut avoir besoin de `gh`/`npx` ; la politique réseau est traitée séparément.
- Les recettes `verify` du projet (elles tournent déjà via un agent, donc dans le sandbox de l'agent au ticket 07) ; si `verify` est exécuté par le harness, l'inclure ici.

## Preuve /verify attendue
- `tests/sandbox-gate.test.sh` : sentinelle, recette piégée, code de sortie et stderr ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-gate.log`.
- `tests/core.test.ts` : gate normal, gate piégé, `ci-setup` normal, `ci-setup` piégé ; log dans `$VERIFY_ARTIFACTS_DIR/check-core.log`.
- `just guard && just check` : log dans `$VERIFY_ARTIFACTS_DIR/check.log`.
