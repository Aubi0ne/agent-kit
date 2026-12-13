FROM node:24-alpine AS build
RUN apk add --no-cache git
WORKDIR /repo
COPY . .
RUN rm -rf .git && git init -q && git add -A \
 && node scripts/docs-site.mjs --out site/src/content/docs --sidebar site/sidebar.generated.json --nav-out site/nav.json --nginx-out site/nginx-redirects.generated.conf \
 && cd site && npm ci --no-audit --no-fund && npm run build

FROM nginx:alpine
COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/site/nginx-redirects.generated.conf /etc/nginx/generated-redirects.conf
COPY --from=build /repo/site/dist /usr/share/nginx/html
