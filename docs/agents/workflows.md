# Workflows T3 : versionnage et redémarrage

## Pourquoi

T3 enregistre chaque workflow sous `name@version` (`engine_tag`). Sans bump, deux contrats
différents portent le même tag : les runs et les journaux ne permettent plus de dire quel schéma a
tourné.

Deux dérives silencieuses ont coûté des runs le 2026-12-02 :

- **Un schéma faux mais valide** : `Schema.Literal("low", "medium", "high", "unknown")` ne garde que
  `"low"` sous Effect v4. Le step `blast-radius` exigeait donc `"low"` pour tout run, et échouait
  après `implement`, `verify` et deux `review`, juste avant le gate
  ([#78](https://github.com/Aubi0ne/agent-kit/pull/78), corrigé par `Schema.Literals([...])` + un
  contrôle statique).
- **Une définition modifiée restée taguée `ticket-to-pr@1`** ([#77](https://github.com/Aubi0ne/agent-kit/issues/77)) :
  le tag ne distinguait plus l'ancien contrat du nouveau.

D'où la règle : un changement de contrat se date par un bump, et son empreinte est vérifiée avant le
merge. Le résultat d'un run (`engine_tag`, `blast-radius`) redevient interprétable.

## Règle

Toute modification d'un fichier `.t3/workflows/*.ts` (schéma, payload, ordre des steps, options,
même une correction de logique) exige, **dans le même commit** :

1. `version` +1 dans l'option de `workflow(...)`.
2. La mise à jour de `.t3/workflows/versions.json` : `{ "<name>": { "version": N, "sha256": "<empreinte>" } }`.
3. Après merge, un redémarrage du serveur T3 **avant** le premier run (voir plus bas).

L'empreinte est un SHA-256 du fichier **sans ses lignes de commentaire** : un commentaire seul ne
force pas de bump, tout changement de contrat si.

## Mode Cage (`sandbox.required`)

Un Projet qui déclare `"sandbox": { "required": true, "network": "allowlist" }` ne fait plus tourner
son code sur l'hôte : `ticket-to-pr` prépare un clone jetable de l'Exécuteur, puis délègue
`implement`, `gate`, `gate-fix`, `mutate`, `verify`, `review`, `blast-radius` et les corrections au
contrat JSON (`docs/agents/executors.md`). `harness/cage.ts` porte la séquence et les verdicts,
l'adapter ne lance que `runner.mjs`. Le gate reçoit le **SHA de base figé** ; le risque d'un
`pr.gate: auto` est recalculé sur l'hôte, après import du bundle, par le `scripts/risk.mjs` du
commit de base.

Aucune cage ne survit à un `ask` : le `sessionId` et le clone sont journalisés avant la question,
puis une nouvelle cage reprend la session. Un succès supprime le clone (`finish`), les preuves
restent ; un échec en `auto` récolte le bundle avant de pousser le ref importé et de signaler
l'issue.

`just verify` est la preuve de la Cage (`just check` + guard, sans Docker). Les contrôles Docker du
kit (`check-cage`, `check-executor`) sont des contrôles d'hôte, lancés par `just verify-host` : ils
ne tournent jamais dans une Cage et ne se sautent selon aucune variable d'environnement. Sur les
objets venus de la Cage, l'hôte neutralise les hooks Git (`core.hooksPath=/dev/null`) : un hook du
worktree de l'agent ne s'exécute pas.

Le chemin hors Cage ne change pas. Le préflight refuse un run `sandbox.required` sans runner,
Sandcastle installé et configuration d'hôte (`AGENT_KIT_SANDBOX_IMAGE`, `AGENT_KIT_SANDBOX_AUTH`,
`AGENT_KIT_SANDBOX_POLICY`) — fail-closed avant tout clone. Un changement de ce chemin modifie
`.t3/workflows/ticket-to-pr.ts` **et** `harness/cage.ts` : bump de version, empreinte, redémarrage de
T3 après merge.

## Source : un snapshot immuable du commit mergé

`just sync-workflows` extrait le commit mergé (`git archive HEAD` : `.t3/`, `harness/`, `standards/`
lu via `KIT_ROOT` par les briefs, et tout ce qu'ils importent) dans
`~/.t3/workflow-releases/<sha>/`, puis lie `~/.t3/workflows/*.ts` aux fichiers de ce snapshot. T3 ne
lit donc jamais le checkout : un commit ou un `git pull` sur `main` après la synchro ne change pas la
cible servie.

Pour que le harnais de prod n'exécute que du code mergé, la recette refuse aussi :

- un worktree lié (`git rev-parse --git-dir` ≠ `git rev-parse --git-common-dir`) ou un chemin sous
  `.worktrees/` : relancer depuis le checkout principal, jamais depuis le worktree d'un ticket ;
- un `HEAD` différent de `origin/<branche par défaut>` après `git fetch` (l'écart est affiché).

`SYNC_WORKFLOWS_ALLOW_UNMERGED=1` ne lève que le second refus, jamais celui d'un worktree de ticket.

### Garde-fou anti-runs-orphelins

Avant toute bascule, la recette lit les runs non terminés (`running`, `paused`, `waiting`) et leur
`workflow@version` — via `.t3/workflows/lib/t3-cli.ts`, seul module qui parle à T3 (ADR 0001). Si un
run dépend d'une `workflow@version` absente du nouveau `versions.json` (version bumpée ou workflow
supprimé), elle sort en code 1 **sans toucher aux liens** et liste, pour chaque run bloquant :
`runId`, statut (`actif`, ou `ask` quand `t3 workflow questions --json` montre une question ouverte)
et les sorties (`just drain-workflows`, réponse à la question, `t3 workflow cancel <id>`). Un run
d'une version conservée continue sur le nouveau snapshot : son contrat, lui, ne change pas.

Seuls le snapshot courant et le précédent restent dans `~/.t3/workflow-releases/` ; le précédent
permet un retour arrière manuel. La preuve de ces cas (immuabilité, refus, purge) est
`tests/sync-workflows.test.sh`, exécutée par `just check`.

## Procédure

```bash
# 1. éditer le workflow et bumper `version`
# 2. le garde-fou échoue et affiche l'empreinte attendue
just check-workflows
# 3. reporter { "version": N, "sha256": "<empreinte>" } dans .t3/workflows/versions.json
# 4. rejouer
just check-workflows
```

`just check` exécute ce contrôle. Un canary prouve que l'écart d'empreinte à version constante est
refusé (et qu'un alignement passe).

## Déploiement

Après merge d'un changement de workflow, depuis le checkout principal.

**Rien ne tourne** : `just deploy-workflows` enchaîne la synchro gardée, le redémarrage du service
T3 et une vérification post-démarrage : T3 doit avoir journalisé exactement les `name@version` de
`versions.json` (journal `~/.t3/userdata/logs/boot-service.log`). Un run sortant bloque la synchro
avant le redémarrage ; un enregistrement différent bloque avec l'écart affiché. Aucun redémarrage
direct ne doit court-circuiter cette garde.

**Des runs tournent** : sans pause, le dispatch peut démarrer de nouveaux runs de l'ancienne version
pendant l'attente, et le garde-fou anti-runs-orphelins refuse indéfiniment la bascule. `just
drain-workflows` ferme cette course :

1. `just dispatch-pause "<raison>"` pose une sentinelle locale
   (`~/.local/state/home-repo/dispatch-pause.json`, jamais un état T3). Le workflow `dispatch` lit
   `core.readDispatchPause()` en tête de tick et sort en `skip("dispatch en pause : <raison>")`
   avant toute lecture T3 ou tout démarrage de run. `just dispatch-resume` lève la pause (sans
   pause, la recette ne fait rien).
2. `just drain-workflows` pose la pause, puis attend que les runs non terminés d'une
   `workflow@version` sortante passent à `completed` (relecture toutes les
   `DRAIN_WORKFLOWS_INTERVAL` secondes, `DRAIN_WORKFLOWS_ATTEMPTS` tentatives ; défauts 5 s et
   30 min), lance `just deploy-workflows`, puis lève la pause.
3. Un run sortant arrêté sur une question humaine (`ask`) n'est **jamais annulé** : le drainage sort
   en code 2, **garde la pause** et liste chaque question (`t3 workflow questions --json`) avec la
   commande pour y répondre (`t3 workflow signal --run … --wait … '{"choice": "<choix>"}'`) ou
   annuler (`t3 workflow cancel <runId>`). Réponds ou annule ces runs, puis relance
   `just drain-workflows`.
4. Échec de `deploy-workflows` ou délai dépassé : la pause reste posée (dispatch arrêté, fermé par
   défaut). Traiter la cause puis `just dispatch-resume`, ou relancer `just drain-workflows`.

La pause n'est honorée qu'à partir de `dispatch@6` : la **première** bascule qui l'introduit se fait
donc quand le dispatch est au repos, ou accepte que le `dispatch@5` encore servi démarre des runs
pendant l'attente (le drainage les attend, puis le garde-fou bloque la bascule s'ils tournent
encore).

La preuve de ces cas (pause écrite sans T3, attente d'un run qui finit, bascule et reprise, code 2
sans `t3 workflow cancel`) est `tests/drain-workflows.test.sh`, exécutée par `just check`.

Le serveur garde les définitions en mémoire : sans redémarrage, le nouveau `name@version` n'est pas
servi. Un run ne reprend jamais contre une définition qui a changé — la bascule attend qu'il soit
terminé ou sorti.

## Fallback de quota (#166)

`ticket-to-pr` classifie l'échec d'un agent (`usage_limit`, `transient`, `other`). Sur `usage_limit`
il repart, dans le même run et la même place du pool, sur le premier fallback disponible du rôle
(ordre de `models.json`), sans passer par `queue ticket-to-pr`. Un compartiment de quota épuisé
(OpenCode Go = un pot payant, Antigravity = Gemini et Claude séparés, Claude Code = un) est évité
pendant 5 h via `core.stateDir()/quota-cooldowns.jsonl`, partagé entre runs. Les étapes
`thread: author` relaient leur travail à un agent neuf sur le fallback avec le diff courant
(`brief.resumeAfterQuota`). Si tout est épuisé, l'étape `quota-wait` met le run en pause avec
« quotas épuisés : … » ; `resume` ne le relance qu'après la libération d'un compartiment.

Décision et arbitrages : [ADR 0022](../adr/0022-fallback-quota-a-l-execution.md).

## Vérification bloquée (#187)

Sur un verdict `defect` qui persiste après la correction automatique, `verify-blocked` propose
« Renvoyer à l'auteur » : le même auteur corrige avec les défauts observés et la raison saisie, puis
une nouvelle vérification est lancée. Le renvoi est borné à `core.MAX_VERIFY_SENDS` (2) ; au-delà,
seuls un « Re-vérifier » après un commit et « Abandonner » restent utiles.

« Re-vérifier » sur un défaut de code stable (ni `env` ni `interrupted`), au SHA de la preuve qui a
bloqué, ne relance ni gate ni vérificateur : le run repose la question en indiquant que rien n'a
changé (`core.reverifyRoute`). Un nouveau commit est alors nécessaire. Un `env` rétabli, un
`just verify` interrompu ou une preuve `incomplete` se rejouent sans commit.

## Gate PR : prête ou brouillon

`pr.gate` (contrat du Projet) décide qui valide l'ouverture. En `human`, `ticket-to-pr` pose la
question « Ouvrir la PR ? » dès que `core.prGateReasons` liste une raison. En `auto`, il ne pose
plus aucune question (ADR 0020) : sans raison, la PR s'ouvre prête ; avec au moins une raison
(rayon non `low`, levée du guard, `/verify` corrigé, blocker ouvert), elle s'ouvre **en brouillon**
et son corps commence par `## À regarder`, qui liste ces raisons. **Seul un rayon `low` s'ouvre
prête** ; toute autre raison ouvre une PR en brouillon, et le merge reste humain.

Quand le rayon est `high`, un agent `blast-radius` frais tourne en lecture seule avant le gate : il
nomme le fait unique qui rend le changement sûr, le classe de 1 à 5 et liste ce qui reste
« Non prouvé » sous le niveau 4. Son verdict figure dans la question du gate et dans la section
`## Rayon d'impact (blast-radius)` de la PR. Un rayon `low`, `medium` ou `unknown` n'en lance pas.

Une PR qui porte une levée du guard contient `## Levée de guard` (fichiers protégés et origine) et le
harness y pose le label `allow-guard-changes` (`core.openPullRequest`). GitHub la crée avec
`--draft`, GitLab avec le préfixe `Draft:` ; une PR/MR déjà ouverte est réutilisée et repasse en
brouillon au rejeu (`gh pr ready --undo`, titre `Draft:`).

## Run qui n'aboutit pas : branche poussée, issue signalée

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

## Levée du guard : quatre chemins

`ALLOW_GUARD_CHANGES=1` reste la levée **globale** d'un humain en local : elle efface tous les
constats soft du guard (le label CI `allow-guard-changes` garde ce sens). Le harnais, lui, n'utilise
jamais ce mode : à chaque gate, il passe `ALLOW_GUARD_CHANGES=protected`, une levée **bornée aux
constats « fichier protégé »**. Un constat non protégé (assertion retirée, test supprimé,
suppression inline, ADR modifiée, terme du glossaire, script `package.json`…) reste rouge même après
une levée accordée plus tôt : un tour de `gate-fix`, `review-fix` ou `verify-fix` ne peut pas le
faire disparaître d'une PR.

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

## Portée

- `.t3/workflows/*.ts` et `versions.json` sont protégés par `just guard` : un bump est un changement
  de harnais et exige une levée (`allow-guard-changes`), humaine ou déléguée par `pr.gate: auto`
  (ADR 0020), comme le reste du harnais.
- Les workflows des projets cibles (`.t3/workflows/` du projet) suivent la même règle ; le manifeste
  est créé avec le premier workflow.
