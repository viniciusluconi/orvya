# Login das contas de IA pelas CLIs oficiais (Claude Code e Codex CLI), isolado do backend. Contexto: raiz do repositório.
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
# ca-certificates: a CLI do Codex usa os certificados do sistema; `script` (bsdutils) dá o terminal ao Claude Code.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates bsdutils && rm -rf /var/lib/apt/lists/* \
  && npm install -g --omit=dev @anthropic-ai/claude-code@2.1.336 @openai/codex@0.174.0 && npm cache clean --force
ENV NODE_ENV=production AI_LOGIN_DIR=/sessions PORT=3400
WORKDIR /app
COPY services/ai-login/server.mjs ./
USER node
EXPOSE 3400
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
