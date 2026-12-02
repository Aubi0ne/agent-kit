# Spike #63 — point d'insertion d'une sandbox de provider dans T3 Code

**Statut :** spike terminé — **conclusion (c)**, décision humaine ouverte (spec, question 3)
**Date :** 2026-12-02
**Machine :** VPS `Machin-claw-aubi`, Linux 6.8.0-149-generic, `aarch64`
**T3 :** `t3 v0.1.13` (`/home/dev/.t3/runtime/versions/0.1.13/t3`)
**Portée :** mesures en lecture seule, aucun paquet installé, aucun `sudo`, aucun workflow de
production modifié, aucun modèle appelé. Les livrables sont ce rapport,
`scripts/spikes/t3-provider-shim.sh`, `scripts/spikes/fake-provider.sh` et
`tests/t3-sandbox-hook.test.sh`.

## Résumé pour la décision

- T3 0.1.13 n'expose **aucun point d'insertion par run** : `ProviderInstanceConfig` porte
  `driver`, `displayName`, `accentColor`, `environment`, `enabled` et `config` ; `config` contient
  des champs globaux par instance (`binaryPath`, `launchArgs`, `homePath`, `serverUrl`…), jamais un
  `command`, des `args` ou un hook appelé au lancement d'un run.
- Le seul mécanisme documenté qui ressemble à un hook est la **politique managée**
  (`/etc/t3code/policy.json`), qui peut épingler `binaryPath`, `launchArgs` et `environment` par
  driver. Elle est **machine-wide**, exige root, et s'applique aussi aux sessions interactives.
- **OpenCode**, l'exécuteur principal des workflows, est un **daemon `opencode serve` partagé**
  (`127.0.0.1:37353`, `cwd=/home/dev`) entre la session interactive et tous les worktrees. Un shim
  `PATH` envelopperait ce daemon une fois, pas un run : il ne peut pas distinguer un run d'une
  session interactive, et son `cwd` n'est même pas le worktree.
- **Antigravity** lance un `agy acp` par projet, avec le **même** `--gemini-dir` pour tous les
  projets : l'état est partagé, et le binaire est un chemin absolu.
- **Claude** est lancé par thread avec `cwd` = workspace (Antigravity par projet) ; un shim
  conditionnel par chemin y serait techniquement possible, mais via une configuration globale et
  sans couvrir OpenCode.
- **Conclusion (c)** : seule une frontière portée par un **environnement lié** (serveur T3 dédié,
  utilisateur Unix dédié ou VM) couvre les trois moteurs. Le shim reste une brique utile — il
  préserve stdio, environnement et code de sortie — mais ce n'est pas une solution de sandbox à
  lui seul. La décision revient à l'humain (spec, question 3) : environnement lié + hôte dédié, ou
  attendre un hook T3 par run, ou replier sur un conteneur.

## 1. Méthode et limites

Mesures non destructives, sur la machine réelle :

- `ps -eo pid,ppid,user,lstart,args`, `readlink /proc/<pid>/cwd`,
  `tr '\0' '\n' < /proc/<pid>/environ`, `ss -ltnp` ;
- lecture des chaînes du binaire T3 0.1.13 (`strings`) pour reconstituer les schémas Effect ;
- `t3 policy show`, `t3 environment list`, `t3 environment link --help`, `t3 pair --help` ;
- `opencode debug config --standalone` sur une **fixture `HOME` temporaire**, pour ne pas dépendre
  de la configuration globale (qui a changé pendant le spike, cf. §6) ;
- `tests/t3-sandbox-hook.test.sh`, sans réseau, avec un faux provider et un wrapper de preuve.

Limites : aucun second environnement T3 n'existe ici (`t3 environment list` → « No linked
environments »), donc la procédure (c) est documentée et évaluée, pas exécutée de bout en bout. Le
spike ne consomme ni modèle ni crédit API ; il ne prouve pas la latence ou le coût d'un run lié.

## 2. Ce que T3 0.1.13 expose réellement

### 2.1 `ProviderInstanceConfig`

Schéma reconstitué depuis les chaînes du binaire (helpers Effect abrégés) :

