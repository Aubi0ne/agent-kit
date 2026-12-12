# Débloquer un run depuis son téléphone

Le soir, une notification ntfy dit qu'un run attend ([ce qui notifie](../agents/runs.md#notifications-ntfy)).
Deux cas reviennent : une question est ouverte et attend votre réponse, ou le run est en pause
parce que tous les modèles d'un rôle sont à court de quota.
Sur un téléphone, retrouver le run et lire ce qu'il attend demande de fouiller la référence des
runs, dont le tableau des questions est illisible à 390 px.

À la fin : la question reçoit sa réponse et le run repart — ou, en pause pour quota, le run repart
après `resume`. Dans les deux cas, `t3 workflow show <runId> --json` montre la reprise.

## Répondre à une question en attente

1. **Lister les questions ouvertes.** La notification nomme le run qui attend.

   ```bash
   t3 workflow questions \
     --json
   ```

   Repérez la ligne de ce run : elle porte l'identifiant du run, l'identifiant de la question et
   les choix proposés. Ce que chaque question signifie et les choix qu'elle propose vivent dans
   [Étapes et questions](../agents/runs.md#étapes-et-questions).

2. **Répondre à la question.** Prenez `<choix>` parmi les choix proposés à l'étape 1.

   ```bash
   t3 workflow signal \
     --run <runId> \
     --wait <questionId> \
   '{"choice": "<choix>"}'
   ```

   Pour arrêter le run plutôt que répondre : `t3 workflow cancel <runId>`.

## Relancer un run en pause pour quota

1. **Confirmer la pause.** La notification nomme le run, son étape `quota-wait` et le détail
   « quotas épuisés : … ». Au besoin, relisez l'état du run :

   ```bash
   t3 workflow show \
     <runId> --json
   ```

   Ce que la pause signifie est dans [Quota épuisé](../agents/runs.md#quota-épuisé).

2. **Attendre la libération d'un compartiment.** Le run ne repart durablement qu'à ce moment-là.
   Compartiments, refroidissement et reprise sont décrits dans
   [Fallback à l'exécution](../agents/models.md#fallback-à-lexécution).

3. **Relancer le run.**

   ```bash
   t3 workflow resume \
     <runId>
   ```

   Pour arrêter le run plutôt que le relancer : `t3 workflow cancel <runId>`.

## Résultat

- Question répondue : `t3 workflow questions --json` ne liste plus cette question pour ce run, et
  `t3 workflow show <runId> --json` montre l'étape suivante du run.
- Pause pour quota reprise : après `resume`, `t3 workflow show <runId> --json` ne montre plus le
  run en pause sur `quota-wait`, et l'exécution reprend.
