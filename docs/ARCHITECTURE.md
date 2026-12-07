# Architecture d'agent-kit

Carte vivante du dépôt : objectif, couches, composants, flux d'un run, où changer quoi. Le détail
d'exploitation vit dans `docs/agents/*`, les décisions dans `docs/adr/` ; ce fichier pointe, il ne
recopie pas. Dernière vérification : 2026-12-07, `main` à `a7aef87`.

## 1. Objectif

- **Problème** : faire produire des PR fiables à des agents de code sur plusieurs dépôts, sans relire
  chaque diff. Une règle n'existe que si une machine la vérifie (ADR 0015).
- **Pour qui** : un mainteneur qui pilote des runs autonomes (T3 Code) sur ses Projets perso et pro.
- **Ce que le kit n'est pas** : ni un Home (aucun projet, aucun `INSTANCE.md` : ADR 0010), ni un
  moteur de workflows (T3 apporte la durabilité, `harness/core.ts`), ni le code d'un Projet.

## 2. Les 3 couches et la règle de dépendance

| Couche | Contenu | Consomme |
| :--- | :--- | :--- |
| **Kit** (ce dépôt) | standards, skills, `harness/`, adapters `.t3/`, `executors/`, `templates/` | rien d'un Home ni d'un Projet |
| **Home Repo** (`templates/home/`) | `## Projets`, `## Dispatch`, `global/AGENTS.md`, `models.json`, `machine.json` | le Kit sur un tag `kit_ref` (`just setup`) |
| **Projet** | Socle posé (`templates/project-base/`), `harness.json`, `just guard/check/verify` | rien : autonome |

Règle : **la dépendance descend** (Projet → Home → Kit), jamais l'inverse (ADR 0010). Dans le Kit,
`harness/` n'importe aucun moteur : seuls `.t3/workflows/` parlent à T3, via
`.t3/workflows/lib/t3-cli.ts` (ADR 0001).

**Où ça tourne** : le serveur T3 lit `~/.t3/` (workflows liés au snapshot, logs) ; les runs créent
des worktrees sous `<parent>/.worktrees/<projet>/` ; l'état partagé (pause, quotas) vit dans
`~/.local/state/home-repo/`.

## 3. Composants

| Composant | Rôle | Appelé par |
| :--- | :--- | :--- |
| `standards/CODING_STANDARDS.md` | règles `STD-xxx`, sévérités, `bugClass` | brief `review` (`harness/briefs.ts`), skill `code-review` |
| `.agents/skills/` | skills maison (`new-project`, `init-project`, `verify`, `prune-context`) et vendorisés (`.agents/vendored-skills.json`) | sessions (`just link-skills`), `just check-skills` |
| `templates/project-base/` | Socle d'un Projet : garde-fous, canaries, CI, release, `/verify` | `scripts/compose.sh`, skill `/init-project` |
| `templates/stacks/` | profils `python`, `ts`, `ts-web`, `ts-effect` (héritage, ADR 0011) | `compose.sh`, `just check-stacks` |
| `templates/forges/` | forge GitLab (ADR 0008) | `compose.sh --forge gitlab` |
| `templates/home/` | modèle de Home Repo | humain (`cp -a`), `just check-home` |
| `harness/` | cœur déterministe : verdicts, gate, preuve, review, PR, dispatch, quotas, modèles | adapters `.t3/`, `scripts/*.mjs`, `tests/` |
| `.t3/workflows/` | adapters T3 : `dispatch`, `ticket-to-pr`, `weekly-retro` (+ `versions.json`) | serveur T3, depuis un snapshot (`just sync-workflows`) |
| `executors/sandcastle/` | Exécuteur : Cage Docker, contrat JSON `loop/resume/exec/harvest` (ADR 0019) | `just check-executor`, `just verify` ; **pas encore par les runs** (§7) |
| `bench/fixture/` | fixture immuable du banc A/B (`tag.sh build/verify`) | à la main ; campagne non livrée (§7) |
| `scripts/` | CLI du contrat et de l'onboarding : `check-home`, `check-contract`, `project-status`, `render-models`, `compose.sh` | recettes du `justfile` |
| `tests/` | preuves du kit (`core.test.ts` sur de vrais dépôts jetables) | `just check` |
| `docs/` | cette carte, `docs/agents/` (contrat agent), `docs/adr/`, specs et spikes datés | humains et agents |

