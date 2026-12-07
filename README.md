# Agent Kit

Outillage générique pour piloter des agents de code sur plusieurs dépôts : consignes, skills,
standards de review, harnais de workflows et templates, séparés des contextes perso et pro
(ADR 0010).

Principe : **une règle qu'aucune machine ne vérifie n'existe pas pour un agent**. Le dépôt encode ses
règles en garde-fous (`just guard`), chacun prouvé par un canary ; la prose ne garde que les
jugements (`standards/CODING_STANDARDS.md`).

## Le modèle en 3 couches

| Couche | Ce qu'elle porte | Ce qu'elle consomme |
| :--- | :--- | :--- |
| **Kit** (ce dépôt) | standards, skills, `harness/`, adapters `.t3/`, `executors/`, `templates/` | rien d'un Home ni d'un Projet |
| **Home Repo** (`home-perso`, `home-pro`) | `## Projets`, `## Dispatch`, `global/AGENTS.md`, `models.json`, `machine.json` | le Kit sur un tag `kit_ref` (`just setup`) |
| **Projet** | `AGENTS.md`, `harness.json`, `just guard/check/verify` | rien : autonome |

La dépendance descend (Projet → Home → Kit), jamais l'inverse (ADR 0010). Le Kit ne contient aucun
projet ni `INSTANCE.md`.

## La boucle d'un ticket

`ready-for-agent` → **dispatch** → `ticket-to-pr` : worktree → **implement** (TDD) → **gate**
(`just guard && just check`) → **verify** (machine + agent frais) → **review** (blockers) → **PR**.
Le merge est toujours humain. Le détail, les fichiers et les gates : `docs/ARCHITECTURE.md` §4.

Nouveau Projet : `/new-project` (cadrage → spec → socle → tickets). Dépôt existant : `/init-project`
en retrofit, sans réécrire ; `just project-status <nom>` reprend à la première étape bloquante.

## Démarrer

```sh
just check                        # vérifie le kit lui-même
just check-home <chemin>          # vérifie le contrat d'un Home Repo
just check-contract <chemin>      # valide harness.json d'un dépôt
just project-status <nom>         # avancement d'un onboarding (8 étapes, sans état)
just check-stacks                 # prouve chaque profil de stack (réseau, uv, pnpm)
just check-forges                 # pipelines GitLab + release.sh (réseau, uv)
just link-skills                  # rend les skills du kit disponibles
```

Prérequis : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18, `openssl`.

## Carte du dépôt

| Dossier | Rôle |
| :--- | :--- |
| `AGENTS.md` | consignes du kit (importé par `CLAUDE.md`) |
| `standards/` | règles `STD-xxx` citées par la review |
| `.agents/skills/` | skills maison et vendorisés (`.agents/vendored-skills.json`) |
| `templates/` | `project-base/`, `stacks/`, `forges/`, `home/` |
| `harness/` | cœur déterministe des workflows, sans moteur |
| `.t3/workflows/` | adapters T3 : `dispatch`, `ticket-to-pr`, `weekly-retro` |
| `executors/sandcastle/` | Exécuteur (Cage, contrat JSON), pas encore branché sur les runs |
| `docs/` | cette carte, `docs/agents/`, `docs/adr/`, specs et spikes |
| `scripts/` | CLI du contrat et de l'onboarding |
| `bench/` | banc A/B (fixture seulement) |

## Où aller ensuite

| Je veux… | Lire |
| :--- | :--- |
| comprendre le fonctionnement et les flux | `docs/ARCHITECTURE.md` |
| ajouter ou modifier un workflow | `docs/agents/workflows.md` |
| installer ou régler l'Exécuteur | `docs/agents/executors.md` |
| régler les modèles et les fallbacks | `docs/agents/models.md` |
| créer un Projet | `.agents/skills/new-project/SKILL.md` (ou `init-project` en retrofit) |
| créer un Home Repo | `templates/home/README.md` |
| forges et contexte entreprise | `templates/forges/README.md` |
| skills tiers | `docs/agents/skills.md` |
| tickets, labels, specs | `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/specs.md` |
| décisions et vocabulaire | `docs/adr/`, `GLOSSARY.md` |

## Licence

- Kit : [Apache-2.0](LICENSE).
- `templates/` : en plus, [MIT-0](templates/LICENSE). Les fichiers posés dans un projet par
  `compose.sh` ou `/init-project` deviennent les siens.
- Skills tiers vendorisés : leur licence d'origine (`.agents/licenses/`).
