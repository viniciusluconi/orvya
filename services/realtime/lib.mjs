// Peças puras do relay de tempo real: protocolo RESP (Redis) e quadros SSE. Testadas em test.mjs.

/** Comando RESP: array de bulk strings. */
export function encodeCommand(args) {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const buf = Buffer.from(String(arg));
    out += `$${buf.length}\r\n${buf.toString('binary')}\r\n`;
  }
  return Buffer.from(out, 'binary');
}

/**
 * Leitor incremental de respostas RESP2. `push(chunk)` acumula; `next()` devolve a próxima resposta completa ou
 * `undefined` quando falta dado. Erros do Redis viram `{ error }`.
 */
export class RespReader {
  constructor() { this.buf = Buffer.alloc(0); }

  push(chunk) { this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk; }

  next() {
    const r = this.#parse(0);
    if (!r) return undefined;
    this.buf = this.buf.subarray(r.end);
    return r.value;
  }

  #line(pos) {
    const end = this.buf.indexOf('\r\n', pos);
    return end < 0 ? null : { text: this.buf.toString('utf8', pos + 1, end), end: end + 2 };
  }

  #parse(pos) {
    if (pos >= this.buf.length) return null;
    const type = String.fromCharCode(this.buf[pos]);
    const line = this.#line(pos);
    if (!line) return null;
    switch (type) {
      case '+': return { value: line.text, end: line.end };
      case '-': return { value: { error: line.text }, end: line.end };
      case ':': return { value: Number(line.text), end: line.end };
      case '$': {
        const len = Number(line.text);
        if (len < 0) return { value: null, end: line.end };
        if (this.buf.length < line.end + len + 2) return null;
        return { value: this.buf.toString('utf8', line.end, line.end + len), end: line.end + len + 2 };
      }
      case '*': {
        const count = Number(line.text);
        if (count < 0) return { value: null, end: line.end };
        const items = [];
        let at = line.end;
        for (let i = 0; i < count; i++) {
          const item = this.#parse(at);
          if (!item) return null;
          items.push(item.value);
          at = item.end;
        }
        return { value: items, end: at };
      }
      default: throw new Error(`RESP inválido: ${type}`);
    }
  }
}

/** Quadro SSE de uma mensagem publicada, igual ao `EventStream::frame` do PHP. */
export function frame(message) {
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return `event: ${parsed.type ?? 'message'}\ndata: ${message}\n\n`;
    }
  } catch { /* não é JSON */ }
  return `data: ${message}\n\n`;
}

/** Abertura do stream, byte a byte igual à do PHP: `retry` e o evento `ready`. */
export function preamble(now = new Date()) {
  return `retry: 5000\nevent: ready\ndata: ${JSON.stringify({ at: now.toISOString() })}\n\n`;
}

/**
 * Reconexão pedida ao navegador quando o PHP responde 503 (manutenção de banco, controle ilegível): o `Retry-After`
 * em segundos vira o `retry` do SSE; sem ele, 10 s, o mesmo da manutenção.
 */
export function retryAfterMs(header, fallbackMs = 10000) {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 && String(header ?? '').trim() !== '' ? Math.round(seconds * 1000) : fallbackMs;
}

/** Quadro que só ajusta o intervalo de reconexão do EventSource. */
export function retryFrame(ms) {
  return `retry: ${ms}\n\n`;
}
