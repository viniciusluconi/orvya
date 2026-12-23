import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MAX_LINE_BYTES = 2 * 1024 * 1024;
/** Entregue no lugar do registro acima do teto: quem lê o conta como ilegível, sem guardar o conteúdo. */
const OVERSIZED_LINE = '{registro acima do teto}';

/**
 * Descompacta sem guardar o arquivo, com backpressure, teto por registro (o maior vira ilegível, e a
 * leitura segue) e encerramento de todos os recursos. Erro de download, bzip2 ausente, arquivo truncado
 * e saída por sinal são falhas. Interromper o consumidor também fecha o download e aguarda o descompactador terminar.
 */
export async function* decompressDailyList(compressed: Readable): AsyncIterable<string> {
  const child = spawn('bzip2', ['-dc'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', (error) => {
      child.stdout.destroy(error);
      reject(error);
    });
  });
  const input = pipeline(compressed, child.stdin).catch((error) => {
    child.stdout.destroy(error);
    throw error;
  });
  void exit.catch(() => undefined);
  void input.catch(() => undefined);
  const timer = setTimeout(() => {
    child.stdout.destroy(new Error('Tempo esgotado na descompactação da lista diária.'));
    child.kill();
  }, 30 * 60_000);
  timer.unref();
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let oversized = false;
  const overLimit = (text: string) => Buffer.byteLength(text) > MAX_LINE_BYTES;
  try {
    for await (const chunk of child.stdout) {
      pending += decoder.write(chunk as Buffer);
      let start = 0;
      let end: number;
      while ((end = pending.indexOf('\n', start)) >= 0) {
        const line = pending.slice(start, end).replace(/\r$/, '');
        yield oversized || overLimit(line) ? OVERSIZED_LINE : line;
        oversized = false;
        start = end + 1;
      }
      pending = pending.slice(start);
      if (oversized || overLimit(pending)) {
        oversized = true;
        pending = '';
      }
    }
    pending += decoder.end();
    if (pending || oversized) yield oversized ? OVERSIZED_LINE : pending.replace(/\r$/, '');
    await input;
    const code = await exit;
    if (code !== 0) throw new Error(`bzip2 não concluiu a lista diária (código ${code ?? 'sinal'}).`);
  } finally {
    clearTimeout(timer);
    compressed.destroy();
    child.stdin.destroy();
    child.stdout.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.allSettled([input, exit]);
  }
}
