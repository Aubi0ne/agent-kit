# Agent Kit — kit générique des sessions agentiques

- Dépôt universel : standards, skills, harness et templates.
- Aucun projet ni `INSTANCE.md` ici : chaque contexte (perso, pro) a son Home Repo (`$AGENT_HOME`, ADR 0010).
- Préséance : `AGENTS.md` local d'un projet > règles globales du home (`global/AGENTS.md` lié dans `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`…) > `AGENTS.md` du home (interactif).
- Garde-fous mécaniques : `just guard` ne se négocie pas. Le lever est une décision humaine, délégable par écrit au Home.

## Session projet

1. Résous le projet dans `## Projets` de `$AGENT_HOME/AGENTS.md` (clone-le si absent), lis son `AGENTS.md` et `docs/ARCHITECTURE.md`.
2. Travaille dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit ; nouveau projet → `/new-project` (reprise : `just project-status <nom>`) ; skills hors kit → `just link-skills`.

## Modes et « terminé »

- **Interactif** (arbitrages produit) : `grill-me` → `to-spec` (`docs/specs/`) → `to-tickets` (issues GitHub). Un agent n'arbitre pas le produit. `docs/agents/specs.md` prime sur `to-spec` ; jamais d'issue chapeau.
- **Autonome** (`ticket-to-pr`) : séquence et gate (`human` / `auto`) dans [runs.md](docs/agents/runs.md).
- **Terminé** = `just guard && just check` verts + preuve `/verify` sur le même commit + review sans blocker + validation humaine avant PR (ou au merge en `pr.gate: auto`). Ne merge pas sans ordre explicite de l'humain.
- N'utilise pas `--no-verify` ; si tu es bloqué, arrête-toi et dis-le.

## Index

- [docs/README.md](docs/README.md) : index des docs vivants, à ouvrir pour s'orienter.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : carte vivante, à lire avant de changer une frontière ou ajouter un composant.
- [standards/CODING_STANDARDS.md](standards/CODING_STANDARDS.md) : règles `STD-xxx`, sévérités et `bugClass`, grille de `code-review`.
- [.agents/skills/](.agents/skills/) : skills maison et vendorisés ; liste et mise à jour dans [skills.md](docs/agents/skills.md).
- [docs/agents/models.md](docs/agents/models.md) : `models.json` (fallbacks, délégation) et rendu des modèles, à lire avant de changer un modèle.

## Agent skills

- **Issue tracker** : tickets sur GitHub Issues, specs dans `docs/specs/`. Voir `docs/agents/issue-tracker.md`.
- **Triage labels** : rôles canoniques. Voir `docs/agents/triage-labels.md`.
- **Domain docs** : single-context (`GLOSSARY.md`, `docs/adr/`). Voir `docs/agents/domain.md`.
- Workflows T3, runs, exécuteur, modèles et skills : une page par sujet dans `docs/agents/`.