## 4. La boucle d'un ticket

1. **Issue prête** : label `ready-for-agent`, corps avec des `AC-n` et `**Blocked by:**` ; lue par le
   port `harness/tickets.ts` (`ticketPort`).
2. **Dispatch** (toutes les 2 minutes, `harness.json`) : `.t3/workflows/dispatch.ts` sort en skip si
   une pause est posée (`core.readDispatchPause`), puis `listReady` → `planDispatch` (WIP de
   `harness.json`, borné par `machine.json` et `POOL_CONCURRENCY`, `harness/pool.ts`) →
   `startTicketRun`.
3. **Résolution** : `core.resolveTicket` valide le contrat du Projet, puis `core.createWorktree` crée
   `<parent>/.worktrees/<projet>/…` et lance `just ci-setup`.
4. **Implement** : agent `implement` en TDD (`brief.implement`), modèle résolu par `models.json` ;
   sur `usage_limit`, bascule sur le fallback du rôle (`harness/quota.ts`, ADR 0022).
5. **Gate** : `core.runGate` = `just guard && just check` ; 3 `gate-fix` max, puis humain. Un échec
   limité aux fichiers protégés suit les chemins de levée bornée (`docs/agents/workflows.md`).
6. **Verify** : la machine lance `just verify` (`core.runVerify` ; code 69 = environnement, ADR 0023) ;
   un agent `verify` frais rend un verdict typé, reclassé par `core.checkProof` et aiguillé par
   `core.verifyRoute` (ADR 0021).
7. **Review** : 3 tours max : agent frais, `core.mergeReview` / `core.openBlockers` ; un tour de plus
   seulement s'il reste un blocker ouvert.
8. **Gate PR** : `core.blastRadius` (risque, fermé par défaut) et `core.prGateDecision` : `human`
   pose la question ; `auto` ouvre une PR prête ou en brouillon `## À regarder` (ADR 0012, 0016, 0020).
