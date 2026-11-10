# Relay de tempo real do Orvya (services/realtime): SSE de alertas sem um processo PHP por conexão.
# Sem dependências npm: só a biblioteca padrão do Node. Contexto de build: raiz de orvya-php/.
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
WORKDIR /app
COPY services/realtime/lib.mjs services/realtime/server.mjs ./
USER node
EXPOSE 3400
CMD ["node", "server.mjs"]
