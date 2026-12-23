# Agent Kit

Outillage générique pour piloter des agents de code sur plusieurs dépôts : consignes, skills,
standards de review, harness de workflows et templates, séparés des contextes perso et pro
([ADR 0010](docs/adr/0010-kit-et-homes-separes.md)).

Principe : **une règle qu'aucune machine ne vérifie n'existe pas pour un agent**. Le dépôt encode ses
règles en garde-fous (`just guard`), chacun prouvé par un canary ; la prose ne garde que les
jugements ([standards/CODING_STANDARDS.md](standards/CODING_STANDARDS.md)).

## Le modèle en 3 couches

- **Kit** (ce dépôt) : l'outillage universel.
- **Home Repo** : le contexte privé (perso, pro), qui consomme le Kit sur un tag `kit_ref`.
- **Projet** : un dépôt autonome, avec son `AGENTS.md`, son `harness.json` et ses `just guard/check/verify`.

La dépendance descend (Projet → Home → Kit), jamais l'inverse
([ADR 0010](docs/adr/0010-kit-et-homes-separes.md)). Le Kit ne contient aucun projet ni `INSTANCE.md`.
Détail : [docs/ARCHITECTURE.md §2](docs/ARCHITECTURE.md#2-les-3-couches-et-la-règle-de-dépendance).

## La boucle d'un ticket

`ready-for-agent` → **dispatch** → `ticket-to-pr` : worktree → **implement** (TDD) → **gate**
(`just guard && just check`) → **verify** (machine + agent frais) → **review** (blockers) → **PR**.
Le merge est toujours humain. Le détail, les fichiers et les gates :
[docs/ARCHITECTURE.md §4](docs/ARCHITECTURE.md#4-la-boucle-dun-ticket).

## Utiliser le kit

- Une passe complète : [docs/quickstart.md](docs/quickstart.md).
- Créer un Home : [templates/home/README.md](templates/home/README.md).
- Projet : `/new-project` ([runbook](.agents/skills/new-project/SKILL.md)) ou `/init-project` ([runbook](.agents/skills/init-project/SKILL.md)) en retrofit.
- Reprise : `just project-status <nom>` donne la première étape bloquante.

## Vérifier le kit

```sh
just check                        # vérifie le kit lui-même
just check-home <chemin>          # vérifie le contrat d'un Home Repo
just check-contract <chemin>      # valide harness.json d'un dépôt
just project-status <nom>         # avancement d'un onboarding (8 étapes, sans état)
just check-stacks                 # prouve chaque profil de stack (réseau, uv, pnpm)
just check-forges                 # pipelines GitLab + release.sh (réseau, uv)
just link-skills                  # rend les skills du kit disponibles
```

Prérequis du kit : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18, `openssl` (TLS de la recette Jira) ; profils TS posés (`ts`, `ts-web`, `ts-effect`) : Node ≥ 26.

## Carte du dépôt

| Dossier | Rôle |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | consignes du kit (importé par `CLAUDE.md`) |
| [standards/](standards/) | règles `STD-xxx` citées par la review |
| [.agents/skills/](.agents/skills/) | skills maison et vendorisés ; voir [docs/agents/skills.md](docs/agents/skills.md) |
| [templates/](templates/) | `project-base/`, `stacks/`, `forges/`, `home/` |
| [harness/](harness/) | cœur déterministe des workflows, sans moteur |
| [.t3/workflows/](.t3/workflows/) | adapters T3 : `dispatch`, `ticket-to-pr`, `weekly-retro` |
| [executors/sandcastle/](executors/sandcastle/) | Exécuteur (Cage, contrat JSON), pas encore branché sur les runs |
| [docs/](docs/) | la carte [ARCHITECTURE](docs/ARCHITECTURE.md), [docs/agents/](docs/agents/), [docs/adr/](docs/adr/), specs et spikes |
| [scripts/](scripts/) | CLI du contrat et de l'onboarding |
| [bench/](bench/) | banc A/B (fixture seulement) |

## Où aller ensuite

| Je veux… | Lire |
| :--- | :--- |
| comprendre le fonctionnement et les flux | [docs/README.md](docs/README.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| ajouter ou modifier un workflow | [docs/agents/workflows.md](docs/agents/workflows.md) |
| suivre ou débloquer un run | [docs/agents/runs.md](docs/agents/runs.md) |
| installer ou régler l'Exécuteur | [docs/agents/executors.md](docs/agents/executors.md) |
| régler les modèles et les fallbacks | [docs/agents/models.md](docs/agents/models.md) |
| créer un Projet ou un Home Repo | [.agents/skills/new-project/SKILL.md](.agents/skills/new-project/SKILL.md), [templates/home/README.md](templates/home/README.md) |
| forges et contexte entreprise | [templates/forges/README.md](templates/forges/README.md) |
| skills tiers | [docs/agents/skills.md](docs/agents/skills.md) |
| tickets, labels, specs | [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md), [triage-labels.md](docs/agents/triage-labels.md), [specs.md](docs/agents/specs.md) |
| domaine | [docs/agents/domain.md](docs/agents/domain.md), [GLOSSARY.md](GLOSSARY.md) |
| décisions | [docs/adr/](docs/adr/) |

## Licence

- Kit : [Apache-2.0](LICENSE).
- `templates/` : en plus, [MIT-0](templates/LICENSE). Les fichiers posés dans un projet par
  [compose.sh](scripts/compose.sh) ou `/init-project` deviennent les siens.
- Skills tiers vendorisés : leur licence d'origine ([.agents/licenses/](.agents/licenses/)).
