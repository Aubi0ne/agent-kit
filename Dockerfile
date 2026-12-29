FROM node:26-alpine AS build
RUN apk add --no-cache git
# archify 3.3.5 : schémas Learn rendus au build du site (Node seul, hors réseau, sans Chrome ;
# ADR 0039 et 0041). La source `*.lifecycle.json` est versionnée, générée depuis la table typée
# et validée avant l'export SVG ; le prebuild exporte le schéma des 3 couches dans
# `site/public/archify/`.
ENV ARCHIFY_UPDATE_CHECK_DISABLED=1
RUN npm install -g archify@3.3.5 --no-audit --no-fund
WORKDIR /repo
COPY . .
RUN node --test site/tests/archify-ticket-loop.test.mjs site/scripts/archify.test.mjs
RUN node site/scripts/archify.mjs --check \
 && rm -rf site/src/generated/archify && mkdir -p site/src/generated/archify \
 && ARCHIFY_UPDATE_CHECK_DISABLED=1 archify validate site/src/archify/ticket-loop.lifecycle.json \
 && ARCHIFY_UPDATE_CHECK_DISABLED=1 archify export-svg --theme both site/src/archify/ticket-loop.lifecycle.json --out site/src/generated/archify
RUN rm -rf .git && git init -q && git add -A \
 && node scripts/docs-site.mjs --out site/src/content/docs --sidebar site/sidebar.generated.json --nav-out site/nav.json --nginx-out site/nginx-redirects.generated.conf \
 && cd site && npm ci --no-audit --no-fund && npm run build

FROM nginx:alpine
COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/site/nginx-redirects.generated.conf /etc/nginx/generated-redirects.conf
COPY --from=build /repo/site/dist /usr/share/nginx/html
