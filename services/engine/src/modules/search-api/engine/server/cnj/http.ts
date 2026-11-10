import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { JUSBR_TIMING } from '../jusbr/timing';
import { SEARCH_POLICY } from '../searchPolicy';

/**
 * Cliente HTTP único das APIs do CNJ (Comunica/DJEN, a API do portal do JUS.BR/PDPJ e a API pública
 * do DataJud): um
 * `https.Agent` com keep-alive por serviço (as conexões são reaproveitadas entre as requisições),
 * com no máximo tantas conexões quanto o limitador deixa em andamento. Só este arquivo abre
 * conexões com esses domínios; toda chamada passa antes pelo limitador (`rate-limiter.ts`).
 */

export type CnjService = 'DJEN' | 'JUSBR' | 'DATAJUD';

/**
 * Conexões por serviço: igual ao máximo de requisições em andamento do limitador (no JUS.BR, uma
 * por sessão simultânea da conta; o limitador decide quantas saem).
 */
const MAX_SOCKETS: Record<CnjService, number> = {
  DJEN: SEARCH_POLICY.concurrency,
  JUSBR: JUSBR_TIMING.maxSessionLanes,
  DATAJUD: SEARCH_POLICY.concurrency,
};

/** Resposta acima deste tamanho é descartada (nunca lota a memória do processo). */
const MAX_BODY_BYTES = 64 * 1024 * 1024;
/** Junta fragmentos TLS antes do zlib: mantém o stream sem uma chamada nativa por fragmento. */
const DECODE_CHUNK_BYTES = 64 * 1024;

const agents = new Map<CnjService, https.Agent>();

function agentFor(service: CnjService): https.Agent {
  let agent = agents.get(service);
  if (!agent) {
    agent = new https.Agent({
      keepAlive: true,
      keepAliveMsecs: 30_000,
      maxSockets: MAX_SOCKETS[service],
      maxFreeSockets: MAX_SOCKETS[service],
      timeout: 60_000,
    });
    agents.set(service, agent);
  }
  return agent;
}

/**
 * Prazo para as consultas em andamento terminarem no cliente antigo depois de "Reiniciar serviço":
 * o tempo limite das consultas (20 s) mais uma folga.
 */
const RETIRE_AFTER_MS = 30_000;

/**
 * "Reiniciar serviço": as próximas requisições abrem conexões novas; as livres do cliente antigo
 * fecham na hora e as que estão em uso terminam a consulta (antes, `destroy()` cortava as consultas
 * em andamento, que contavam como falha do serviço e eram repetidas depois de gastar a vaga).
 */
export function resetHttpAgent(service: CnjService): void {
  const agent = agents.get(service);
  agents.delete(service);
  if (!agent) return;
  for (const sockets of Object.values(agent.freeSockets))
    for (const socket of sockets ?? []) socket.destroy();
  setTimeout(() => agent.destroy(), RETIRE_AFTER_MS).unref();
}

/**
 * Falha de rede ou tempo esgotado (repetida pelo limitador; nunca é resposta da API). `tooLarge`:
 * o corpo passou do teto (`maxBodyBytes`), o que nenhuma repetição resolve: o limitador não repete
 * nem conta a falha no circuito.
 */
export class CnjNetworkError extends Error {
  readonly timeout: boolean;
  readonly tooLarge: boolean;
  constructor(timeout: boolean, tooLarge = false) {
    super(timeout ? 'Tempo esgotado.' : tooLarge ? 'Resposta acima do tamanho máximo.' : 'Falha de conexão.');
    this.name = 'CnjNetworkError';
    this.timeout = timeout;
    this.tooLarge = tooLarge;
  }
}

export type HttpRequest = {
  method: 'GET' | 'POST';
  url: URL;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  /** Teto do corpo (comprimido e descompactado); padrão de 64 MB. */
  maxBodyBytes?: number;
};

export type HttpResult = {
  status: number;
  headers: Record<string, string | undefined>;
  body: Buffer;
};

export type HttpHooks = {
  signal?: AbortSignal;
  /** Persiste restrições assim que os headers chegam, mesmo que o corpo falhe depois. */
  onHeaders?: (status: number, headers: HttpResult['headers']) => Promise<void>;
};

function flatHeaders(message: IncomingMessage) {
  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(message.headers))
    headers[key.toLowerCase()] = Array.isArray(value) ? value.join(',') : value;
  return headers;
}

/** Descompacta enquanto recebe: não retém nem copia o corpo comprimido inteiro. */
function decoderFor(encoding: string | undefined): Transform | null {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
      return zlib.createGunzip({ chunkSize: DECODE_CHUNK_BYTES });
    case 'deflate':
      return zlib.createInflate({ chunkSize: DECODE_CHUNK_BYTES });
    case 'br':
      return zlib.createBrotliDecompress({ chunkSize: DECODE_CHUNK_BYTES });
    default:
      return null;
  }
}

