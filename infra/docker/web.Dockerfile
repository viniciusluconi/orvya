# Nginx com o site público (HTML gerado no build), a SPA do aplicativo (app.html) e a API. Contexto de build: raiz de orvya-php/.
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /repo
COPY frontend/pnpm-workspace.yaml frontend/package.json frontend/pnpm-lock.yaml frontend/tsconfig.base.json ./
COPY frontend/packages packages
COPY frontend/apps/web apps/web
RUN pnpm install --filter @orvya/web... --frozen-lockfile
ENV NODE_OPTIONS=--max-old-space-size=1536
# Endereços públicos do site, do app e do Super Admin (canônicas, sitemap, links e o mapa de hosts do nginx) e, se
# definido, o catálogo de preços lido no build (GET /api/v1/plans); sem ele, o instantâneo versionado do site.
ARG VITE_SITE_ORIGIN=https://orvya.net
ARG VITE_APP_ORIGIN=https://app.orvya.net
ARG VITE_ADMIN_ORIGIN=https://admin.orvya.net
ARG SITE_PLANS_URL=
ENV VITE_SITE_ORIGIN=${VITE_SITE_ORIGIN} VITE_APP_ORIGIN=${VITE_APP_ORIGIN} VITE_ADMIN_ORIGIN=${VITE_ADMIN_ORIGIN} SITE_PLANS_URL=${SITE_PLANS_URL}
RUN node packages/tokens/build.mjs && cd apps/web && npx vite build && node scripts/site/nginx-hosts.mjs > /repo/nginx-hosts.conf

FROM nginx:1.27-alpine
RUN mkdir -p /etc/nginx/orvya
COPY infra/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY infra/nginx/fastcgi.conf /etc/nginx/orvya/fastcgi.conf
COPY infra/nginx/security-headers.conf /etc/nginx/orvya/security-headers.conf
COPY --from=build /repo/nginx-hosts.conf /etc/nginx/orvya/hosts.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
RUN chmod -R a+rX /usr/share/nginx/html
EXPOSE 80
