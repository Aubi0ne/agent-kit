# Dispatch : le tick de démarrage des runs

Référence du tick `dispatch`. L'adapter `.t3/workflows/dispatch.ts` (T3, `every("1 minute")`,
`concurrency: 1`) lit le Home et T3 ; les décisions pures vivent dans `harness/dispatch.ts`
(`planProjectTick`, `planDispatch`, `executeDispatch`, `dispatchDue`, `modelsInvalidReport`,
`dispatchFailures`, `dispatchIdleReason`), `harness/notify.ts`, `harness/followups.ts`,
`harness/ratchet.ts` et `harness/machine.ts`. Carte et place du tick dans la boucle :
[ARCHITECTURE.md §4](../ARCHITECTURE.md#4-la-boucle-dun-ticket).

## Lectures du store

Chaque lecture des runs démarre un processus `t3` (~1,5 s de CPU). Les steps `dispatch` et `notify`
s'exécutent donc chacun sous `t3cli.withRunCache` : une liste par statut et un détail par run sont lus
une fois par step, quel que soit le nombre de projets. Démarrer ou annuler un run vide ce cache ; une
lecture en échec n'est pas retenue.

## Pause

En tête de tick, `core.readDispatchPause()` lit la sentinelle locale
(`~/.local/state/home-repo/dispatch-pause.json`, hors dépôt). Une pause posée saute entièrement le
step `dispatch` : aucun projet n'est lu, aucune place comptée, aucun ticket claimé, aucun run
démarré. Une sentinelle illisible reste une pause (fermé par défaut). Le tick se termine alors en
`skipped` avec `dispatch en pause : <raison>` ; le step `notify` a quand même tourné. Poser ou
lever la pause : `just dispatch-pause "<raison>"` et `just dispatch-resume`
([workflows.md](workflows.md#déploiement)).

## Notify

Le step `notify` (sans retry) tourne à chaque tick, que le dispatch soit en pause ou non et qu'un
projet soit dû ou non. Dans le code, il suit le step `dispatch` quand celui-ci a lieu, et reste
seul quand une pause l'a sauté. Il rassemble l'état observé :

- par projet de `## Dispatch` : contrat, WIP, runs actifs, PR `agent/` ouvertes avec leurs raisons
  `## À regarder`, et tickets prêts retenus quand le WIP est plein ;
- runs T3 non terminés (`running`, `paused`, `waiting`), avec leurs étapes, leur projet et la
  référence de ticket lue sur le run (`ticketRefOf`, `projectOfRun`) ;
- questions ouvertes, tickets `in-progress` et issues ouvertes `agent:failed`/`ready-for-human`
  lus sur la forge, échecs du rapport du tick (`dispatchFailures`) et pause en cours.

`notify.computeNotifications` produit les messages à partir de cet état et du journal local des
clés déjà envoyées (`core.readNotifyJournal`). Le même état est projeté en snapshot Glance
(`glance.projectGlance`, écrit atomiquement dans `~/.local/state/home-repo/status.json`) et
alimente le digest matinal conditionnel (`glance.morningDigest`, `Priority: low`). L'adapter POSTe
chaque message sur le sujet ntfy configuré, ne journalise la clé (`core.recordNotifySent`) qu'après
un envoi réussi — ou sans URL, le message restant dans le rapport — et un échec de lecture ou
d'envoi n'échoue jamais le tick. Ce sont des alertes seulement : le tick ne merge, ne ferme, ne
relance ni ne libère rien. Ce qui notifie, les seuils, le dédoublonnage, les priorités, les en-têtes
et la configuration ntfy : [runs.md](runs.md#notifications-ntfy) ; le snapshot, `just status`, la
page HTML et le digest : [runs.md](runs.md#visibilité-glance-just-status-page-html-et-digest-matinal).

## Projets du Home

Le step `dispatch` (retry : une fois après 30 s) commence par `core.agentHome()` puis
`core.readDispatchProjects(home)` : la colonne de la table `## Dispatch` de l'AGENTS.md du Home.
Une table absente ou vide ne lance aucun projet.

Préflight avant la boucle :

1. `models.readModelsConfig(home)` relit `models.json`. Contrat invalide :
   `dispatch.modelsInvalidReport` rend un rapport en échec par projet (`reason: "models.json
   invalide"`, erreurs dans `failed`) et le tick ne claim rien.
2. `machine.readMachineConfig(home)` lit `machine.json` (`version: 1`, `maxRuns` optionnel).
   Invalide, le step échoue ; absent ou sans `maxRuns`, aucun plafond machine.
3. Le reaper des suivis (voir [Suivis](#suivis)) et les places tenues
   (`t3cli.runsHoldingSlots`) sont lus une seule fois pour tous les projets.

Puis chaque nom de `## Dispatch`, dans l'ordre, est résolu (`core.resolveProject`) et son contrat
est validé (`capabilities.readCapabilities`). Contrat invalide : entrée en échec `contrat
invalide`. Contrat sans bloc `dispatch` : `dispatch manuel`, aucun run. Un échec propre à un
projet est isolé dans son entrée de rapport (`reason: "erreur"`) ; les projets suivants
continuent.

## Cadence

Le workflow T3 se réveille chaque minute (`every("1 minute")`, minimum T3) ; chaque projet garde sa
propre cadence `dispatch.every` de `harness.json` ([contract.md](contract.md#dispatchevery)).
`dispatch.dispatchDue(core.lastDispatch(name), every, tick.scheduledAt)` ne rend un projet dû que
si la dernière passe enregistrée remonte à au moins `every` ; une cadence illisible ne déclenche
rien. Un projet non dû est ignoré avec `pas dû (<every>)` et ne consomme aucune place.

`core.recordDispatch(name, tick.scheduledAt)` est écrit à la fin du tick réussi du projet, après
ses suivis, son ratchet et l'exécution de son plan de tickets ; c'est cette date qui repousse
l'échéance suivante. Une erreur avant ce point n'avance pas la cadence.

## Suivis

Avant tout nouveau ticket, le tick relit la forge et traite les suivis (ADR 0025).

- **Reaper** : avant le comptage des places, les runs `refresh`/`rework` en `paused` dont le
  dernier step a échoué et dont la PR est confirmée close ou mergée hors grâce sont annulés par
  `followups.planReapFollowups` pour libérer leur place. Les échecs du reaper sont journalisés
  dans l'entrée `reaper` du rapport et n'arrêtent jamais le tick.
- **Plan du projet** : `followups.readFollowups` lit les PR des issues `agent:pr-open` (GitHub
  seulement ; un autre `tickets.kind` n'alimente rien). `dispatch.planProjectTick` appelle
  `planFollowups` avec l'état local (`readFollowupState`), les reworks et refreshs actifs lus sur
  T3, et les places disponibles (pool et plafond machine). Les actions rendues sont `after-merge`,
  `refresh`, `rework`, `escalate` ou `conflict` ; l'adapter démarre un run par action `after-merge`,
  `refresh` ou `rework` (`t3cli.startFollowupRun`, clé idempotente), ou commente et passe en
  `ready-for-human` pour `escalate` et `conflict` (`followups.reportHuman`). Une action en échec
  n'est pas marquée traitée : le tick suivant la rejoue. Tâches, clés et règles :
  [followups.md](../features/followups.md) et
  [runs.md](runs.md#tâches-de-suivi-rework-refresh-et-after-merge).
- **Ratchet quotidien** : si le projet déclare `ratchet.files`, `planRatchet` reçoit la dette lue
  sur ses baselines, les PR ouvertes (marqueurs `ratchet-entry`), l'état local, les runs actifs et
  les places restantes après les suivis. Au plus une action par jour ; si elle démarre
  (`startFollowupRun("ratchet", …)`), l'état local n'est écrit qu'au succès. Détail :
  [runs.md](runs.md#tâche-ratchet-quotidienne) et [ratchet.md](../features/ratchet.md).

Les runs de suivi retenus consomment une place du pool, du plafond machine et du WIP du projet.

## WIP et pool

Les places sont comptées une fois par tick avant la boucle, puis consommées projet après projet
dans l'ordre de `## Dispatch`.

- **Pool T3** : `POOL_CONCURRENCY = 3` (`harness/pool.ts`), commun à tous les projets. `poolFree
  = max(0, POOL_CONCURRENCY - slots.pool)`. `t3cli.runsHoldingSlots` compte pour le pool les runs
  `ticket-to-pr`, `rework`, `refresh` et `ratchet` en `running`, `paused` ou `waiting` hors file
  (`concurrency` T3 compris un run qui attend un humain).
- **Plafond machine** : `machineFree = max(0, maxRuns - slots.machine)` (infini sans `maxRuns`).
  Même lecture, sans la file ni les runs qui attendent un humain.
- **Plan du projet** : `dispatch.planProjectTick` réserve d'abord les places des suivis retenus
  (`rework`, `refresh`), puis celles du ratchet du jour (au plus une), et passe à `planDispatch` :

  - `WIP libre = max(0, dispatch.wip - activeRuns - openAgentPrs)`. `activeRuns`
    (`t3cli.activeDispatchRuns`) compte les runs du projet en `running`, `paused` ou `waiting` hors
    attente d'un humain ; `openAgentPrs` compte les PR dont la branche commence par `agent/` ;
  - `places disponibles = min(WIP libre, poolFree, machineFree)`.

Un run ou un suivi qui attend un humain ne compte pas dans le WIP (sa place est libérée avant
`ask`), mais T3 le garde dans le pool. `planDispatch` parcourt les candidats de `listReady` dans
l'ordre reçu et leur applique les budgets diminués des suivis et du ratchet du projet. Un candidat
est écarté avec une raison (`déjà en cours`, `bloqué par …`, `WIP atteint (…)`, `plafond machine
atteint (…)`, `pool plein (…)`) s'il est déjà couvert par un run non terminé
(`activeTicketRefs`, y compris en file ou arrêté sur une question), bloqué (`blockedBy`), ou
au-delà des places disponibles. Un ticket écarté ne consomme rien. Les compteurs restants
(`poolFree`, `machineFree`) repartent pour le projet suivant du même tick. Orphelins et alertes :
[runs.md](runs.md#détection-des-orphelins).

## Claim

`planDispatch` rend, pour chaque ticket retenu, une paire d'actions `claim` puis `start`.
`dispatch.executeDispatch` les exécute dans l'ordre, ticket par ticket : il valide l'appariement
des actions puis appelle `claim` sur le port de tickets du projet (`port.fetch` du ticket complet,
puis `port.claim`). Un `claim` en échec est consigné (`step: "claim"`) et le `start` de ce ticket
n'a pas lieu ; les tickets suivants du plan continuent.

## Start

`start` appelle `t3cli.startTicketRun(projet, ref, home, lift)` : clé T3 `<projet>/<ref>`
(suffixe `~n` si des runs terminés portent déjà la clé), donc un double tick ne relance pas un
ticket déjà pris. `lift` vaut `true` quand le ticket porte le label humain
`tickets.labels.allowGuardChanges` (`allow-guard-changes` par défaut) : la levée du guard suit le
ticket jusqu'à `ticket-to-pr` ([runs.md](runs.md#levée-du-guard)).

Si `start` échoue, l'adapter libère la réservation (`port.release`) quand le ticket a été fetché,
puis l'échec est consigné (`step: "start"`). Un démarrage réussi entre dans `started` du rapport.

## Sortie du tick

Le step `dispatch` rend un rapport par projet (`project`, `started`, `skipped`, `failed`,
`reason`). En fin de tick :

- pause posée : `skip("dispatch en pause : <raison>")`, notifications déjà livrées comprises dans
  le tick ;
- sinon, avec `dispatch.dispatchIdleReason(report)` : si aucun projet n'a démarré ni échoué et
  qu'aucune notification n'est partie, le tick se termine en `skip(...)` (`aucun projet en
  dispatch`, ou par projet `dispatch manuel`, `pas dû (…)`, `contrat invalide`, `N en attente`,
  `rien de prêt`) ;
- sinon le run rend `{ projects, notifications }` quand des notifications sont parties, le rapport
  seul sinon. Un rapport en échec (`failed` non vide) est repris par `notify` et empêche le skip
  muet.

## Rétro hebdomadaire : weekly-retro

`weekly-retro` (`.t3/workflows/weekly-retro.ts`, `version: 5`, `concurrency: 1`) est le workflow
hebdomadaire de durcissement : il transforme les retours de review et les outcomes post-merge en
propositions de règles mécaniques, rien n'est appliqué sans validation humaine.

**Déclencheur.** `daily("09:00", { weekdays: [1] })` : chaque lundi à 09:00, heure locale du
serveur. La clé `retro/<date>` rend un rejeu idempotent (pas de seconde rétro le même jour).
Lancement manuel (prérequis : CLI de la forge authentifiée `gh` pour l'utilisateur du serveur T3,
`AGENT_HOME` défini dans `service.env`, Home Repo enregistré comme projet T3) :

```bash
t3 workflow start weekly-retro \
  --key retro/<AAAA-MM-JJ> \
  --input '{"scheduledAt":"<ISO 8601>"}'
```

**Étapes** : `facts → analyse → approve → dispatch`.

1. **`facts`** (step, retry 2 fois) : lit les retours de review enregistrés et appelle
   `core.collectRetroFacts(tick.scheduledAt, recorded, home)`, qui écrit `facts.json` sous
   `~/.local/state/home-repo/retro/<date>/` : PR mergées des projets `actif` sur la semaine,
   findings de review, coût par modèle et outcomes post-merge ([outcomes.md](../features/outcomes.md)).
   Semaine sans PR mergée, finding ni outcome : le run s'arrête en `skip("aucune PR mergée,
   finding ni outcome cette semaine")`.
2. **`home-before` puis `analyse`** : un agent `analyse` frais lit `facts.json` et le brief
   `brief.analyse` (au plus 5 propositions `lint`, `guard`, `verify`, `standards` ou `prune`).
   Le Home est photographié avant (`home-before`) et après (`home-after`) : un écart est signalé
   en avertissement. Aucune proposition : `stop("aucun durcissement proposé — <résumé>")`.
3. **`approve`** : question `ask` à un humain (`Titre : Rétro : N durcissement(s) proposé(s)`,
   timeout 6 jours) avec les propositions, le résumé, le chemin de `facts.json` et les
   avertissements. Choix : « Tout appliquer », « Sélection » (raison = ids, ex. `P1,P3`) ou
   « Rejeter » (raison requise). Rejet, réponse absente ou sélection vide : `stop` sans suite.
4. **`dispatch`** : pour chaque dépôt des propositions retenues, `core.writeRetroTicket` écrit un
   ticket unique dans `retro/<date>/tickets/<dépôt>.md`. `core.retroDispatchPlan` décide :

   - `tickets.kind: "github"` → mode manuel : la commande `gh issue create --label needs-triage`
     est rendue à l'humain, aucun run n'est démarré ;
   - `files` ou `recipe` → `t3 workflow start ticket-to-pr --key retro/<date>/<dépôt>` avec
     `{ repoPath, ticketPath, allowGuardChanges }` où `allowGuardChanges` vaut
     `core.needsGuardOverride` (vrai si une proposition retenue touche `lint` ou `guard`,
     [runs.md](runs.md#levée-du-guard)).

Le run rend `{ approved: [ids], started: [{ repo, ticket, start }] }` ; une erreur de lancement
apparaît dans `start` sans interrompre les autres dépôts.
