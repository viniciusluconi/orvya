export class OutboundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutboundError';
  }
}

/** Corpo binário com teto aplicado durante a leitura, inclusive sem Content-Length. */
export async function readLimitedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new OutboundError('Resposta grande demais.');
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new OutboundError('Resposta grande demais.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

/** Corpo em texto, cancelando a leitura ao passar de `maxBytes`. */
export async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  return (await readLimitedBytes(response, maxBytes)).toString('utf8');
}

/** Corpo JSON com teto de bytes (texto vazio → `null`). */
export async function readLimitedJson<T>(response: Response, maxBytes: number): Promise<T> {
  const text = await readLimitedText(response, maxBytes);
  return (text ? JSON.parse(text) : null) as T;
}
