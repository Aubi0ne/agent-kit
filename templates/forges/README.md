# Forges et contexte entreprise

GitHub et GitLab sont pris en charge à égalité. Le cœur du Kit (garde-fous, ratchets, hooks,
livraison, release) ne dépend que de `git` et `just`
([ADR 0008](../../docs/adr/0008-independance-de-la-forge.md)).

| | GitHub | GitLab (gitlab.com ou interne) |
| :--- | :--- | :--- |
| CI des projets | `.github/workflows/` (défaut) | `compose.sh --forge gitlab` : [.gitlab-ci.yml](gitlab/.gitlab-ci.yml) |
| Revue | `.github/CODEOWNERS`, modèle de PR | `.gitlab/CODEOWNERS`, modèle de MR |
| Levée humaine | labels `allow-protected-changes` (bornée, défaut) et `allow-guard-changes` (complète, prioritaire si les deux sont présents) | mêmes labels sur la MR, même priorité |
| Livraison | environnements protégés, `promote` | environnements protégés, jobs manuels |
| Release | [scripts/release.sh](../project-base/scripts/release.sh) du Projet + `gh release` | [scripts/release.sh](../project-base/scripts/release.sh) du Projet + API Releases |
| Workflows agents | `gh` | `glab` (hôte interne : `GITLAB_HOSTS`) |
| CI du Kit | `.github/workflows/check.yml` | `.gitlab-ci.yml` |

## Contexte entreprise (registres internes, proxy, CA)

Le Kit ne contient aucune valeur d'entreprise : tout passe par des variables, défauts publics sinon.

| Besoin | Postes et GitLab CI | GitHub Actions |
| :--- | :--- | :--- |
| npm / pnpm | `NPM_CONFIG_REGISTRY` | environnement du runner |
| PyPI (uv) | `UV_DEFAULT_INDEX` | idem |
| Navigateurs Playwright | `PLAYWRIGHT_DOWNLOAD_HOST` | idem |
| Images CI | `CI_IMAGE` (GitLab) | — |
| Installeurs `just`, `uv`, `gitleaks` | `JUST_INSTALL_URL`, `UV_INSTALL_URL`, `GITLEAKS_DOWNLOAD_URL` | `JUST_INSTALL_URL`, `GITLEAKS_DOWNLOAD_URL` |
| Proxy | `HTTPS_PROXY`, `NO_PROXY` | idem |
| CA interne | `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` / `EXTRA_CA_CERTS` | magasin du runner |

Les variables de groupe GitLab priment sur celles du `.gitlab-ci.yml` : rien à modifier dans les
fichiers protégés. Verrous : `uv.lock` enregistre l'index utilisé à la résolution ; le générer avec
l'index interne. `just check-templates` refuse toute URL de registre public en dur hors valeur par
défaut d'une variable ([tests/corporate.test.sh](../../tests/corporate.test.sh)). Valeurs réelles :
[global/AGENTS.md](../home/global/AGENTS.md) du home.

## Composer un projet pour une forge

```sh
# --forge gitlab pose .gitlab-ci.yml et ses canaries ; le reste du Socle est commun.
scripts/compose.sh --forge gitlab <stack|none> <cible>
```

Voir [scripts/compose.sh](../../scripts/compose.sh) et [templates/forges/gitlab/](gitlab/).
