# Site de documentation (tailnet-only)

Rendu docsify du dépôt : `site/` + `scripts/docs-site.mjs` (archive des fichiers suivis +
sidebar générée depuis `docs/README.md`). Le site est **privé** : `docs.fabertools.app`, middleware
`tailscale-only@file`.

Déploiement actuel : service **Compose** `docs` dans `~/services/tools/docs`, sur `dokploy-network`.
L'app Dokploy n'a pas été créée : l'API a refusé la clé disponible (401). Dokploy reste la cible si
une clé valide est fournie.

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
exclus.

## Déploiement actuel (Compose)

```sh
cd ~/services/tools/docs
docker compose up -d --build
docker compose ps
```

Le compose construit `~/workspace/agent-kit/Dockerfile` (contexte du dépôt, `git archive HEAD`),
puis nginx. Container `docs`, réseau `dokploy-network`, labels Traefik `docs.fabertools.app`,
`tailscale-only@file` et `redirect-to-https@file`. Aucun état.

Après un merge qui touche la doc :

```sh
git -C ~/workspace/agent-kit pull --ff-only
cd ~/services/tools/docs && docker compose up -d --build
```

Registre : `~/docs/SYSTEM.md` (§ B, conteneur `docs`).

## Cible Dokploy (non utilisée)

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
  traefik.http.routers.docs-web.rule: "Host(`docs.fabertools.app`)"
  traefik.http.routers.docs-web.entrypoints: "web"
  traefik.http.routers.docs-web.middlewares: "redirect-to-https@file"
  ```

- Aucun fichier dans `~/data/dokploy/traefik/dynamic/` : la route reste portée par les labels.
- TLS : certificat wildcard `*.fabertools.app`.
- Une fois l'app créée, retirer le service Compose (`docker compose down` dans
  `~/services/tools/docs`) pour éviter deux routes sur le même host.

## Preuves

- Avec Tailscale : `curl -I https://docs.fabertools.app` → `200`, TLS valide.
- Sans Tailscale : la résolution `*.fabertools.app` pointe sur `100.67.135.98` (non routable
  publiquement) et `tailscale-only@file` refuse un client hors tailnet.
- `just docs-check` vert.

## Rollback

- Compose : redéployer le commit précédent (`git -C ~/workspace/agent-kit checkout <sha>` puis
  `docker compose up -d --build`), ou `docker compose down`.
- Dokploy : redéployer le commit précédent depuis l'UI.
