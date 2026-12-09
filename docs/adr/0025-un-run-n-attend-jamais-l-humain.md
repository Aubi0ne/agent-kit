# Un run n'attend jamais un humain : il finit, l'état suivant déclenche un nouveau run

`ticket-to-pr` s'arrêtait à la PR. Ensuite, personne ne suivait la CI ni ne réagissait au merge : la
rétro du 2026-12-04 sur 50 conversations compte 38 messages « c'est mergé » relayés à la main, 27
« et maintenant ? » et 9 « on peut clôturer ? ».

La tentation était de prolonger `ticket-to-pr` jusqu'au merge. C'est refusé : un run qui attend un
humain bloque la bascule de toute nouvelle version de `ticket-to-pr` (`just sync-workflows` refuse
tant qu'un run dépend d'une version sortante) et devient zombie au redémarrage de T3 (#116). Règle
reprise du skill `software-factory` de mattpocock/skills : « A run never waits for a human: it ends,
and the human's later change to the ticket tracker or git host triggers a new run. »

**Décision.** Un run n'attend jamais un humain. Le tick de `dispatch` relit l'état de la forge et
démarre, au besoin, une tâche courte et idempotente. Deux tâches sont livrées ici :

- **`rework`** : une issue porte `agent:pr-open` et un check requis échoue sur la tête de sa PR. Le
  run corrige seulement cet échec, repasse `just guard && just check` puis `just verify` machine, et
  pousse un commit normal sur la branche. Clé d'idempotence `(PR, SHA de tête, check)` : un seul run
  par clé, un seul `rework` à la fois par PR. Au 3e échec du même check, aucun run : label
  `ready-for-human` et commentaire qui nomme le check et les deux essais.
- **`after-merge`** : l'issue porte encore `agent:pr-open` et sa PR est mergée. Le run ferme l'issue
  si elle est ouverte, retire `agent:pr-open`, journalise le merge et notifie « mergé, prochain
  ticket prêt : #N » ou « rien de prêt » (ntfy si l'hôte fournit l'URL du sujet dans
  `~/.t3/service.env`, sinon journal seul). Retirer `agent:pr-open` rend la tâche idempotente.

Aucune des deux ne merge, n'active l'auto-merge ni ne ferme une PR : le merge reste humain. `rework`
ne rebase jamais, ne change jamais la base et ne force-pushe jamais ; un conflit avec la base n'est
pas résolu, il est commenté (branche à rebaser) puis escaladé par `ready-for-human`. Dans le WIP du
Projet, un `rework` en attente passe avant le démarrage d'un nouveau `ticket-to-pr` : finir une PR
avant d'en ouvrir une autre.

## Les cinq questions de toute nouvelle tâche

Toute tâche déclenchée par l'état de la forge doit répondre explicitement à ces cinq questions,
sinon elle finira par doubler un run ou attendre un humain sans le dire :

1. **Déclencheur** : quel état observable de la forge la démarre ? (`rework` : check requis en échec
   sur la tête d'une PR `agent:pr-open` ; `after-merge` : PR mergée d'une issue `agent:pr-open`.)
2. **Ce qu'elle lit et écrit** : quelles données lit-elle, quels labels, commentaires, commits ou
   journaux écrit-elle ? (`rework` : lit la tête, la mergeabilité et les checks ; écrit un commit
   normal, un commentaire de succès ou d'escalade, et `ready-for-human` en cas de blocage.
   `after-merge` : lit la PR et les tickets prêts ; ferme l'issue, retire le label, écrit le journal
   et la notification.)
3. **Ce qu'elle déclenche ensuite** : aucun enchaînement implicite. Le tick suivant relit l'état ; le
   merge humain déclenche `after-merge`, un nouveau check rouge déclenche `rework`.
4. **Où l'humain reprend la main** : au merge (toujours), au 3e échec d'un check, sur un conflit avec
   la base, et sur toute gate ou `/verify` rouge après une correction.
5. **Ce qui empêche deux runs de faire le même travail** : une clé d'idempotence stable et une
   mémoire locale (`rework` : `(PR, SHA, check)` + un rework actif par PR ; `after-merge` : retrait
   de `agent:pr-open` + journal local). Deux ticks sur le même état ne démarrent qu'un run.

## Dette assumée

Les questions `ask` du mode `pr.gate: human` restent inchangées : un Projet exposé garde la
validation humaine avant tout effet externe (`gate-blocked`, `verify-blocked`, `open-pr`). Cette ADR
ne les supprime pas ; elle constate qu'elles sont la seule attente humaine restante, et que le
`dispatch` ne démarre rien tant qu'un run y est arrêté. Les réduire demandera une décision séparée.

Status: accepted

Considered Options:
- **Prolonger `ticket-to-pr` jusqu'au merge** : un run immortel, qui bloque les bascules de version
  et meurt au redémarrage de T3 (#116). Rejeté.
- **Un cron qui merge automatiquement** : le merge reste le contrôle humain (ADR 0012, 0020), et
  l'auto-merge est hors périmètre. Rejeté.
- **Réagir aux nouveaux commentaires de review** : hors périmètre tant que le credential proxy
  (#106 AC-1) et l'allowlist des auteurs (#195) ne sont pas livrés. Reporté.

Consequences:
- `dispatch` lit désormais l'état de la forge (issues `agent:pr-open`, PR, checks requis) avant de
  démarrer un ticket ; une forge non GitHub ne déclenche encore aucun suivi.
- `.t3/workflows/versions.json` gagne `rework@1` et `after-merge@1` ; `dispatch` passe en v7.
- Les cartes de feature `docs/features/followups.md` et `docs/agents/runs.md` portent le
  comportement et ses preuves.
