# Site de documentation (Dokploy, tailnet-only)

Rendu **Astro + Starlight** du dépôt (ADR 0034, qui remplace la décision docsify de `#200`) :
l'app vit dans `site/` (dépendances npm isolées : `package.json`, `package-lock.json`,
`astro.config.mjs`), et `scripts/docs-site.mjs` stage les sources publiées — filtrées par
`.gitignore`, contexte racine du dépôt — dans `site/src/content/docs/` au build, sans jamais
modifier le dépôt (`README` → `index`, liens hors périmètre réécrits vers GitHub, ancres
normalisées `github-slugger`, `archive: true` injecté sur les archives datées). Le site est
**privé** : `docs.fabertools.app`, middleware `tailscale-only@file`.

Déploiement actuel : **app Dokploy `Docs`** (projet `Agent Kit`, env `production`), build Dockerfile
depuis `Aubi0ne/agent-kit` (`main`), service Swarm `app-reboot-solid-state-card-2mwlko`, labels Swarm
Traefik. Le fallback Compose a été retiré.

## Construire

```sh
just docs-build        # staging sous site/ + site/urls.txt régénéré (hors réseau, sans npm)
just docs-check        # staging temporaire + liens/ancres/urls, sans écrire
docker build -t agent-kit-docs .   # build complet : staging, npm ci, astro build, nginx
```

Le `Dockerfile` racine est multi-stage (`node:26-alpine` → `nginx:alpine`, Node `>= 22.23.4`
requis par `astro@7.5.1`) : il installe archify épinglé (`archify@3.3.5`,
`ARCHIFY_UPDATE_CHECK_DISABLED=1`), vérifie la source `*.lifecycle.json` synchronisée avec la
table typée, lance `archify validate` puis `archify export-svg --theme both` pour la boucle dans
`site/src/generated/archify/` (Node seul, hors réseau, sans Chrome), stage les sources, installe
les dépendances épinglées de `site/` (`npm ci`), puis le prebuild `site/scripts/archify.mjs` valide
et exporte le schéma des 3 couches dans `site/public/archify/` avant `astro build` (validation
`starlight-links-validator` incluse) ; nginx sert le `dist/`. `just check-docs` reste hors réseau et
n'appelle jamais archify (ADR 0039, 0041). Le contexte reste la racine du dépôt pour Dokploy ;
l'étape de build initialise un dépôt git éphémère dans la copie du contexte (inventaire filtré
par `.gitignore`, fonctionne aussi depuis un worktree lié dont le pointeur `.git` serait invalide
en conteneur), jamais dans l'image finale. Ne pas ajouter `.git` à un `.dockerignore`.

Le site est **auto-hébergé** : plus de CDN au rendu (contrairement à docsify). Seul le build
Docker a besoin du réseau (`npm ci`), hors Cage. Le contenu stagé, `site/node_modules/`,
`site/dist/` et les fichiers générés (`sidebar.generated.json`, copie de `nav.json`,
redirections nginx) sont gitignorés.

## Navigation

`docs/README.md` est **généré** depuis `docs/nav.json` par `just docs-index`. Le manifeste déclare
les cinq sections (Démarrer, Comprendre, Guides, Référence, Décisions), les sous-groupes, les liens
GitHub pour `AGENTS.md` et les skills, et les archives datées en pied ; une section sans entrée reste
dans le manifeste mais n'est pas rendue. La barre latérale Starlight est **générée** depuis ce même
manifeste (`site/sidebar.generated.json`, jamais copiée à la main) : les archives
(`specs/`, `spikes/`, `research/`) restent hors barre latérale, joignables par URL, déclassées en
recherche et exclues de `llms.txt`/`llms-full.txt`. `just check-docs` échoue si l'index a été
modifié à la main ou a dérivé du manifeste, si une page publiée n'appartient à aucune des trois
classes (barre latérale, sous-index, archives) et si une entrée pointe un fichier absent.

## URL publiées et redirections

`just docs-build` régénère `site/urls.txt` (une ligne par page et par ancre `github-slugger` du
corps de `README.md`, `GLOSSARY.md`, `docs/` et `standards/` ; `AGENTS.md`, les skills et les
templates n'y sont pas) ; `just docs-check` échoue si la liste commitée dérive. Une page déplacée
se déclare dans `site/redirects.json` (clé = ancien chemin) : le build l'injecte dans les
`redirects` Astro et dans les redirections nginx générées (anciennes routes `.md` et slug, en
301) ; une ancre disparue se documente sous la clé `anchors`, consommée par le script client de
la page d'accueil. Les anciens liens hash docsify (`/#/docs/...`, invisibles pour le serveur)
sont redirigés côté client vers `/docs/...` par ce même script.

## Déploiement Dokploy

- App **`Docs`**, projet **`Agent Kit`**, env `production`.
- Build **Dockerfile** : `Dockerfile`, contexte `.` ; source Git
  `https://github.com/Aubi0ne/agent-kit.git`, branche `main`.
- Domaine `docs.fabertools.app`, réseau `dokploy-network`.
- Labels Swarm Traefik :

  ```yaml
  traefik.enable: "true"
  traefik.swarm.network: "dokploy-network"
  traefik.http.routers.docs.rule: "Host(`docs.fabertools.app`)"
  traefik.http.routers.docs.entrypoints: "websecure"
  traefik.http.routers.docs.tls: "true"
  traefik.http.routers.docs.middlewares: "tailscale-only@file"
  traefik.http.services.docs.loadbalancer.server.port: "80"
  traefik.http.routers.docs-web.rule: "Host(`docs.fabertools.app`)"
  traefik.http.routers.docs-web.entrypoints: "web"
  traefik.http.routers.docs-web.middlewares: "redirect-to-https@file"
  ```

- Aucun fichier dans `~/data/dokploy/traefik/dynamic/` : la route reste portée par les labels.
- TLS : certificat wildcard `*.fabertools.app`.
- Après un merge qui touche la doc : redéployer l'app (UI Dokploy ou API `application.deploy`) ;
  le build relit `main`.
- Registre : `~/docs/SYSTEM.md` (service `app-reboot-solid-state-card-2mwlko`).

## Preuves

- Avec Tailscale : `curl -I https://docs.fabertools.app` → `200`, TLS valide.
- Sans Tailscale : la résolution `*.fabertools.app` pointe sur `100.67.135.98` (non routable
  publiquement) et `tailscale-only@file` refuse un client hors tailnet.
- `just docs-check` vert ; build Docker vert et page d'accueil Starlight servie par nginx
  (les cinq sections, pas la page par défaut de nginx).

## Rollback

Redéployer le commit précédent depuis Dokploy, ou `application.redeploy` sur la version précédente.
Le site est statique : aucun état à migrer.