```ts
ProviderInstanceConfig = Struct({
  driver: ProviderDriverKind,
  displayName: optional(TrimmedNonEmptyString),
  accentColor: optional(TrimmedNonEmptyString),
  environment: optionalKey(ProviderInstanceEnvironment),
  enabled: optionalKey(Boolean),
  config: optionalKey(Unknown),
})
```

`config` est interprété par chaque driver. Pour les trois moteurs qui nous concernent :

| Driver | Champs de `config` | Ce que cela permet |
| :--- | :--- | :--- |
| OpenCode | `binaryPath`, `serverUrl`, `serverPassword`, `customModels` | Choisir un binaire ou un **serveur OpenCode externe**, globalement pour l'instance |
| Claude | `binaryPath`, `homePath`, `launchArgs`, `autoCompactWindow`, `idleCompaction` | Choisir un binaire et ajouter des **arguments CLI** |
| Antigravity | `binaryPath`, `authMethod`, `apiKey`, `gcpProject`, `gcpLocation` | Choisir l'exécutable ACP |

Aucun de ces champs n'est un `command`, un `args` de wrapper, ni un hook évalué au début d'un run.
`environment` est une liste de variables pour le processus provider, mais elle est **globale à
l'instance** : le fichier `~/.t3/userdata/settings.json` observé contient par exemple
`providerInstances.opencode.environment = [{ name: "OPENCODE_CONFIG_CONTENT", value: "{…policies…}" }]`,
appliqué au daemon partagé.

### 2.2 Politique managée : un hook administrateur, pas un hook de run

T3 documente `t3 policy` et lit `/etc/t3code/policy.json` (Linux). Le schéma permet :

```ts
ManagedProviderInstance = Struct({
  locked: Boolean,
  environment: optionalKey(ArraySchema(Struct({ name, value }))),
  binaryPath: optionalKey(TrimmedNonEmptyString),
  launchArgs: optionalKey(TrimmedNonEmptyString),
})
```

`t3 policy show` sur la machine :

```console
$ t3 policy show
No managed policy on this machine. Every setting belongs to the user.

The running server (pid 1911955, started 2026-12-02T22:50:07.854Z) runs without a policy, as installed.
```

C'est le point d'insertion le plus proche d'un hook : il peut forcer un `binaryPath` (donc un shim)
et des variables pour **tous** les utilisateurs de la machine. Mais il ne connaît pas le run, il
exige root pour écrire le fichier, et il s'applique aux sessions interactives comme aux workflows.
Il ne répond donc pas à la condition « run enveloppé, session interactive non enveloppée ».

### 2.3 L'API de workflow ne transporte ni environnement ni commande

L'adapter `ticket-to-pr` ne passe au moteur que le workspace, le mode et le modèle :

```ts
// .t3/workflows/ticket-to-pr.ts:49
const where = {
  project: r.repo,
  workspace: { type: "existing_worktree", worktreePath: wt.path, branch: wt.branch },
  runtimeMode: "full-access",
};
```

`t3 workflow start` n'accepte que `workflow`, `--input`, `--key` et `--json` ; `t3 workflow resume`
que le run et `--json`. Il n'y a ni `--env`, ni `--command`, ni `--wrapper`. Le seul hook de
workflow est un **hook d'entrée HTTP** (`t3 workflow hooks`) qui démarre un run : il ne s'insère pas
entre T3 et le provider.

### 2.4 Pas de sandbox de provider dans le binaire

La recherche de `sandbox` dans les chaînes du binaire ne trouve que : le sandbox V8/Node, la
sandbox du navigateur headless de T3, la sandbox du SDK Cursor pour la génération de texte, et des
options de `runtimeMode`. Aucune option de type `sandbox.mode`, `wrapper`, `bwrap` ou `firejail`
n'est lue pour lancer un provider.

## 3. Le shim, prouvé transparent (AC-1, AC-2)

`scripts/spikes/t3-provider-shim.sh` reçoit le provider par **chemin absolu** dans le test (T3
résout le binaire et lance ce chemin ; un shim installé à la place du binaire résoudrait le vrai
provider en interne). Il ne consulte jamais `PATH`, puis :

