FROM node:24-alpine AS build
# Origem pública (canonical, sitemap, robots) e aplicativo de login/cadastro.
ARG SITE_ORIGIN=https://orvya.net
ARG APP_ORIGIN=https://app.orvya.net
ENV SITE_ORIGIN=$SITE_ORIGIN APP_ORIGIN=$APP_ORIGIN
WORKDIR /repo
# Font Awesome 3.2.1 (mesmo pacote do app), servido localmente, sem CDN.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/website/package.json ./apps/website/
RUN corepack enable && pnpm install --frozen-lockfile --filter @orvya/website --prod
COPY packages/ui/fa-symbols.json ./packages/ui/
COPY packages/ui/promotions ./packages/ui/promotions
COPY packages/ui/acquisition ./packages/ui/acquisition
COPY packages/shared/src/planPricingRuntime.js ./packages/shared/src/
COPY apps/website/build.mjs ./apps/website/
COPY apps/website/src ./apps/website/src
COPY apps/website/public ./apps/website/public
# Mesmos documentos jurídicos usados pelo aplicativo.
COPY apps/web/src/pages/public/legal/*.md ./apps/web/src/pages/public/legal/
RUN node apps/website/build.mjs

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/website/dist ./dist
COPY --chown=node:node apps/website/server.mjs ./
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server.mjs"]
