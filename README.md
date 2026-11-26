# Home Repo

Un point d'entrée unique pour travailler avec des agents de code sur plusieurs dépôts : consignes,
skills, standards de review, harness de workflows et template de projet, au même endroit.

Principe : une règle qu'aucune machine ne vérifie n'existe pas pour un agent. Le dépôt encode donc
ses règles en garde-fous mécaniques (`just guard`), chacun prouvé par un canary, et ne garde en prose
que les jugements (`standards/CODING_STANDARDS.md`).

## Démarrer

```sh
just check          # vérifie le Home Repo lui-même
just check-stacks   # prouve chaque profil de stack sur un vrai projet (réseau, uv et pnpm)
just link-skills    # rend ses skills disponibles dans toutes les sessions (Claude Code, Codex…)
```

Puis, dans une session d'agent ouverte ici : `/init-project` pour créer un projet ou outiller un
dépôt existant. Prérequis : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18.

## Contenu

| Dossier | Rôle |
| :--- | :--- |
| `AGENTS.md` | Consignes des agents, table des projets. `CLAUDE.md` l'importe. |
| `standards/` | Règles `STD-xxx` citées par la review. |
| `.agents/skills/` | Skills : les nôtres et ceux de [mattpocock/skills](https://github.com/mattpocock/skills) (MIT), vendorisés à un commit précis. |
| `templates/project-base/` | Socle d'un projet : garde-fous, canaries, ratchets de dette et de couverture, hooks, CI, release (git-cliff), glossaire, ADR, `/verify`. |
| `templates/stacks/` | Profils prêts à l'emploi : `python` (uv, ruff, pyright strict, import-linter, deptry, pytest) et `ts` (TypeScript 7, oxlint, Biome, dependency-cruiser, knip, Vitest). |
| `harness/` | Logique déterministe des workflows, sans moteur. |
| `.t3/workflows/` | Adapter pour [T3 Code](https://github.com/pingdotgg/t3code) : `ticket-to-pr`, `weekly-retro`. |
| `docs/adr/` | Décisions du Home Repo. |

## Mettre à jour les skills tiers

`just update-skills` avance les skills vendorisés au dernier commit de leur source ; relire le diff
avant de commiter. Licences : `.agents/licenses/`.
