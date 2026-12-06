# Runs autonomes : T3 orchestre, Sandcastle exécute chaque run dans sa cage

Précise ADR 0001 et ADR 0010 et amende ADR 0009. T3 n'offre aucun point d'insertion par run
(spike `2026-12-02-t3-sandbox-hook.md`). Sa seule frontière, une cage d'hôte (`t3-agent`), mettait
du provisioning système dans le kit, n'isolait pas deux runs l'un de l'autre et laissait le gate
exécuter sur l'hôte du code de l'agent. Les spikes `2026-12-05-sandcastle.md` et `-2.md` ont mesuré
l'alternative retenue.

**T3 reste le moteur durable** : journal, `ask`, reprise, dispatch, routage des modèles. Un
**Exécuteur** externe fait tourner l'agent et le code du Projet. C'est un package Node avec
`@ai-hero/sandcastle` épinglé à la version exacte, que les `step()` de l'adapter appellent par un
contrat JSON.

- **Le run travaille sur un clone jetable**, jamais sur un worktree du dépôt principal : un `.git`
  commun laisserait la cage réécrire `main` et les branches voisines.
- **Une Cage par phase active**, sans privilèges, sans réseau direct, plafonnée et étiquetée par
  run. Elle ne reçoit qu'un fichier d'authentification dédié : une clé, plafonnée en quota, que
  l'agent peut lire (limite assumée d'I2).
- **Une seule sortie réseau** : le proxy allowlist du kit, qui tourne sur l'hôte et est exposé par
  un socket Unix. Il est coupé pendant le gate (Q8).
- **Aucun code non mergé n'est exécuté sur l'hôte.** `ci-setup`, `guard`, `check`, `mutate` et
  `verify` tournent dans la cage, contre un SHA de base figé. L'hôte ne reçoit que du JSON validé,
  un `git bundle` et des fichiers réguliers. Le risque qui ouvre une PR sans humain est recalculé
  sur l'hôte après import, par le `risk.mjs` du commit de base.
- **Aucune cage vivante pendant un `ask`** : la suite recrée une cage sur le même clone et reprend
  la conversation.
- **Ménage du disque** : le clone est gardé pendant un `ask`, supprimé dès qu'un run réussit, et
  7 jours après un échec ou un abandon. On garde les deux derniers tags d'image par profil.

**Frontière (ADR 0010).** Le kit porte le contrat (I1–I7), le **Canary** de la cage, le proxy, l'adapter et
l'Exécuteur (`executors/sandcastle/`). Le Home porte la politique d'egress, les images par profil,
le fichier d'authentification et le plafond de runs simultanés de la machine ; un Projet peut
demander moins, jamais plus. **ADR 0009 est amendé** : l'Exécuteur est le seul code du kit qui a
des dépendances. Il s'installe sur l'hôte seulement, et `just check` ne l'exige jamais.
`weekly-retro`, dont l'agent lit le Home, sera traité par un ticket séparé.

Status: proposed

Considered Options:
- **Cage d'hôte `t3-agent`** (environnement T3 lié, systemd) : construite jusqu'à #66, puis
  abandonnée (#65 et #67 gelés).
- **Sandcastle à la place de T3 :** il faudrait recoder le journal, les `ask`, la reprise et le
  dispatch.
- **Worktree Sandcastle sur le dépôt principal, ou proxy en conteneur :** rejetés après mesure. Le
  premier laisse réécrire `main` ; le second ne voit pas l'IP de l'hôte (SSRF).
- **Non retenus pour l'instant :** assouplir Q8 (couper le proxy ne coûte rien), bubblewrap et
  Podman (d'autres providers, même contrat), les sandboxes Docker de T3 (pingdotgg/t3code#15350,
  non mergée au 2026-12-05).

Consequences:
- **Suppressions :** le script d'hôte, `sandbox-probe`, et les appels à la CLI `t3` de
  `harness/core.ts`, qui passent dans l'adapter. `harness.json` déclare une exigence (`required`,
  `network`, `profile`) et non plus un outil (`kind`).
- **L'orchestrateur garde le groupe `docker`**, ce qui équivaut à root : acceptable tant que la
  règle « aucun code non mergé sur l'hôte » tient.
- **La maintenance est déplacée** : les images suivent les stacks, et Sandcastle 0.x est couvert par
  un test de contrat. On perd le fil de l'agent en direct dans T3. I6 devient : « T3 reste le
  moteur ; la cage est fournie par l'Exécuteur ».
- **Critères d'acceptation des PR de mise en œuvre** : le **Canary** de la cage évalué dans une vraie cage ;
  `check`, `mutate` et `verify` de maisonnee hors réseau ; un `ask` entre deux cages ; un crash de
  T3 au milieu d'un step ; la récolte d'un dossier de preuves réel.