/**
 * Abre a requisição e devolve a resposta assim que chegam os cabeçalhos. O tempo limite vale até
 * os cabeçalhos; depois, quem lê o corpo usa o que sobrou do prazo.
 */
function open(
  service: CnjService,
  request: HttpRequest,
  acceptEncoding: string,
  signal?: AbortSignal,
): Promise<{ message: IncomingMessage; clearTimer: () => void }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = https.request(request.url, {
      method: request.method,
      agent: agentFor(service),
      headers: {
        'Accept-Encoding': acceptEncoding,
        ...(request.body !== undefined ? { 'Content-Length': String(Buffer.byteLength(request.body)) } : {}),
        ...request.headers,
      },
    });
    const timer = setTimeout(() => {
      req.destroy(new CnjNetworkError(true));
    }, request.timeoutMs);
    const abort = () => req.destroy(new CnjNetworkError(false));
    const clearTimer = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    signal?.addEventListener('abort', abort, { once: true });
    req.on('response', (message) => {
      // O processamento dos headers pode esperar pelo banco. Evita erro sem listener nesse intervalo.
      message.on('error', () => undefined);
      settled = true;
      resolve({ message, clearTimer });
    });
    req.on('error', (error) => {
      clearTimer();
      if (settled) return;
      settled = true;
      reject(error instanceof CnjNetworkError ? error : new CnjNetworkError(false));
    });
    if (request.body !== undefined) req.write(request.body);
    if (signal?.aborted) abort();
    req.end();
  });
}

/**
 * Requisição com corpo limitado e descompactação em stream. Os tetos comprimido e descompactado
 * são independentes; prazo, cancelamento e excesso de bytes encerram toda a cadeia, inclusive zlib.
 * Cabeçalhos são persistidos antes de consumir o corpo, mesmo em respostas truncadas ou inválidas.
 */
export async function httpRequest(
  service: CnjService,
  request: HttpRequest,
  hooks: HttpHooks = {},
): Promise<HttpResult> {
  const startedAt = Date.now();
  const maxBytes = Math.min(MAX_BODY_BYTES, request.maxBodyBytes ?? MAX_BODY_BYTES);
  const { message, clearTimer } = await open(service, request, 'gzip, deflate, br', hooks.signal);
  try {
    try {
      await hooks.onHeaders?.(message.statusCode ?? 0, flatHeaders(message));
    } catch (error) {
      message.destroy();
      throw error;
    }
    const controller = new AbortController();
    const signal = hooks.signal ? AbortSignal.any([hooks.signal, controller.signal]) : controller.signal;
    const remaining = request.timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) throw new CnjNetworkError(true);
    const timer = setTimeout(() => controller.abort(), remaining);
    const chunks: Buffer[] = [];
    let compressedSize = 0;
    let size = 0;
    let pending: Buffer[] = [];
    let pendingSize = 0;
    const decoder = decoderFor(message.headers['content-encoding']);
    const counter = decoder
      ? new Transform({
          highWaterMark: DECODE_CHUNK_BYTES * 4,
          transform(chunk: Buffer, _encoding, callback) {
            compressedSize += chunk.length;
            if (compressedSize > maxBytes) return callback(new CnjNetworkError(false, true));
            pending.push(chunk);
            pendingSize += chunk.length;
            if (pendingSize < DECODE_CHUNK_BYTES) return callback();
            const block = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingSize);
            pending = [];
            pendingSize = 0;
            callback(null, block);
          },
          flush(callback) {
            if (pendingSize)
              this.push(pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingSize));
            pending = [];
            pendingSize = 0;
            callback();
          },
        })
      : null;
    const output = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maxBytes) return callback(new CnjNetworkError(false, true));
        chunks.push(chunk);
        callback();
      },
    });
    try {
      // Sem compressão, um único contador/coletor basta: não copia nem agrupa o mesmo corpo duas vezes.
      await pipeline(decoder && counter ? [message, counter, decoder, output] : [message, output], {
        signal,
      });
    } catch (error) {
      throw error instanceof CnjNetworkError
        ? error
        : new CnjNetworkError(controller.signal.aborted || Date.now() - startedAt >= request.timeoutMs);
    } finally {
      clearTimeout(timer);
    }
    return {
      status: message.statusCode ?? 0,
      headers: flatHeaders(message),
      body: Buffer.concat(chunks, size),
    };
  } finally {
    clearTimer();
    if (!message.readableEnded) message.destroy();
  }
}
