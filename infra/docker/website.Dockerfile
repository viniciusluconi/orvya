# Website institucional e central de ajuda. Contexto de build: raiz de orvya-php/.
# O build reconstrói o layout do monorepo original, esperado pelos caminhos relativos do gerador do site.
FROM node:24-alpine AS build
ARG SITE_ORIGIN=http://localhost:8089
ARG APP_ORIGIN=http://localhost:8088
ENV SITE_ORIGIN=$SITE_ORIGIN APP_ORIGIN=$APP_ORIGIN
WORKDIR /repo
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
COPY website/package.json ./apps/website/
RUN corepack enable && pnpm install --frozen-lockfile --filter @orvya/website --prod
COPY frontend/packages/ui/fa-symbols.json ./packages/ui/
COPY frontend/packages/ui/promotions ./packages/ui/promotions
COPY frontend/packages/ui/acquisition ./packages/ui/acquisition
COPY frontend/packages/shared/src/planPricingRuntime.js ./packages/shared/src/
COPY website/build.mjs ./apps/website/
COPY website/src ./apps/website/src
COPY website/public ./apps/website/public
COPY frontend/apps/web/src/pages/public/legal/ ./apps/web/src/pages/public/legal/
RUN node apps/website/build.mjs

FROM node:24-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/website/dist ./dist
COPY --chown=node:node website/server.mjs ./
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server.mjs"]
