# Chromium para os conectores judiciais que exigem navegador. Contexto de build: raiz de orvya-php/.
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS build
WORKDIR /build
COPY services/court-browser/package.json services/court-browser/package-lock.json ./
RUN npm ci
COPY services/court-browser/tsconfig.json ./
COPY services/court-browser/src src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
RUN apt-get update && apt-get install -y --no-install-recommends chromium xvfb ca-certificates fonts-liberation && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /build/node_modules ./node_modules
COPY --from=build /build/dist ./browser
RUN test -r /app/browser/courtBrowser.js
USER node
EXPOSE 3200
CMD ["node", "browser/courtBrowser.js"]
