# Forges et contexte entreprise

GitHub et GitLab sont pris en charge à égalité. Le cœur du Kit (garde-fous, ratchets, hooks,
livraison, release) ne dépend que de `git` et `just` (ADR 0008).

| | GitHub | GitLab (gitlab.com ou interne) |
| :--- | :--- | :--- |
| CI des projets | `.github/workflows/` (défaut) | `compose.sh --forge gitlab` : `.gitlab-ci.yml` |
| Revue | `.github/CODEOWNERS`, modèle de PR | `.gitlab/CODEOWNERS`, modèle de MR |
| Levée humaine | label `allow-guard-changes` | label `allow-guard-changes` sur la MR |
| Livraison | environnements protégés, `promote` | environnements protégés, jobs manuels |
| Release | `scripts/release.sh` du Projet + `gh release` | `scripts/release.sh` du Projet + API Releases |
| Workflows agents | `gh` | `glab` (hôte interne : `GITLAB_HOSTS`) |
| CI du Kit | `.github/workflows/check.yml` | `.gitlab-ci.yml` |

## Contexte entreprise (registres internes, proxy, CA)

Le Kit ne contient aucune valeur d'entreprise : tout passe par des variables, défauts publics sinon.

| Besoin | Postes et runners | GitLab CI (variables de groupe ou de projet) | GitHub Actions |
| :--- | :--- | :--- | :--- |
| npm / pnpm | `NPM_CONFIG_REGISTRY` | idem | environnement du runner |
| PyPI (uv) | `UV_DEFAULT_INDEX` | idem | environnement du runner |
| Navigateurs Playwright | `PLAYWRIGHT_DOWNLOAD_HOST` | idem | environnement du runner |
| Images CI | — | `CI_IMAGE` | — |
| Installeurs `just`, `uv` | — | `JUST_INSTALL_URL`, `UV_INSTALL_URL` | variable `JUST_INSTALL_URL` |
| Proxy | `HTTPS_PROXY`, `NO_PROXY` | idem | environnement du runner |
| CA interne | `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` | `EXTRA_CA_CERTS` (type fichier) | magasin du runner |

Les variables de groupe GitLab priment sur celles du `.gitlab-ci.yml` : rien à modifier dans les
fichiers protégés. Verrous : `uv.lock` enregistre l'index utilisé à la résolution ; le générer avec
l'index interne. `just check-templates` refuse toute URL de registre public en dur hors valeur par
défaut d'une variable (`tests/corporate.test.sh`). Valeurs réelles : `global/AGENTS.md` du home.

## Composer un projet pour une forge

```sh
scripts/compose.sh --forge gitlab <stack|none> <cible>
```

Le profil `templates/forges/gitlab/` pose `.gitlab-ci.yml` et ses canaries ; le reste du Socle est
commun. Voir `templates/forges/gitlab/` et `scripts/compose.sh`.
