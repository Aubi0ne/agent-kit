# Spike — Sandcastle comme cage des runs autonomes

**Statut :** spike terminé, complété par `2026-12-05-sandcastle-2.md`. Conclusion : **GO conditionnel pour un hybride** (T3 orchestre, Sandcastle
exécute l'agent et le gate). Les décisions d'architecture restent à prendre (ADR à venir).
**Date :** 2026-12-05
**Machine :** VPS Linux 6.8, `aarch64`, Docker 29.10, 7,7 Go de RAM
**Versions :** `@ai-hero/sandcastle@0.19.0` (MIT, installé avec `--ignore-scripts`),
`@opencode/cli@2.4.2`, modèle `opencode/deepseek-v4.1-flash-free`, Bun 1.4.0, Playwright 1.65.1
**Portée :**
- clones jetables d'agent-kit (`4a572e4`) et de maisonnee ;
- aucun sudo, aucune modification d'AppArmor, de systemd ni de T3 ;
- le dépôt principal de chaque projet n'a pas été modifié (vérifié) ;
- conteneurs, réseau et images supprimés à la fin.

**Contexte :**
- la spec `docs/specs/2026-12-02-sandbox-agents-design.md` (invariants I1–I7, menaces M1–M8) ;
- le spike `docs/spikes/2026-12-02-t3-sandbox-hook.md` : T3 n'a aucun point d'insertion par run,
  d'où la cage `t3-agent` ;
- deux revues critiques (Claude puis Gemini). Elles ont conclu que remplacer T3 (option A) est une
  fausse simplification, et que la seule cible défendable est l'hybride, à mesurer avant de
  poursuivre #65 et #67.

## Question

Sandcastle peut-il remplacer la cage maison `t3-agent` (environnement T3 lié, utilisateur dédié,
unités systemd, toolchain figée dans `/opt`) ? Le spike mesure son isolation, ce qu'il demande
d'installer sur l'hôte, et la possibilité d'y enchaîner implémentation → gate → correction.

## Montage testé

- **Sandbox :** `docker()` de Sandcastle, avec les options suivantes :
  - `memory` (1,5 à 2 Go) et `pidsLimit` ;
  - `runArgs: ["--security-opt", "no-new-privileges"]` ;
  - `network: <réseau interne>`, créé par `docker network create --internal` ;
  - `env` : `HTTPS_PROXY` / `HTTP_PROXY` vers le proxy ;
  - un montage **en lecture seule** de `~/.local/share/opencode/auth.json` (jeton du provider, toléré
    par I2) ;
  - pour maisonnee, un montage en lecture seule de `~/.cache/ms-playwright`.
- **Sortie réseau :** `harness/egress-proxy.ts` **tel quel**, dans un conteneur attaché au bridge
  et au réseau interne (`--listen 0.0.0.0:3128`), avec la politique `enforce` du kit (`opencode.ai`,
  `models.opencode.ai`, `registry.npmjs.org`).
- **Images :** voir l'annexe. Une image de base de 3,0 Go (`node:24-bookworm`, git, python3, just,
  OpenCode), plus 0,6 Go pour maisonnee (Bun, dépendances système de Chromium, `docker` CLI et
  plugin compose, **sans socket**).
- **Canari :** `CANARY_SCRIPT` de `harness/sandbox.ts`, lancé par `sandbox.exec()` avec les cibles
  de `hostTargets()`. On y ajoute des sondes M8 (`.git/hooks`, `.git/config`), une sonde
  d'intégrité git (`git update-ref`) et une sonde « run voisin ».

## Résultats

