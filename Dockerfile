FROM node:26-alpine AS build
# archify (tt-a1i/archify) sert uniquement au build du site (validation + export SVG clair/sombre).
# Version épinglée, mise à jour désactivée ; jamais dans `just check-docs` (hors réseau, sans npm).
# Le prebuild `site/scripts/archify.mjs` lance `archify validate` puis
# `archify export-svg --theme both` avant `astro build`.
ENV ARCHIFY_UPDATE_CHECK_DISABLED=1
RUN apk add --no-cache git \
 && npm install -g --no-audit --no-fund archify@3.3.5
WORKDIR /repo
COPY . .
RUN rm -rf .git && git init -q && git add -A \
 && node scripts/docs-site.mjs --out site/src/content/docs --sidebar site/sidebar.generated.json --nav-out site/nav.json --nginx-out site/nginx-redirects.generated.conf \
 && cd site && npm ci --no-audit --no-fund && npm run build

FROM nginx:alpine
COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/site/nginx-redirects.generated.conf /etc/nginx/generated-redirects.conf
COPY --from=build /repo/site/dist /usr/share/nginx/html
