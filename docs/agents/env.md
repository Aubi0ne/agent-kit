# Environnement du kit : Reference des variables

Variables lues par le kit à l'exécution, avec leur lecteur, leurs valeurs et leur défaut. Les
constantes de code sont en fin de page. Les variables de test ou de spike ne sont pas listées.

### AGENT_HOME

Racine du Home Repo actif. Lue par [harness/core.ts](../../harness/core.ts) (`agentHome`),
`scripts/render-models.mjs`, `scripts/check-home.mjs` et `harness/status.ts`. Absente, le kit échoue
avec « AGENT_HOME non défini » ; la fixer dans `~/.t3/service.env` ou la passer en argument.

### AGENT_HOME_PROJECTS_FILE

Fichier qui porte `## Projets`, relatif au Home ou absolu. Lu par `harness/core.ts` (`projectsFile`)
et `harness/status.ts`. Défaut : `AGENTS.md` s'il contient `## Projets`, sinon `INSTANCE.md`.

### XDG_STATE_HOME

Racine de l'état local. Lue par `harness/core.ts` (`stateDir`) : l'état partagé vit dans
`$XDG_STATE_HOME/home-repo/` (pause du dispatch, quotas, dernier dispatch). Défaut :
`~/.local/state`.

### NTFY_TOPIC_URL / NTFY_URL

URL du sujet ntfy où `after-merge` notifie un merge. Lue par
[`.t3/workflows/lib/service-env.ts`](../../.t3/workflows/lib/service-env.ts) (`ntfyTopicUrl`) dans
l'environnement du serveur puis dans `~/.t3/service.env` (ou `T3CODE_SERVICE_ENV`) ; `NTFY_TOPIC_URL`
prime sur `NTFY_URL`. Absente, la notification ne part que dans le journal local
(`~/.local/state/home-repo/followups/merges.jsonl`). Défaut : vide.

### NTFY_ACCESS_TOKEN

