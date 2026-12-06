---
name: verify
description: Preuve comportementale d'un changement du kit lui-même (guard du template, harness et adapters de workflows, standards, skills). Utiliser après `just guard && just check` sur le kit, et quand ticket-to-pr demande /verify sur agent-kit.
---

# /verify — Agent Kit

Preuves dans `VERIFY_ARTIFACTS_DIR` (défaut `/tmp/verify`), jamais dans le dépôt.

## Scénario
1. `just check > "$VERIFY_ARTIFACTS_DIR/check.log" 2>&1` — doit passer.
2. Le template se pose et son guard mord, dans un projet jetable :
   ```bash
   hr=$PWD p="$VERIFY_ARTIFACTS_DIR/scratch" && rm -rf "$p" && mkdir -p "$p" && cd "$p"
   git init -q -b main && git commit -q --allow-empty -m base && git checkout -qb work
   cp -a "$hr/templates/project-base/." .
   ./scripts/agent-guard.sh;                        echo "exit=$?  (attendu 1 : fichiers protégés)"
   ALLOW_GUARD_CHANGES=1 ./scripts/agent-guard.sh;  echo "exit=$?  (attendu 0)"
   ```
   Sorties dans `$VERIFY_ARTIFACTS_DIR/scratch-guard.log`.
3. Si un adapter de moteur a changé et que ce moteur est installé, charger les workflows dans le moteur
   réel (T3 Code : `just sync-workflows` puis `t3 workflow list > "$VERIFY_ARTIFACTS_DIR/engine-load.log" 2>&1`,
   sans « workflow definitions file was not loaded »). Si `harness/core.ts` ou un module importé par un
   workflow a changé, **redémarrer le serveur avant** (`systemctl --user restart t3code`) : le rechargement
   à chaud ne rafraîchit pas les imports du cœur ; un run qui échoue sur « `<fonction> is not a function` »
   le révèle. Moteur absent : le dire dans `proofSummary`.
4. Si un standard a changé : chaque règle citée par le ticket existe dans `standards/CODING_STANDARDS.md`
   (`grep -n "STD-0xx"`), sans numéro réattribué (`git diff` ne montre aucun ID supprimé).

## Échec si
Une commande ne donne pas le code attendu, `engine-load.log` signale un fichier non chargé, un run
échoue sur « `<fonction> is not a function` », ou un artefact listé manque ou est vide.

## Preuves sans sortie
Un `rg` sans match, un `git diff` vide ou une commande silencieuse produisent une sortie vide :
un fichier vide n'est pas une preuve. Consigner la commande et son code de sortie, par exemple
`{ rg -n '"t3"' harness/; echo "exit=$?"; } > "$VERIFY_ARTIFACTS_DIR/rg-t3.log" 2>&1`.

## Rendre
`{ passed, proofSummary, artifacts }` : `proofSummary` cite les codes de sortie observés ; `artifacts` =
chemins absolus des `.log` écrits.
