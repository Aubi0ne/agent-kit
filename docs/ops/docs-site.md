# Site de documentation (Dokploy, tailnet-only)

Rendu docsify du dépôt : `site/` + `scripts/docs-site.mjs` (archive de l'arbre de travail filtré par
`.gitignore` + sidebar générée depuis `docs/README.md`). Le site est **privé** :
`docs.fabertools.app`, middleware `tailscale-only@file`.

Déploiement actuel : **app Dokploy `Docs`** (projet `Agent Kit`, env `production`), build Dockerfile
depuis `Aubi0ne/agent-kit` (`main`), service Swarm `app-reboot-solid-state-card-2mwlko`, labels Swarm
Traefik. Le fallback Compose a été retiré.

## Construire

```sh
just docs-build        # dist/
just docs-check        # archive filtrée + sidebar, sans écrire
```

Le `Dockerfile` construit `dist/` puis sert avec nginx. Il a besoin de `.git` dans le contexte
(index temporaire et objets git, jamais `.git/index` n'est écrit) ; `.git` n'est jamais dans l'image
finale. Ne pas ajouter `.git` à un `.dockerignore`.

docsify v5.1.0 est chargé depuis jsDelivr (MIT) : le site a besoin d'internet en plus de Tailscale.
Les fichiers Markdown restent servis localement ; seul le moteur de rendu est externe.

Le site contient l'arbre de travail du Kit, filtré par `.gitignore` : `.scratch`, `node_modules`,
`dist` et `.git` sont exclus. `just docs-check` voit donc les pages non trackées ou modifiées, comme
la CI.

## Navigation

`docs/README.md` est **généré** depuis `docs/nav.json` par `just docs-index`. Le manifeste déclare
les cinq sections (Démarrer, Comprendre, Guides, Référence, Décisions), les sous-groupes, les liens
GitHub pour `AGENTS.md` et les skills, et les archives datées en pied ; une section sans entrée reste
dans le manifeste mais n'est pas rendue. La sidebar docsify est dérivée de cet index. `just check-docs`
échoue si l'index a été modifié à la main ou a dérivé du manifeste, si une page publiée n'appartient
à aucune des trois classes (barre latérale, sous-index, archives) et si une entrée pointe un fichier
absent.

## URL publiées et redirections

`just docs-build` régénère `site/urls.txt` (une ligne par page et par ancre de `README.md`,
`AGENTS.md`, `GLOSSARY.md`, `docs/` et `standards/` ; les skills et templates n'y sont pas) ; `just docs-check`
échoue si la liste commitée dérive. Une page déplacée se déclare dans `site/redirects.json` (clé =
ancien chemin) et le build l'injecte dans l'`alias` docsify ; une ancre disparue se documente sous la
clé `anchors`, car docsify ne sait pas rediriger un fragment.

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
- `just docs-check` vert.

## Rollback

Redéployer le commit précédent depuis Dokploy, ou `application.redeploy` sur la version précédente.
Le site est statique : aucun état à migrer.