Jeton d'accès ntfy du harness, envoyé en `Authorization: Bearer` par `dispatch` et `after-merge`.
Lu par [`.t3/workflows/lib/service-env.ts`](../../.t3/workflows/lib/service-env.ts)
(`ntfyAccessToken`) dans l'environnement du serveur puis dans `~/.t3/service.env` (ou
`T3CODE_SERVICE_ENV`). Requis quand le serveur ntfy est fermé par défaut
(`auth-default-access: deny-all`) ; absent, l'envoi reçoit 401/403 et la notification est
retentée au tick suivant (le dispatch n'échoue jamais). Ne vit que dans `~/.t3/service.env` :
jamais dans le dépôt, un test ou un message. Défaut : vide.

### GLANCE_T3_URL

Base de l'UI T3 pour les liens profonds vers les runs dans la page Glance. Lue par
[`.t3/workflows/lib/t3-cli.ts`](../../.t3/workflows/lib/t3-cli.ts) (`status-page`) ; `--t3-url` la
surcharge. Défaut : `https://t3.fabertools.app`.

### XDG_RUNTIME_DIR

Répertoire des sockets du proxy de sortie. Lu par `executors/sandcastle/lib/proxy.mjs` ; le socket
`agent-kit-<runId>/proxy.sock` doit tenir sous 108 octets. Doit être un chemin absolu ; absent ou
relatif, l'Exécuteur refuse (`EXDG`).

### GITLAB_HOSTS

Hôtes GitLab auto-hébergés, séparés par des espaces ou des virgules. Lus par
[harness/capabilities.ts](../../harness/capabilities.ts) et `harness/core.ts` : un hôte qui ne contient
pas « gitlab » doit y être déclaré pour que la forge soit reconnue. Défaut : vide.

### ALLOW_GUARD_CHANGES

Levée du guard. Lue par `templates/project-base/scripts/agent-guard.sh`, `harness/core.ts`
(`runGate`, `runMutate`) et les canaries. `1` lève tous les constats soft (décision humaine) ;
`protected` ne lève que les fichiers protégés (levée bornée du harness) ; vide, rien n'est levé.
En CI, le label `allow-protected-changes` pose `protected` et le label `allow-guard-changes` pose
`1` — si les deux sont présents, `1` l'emporte.
Défaut : vide. Détail : [runs.md](runs.md#levée-du-guard).

### AGENT_GUARD_BASE

Base du diff du guard. Lue par `agent-guard.sh`, `templates/project-base/scripts/changed-files.sh`,
`harness/core.ts` et `harness/status.ts`. Défaut : `main`, avec `origin/main` préféré s'il existe ;
le harness y passe le SHA de base figé du run.

### AGENT_GUARD_PROTECTED_EXTRA

Motifs de fichiers protégés en plus, un par ligne (ERE). Lue par `agent-guard.sh` ; la recette
`just guard` du kit y ajoute `harness/`, `.t3/`, `tests/`, `scripts/`, `.agents/vendored-skills.json`
et les canaries des stacks. Défaut : vide.

### SYNC_WORKFLOWS_ALLOW_UNMERGED

Dérogation de synchro. Lue par la recette `sync-workflows` du [justfile](../../justfile). `1` autorise
un `HEAD` différent de `origin/<branche par défaut>` ; ne lève jamais le refus d'un worktree de
ticket. Défaut : vide (refus).

### DEPLOY_WORKFLOWS_ATTEMPTS

Tentatives de vérification de l'enregistrement T3 après redémarrage. Lue par `deploy-workflows`
(intervalle 0,5 s). Défaut : `240` (2 min).

### T3_RESTART_ATTEMPTS

Tentatives d'attente de l'enregistrement T3 par `just t3-restart` du Home. Défaut : `240`.

### T3_RESTART_INTERVAL_MS

Millisecondes entre deux lectures du journal par `just t3-restart`. Défaut : `500`.

### T3CODE_SERVICE

Nom de l'unité systemd utilisateur redémarrée par `just t3-restart`. Défaut : `t3code.service`.

### DRAIN_WORKFLOWS_INTERVAL

Secondes entre deux relectures des runs sortants. Lue par `drain-workflows`. Défaut : `5`.

### DRAIN_WORKFLOWS_ATTEMPTS

Tentatives d'attente du drainage. Lue par `drain-workflows` ; 360 × 5 s = 30 min par défaut.
Défaut : `360`.

### T3CODE_HOME

Racine de T3 Code. Lue par le [justfile](../../justfile) (défaut de `T3CODE_WORKFLOWS`, journal de
démarrage). Défaut : `~/.t3`.

### T3CODE_WORKFLOWS

Dossier surveillé par T3 pour les workflows. Lue par le [justfile](../../justfile). Défaut :
`$T3CODE_HOME/workflows`.

### VERIFY_ARTIFACTS_DIR

Dossier des artefacts de preuve. Lue par `just verify` (défaut `/tmp/verify`), `harness/core.ts`
(`runVerify` le fixe au dossier du run), `harness/briefs.ts` (consigne de l'agent `verify`) et
`harness/cage.ts` (montage `/run/evidence`). Valeur : chemin absolu.

### CHECK_TEE

Journal complet d'une recette. Lue par `templates/project-base/scripts/check.sh` ; `just verify` y
écrit `check-tests.log` pour garder la sortie détaillée sans la noyer. Défaut : vide.

### CHECK_QUEUE

File d'attente des contrôles. Lue par `templates/project-base/scripts/check.sh` : un seul contrôle
complet tourne à la fois par machine et par utilisateur, les autres attendent. `0` désactive l'attente ;
le script transmet `0` à ses recettes, un contrôle imbriqué ne s'attend donc pas lui-même.
`check-changed` n'attend jamais. Défaut : `1`, ou `0` quand `CI` est posée.

### CHECK_QUEUE_WAIT_S

Attente maximale en secondes avant de lancer le contrôle quand même, avec un avertissement. Lue par
`check.sh`. Elle compte dans le délai du gate (30 min dans `harness/core.ts`). Défaut : `600`.

### CHECK_QUEUE_LOCK

Fichier de verrou de la file d'attente. Lue par `check.sh` ; à changer seulement dans les tests.
Défaut : `/tmp/agent-kit-check-<uid>.lock`.

### AGENT_KIT_DIR

Checkout du kit vu par un Home. Lue par `templates/home/justfile` (`kit_dir`). Défaut :
`<parent du home>/agent-kit`.

### AGENT_KIT_SANDBOX_IMAGE

Image Docker du profil de Cage (Git, Just, CLI OpenCode). Lue par `harness/cage.ts`
(`cageConfigFromEnv`) et `.t3/workflows/lib/executor.ts` (préflight). Obligatoire pour un run
`sandbox.required` ; aucun défaut.

### AGENT_KIT_SANDBOX_AUTH

`auth.json` dédié d'OpenCode, chemin absolu, monté en lecture seule dans la Cage. Lu par
`harness/cage.ts` et le préflight. Exigé seulement si un rôle routé vers `opencode` tourne en
Cage (#293) ; configurée, la valeur est validée (chemin absolu existant) ; aucun défaut.

### AGENT_KIT_SANDBOX_CLAUDE_ENV

Fichier d'identifiants de Claude Code pour la Cage, chemin absolu. Il contient une ligne :
`CLAUDE_CODE_OAUTH_TOKEN=…` (abonnement) ou `ANTHROPIC_API_KEY=…` (API). Lu par `harness/cage.ts` et le
préflight, qui ne manipulent que le chemin. Exigé si un rôle routé vers `claudeAgent` tourne en Cage
(#294) ; aucun défaut.

### AGENT_KIT_SANDBOX_POLICY

Politique d'egress du proxy, chemin absolu. Lue par `harness/cage.ts` et le préflight. Obligatoire
pour un run `sandbox.required` ; aucun défaut.

### AGENT_KIT_RUNS

Racine des clones de l'Exécuteur. Lue par `harness/cage.ts` et `executors/sandcastle/sweep.mjs`.
Défaut : `$XDG_STATE_HOME/home-repo/cages`.

### AGENT_KIT_EXECUTOR

Override du chemin du `runner.mjs` de l'Exécuteur (tests, diagnostic). Lue par
`.t3/workflows/lib/executor.ts`. Défaut : `<KIT_ROOT>/executors/sandcastle/runner.mjs` ; en prod,
`KIT_ROOT` est le snapshot servi ([executors.md](executors.md#en-production)).

### AGENT_KIT_CAGE

Marqueur posé par `harness/cage.ts` dans l'environnement de la Cage (`AGENT_KIT_CAGE=1`). Les tests
de l'Exécuteur l'utilisent pour vérifier qu'un contrôle ne saute rien ; le chemin de gate ne le lit
pas. Aucun défaut.

### LISTEN_FDS

Descripteur de socket systemd. Lue par `harness/egress-proxy.ts` : `1` avec `LISTEN_PID` égal au PID
courant fait écouter le proxy sur le descripteur 3. Interne au service ; aucun défaut.

### LISTEN_PID

PID destinataire du socket systemd. Lue par `harness/egress-proxy.ts` avec `LISTEN_FDS`. Interne au
service ; aucun défaut.

## Constantes de code

Ces noms ne sont pas des variables d'environnement : ils sont compilés dans le kit.

### KIT_ROOT

Racine du checkout du kit, calculée par `harness/core.ts` depuis le chemin du module. Lue par les
briefs (`standards/`), le client de l'Exécuteur et les appels `glab`.

### POOL_CONCURRENCY

Places du pool `ticket-to-pr`, communes à tous les projets : `3`, dans
[harness/pool.ts](../../harness/pool.ts). Lue par le workflow (`concurrency`) et le dispatch (budget
global).
