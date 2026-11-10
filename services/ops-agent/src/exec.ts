import { execFile, spawn, type ChildProcess } from 'node:child_process';

/**
 * Execução de binários com caminho absoluto e argumentos já validados (sem shell — doc 06 §B.1).
 * Não existe endpoint genérico de comando: só módulos internos chamam estas funções.
 */
export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(bin: string, args: string[], opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string; onLine?: (l: string) => void } = {}): Promise<ExecResult> {
  if (!bin.startsWith('/')) return Promise.reject(new Error('Binário precisa de caminho absoluto.'));
  return new Promise((resolve) => {
    if (opts.onLine) {
      const child = spawn(bin, args, { env: opts.env ?? process.env, cwd: opts.cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs) : null;
      const feed = (buf: { rest: string }, chunk: Buffer, sink: (s: string) => void) => {
        const s = buf.rest + chunk.toString('utf8');
        const lines = s.split('\n');
        buf.rest = lines.pop() ?? '';
        for (const l of lines) {
          sink(l);
          opts.onLine!(l);
        }
      };
      const o = { rest: '' };
      const e = { rest: '' };
      child.stdout!.on('data', (c: Buffer) => feed(o, c, (l) => (stdout += `${l}\n`)));
      child.stderr!.on('data', (c: Buffer) => feed(e, c, (l) => (stderr += `${l}\n`)));
      child.on('error', (err) => {
        if (timer) clearTimeout(timer);
        resolve({ code: 127, stdout, stderr: stderr + String(err.message) });
      });
      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        for (const [b, sink] of [[o, (l: string) => (stdout += l)], [e, (l: string) => (stderr += l)]] as const) if (b.rest) { sink(b.rest); opts.onLine!(b.rest); }
        resolve({ code: code ?? 1, stdout, stderr });
      });
      return;
    }
    execFile(bin, args, { env: opts.env ?? process.env, cwd: opts.cwd, timeout: opts.timeoutMs ?? 30_000, maxBuffer: 16 * 1024 * 1024, shell: false }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export function spawnLines(bin: string, args: string[], onLine: (l: string) => void, onExit?: (code: number | null) => void): ChildProcess {
  if (!bin.startsWith('/')) throw new Error('Binário precisa de caminho absoluto.');
  const child = spawn(bin, args, { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
  let rest = '';
  child.stdout!.on('data', (c: Buffer) => {
    const lines = (rest + c.toString('utf8')).split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines) onLine(l);
  });
  child.on('close', (code) => onExit?.(code));
  child.on('error', () => onExit?.(127));
  return child;
}