| Invariant ou question | Mesure | Résultat |
| :--- | :--- | :--- |
| I1, I2 : fichiers et secrets | `~/.ssh`, `~/.config/gh`, `~/.t3`, `~/data`, `~/workspace`, home de l'humain | ✅ ENOENT partout : rien de l'hôte n'est monté, en dehors du worktree et du `.git`. |
| I2 : MCP de l'hôte | Config OpenCode de l'hôte | ✅ Non montée, donc aucun MCP `postgres` ou `sqlite` chargé (le constat AC-R4 du spike #63 disparaît). |
| I3 : sockets | docker.sock, bus de session, tailscaled, resolved, dbus système | ✅ ENOENT. |
| I4 : réseau **par défaut** (`bridge`) | 36 cibles TCP de l'hôte, métadonnées, Internet | ❌ 25 services de l'hôte joignables (dont T3), ainsi que `169.254.169.254`, et Internet en TCP, UDP et ICMP. **Le défaut de Sandcastle n'isole pas le réseau.** |
| I4 : réseau **interne + proxy** | Mêmes cibles, en direct puis via le proxy | ✅ Sortie directe : ENETUNREACH ou EAI. Passerelle du réseau interne : refusée. 43 demandes au proxy refusées (EPROXYDENIED). `opencode.ai` → 200, `example.com` → 403. |
| M8 : hooks et config git | Écriture dans `.git/hooks`, `.git/config`, `git config --local` | ✅ Sandcastle monte `hooks`, `config`, `info` et `commondir` **en lecture seule**. |
| **Intégrité git (worktree Sandcastle)** | `git update-ref refs/heads/main …` depuis la cage | ❌ **Réussit** : le `.git` commun est monté en écriture, donc la cage peut réécrire `main` ou toute branche. |
| **Run voisin (worktree Sandcastle)** | Run B contre run A, en parallèle | ⚠️ Les fichiers non commités de A sont invisibles pour B, mais **B lit les commits de A et réécrit la branche de A**. |
| **Intégrité git (clone jetable par run)** | `git clone --no-hardlinks` puis Sandcastle sur ce clone ; réécriture de `main` et `git push origin` depuis la cage | ✅ Seul le `main` du clone change : celui du projet reste **intact**. Le `push` échoue (le chemin de l'origine n'existe pas dans la cage). Clone : 1,1 s, 23 Mo. |
| M6 : gate dans la cage | `just check` via `sandbox.exec()` | ✅ agent-kit : vert en 60–63 s. maisonnee : vert en environ 25 s, après ajout de la `docker` CLI à l'image (l'étape `compose` lance `docker compose config`, qui n'a pas besoin du démon). |
| I5 : toolchain et caches | maisonnee : `just ci-setup`, `just check`, `just verify` | ✅ `bun install --frozen-lockfile` en 3 s via le proxy, qui n'a vu que `registry.npmjs.org` (64 demandes autorisées). `just verify` (build, 67 + 42 tests Playwright, captures) vert en 143 s, avec les navigateurs de l'hôte montés en lecture seule. |
| Agent réel | OpenCode crée un fichier et commite, via le proxy | ✅ 11 s, un commit, signal de fin reçu. |
| Reprise de session | `sandbox.run({ resumeSession })` sans relire le dépôt | ✅ L'agent cite le fichier et son contenu, puis commite une suite. La conversation continue entre étapes est conservée. |
| Charge | Pic mémoire par run | agent-kit : **chiffre invalidé par le spike n° 2** (environ 0,8 Go par gate : 2 gates en parallèle ≈ 1,6 Go). maisonnee : **environ 1,46 Go pendant `verify`**. |

## Conclusions

1. **Sandcastle avec un réseau interne et notre proxy satisfait I1 à I4 et M6** sur cette
   machine, sans aucune modification système. Cela remplacerait le script d'hôte de 533 lignes, les
   unités systemd, la toolchain figée et le lien T3 de 30 jours. Côté hôte, il ne reste qu'une
   image par profil de stack, un réseau Docker et le conteneur proxy.
2. **Le canari et le proxy du kit ont servi sans modification.** Ce sont les briques portables de la
   frontière, et le spike le confirme. La cage `t3-agent` n'est, elle, pas réutilisable.
3. **Deux réglages sont obligatoires :**
   - un réseau `--internal` avec le proxy, car le défaut de Docker est ouvert ;
   - un **clone jetable par run** au lieu du worktree Sandcastle du dépôt principal. L'hôte ne
     récupère ensuite que la branche du run (`git fetch <clone> <branche>`, non chronométré ici).
4. **Les objections de la revue sont levées par la mesure :**
   - la reprise de session OpenCode fonctionne ;
   - le gate tourne dans la même cage que l'agent ;
   - le provider OpenCode fonctionne avec `@opencode/cli@2.4.2`, bien que les types de Sandcastle
     soient générés pour `opencode-ai@1.19.6`.

## Dettes et risques identifiés

- **Images :** environ 3 à 3,6 Go par profil. Elles doivent suivre les versions de la stack (Bun,
  Playwright) : c'est de la maintenance déplacée, pas supprimée.
- **RAM :** `verify` de maisonnee monte à environ 1,46 Go par run. Avec `dispatch.wip: 3` (valeur
  actuelle de maisonnee), il faut plafonner chaque cage et revoir le WIP. La même contrainte existe
  déjà sur l'hôte sans cage.
- **Maturité :** Sandcastle est en 0.x et son API bouge (`interactive()` est déprécié, le package a
  été modifié le jour du spike). Il faut épingler la version et passer par un adapter fin.
- **Orphelins :** les conteneurs `sandcastle-*` doivent être balayés après un crash du moteur.
- **Visibilité :** le thread de l'agent n'est pas visible en direct dans T3. Restent les logs
  `.sandcastle/logs/` et les `ask` du workflow.
- **Non mesuré :**
  - le branchement concret dans `.t3/workflows/`, qui n'a pas de dépendances : il faut un exécuteur
    externe, avec son propre `package.json` ;
  - le rejeu après un crash au milieu d'une étape ;
  - les modèles `opencode-go/*`, au-delà du modèle gratuit ;
  - Podman et bubblewrap (bwrap est absent de l'hôte, et AppArmor restreint les user namespaces).

## Annexe — images utilisées

Image de base (`sandcastle-spike:agent-kit`) :

```dockerfile
FROM node:24-bookworm
RUN apt-get update && apt-get install -y git curl jq python3 iproute2 && rm -rf /var/lib/apt/lists/*
RUN curl --proto '=https' -sSf https://just.systems/install.sh | bash -s -- --tag 1.59.0 --to /usr/local/bin
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
RUN npm install -g @opencode/cli@2.4.2
RUN mkdir -p /home/agent/.local/share/opencode /home/agent/.local/state /home/agent/.cache /home/agent/.config && chown -R ${AGENT_UID}:${AGENT_GID} /home/agent
USER ${AGENT_UID}:${AGENT_GID}
WORKDIR /home/agent
ENTRYPOINT ["sleep", "infinity"]
```

Le dossier `.local` doit exister avant de monter `auth.json` en lecture seule. Sinon Docker le crée
en root, et OpenCode échoue sur `EACCES: mkdir ~/.local/state`.

Profil maisonnee (`sandcastle-spike:maisonnee`) :

```dockerfile
FROM sandcastle-spike:agent-kit
USER root
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s "bun-v1.4.0" && bun --version
RUN npx -y playwright@1.65.1 install-deps chromium && rm -rf /var/lib/apt/lists/*
RUN install -m 0755 -d /etc/apt/keyrings && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
 && apt-get update && apt-get install -y docker-ce-cli docker-compose-plugin && rm -rf /var/lib/apt/lists/*
USER 1000:1000
```

Création d'une cage (extrait des scripts du spike) :

```ts
const sandbox = await createSandbox({
  branch: "agent/<ticket>", cwd: "<clone jetable du run>",
  sandbox: docker({
    imageName: "<image du profil>", memory: "2g", pidsLimit: 1024, network: "<réseau --internal>",
    runArgs: ["--security-opt", "no-new-privileges"],
    env: { HTTPS_PROXY: "http://<proxy>:3128", HTTP_PROXY: "http://<proxy>:3128" },
    mounts: [{ hostPath: "~/.local/share/opencode/auth.json",
               sandboxPath: "/home/agent/.local/share/opencode/auth.json", readonly: true }],
  }),
});
const r1 = await sandbox.run({ agent: opencode("<modèle>"), prompt: "…" });        // implement
const gate = await sandbox.exec("just guard && just check");                        // gate dans la cage
const r2 = await sandbox.run({ agent: opencode("<modèle>"), resumeSession: r1.iterations[0].sessionId,
                               prompt: "<stderr du gate>" });                       // correction, même session
await sandbox.close();
```
