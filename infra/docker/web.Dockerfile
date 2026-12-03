# Nginx com a SPA do aplicativo (index.html) e a API. Contexto de build: raiz de orvya-php/.
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /repo
COPY frontend/pnpm-workspace.yaml frontend/package.json frontend/pnpm-lock.yaml frontend/tsconfig.base.json ./
COPY frontend/packages packages
COPY frontend/apps/web apps/web
RUN pnpm install --filter @orvya/web... --frozen-lockfile
ENV NODE_OPTIONS=--max-old-space-size=1536
# Domínio do site público e da central de ajuda (fora deste repositório), para os links do app para o site.
ARG VITE_SITE_ORIGIN=https://orvya.net
ENV VITE_SITE_ORIGIN=${VITE_SITE_ORIGIN}
RUN node packages/tokens/build.mjs && cd apps/web && npx vite build

FROM nginx:1.27-alpine
RUN mkdir -p /etc/nginx/orvya
COPY infra/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY infra/nginx/fastcgi.conf /etc/nginx/orvya/fastcgi.conf
COPY infra/nginx/security-headers.conf /etc/nginx/orvya/security-headers.conf
COPY infra/nginx/widget-headers.conf /etc/nginx/orvya/widget-headers.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
RUN chmod -R a+rX /usr/share/nginx/html
EXPOSE 80
