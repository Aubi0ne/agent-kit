# Site de documentation (Dokploy, tailnet-only)

Rendu docsify du dépôt : `site/` + `scripts/docs-site.mjs` (archive des fichiers suivis +
sidebar générée depuis `docs/README.md`). Le site est **privé** : `docs.fabertools.app`, middleware
`tailscale-only@file`.

## Construire

```sh
just docs-build        # dist/
just docs-check        # archive filtrée + sidebar, sans écrire
```

Le `Dockerfile` construit `dist/` puis sert avec nginx. Il a besoin de `.git` dans le contexte
(`git archive HEAD`) ; `.git` n'est jamais dans l'image finale. Ne pas ajouter `.git` à un
`.dockerignore`.

docsify v5.1.0 est chargé depuis jsDelivr (MIT) : le site a besoin d'internet en plus de Tailscale.
Les fichiers Markdown restent servis localement ; seul le moteur de rendu est externe.

Le site ne contient que les fichiers **suivis** du Kit : `.scratch`, `node_modules` et `.git` sont
exclus. Pour un fichier non suivi, il n'apparaît pas.

## Dokploy

- App Dockerfile, repo `Aubi0ne/agent-kit`, branche `main`.
- Domaine `docs.fabertools.app`, réseau `dokploy-network`.
- Labels Traefik (`labelsSwarm`) :

  ```yaml
  traefik.enable: "true"
  traefik.docker.network: "dokploy-network"
  traefik.http.routers.docs.rule: "Host(`docs.fabertools.app`)"
  traefik.http.routers.docs.entrypoints: "websecure"
  traefik.http.routers.docs.tls: "true"
  traefik.http.routers.docs.middlewares: "tailscale-only@file"
  traefik.http.services.docs.loadbalancer.server.port: "80"
  ```

- Aucun fichier dans `~/data/dokploy/traefik/dynamic/` : la route reste portée par les labels.
- TLS : certificat wildcard `*.fabertools.app`.

## Preuves

- Avec Tailscale : `curl -I https://docs.fabertools.app` → `200`, TLS valide.
- Sans Tailscale : refus (403 ou pas de connexion).
- `just docs-check` vert.

## Rollback

Redéployer le commit précédent depuis Dokploy. Le site est statique : aucun état à migrer.
