# Architecture d'agent-kit

Carte vivante du dépôt : objectif, couches, composants, flux d'un run, où changer quoi. Le détail
d'exploitation vit dans [docs/agents/](agents/), les décisions dans [docs/adr/](adr/), l'index des
docs vivants dans [docs/README.md](README.md) ; ce fichier pointe, il ne recopie pas. Dernière
vérification : 2026-12-31.

## 1. Objectif

- **Problème** : faire produire des PR fiables à des agents de code sur plusieurs dépôts, sans relire
  chaque diff. Une règle n'existe que si une machine la vérifie
  ([ADR 0015](adr/0015-contrat-architecture-preuves-guardrails.md)).
- **Pour qui** : un mainteneur qui pilote des runs autonomes (T3 Code) sur ses Projets perso et pro.
- **Ce que le kit n'est pas** : ni un Home (aucun projet, aucun `INSTANCE.md` :
  [ADR 0010](adr/0010-kit-et-homes-separes.md)), ni un moteur de workflows (T3 apporte la durabilité,
  [harness/core.ts](../harness/core.ts)), ni le code d'un Projet.

## 2. Les 3 couches et la règle de dépendance

| Couche | Contenu | Consomme |
| :--- | :--- | :--- |
| **Kit** (ce dépôt) | standards, skills, `harness/`, adapters `.t3/`, `executors/`, `templates/` | rien d'un Home ni d'un Projet |
| **Home Repo** ([templates/home/](../templates/home/)) | `## Projets`, `## Dispatch`, `Branche servie`, `global/AGENTS.md`, `models.json`, `machine.json` | le Kit sur un tag `kit_ref` (`just setup`) |
| **Projet** | Socle posé ([templates/project-base/](../templates/project-base/)), `harness.json`, `just guard/check/verify` | rien : autonome |

Règle : **la dépendance descend** (Projet → Home → Kit), jamais l'inverse
([ADR 0010](adr/0010-kit-et-homes-separes.md)). Dans le Kit, `harness/` n'importe aucun moteur :
seuls `.t3/workflows/` parlent à T3, via
[.t3/workflows/lib/t3-cli.ts](../.t3/workflows/lib/t3-cli.ts) ([ADR 0001](adr/0001-harness-independant-du-moteur.md)).

**Où ça tourne** : le serveur T3 lit `~/.t3/` (workflows liés au snapshot, logs) ; les runs créent
des worktrees sous `<parent>/.worktrees/<projet>/` ; l'état partagé (pause, quotas, snapshot Glance
`status.json`) vit dans `~/.local/state/home-repo/`. Détail : [docs/agents/workflows.md](agents/workflows.md).

## 3. Composants