- n'active le wrapper que si `cwd` est sous `$HOME/.t3/worktrees/`, sous `*/.worktrees/` (le chemin
  de `core.createWorktree`) ou si `T3CODE_WORKTREE` est fourni ;
- sinon il `exec` le provider directement, même si `T3_SANDBOX_WRAPPER` est configuré ;
- archive chaque décision et chaque ligne de commande dans `T3_SHIM_LOG` ;
- ne touche jamais stdout (le provider seul écrit sur stdout), et propage le code de sortie.

Commande de preuve (sans réseau, `HOME` temporaire, `PATH` contrôlé avec un leurre nommé
`fake-provider.sh`) :

```console
$ VERIFY_ARTIFACTS_DIR=/tmp/opencode/verify-t3 tests/t3-sandbox-hook.test.sh
== cas 1 : interactive non enveloppée
cwd=/tmp/…/workspace/agent-kit exit=0
stdout: {"ok":true,"provider":"fake","echo":{…},"sentinel":"sentinel-1","sandbox":"0"}
stderr: fake-provider request={…} fake-provider env=sentinel-1 fake-provider argv=--flag arg with space
ok   interactive non enveloppée : wrapper non exécuté (session interactive) (0)
== cas 2 : run .t3/worktrees
cwd=/tmp/…/home/.t3/worktrees/proj/run-1 exit=0
stdout: {…"sandbox":"1"}
ok   run .t3/worktrees : wrapper exécuté une fois (1)
== cas 3 : run workspace/.worktrees
cwd=/tmp/…/workspace/.worktrees/proj/run-2 exit=0
ok   run workspace/.worktrees : wrapper exécuté une fois (1)
== cas 4 : code de sortie 42
cwd=/tmp/…/home/.t3/worktrees/proj/run-1 exit=42
ok   code de sortie 42 : code de sortie (42)
…
runs=4 failures=0
OK : shim transparent, activation conditionnelle prouvée
```

Le journal contient les deux lignes `ps` qui montrent la chaîne (le shim `exec` le wrapper, donc le
PID du wrapper est celui du shim) :

```text
wrapper pid=2297884 ppid=2297882 cwd=/tmp/…/home/.t3/worktrees/proj/run-1 argv=…/fake-provider.sh --flag arg with space
2297884 2297882 bash /tmp/…/wrapper.sh …/fake-provider.sh --flag arg with space
fake-provider pid=2297890 ppid=2297884 cwd=/tmp/…/home/.t3/worktrees/proj/run-1 argv=--flag arg with space
2297890 2297884 bash …/fake-provider.sh --flag arg with space
```

Ce que le test prouve : stdin, stdout, stderr, environnement, arguments et code de sortie
traversent le shim et un wrapper qui lance le provider en enfant. Ce qu'il ne prouve pas : que T3
appelle le shim avec un `cwd` de worktree pour OpenCode — la section suivante montre le contraire.

## 4. Le moteur réel des runs (AC-R1, AC-R2, AC-R5)

Mesures du 2026-12-02 vers 23:27 UTC (PIDs au moment de la mesure).

### 4.1 OpenCode : un daemon partagé, pas un processus par run

```console
$ ps -eo pid,ppid,user,lstart,args | grep -E 'opencode serve|t3 serve'
1911955 1911940 dev Wed Dec  2 22:50:03 2026 /home/dev/.t3/runtime/versions/0.1.13/t3 serve
1912049 1911955 dev Wed Dec  2 22:50:03 2026 /home/dev/.t3/runtime/versions/0.1.13/t3 __process-launcher
2147745 1912049 dev Wed Dec  2 23:15:19 2026 /home/dev/.local/bin/opencode serve --hostname=127.0.0.1 --port=37353

$ readlink /proc/2147745/cwd
/home/dev
$ ss -ltnp | grep 37353
LISTEN 0 512 127.0.0.1:37353 0.0.0.0:* users:(("opencode",pid=2147745,fd=8))
```

Le port observé est `37353` ; la review citait `35949`, une mesure antérieure au redémarrage du
service. Le changement de port ne change pas la conclusion : c'est **un daemon par instance**, pas
un daemon par run. Le ledger de T3 confirme qu'il est lancé une fois, dans un scope
`systemd-run --user` :

