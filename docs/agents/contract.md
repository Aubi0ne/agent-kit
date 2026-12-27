# Contrat `harness.json` : Reference des champs

Un Projet déclare ce qu'il sait faire dans `harness.json` (version 1), lu par
[harness/capabilities.ts](../../harness/capabilities.ts). Le fichier est optionnel : absent, tous les
défauts s'appliquent. Partiel, chaque section absente reprend son défaut. Le valider :
`just check-contract <chemin-du-projet>`. Déroulé et effets : [ARCHITECTURE.md §4](../ARCHITECTURE.md#4-la-boucle-dun-ticket).

Une clé inconnue est ignorée ; `sandbox.kind` est refusée. Toute erreur est rendue avant le worktree.

### version

Nombre, obligatoire dans le fichier. Seule valeur acceptée : `1`. Un autre nombre est refusé avec le
message qui demande la version du kit. Absent du fichier, le défaut vaut `1`.

### tickets

Objet. Absent, le défaut est `{ kind: "files", label: "ready-for-agent", blockedBy: "Bloqué par :" }`
avec les labels ci-dessous. Choisit le port de tickets du dispatch et du run ([runs.md](runs.md#labels-du-cycle-de-vie)).

### tickets.kind

`"files"`, `"github"` ou `"recipe"`. Défaut : `"files"`. `github` exige un remote `github.com` ;
`recipe` exige les commandes de `tickets.recipe`. `files` lit `docs/tickets/` du dépôt.

### tickets.label

Chaîne non vide. Défaut : `"ready-for-agent"`. Statut ou label qui rend un ticket prêt (`listReady`).

### tickets.blockedBy

Chaîne non vide. Défaut : `"Bloqué par :"`. Marqueur de dépendances reconnu en plus du `**Blocked by:**`
du format du kit ; une dépendance non résolue écarte le ticket du dispatch.

### tickets.labels

Objet des labels de cycle de vie. Absent, les quatre défauts s'appliquent. Voir
[runs.md](runs.md#labels-du-cycle-de-vie).

### tickets.labels.inProgress

Chaîne non vide. Défaut : `"agent:in-progress"`. Posé au `claim`, retiré à la remise en file.

### tickets.labels.prOpen

Chaîne non vide. Défaut : `"agent:pr-open"`. Posé quand la PR est ouverte ; `listReady` l'écarte.

### tickets.labels.failed

Chaîne non vide. Défaut : `"agent:failed"`. Posé par `ticketPort.fail` quand un run n'aboutit pas en
`pr.gate: auto` ([Run qui n'aboutit pas](runs.md#run-qui-naboutit-pas)).

### tickets.labels.allowGuardChanges

Chaîne non vide, optionnelle. Défaut : `"allow-guard-changes"`. Label humain lu par `dispatch` et
transmis comme `allowGuardChanges` ([Levée du guard](runs.md#levée-du-guard)).

### tickets.comments

Objet, optionnel. Absent, seules les associations sûres de GitHub entrent dans le brief :
`{ associations: ["OWNER", "MEMBER", "COLLABORATOR"] }`. Un commentaire d'un autre auteur est
ignoré et son rejet est journalisé (id, auteur, raison). Les commentaires du harness — lien de PR et
note d'échec — ne sont jamais des instructions : le lien est écarté, la note d'échec va dans
« tentatives précédentes ». Le jeu est figé à la résolution du run, et ses IDs sont écrits dans les
preuves du run ([carte](../features/ticket-comments.md)).

### tickets.comments.associations

Tableau de `"OWNER"`, `"MEMBER"` ou `"COLLABORATOR"`. Défaut : les trois. La configuration ne peut
que restreindre cette allowlist stricte (`NONE` et `CONTRIBUTOR` sont refusés) ; un tableau vide
désactive tous les commentaires. `blockedByOf` ne lit jamais les commentaires : un blocker
s'obtient uniquement dans le corps du ticket.

### tickets.recipe

Objet, exigé quand `tickets.kind` vaut `"recipe"`. Porte les commandes du protocole recette ; chacune
écrit un JSON dans `{out}`. Une commande absente est une erreur actionnable.

### tickets.recipe.list

Chaîne non vide, obligatoire en `recipe`. Commande qui liste les tickets prêts.

### tickets.recipe.fetch

Chaîne non vide, obligatoire en `recipe`. Commande qui rend un ticket complet. Le JSON peut porter
`comments` : un tableau d'objets `{ id, author, author_association, body }`, filtré par la même
allowlist que GitHub ([tickets.comments](#ticketscomments)).

### tickets.recipe.isDone

Chaîne non vide, obligatoire en `recipe`. Commande qui dit si un ticket est déjà terminé.

### tickets.recipe.claim

Chaîne non vide, obligatoire en `recipe`. Commande qui réserve le ticket au démarrage du run.

### tickets.recipe.release

Chaîne non vide, obligatoire en `recipe`. Commande qui libère le ticket si le run ne démarre pas.

### tickets.recipe.linkPr

Chaîne non vide, obligatoire en `recipe`. Commande qui rattache la PR au ticket.

### tickets.recipe.fail

Chaîne non vide, optionnelle. Commande de signalement d'un run en échec ; absente, l'échec est
seulement journalisé (voir [Run qui n'aboutit pas](runs.md#run-qui-naboutit-pas)).

### tickets.recipe.reportHuman

Chaîne non vide, optionnelle. Commande de passage à un humain quand un run s'arrête sur une
décision attendue (`ready-for-human`, étape et raison dans `{reasonFile}`) ; absente, le passage
est seulement journalisé, comme `fail` (voir [Labels du cycle de vie](runs.md#labels-du-cycle-de-vie)).

### shots

Objet. Absent, le défaut est `{ kind: "none" }`. Déclare la recette de captures ; `just check-contract`
vérifie que la recette `just` existe.

### shots.kind

`"none"` ou `"recipe"`. Défaut : `"none"`. `recipe` exige `shots.run`.

### shots.run

Chaîne non vide, obligatoire en `recipe`. Nom (ou commande `just`) de la recette de captures. Elle
tourne **dans la Cage** (ADR 0019), jamais sur l'hôte, avec `SHOTS_DIR=/run/evidence/shots` ; ses PNG
sortent comme fichiers réguliers et alimentent le relecteur de design puis la PR.

### shots.publish

`"none"`, `"orphan-branch"`, `"pr-comment"` ou `"pr-attach"`. Défaut : `"none"`. Destination des
captures déclarée au contrat. `"pr-attach"` joint les PNG à la PR GitHub (`gh pr create --attach`,
`gh >= 2.99`) ou les téléverse sur GitLab (`projects/:id/uploads`) et ajoute une section
`## Captures` ; un upload en échec écrit un repli texte sans bloquer la PR. Aucune capture n'est
jamais commitée (règle 10 du guard).

### shots.uiPaths

Liste de globs, optionnelle. Absente, la passe de design reste sautée (comportement historique).
Présente, un diff qui touche au moins un fichier correspondant déclenche capture + revue de design ;
`just check-contract` avertit si un glob ne correspond à aucun fichier du dépôt (sinon la passe
serait sautée en silence, cf. maisonnee#70).

### ci

Objet. Absent, le défaut est `{ kind: "none" }`. Sélectionne l'adaptateur CI de
[harness/ci.ts](../../harness/ci.ts) et les contrôles de cohérence de `just check-contract`.

### ci.kind

`"none"`, `"github-actions"`, `"gitlab-ci"` ou `"recipe"`. Défaut : `"none"`. `github-actions` exige
un workflow sous `.github/workflows/` ; `gitlab-ci` exige un remote GitLab et un fichier
`.gitlab-ci.yml`.

### ci.status

Chaîne non vide, obligatoire en `recipe`. Recette `just` qui rend l'état du pipeline d'un SHA.

### ci.logs

Chaîne non vide, optionnelle en `recipe`. Recette `just` qui rend les journaux d'un pipeline.

### pr

Objet. Absent, le défaut est `{ gate: "human", merge: "human" }`. Porte la décision d'ouverture de
PR ([Gate PR](runs.md#gate-pr)) et la politique de merge borné.

### pr.gate

`"human"` ou `"auto"`. Défaut : `"human"`. `human` pose toujours la question « Ouvrir la PR ? » ;
`auto` n'en pose aucune, ouvre la PR prête sans raison, sinon en brouillon `## À regarder`
(ADR 0020, [runs.md](runs.md#gate-pr)).

### pr.merge

`"human"`, `"shadow"` ou `"auto"`. Défaut : `"human"`. `human` garde le merge humain (comportement
historique) ; `shadow` calcule la décision d'éligibilité et la journalise localement
(`would-merge` + raisons) sans lancer de tâche, poser de label, notifier ni écrire sur la forge ;
`auto` autorise le merge délégué par la tâche `auto-merge`. `shadow` et `auto` exigent
`pr.gate: "auto"` : `just check-contract` refuse la combinaison avec `pr.gate: "human"`. Le réglage
est lu sur la **branche de base** de la PR, jamais sur la branche PR (comme `pr.gate` et le rayon
d'impact).

### sandbox

Objet. Absent, le run n'est pas sandboxé : `{ required: false, network: "open" }`, avec un
avertissement au resolve. `sandbox.kind` est refusée : le bloc décrit une exigence, pas un outil
([ADR 0019](../adr/0019-runs-autonomes-t3-orchestre-sandcastle-execute.md)).

### sandbox.required

Booléen, obligatoire dans le bloc (pas de valeur devinée). `true` refuse le run tant qu'aucun
Exécuteur disponible n'est injecté ; le préflight est fail-closed
([executors.md](executors.md#dans-les-runs)).

### sandbox.network

`"open"`, `"none"` ou `"allowlist"`, obligatoire dans le bloc. Défaut du bloc absent : `"open"`.
Décrit la Cage demandée à l'Exécuteur.

### sandbox.profile

Chaîne non vide, optionnelle. Profil d'image de la Cage ; absent, le profil par défaut du Home.

### dispatch

Objet, optionnel. Absent, le démarrage est manuel. Cadence et WIP du Projet
([ARCHITECTURE.md §4](../ARCHITECTURE.md#4-la-boucle-dun-ticket)).

### dispatch.every

Chaîne non vide, obligatoire dans le bloc (ex. `"2 minutes"`). Cadence minimale entre deux dispatchs
du Projet.

### dispatch.wip

Entier ≥ 1, obligatoire dans le bloc. Travaux en cours autorisés pour le Projet, avant les plafonds
du Home (`machine.json`) et du pool global.

### ratchet

Objet, optionnel. Absent, le ratchet quotidien est désactivé. Présent, le tick de `dispatch` peut
lancer au plus un run par jour qui résorbe une entrée de la dette enregistrée dans les baselines
déclarées ([runs.md](runs.md#tâche-ratchet-quotidienne), [carte](../features/ratchet.md)). Le Projet
choisit ses listes d'exceptions ; le kit ne choisit aucune règle à activer. Exige le bloc
`dispatch` (l'horloge du ratchet est son tick) ; `just check-contract` refuse l'absence.

### ratchet.files

Liste non vide de baselines de dette (chemins relatifs au dépôt, ex. `"lint-baseline.tsv"`),
obligatoire dans le bloc. Chaque fichier doit exister dans le dépôt (`just check-contract` le
vérifie) ; ses lignes `fichier<TAB>règle<TAB>compte` forment la liste des entrées résorbables.