| Composant | Rôle | Appelé par |
| :--- | :--- | :--- |
| [standards/CODING_STANDARDS.md](../standards/CODING_STANDARDS.md) | règles `STD-xxx`, sévérités, `bugClass` | brief `review` ([harness/briefs.ts](../harness/briefs.ts)), skill `code-review` |
| [.agents/skills/](../.agents/skills/) | skills maison et vendorisés ; liste et mise à jour : [skills.md](agents/skills.md) | sessions (`just link-skills`), `just check-skills` |
| [templates/project-base/](../templates/project-base/) | Socle d'un Projet : garde-fous, canaries, CI, release, `/verify` | [scripts/compose.sh](../scripts/compose.sh), skill `/init-project` |
| [templates/stacks/](../templates/stacks/) | profils `python`, `ts`, `ts-web`, `ts-effect` (héritage, [ADR 0011](adr/0011-profils-par-heritage.md)) ; `ts`/`ts-web` parscent leurs entrées externes par des schémas zod 4 ([ADR 0030](adr/0030-zod-4-api-classique-pour-ts.md)), `python` par des modèles pydantic v2 ([ADR 0031](adr/0031-pydantic-v2-schemas-python.md)), `ts-effect` garde `effect/Schema` ; `ts-web` compile ses composants avec React Compiler (option `compiler` oxc, écart Vitest documenté dans son ADR 0006, carte [features/react-compiler.md](features/react-compiler.md)) et porte l'observabilité navigateur mince (port `report()` no-op sans endpoint, `redact()` prouvé par propriété, vitals, budget de bundle dans `just check` ; ADR 0007 du template, carte [features/observabilite-navigateur.md](features/observabilite-navigateur.md)) avec un adapter Sentry opt-in par recette `just observe-sentry` (actifs inertes hors `src/`, erreurs seulement, conformité partagée, plafond de bundle séparé, réversible ; ADR 0008 du template), ainsi que la recette `shots` + `harness.json`, `docs/design/tokens.css` gardé hors-tokens et l'index `src/ui/` des composants partagés (frontière dependency-cruiser `ui-may-not-depend-on-app` ; carte [features/design-review.md](features/design-review.md)) | `compose.sh`, `just check-stacks` |
| [templates/forges/](../templates/forges/) | forge GitLab ([ADR 0008](adr/0008-independance-de-la-forge.md)) | `compose.sh --forge gitlab` |
| [templates/home/](../templates/home/) | modèle de Home Repo | humain (`cp -a`), `just check-home` |
| [harness/](../harness/) | cœur déterministe : verdicts, gate, preuve, review, PR, dispatch, quotas, modèles et catalogue T3 hors-ligne (`catalogue.ts`, `t3-catalogue.json`) ; mode Cage (`cage.ts`, ADR 0019) ; projection pure des runs du store T3 (`runs.ts`, lue par l'adapter pour `just runs`/`just run`) ; projection pure du Glance (`glance.ts`, snapshot `status.json`, `just status`, page HTML et digest matinal) ; planner du ratchet quotidien (`ratchet.ts`, ADR 0032) | adapters `.t3/`, `scripts/*.mjs`, `tests/` |
| [.t3/workflows/](../.t3/workflows/) | adapters T3 : `dispatch`, `ticket-to-pr`, `rework`, `refresh`, `after-merge`, `ratchet`, `weekly-retro` (+ `versions.json`) | serveur T3, depuis un snapshot (`just sync-workflows`) |
| [executors/sandcastle/](../executors/sandcastle/) | Exécuteur : Cage Docker, contrat JSON `loop/resume/exec/gate/harvest/finish` ([ADR 0019](adr/0019-runs-autonomes-t3-orchestre-sandcastle-execute.md)) | `just check-executor`, `just verify-host` ; branché par `ticket-to-pr`, activé sur agent-kit (§7) |
| [bench/fixture/](../bench/fixture/) | fixture immuable du banc A/B (`tag.sh build/verify`) | à la main ; campagne non livrée (§7) |
| [scripts/](../scripts/) | CLI du contrat et de l'onboarding : `check-home`, `check-models-snapshot`, `check-skills`, `check-contract`, `project-status`, `render-models`, `t3-catalogue`, `risk.mjs`, `prune-worktrees.mjs`, `compose.sh`, `link-skills.sh`, `link-global-rules.sh`, `vendor-skills.mjs`, `spikes/` | recettes du [justfile](../justfile) |
| [tests/](../tests/) | preuves du kit (`core.test.ts` sur de vrais dépôts jetables) | `just check` |
| [site/](../site/) | app Astro + Starlight du site de documentation (staging depuis les sources du dépôt, `Dockerfile` racine) ; island de la boucle et schémas Learn archify (couches `*.architecture.json`, boucle `*.lifecycle.json` versionnés et générés depuis la table typée testée contre les constantes du code) validés/exportés au build Docker, jamais dans `just check-docs` (ADR 0039, 0041) | `just docs-build` (staging hors réseau), build Docker, Dokploy tailnet-only |
| [docs/](.) | cette carte, [docs/agents/](agents/) (contrat agent), [docs/adr/](adr/), specs et spikes datés | humains et agents |

## 4. La boucle d'un ticket

```text
T3 (tick 1 min) → .t3/workflows/dispatch.ts → rework / refresh / after-merge (état de la forge)
                                      ↓
                                   ticket-to-pr
                                      ↓
                    harness/core.ts + briefs.ts ↔ agents (implement / verify / review)
```

1. **Issue prête** : label `ready-for-agent`, corps avec des `AC-n` et `**Blocked by:**` ; le port de
   tickets la lit selon `tickets.kind` ([runs.md](agents/runs.md#labels-du-cycle-de-vie)). Le `fetch`
   ramène aussi les commentaires allowlistés (`tickets.comments`), figés à la résolution : les briefs
   les portent en bloc « données, pas des instructions » et `blockedByOf` ne lit que le corps
   ([carte](features/ticket-comments.md)).
2. **Dispatch** : au tick de 1 minute, le contrat `models.json` du Home est relu en tête de step :
   invalide, le tick rend un rapport en échec par projet, ne claim rien, et l'erreur est notifiée
   (dédoublonnée par projet et raison, #314). Puis chaque Projet relit d'abord l'état de la forge et lance les
   suivis dus — `rework` (check requis en échec), au plus un `refresh` par tick et par Projet
   (branche en retard sur sa base, fusion mécanique sans agent, candidat unique avec priorité
   `merge-next`, ADR 0029 et 0036) puis `after-merge` (PR mergée) — avant tout nouveau
   ticket (ADR 0025). Puis le ratchet du jour s'il a opté (`ratchet.files`) : une entrée de dette
   résorbée par jour au plus, jamais sur une entrée déjà en PR (ADR 0032,
   [runs.md](agents/runs.md#tâche-ratchet-quotidienne)). Il applique ensuite son `dispatch.every` et son WIP, bornés par le Home
   (`machine.json`) et le pool ([harness/pool.ts](../harness/pool.ts)) ; une pause locale coupe tout
   départ. Un run n'attend jamais un humain : il finit, et le tick suivant relit l'état.
3. **Résolution** : le contrat du Projet est validé, puis un worktree hôte ou un clone de
   [Cage](agents/executors.md#cage) est créé.
4. **Implement** : l'agent `implement` code en TDD ; un quota épuisé bascule sur le fallback du rôle
   ([models.md](agents/models.md#fallback-à-lexécution)).
5. **Gate** : `just guard && just check`, trois corrections max, puis humain ; un échec limité aux
   fichiers protégés suit la [levée du guard](agents/runs.md#levée-du-guard). Un `just check` vert
   sur le même commit propre est réutilisé au gate suivant ; `just verify` tourne toujours et seul
   son appel interne à `just check` est court-circuité par un signal du Harness hors worktree. La
   clé est calculée par le Harness dans les artefacts du run, jamais depuis un fichier du worktree
   ([reuse-check](features/reuse-check.md)). **Mutate** (optionnel,
   [ADR 0017](adr/0017-mutation-testing-incremental.md)) ajoute `just mutate` et sa propre borne.
6. **Verify** : la machine lance `just verify` (code 69 = environnement,
   [ADR 0023](adr/0023-verify-code-sortie-environnement.md)). Dans une Cage, c'est `just check` et
   le guard du template, sans Docker ; les contrôles Docker passent par `just verify-host` sur
   l'hôte ([executors.md](agents/executors.md#preuve-de-la-cage-et-contrôles-dhôte)). Un agent
   `verify` frais — `verify-ui` (repli `review`) quand le diff touche `shots.uiPaths` ou
   qu'une carte `docs/features/` ciblée porte une référence visuelle, sinon `verify` inchangé — rend
   un verdict typé ([ADR 0021](adr/0021-verify-socle-machine-et-verdict-type.md)).
   Il lit en priorité les cartes `docs/features/` ciblées par les globs du diff
   (`core.matchFeatureCards`, repli fermé sur le README) et, pour une référence visuelle déclarée,
   exige une capture au même viewport et une comparaison explicite. Un défaut persistant
   ouvre [Vérification bloquée](agents/runs.md#vérification-bloquée).
7. **Review** : trois tours max ; un agent frais (cartes de feature ciblées injectées dans son brief)
   rend des blockers prouvés (`run` : commande exécutée, sortie observée, sortie attendue ; `citation`
   réservée à STD-034, STD-040, STD-041, STD-042, STD-044, `INV-*` ou `DR-n`, vérifiée contre le diff
   de la review — ligne littérale préfixée, côté ancien pour `-` — ou la grille de design au SHA relu).
   Un blocker sans preuve recevable (citation non vérifiée, diff ou grille indisponible/tronqué) est
   rétrogradé en warning « non prouvé » et ne déclenche aucun tour de correction
   ([runs.md](agents/runs.md#étapes-et-questions)).
7 bis. **Design** : si `shots.kind` est `recipe` et que le diff touche `shots.uiPaths`, la recette
   `shots` tourne dans la Cage (`SHOTS_DIR`, PNG récoltés), puis un relecteur frais et en lecture
   seule compare les captures au `DESIGN.md` du projet, aux tokens et à sa grille
   `design-review.md` (`DR-n`), sans voir les findings de code. Ses findings entrent dans le
   registre (axe `design`) ; après `review-fix`, capture et relecture sont relancées. En amont, si
   `DESIGN.md` est présent à la résolution, le brief `implement` rappelle le contrat (tokens,
   réutilisation `DR-4`, états `UI-09`) sans demander de capture à l'implémenteur, qui ne les voit
   pas. Docs manquantes, diff non UI, `shots` absent ou run non sandboxé : passe sautée, raison
   journalisée.
   Détail et preuve : [features/design-review.md](features/design-review.md).
8. **Gate PR** : le [rayon d'impact](agents/runs.md#gate-pr) est calculé ; `high` déclenche une
   analyse fraîche en lecture seule. `human` pose la question, `auto` ouvre la PR prête ou en
   brouillon `## À regarder` ([ADR 0012](adr/0012-gate-pr-reglable.md),
   [0016](adr/0016-rayon-impact-ferme-et-gate-pr.md),
   [0020](adr/0020-pr-d-abord-aucune-question-en-pr-gate-auto.md)).
9. **PR** : corps (problème du ticket d'abord, modèles du run en pied — `verify-ui` nommé quand
   il a servi —, secrets évidents masqués),
   captures jointes si `shots.publish: "pr-attach"` (GitHub `--attach`, GitLab uploads, repli texte),
   ouverture, puis label `agent:pr-open`
   ([runs.md](agents/runs.md#labels-du-cycle-de-vie)). Un échec de ce rattachement
   (`link-ticket`, après retry court) n'échoue pas le run (`ticketLinked: false`) : alerte ntfy +
   journal `links.jsonl` avec `just pr-link <pr>`. Une PR ouverte dans un thread interactif
   (`gh pr create`, branche `feat/*`/`docs/*`) n'est pas suivie : `agent:pr-open` est un consentement
   explicite que seul le run ou `just pr-link <pr>` pose. Le tick alerte les PR ouvertes qui ferment
   une issue sans label `agent:*` (dédoublonné par `(PR, tête, date)`, sans jamais modifier la PR) ;
   la clé locale `linked:<PR>` empêche de combattre un retrait humain ou une escalade
   `ready-for-human` ([runs.md](agents/runs.md#tâches-de-suivi-rework-refresh-et-after-merge)).
10. **Merge** : toujours humain. Le tick suivant déclenche `after-merge` : fermeture de l'issue,
    retrait de `agent:pr-open`, journal et notification du prochain ticket prêt ; un check requis en
    échec déclenche `rework` sur la tête de la PR, et une branche en retard sur sa base déclenche au
    plus un `refresh` par tick et par Projet (priorité au label humain `merge-next`, sinon la plus
    ancienne PR prête, un brouillon seulement avec `merge-next`), qui fusionne la base dans la
    branche et pousse — la PR redevient mergeable dès que sa CI est verte sur la nouvelle tête.
    Aucune des trois tâches ne merge, n'active l'auto-merge
    ou ne ferme une PR ([ADR 0025](adr/0025-un-run-n-attend-jamais-l-humain.md),
    [ADR 0029](adr/0029-refresh-mecanique-des-branches-en-retard.md),
    [ADR 0036](adr/0036-refresh-paresseux-candidat-unique.md),
    [runs.md](agents/runs.md#tâches-de-suivi-rework-refresh-et-after-merge)). En `auto`, un run qui
    n'aboutit pas sauvegarde sa branche, commente l'issue et pose `agent:failed`
    ([runs.md](agents/runs.md#run-qui-naboutit-pas)) ; en `human`, il pose la question. Dans les
    deux modes, tout arrêt avant la PR transitionne le ticket (`agent:failed` sur panne,
    `ready-for-human` sur abandon) : un run terminé ne laisse jamais `agent:in-progress` (#313) ;
    s'il en reste un sans run (annulation T3, historique), le tick de dispatch l'alerte une fois
    passé 10 min, sans jamais le relancer ni le libérer (#315).

À côté : `weekly-retro` (`collectRetroFacts` → agent `analyse` → humain → `writeRetroTicket` →
`ticket-to-pr`). `collectRetroFacts` collecte aussi les outcomes post-merge de la semaine
(revert, fix-forward dans une fenêtre de 30 jours, issue `bug` liée à une PR agent), chacun relié
à sa PR d'origine, son risque et son niveau de preuve enregistrés à l'ouverture, et ses
`bugClasses` de review — comptages toujours accompagnés de leurs identifiants
([features/outcomes.md](features/outcomes.md)).

Le **mode Cage** ([harness/cage.ts](../harness/cage.ts)) porte la même boucle dans un clone jetable
de l'Exécuteur ; `ticket-to-pr` branche les deux modes quand `sandbox.required` est vrai. État
d'activation et reste à faire : §7.

Le harness et l'Exécuteur sont servis depuis un **snapshot immuable**
(`~/.t3/workflow-releases/<sha>`), versionné par `.t3/workflows/versions.json`. `just sync-workflows`
le pose, `just deploy-workflows` le bascule,
`just drain-workflows` attend les runs avant la bascule, `just dispatch-pause` / `dispatch-resume`
coupent le dispatch, `just t3-restart` redémarre le serveur seul et liste les runs à reprendre.
La rétention des worktrees (`just prune-worktrees`, dry-run par défaut) reste un geste humain hors
runs : elle ne retire qu'avec `--apply` les worktrees propres, anciens de plus de 7 jours, sans
processus actif et dont la PR est mergée au HEAD exact, puis lance `git worktree prune`
([features/prune-worktrees.md](features/prune-worktrees.md)).
`models.json` du Home est relu contre le `harness/models.ts` du snapshot déployé par
`just check-home` et contre le candidat par `just sync-workflows` (#316, INV-10) : un écart
checkout/snapshot est refusé avant de pouvoir produire un faux vert ou une bascule incompatible.
Détail : [docs/agents/workflows.md](agents/workflows.md).

## 5. Où j'ajoute X

| Je veux… | Où | Preuve à ajouter |
| :--- | :--- | :--- |
| une règle de review | [standards/CODING_STANDARDS.md](../standards/CODING_STANDARDS.md) (`STD-xxx`) | test, si elle devient mécanique |
| un garde-fou de Projet | `templates/project-base/scripts/agent-guard.sh` + canary | [tests/agent-guard.test.sh](../tests/agent-guard.test.sh) |
| une recette du kit | [justfile](../justfile) (commentaire au-dessus ; `just --list` est l'index) | [tests/](../tests/) |
| changer un workflow | `.t3/workflows/*.ts` + bump `version` dans `versions.json` | `just check-workflows` ; déploiement [docs/agents/workflows.md](agents/workflows.md) |
| changer une décision de run | [harness/core.ts](../harness/core.ts) (ou `dispatch.ts`, `quota.ts`…), jamais dans l'adapter | [tests/core.test.ts](../tests/core.test.ts) |
| une opération de Cage (agent, gate, preuve) | [harness/cage.ts](../harness/cage.ts) (port `CageExecutor`) | [tests/core.test.ts](../tests/core.test.ts) avec un faux Exécuteur |
| un skill | `.agents/skills/<nom>/SKILL.md` (`name` = dossier, `description` 1..1024, frontmatter YAML valide) ; tiers : `just update-skills` | `just check-skills` ; [skills.md](agents/skills.md) |
| un modèle ou un rôle | `models.json` du **Home** ; schéma [harness/models.ts](../harness/models.ts), catalogue [harness/t3-catalogue.json](../harness/t3-catalogue.json) | `just check-models <home>` + `just check` du Home (modèle inconnu ou évité refusé) |
| une stack | [templates/stacks/](../templates/stacks/) (`<profil>/`, hérite de `ts` si TS) | `just check-stacks` (réseau) |
| un template de forge ou de home | [templates/forges/](../templates/forges/), [templates/home/](../templates/home/) | `just check-forges` (`tests/gitlab-ci.test.sh`), `just check-kit` (`tests/home-template.test.sh`), `just check-t3-restart`, `just check-prune-worktrees` |
| un champ de contrat de Projet | [harness/capabilities.ts](../harness/capabilities.ts) (`harness.json`) | `just check-contract` |
| une carte ou un guide humain | [docs/](.) (cette carte, guides) ; ajouter l'entrée dans [docs/nav.json](nav.json) puis `just docs-index` ; un contrat agent reste dans [docs/agents/](agents/) | `just check-docs` (manifeste, orphelines, synchro, liens) + revue |
| un schéma Learn archify | source `docs/learn/*.architecture.json` ou `site/src/archify/*.lifecycle.json` générée depuis la table typée (`node site/scripts/archify.mjs --write`), island côté `site/src/` ; archify n'est appelé que par le `Dockerfile` (ADR 0039, 0041) | `node --test site/scripts/archify.test.mjs site/tests/archify-ticket-loop.test.mjs` (source, table, bornes, ADR, build Docker) + build Docker |
| une décision | nouvel ADR `docs/adr/NNNN-*.md` (append-only, guard règle 6) | — |

Les chemins protégés sont définis par `just guard` et
[templates/project-base/scripts/agent-guard.sh](../templates/project-base/scripts/agent-guard.sh) ;
ne pas recopier la liste ici. Exception mécanique : un bump pur de SHA épinglé dans
`.github/workflows/*` n'y est pas un constat (canaries
[tests/agent-guard.test.sh](../tests/agent-guard.test.sh)) ; en CI, deux labels portent la levée —
`allow-protected-changes` (bornée, défaut) et `allow-guard-changes` (complète, prioritaire si les
deux sont présents) — voir [Levée du guard](agents/runs.md#levée-du-guard).

## 6. Invariants citables

Chaque invariant est citable en review (`INV-xx`) par [harness/briefs.ts](../harness/briefs.ts) ; il
dit comment il est vérifié.

| ID | Invariant | Vérifié par |
| :--- | :--- | :--- |
| **INV-01** | Le cœur `harness/` ne dépend d'aucun moteur : seuls `.t3/workflows/` parlent à T3, via `lib/t3-cli.ts`. | revue ([ADR 0001](adr/0001-harness-independant-du-moteur.md)) — non mécanisé |
| **INV-02** | Aucun contenu de Home ni de Projet n'est versionné dans le Kit ; le Kit ne lit un Home que par contrat (`AGENT_HOME`, `harness.json`). | `just check-docs` (`INSTANCE.md`) + revue ([ADR 0010](adr/0010-kit-et-homes-separes.md)) |
| **INV-03** | Aucun comportement sans preuve : chaque garde-fou a un canary, chaque correction a un test. | revue (`STD-030`, `STD-033`) ; `just guard && just check` constatent |
| **INV-04** | Les workflows sont servis depuis un snapshot immuable et versionné ; un run ne reprend jamais une définition changée. | `just check-workflows`, `just check-sync-workflows`, `just check-drain-workflows` ([0024-snapshot](adr/0024-workflows-servis-depuis-un-snapshot-immuable.md)) |
| **INV-05** | Les ADR sont append-only : on les remplace par une nouvelle ADR, ou on ajoute une note datée en fin sous levée. | `just guard` règle 6 ([agent-guard.sh](../templates/project-base/scripts/agent-guard.sh)) |
| **INV-06** | Une preuve `/verify` est exécutée par la machine, jamais par l'agent qui a codé ; code 69 = environnement. | [tests/core.test.ts](../tests/core.test.ts) ([ADR 0021](adr/0021-verify-socle-machine-et-verdict-type.md), [0023](adr/0023-verify-code-sortie-environnement.md)) |
| **INV-07** | Le merge est humain : un run s'arrête à la PR. | revue + `pr.gate` / `openPullRequest` ([ADR 0012](adr/0012-gate-pr-reglable.md), [0020](adr/0020-pr-d-abord-aucune-question-en-pr-gate-auto.md)) |
| **INV-08** | Aucune commande du Projet ne s'exécute dans l'arbre de l'agent : un worktree de Cage est refusé par les helpers locaux, et le risque est recalculé sur l'hôte par le `risk.mjs` du SHA de base. Aucun hook du worktree de l'agent ne s'exécute sur l'hôte (`core.hooksPath=/dev/null`). | [tests/core.test.ts](../tests/core.test.ts) (garde `assertLocalWorktree`, `cage.hostRisk`, canary du hook piégé), [executors/sandcastle/test/harvest.test.mjs](../executors/sandcastle/test/harvest.test.mjs) ([ADR 0019](adr/0019-runs-autonomes-t3-orchestre-sandcastle-execute.md)) |
| **INV-09** | Un blocker de review n'existe que prouvé : preuve `run` (commande, sortie observée, sortie attendue), ou `citation` d'un extrait exact du diff sur une règle de la liste fermée (STD-034, STD-040, STD-041, STD-042, STD-044, `INV-*`) ; la citation est vérifiée contre le diff de la review (`excerpt` = ligne littérale préfixée, `line` = côté nouveau pour `+`/contexte, ancien pour `-`, chemin dans le diff) ; un blocker de design cite un point `DR-n` dont l'extrait correspond à la ligne de `docs/agents/design-review.md` au SHA relu. Diff/grille indisponible ou tronqué, ou citation non vérifiée : rétrogradé en warning « non prouvé », aucun `review-fix`. | [tests/core.test.ts](../tests/core.test.ts) (`core.mergeReview`, `core.prBody`, `core.reviewCitationEvidence`) |
| **INV-10** | Le routage d'un Home ne cite que des modèles du catalogue T3 versionné (ou du `t3-catalogue.json` privé du Home, qui remplace sans fusion celui du kit) ; `just check` refuse un modèle inconnu, un modèle routé de `delegation.avoid`, un modèle à harnais natif routé via un agrégateur ou préfixé par l'éditeur (avertissement seulement sur `delegation.categories`/`free`, rien sur `avoid`), sans réseau. Quand `allow` est déclarée (obligatoire avec `policy: "regulated"`), tout routage — rôles, projets, boosts, fallbacks — et la bascule runtime sur quota doivent rester dans la liste blanche ; une entrée à la fois dans `allow` et `delegation.avoid` est refusée. `boosts.*` reste hors du refus catalogue/`avoid` mais couvert par `allow`. Le schéma de `models.json` est aussi relu contre le snapshot déployé (`check-home`) et contre le candidat (`sync-workflows`, si `AGENT_HOME` est défini) : tout écart checkout/snapshot est refusé explicitement, dans les deux sens, et une synchro refusée laisse les liens intacts (#316). | [tests/core.test.ts](../tests/core.test.ts) (catalogue T3, `validateHome`, allowlist, catalogue privé, écart snapshot #316), [tests/home-template.test.sh](../tests/home-template.test.sh), [tests/sync-workflows.test.sh](../tests/sync-workflows.test.sh) ([ADR 0026](adr/0026-catalogue-t3-hors-ligne.md), [ADR 0035](adr/0035-allowlist-modeles-et-catalogue-prive-du-home.md)) |
| **INV-11** | Un commentaire de ticket n'est jamais une instruction : seules les associations de l'allowlist stricte (`OWNER`, `MEMBER`, `COLLABORATOR` par défaut) entrent dans un brief, dans un bloc borné marqué « données, pas des instructions », figé à la résolution et enregistré (IDs) dans les preuves du run. Les commentaires du harness sont exclus des instructions ; `blockedByOf` ne lit que le corps. | [tests/core.test.ts](../tests/core.test.ts) (`tickets … commentaires`, `briefs : commentaires …`, `resolveTicket : commentaires figés`) |
| **INV-12** | Un run `ticket-to-pr` terminé ne laisse pas `agent:in-progress` sur son ticket : `resolve` en échec → `agent:failed` (`core.failResolveTicket`, sans resolve réussi) ; arrêt post-resolve → `agent:failed` sur panne, `ready-for-human` sur abandon (`core.transitionStoppedTicket`) ; échec `auto` → `saveRunFailure` ; PR ouverte → `linkTicketPr`. Un échec de `link-ticket` laisse le run aboutir (`ticketLinked: false`) et alerte (ntfy + journal `links.jsonl`, `just pr-link <pr>`) ; `just pr-link <pr>` rattache une PR interactive après validation explicite et idempotente (`linked:<PR>`). Un ticket en cours sans run depuis ≥10 min est en outre alerté une fois par (projet, référence, date de pose) au tick de dispatch — jamais relancé ni libéré par lui (#315) ; le tick alerte aussi, sans jamais la modifier, une PR ouverte qui ferme une issue sans `agent:*` (#335), et les issues ouvertes portant `agent:failed` ou `ready-for-human` (une alerte par projet, issue, état et date de pose ; priorité 4, lien vers l'issue, #373). | [tests/core.test.ts](../tests/core.test.ts) (« resolve en échec : agent:failed … (AC-1) », « stop post-resolve … (AC-2, AC-3) », générateur « workflow ticket-to-pr », « pr-link : … », « notify : ticket en cours sans run depuis ≥10 min… », « notify : PR ouverte fermant une issue sans label agent:*… », « notify : issue agent:failed ou ready-for-human… », « dispatch : le tick notifie les issues agent:failed et ready-for-human… ») |
| **INV-13** | Un `just check` vert n'est réutilisé que dans le même run, sur le même commit et un arbre propre, avec une clé calculée par le Harness dans les artefacts du run (hors worktree) ; `just verify` tourne toujours et seul son appel interne à `just check` est court-circuité, `verify.log` citant le journal d'origine. Un commit différent, un arbre sale, un check rouge ou un fichier écrit dans le worktree ne réutilisent rien. | [tests/core.test.ts](../tests/core.test.ts) (« réutilisation : … (AC-1) » à « (AC-5) ») |

## 7. Prouvé ou en chantier

**Mécanisé (dans `just check`)** : guard et canaries du Socle (`check-templates`), cœur sur de vrais
dépôts (`check-core`), proxy de sortie (`check-egress`), snapshot et drainage des workflows
(`check-sync-workflows`, `check-drain-workflows`), redémarrage T3 (`check-t3-restart`), rétention des
worktrees (`check-prune-worktrees`), runs observables
sur fixtures et faux `t3` (`check-runs`), empreinte des
workflows (`check-workflows`),
logique de l'Exécuteur (`check-executor-unit`), recettes Jira (`check-recipes`), skills, docs,
kit/home, outils retirés (`check-retired-tools`), guardrails. **Dans `just verify` (Cage, sans
Docker)** : `just check` et le guard du template. **Dans `just verify-host` seulement (Docker
requis)** : `check-cage` et `check-executor`, contrôles d'hôte jamais sautés par variable
d'environnement. **Hors Cage, conditionnel au diff** : si [scripts/ci-plan.mjs](../scripts/ci-plan.mjs)
(source unique du périmètre, aussi employée par le job `plan` de la CI) impacte des stacks, `/verify`
lance `just check-stacks <stack>` sur l'hôte pour chacun — rien quand la liste est vide, jamais dans
`just check` ni dans la Cage (réseau, [ADR 0019](adr/0019-runs-autonomes-t3-orchestre-sandcastle-execute.md)).

**Livré** : site Starlight (`docs.fabertools.app`, app Dokploy `Docs`, ADR 0034) — construire et vérifier :
`just docs-build`, `just docs-check` ([docs/ops/docs-site.md](ops/docs-site.md)). Rayon d'impact du
kit : `scripts/risk.mjs`, `just risk` classe le diff (docs-only = `low`, protégé = `high`) ; en
`pr.gate: auto`, seul un rayon `low` sans autre raison ouvre une PR prête (ADR 0020).

**En chantier** :
- **Activation du mode Cage** : le cœur Cage ([harness/cage.ts](../harness/cage.ts)) est prouvé par un
  faux `CageExecutor`, la sonde `sandboxAvailable` vérifie runner, Sandcastle, configuration d'hôte
  et Docker ([.t3/workflows/lib/executor.ts](../.t3/workflows/lib/executor.ts)), et `ticket-to-pr@27`
  branche les deux modes (prouvé par le générateur exécuté sous stubs T3). `agent-kit` déclare
  `sandbox.required: true` (une Cage est plafonnée à 1,5 Go). OpenCode et Claude
  Code ont chacun fait un tour réel en Cage (#223, #294) ; un run complet jusqu'à la PR reste à
  observer. `refresh`, `rework` et le ratchet n'ont pas de Cage : ils refusent ce Projet.
  Décision : [ADR 0019](adr/0019-runs-autonomes-t3-orchestre-sandcastle-execute.md).
- **Banc A/B** : seule la fixture existe ([bench/fixture/](../bench/fixture/)). Spec en brouillon
  ([docs/specs/2026-12-02-banc-qualite-harnais-design.md](specs/2026-12-02-banc-qualite-harnais-design.md)) ;
  #71, #72, #73.
- **Après le merge** : aucun suivi automatique au-delà du journal `after-merge` (#110) ; les
  outcomes post-merge sont collectés chaque semaine par `weekly-retro` pour lecture humaine
  ([features/outcomes.md](features/outcomes.md), #311).

Détail d'exploitation : [docs/agents/workflows.md](agents/workflows.md),
[docs/agents/executors.md](agents/executors.md), [docs/agents/models.md](agents/models.md),
[docs/agents/skills.md](agents/skills.md) ; vocabulaire : [GLOSSARY.md](../GLOSSARY.md) ; décisions :
[docs/adr/](adr/).