```json
{"pid":2147745,"args":["serve","--hostname=127.0.0.1","--port=37353"],"port":37353,
 "command":"… systemd-run --user --scope … -- /home/dev/.local/bin/opencode serve --hostname=127.0.0.1 --port=37353"}
```

Extrait des chaînes du binaire (`packages/provider-opencode/src/server/OpenCodeRuntime.ts`) : le
serveur est lancé avec `shared: true` et reçoit `OPENCODE_CONFIG_CONTENT` depuis l'environnement de
l'instance :

```ts
const launch = yield* agentScope.wrap({
  command: input.binaryPath,
  args,
  name: "opencode",
  env: input.environment,
  shared: true,
});
// …
env: {
  ...input.environment,
  OPENCODE_SERVER_PASSWORD: serverPassword,
  OPENCODE_CONFIG_CONTENT: resolveOpenCodeConfigContent(input.environment),
}
```

La chaîne de processus de **ce run** le prouve (chaîne reconstituée avec `ps`, puis `readlink` pour
le `cwd`) : le shell qui exécute les commandes a bien `cwd=<worktree>`, mais son ancêtre est le
daemon partagé, dont le `cwd` est `/home/dev` :

```text
2299509 2163289 dev /bin/bash -c …                       cwd=/home/dev/workspace/.worktrees/agent-kit/issue-63-…
2163289 2147745 dev /home/dev/.cache/opencode/bin/opencode-pty/… daemon
2147745 1912049 dev /home/dev/.local/bin/opencode serve --hostname=127.0.0.1 --port=37353
1912049 1911955 dev /home/dev/.t3/runtime/versions/0.1.13/t3 __process-launcher
1911955 1911940 dev /home/dev/.t3/runtime/versions/0.1.13/t3 serve
```

Conséquences pour un shim `PATH` :

1. T3 résout le binaire une fois puis lance le **chemin absolu** (`/home/dev/.local/bin/opencode`).
   Un shim ajouté plus tôt dans `PATH` serait choisi à la résolution, mais il deviendrait le daemon
   lui-même : il n'envelopperait pas un run.
2. Même si on remplaçait ce chemin, le shim envelopperait **le daemon**, pas un run : le daemon
   sert la session interactive et tous les worktrees.
3. Le `cwd` du daemon est `/home/dev`, donc la détection par chemin du §3 ne s'active pas. Le
   `cwd` du worktree n'apparaît que sur le shell enfant, pas sur le processus provider.
4. La configuration (`OPENCODE_CONFIG_CONTENT`) est dans l'environnement du daemon ; elle est
   globale à l'instance, pas au run.

Seam local possible, mais pas par run : créer une **instance de provider dédiée**
(`opencode-sandbox`, T3 autorise plusieurs instances OpenCode) avec son propre `binaryPath`,
`serverUrl` et `environment`, puis router les rôles de workflow vers cette instance dans
`models.json` (le champ `ModelSpec.provider` est l'identifiant d'instance). Cela sépare les runs de
la session interactive, mais tous les runs de cette instance partagent le même daemon et donc le
même espace d'exécution ; un run peut encore lire le worktree d'un autre run. Ce n'est pas une
frontière par run.

### 4.2 Antigravity : un `agy acp` par projet, un état partagé

```console
$ ps -eo pid,ppid,user,lstart,args | grep 'agy acp'
1931798 1912049 dev Wed Dec  2 22:56:36 2026 /home/dev/.local/bin/agy acp \
  --gemini-dir /home/dev/.t3/userdata/providers/antigravity/ac0a3dfd… --app-data-dir antigravity-acp
1935892 1912049 dev Wed Dec  2 22:57:51 2026 /home/dev/.local/bin/agy acp \
  --gemini-dir /home/dev/.t3/userdata/providers/antigravity/ac0a3dfd… --app-data-dir antigravity-acp
2004013 1912049 dev Wed Dec  2 23:03:31 2026 /home/dev/.local/bin/agy acp \
  --gemini-dir /home/dev/.t3/userdata/providers/antigravity/ac0a3dfd… --app-data-dir antigravity-acp

$ readlink /proc/1931798/cwd   # /home/dev/workspace/liste-noel
$ readlink /proc/1935892/cwd   # /home/dev/workspace/voyages
$ readlink /proc/2004013/cwd   # /home/dev/workspace/finances
```

