# Règles globales du contexte

Ce fichier est lié par `just setup` dans `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, etc.
Les règles écrites ici s'appliquent à toutes les sessions et dans chaque worktree de projet
(où l'`AGENTS.md` du home n'est pas chargé). L'`AGENTS.md` local d'un projet prime sur ce fichier.

## Règles
- Modèles et fournisseurs autorisés : [à compléter]
- Données et secrets interdits dans les prompts : [à compléter]
- Conventions transverses (forges, registres, sécurité) : [à compléter]

## Registres et réseau
Valeurs propres à ce contexte, à poser dans l'environnement des postes et des runners (jamais dans le kit) :
- Registres : `NPM_CONFIG_REGISTRY`, `UV_DEFAULT_INDEX`, images CI (`CI_IMAGE`), `JUST_INSTALL_URL`,
  `PLAYWRIGHT_DOWNLOAD_HOST` : [à compléter]
- Proxy : `HTTPS_PROXY`, `NO_PROXY` : [à compléter]
- CA interne : `NODE_EXTRA_CA_CERTS` et `SSL_CERT_FILE` sur les postes, `EXTRA_CA_CERTS` (variable CI de
  type fichier) sur GitLab : [à compléter]

<!-- Matrice de délégation et de modèles : générée depuis models.json par `just models` ; ne pas éditer à la main. -->
<!-- models:start -->
<!-- models:end -->
