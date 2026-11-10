#!/usr/bin/env node
import { loadConfig, loadReadSecret, loadSecret } from './config';
import { AgentServer } from './server';

/** Ponto de entrada: `node dist/agent.js --config /etc/orvya-ops/agent.json` (segredo em OPS_AGENT_HMAC_SECRET). */
async function main() {
  const i = process.argv.indexOf('--config');
  const path = i > 0 ? process.argv[i + 1] : process.env.OPS_AGENT_CONFIG;
  const cfg = loadConfig(path);
  const agent = new AgentServer({ cfg, secret: loadSecret(), readSecret: loadReadSecret() });
  agent.sampler.start();
  await agent.listen();
  const stop = () => agent.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => {
  process.stderr.write(`ops-agent: falha ao iniciar: ${(e as Error).message}\n`);
  process.exit(1);
});