Les trois processus partagent le **même** `--gemini-dir` (`ac0a3dfd…`), donc le même état
d'authentification et de session sous `~/.t3/userdata/providers/antigravity/`. T3 les lance
directement depuis `__process-launcher`, avec un chemin absolu, et le `cwd` est le workspace du
projet. T3 passe donc le workspace comme `cwd` ; pour un run `existing_worktree`, ce serait le
worktree, et un shim conditionnel par chemin pourrait fonctionner **pour Antigravity**. Il faudrait
néanmoins le déclarer via une config globale (`binaryPath` ou politique managée), et l'état
`--gemini-dir` resterait partagé entre tous les runs.

### 4.3 Claude : un processus par thread

```console
$ ps -eo pid,ppid,user,lstart,args | grep '/home/dev/.local/bin/claude '
2303951 1911955 dev Wed Dec  2 23:29:01 2026 /home/dev/.local/bin/claude … \
  --permission-mode=bypassPermissions --add-dir=/home/dev/workspace/home-perso …
$ readlink /proc/2303951/cwd
/home/dev/workspace/home-perso
```

Le lanceur est un shell qui fait `cd -P -- <workspace>` puis
`systemd-run --user --scope … -- /home/dev/.local/bin/claude …`. Le processus est donc par thread,
avec le workspace comme `cwd`. Un shim conditionnel (ou un `binaryPath` de politique) peut
l'envelopper ; c'est le seul des trois moteurs où le chemin du run est visible sur le processus
provider. Cela ne couvre pas OpenCode, qui est l'exécuteur principal.

### 4.4 Chemins de worktrees (AC-R5)

`harness/core.ts:527` crée les worktrees du harness hors de `.t3` :

```ts
const path = join(dirname(r.repo), ".worktrees", r.name, `${slug}-${id}`);
```

Ce run est dans `/home/dev/workspace/.worktrees/agent-kit/issue-63-…` ; T3 possède aussi
`/home/dev/.t3/worktrees/agent-kit` pour ses propres worktrees. Toute détection par chemin doit donc
couvrir **les deux** : `$HOME/.t3/worktrees/…` et `…/.worktrees/…`. Le shim du §3 les couvre ; un
futur wrapper devra faire de même, sans supposer que `core.ts` vit sous `.t3`.

## 5. Utilisateur dédié, unité systemd et environnement lié (AC-R3)

### 5.1 Faisabilité côté hôte

```console
$ getent passwd t3-agent || echo absent
absent
$ getent group docker
docker:x:988:dev
$ stat -c '%A %U:%G %n' /home/dev /home/dev/workspace /home/dev/.local/share/pnpm /home/dev/.cache/uv
drwxr-x--- dev:dev /home/dev
drwxrwxr-x dev:dev /home/dev/workspace
drwxrwxr-x dev:dev /home/dev/.local/share/pnpm
drwxrwxr-x dev:dev /home/dev/.cache/uv
$ du -sh /home/dev/.local/share/pnpm /home/dev/.cache/uv /home/dev/.cache/pnpm
3.7G  /home/dev/.local/share/pnpm
639M  /home/dev/.cache/uv
141M  /home/dev/.cache/pnpm
```

Un compte `t3-agent` n'existe pas ; le créer est une décision d'hôte (`useradd`, root). Les points
durs sont mesurables :

- `/home/dev` est `750 dev:dev` : un autre utilisateur ne peut même pas le traverser. Il faut des
  ACL, un home dédié sous `/var/lib/t3-agent`, ou un montage.
- Les worktrees sont créés sous `/home/dev/workspace/.worktrees` en `dev:dev` ; `t3-agent` doit y
  écrire, ou le harness doit créer les worktrees ailleurs. Le `.git` commun
  (`/home/dev/workspace/agent-kit/.git`) doit être accessible en écriture pour les objets/refs/index,
  mais `hooks/` et `config` doivent rester en lecture seule, sinon l'agent peut poser un hook qui
  s'exécute plus tard hors sandbox.
