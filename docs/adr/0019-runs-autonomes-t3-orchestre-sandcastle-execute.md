# Runs autonomes : T3 orchestre, Sandcastle exécute chaque run dans sa cage

Précise ADR 0001 et ADR 0010 pour les runs autonomes. T3 n'offre aucun point d'insertion par run
(spike `2026-12-02-t3-sandbox-hook.md`). La seule frontière possible avec T3 seul était donc une
**cage d'hôte** : un second serveur T3 sous un utilisateur dédié, confiné par systemd. Ce choix
avait trois défauts :
- du provisioning OS dans le kit (script root, toolchain figée, lien T3 de 30 jours), contre
  ADR 0010 ;
- aucune isolation entre deux runs (un seul daemon OpenCode) ;
- un gate qui exécutait toujours sur l'hôte du code écrit par l'agent (M6).

Deux spikes (`2026-12-05-sandcastle.md` et `-2.md`) ont mesuré l'alternative retenue.

**T3 reste le moteur durable** : journal, `ask`, reprise, dispatch, routage des modèles. **Un
exécuteur externe exécute l'agent et le gate.** C'est un package Node séparé, avec
`@ai-hero/sandcastle` épinglé à la version exacte. Les `step()` de l'adapter T3 l'appellent par un
contrat JSON (stdin → dernière ligne de stdout). Chaque run obtient :

- **Un clone jetable**, et non un worktree du dépôt principal. Le `.git` commun monté en écriture
  laisserait la cage réécrire `main` et les branches des autres runs.
- **Une cage Docker par phase active** :
  - `network: none`, `capDrop ALL` (sauf `CHOWN`), `no-new-privileges` ;
  - plafonds mémoire et nombre de processus ;
  - labels de run, pour balayer les orphelins ;
  - un `auth.json` dédié en lecture seule, qui ne contient que la clé du fournisseur de l'agent.
- **Une seule sortie réseau** : le proxy allowlist du kit, qui tourne **sur l'hôte** (il y voit les
  adresses de l'hôte, ce qui ferme le SSRF) et est exposé dans la cage par un socket Unix. Il est
  **coupé pendant le gate** (Q8 de la spec).
- **Tout le code du projet tourne dans la cage** : `ci-setup`, `guard`, `check`, `mutate`,
  `verify` et `risk.mjs`. L'hôte ne reçoit que des **données** : du JSON validé, un `git bundle`
  importé par `git fetch`, et des fichiers réguliers copiés.
- **Aucune cage vivante pendant un `ask`.** L'étape suivante recrée une cage sur le même clone et
  reprend la conversation par `resumeSession`.

**La frontière entre le kit et le Home suit ADR 0010.**
- **Dans le kit :** le contrat (invariants I1–I7), le canari, le proxy, l'exécuteur générique et
  l'adapter.
- **Dans le Home :** les données d'instance et d'hôte, c'est-à-dire la politique d'egress, les
  images par profil de stack, le fichier d'authentification dédié et le WIP par projet.
- **Le kit ne contient plus aucun provisioning système.**

Status: proposed

Considered Options:
- **Cage d'hôte `t3-agent`** (environnement T3 lié, utilisateur dédié, systemd, proxy) : construite
  jusqu'à #66 puis abandonnée. Pas d'isolation entre runs. Le gate restait hors de la cage sans un
  canal ad hoc entre l'hôte et la cage (#65). 533 lignes de script root dans le kit.
- **Sandcastle à la place de T3 pour les runs autonomes :** rejeté. On perdrait le journal durable,
  les `ask`, la reprise et le dispatch. Il faudrait les recoder, donc plus de sur-mesure, pas moins.
- **Le worktree Sandcastle sur le dépôt principal :** rejeté. La cage réécrit `refs/heads/main` et
  la branche d'un run voisin (mesuré).
- **Le proxy dans un conteneur sur le réseau `bridge` :** rejeté. Il ne voit pas l'IP publique de
  l'hôte (SSRF par un nom DNS) et il est joignable par tous les conteneurs du VPS.
- **Assouplir Q8 (le gate garde l'allowlist) :** rejeté. Couper le proxy pendant le gate ne coûte
  rien, et `just check` passe hors réseau (agent-kit et maisonnee).
- **bubblewrap ou Podman :** pas maintenant. bwrap est absent de l'hôte et AppArmor restreint les
  user namespaces. Ce sont des providers Sandcastle, donc ils restent possibles sans changer le
  contrat.
- **Attendre les sandboxes Docker de T3** (pingdotgg/t3code#15350) : la PR n'est pas mergée, elle
  ne couvre pas OpenCode, et elle vise l'isolation des ports, pas la sécurité.

Consequences:
- **Suppressions :** `docs/runbooks/sandbox-host-setup.sh`, `.t3/workflows/sandbox-probe.ts` et la
  sonde `t3 environment list`. #65 et #67 sont remplacés par les tickets de l'exécuteur.
- **`harness.json`** déclare une **exigence** (`required`, `network`, `profile`), pas un outil ;
  `environment` disparaît de `SANDBOX_KINDS`. Les quatre appels à `t3` de `harness/core.ts`
  (environnement, attente humaine, runs actifs, démarrage) passent dans l'adapter, conformément à
  ADR 0001.
- **Le canari** gagne un mode « namespace » (le home de l'humain est absent, ENOENT), des sondes
  M8 et une sonde de l'IP publique via le proxy. Il est lancé par `exec` dans la cage, sans modèle.
- **Le processus qui orchestre garde le groupe `docker`**, ce qui équivaut à root sur l'hôte. Ce
  n'est acceptable que parce que tout le code du projet reste dans la cage et que l'hôte ne
  manipule que des données.
- **Maintenance déplacée, pas supprimée :**
  - une image par profil (environ 1,4 Go sur une base slim) qui suit Bun et Playwright ;
  - Sandcastle en 0.x, épinglé, avec un test de contrat de l'exécuteur. Exemple : `--variant` est
    refusé par OpenCode 2.4 et il faut écrire `modèle#variante` ;
  - le balayage des conteneurs orphelins.
- **Coût mesuré :**
  - environ 0,8 Go par gate agent-kit, environ 1,5 Go par `verify` maisonnee ; le WIP de chaque
    projet suit la RAM de l'hôte (maisonnee : `wip: 1`) ;
  - la création d'une cage prend environ 1 s, et le clone environ 1 s pour 23 Mo ;
  - le thread de l'agent n'est plus visible en direct dans T3 (logs et `ask` seulement) ;
  - les corrections reprennent la même conversation.
- **L'invariant I6 de la spec devient :** « T3 reste le moteur ; la cage est fournie par l'exécuteur
  et ne duplique pas l'état de T3 ».
