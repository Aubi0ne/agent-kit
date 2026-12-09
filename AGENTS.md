# Agent Kit — kit générique des sessions agentiques

Dépôt universel : standards, skills, harness, templates (`project-base/`, `stacks/`, `forges/`, `home/`).
Aucun projet ni `INSTANCE.md` ici : chaque contexte (perso, pro) a son Home Repo (`$AGENT_HOME`, ADR 0010).
Préséance : `AGENTS.md` local d'un projet > règles globales du home (`global/AGENTS.md` lié dans `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`…) > `AGENTS.md` du home (sessions interactives).
Garde-fous mécaniques : `just guard` (non négociables ; `ALLOW_GUARD_CHANGES=1` est une décision humaine, délégable par écrit au Home).

## Session projet
1. Résoudre le projet dans `## Projets` de `$AGENT_HOME/AGENTS.md` (cloner si absent), lire son `AGENTS.md` et `docs/ARCHITECTURE.md`.
2. Travailler dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit. Skills hors kit : `just link-skills`.
4. Nouveau Projet : `/new-project` (runbook complet, reprise via `just project-status <nom>`).

## Modes et « terminé »
- **Interactif** (arbitrages produit) : `grill-me` → `to-spec` (`docs/specs/`) → `to-tickets` (issues GitHub). Un agent n'arbitre pas le produit. Specs : `docs/agents/specs.md` (prime sur `to-spec`, jamais d'issue chapeau).
- **Autonome** (`ticket-to-pr`, séquence de référence dans `harness/core.ts`) : TDD → `just guard && just check` → `/verify` → `code-review` → gate PR → PR. Le gate suit ADR 0020 : `human` pose toujours la question ; `auto` n'en pose aucune et ouvre la PR, prête si aucune raison (seul un rayon `low` sans autre raison), sinon en brouillon avec `## À regarder`.
- **Terminé** = `just guard && just check` verts + preuve `/verify` sur le même commit + review sans blocker + validation humaine avant PR (ou au merge en `pr.gate: auto`). Seul un humain merge.
- Ne jamais lancer `just fix` (le pre-commit corrige), ni `--no-verify`. Bloqué ? S'arrêter et le dire.

## Index
| Où | Quoi |
| :--- | :--- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Carte vivante : couches, composants, boucle d'un ticket, où ajouter X, prouvé vs chantier. |
| [docs/README.md](docs/README.md) | Index des docs vivants : comprendre, contrats agents, ADR, features. |
| [GLOSSARY.md](GLOSSARY.md) · [docs/adr/](docs/adr/) | Langage du domaine et décisions d'architecture (append-only). |
| [standards/CODING_STANDARDS.md](standards/CODING_STANDARDS.md) | Règles `STD-xxx`, sévérités et `bugClass` : grille de `code-review`. |
| [.agents/skills/](.agents/skills/) | Skills maison et vendorisés ; liste et mise à jour : [docs/agents/skills.md](docs/agents/skills.md). |
| [harness/](harness/) · [.t3/workflows/](.t3/workflows/) | Cœur sans dépendance (`core.ts`, `briefs.ts`) + adapter T3 Code (`just sync-workflows`, `just deploy-workflows`). |
| [executors/sandcastle/](executors/sandcastle/) | Exécuteur à dépendances (ADR 0019) : contrat JSON, Cage, proxy, récolte. Installation : [docs/agents/executors.md](docs/agents/executors.md). |
| [templates/](templates/) | Socles `project-base/` et `home/`, forges `forges/` (GitHub/GitLab, ADR 0008), profils `stacks/` (`python`, `ts`, `ts-web` et `ts-effect` qui étendent `ts`, ADR 0011). |
| [justfile](justfile) | Recettes du kit ; index complet : `just --list`. |

## Agent skills
- **Issue tracker** : GitHub Issues pour les tickets, `docs/specs/` pour les specs. See `docs/agents/issue-tracker.md`.
- **Triage labels** : rôles canoniques. See `docs/agents/triage-labels.md`.
- **Domain docs** : single-context (`GLOSSARY.md`, `docs/adr/`). See `docs/agents/domain.md`.
- **Workflows T3** : version, snapshot et déploiement. See `docs/agents/workflows.md`.
- **Runs** : étapes, questions, gate PR, échecs, levée du guard et labels. See `docs/agents/runs.md`.
- **Exécuteur Sandcastle** : installation, contrat JSON, Cage et purge. See `docs/agents/executors.md`.
- **Modèles et matrice** : `models.json` v2 (fallbacks, délégation), catalogue T3 hors-ligne, rendu et validation. See `docs/agents/models.md`.
- **Skills** : maison vs vendorisés, mise à jour et pièges. See [docs/agents/skills.md](docs/agents/skills.md).