- Les caches pnpm/uv (3,7 G + 639 M + 141 M) sont en `dev:dev`. Un `t3-agent` doit avoir ses propres
  caches (téléchargement réseau à chaque image) ou des ACL de groupe ; monter ceux de `dev` en
  écriture partagée affaiblit la frontière.
- Node (nvm), Bun et Just vivent aussi sous `/home/dev` ou `/usr/local` ; `ProtectHome=yes` et le
  `750` sur `/home/dev` imposent de les remonter explicitement ou de les installer système pour que
  `just check` reste identique dans la frontière.
- `dev` est dans le groupe `docker` (uid effectif root via le socket). `t3-agent` ne doit pas y être ;
  il perd alors Docker, ce qui peut casser un `just check`/`verify` qui en dépend.

### 5.2 Unité systemd système (schéma, non appliqué)

`systemd 255` ; `systemd-run --user` refuse bien les propriétés de fichiers, mais accepte
`IPAddressDeny` :

```console
$ systemd-run --user --scope -p ProtectHome=tmpfs true
Unknown assignment: ProtectHome=tmpfs
$ systemd-run --user --scope -p InaccessiblePaths=/var/run/docker.sock true
Unknown assignment: InaccessiblePaths=/var/run/docker.sock
$ systemd-run --user --scope -p IPAddressDeny=127.0.0.0/8 true
$ echo $?
0
```

Une unité **système** (root) peut donc porter la frontière, par exemple :

```ini
[Service]
User=t3-agent
Group=t3-agent
ProtectHome=yes
PrivateTmp=yes
NoNewPrivileges=yes
InaccessiblePaths=/var/run/docker.sock
IPAddressDeny=127.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10
StateDirectory=t3-agent
CacheDirectory=t3-agent
BindPaths=/srv/agent-worktrees
```

Limites : `ProtectHome=yes` cache `/home`, donc les worktrees, le `.git` et les toolchains doivent
être déplacés ou remontés explicitement ; `IPAddressDeny` sur loopback coupe le contrôle T3 si le
serveur T3 n'est pas dans la même unité ; il faut autoriser le port de contrôle (Tailscale/LAN) et
les API des providers. C'est faisable, mais c'est un produit d'hôte à maintenir, pas un réglage.
Aucune de ces actions n'a été appliquée.

### 5.3 Environnement lié : la seule frontière par run

`t3 environment link` existe et est documenté :

```console
$ t3 environment list
No linked environments.

$ t3 environment link --help
USAGE
  t3 environment link [flags] [<url>]
FLAGS
  --pairing-code string   A pairing code from the other environment (`t3 pair` there).
  --access choice         read-only, approval-required, auto-accept-edits, auto, full-access
```

Procédure : sur l'environnement cible, lancer un serveur T3 sous `t3-agent` (ou dans une VM), y
cloner le projet et vérifier `just check` ; sur l'environnement principal, `t3 pair` sur la cible
puis `t3 environment link <url> --pairing-code <code> --access full-access`. Les runs des workflows
peuvent alors être exécutés là, avec l'utilisateur et les limites de cet environnement.

Limites : il faut un second serveur T3 (machine, VM ou au moins unité système), le projet et ses
dépendances sur la cible, la synchronisation des worktrees/artefacts/PR, les jetons provider des
deux côtés, et l'entretien de l'image. `--access` est un plafond de mode d'exécution, pas une
sandbox : la frontière vient de l'hôte cible (utilisateur, unité, réseau), pas de T3. C'est
pourquoi (c) et (R3) sont complémentaires : environnement lié **plus** hôte contraint.

## 6. MCP OpenCode des runs autonomes (AC-R4)

Au moment de la mesure initiale (23:20 UTC), la configuration globale
`~/.config/opencode/opencode.json` activait plusieurs MCP, dont `postgres` (qui fait des
`docker exec` dans des bases) et `sqlite` (qui scanne `/home/dev`), tous deux `enabled: true`. Le
fichier a changé pendant le spike (hors de ce worktree) ; la preuve ci-dessous utilise donc une
**fixture `HOME` temporaire**, pour ne pas dépendre de cet état live.
Un run ne doit pas charger ces deux MCP.

