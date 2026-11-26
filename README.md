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
just check-forges   # pipelines GitLab valides, release.sh avec git-cliff (réseau, uv)
just link-skills    # rend ses skills disponibles dans toutes les sessions (Claude Code, Codex…)
```

Puis, dans une session d'agent ouverte ici : `/init-project` pour créer un projet ou outiller un
dépôt existant. Prérequis : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18.

## Contenu

| Dossier | Rôle |
| :--- | :--- |
| `AGENTS.md` | Consignes des agents (le kit). `CLAUDE.md` l'importe. |
| `INSTANCE.md` | Propre à l'instance : règles et table des projets. |
| `standards/` | Règles `STD-xxx` citées par la review. |
| `.agents/skills/` | Skills : les nôtres et ceux de [mattpocock/skills](https://github.com/mattpocock/skills) (MIT), vendorisés à un commit précis. |
| `templates/project-base/` | Socle d'un projet : garde-fous, canaries, ratchets de dette et de couverture, hooks, CI, release (git-cliff), glossaire, ADR, `/verify`. |
| `templates/stacks/` | Profils prêts à l'emploi : `python` (uv, ruff, pyright strict, import-linter, deptry, pytest) et `ts` (TypeScript 7, oxlint, Biome, dependency-cruiser, knip, Vitest). |
| `harness/` | Logique déterministe des workflows, sans moteur. |
| `.t3/workflows/` | Adapter pour [T3 Code](https://github.com/pingdotgg/t3code) : `ticket-to-pr`, `weekly-retro`. |
| `docs/adr/` | Décisions du Home Repo. |

## Projets existants (brownfield, legacy)

`/init-project` en retrofit pose le socle sans réécrire le dépôt : ni code d'exemple, manifestes et
hooks existants préservés (husky, lefthook, pre-commit enchaînés), chemins adaptés en tête de
`stack.just`, format vérifié sur les seuls fichiers touchés, dette existante (lint, types,
frontières, dépendances, code mort) enregistrée une fois par un humain : elle peut baisser, jamais
monter. Avant de toucher du code sans tests : skill `characterize`. GitLab : `compose.sh --forge gitlab`.

## Forges

GitHub et GitLab sont pris en charge à égalité ; le cœur (garde-fous, ratchets, hooks, livraison,
release) ne dépend que de git et `just`.

| | GitHub | GitLab (gitlab.com ou interne) |
| :--- | :--- | :--- |
| CI des projets | `.github/workflows/` (défaut) | `compose.sh --forge gitlab` : `.gitlab-ci.yml` |
| Revue | `.github/CODEOWNERS`, modèle de PR | `.gitlab/CODEOWNERS`, modèle de MR |
| Levée humaine | label `allow-guard-changes` | label `allow-guard-changes` sur la MR |
| Livraison | environnements protégés, `promote` | environnements protégés, jobs manuels |
| Release | `scripts/release.sh` + `gh release` | `scripts/release.sh` + API Releases |
| Workflows agents | `gh` | `glab` (hôte interne : `GITLAB_HOSTS`) |
| CI du Home Repo | `.github/workflows/check.yml` | `.gitlab-ci.yml` |

Forgejo lit les workflows GitHub ; seule sa page de release reste à brancher.

## Adopter le kit (équipe, entreprise)

```sh
git clone <url du kit> home-repo && cd home-repo
just adopt <url du dépôt de l'instance> <nom>   # l'origine devient upstream, INSTANCE.md repart vierge
git push -u origin main
just kit-update                                   # plus tard : récupérer les évolutions du kit
```

Tout ce qui est propre à l'instance (règles, projets) vit dans `INSTANCE.md`, jamais écrasé par
`kit-update` ; ses skills tiers internes, dans `.agents/vendored-skills.local.json`.

## Mettre à jour les skills tiers

`just update-skills` avance les skills vendorisés au dernier commit de leur source ; relire le diff
avant de commiter. Licences : `.agents/licenses/`.
