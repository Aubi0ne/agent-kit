# Agent Kit

Outillage générique pour travailler avec des agents de code sur plusieurs dépôts : consignes,
skills, standards de review, harness de workflows et templates, séparés des dépôts personnels ou
professionnels (ADR 0010) en trois couches :

1. **Kit** (`agent-kit`, ce dépôt) : outillage universel, sans aucun projet privé.
2. **Home Repo** (`home-perso`, `home-pro`, modèle `templates/home/`) : pointeurs `## Projets`, règles
   globales (`global/AGENTS.md`) et skills propres au contexte. Consomme le kit sur un tag (`kit_ref`).
3. **Projets** : dépôts autonomes dotés de `AGENTS.md`, `just guard`/`just check` et `/verify`.

Principe : une règle qu'aucune machine ne vérifie n'existe pas pour un agent. Le dépôt encode donc
ses règles en garde-fous mécaniques (`just guard`), chacun prouvé par un canary, et ne garde en prose
que les jugements (`standards/CODING_STANDARDS.md`).

## Démarrer

```sh
just check                # vérifie le kit lui-même
just check-home <chemin>  # vérifie le contrat d'un Home Repo externe
just check-contract <chemin>  # valide harness.json d'un dépôt (remote, workflows, recettes just)
just project-status <nom> # mesure l'avancement d'onboarding d'un Projet (8 étapes, sans état stocké)
just check-stacks         # prouve chaque profil de stack sur un vrai projet (réseau, uv et pnpm)
just check-forges         # pipelines GitLab valides, release.sh avec git-cliff (réseau, uv)
just link-skills          # rend les skills du kit disponibles dans toutes les sessions
```

