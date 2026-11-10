import { startServer } from './http/server';

// Mesmo ajuste global do bootstrap do original: BigInt do Prisma sai como string no JSON.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

if (!process.env.ENGINE_TOKEN) console.warn('engine: ENGINE_TOKEN não definido; apenas /health responderá.');

const server = startServer(Number(process.env.PORT) || 3300);

process.on('unhandledRejection', (reason) => {
  console.error('engine: rejeição não tratada', reason);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
