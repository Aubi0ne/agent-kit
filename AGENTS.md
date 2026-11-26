# Home Repo — point d'entrée des sessions agentiques

Dépôt universel : standards, skills, harness, templates. Le code des projets vit dans leurs dépôts (`INSTANCE.md`).
Préséance : `AGENTS.md` local d'un projet > `INSTANCE.md` > ce fichier. Garde-fous mécaniques : `just guard` (non négociables ; `ALLOW_GUARD_CHANGES=1` est une décision humaine).

## Session projet
1. Résoudre le projet dans `## Projets` d'`INSTANCE.md` (cloner si absent), lire son `AGENTS.md` et `docs/ARCHITECTURE.md`.
2. Travailler dans un worktree dédié (`<parent>/.worktrees/<projet>/<slug>`), jamais dans le checkout principal.
3. Contrat absent (`just guard`, `just check`, `/verify`) → `/init-project` en retrofit. Skills hors Home Repo : `just link-skills`.

## Modes et « terminé »
- **Interactif** (arbitrages produit) : `grill-me` → `to-spec` (`docs/specs/`) → `to-tickets` (`docs/tickets/`). Un agent n'arbitre pas le produit.
- **Autonome** (`ticket-to-pr`, séquence de référence dans `harness/core.ts`) : TDD → `just guard && just check` → `/verify` → `code-review` → gate humain → PR.
- **Terminé** = `just guard && just check` verts + preuve `/verify` sur le même commit + review sans blocker + validation humaine avant PR. Seul un humain merge.
- Ne jamais lancer `just fix` (le pre-commit corrige), ni `--no-verify`. Bloqué ? S'arrêter et le dire.

## Index
| Où | Quoi |
| :--- | :--- |
| `INSTANCE.md` | Règles et table `## Projets` propres à l'instance (préservé par `just kit-update`). |
| `GLOSSARY.md` · `docs/adr/` | Langage du domaine et décisions d'architecture (append-only). |
| `standards/CODING_STANDARDS.md` | Règles `STD-xxx`, sévérités et `bugClass` : grille de `code-review`. |
| `.agents/skills/` | `init-project`, `verify` + skills vendorisés (`.agents/vendored-skills.json`). |
| `harness/` · `.t3/workflows/` | Cœur sans dépendance (`core.ts`, `briefs.ts`) + adapter T3 Code (`just sync-workflows`). |
| `templates/` | Socle `project-base/`, forges `forges/` (GitHub/GitLab, ADR 0008), profils `stacks/` (`python`, `ts`). |
| `justfile` | `check`, `check-stacks`, `check-forges`, `guard`, `link-skills`, `update-skills`, `kit-update`, `adopt`, `sync-workflows`. |

## Agent skills
- **Issue tracker** : Markdown local (`docs/specs/`, `docs/tickets/`). See `docs/agents/issue-tracker.md`.
- **Triage labels** : rôles canoniques. See `docs/agents/triage-labels.md`.
- **Domain docs** : single-context (`GLOSSARY.md`, `docs/adr/`). See `docs/agents/domain.md`.
