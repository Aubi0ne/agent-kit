# Exécuteur Sandcastle : installation et contrat

L'**Exécuteur** est le seul code du kit qui a des dépendances (ADR 0019, amendement d'ADR 0009).
Il fait tourner l'agent et le code d'un Projet dans une **Cage** par phase active ; l'**Adapter**
T3 l'appelle par un contrat JSON. `just check` ne l'installe ni ne l'exige : il prouve seulement sa
logique pure. Le code vit dans `executors/sandcastle/`.

## Dans les runs

Un Projet qui déclare `"sandbox": { "required": true, "network": "allowlist" }` envoie `implement`,
`gate`, `gate-fix`, `mutate`, `verify`, `review`, `blast-radius`, la recette `shots` (passe de design,
#150) et les corrections au contrat JSON ; `harness/cage.ts` porte la séquence et les verdicts,
l'adapter ne lance que `runner.mjs`. Le gate reçoit le **SHA de base figé** ; le risque d'un
`pr.gate: auto` est recalculé sur l'hôte, après import du bundle, par le `scripts/risk.mjs` du commit
de base. La recette `shots` tourne par `exec` avec `SHOTS_DIR=/run/evidence/shots` et ses PNG sont
récoltés comme fichiers réguliers.

Aucune cage ne survit à un `ask` : le `sessionId` et le clone sont journalisés avant la question,
puis une nouvelle cage reprend la session. Un succès supprime le clone (`finish`), les preuves
restent ; un échec en `auto` récolte le bundle avant de pousser le ref importé et de signaler
l'issue.

Le préflight refuse un run `sandbox.required` sans runner, Sandcastle installé et configuration
d'hôte — fail-closed avant tout clone (variables ci-dessous). Un changement de ce chemin modifie
`.t3/workflows/ticket-to-pr.ts` **et** `harness/cage.ts` : bump de version, empreinte et redémarrage de
T3 après merge ([workflows.md](workflows.md)). Preuve dans la Cage et contrôles d'hôte : section
[suivante](#preuve-de-la-cage-et-contrôles-dhôte). État d'activation sur le kit :
[ARCHITECTURE.md §7](../ARCHITECTURE.md#7-prouvé-ou-en-chantier).

## Installation sur l'hôte

```bash
cd executors/sandcastle
npm ci --ignore-scripts
```

Le harnais le fait lui-même dans chaque worktree de run : `core.createWorktree` lance `just ci-setup`,
qui exécute cette commande. Sans elle, `just verify-host` échoue sur `check-executor`
(« Sandcastle absent ») avec le code réservé 69 : le harness le classe `env` et va directement à
l'humain, sans `verify-fix` (ADR 0023).

## En production

L'Exécuteur n'est jamais lu depuis le checkout : `just sync-workflows` archive `executors/` dans le
snapshot immuable du commit (`~/.t3/workflow-releases/<sha>/`), puis lance
`npm ci --ignore-scripts --prefer-offline` dans `<snapshot>/executors/sandcastle` **avant** le
renommage atomique du snapshot. Les workflows liés et le runner viennent donc du même commit ; un
échec npm supprime le temporaire, laisse les liens et le snapshot précédent intacts (preuve :
`tests/sync-workflows.test.sh`).

Sans `AGENT_KIT_EXECUTOR`, `.t3/workflows/lib/executor.ts` résout
`<KIT_ROOT>/executors/sandcastle/runner.mjs` ; en prod, `KIT_ROOT` est la racine du snapshot servi.
La variable reste un override de test ou de diagnostic. Bascule et redémarrage :
[workflows.md](workflows.md).

Le paquet `@ai-hero/sandcastle` est épinglé à la version exacte (`0.19.0`, sans `^`, `~` ni `*`) :
`package-lock.json` est versionné. Un test de `just check` échoue si la version flotte, si le verrou
manque ou si un `package.json` de dépendances apparaît à la racine du kit. Les images par profil et
le nom de l'image sont fournis par le Home ; le kit peut fournir un `Dockerfile` d'exemple.

L'image de profil doit pré-créer `/home/agent/.local/share/opencode` (sinon Docker crée le parent en
root et OpenCode échoue sur `EACCES`), et contenir Git, Just et le CLI OpenCode. Un fichier ne peut
être monté que sous `/home/agent` si son dossier parent existe dans l'image. `gitleaks` est un prérequis dur de l'image (comme Git et Just) : le gate tourne sans réseau ni
proxy (`--network none`, ADR 0019), aucun téléchargement ni miroir n'y est joignable —
`GITLEAKS_DOWNLOAD_URL` ne sert qu'aux runners CI et postes connectés. Sans le binaire,
`just secrets` sort en 69 (panne d'environnement, ADR 0023), jamais en défaut de code.

### Identifiants de Claude Code selon le Home

Le kit ignore le mode de facturation ; seul le contenu du fichier change :

| Home | Fichier `AGENT_KIT_SANDBOX_CLAUDE_ENV` (mode 600) |
| :--- | :--- |
| perso, abonnement | `CLAUDE_CODE_OAUTH_TOKEN=<jeton de claude setup-token>` |
| pro, API seule | `ANTHROPIC_API_KEY=<clé API>` |

La politique d'egress doit autoriser `api.anthropic.com`. L'image contient le CLI `claude` épinglé et
`/home/agent/.claude` inscriptible.

## Preuve de la Cage et contrôles d'hôte

Deux preuves distinctes, jamais interchangeables (AC-1, ADR 0019) :

| Où | Recette | Contenu |
| :--- | :--- | :--- |
| Dans la Cage (`ticket-to-pr` sandboxé) | `just verify` | `just check` complet et guard du template ; aucun Docker, aucune dépendance d'hôte. |
| Sur l'hôte, jamais dans une Cage | `just verify-host` | `just verify`, puis `just check-cage` et `just check-executor` (Docker requis). |

Aucun de ces contrôles ne se saute selon une variable d'environnement : `check-cage` et
`check-executor` restent rouges pour un vrai défaut et sortent en **69** (`VERIFY_ENV_EXIT_CODE`,
ADR 0023) quand Docker ou Sandcastle manque, même sous `AGENT_KIT_CAGE=1`. C'est le harness qui
classe ce code `env` et va à l'humain, sans corriger le code.

## Contrat JSON

Une requête est lue sur stdin ; la **dernière ligne de stdout** est la réponse, car Sandcastle écrit
ses bannières (`[Agent] Started…`) sur stdout. Une erreur est toujours une réponse
`{"ok":false,"error":{"code","message"}}` ; le code de sortie ne la remplace jamais.

```json
{"ok":true,"op":"loop","runId":"run-42"}
{"ok":false,"error":{"code":"EBASE","message":"base invalide : …"}}
```

Champs communs : `op` (`loop`, `resume`, `exec`, `gate`, `harvest`, `finish`), `runId` et `step`
(motif `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, jamais injectés dans une étiquette sans contrôle).

`AGENT_GUARD_BASE` reçoit le SHA de base figé pour `loop`, `resume`, `exec` et `gate` ;
`ALLOW_GUARD_CHANGES` n'est posé que si la requête le demande explicitement. Aucun contrôle n'est
sauté selon l'environnement de l'hôte.

## Cœur et configuration d'hôte

`harness/cage.ts` porte la séquence et les verdicts ; `.t3/workflows/lib/executor.ts` ne fait que
lancer `node runner.mjs` (JSON sur stdin, dernière ligne JSON sur stdout). Aucun `.ts` de `harness/`
ne lance le runner : le port `CageExecutor` est injecté, donc un faux Exécuteur prouve la séquence
sans Docker (`tests/core.test.ts`).

Le Home fournit ces valeurs ; le kit ne les devine pas. Un run `sandbox.required: true` est refusé
avant tout clone si l'une manque (`core.resolveTicket` → `t3-cli.sandboxAvailable`). Variables,
valeurs et défauts : [env.md](env.md#agent_kit_sandbox_image).

Le risque d'un run Cage est recalculé **sur l'hôte**, après import du bundle, par le
`scripts/risk.mjs` du **SHA de base** (`git show <base>:scripts/risk.mjs`), exécuté depuis un
worktree temporaire de la base (ses dépendances relatives, comme le wrapper du kit, sont celles du
commit de base) et classant un worktree temporaire du HEAD importé. Une ref (`refs/agent-kit/…`)
est résolue en SHA avant usage : un agent qui déplace `main` dans son clone ou modifie `risk.mjs`
n'obtient pas `low` (`cage.hostRisk`, `tests/core.test.ts`).

### `loop`

| Champ | Rôle |
| :--- | :--- |
| `repo`, `runDir` | dépôt source et dossier du run ; le clone est `runDir/clone` (clone jetable par run) |
| `branch`, `base` | branche du run et **SHA de base figé** (40 ou 64 hexadécimaux) |
| `start` | SHA figé d'où part le clone, `base` par défaut ; un `rework` y met la tête de la PR, et `base` reste la référence du guard et du bundle (toutes les opérations) |
| `image`, `model`, `variant` | image du Home ; modèle prêt pour l'agent : `provider/modèle#variante` pour OpenCode, **nu** pour Claude Code et Codex |
| `provider`, `effort`, `role` | provider de la route (`opencode`, `claudeAgent`, `codex`) qui choisit l'agent Sandcastle, effort de Claude Code/Codex, rôle du tour (nommé dans les refus) ; un provider sans agent Cage (`antigravity`) est refusé avant toute Cage |
| `prompt`, `gateCommand` | consigne de la phase et commande du gate (`just guard && just check`) |
| `authFile`, `policyFile` | politique d'egress du Home ; `auth.json` OpenCode dédié, exigé seulement pour un tour routé vers `opencode` |
| `claudeEnvFile` | fichier d'identifiants de Claude Code, exigé seulement pour un tour routé vers `claudeAgent` |
| `memory`, `pidsLimit` | plafonds (défaut `1500m`, `512`) |
| `maxAttempts` | corrections maximales (défaut 3) |
| `retain` | `true` pour garder le clone après un succès (un `ask` suit) |
| `evidenceSeed` | dossier hôte fusionné dans `/run/evidence` avant la Cage (preuves pré-remplies) |
| `evidence` | `{paths, maxFiles, maxBytes, merge}` pour la récolte des preuves ; `merge: true` accepte une destination non vide |
| `evidenceOut` | dossier de preuves durable, hors du clone (défaut `<runDir>-proof`, à côté du clone) |

Réponse : `{ok, base, branch, head, bundle, sessionId, attempts[], output, evidence, evidenceOut, cloneKept}`.
Chaque `attempts[n]` porte `gate.exitCode` (rouge puis vert), `gate.stderr`, `output` (JSON de la
balise `<result>`) et `sessionId`. Le défaut de `evidenceOut` est placé à côté de `runDir` : un succès
qui supprime le clone ne supprime pas les preuves. L'appelant qui fournit `evidenceOut` peut le
pré-remplir et demander `evidence.merge: true` : la récolte remplace alors les fichiers réguliers de
même nom et laisse les autres intacts. La séquence est : agent → proxy **coupé** → gate → proxy
**relancé** → reprise de session pour la correction.

### `resume`

Mêmes champs que `loop`, sans `repo` si le clone existe. `sessionId` peut venir de la requête ou du
marqueur du run. La Cage est recréée sur le même clone et la conversation reprend ; un succès
supprime le clone, sauf `retain: true`.

### `exec`

`runDir`, `image`, `command` ; `repo` + `base` pour créer le clone s'il manque, `proxy: true` pour
ouvrir le proxy pendant la commande. Rend `{exitCode, stdout, stderr, head, durationMs}`. Avec
`evidence`, récolte aussi `/run/evidence` (mêmes champs `paths`, `maxFiles`, `maxBytes`, `merge` que
`loop`). C'est la porte des preuves d'intégration (SSRF, Canary) et des contrôles de vérification.

### `gate`

`runDir`, `image`, `base`, `branch` ; `repo` si le clone manque. Une seule Cage, sans proxy : arbre
propre (`git status --porcelain`), `just guard`, `just check`, puis `git rev-parse HEAD`. Rend
`{ok, base, head, dirty, guard: {exitCode, stdout, stderr}, check: {…}}`. Un gate rouge est une
donnée, pas une erreur de protocole.

### `harvest`

`runDir`, `branch`, `base`, `hostRepo` : exécute `git bundle create <base>..HEAD` dans la Cage,
vérifie le bundle (`git bundle verify`) puis le récupère sur l'hôte (`git fetch <bundle>`), et copie
les preuves par la récolte sûre.

### `finish`

`runDir` seulement : supprime le clone et ses sessions d'un run réussi. **Idempotent** : un second
appel sur un dossier déjà supprimé rend `removed: false` sans recréer de clone. Un dossier non marqué
n'est jamais supprimé (`marqueur de run illisible`).

## Cage

- L'image doit rester sur l'hôte entre deux runs. Un nettoyage qui supprime les images sans conteneur
  (`docker image prune --all`, nettoyage quotidien de Dokploy) l'emporte : le préflight refuse alors
  tout run avant le clone, et le Home doit la retenir par un conteneur dormant.
- Clone jetable `git clone --no-hardlinks` par run, jamais un worktree du dépôt principal ; les
  sessions vivent dans `runDir/sessions` et suivent le clone.
- `network: none`, `capDrop: ALL` sauf `CHOWN`, `no-new-privileges`, `--init`, mémoire et
  `pidsLimit`, étiquettes `agent-kit.run` / `agent-kit.step`.
- `auth.json` dédié en lecture seule sous `/home/agent/.local/share/opencode/auth.json`, monté
  seulement pour un tour routé vers OpenCode : Claude Code et Codex tournent dans leur harness
  natif (#293), sans auth OpenCode ni dans la requête ni dans la Cage.
- Identifiants de Claude Code (#294) : `claudeEnvFile` est monté en lecture seule sous
  `/home/agent/claude.env`, pour ses seuls tours d'agent, puis sourcé dans la Cage. Le kit n'en lit
  pas la valeur, qui n'entre ni dans une commande, ni dans la requête, ni dans `docker inspect`. Un
  `.credentials.json` monté en lecture seule casserait le rafraîchissement OAuth. Le code lancé par
  l'agent pendant son tour peut lire ce fichier, comme l'`auth.json` : utiliser un jeton dédié et
  révocable ; l'egress borne où il peut partir.
- Le proxy tourne sur l'hôte derrière un socket Unix de `$XDG_RUNTIME_DIR` (moins de 108 octets),
  monté dans la Cage et relayé par `127.0.0.1:3128`. `down()` fait SIGTERM puis SIGKILL ; le gate
  est prouvé sans réseau par une sonde CONNECT qui échoue.
- Le provider de la route choisit l'agent Sandcastle : `opencode` → `opencode(...)`,
  `claudeAgent` → `claudeCode(...)` (modèle nu, `effort` en option), `codex` → `codex(...)` ;
  les sessions Claude Code vivent sous `sessionStorage.hostProjectsDir` dans `runDir/sessions`,
  jamais sous `~/.claude/projects` de l'hôte. La reprise (`resume`) passe le même
  `resumeSession` aux trois agents.
- La variante du modèle voyage dans l'identifiant (`provider/modèle#variante`) : OpenCode 2.4
  refuse `--variant`, que Sandcastle 0.19 passerait autrement.
- Le gate reçoit `AGENT_GUARD_BASE=<SHA figé>` ; une branche n'y atteint jamais.

## Récolte et cycle de vie

- `git bundle base..HEAD` est vérifié puis récupéré sur l'hôte ; la branche arrive dans
  `refs/agent-kit/<run>/<branche>` sans toucher `main`.
- Les commandes Git de l'hôte sur des objets venus de la Cage (`worktree add` du HEAD importé,
  `fetch` du bundle, push du ref) sont lancées avec `core.hooksPath=/dev/null` : un
  `core.hooksPath` relatif ne peut pas exécuter un hook du worktree de l'agent (canary
  `tests/core.test.ts`, `executors/sandcastle/test/harvest.test.mjs`).
- `/run/evidence` est pré-rempli par l'appelant et n'est jamais effacé par une phase : un `exec` sur
  un dossier déjà rempli garde ses fichiers (Canary compris). `evidenceSeed` copie un dossier hôte
  dedans, `evidence.merge` fusionne la récolte vers une destination non vide.
- La récolte refuse les liens symboliques, les fichiers spéciaux, `..` et les quotas de nombre et de
  taille ; l'hôte ne reçoit que des fichiers réguliers. En fusion, un lien déjà présent dans la
  destination est refusé et les preuves existantes ne sont pas détruites par un échec.
- Les conteneurs orphelins du même `(run, step)` sont supprimés (`docker rm -f`) avant chaque
  relance.
- Un succès supprime le clone ; un échec ou un `ask` le garde. La commande de purge est :

```bash
node /chemin/agent-kit/executors/sandcastle/sweep.mjs \
  --root /var/lib/agent-kit/runs --older-than 7d
```

Elle ne supprime que les dossiers portant `.agent-kit-run.json` et plus vieux que la durée ; un
dossier non marqué n'est jamais touché. Le Home l'appelle par sa tâche planifiée (timer systemd
utilisateur, cron…), sur un dossier dédié aux runs.

## Tests

| Commande | Ce qu'elle prouve |
| :--- | :--- |
| `just check-executor-unit` | logique pure : protocole (`gate`, `finish` idempotent, provider sans agent Cage refusé, auth OpenCode conditionnelle), `modèle#variante`, modèle nu et effort par agent, driver contre un faux Sandcastle (sélection d'agent, sessions, reprise), balise `<result>`, spec de Cage, proxy, boucle injectée, récolte piégée et fusion, bundle, cycle de vie, version épinglée. Sans Docker ni `npm install`. |
| `just check-executor` | scénarios du spike n° 2 dans de vraies cages Docker : gate rouge → correction → gate vert, reprise après `close()`, bundle, SSRF, SIGKILL puis balayage des orphelins, Canary sur un `/run/evidence` pré-rempli. Un faux `opencode` déterministe remplace le modèle : le vrai Sandcastle, les sessions, les commits, le proxy et les cages sont exercés, sans clé ni réseau sortant. Docker et `npm ci` requis. |
| `just verify` | dans la Cage : `just check` et guard du template, sans Docker. C'est la preuve machine d'un run sandboxé. |
| `just verify-host` | sur l'hôte : `just verify`, `just check-cage` puis `just check-executor` (artefacts `cage.log`, `executor.log`). Un prérequis absent sort en 69 (`env`), propagé jusqu'au harness (ADR 0023). |
