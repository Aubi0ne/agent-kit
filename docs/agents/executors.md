# Exécuteur Sandcastle : installation et contrat

L'**Exécuteur** est le seul code du kit qui a des dépendances (ADR 0019, amendement d'ADR 0009).
Il fait tourner l'agent et le code d'un Projet dans une **Cage** par phase active ; l'**Adapter**
T3 l'appelle par un contrat JSON. `just check` ne l'installe ni ne l'exige : il prouve seulement sa
logique pure. Le code vit dans `executors/sandcastle/`.

## Installation sur l'hôte

```bash
cd executors/sandcastle
npm ci --ignore-scripts
```

Le paquet `@ai-hero/sandcastle` est épinglé à la version exacte (`0.19.0`, sans `^`, `~` ni `*`) :
`package-lock.json` est versionné. Un test de `just check` échoue si la version flotte, si le verrou
manque ou si un `package.json` de dépendances apparaît à la racine du kit. Les images par profil et
le nom de l'image sont fournis par le Home ; le kit peut fournir un `Dockerfile` d'exemple.

L'image de profil doit pré-créer `/home/agent/.local/share/opencode` (sinon Docker crée le parent en
root et OpenCode échoue sur `EACCES`), et contenir Git, Just et le CLI OpenCode. Un fichier ne peut
être monté que sous `/home/agent` si son dossier parent existe dans l'image.

## Branchement dans T3

Quand le `harness.json` d'un Projet déclare `sandbox: { required: true, network: "allowlist" }`,
`ticket-to-pr` délègue `implement`, `gate`, `gate-fix`, `mutate` et `verify` à l'Exécuteur (AC-1).
L'hôte ne reçoit que des données : réponses JSON validées, `git bundle` importé, fichiers réguliers.
Les reviewers restent des threads T3 (leur modèle peut être Claude Code), mais lisent un clone de
lecture jetable, jamais un worktree du dépôt principal.

La configuration d'hôte vient de l'environnement du service T3, jamais d'un fichier du dépôt cible :

| Variable | Rôle |
| :--- | :--- |
| `AGENT_KIT_EXECUTOR_IMAGE` | image de la Cage fournie par le Home (**obligatoire**) |
| `AGENT_KIT_EXECUTOR_RUNNER` | runner (défaut `<kit>/executors/sandcastle/runner.mjs`) |
| `AGENT_KIT_EXECUTOR_AUTH_FILE` | `auth.json` dédié en lecture seule (défaut `~/.config/agent-kit/auth.json`) |
| `AGENT_KIT_EXECUTOR_POLICY_FILE` | politique d'egress (défaut `<home>/egress-policy.json`) |

