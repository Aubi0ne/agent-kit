# Reprendre un run échoué

Un run `ticket-to-pr` en `pr.gate: auto` peut s'arrêter sans PR et laisser l'issue en
`agent:failed`, avec la branche `agent/*` poussée et un commentaire qui dit pourquoi. Retrouver
cette branche et remettre le ticket en file demande de fouiller la référence des runs.

À la fin : le travail sauvé est ouvert en PR, ou le ticket est de nouveau prêt et le dispatch l'a
repris.

## Étapes

1. **Lire le commentaire d'échec.** Sur GitHub, `gh issue view <N> --comments`. Le commentaire donne
   la raison d'échec, l'étape du workflow, le résumé de preuve ou les blockers, et le lien
   `compare/<base>...<branche>`. Les raisons possibles et ce que le run fait dans ce cas vivent dans
   [Run qui n'aboutit pas](../agents/runs.md#run-qui-naboutit-pas). Le CLI T3 rend le même état :
   `t3 workflow show <runId> --json` (`failed`, `branch`, `compare`).

2. **Récupérer la branche sauvée.** Le run pousse la branche même sans commit propre ; quand l'arbre
   était sale, le commit `wip: sauvegarde du run <id> (échec : <raison>)` porte l'état.

   ```bash
   git fetch origin
   git switch agent/<slug>          # ou : git switch --track origin/agent/<slug>
   git log --oneline origin/main..HEAD
   git diff origin/main...HEAD
   ```

3. **Corriger la branche, ou remettre le ticket en file.** Deux sorties, selon ce que vous voulez
   garder :

   - **Garder le travail** : corrigez sur la branche, repassez `just guard && just check`, poussez,
     puis ouvrez la PR vous-même ; le run terminé ne le fera pas.

     ```bash
     git push -u origin HEAD
     gh pr create --base <base> --head agent/<slug> --fill
     ```

   - **Repartir d'un run neuf** : remettez le ticket en file. La branche sauvée reste consultable,
     mais le nouveau run repart de la base.

     ```bash
     # github
     gh issue edit <N> --remove-label agent:failed --add-label ready-for-agent
     ```

     Les labels, les valeurs de statut et leurs effets sont décrits dans
     [Labels du cycle de vie](../agents/runs.md#labels-du-cycle-de-vie).

## Résultat

- Branche gardée : `gh pr view agent/<slug> --json state` rend `OPEN`, et
  `git log origin/main..origin/agent/<slug>` montre le correctif.
- Ticket remis en file : `gh issue view <N> --json labels` liste `ready-for-agent` sans
  `agent:failed`, et `t3 workflow list --json` montre le nouveau run.
