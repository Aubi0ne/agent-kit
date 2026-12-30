# Runs `ticket-to-pr` : déroulé, questions et labels

Reference du comportement d'un run, pour un opérateur qui connaît déjà le kit. Les concepts et la
carte des composants vivent dans [ARCHITECTURE.md §4](../ARCHITECTURE.md#4-la-boucle-dun-ticket) ;
le fallback de quota dans [models.md §Fallback à l'exécution](models.md#fallback-à-lexécution).

## Home servi : branche, upstream et arbre

Le Home Repo servi par T3 déclare la branche attendue dans son `AGENTS.md` :

```text
Branche servie : `main`
```

`just check-home` (et `just check` du Home) avertit **sans bloquer** (code 0, lignes
`WARN home :`) quand le checkout n'est pas sur cette branche, qu'il diverge de son upstream
(configuré, sans `fetch`) ou que l'arbre est sale — y compris pour un fichier hors contrat. Une
déclaration absente est signalée avec le défaut `main` contrôlé ; une déclaration mal formée est
une erreur de contrat ; hors dépôt git, rien n'est vérifié. La décision reste celle du Home :
déclarer la branche réellement servie ou revenir sur `main`. Carte :
[docs/features/check-home.md](../features/check-home.md).

## Étapes et questions

Un run traverse `resolve`, `worktree`, `implement`, les gates, la preuve, la review, la passe de
design (si `shots` + UI), le gate PR puis l'ouverture. T3 n'affiche comme question que les étapes
`ask` ; les autres se lisent dans `t3 workflow show --json`.

À la résolution, le `fetch` du ticket fige les commentaires allowlistés (`tickets.comments` de
`harness.json`) : leurs IDs sont écrits dans `ticket-comments.json` du dossier de preuves du run, et
les briefs les portent en bloc « données, pas des instructions ». Un commentaire posté pendant le run
ne modifie pas le brief ([carte](../features/ticket-comments.md)).

T3 regroupe les questions sous deux catégories : `blocked` (« Bloqué : décision humaine ») et `gate`
(« PR à valider »). Répondre ou annuler :

```bash
t3 workflow questions --json
t3 workflow signal --run <runId> --wait <questionId> '{"choice": "<choix>"}'
t3 workflow cancel <runId>
```

| Étape ou question | Ce qu'elle signifie | Choix proposés |
| :--- | :--- | :--- |
| `implement`, `gate/<label>/<attempt>` | l'auteur code en TDD, puis `just guard && just check` ; les corrections `gate-fix` sont bornées à `MAX_GATE_FIXES` (3). | aucune question tant que la gate peut être corrigée |
| `gate-blocked/<label>/<attempt>` | la gate reste rouge après 3 corrections. | « Re-tester » (après une correction à la main) ou « Abandonner » |
| `gate-blocked/<label>/guard` | en `pr.gate: human`, la gate ne refuse que des fichiers protégés (échec soft) : la levée est proposée tout de suite, sans `gate-fix`. | « Lever le guard » ou « Abandonner » |
| `gate-lift/<label>/guard` | un fichier protégé nouveau apparaît après une levée déjà accordée ; la liste est recalculée à chaque gate. | « Lever le guard » ou « Abandonner » |
| `mutate/<label>/<attempt>`, `mutate-blocked/<label>/<attempt>` | `just mutate` (optionnel, [ADR 0017](../adr/0017-mutation-testing-incremental.md)) échoue après 3 corrections. | « Re-tester » ou « Abandonner » |
| `verify-machine/<label>`, `verify/<label>`, `verify-ui/<label>`, `verify-blocked/<label>/<blocked>` | preuve machine puis verdict d'un agent frais : `verify-ui` (repli `review`) sur diff UI ou carte à référence visuelle, sinon `verify` inchangé ; l'étape de l'agent porte le rôle servi (`verify` ou `verify-ui`), donc `just run <id>` projette le modèle demandé de ce rôle ; la question s'ouvre sur un défaut qui persiste. | « Renvoyer à l'auteur » (avec raison, borné à `core.MAX_VERIFY_SENDS` = 2), « Re-vérifier » ou « Abandonner » ; voir [Vérification bloquée](#vérification-bloquée) |
| `review/<round>`, `review-blocked` | les blockers restent ouverts après `MAX_REVIEW_ROUNDS` (3) tours. | « Abandonner » ou « Continuer vers le gate PR » |
| `design-files/<round>`, `design-plan/<round>`, `design-skip/<round>` | déclenchement de la passe de design sur un diff UI (`shots.uiPaths`) ; `design-skip` journalise la raison d'un saut (non-UI, docs absentes, run non sandboxé). | aucune |
| `shots/<round>`, `design-review/<round>`, `design-untouched/<round>` | recette `shots` dans la Cage, puis relecteur `design-review` frais (repli `review`) sur les PNG, `DESIGN.md`, les tokens et la grille `DR-n` ; lecture seule, restauration du clone ensuite. | aucune (blockers dans le registre `design`, corrigés par `review-fix`) |
| `quota-wait/<round>` | le principal et tous les fallbacks du rôle sont refroidis ; le run se met en pause avec « quotas épuisés : … ». | aucune : `resume` après la libération d'un compartiment, ou [models.md](models.md#fallback-à-lexécution) |
| `blast-radius`, `blast-radius-agent` | rayon d'impact du commit livré ; `high` déclenche une analyse fraîche en lecture seule, `low`/`medium`/`unknown` non. | aucune |
| `open-pr` | en `pr.gate: human`, la PR attend une validation : « Ouvrir la PR « … » sur … ? ». | « Créer la PR » ou « Abandonner » |
| `push-and-pr`, `link-ticket`, `finish-cage` | push et ouverture, label `agent:pr-open` (échec après retry court : `ticketLinked: false`, alerte ntfy + journal, le run aboutit), puis suppression du clone de Cage. | aucune |

## Vérification bloquée

Sur un verdict `defect` qui persiste après la correction automatique, `verify-blocked` propose
« Renvoyer à l'auteur » : le même auteur corrige avec les défauts observés et la raison saisie, puis
une nouvelle vérification est lancée. Le renvoi est borné à `core.MAX_VERIFY_SENDS` (2) ; au-delà,
seuls un « Re-vérifier » après un commit et « Abandonner » restent utiles.

« Re-vérifier » sur un défaut de code stable (ni `env` ni `interrupted`), au SHA de la preuve qui a
bloqué, ne relance ni gate ni vérificateur : le run repose la question en indiquant que rien n'a
changé (`core.reverifyRoute`). Un nouveau commit est alors nécessaire. Un `env` rétabli, un
`just verify` interrompu ou une preuve `incomplete` se rejouent sans commit.

## Vérification UI et passes Opus

`ticket-to-pr` choisit le rôle de vérification sur le diff livré et les cartes ciblées :

- `verify-ui` quand le diff touche un glob `shots.uiPaths` **ou** qu'une carte `docs/features/`
  touchée déclare une ligne « référence visuelle » (chemin versionné et viewport) ;
- `verify` inchangé dans tous les autres cas.

Le choix est pur (`core.verifyRole`) et vaut aussi hors Cage. Quand `verify-ui` a servi, son modèle
(résolu par `verify-ui`, repli `review`) est journalisé dans `modelByRole` avec les rôles du run et
nommé dans le corps de PR (`vérifié (verify-ui) par …`) ; `core.RUN_MODEL_ROLES` le porte pour la
rétro. Le brief exige une capture au viewport de la référence et une comparaison explicite, comme
pour toute référence visuelle ([models.md](models.md#rôle-verify-ui-optionnel)).

**Recouvrement `design-review` / `verify-ui` et borne des passes Opus.** Sur un ticket UI, les
deux rôles peuvent router vers Claude Opus : `design-review` relit les captures de la recette
`shots` dans la passe de design, `verify-ui` vérifie la preuve visuelle pendant `/verify`. Le
recouvrement est voulu mais borné :

- `verify-ui` **remplace** `verify` : il n'ajoute pas une seconde passe de vérification. Sans
  relance humaine, chaque phase de preuve (`proven`) enchaîne au plus 4 passes : la passe initiale,
  un correctif automatique sur défaut, puis un re-vérifier automatique sur preuve incomplète —
  `reverified` étant remis à zéro par le correctif, un second re-vérifier automatique reste possible
  après lui. La preuve initiale et la preuve finale (si le HEAD a changé après la review) portent
  chacune ce plafond, soit 8 passes automatiques au plus par ticket. Les relances humaines s'y
  ajoutent : « Renvoyer à l'auteur » (`core.MAX_VERIFY_SENDS` = 2 par phase) et « Re-vérifier »,
  sans plafond (un nouveau commit est requis sur défaut stable ; `env`, `interrupted` et
  `incomplete` se rejouent sans commit) ;
- `design-review` tourne au plus une fois par tour de review, plafonné à `MAX_REVIEW_ROUNDS` (3)
  tours, soit 3 passes au plus par run ;
- aucune boucle automatique ne relance l'un ou l'autre indéfiniment ; après un blocage ou une
  acceptation, seules les réponses humaines (`Renvoyer à l'auteur`, « Re-vérifier ») relancent
  `verify-ui`.

## Gate PR

`pr.gate` (contrat du Projet) décide qui valide l'ouverture. En `human`, `ticket-to-pr` pose
toujours la question « Ouvrir la PR ? », raisons comprises. En `auto`, il ne pose plus aucune
question (ADR 0020) : sans raison, la PR s'ouvre prête ; avec au moins une raison (rayon non `low`,
levée du guard, `/verify` corrigé, preuve `/verify` incomplète, blocker ouvert), elle s'ouvre
**en brouillon** et son corps commence par `## À regarder`, qui liste ces raisons. **Seul un
rayon `low` s'ouvre prête** ; toute
autre raison ouvre une PR en brouillon, et le merge reste humain.

Quand le rayon est `high`, un agent `blast-radius` frais tourne en lecture seule avant le gate (en
recevant le résumé et les noms d'artefacts `/verify` déjà produits sur ce commit) : il nomme le fait
unique qui rend le changement sûr, le classe de 1 à 5 et liste ce qui reste « Non prouvé » sous le
niveau 4. Son verdict figure dans la question du gate et alimente la section `## Risque & Preuves`
de la PR (un seul `Niveau de preuve` et un `Non prouvé` fusionné). Un rayon `low`, `medium` ou
`unknown` n'en lance pas.

Une PR qui porte une levée du guard contient `## Levée de guard` (fichiers protégés et origine,
repliée dans `<details>`) et le harness y pose le label `allow-guard-changes` (`core.openPullRequest`). GitHub la crée avec
`--draft`, GitLab avec le préfixe `Draft:` ; une PR/MR déjà ouverte est réutilisée et repasse en
brouillon au rejeu (`gh pr ready --undo`, titre `Draft:`).

Le pas-à-pas pour relire une PR en brouillon est dans le guide
[Relire une PR à regarder](../guides/relire-une-pr-a-regarder.md).

## Run qui n'aboutit pas

En `pr.gate: auto`, les quatre échecs qui posaient une question — `/verify` rouge après correction
de l'auteur, review encore bloquée après le dernier tour, `just check` rouge après les tentatives
`gate-fix`, mutation rouge après correction — ne posent plus de question (ADR 0020). Le workflow :

1. commite les changements non commités en `wip: sauvegarde du run <id> (échec : <raison>)`, pousse
   la branche `agent/*` même sans commit propre, et **n'ouvre aucune PR** ;
2. commente l'issue avec la raison, l'étape en échec, le résumé de preuve ou les blockers et le lien
   `compare/<base>...<branche>` (`core.compareUrl`, GitHub et GitLab), puis remplace
   `agent:in-progress` par `agent:failed` via `ticketPort.fail` — jamais `ready-for-agent` ;
3. rend `{ failed, branch, compare }` comme résultat du run (`t3 workflow show --json`).

`ticketPort.fail` suit chaque `tickets.kind` : commentaire et label `failed` (github), statut
`**Status:** failed` (files), recette `fail` optionnelle (recipe ; absente, l'échec est journalisé
seulement). En `pr.gate: human`, les quatre échecs posent toujours leur question et ne poussent rien :
le défaut du contrat reste la validation humaine avant tout effet externe.

Tout arrêt (`stop()`) d'un run qui n'ouvre pas de PR transitionne son ticket AVANT de s'arrêter
(#313, incident du 2026-12-10 : 15 tickets gardés en `agent:in-progress` sans run) :

- **panne de préflight/config** → `agent:failed` + commentaire (étape, raison) : `resolve` en
  échec (contrat `models.json` invalide, ~100 ms) via `core.failResolveTicket`, qui n'exige pas
  un resolve réussi ; guard obsolète ou échec levable persistant malgré la levée bornée ; commit
  de Cage importé différent de celui des gates ;
- **abandon qui attend une décision humaine** → `ready-for-human` + commentaire (étape, raison)
  via `core.transitionStoppedTicket` : gate abandonnée après corrections, levée du guard refusée,
  `/verify` abandonné, review non convergente non poursuivie, PR refusée au gate.

Un ticket ainsi transitionné n'est jamais remis en file (`ready-for-agent`) par le run : il faut
un geste humain pour le relancer. Les runs annulés côté T3 et les orphelins historiques
(`agent:in-progress` sans run) sont détectés et alertés au tick suivant (#315, voir
[Détection des orphelins](#détection-des-orphelins)) — alertés seulement, jamais relancés ni
libérés par le dispatch.

## Disjoncteur du dispatch

Avant chaque départ, le tick relit les runs récents du store T3 et le disjoncteur pur
(`dispatch.dispatchCircuitBreaker`) compte les runs terminés de chaque Projet. Deux runs consécutifs
du même Projet terminés `stopped` ou `failed` en moins de 60 s (`endedAt - startedAt`) coupent le
dispatch : la sentinelle locale est posée avec la raison (projet, runs, durées) et sa date, aucun
ticket n'est claimé ni démarré, et `notify` signale la pause tout de suite (raison, date,
`just dispatch-resume`, priorité haute). Une annulation humaine (`cancelled`), un run long ou un run
terminé normalement casse la séquence et ne déclenche rien. La pause n'est jamais levée
automatiquement : `just dispatch-resume` la lève et date la reprise, si bien que les morts
antérieures à la reprise ne recomptent pas. Preuves : `just check-core` (« dispatch :
circuit-breaker … »).

## Levée du guard

`ALLOW_GUARD_CHANGES=1` reste la levée **globale** d'un humain en local : elle efface tous les
constats soft du guard (le label CI `allow-guard-changes` garde ce sens). Le harness, lui, n'utilise
jamais ce mode : à chaque gate, il passe `ALLOW_GUARD_CHANGES=protected`, une levée **bornée aux
constats « fichier protégé »**. Un constat non protégé (assertion retirée, test supprimé,
suppression inline, ADR modifiée, terme du glossaire, script `package.json`…) reste rouge même après
une levée accordée plus tôt : un tour de `gate-fix`, `review-fix` ou `verify-fix` ne peut pas le
faire disparaître d'une PR.

En CI, deux labels portent la décision sur la PR/MR (#276) : `allow-protected-changes` pose la
levée bornée (`ALLOW_GUARD_CHANGES=protected`) — la voie par défaut quand seuls des fichiers
protégés changent — et `allow-guard-changes` la levée complète (`=1`). Si les deux labels sont
présents, `1` l'emporte. Les workflows du kit (`.github/workflows/pr-meta.yml`, templates GitHub
et GitLab) appliquent cette priorité, y compris en file de merge où les labels de la PR sont
relus. Un bump pur de SHA épinglé dans `.github/workflows/*` (chaque ligne modifiée est le SHA de
la même action, commentaire de version optionnel) n'est pas un constat et ne demande aucun label ;
`.github/dependabot.yml` est, lui, un fichier protégé comme la CI.

La liste des fichiers levés est **recalculée à chaque gate sur le diff courant**. Un fichier
protégé nouveau apparu après une levée accordée au gate rouvre la question en `pr.gate: human` (elle
le nomme) ; en `auto`, il est ajouté sans question et apparaît dans `## Levée de guard`. Un label
d'issue ou une rétro valent décision prise avant le run : les fichiers protégés nouveaux y sont
couverts sans question, et listés.

Quatre entrées portent la levée, selon le moment où la décision tombe :

1. **Rétro** : `weekly-retro` calcule la levée (`core.needsGuardOverride`) quand une décision
   appliquée touche `lint` ou `guard`, et la transmet au run (`allowGuardChanges: true`). La
   validation humaine est le choix « Tout appliquer » / « Sélection » de la rétro.
2. **Label d'issue** : `dispatch` lit les labels du ticket et démarre `ticket-to-pr` avec
   `allowGuardChanges: true` quand le label vaut `tickets.labels.allowGuardChanges` de `harness.json`
   (défaut `allow-guard-changes`). Sans ce label, la levée n'est jamais transmise.

   ```bash
   gh issue edit <N> --add-label allow-guard-changes   # avant le démarrage du run
   ```

   Le label est lu au moment du dispatch. L'ajouter après le démarrage ne change pas le run en
   cours (`agent:in-progress` est déjà posé) : c'est le chemin 3 ou 4 qui s'applique alors.
3. **Réponse à `gate-blocked` en `pr.gate: human`** : quand `just check` est vert et que le guard ne
   refuse que des fichiers protégés (échec « soft »), `ticket-to-pr` saute `gate-fix` — aucun agent
   ne peut corriger un fichier qu'on lui demande justement de modifier — et pose directement la
   question « `<projet> : levée du guard manquante (<fichiers>)` » avec le choix « Lever le guard ».
   La levée vaut pour la suite du run : les gates suivants (corrections de review, re-verify,
   `just mutate`) tournent avec `ALLOW_GUARD_CHANGES=protected`, et la PR la mentionne
   (`prGateReasons`, `prBody`). Un fichier protégé nouveau apparu plus tard rouvre la question
   (`gate-lift/...`) et doit être accepté nommément. Aucun choix « Re-tester » n'est proposé :
   relancer la même gate sans la variable ne peut pas aboutir. Refuser la levée arrête le run
   (`gate <étape> : levée du guard refusée`).
4. **Échec soft en `pr.gate: auto`** : le contrat vaut délégation écrite (ADR 0020). `ticket-to-pr`
   saute `gate-fix` et la question : il relance la gate avec `ALLOW_GUARD_CHANGES=protected`, ouvre
   une PR en brouillon (`## Levée de guard` avec la liste des fichiers du dernier gate) et y pose le
   label `allow-guard-changes`. Un fichier protégé nouveau y est ajouté sans question.

Un échec des règles 1-2 du guard (test désactivé, config lint/types sans opt-out) n'est jamais
levable : il reste à corriger par l'auteur. De même, un `just check` rouge ou un arbre non propre
n'est jamais « soft » : `runGate` efface cette classification tant que ces constats existent.

Un guard de projet antérieur à `protected` (copie du template non mise à jour) est détecté quand un
échec soft persiste malgré la levée : le run s'arrête avec « mettre à jour scripts/agent-guard.sh
depuis le template », sans rejouer la question ni ouvrir de PR. Il ne retombe jamais sur `=1`, qui
lèverait aussi les constats non protégés.

Le pas-à-pas pour appliquer la levée à une PR est dans le guide
[Lever le guard sur une PR de harnais](../guides/lever-le-guard-sur-une-pr-de-harnais.md).

### Preuves mécaniques des chemins

| Chemin | Test de `tests/core.test.ts` |
| :--- | :--- |
| Rétro | `core.needsGuardOverride` — « rétro : faits de la forge + findings de la semaine… » |
| Label d'issue | `startTicketRun(..., true)` transmet `allowGuardChanges`, `listReady` conserve les labels — « dispatch : comptage des PR agent et runs T3, démarrage idempotent » et « tickets github : commandes construites… » |
| `gate-blocked` soft (`human`) | `runGate` rend `soft` sur un vrai dépôt ; `prGateDecision` demande — « worktree + gate + restauration + preuve… », « guard soft : … », « gate PR : … » |
| Levée soft (`auto`) | `core.autoLiftsSoftGuard` et `softGuardFailure` (échec dur jamais levé) ; `prBody` rend `## Levée de guard` — « gate PR auto : un échec soft… », « prBody : brouillon… » |
| Levée bornée | `runGate(..., true)` passe `ALLOW_GUARD_CHANGES=protected` ; `liftedGuardFindings` et `guardLiftCheck` — « levée bornée : seuls les fichiers protégés… », « levée bornée : un fichier protégé nouveau… », « levée bornée : le gate suivant refuse une assertion retirée… », « levée bornée : un guard de projet qui ne la comprend pas est signalé explicitement » ; le schéma T3 du `Gate` conserve `lifted` et `outdatedGuard` — « schéma T3 : un Gate décodé conserve lifted et outdatedGuard » |
| Liste recalculée dans la PR | `runGate` rend `lifted` sur le diff courant ; `prBody` liste le dernier gate — « levée bornée : le gate suivant refuse une assertion retirée et la liste suit le diff courant » |
| PR en brouillon | `core.prGateDecision` distingue question, prête et brouillon ; `openPullRequest` envoie `--draft` / `Draft:` et pose le label — « gate PR en auto… », « forge GitHub : PR en brouillon… », « GitLab : faits de rétro… » |
| Run en échec en auto | `core.saveRunFailure` commite et pousse, `compareUrl` couvre GitHub et GitLab, `failureNote` porte raison/étape/détail/lien ; `ticketPort.fail` est testé par kind et `autoFailsRun` garde `human` inchangé — « run en échec : … », « tickets … : fail … », « échec de run : auto sauvegarde… » |

## Quota épuisé

Sur `usage_limit`, le rôle bascule sur son premier fallback disponible, sans changer de run ni de
place du pool. Classification, compartiments, refroidissement et reprise :
[models.md §Fallback à l'exécution](models.md#fallback-à-lexécution).

## Notifications (ntfy)

À chaque tick, que les projets soient dus ou non, et même quand le dispatch est en pause, le
`dispatch` signale sur ntfy ce qui attend un humain — le dispatch ne merge, ne ferme et ne relance
jamais rien, l'humain agit. Décision pure dans `harness/notify.ts` (testée dans `tests/core.test.ts`
sur des faux états), envoi dans l'adapter `.t3/workflows/dispatch.ts` (step `notify`,
`dispatch@20`).

Ce qui notifie (une clé de dédoublonnage par parenthèse, enregistrée après un envoi réussi) :

- PR `agent/` ouverte (`PR, SHA de tête`) : numéro, titre, brouillon ou prête, raisons de
  `## À regarder` et tickets prêts retenus par le WIP. Tant que le WIP est plein et retient au
  moins un ticket prêt, rappel au plus toutes les 24 h par PR.
- PR ouverte qui ferme une issue sans label `agent:*` (`projet, PR, tête, date` = `updatedAt`) :
  elle reste invisible aux suivis automatiques (`rework`, `refresh`, `after-merge`). Alerte seule,
  jamais de mutation : le corps nomme l'issue et `just pr-link <pr>` ; une PR déjà rattachée
  (`linked:<PR>`) ou dont toutes les issues portent un label `agent:*` n'alerte pas.
- Pause du dispatch posée depuis plus de 30 min (`raison, date de pose`) : raison, date et
  `just dispatch-resume`. La pause posée par le disjoncteur est signalée **tout de suite** sans
  attendre ces 30 min. Une pause sans date lisible est signalée tout de suite (fermé par défaut) ;
  une nouvelle pose a sa propre clé. Les autres notifications continuent pendant la pause, et
  aucun run ne démarre.
- Ticket en cours sans run depuis ≥10 min (`projet, référence, date de pose`) : ticket, projet
  et date de pose, priorité haute. Une date de pose illisible est signalée tout de suite (clé
  `sans-date`, fermé par défaut) ; un run non terminé pour la référence (file, pause ou attente
  d'une question) couvre le ticket. Alertes seulement : le dispatch ne relance ni ne libère rien
  (voir [Détection des orphelins](#détection-des-orphelins)).
- Issue ouverte qui attend un humain (`projet, issue, état, date de pose`), priorité haute et
  lien vers l'issue : `agent:failed` (échec d'un run) et `ready-for-human` (escalade d'un suivi
  ou arrêt sur décision humaine). Chaque label a son état et donc sa clé ; la date de dernière
  pose du label fait partie de la clé, si bien qu'une issue qui repasse par la file puis ré-échoue
  re-notifie. Alerte seule : le dispatch ne remet jamais le ticket en file.
- Tick `dispatch` en erreur (`projet, raison`) : les échecs du rapport du tick qui vient de
  tourner (`report[*].failed` par projet — contrat `models.json` invalide relu en tête du step
  `dispatch`, auquel cas aucun ticket n'est claimé ce tick-là, `harness.json` invalide, erreur de
  lecture…) : projet, raison et messages d'échec. Une alerte par (projet, raison) au journal :
  les ticks suivants en erreur sur le même couple n'alertent plus (#314).
- Run en pause (`run, étape`, la dernière étape en échec seulement) : run, étape, `detail` et
  `t3 workflow resume <run>` ou `t3 workflow cancel <run>`. Répétée au plus toutes les 24 h
  (même clé) tant que le run reste `paused` — un run en pause occupe une place du WIP/pool
  jusqu'à sa reprise ou son annulation.
- Exception automatique (`dispatch@14`, avant tout comptage du tick) : un run de suivi
  `refresh`/`rework` resté `paused` sur une étape en échec pendant que sa PR est confirmée
  `MERGED`/`CLOSED` par la forge est **annulé par le reaper** (grâce de 15 min, au plus 3 par tick,
  décision pure `followups.planReapFollowups`) — sans cela il tiendrait une place du pool/WIP
  indéfiniment (incident du 2026-12-12 : refresh figé 64 h sur une branche supprimée après merge).
  Le rapport du tick le journalise sous l'entrée `reaper` (`started` = annulations, `failed` =
  échecs du reaper, qui n'arrêtent jamais le tick). Les runs `ticket-to-pr` en pause (ex.
  `quota-wait`) ne sont jamais reapés ; un état de PR illisible garde le run.
- Question ouverte depuis plus de 2 h (`run, question`, date de création de la question ou
  `updatedAt` du run) : titre et `t3 workflow signal --run … --wait …` ou `cancel`.
- Étape `running` sans activité depuis plus de 2 h (`run, étape`, `ask` et `queue` exclus) :
  `t3 workflow show <run> --json`.
- Run non terminé dont `workflow@version` n'est plus dans `versions.json` (`run`, une fois) :
  version et `just drain-workflows`, réponse à la question ou `t3 workflow cancel`.

Rien à signaler : aucune notification. Deux ticks sur le même état n'envoient rien de plus au
second (journal local des clés envoyées, hors dépôt, à côté de l'état du dispatch :
`~/.local/state/home-repo/dispatch/notify.json` ; le rappel PR 24 h y compare les dates).

Priorités ntfy (canaux Android distincts possibles côté téléphone) : `4` pour ce qui bloque un
humain (pause du dispatch, ticket orphelin, tick dispatch en erreur, run en pause, question,
étape figée, issue `agent:failed` ou `ready-for-human`), `5` pour un run sur une
version sortante (infrastructure, à drainer), défaut pour une PR à merger, `2` pour l'info
d'après-merge et le digest matinal. Aucun bouton de mutation depuis la notification : seul le lien
(`Click`) mène à la PR ou au run, où l'humain décide avec le contexte.

Configuration : poser le sujet et le jeton d'accès dans `~/.t3/service.env`, puis redémarrer T3
pour qu'il le charge :

```bash
NTFY_TOPIC_URL=https://ntfy.exemple/…
NTFY_ACCESS_TOKEN=tk_…
```

L'adapter POSTe le corps sur cette URL (en-têtes `Title`, encodé RFC 2047 s'il n'est pas ASCII,
`Click` quand le sujet porte une URL, `Tags`, `Priority` quand la décision en pose une). Le jeton
part en `Authorization: Bearer …` des deux côtés (`dispatch` et `after-merge`) : il est **requis**
quand le serveur ntfy est fermé par défaut (`auth-default-access: deny-all`), et optionnel
seulement pour un serveur sans auth. Le téléphone a son propre jeton en lecture seule, saisi dans
l'app Android, jamais celui du harness.

`NTFY_TOPIC_URL` absente : chaque notification apparaît une fois dans le rapport du tick, sans
erreur, et sa clé est enregistrée comme livrée. Un échec d'envoi (dont un 401/403 faute de jeton
valide en `deny-all`) n'échoue jamais le dispatch : la clé n'est pas enregistrée, le tick suivant
réessaie. Le sujet et le jeton sont des secrets : jamais dans le dépôt, un test ou un message ;
`NTFY_ACCESS_TOKEN` ne vit que dans `~/.t3/service.env`.

### Détection des orphelins

Un ticket `agent:in-progress` sans run est invisible : `listReady` l'écarte et le WIP ne compte
que les runs actifs — l'incident du 2026-12-10 a laissé 15 tickets ainsi (#315). Le tick lit
maintenant les deux faces de l'état :

- **références réellement prises en charge** : `state.running` du plan de dispatch reçoit les
  références des runs `ticket-to-pr` non terminés du Projet (`running`, `paused`, `waiting` —
  file et attente humaine comprises), lues par l'adapter (`t3cli.activeTicketRefs` : titre en
  file, sujet d'issue, étape `resolve.ticketFile`) au lieu d'un tableau vide en dur. Le plan ne
  relance jamais un ticket déjà en cours. Une référence illisible est omise, jamais inventée.
- **tickets en cours sur la forge** : `ticketPort.listInProgress` (`files` : statut en cours daté
  par l'écriture qui le pose ; `github` : dernière pose du label en timeline, sinon `updatedAt`).
  `recipe` n'expose pas cette lecture : la détection n'y est pas alimentée plutôt que devinée.

La décision reste pure (`harness/notify.ts`) : sans run non terminé pour la référence depuis
≥10 min (date de pose inconnue = tout de suite), une alerte ntfy part une fois par
`(projet, référence, date de pose)`. Le dispatch ne relance ni ne libère jamais un orphelin de
lui-même : l'humain vérifie les runs, puis relance ou libère le ticket à la main.

Preuves : `tests/core.test.ts` (`notify : ticket en cours sans run…`,
`dispatch : les refs des runs ticket-to-pr non terminés…`,
`tickets : listInProgress expose les tickets en cours…`) et
[carte](../features/orphans.md).

## Tâches de suivi : `rework`, `refresh` et `after-merge`

Un run n'attend jamais un humain (ADR 0025). Avant de démarrer un nouveau ticket, le tick de
`dispatch` relit la forge : issues qui portent `agent:pr-open`, PR rattachées, tête, mergeabilité,
checks requis et retard sur la base (compare `<branche de base>...<tête>`). Il démarre au plus une
tâche courte par état, sous une clé idempotente, puis laisse le tick suivant relire l'état. Aucune
des trois ne merge, n'active l'auto-merge ni ne ferme une PR.

`rework` (check requis en échec sur la tête) :

- Clé `(PR, SHA de tête, check)`, un seul run par clé et un seul rework à la fois par PR. Dans le
  WIP du Projet, il passe avant un nouveau `ticket-to-pr` (finir une PR avant d'en ouvrir une autre).
- Le run corrige seulement cet échec, repasse `just guard && just check` puis `just verify` machine,
  et pousse un commit normal. Il ne rebase jamais, ne change jamais la base et ne force-pushe jamais.
- Projet `sandbox.required: true` : agent, gate et `just verify` tournent dans une Cage partie de la
  tête de la PR. L'hôte joint au brief la fin du journal du check (GitHub Actions seulement), importe
  le bundle et pousse exactement le commit de la gate. Aucun commit de l'agent → `ready-for-human`.
- Un conflit avec la base n'est pas résolu : commentaire qui nomme la branche à rebaser, puis
  `ready-for-human`.
- Au 3e échec du même check (deux tentatives automatiques déjà faites), aucun run : label
  `ready-for-human` et commentaire qui nomme le check et les deux essais (SHA de tête de chacun).
- Une gate ou un `/verify` rouge après la correction escalade aussi à `ready-for-human`, sans push.

`refresh` (branche en retard sur sa base, aucun check requis en échec — ADR 0029 amendée par
[ADR 0036](../adr/0036-refresh-paresseux-candidat-unique.md)) :

- Refresh paresseux : au plus **un** candidat par tick et par Projet. Le candidat est une PR
  `agent:pr-open` ouverte en retard (`behindBy > 0`), sans conflit, sans check requis en échec,
  sans refresh ni rework actif sur elle. Priorité au label humain `merge-next` (plusieurs PR
  labelées → la plus ancienne, plus petit numéro), sinon à la plus ancienne PR prête (non
  brouillon) ; un brouillon n'est candidat que s'il porte `merge-next`. Un état illisible
  (brouillon, labels, mergeabilité, retard ou pointe de base inconnus, checks illisibles) ne
  déclenche aucun refresh. Les autres PR en retard restent en retard jusqu'à leur tour ; une PR
  sans place au pool attend le tick suivant. Le label `merge-next` est posé et retiré à la main
  par l'humain.
- Clé `(PR, SHA de tête, SHA de pointe de base)`, un seul run par clé et un seul refresh à la fois
  par PR ; un rework actif bloque aussi le refresh. Dans le WIP du Projet, il passe avant un
  nouveau `ticket-to-pr` comme le rework. Un check rouge reste prioritaire : le rework change la
  tête, le refresh repartira au tick suivant si le retard persiste ; `after-merge`, `rework` et
  conflit gardent leur ordre.
- Sans agent : le run fusionne mécaniquement la base courante dans la branche
  (`core.mergeBase`, `git merge --no-edit`) et pousse le commit de merge en fast-forward, avec les
  credentials locaux du harness — la CI de la PR repart donc sur la tête à jour. Il tourne sur
  l'hôte même pour un Projet `sandbox.required: true` : git seul, hooks neutralisés, aucun code du
  Projet exécuté.
- Un conflit avorte la fusion (arbre propre, tête inchangée) et escalade par le commentaire de
  conflit existant : rebase manuel, jamais de résolution automatique ni de force-push.

`after-merge` (PR mergée d'une issue `agent:pr-open`) :

- Ferme l'issue si elle est encore ouverte, retire `agent:pr-open`, journalise le merge et notifie
  « mergé, prochain ticket prêt : #N » ou « mergé, rien de prêt ». Le retrait du label rend la tâche
  idempotente : le tick suivant ne la revoit plus.
- Suit aussi une issue escaladée (`ready-for-human` à la place de `agent:pr-open`) dès que le merge
  humain l'a fermée, et retire ce label.
- Run manqué : label encore présent une heure après le merge et issue fermée → un seul rejeu.
  Rattrapage borné à 14 jours ; au-delà de 24 h, journal seul, sans notification.
- Tourne sur l'hôte même pour un Projet `sandbox.required: true` : aucun agent, aucun code du Projet.
- La notification part sur ntfy quand l'hôte fournit l'URL du sujet (`NTFY_TOPIC_URL` ou `NTFY_URL`
  dans `~/.t3/service.env`, ou l'environnement du serveur) ; sinon elle ne part que dans le journal
  local (`~/.local/state/home-repo/followups/merges.jsonl`).

### Frontière PR interactive et `just pr-link`

La boucle automatique ne suit que les issues qui portent `agent:pr-open`. Une PR ouverte dans un
thread interactif (`gh pr create`, branche `feat/*` ou `docs/*`) n'entre pas dans le chemin de
scan : `agent:pr-open` est un **consentement explicite** (il arme `rework` en `full-access`), jamais
inféré d'un `Closes #N`. Le geste explicite est `just pr-link <pr>` :

- vérifie PR `OPEN`, même dépôt, `!isCrossRepository`, auteur `OWNER`/`MEMBER`/`COLLABORATOR` ;
- résout l'issue depuis le corps et `closingIssuesReferences` (jamais les commentaires) et exige
  **une** issue ouverte du même dépôt (`--issue #N` pour forcer) ;
- appelle `ticketPort.linkPr` (`+agent:pr-open`, `-agent:in-progress`, `-ready-for-agent`) ;
  **idempotent** : label déjà présent ou clé locale `linked:<PR>` → aucune écriture, aucun second
  commentaire ;
- code non nul et message explicite sur fork, PR fermée ou mergée, 0 ou plusieurs issues, issue
  fermée ou auteur hors allowlist.

La clé `linked:<PR>` est ajoutée dans `handled` de `followups/<projet>.json` au premier
rattachement (run ou `pr-link`) : elle empêche de re-poser le label après un retrait humain ou une
escalade `ready-for-human`, sans combattre le geste humain. **Détachement** : retirer
`agent:pr-open` de l'issue ; pour réarmer, reposer le label à la main ou retirer `linked:<PR>` de
l'état local puis relancer `just pr-link <pr>`.

Le tick signale sans jamais modifier toute PR ouverte qui ferme une issue sans label `agent:*`
(dédoublonné par `(PR, tête, date)`, cf. [Notifications](#notifications-ntfy)) : l'alerte nomme
`just pr-link <pr>`, aucun rattachement n'est automatique. Un échec de `link-ticket` dans
`ticket-to-pr` (après un retry court) n'échoue pas le run (`ticketLinked: false`) : alerte
best-effort sur ntfy et journal local `~/.local/state/home-repo/followups/links.jsonl` (même schéma
que `merges.jsonl`), avec l'URL de la PR et `just pr-link <pr>`.

Après un redémarrage de T3, rien n'est à reprendre : le tick suivant relit l'état et les clés déjà
traitées. Deux ticks sur le même état ne lancent qu'un run. Preuves : `tests/core.test.ts`
(`followups : …`, `pr-link : …`, `rework : worktree …`, `refresh : mergeBase …`) et
[docs/features/followups.md](../features/followups.md).

## Tâche ratchet quotidienne

Le ratchet fait descendre la dette enregistrée (ADR 0004, 0006) une entrée par jour : un run résorbe
une ligne d'une baseline déclarée (`ratchet.files` de `harness.json`, format `fichier,règle,compte`
de `ratchet.sh debt`), corrige le fichier jusqu'à ce que la règle passe, abaisse la baseline
(`just debt-update`), repasse gate et `/verify` machine, puis ouvre une petite PR. Décision pure
dans `harness/ratchet.ts`, run dans `.t3/workflows/ratchet.ts` (`ratchet@1`, `dispatch@11`) ;
[carte](../features/ratchet.md).

Les cinq questions d'ADR 0025, dans son ordre :

1. **Déclencheur** : l'horloge du tick de `dispatch`, pour un Projet qui a opté (`ratchet.files`
   présent). Le plan du tick exige : dette non vide dans les baselines déclarées, jour UTC
   différent du dernier lancement (mémoire locale `ratchet/<projet>.json`), aucun run ratchet
   actif, une place libre après les suivis (le ratchet passe avant un nouveau `ticket-to-pr`, un
   `rework` en attente passe avant lui). Liste vide → aucun run, jour non consommé.
2. **Ce qu'elle lit et écrit** : elle lit les baselines du checkout du Projet et les PR `agent/`
   ouvertes (leur marqueur `ratchet-entry: <baseline>:<fichier>:<règle>` en tête de corps) ; elle
   écrit le jour du lancement dans l'état local, une branche `agent/ratchet-…`, le commit de
   l'agent (correction + baseline abaissée) et la PR. Aucune issue n'est lue ni étiquetée : la PR
   ratchet n'a pas de ticket, donc ni `rework`/`refresh`/`after-merge` ne la suit — l'humain la
   relit et la merge comme toute PR.
3. **Ce qu'elle déclenche ensuite** : rien enchaîné. La PR ouverte se relit au tick suivant par son
   marqueur (l'entrée est ignorée tant qu'elle est ouverte) ; mergée, l'entrée a disparu de la
   baseline de la base et le lendemain prend l'entrée suivante ; fermée sans merge, elle redevient
   disponible le lendemain.
4. **Où l'humain reprend la main** : au merge (toujours — le run n'active pas l'auto-merge et ne
   ferme rien). La PR s'ouvre sans question (un run n'attend jamais un humain) : brouillon avec
   `## À regarder` si le rayon d'impact n'est pas `low`, prête sinon (sémantique ADR 0020). Gate
   rouge après correction, `/verify` machine rouge ou entrée toujours dans la baseline après le
   fix (`debt-after`, vérifié mécaniquement par le run) : arrêt sans PR, visible dans le run. Un
   Projet `sandbox.required: true` refuse le ratchet (pas de Cage pour cette tâche courte) : le tick le journalise en `skipped`, sans consommer le jour.
5. **Ce qui empêche deux runs de faire le même travail** : clé T3 `ratchet:<jour>:<entrée>`
   (idempotente), mémoire locale du dernier jour lancé (un run par jour et par Projet, même si la
   PR est mergée dans la journée), runs ratchet actifs lus par l'adapter, et le marqueur de corps
   de PR : une entrée déjà en PR est ignorée et l'entrée suivante est prise — jamais deux PR
   ratchet ouvertes sur la même entrée.

| Critère | Preuve |
| :--- | :--- |
| Dette non vide → un run par jour ; même jour → rien ; lendemain → repart | `ratchet : dette non vide → un run par jour…` dans `tests/core.test.ts` |
| Dette vide → aucun run, jour non consommé | `ratchet : dette vide → aucun run (AC-2)` |
| Entrée déjà en PR → ignorée, suivante prise ; toutes en PR → aucun run | `ratchet : entrée déjà en PR → ignorée… (AC-3)` |
| Désactivé / sandbox / actif / sans place → aucun run | `ratchet : désactivé, sandboxé, run actif ou sans place…` ; tick : `ratchet : dans le tick du projet…` |
| Opt-in et baselines au contrat | `capacités : une recette incomplète ou un dispatch invalide…` (`ratchet.files`, fichier absent refusé) |
| Versions `ratchet@1`, `dispatch@11` | `just check-workflows` |

## Visibilité : Glance (`just status`, page HTML et digest matinal)

Le tick `dispatch` écrit à chaque passage, même en pause, un snapshot JSON atomique dans
`~/.local/state/home-repo/status.json` (`core.writeStatusSnapshot`, temporaire + `rename`) avec
`generatedAt`. La projection est pure (`harness/glance.ts`, `projectGlance`) : elle ordonne
**l'action humaine d'abord** (questions ouvertes, PR en attente avec leurs raisons, runs en
pause/échoués, `ready-for-human`, `agent:failed`), puis les **runs mourants** (étape sans activité
depuis plus de 2 h), l'**état du dispatch** (pause, raison, âge, fraîcheur du dernier tick) et la
**file par projet** (WIP utilisé/max, prêts débloqués vs bloqués). Aucun nouvel état éditable, aucune
mutation : le snapshot ne fait que projeter l'état déjà observé par le tick.

- `just status` affiche le Glance en texte ; `just status --json` rend le snapshot tel quel. Un
  snapshot absent, illisible ou vieux de plus de 5 min est annoncé par un bandeau en tête (et sur
  `stderr` pour `--json`) au lieu de prétendre un état frais.
- `just status-page <fichier>` écrit une page HTML statique d'un seul fichier (zéro framework, zéro
  script) avec bandeau de fraîcheur et liens profonds vers les PR GitHub et les runs T3
  (`GLANCE_T3_URL` ou `--t3-url`, défaut `https://t3.fabertools.app`). Un timer indépendant de T3 la
  régénère au plus toutes les 5 min ; Traefik la sert en `tailscale-only` sur son sous-domaine dédié
  (infra du Home, après merge).
- Le **digest matinal** (`glance.morningDigest`) envoie au plus une notification `Priority: low` (2)
  par matin (fenêtre locale [07:00, 10:00), clé `digest:morning:<AAAA-MM-JJ>` dans le journal
  `notify.json`) s'il reste une action humaine, un run mourant ou des runs actifs ; rien quand tout
  est calme. Le dispatch ne merge, ne ferme, ne relance ni ne libère rien.

Preuves : `tests/core.test.ts` (`glance : …`, `status : …`, `status-page : …`,
`dispatch : chaque tick écrit status.json…`) et [carte](../features/glance.md).

## Labels du cycle de vie

- `ready-for-agent` : ticket prêt à dispatcher.
- `agent:in-progress` : run en cours (posé par le `claim` du tracker).
- `agent:pr-open` : PR ouverte (`core.linkTicketPr` ou geste explicite `just pr-link <pr>`). Son retrait détache la PR de la boucle automatique ; la clé locale `linked:<PR>` évite que `pr-link` le repose après un retrait humain ou une escalade.
- `agent:failed` : run en échec en `pr.gate: auto`, ou arrêté sur une panne avant la PR
  (`resolve` en échec, guard obsolète, commit de Cage incohérent) — voir
  [Run qui n'aboutit pas](#run-qui-naboutit-pas).
- `ready-for-human` : une tâche de suivi escalade (3e échec d'un check, conflit avec la base, gate
  ou `/verify` rouge après correction) ; `agent:pr-open` est retiré pour ne pas boucler. Un run
  `ticket-to-pr` abandonné sur une décision humaine (gate, PR refusée, review non convergente)
  passe aussi son ticket en `ready-for-human` avant de s'arrêter (#313).
- `merge-next` : label humain posé sur la PR pour désigner la prochaine PR à rafraîchir en priorité
  (plusieurs labelées → la plus ancienne) ; jamais posé ni retiré par le harness (ADR 0036).
- `allow-guard-changes` : levée humaine complète du guard (`ALLOW_GUARD_CHANGES=1`), lue au dispatch sur l'issue et par la CI sur la PR/MR (voir [Levée du guard](#levée-du-guard)).
- `allow-protected-changes` : levée bornée du guard (`ALLOW_GUARD_CHANGES=protected`, fichiers protégés seuls), lue par la CI sur la PR/MR ; si `allow-guard-changes` est aussi présent, la levée complète l'emporte.

`listReady` écarte `agent:in-progress`, `agent:pr-open` et `agent:failed` : une PR ouverte ne se
relance pas, même si l'issue a gardé `ready-for-agent` (run lancé sans `claim`).

Remise en file : le ticket repart quand son label d'état est retiré (`agent:failed` d'un run échoué,
`agent:pr-open` d'une PR fermée sans suite) et `ready-for-agent` reposé ; dans un dépôt en
`tickets.kind: "files"`, c'est `**Status:** ready-for-agent` et la ligne `**PR:**` retirée ou vidée
(les valeurs `None`, `aucun`/`aucune`, `—`, `-` ou vide sont ignorées). Le pas-à-pas d'un run échoué
est dans le guide [Reprendre un run échoué](../guides/reprendre-un-run-echoue.md). Un échec de run
laisse `**Status:** failed` ; le harness ne remet jamais le ticket prêt de lui-même. Une recette
`tickets.kind: "recipe"` peut fournir la commande optionnelle `fail` (clé `"fail"` sous `tickets`,
raison dans `{reasonFile}`) ; absente, l'échec est seulement journalisé, jamais inventé.