Prérequis : `git`, `bash`, [`just`](https://just.systems), Node ≥ 22.18, `openssl` (certificat jetable des tests TLS de la recette Jira).

## Contenu

| Dossier | Rôle |
| :--- | :--- |
| `AGENTS.md` | Consignes du kit. `CLAUDE.md` l'importe. |
| `standards/` | Règles `STD-xxx` citées par la review. |
| `.agents/skills/` | Skills : les nôtres et ceux de [mattpocock/skills](https://github.com/mattpocock/skills) (MIT), vendorisés à un commit précis. |
| `templates/project-base/` | Socle d'un projet : garde-fous, canaries, ratchets de dette et de couverture, hooks, CI, release (git-cliff), glossaire, ADR, `/verify`. |
| `templates/stacks/` | Profils prêts à l'emploi : `python` (uv, ruff, pyright strict, import-linter, deptry, pytest, mutmut) `ts` (TypeScript 7, oxlint type-aware, Biome, dependency-cruiser, knip, Vitest, Stryker) `ts-web` (étend `ts` : React, Vite, Vitest jsdom, Playwright) et `ts-effect`, expérimental (étend `ts` : Effect 4 de bout en bout, serveur HttpApi et page Effect UI). |
| `templates/home/` | Socle d'un Home Repo (`AGENTS.md`, `global/AGENTS.md`, `machine.json`, `justfile` épinglé sur un tag `kit_ref`). |
| `harness/` | Logique déterministe des workflows, sans moteur. |
| `.t3/workflows/` | Adapter pour [T3 Code](https://github.com/pingdotgg/t3code) : `ticket-to-pr`, `weekly-retro`. |
| `docs/adr/` | Décisions du kit. |

## Créer un Projet (nouveau, greenfield)

`/new-project` (`.agents/skills/new-project/SKILL.md`) unifie le parcours de création d'un Projet, sans
état stocké : cadrage d'abord (`/grill-with-docs` en une session, ou dépôt nu + `/wayfinder` pour un
Projet gros/flou) → `/to-spec` (`docs/specs/` + `GLOSSARY.md` ≥ 3 termes) → `/init-project` en une passe
stricte → `/to-tickets` → enregistrement T3 (`t3 project add`) → premier `ticket-to-pr` manuel, puis
proposition de la ligne `## Dispatch` (jamais écrite automatiquement). Reprise à tout moment :
`just project-status <nom> --json` depuis `$AGENT_HOME` donne la première étape bloquante.

## Projets existants (brownfield, legacy)

`/init-project` en retrofit pose le socle sans réécrire le dépôt : ni code d'exemple, manifestes et
hooks existants préservés (husky, lefthook, pre-commit enchaînés), chemins adaptés en tête de
`stack.just`, format vérifié sur les seuls fichiers touchés, dette existante (lint, types,
frontières, dépendances, code mort) enregistrée une fois par un humain : elle peut baisser, jamais
monter. Avant de toucher du code sans tests : skill `characterize`. GitLab : `compose.sh --forge gitlab`.
Livraison faite par un autre outil (CD externe, GitOps) : `compose.sh --delivery external` (ADR 0013).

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
| CI du Kit | `.github/workflows/check.yml` | `.gitlab-ci.yml` |

## Contexte entreprise (registres internes, proxy, CA)

Le kit ne contient aucune valeur d'entreprise : tout passe par des variables, défauts publics sinon.

| Besoin | Postes et runners | GitLab CI (variables de groupe ou de projet) | GitHub Actions |
| :--- | :--- | :--- | :--- |
| npm / pnpm | `NPM_CONFIG_REGISTRY` | idem | environnement du runner |
| PyPI (uv) | `UV_DEFAULT_INDEX` | idem | environnement du runner |
| Navigateurs Playwright | `PLAYWRIGHT_DOWNLOAD_HOST` | idem | environnement du runner |
| Images CI | — | `CI_IMAGE` | — |
| Installeurs `just`, `uv` | — | `JUST_INSTALL_URL`, `UV_INSTALL_URL` (CI du kit) | variable `JUST_INSTALL_URL` |
| Proxy | `HTTPS_PROXY`, `NO_PROXY` | idem | environnement du runner |
| CA interne | `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` | `EXTRA_CA_CERTS` (type fichier) | magasin du runner |

Les variables de groupe GitLab priment sur celles du `.gitlab-ci.yml` : rien à modifier dans les
fichiers protégés. Verrous : `uv.lock` enregistre l'index utilisé à la résolution ; le générer avec
l'index interne. `just check-templates` refuse toute URL de registre public en dur hors valeur par
défaut d'une variable (`tests/corporate.test.sh`). Valeurs réelles : `global/AGENTS.md` du home.

## Créer un Home Repo (perso, équipe, entreprise)

```sh
git clone <url du kit> agent-kit
cp -a agent-kit/templates/home/. home-perso && cd home-perso
git init -b main && git add -A && git commit -m "chore: init home-perso"
just setup   # checkout sur kit_ref, check-home, liens skills + global/AGENTS.md + workflows T3, AGENT_HOME dans service.env
```

- **Monter de version** : changer `kit_ref` dans le `justfile` du home puis relancer `just setup` (un simple `git checkout <tag>`, jamais de `git merge`).
- **Règles globales** : les règles qui doivent aussi s'appliquer aux workflows dans les worktrees projet vivent dans `global/AGENTS.md` du home (lié dans `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`…).
- **Routage des modèles** : `models.json` (optionnel) à la racine du home est l'unique source de la matrice de délégation : un principal et une liste ordonnée de fallbacks par rôle et par projet, des catégories humaines, les pièges à quota et l'exploration gratuite. Le bloc de `global/AGENTS.md` est généré (`just models`) et vérifié (`just check-models`). Voir `docs/agents/models.md` et l'ADR 0018.
- **Plafond machine** : `machine.json` (optionnel) à la racine du home borne les runs simultanés de l'hôte, tous Projets confondus (`{ "version": 1, "maxRuns": 3 }`). Absent ou `maxRuns` omis = aucun plafond ; un Projet peut demander moins (`dispatch.wip`), jamais plus ; `just check` refuse un `maxRuns` non entier ou inférieur à 1. Un run qui attend un humain ne compte pas.
- **Étanchéité perso / pro** : 1 serveur T3 = 1 home ; utiliser une machine, un utilisateur OS ou un devcontainer dédié pour isoler les contextes.

## Mettre à jour les skills tiers

`just update-skills` avance les skills vendorisés au dernier commit de leur source ; relire le diff
avant de commiter. Licences : `.agents/licenses/`.

## Licence

- Kit : [Apache-2.0](LICENSE).
- `templates/` : en plus, [MIT-0](templates/LICENSE). Les fichiers posés dans un projet par `compose.sh`
  ou `/init-project` deviennent les siens, sans obligation d'attribution ni de notice à conserver.
- Skills tiers vendorisés : leur licence d'origine, dans `.agents/licenses/`.