9. **PR** : `core.prBody`, `core.openPullRequest`, puis label `agent:pr-open` (`core.linkTicketPr`).
10. **Merge** : toujours humain. Rien ne suit le merge (#110).

À côté : `weekly-retro` (`collectRetroFacts` → agent `analyse` → humain → `writeRetroTicket` →
`ticket-to-pr`).

Le harnais est servi depuis un **snapshot immuable** (`~/.t3/workflow-releases/<sha>`), versionné par
`.t3/workflows/versions.json`. `just sync-workflows` le pose, `just deploy-workflows` le bascule,
`just drain-workflows` attend les runs avant la bascule, `just dispatch-pause` / `dispatch-resume`
coupent le dispatch. Détail : `docs/agents/workflows.md`.

## 5. Où j'ajoute X

| Je veux… | Où | Preuve à ajouter |
| :--- | :--- | :--- |
| une règle de review | `standards/CODING_STANDARDS.md` (`STD-xxx`) | test, si elle devient mécanique |
| un garde-fou de Projet | `templates/project-base/scripts/agent-guard.sh` + canary | `tests/agent-guard.test.sh` |
| une recette du kit | `justfile` (commentaire au-dessus ; `just --list` est l'index) | `tests/` |
| changer un workflow | `.t3/workflows/*.ts` + bump `version` dans `versions.json` | `just check-workflows` ; déploiement `docs/agents/workflows.md` |
| changer une décision de run | `harness/core.ts` (ou `dispatch.ts`, `quota.ts`…), jamais dans l'adapter | `tests/core.test.ts` |
| un skill | `.agents/skills/<nom>/SKILL.md` (`name` = dossier) ; tiers : `just update-skills` | `just check-skills` |
| un modèle ou un rôle | `models.json` du **Home** ; schéma `harness/models.ts` | `just check-models <home>` |
| une stack | `templates/stacks/<profil>/` (hérite de `ts` si TS) | `just check-stacks` (réseau) |
| un template de forge ou de home | `templates/forges/`, `templates/home/` | `just check-templates` |
| un champ de contrat de Projet | `harness/capabilities.ts` (`harness.json`) | `just check-contract` |
| une carte ou un guide humain | `docs/` (cette carte, guides à venir) ; un contrat agent reste dans `docs/agents/` | liens + revue |
| une décision | nouvel ADR `docs/adr/NNNN-*.md` (append-only, guard règle 6) | — |

Les chemins sous `harness/`, `.t3/`, `tests/`, `scripts/` et `templates/stacks/*/canaries/` sont
protégés par `just guard` : les changer demande une levée, humaine ou déléguée
(`docs/agents/workflows.md`).

## 6. Invariants citables

Chaque invariant est citable en review (`INV-xx`) par `harness/briefs.ts` ; il dit comment il est
vérifié.

| ID | Invariant | Vérifié par |
| :--- | :--- | :--- |
| **INV-01** | Le cœur `harness/` ne dépend d'aucun moteur : seuls `.t3/workflows/` parlent à T3, via `lib/t3-cli.ts`. | `just check-workflows`, revue (ADR 0001) |
| **INV-02** | La dépendance descend : le Kit ne lit ni Home ni Projet, et ne contient aucun projet ni `INSTANCE.md`. | `just check-docs`, `just check-home` (ADR 0010) |
| **INV-03** | Aucun comportement sans preuve : chaque garde-fou a un canary, chaque correction a un test. | `just guard && just check` (`STD-030`, `STD-033`) |
| **INV-04** | Les workflows sont servis depuis un snapshot immuable et versionné ; un run ne reprend jamais une définition changée. | `just check-workflows`, `just check-sync-workflows`, `just check-drain-workflows` (ADR 0022 snapshot) |
| **INV-05** | Les ADR sont append-only : on les remplace par une nouvelle ADR, on ne les réécrit pas. | `just guard` règle 6 (`templates/project-base/scripts/agent-guard.sh`) |
| **INV-06** | Une preuve `/verify` est exécutée par la machine, jamais par l'agent qui a codé ; code 69 = environnement. | `tests/core.test.ts` (ADR 0021, 0023) |
| **INV-07** | Le merge est humain : un run s'arrête à la PR. | revue + `pr.gate` / `openPullRequest` (ADR 0012, 0020) |

## 7. Prouvé ou en chantier

**Mécanisé (dans `just check`)** : guard et canaries du Socle (`check-templates`), cœur sur de vrais
dépôts (`check-core`), proxy de sortie (`check-egress`), snapshot et drainage des workflows
(`check-sync-workflows`, `check-drain-workflows`), empreinte des workflows (`check-workflows`),
logique de l'Exécuteur (`check-executor-unit`), skills, docs, kit/home, guardrails. **Dans
`just verify` seulement (Docker requis)** : `check-cage` et `check-executor`.

**En chantier** :
- **Mode Cage dans les runs** : l'Exécuteur est prouvé seul, mais la sonde `sandboxAvailable` reste
  fermée (`.t3/workflows/lib/t3-cli.ts`) : les runs passent encore par le worktree hôte. Son
  commentaire cite #142 (fermé) ; le travail ouvert est #182-#185. Décision : ADR 0019.
- **Banc A/B** : seule la fixture existe (`bench/fixture/`). Spec en brouillon
  (`docs/specs/2026-12-02-banc-qualite-harnais-design.md`) ; #71, #72, #73.
- **Après le merge** : rien ne suit la PR (#110). Échec en `pr.gate: auto` : #153. Passage du kit en
  `auto` : #154.
- **Rayon d'impact du kit** : le dépôt n'a pas `scripts/risk.mjs` ; `core.blastRadius` rend `unknown`.
  En `pr.gate: human` (aujourd'hui) c'est sans effet ; en `auto`, les PRs du kit seraient en brouillon.

## 8. Où aller ensuite

- Workflows, versions, déploiement, gate PR, levées du guard : `docs/agents/workflows.md`
- Exécuteur, Cage, contrat JSON : `docs/agents/executors.md`
- Modèles, fallbacks, matrice : `docs/agents/models.md`
- Skills, vendorisation, mise à jour : `docs/agents/skills.md`
- Tickets, labels, specs : `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/specs.md`
- Vocabulaire et décisions : `GLOSSARY.md`, `docs/adr/`
- Socle d'un Projet : `templates/project-base/README.md`, `templates/project-base/docs/architecture-contract.md`
