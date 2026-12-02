# feat(harness): sandbox bwrap du processus agent et des commandes du run

**Status:** needs-triage
**Blocked by:** 05-sandbox-contract-and-preflight.md, 06-t3-sandbox-provider-hook-spike.md

## Contexte
La spec `docs/specs/2026-12-02-sandbox-agents-design.md` retient bubblewrap comme cible pour les runs de PR : le worktree est le seul arbre inscriptible, les secrets de l'hôte sont masqués, les sockets de contrôle sont absents, et la toolchain de l'hôte reste disponible. Ce ticket construit le runner et le wrapper, une fois le contrat (ticket 05) et le point d'insertion T3 (ticket 06) connus. Il ne traite ni le gate (ticket 08), ni le réseau (ticket 09).

## Critères d'acceptation vérifiables
- [ ] AC-1 : Étant donné `harness/sandbox.ts`, quand on construit l'argv pour un run, alors il contient au minimum : `/` en lecture seule, `$HOME` remplacé par un tmpfs, le worktree en écriture, le `.git` commun en écriture avec `hooks/` et `config` en lecture seule, les caches (`pnpm`, `uv`, `bun`, `ms-playwright`) en écriture, `/tmp` en tmpfs, `--unshare-pid`, `--unshare-ipc`, `--unshare-uts`, `--die-with-parent`, et les masques de `~/.ssh`, `~/.config/gh`, `~/.t3`, `~/data`, `~/.local/state/home-repo`, `/var/run/docker.sock`, `/run/containerd/containerd.sock`, `/run/user/1000/systemd` ; observé par `tests/sandbox.test.ts` (assertions sur l'argv, sans exécuter bwrap).
- [ ] AC-2 : Étant donné `scripts/agent-sandbox.sh`, quand il exécute un faux agent dans un worktree de fixture, alors le faux agent **ne peut pas** lire `/tmp/<run>/sentinel`, `$HOME/.ssh/authorized_keys`, `~/data/...` ni `$HOME/.config/gh/hosts.yml`, **ne peut pas** écrire `/tmp/outside`, **ne peut pas** ouvrir `/var/run/docker.sock`, et chaque tentative rend `EACCES` ou `ENOENT` ; observé par `tests/sandbox.test.sh` avec des sentinelles créées par le test et supprimées ensuite.
- [ ] AC-3 : Dans le même fixture, le faux agent **peut** lire et écrire son worktree, exécuter `git status`, `git log`, `git commit` (le `.git` commun est monté), `node -v`, `bun -v` et `just --version` ; observé par les logs du test.
- [ ] AC-4 : Le wrapper est opt-in : sans `sandbox.kind: "bwrap"`, aucun processus n'est enveloppé ; avec `required: true` et `bwrap` absent, le préflight du ticket 05 échoue avant le worktree ; observé par deux exécutions de `resolveTicket`.
- [ ] AC-5 : `just guard && just check` passent, y compris le nouveau test de sandbox, et `just check-workflows` charge toujours les définitions T3 ; observé par la CI locale.

## Fichiers probables
- `harness/sandbox.ts` — construction pure de l'argv, profils de montage, aucune dépendance (ADR 0001)
- `scripts/agent-sandbox.sh` — `exec bwrap … "$@"`, exécutable, `bash -n`
- `tests/sandbox.test.ts` — assertions sur l'argv et les chemins
- `tests/sandbox.test.sh` — faux agent et sentinelles, exécution réelle de bwrap si disponible
- `justfile` — recette `check-sandbox` (protégée : levée humaine)
- `templates/project-base/harness.json` (si le socle en reçoit un) ou `docs/agents/` — exemple de bloc `sandbox`

Note : `harness/`, `scripts/`, `tests/` et `justfile` sont protégés par `just guard` ; levée humaine requise.

## Hors périmètre
- Le réseau (ticket 09) : ce ticket ne prétend pas isoler l'egress.
- Le gate et `ci-setup` (ticket 08).
- L'installation de `bubblewrap` ou du profil AppArmor : prérequis d'hôte, décision humaine.
- Les sessions interactives : le wrapper cible les runs.

## Preuve /verify attendue
- `tests/sandbox.test.ts` : argv complet, ordre des binds, absence de chemin secret, cas `bwrap` absent ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-argv.log`.
- `tests/sandbox.test.sh` : pour chaque sentinelle, la commande, le code de sortie et le message (`Permission denied` / `No such file`) ; log dans `$VERIFY_ARTIFACTS_DIR/sandbox-sentinels.log`.
- `just guard && just check` : log dans `$VERIFY_ARTIFACTS_DIR/check.log`, avec `check-sandbox` visible.