Preuve sur la fixture (`HOME` temporaire, `XDG_CONFIG_HOME` explicite) :

```console
$ # A. référence : MCP globaux actifs
$ env -u XDG_CONFIG_HOME HOME=…/home opencode debug config --standalone
…/home/.config/opencode/opencode.json  {"postgres":{"disabled":false,…},"sqlite":{"disabled":false,…}}

$ # B. inline SANS type/command (la recommandation de la 1re version de ce rapport)
$ env -u XDG_CONFIG_HOME HOME=…/home \
    OPENCODE_CONFIG_CONTENT='{"mcp":{"postgres":{"enabled":false},"sqlite":{"enabled":false}}}' \
    opencode debug config --standalone
…/home/.config/opencode/opencode.json  {"postgres":{"disabled":false,…},"sqlite":{"disabled":false,…}}
# pas de source (inline) : le bloc mcp a été écarté ; exit 0, stderr vide

$ # C. inline AVEC type/command
$ env -u XDG_CONFIG_HOME HOME=…/home \
    OPENCODE_CONFIG_CONTENT='{"mcp":{"postgres":{"type":"local","command":["/bin/true"],"enabled":false},"sqlite":{"type":"local","command":["/bin/true"],"enabled":false}}}' \
    opencode debug config --standalone
…/home/.config/opencode/opencode.json  {"postgres":{"disabled":false,…},"sqlite":{"disabled":false,…}}
(inline)                               {"postgres":{"disabled":true,…},"sqlite":{"disabled":true,…}}
```

**Piège 1 — rejet silencieux** : une entrée `mcp` sans `type` et `command` est **écartée
silencieusement** : `opencode debug config` sort 0, stderr vide, le bloc `mcp` disparaît de la
source inline (ou du fichier projet), et les MCP globaux restent actifs. Les `policies` du même
`OPENCODE_CONFIG_CONTENT` sont, elles, conservées. Toute config de run doit donc inclure `type` et
`command` — même pour désactiver, avec `"command":["/bin/true"]` — et être vérifiée par
`opencode debug config --standalone` (source `(inline)` ou fichier projet).

**Piège 2 — `XDG_CONFIG_HOME`** : il a la préséance sur `HOME/.config`. Mesuré avec un `HOME`
temporaire et `XDG_CONFIG_HOME=/home/dev/.config` : c'est bien
`/home/dev/.config/opencode/opencode.json` qui est lu. Pour #64, un `HOME` temporaire ne suffit
donc pas à isoler la config OpenCode : fixer `XDG_CONFIG_HOME` explicitement (ou passer par
`OPENCODE_CONFIG_CONTENT` / un daemon dédié).

Trois voies, par ordre de solidité :

1. **Profil d'instance dédiée** (recommandé pour #64) : créer `opencode-sandbox` (T3 autorise
   plusieurs instances OpenCode) avec un `OPENCODE_CONFIG_CONTENT` qui conserve les politiques et
   désactive les MCP **avec les champs obligatoires** :

   ```json
   {
     "policies": ["…politiques T3 existantes…"],
     "mcp": {
       "postgres": {"type": "local", "command": ["/bin/true"], "enabled": false},
       "sqlite": {"type": "local", "command": ["/bin/true"], "enabled": false}
     }
   }
   ```

   Dans `~/.t3/userdata/settings.json`, cela donne
   `environment = [{ name: "OPENCODE_CONFIG_CONTENT", value: "<ce JSON>" }]` ; router ensuite les
   rôles de workflow vers `provider: "opencode-sandbox"` dans `models.json`. Les sessions
   interactives restent sur `opencode` et gardent leurs MCP. C'est global à l'instance, donc pas
   par run, mais c'est un profil net et réversible.
2. **Config projet dans le worktree** : le harness écrit un `opencode.json` (ou
   `.opencode/opencode.json`) avec les mêmes champs obligatoires :

   ```json
   {"mcp":{"postgres":{"type":"local","command":["/bin/true"],"enabled":false},"sqlite":{"type":"local","command":["/bin/true"],"enabled":false}}}
   ```

   OpenCode le charge par répertoire de session (prouvé ci-dessus). C'est le plus proche du
   « par run », mais l'agent peut modifier le fichier, il faut l'exclure de `git status`
   (`info/exclude`) et vérifier que le daemon partagé recharge la config du projet ; à valider
   dans #64.
