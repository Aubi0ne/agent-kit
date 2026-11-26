# Home Repo — point d'entrée des sessions agentiques

Toute session commence ici. Ce dépôt porte l'universel : pointeurs vers les projets, standards
transverses, skills partagés, harness de workflows, template de projet. Le code des projets vit
dans leurs propres dépôts, listés dans `INSTANCE.md`, jamais ici. Langage : `GLOSSARY.md` ;
décisions : `docs/adr/`.

Prérequis : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18. Optionnels : CLI de la
forge (`gh` pour GitHub, `glab` pour GitLab), un moteur de workflows (voir plus bas).
Forges : GitHub et GitLab (gitlab.com ou interne) à égalité ; tout le reste ne dépend que de git (ADR 0008).

## Préséance
Lire aussi `INSTANCE.md` : règles et projets propres à cette instance (perso, équipe, entreprise),
qui priment sur ce fichier. L'`AGENTS.md` local d'un projet **prime toujours** sur les deux. Les
règles anti-triche, elles, sont mécaniques (`just guard`) : rien ne les lève sauf un humain.

## Ouvrir une session sur un projet
1. Résoudre le projet dans la table `## Projets` d'`INSTANCE.md` (nom → chemin, remote, base).
2. Chemin absent : `git clone <remote> <chemin>` (par défaut, dossier frère du Home Repo).
3. Lire l'`AGENTS.md` local, puis `docs/ARCHITECTURE.md`.
4. Tout travail sur un dépôt cible se fait dans un worktree dédié, jamais dans le checkout principal :
   `git -C <chemin> worktree add -b <type>/<slug> <parent du chemin>/.worktrees/<projet>/<slug> origin/<base>`
   (après `git -C <chemin> fetch origin <base>`). Les workflows créent le leur de la même façon.
5. Projet sans `just guard` / `just check` / skill `verify` : lancer `/init-project` (retrofit) d'abord.
6. Hors du Home Repo, ses skills restent disponibles s'ils ont été liés une fois : `just link-skills`.

## Deux modes, jamais mélangés
**Interactif — arbitrages produit/design** (l'humain décide) :
`grill-me` (lever les ambiguïtés) → `to-spec` (`docs/specs/`) → `to-tickets`
(`docs/tickets/`, modèle `templates/project-base/docs/tickets/_TEMPLATE.md`).
Un ticket est prêt quand chaque critère `AC-n` est observable et la preuve `/verify` attendue est écrite.

**Autonome — exécution d'un ticket prêt** (workflow `ticket-to-pr`) :
`implement` / `tdd` → `just guard` + `just check` → `/verify` → `code-review` → gate humain → `pr`.
Un ticket ambigu repart en interactif ; l'agent n'arbitre pas le produit.

## Moteurs de workflows (optionnels, interchangeables)
- `harness/` : tout le déterministe (worktree, gate, preuve, registre de review, rétro, forge) et les
  briefs des agents, sans dépendance. La séquence de référence est en tête de `harness/core.ts`.
  GitLab interne dont l'hôte ne contient pas « gitlab » : le déclarer dans `GITLAB_HOSTS`.
- Un moteur n'apporte que la durabilité (journal, threads d'agents, questions, stockage). Adapter
  fourni : **T3 Code**, `.t3/workflows/` (`just sync-workflows`, puis `t3 project add <chemin>` par dépôt).
- Autre moteur : écrire son adapter sur `harness/` en suivant la même séquence.
- Sans moteur : la session suit la même séquence à la main, dans le même ordre, mêmes plafonds.

## Définition de « terminé »
1. `just guard && just check` verts sur le commit livré.
2. Preuve `/verify` sur ce même commit : artefacts existants, critères observés.
3. Review sans blocker ouvert, chaque finding citant `STD-xxx`, une règle locale, `INV-xx` ou `AC-n`.
4. PR créée après validation humaine. Seul un humain merge.

## Anti-triche (global, vérifié par `scripts/agent-guard.sh` : pre-commit, workflow, CI)
- Ne jamais désactiver, isoler ou supprimer un test, ni affaiblir une assertion.
- Ne jamais affaiblir lint, format, types ou couverture : ni config sans `docs/lint-opt-outs.md`, ni
  suppression inline.
- Ne jamais réécrire une ADR (en écrire une qui la remplace) ni employer un terme `_Avoid_` du glossaire.
- Ne jamais modifier CI, hooks, `justfile`, canaries ou le guard pour faire passer un changement.
- Ne jamais lancer `just fix` : commiter, le pre-commit corrige et n'affiche que le reste.
- Ne jamais contourner la CI (`--no-verify`, push direct sur la base, retry jusqu'au vert).
- `ALLOW_GUARD_CHANGES=1` / label `allow-guard-changes` : décision humaine uniquement.
- Bloqué ? Le dire et s'arrêter. Un échec honnête vaut mieux qu'un vert truqué.

## Index
| Où | Quoi |
| :--- | :--- |
| `INSTANCE.md` | Propre à l'instance : ses règles et sa table `## Projets`. Jamais écrasé par `just kit-update`. |
| `standards/CODING_STANDARDS.md` | Règles `STD-xxx`, sévérités, classes de bugs : la grille de `code-review`. |
| `.agents/skills/` | `init-project`, `verify` (Home Repo) + 19 skills de `mattpocock/skills` vendorisés (`.agents/vendored-skills.json`). |
| `harness/` | Cœur indépendant du moteur : `core.ts` (code), `briefs.ts` (prompts). |
| `.t3/workflows/` | Adapter T3 Code : `ticket-to-pr.ts`, `weekly-retro.ts`. |
| `templates/project-base/` | Socle : guard, canaries, ratchets, hooks, `check` unique, CI, release, glossaire, ADR ; `[TODO: CUSTOMIZE]`. |
| `templates/forges/` | Couche GitLab (CI, CODEOWNERS, modèle de MR) ; `scripts/compose.sh --forge gitlab`. |
| `templates/stacks/` | Profils prêts à l'emploi au-dessus du socle : `python` (uv, ruff, pyright, import-linter), `ts` (TS 7, oxlint, Biome, dependency-cruiser, knip, Vitest). |
| `justfile` | `check`, `check-stacks`, `check-forges`, `guard`, `link-skills`, `update-skills`, `kit-update`, `adopt`, `sync-workflows`. |

## Agent skills

### Issue tracker
Markdown local : specs dans `docs/specs/`, tickets dans `docs/tickets/`. See `docs/agents/issue-tracker.md`.

### Triage labels
Rôles canoniques, inchangés. See `docs/agents/triage-labels.md`.

### Domain docs
Single-context : `GLOSSARY.md` + `docs/adr/` à la racine. See `docs/agents/domain.md`.