`t3-cli.sandboxAvailable` reste **fermée par défaut** : sans image, `auth.json`, politique, runner,
dépendances Sandcastle et Docker, un run `sandbox.required` est refusé avant tout clone ou worktree.
Le préflight lit ces variables dans `~/.t3/service.env` (ou l'environnement du service) : après une
modification, redémarrer T3.

## Contrat JSON

Une requête est lue sur stdin ; la **dernière ligne de stdout** est la réponse, car Sandcastle écrit
ses bannières (`[Agent] Started…`) sur stdout. Une erreur est toujours une réponse
`{"ok":false,"error":{"code","message"}}` ; le code de sortie ne la remplace jamais.

```json
{"ok":true,"op":"loop","runId":"run-42"}
{"ok":false,"error":{"code":"EBASE","message":"base invalide : …"}}
```

Champs communs : `op` (`loop`, `resume`, `exec`, `harvest`, `cleanup`), `runId` et `step` (motif
`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, jamais injectés dans une étiquette sans contrôle).

### `loop`

| Champ | Rôle |
| :--- | :--- |
| `repo`, `runDir` | dépôt source et dossier du run ; le clone est `runDir/clone` (clone jetable par run) |
| `branch`, `base` | branche du run et **SHA de base figé** (40 ou 64 hexadécimaux) |
| `image`, `model`, `variant` | image du Home, modèle `provider/modèle#variante` |
| `prompt`, `gateCommand` | consigne de la phase et commande du gate (`just guard && just check`) |
| `authFile`, `policyFile` | `auth.json` dédié et politique d'egress du Home |
| `memory`, `pidsLimit` | plafonds (défaut `1500m`, `512`) |
| `maxAttempts` | corrections maximales (défaut 3) |
| `retain` | `true` pour garder le clone après un succès (un `ask` suit) |
| `bundle` | `false` pour une phase en lecture seule : aucun bundle, aucun import, `head` lu dans la Cage |
| `evidence` | `{paths, maxFiles, maxBytes}` pour la récolte des preuves |
| `evidenceOut` | dossier de preuves durable, hors du clone (défaut `<runDir>-proof`, à côté du clone) |

Réponse : `{ok, base, branch, head, bundle, sessionId, attempts[], output, evidence, evidenceOut, cloneKept}`.
Chaque `attempts[n]` porte `gate.exitCode` (rouge puis vert), `gate.stderr`, `output` (JSON de la
balise `<result>`) et `sessionId`. Le défaut de `evidenceOut` est placé à côté de `runDir` : un succès
qui supprime le clone ne supprime pas les preuves. L'appelant qui fournit `evidenceOut` donne un
dossier vide par phase. La séquence est : agent → proxy **coupé** → gate → proxy
**relancé** → reprise de session pour la correction.

`ticket-to-pr` passe `gateCommand: "true"` et `maxAttempts: 1` : il journalise le gate et la
correction comme des steps séparés (`gate`, `gate-fix`), et l'Exécuteur ne fait qu'un tour d'agent.
Une plage `base..HEAD` vide (vérificateur ou reviewer qui ne commite pas) ne fabrique pas de bundle :
la réponse porte `bundle: {empty: true, head}` et le clone est conservé (`retain: true`). Le staging
des preuves est vidé avant chaque phase : une preuve d'une Cage précédente ne se recolle pas.

### `resume`

Mêmes champs que `loop`, sans `repo` si le clone existe. `sessionId` peut venir de la requête ou du
marqueur du run. La Cage est recréée sur le même clone et la conversation reprend ; un succès
supprime le clone, sauf `retain: true`.

### `exec`

`runDir`, `image`, `command` ; `repo` + `base` pour créer le clone s'il manque, `proxy: true` pour
ouvrir le proxy pendant la commande. Rend `{exitCode, stdout, stderr, durationMs}`. C'est la porte
des preuves d'intégration (SSRF, Canary).

### `harvest`

`runDir`, `branch`, `base`, `hostRepo` : exécute `git bundle create <base>..HEAD` dans la Cage,
vérifie le bundle (`git bundle verify`) puis le récupère sur l'hôte (`git fetch <bundle>`), et copie
les preuves par la récolte sûre.

## `cleanup`

`runDir` : supprime le run et son clone après une PR ouverte. Seuls les dossiers portant
`.agent-kit-run.json` sont supprimés ; un dossier absent ou non marqué est laissé intact. Un échec
ou un abandon n'appelle pas `cleanup` : la purge du Home reste le filet.

## Cage

- Clone jetable `git clone --no-hardlinks` par run, jamais un worktree du dépôt principal ; les
  sessions vivent dans `runDir/sessions` et suivent le clone.
- `network: none`, `capDrop: ALL` sauf `CHOWN`, `no-new-privileges`, `--init`, mémoire et
  `pidsLimit`, étiquettes `agent-kit.run` / `agent-kit.step`.
- `auth.json` dédié en lecture seule sous `/home/agent/.local/share/opencode/auth.json`.
- Le proxy tourne sur l'hôte derrière un socket Unix de `$XDG_RUNTIME_DIR` (moins de 108 octets),
  monté dans la Cage et relayé par `127.0.0.1:3128`. `down()` fait SIGTERM puis SIGKILL ; le gate
  est prouvé sans réseau par une sonde CONNECT qui échoue.
- La variante du modèle voyage dans l'identifiant (`provider/modèle#variante`) : OpenCode 2.4
  refuse `--variant`, que Sandcastle 0.19 passerait autrement.
- Le gate reçoit `AGENT_GUARD_BASE=<SHA figé>` ; une branche n'y atteint jamais.

## Récolte et cycle de vie

- `git bundle base..HEAD` est vérifié puis récupéré sur l'hôte ; la branche arrive dans
  `refs/agent-kit/<run>/<branche>` sans toucher `main`.
- La récolte refuse les liens symboliques, les fichiers spéciaux, `..` et les quotas de nombre et de
  taille ; l'hôte ne reçoit que des fichiers réguliers.
- Les conteneurs orphelins du même `(run, step)` sont supprimés (`docker rm -f`) avant chaque
  relance.
- Un succès supprime le clone ; un échec ou un `ask` le garde. Le kit place les runs sous
  `$XDG_STATE_HOME/home-repo/cage/<id>` (défaut `~/.local/state/home-repo/cage`), à côté des
  artefacts `runs/<id>`. La commande de purge est :

```bash
node /chemin/agent-kit/executors/sandcastle/sweep.mjs \
  --root ~/.local/state/home-repo/cage --older-than 7d
```

Elle ne supprime que les dossiers portant `.agent-kit-run.json` et plus vieux que la durée ; un
dossier non marqué n'est jamais touché. Le Home l'appelle par sa tâche planifiée (timer systemd
utilisateur, cron…), sur un dossier dédié aux runs.

## Tests

| Commande | Ce qu'elle prouve |
| :--- | :--- |
| `just check-executor-unit` | logique pure : protocole (dont `cleanup`), `modèle#variante`, balise `<result>`, spec de Cage, proxy, boucle injectée, récolte piégée, bundle vide, cycle de vie, version épinglée. Sans Docker ni `npm install`. |
| `just check-executor` | scénarios du spike n° 2 dans de vraies cages Docker : gate rouge → correction → gate vert, reprise après `close()`, bundle, SSRF, SIGKILL puis balayage des orphelins, Canary. Un faux `opencode` déterministe remplace le modèle : le vrai Sandcastle, les sessions, les commits, le proxy et les cages sont exercés, sans clé ni réseau sortant. Docker et `npm ci` requis. |
| `just verify` | `just check`, guard du template, `just check-cage` puis `just check-executor` (artefact `executor.log`). |