3. **`serverUrl` + daemon externe** : `OpenCodeSettings.serverUrl` pointe l'instance vers un daemon
   lancé par le harness avec son propre `OPENCODE_CONFIG_CONTENT`. C'est global à l'instance, pas
   par run : tous les runs de l'instance partagent le daemon. Utile pour isoler les runs de
   l'interactif, insuffisant pour séparer deux runs.

Le point important : `OPENCODE_CONFIG_CONTENT` est déjà utilisé par T3 pour les politiques de
provider ; une surcharge doit **conserver** ces politiques (ou utiliser le profil d'instance) et ne
pas se contenter de remplacer la valeur. La modification de la config globale n'est pas une option
du spike : elle affecte la session interactive et n'est pas réversible par run.

## 7. Conclusion : (c)

**(a) est réfuté** : le shim `PATH` n'est pas un point d'insertion T3. Il est transparent quand on
l'appelle (stdio, environnement, code de sortie prouvés), mais T3 lance un chemin absolu ; pour
OpenCode, il envelopperait un daemon partagé dont le `cwd` est `/home/dev`, pas un run.

**(b) est trop absolu** : T3 n'offre pas de hook **par run**, mais il offre un hook
**administrateur** documenté (politique managée `/etc/t3code/policy.json`) et des champs
d'instance (`binaryPath`, `launchArgs`, `environment`, `serverUrl`) qui permettent un profil
global. Ces mécanismes ne distinguent pas un run d'une session interactive et ne séparent pas deux
runs OpenCode.

**(c) est la seule réponse qui couvre les trois moteurs** : un **environnement lié** exécute les
runs sur un serveur T3 distinct, sous un utilisateur/une unité/un hôte que l'humain contrôle. La
frontière n'est pas fournie par T3 : elle doit être construite sur l'environnement cible
(utilisateur `t3-agent`, unité système avec `ProtectHome`/`PrivateTmp`/`InaccessiblePaths`/
`IPAddressDeny`, ou VM/conteneur), puis reliée par `t3 environment link`. La procédure et les
limites sont au §5 ; elle n'a pas été exécutée ici faute de second environnement.

**Décision qui revient à l'humain (spec, question 3)** : choisir entre

- (c) environnement lié + hôte dédié (`t3-agent` ou VM), avec le coût toolchain/caches/.git décrit
  au §5 ;
- demander un hook T3 par run (variable d'environnement de run ou `binaryPath` contextuel) et
  attendre une version qui l'expose ;
- replier sur un conteneur par run (option B de la spec), qui déplace le problème de toolchain mais
  donne une frontière uniforme.

Le shim et le test de ce spike restent utiles pour la variante « Claude par thread » (et, avec
réserve, « Antigravity par projet ») et comme preuve que stdio/exit peuvent traverser un wrapper ;
ils ne doivent pas être présentés comme une sandbox tant que la frontière n'est pas portée par un
environnement ou un conteneur.

## 8. Reproduire

```console
# Preuve stdio/exit du shim (aucun réseau, aucun modèle)
VERIFY_ARTIFACTS_DIR=/tmp/opencode/verify-t3 tests/t3-sandbox-hook.test.sh

# Moteurs réels
ps -eo pid,ppid,user,lstart,args | grep -E 'opencode serve|agy acp|/claude '
for p in <pids>; do readlink /proc/$p/cwd; done
ss -ltnp | grep opencode
t3 --version
t3 policy show
t3 environment list

# MCP sur une fixture HOME temporaire (ne touche pas la config globale)
HOME=/tmp/opencode/mcp-fixture/home OPENCODE_CONFIG_CONTENT='' \
  opencode debug config --standalone
```

Artefacts de la preuve : `$VERIFY_ARTIFACTS_DIR/t3-sandbox-hook.log` (quatre exécutions, codes 0,
0, 0, 42, lignes `ps` et décisions du shim).
