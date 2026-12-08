FROM node:22-alpine AS build
RUN apk add --no-cache git tar
WORKDIR /repo
COPY . .
RUN git config --global --add safe.directory /repo && node scripts/docs-site.mjs --out dist

FROM nginx:alpine
COPY --from=build /repo/dist /usr/share/nginx/html
