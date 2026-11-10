# Serviço especializado em Node do Orvya (services/engine). Contexto de build: raiz de orvya-php/.
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
# onnxruntime-node (rosto na foto do documento) roda só na CPU: sem os binários CUDA (~350 MB).
ENV ONNXRUNTIME_NODE_INSTALL=skip
WORKDIR /repo/services/engine
# As dependências vêm antes do código: alteração de código não reinstala os pacotes.
COPY services/engine/package.json services/engine/package-lock.json ./
RUN npm ci
COPY frontend/packages/tokens /repo/frontend/packages/tokens
COPY frontend/packages/shared /repo/frontend/packages/shared
COPY frontend/tsconfig.base.json /repo/frontend/tsconfig.base.json
COPY services/engine/ ./
# frontend/packages/shared importa zod e decimal.js: o typecheck e os testes resolvem a partir da raiz do repositório.
RUN ln -s /repo/services/engine/node_modules /repo/node_modules
RUN node /repo/frontend/packages/tokens/build.mjs \
 && npx prisma generate \
 && npm run build

FROM build AS prod-deps
RUN npm prune --omit=dev

FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
# libreoffice-writer e fonts-liberation: conversão DOCX → PDF; bzip2: descompactação da lista diária do CNJ.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates bzip2 libreoffice-writer fonts-liberation && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /repo/services/engine/node_modules ./node_modules
COPY --from=build /repo/services/engine/dist ./dist
COPY services/engine/public ./public
COPY services/engine/models ./models
# O código roda como `node` e precisa ler o que veio do contexto do Windows com permissões restritas.
RUN chmod -R a+rX /app && test -r /app/dist/main.js && test -r /app/models/ultraface-rfb-320.onnx
USER node
EXPOSE 3300
CMD ["node", "dist/main.js"]
