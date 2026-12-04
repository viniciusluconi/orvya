// Login das contas de IA pelas CLIs oficiais, isolado do resto do Orvya: `claude setup-token` (Claude Code) e
// `codex login --device-auth` (Codex CLI). Cada login roda num diretório próprio (HOME e CODEX_HOME) no tmpfs
// /sessions, com permissão só do usuário do processo, e é apagado ao terminar, ao expirar ou ao ser cancelado.
// A credencial sai uma única vez (na consulta que vê o login concluído) e o diretório some em seguida.
//
// Só a API do Orvya fala com este serviço (rede interna + cabeçalho x-ai-login-secret).
//
//   POST   /sessions            { provider: 'CLAUDE' | 'CODEX', owner }   → { id }
//   GET    /sessions/:id        → { status, url, userCode, needsCode, error, credential? }
//   POST   /sessions/:id/code   { code }   (Claude: o código que o claude.ai mostra depois do login)
//   DELETE /sessions/:id
//   POST   /run                 { token, model, effort?, system, prompt }  → { text, inputTokens, outputTokens }
//          Roda o Claude Code oficial (`claude -p`) com o token da assinatura do escritório (CLAUDE_CODE_OAUTH_TOKEN),
//          sem nenhuma ferramenta da CLI, sem MCP, sem configurações e sem guardar a sessão, num diretório próprio
//          apagado ao terminar. É o uso para o qual o token do `claude setup-token` foi feito.
//   POST   /runs, GET /runs/:id/next, POST /runs/:id/tools/:callId, DELETE /runs/:id
//          O mesmo, com as ferramentas do Amicus por um servidor MCP só daquela resposta (/mcp/:id): ver startRun.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const PORT = Number(process.env.PORT || 3400);
const SECRET = process.env.AI_LOGIN_SECRET || '';
const ROOT = process.env.AI_LOGIN_DIR || '/sessions';
const TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = Number(process.env.AI_LOGIN_MAX_SESSIONS || 8);

/** @type {Map<string, any>} */
const sessions = new Map();

const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
const strip = (s) => s.replace(ANSI, '');
// Texto como aparece na tela: o Ink desenha espaços e quebras de linha com movimentos do cursor. Avançar vira espaço e
// descer/posicionar vira quebra de linha, para palavras de linhas diferentes não grudarem (ex.: o token e o
// "Store this token securely" logo abaixo dele).
const screen = (s) => strip(s
  .replace(/\x1b\[(\d*)C/g, (_, n) => ' '.repeat(Math.min(Number(n || 1), 400)))
  .replace(/\x1b\[\d*(?:;\d*)?[ABEFGHfd]/g, '\n'));
/**
 * Token do `claude setup-token` na tela: sk-ant-oat01- e o corpo base64url. Se a tela quebrar o token em linhas, as
 * linhas seguintes que só têm caracteres do token (sem espaço, ignorando a moldura) continuam o token; a frase
 * "Store this token securely" logo abaixo tem espaços e fica de fora.
 */
export const claudeToken = (raw) => {
  const lines = screen(raw).split(/\r?\n|\r/).map((l) => l.replace(/[│┃║]/g, '').trim());
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/sk-ant-oat01-[A-Za-z0-9_-]+$/) || lines[i].match(/sk-ant-oat01-[A-Za-z0-9_-]{20,}/);
    if (!m) continue;
    let token = m[0];
    const atEnd = lines[i].endsWith(token);
    for (let j = i + 1; atEnd && j < lines.length; j++) {
      if (lines[j] === '') continue;
      if (!/^[A-Za-z0-9_-]+$/.test(lines[j])) break;
      token += lines[j];
    }
    // A tela escreve o aviso seguinte colado ao token, sem separação ("…AAStore this token securely"): o token
    // termina onde começa uma das frases que a CLI mostra depois dele.
    token = token.replace(/(?:Store\s*this|Use\s*this|You\s*can|Long-?lived).*$/s, '');
    if (token.length >= 40) return token;
  }
  return null;
};

function finish(s, status, error = null) {
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  if (s.status !== 'done') s.status = status;
  if (error && !s.error) s.error = error;
  kill(s, 'SIGKILL');
  // Concluído: o diretório só sai depois que a credencial for entregue.
  if (s.status !== 'done') wipe(s);
}

/** Encerra o grupo inteiro (o `script` e o `claude` que ele abriu), para nenhum processo seguir gravando no diretório. */
function kill(s, signal) {
  try { process.kill(-s.child.pid, signal); } catch {}
  try { s.child.kill(signal); } catch {}
}

function wipe(s) {
  const rm = () => { try { rmSync(s.dir, { recursive: true, force: true }); } catch {} };
  rm();
  // O Claude Code ainda grava o .claude.json ao receber o sinal de encerramento: apaga de novo depois.
  setTimeout(rm, 2000).unref();
  setTimeout(rm, 10000).unref();
}

function start(provider, owner) {
  const id = randomUUID();
  const dir = join(ROOT, id);
  mkdirSync(join(dir, '.codex'), { recursive: true, mode: 0o700 });
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    CODEX_HOME: join(dir, '.codex'),
    TERM: 'xterm-256color',
    COLUMNS: '400',
    LINES: '50',
    LANG: 'C.UTF-8',
    NO_COLOR: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
  };
  // O Claude Code desenha a tela (Ink) e só aceita o código num terminal: `script` dá um pseudo-terminal ao processo.
  // O terminal nasce 0×0 e a tela cairia em 80 colunas, quebrando o token em duas linhas: `stty` o deixa largo.
  const child = provider === 'CLAUDE'
    ? spawn('script', ['-q', '-f', '-c', 'stty cols 500 rows 50; exec claude setup-token', '/dev/null'], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    : spawn('codex', ['login', '--device-auth'], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  const s = { id, provider, owner, dir, child, raw: '', from: 0, status: 'starting', url: null, userCode: null, error: null, credential: null, createdAt: Date.now(), timer: null };
  s.timer = setTimeout(() => finish(s, 'expired', 'O login expirou. Gere um novo link.'), TTL_MS);
  const onData = (chunk) => {
    s.raw += chunk.toString('utf8');
    if (s.raw.length > 200_000) {
      const cut = s.raw.length - 100_000;
      s.raw = s.raw.slice(cut);
      s.from = Math.max(0, s.from - cut);
    }
    parse(s);
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (e) => finish(s, 'error', `Não foi possível iniciar a CLI: ${e.message}`));
  child.on('exit', (code) => {
    parse(s);
    if (s.provider === 'CODEX') {
      const file = join(s.dir, '.codex', 'auth.json');
      if (code === 0 && existsSync(file)) {
        try {
          const json = readFileSync(file, 'utf8');
          if (JSON.parse(json)?.tokens?.access_token) {
            s.credential = json;
            s.status = 'done';
          }
        } catch {}
      }
    }
    if (s.status !== 'done') {
      const tail = strip(s.raw).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' ');
      finish(s, 'error', s.error || (tail ? `A CLI encerrou sem concluir o login: ${tail.slice(0, 300)}` : 'A CLI encerrou sem concluir o login.'));
    } else if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
  });
  sessions.set(id, s);
  return s;
}

function parse(s) {
  const text = strip(s.raw);
  if (s.provider === 'CLAUDE') {
    // Depois de um código recusado, só vale o que a CLI escreveu desde a nova tentativa (link novo, novo resultado).
    const part = s.raw.slice(s.from);
    if (!s.url) {
      // O link vem como hiperlink do terminal (OSC 8); o texto visível pode quebrar ou perder caracteres.
      const osc = part.match(/\x1b\]8;[^;]*;(https:\/\/claude\.(?:ai|com)\/[^\x07\x1b\s]+)/);
      const plain = strip(part).match(/https:\/\/claude\.(?:ai|com)\/oauth\/authorize\S+/);
      const url = osc?.[1] || plain?.[0];
      if (url) {
        s.url = url;
        s.status = 'waiting';
      }
    }
    const token = claudeToken(part);
    if (token && s.status !== 'done') {
      // Diagnóstico sem o segredo: tamanho e as pontas do token.
      const at = s.raw.lastIndexOf(token.slice(-8));
      const after = at >= 0 ? strip(s.raw.slice(at + 8, at + 80)) : '';
      console.warn(`ai-login: token do Claude lido (${token.length} caracteres, ...${token.slice(-4)}); depois dele: ${JSON.stringify(after.slice(0, 50))}`);
      s.credential = token;
      s.status = 'done';
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      kill(s, 'SIGTERM');
      return;
    }
    // Código recusado ("That code wasn't accepted… from an earlier sign-in attempt"): o terminal espera Enter para
    // tentar de novo (o mesmo link passa a aceitar um código novo). O serviço aperta Enter e a tela volta a esperar o código.
    if (s.status === 'completing' && /OAuth\s*error|code\s*wasn.?t\s*accepted|invalid\s*code|failed\s*to\s*exchange/i.test(screen(part))) {
      s.error = 'O Claude não aceitou o código. Ele precisa ser o deste link, copiado logo depois de entrar: um código de um link anterior não vale. Abra o link de novo, entre e cole o código que aparecer.';
      s.status = 'starting';
      s.url = null;
      s.from = s.raw.length;
      setTimeout(() => { try { s.child.stdin.write('\r'); } catch {} }, 600);
    }
  } else {
    if (!s.url) {
      const url = text.match(/https:\/\/auth\.openai\.com\/codex\/device\S*/);
      const code = text.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,8}\b/);
      if (url && code) {
        s.url = url[0];
        s.userCode = code[0];
        s.status = 'waiting';
      }
    }
  }
}

const RUN_TIMEOUT_MS = Number(process.env.AI_RUN_TIMEOUT_MS || 180_000);
const MAX_RUNS = Number(process.env.AI_RUN_MAX || 6);
let running = 0;

/** Uma resposta pelo Claude Code oficial: o texto, os tokens usados e o motivo de erro (sem o token). */
function run({ token, model, effort, system, prompt }) {
  return new Promise((resolve) => {
    const dir = join(ROOT, `run-${randomUUID()}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--system-prompt', system];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    const child = spawn('claude', args, {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    let out = '';
    let err = '';
    const done = (r) => {
      clearTimeout(timer);
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      const rm = () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };
      rm();
      setTimeout(rm, 2000).unref();
      resolve(r);
    };
    const timer = setTimeout(() => done({ error: 'O Claude demorou demais para responder.', status: 'timeout' }), RUN_TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; if (out.length > 4_000_000) out = out.slice(-4_000_000); });
    child.stderr.on('data', (d) => { err += d; if (err.length > 20_000) err = err.slice(-20_000); });
    child.on('error', (e) => done({ error: `Não foi possível iniciar o Claude Code: ${e.message}`, status: 'error' }));
    child.on('close', () => {
      let j = null;
      try { j = JSON.parse(out.trim().split('\n').filter(Boolean).at(-1) || ''); } catch {}
      if (j && !j.is_error && typeof j.result === 'string') {
        return done({ text: j.result, inputTokens: Number(j.usage?.input_tokens || 0) + Number(j.usage?.cache_read_input_tokens || 0) + Number(j.usage?.cache_creation_input_tokens || 0), outputTokens: Number(j.usage?.output_tokens || 0) });
      }
      const reason = (j && (j.result || j.error)) || strip(err).trim().split('\n').filter(Boolean).slice(-2).join(' ') || 'O Claude Code não respondeu.';
      const auth = /auth|login|token|401|403|unauthori/i.test(String(reason));
      const limit = /limit|429|usage|quota/i.test(String(reason));
      console.warn(`ai-login: claude -p falhou: ${String(reason).slice(0, 300)}`);
      done({ error: String(reason).slice(0, 500), status: auth ? 'auth' : limit ? 'limit' : 'error' });
    });
    child.stdin.end(prompt);
  });
}

/** @type {Map<string, any>} */
const runs = new Map();

function runEvent(r, ev) {
  const w = r.waiters.shift();
  if (w) w(ev); else r.queue.push(ev);
}

/**
 * Resposta com as ferramentas do Amicus: o Claude Code oficial ganha um servidor MCP só desta resposta (/mcp/:id, com
 * token próprio). Cada chamada de ferramenta entra na fila; a requisição do Orvya que começou a resposta a executa (com
 * as permissões de quem perguntou) e devolve o resultado. O Claude Code não acessa o Orvya: só recebe esses resultados.
 */
function startRun({ token, model, effort, system, prompt, tools }) {
  const id = randomUUID();
  const mcpToken = randomUUID() + randomUUID();
  const dir = join(ROOT, `run-${id}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mcp = JSON.stringify({ mcpServers: { orvya: { type: 'http', url: `http://127.0.0.1:${PORT}/mcp/${id}`, headers: { 'x-run-token': mcpToken } } } });
  const allowed = tools.map((t) => `mcp__orvya__${t.name}`);
  const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', mcp, '--setting-sources', '', '--system-prompt', system];
  if (allowed.length) args.push('--allowedTools', allowed.join(','));
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  const child = spawn('claude', args, {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', MCP_TIMEOUT: '30000', MCP_TOOL_TIMEOUT: '120000' },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
  const r = { id, mcpToken, dir, child, tools, queue: [], waiters: [], calls: new Map(), out: '', err: '', ended: false, createdAt: Date.now() };
  r.end = (ev) => {
    if (r.ended) return;
    r.ended = true;
    clearTimeout(r.timer);
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    for (const c of r.calls.values()) c({ result: 'A resposta foi encerrada.', isError: true });
    r.calls.clear();
    const rm = () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };
    rm();
    setTimeout(rm, 2000).unref();
    runEvent(r, ev);
    // A requisição do Orvya lê o fim; o serviço esquece a resposta pouco depois.
    setTimeout(() => runs.delete(id), 60_000).unref();
  };
  r.timer = setTimeout(() => r.end({ type: 'error', status: 'timeout', error: 'O Claude demorou demais para responder.' }), RUN_TIMEOUT_MS);
  child.stdout.on('data', (d) => { r.out += d; if (r.out.length > 4_000_000) r.out = r.out.slice(-4_000_000); });
  child.stderr.on('data', (d) => { r.err += d; if (r.err.length > 20_000) r.err = r.err.slice(-20_000); });
  child.on('error', (e) => r.end({ type: 'error', status: 'error', error: `Não foi possível iniciar o Claude Code: ${e.message}` }));
  child.on('close', () => {
    let j = null;
    try { j = JSON.parse(r.out.trim().split('\n').filter(Boolean).at(-1) || ''); } catch {}
    if (j && !j.is_error && typeof j.result === 'string') {
      return r.end({ type: 'done', text: j.result, inputTokens: Number(j.usage?.input_tokens || 0) + Number(j.usage?.cache_read_input_tokens || 0) + Number(j.usage?.cache_creation_input_tokens || 0), outputTokens: Number(j.usage?.output_tokens || 0) });
    }
    const reason = (j && (j.result || j.error)) || strip(r.err).trim().split('\n').filter(Boolean).slice(-2).join(' ') || 'O Claude Code não respondeu.';
    console.warn(`ai-login: claude -p (com ferramentas) falhou: ${String(reason).slice(0, 300)}`);
    r.end({ type: 'error', status: /auth|login|token|401|403|unauthori/i.test(String(reason)) ? 'auth' : /limit|429|usage|quota/i.test(String(reason)) ? 'limit' : 'error', error: String(reason).slice(0, 500) });
  });
  child.stdin.end(prompt);
  runs.set(id, r);
  return r;
}

/** Servidor MCP (HTTP, JSON-RPC) de uma resposta: lista as ferramentas do Amicus e repassa cada chamada ao Orvya. */
async function mcp(req, res, r) {
  if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
  const msg = await body(req, 1_000_000);
  if (msg.id === undefined || msg.id === null) { res.writeHead(202); return res.end(); }
  const reply = (result) => json(res, 200, { jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => json(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize':
      return reply({ protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'orvya', version: '1.0.0' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: r.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    case 'tools/call': {
      const name = String(msg.params?.name || '');
      if (!r.tools.some((t) => t.name === name)) return fail(-32602, `Ferramenta desconhecida: ${name}`);
      if (r.ended) return reply({ content: [{ type: 'text', text: 'A resposta foi encerrada.' }], isError: true });
      const callId = randomUUID();
      const out = await new Promise((resolve) => {
        r.calls.set(callId, resolve);
        runEvent(r, { type: 'tool', callId, name, input: msg.params?.arguments ?? {} });
      });
      return reply({ content: [{ type: 'text', text: String(out.result ?? '') }], isError: !!out.isError });
    }
    default:
      return fail(-32601, `Método não suportado: ${msg.method}`);
  }
}

function view(s) {
  const out = { id: s.id, provider: s.provider, status: s.status, url: s.url, userCode: s.userCode, needsCode: s.provider === 'CLAUDE', error: s.error };
  if (s.status === 'done' && s.credential) {
    out.credential = s.credential;
    // Entregue uma vez: some da memória e do disco.
    s.credential = null;
    kill(s, 'SIGKILL');
    wipe(s);
    sessions.delete(s.id);
  }
  return out;
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function body(req, max = 10_000) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > max) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://local');
  if (url.pathname === '/health') return json(res, 200, { ok: true, sessions: sessions.size });
  // Servidor MCP de cada resposta: só o Claude Code daquela resposta tem o token (vem antes da checagem do segredo).
  const mm = url.pathname.match(/^\/mcp\/([0-9a-f-]{36})$/);
  if (mm) {
    const r = runs.get(mm[1]);
    if (!r || req.headers['x-run-token'] !== r.mcpToken) return json(res, 404, { error: 'not_found' });
    return mcp(req, res, r);
  }
  if (!SECRET || req.headers['x-ai-login-secret'] !== SECRET) return json(res, 401, { error: 'unauthorized' });
  if (url.pathname === '/runs' && req.method === 'POST') {
    const b = await body(req, 3_000_000);
    if (typeof b.token !== 'string' || !b.token.startsWith('sk-ant-oat') || typeof b.prompt !== 'string' || typeof b.system !== 'string' || !Array.isArray(b.tools)) return json(res, 422, { error: 'run' });
    if (running >= MAX_RUNS) return json(res, 429, { error: 'busy' });
    running++;
    const tools = b.tools
      .filter((t) => t && typeof t.name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.name))
      .map((t) => ({ name: t.name, description: String(t.description || ''), inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} } }));
    const r = startRun({ token: b.token, model: typeof b.model === 'string' ? b.model : '', effort: typeof b.effort === 'string' ? b.effort : '', system: b.system, prompt: b.prompt, tools });
    r.child.on('close', () => { running--; });
    return json(res, 201, { id: r.id });
  }
  const rr = url.pathname.match(/^\/runs\/([0-9a-f-]{36})(\/next|\/tools\/([0-9a-f-]{36}))?$/);
  if (rr) {
    const r = runs.get(rr[1]);
    if (!r) return json(res, 404, { error: 'not_found' });
    if (req.method === 'GET' && rr[2] === '/next') {
      if (r.queue.length) return json(res, 200, r.queue.shift());
      const wait = Math.min(Number(url.searchParams.get('wait') || 25), 50) * 1000;
      const ev = await new Promise((resolve) => {
        const waiter = (e) => { clearTimeout(t); resolve(e); };
        const t = setTimeout(() => { r.waiters = r.waiters.filter((w) => w !== waiter); resolve({ type: 'pending' }); }, wait);
        r.waiters.push(waiter);
      });
      return json(res, 200, ev);
    }
    if (req.method === 'POST' && rr[3]) {
      const b = await body(req, 2_000_000);
      const c = r.calls.get(rr[3]);
      if (!c) return json(res, 404, { error: 'call' });
      r.calls.delete(rr[3]);
      c({ result: typeof b.result === 'string' ? b.result.slice(0, 200_000) : JSON.stringify(b.result ?? null), isError: !!b.isError });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && !rr[2]) {
      r.end({ type: 'error', status: 'cancelled', error: 'Resposta cancelada.' });
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: 'method' });
  }
  if (url.pathname === '/run' && req.method === 'POST') {
    const b = await body(req, 3_000_000);
    if (typeof b.token !== 'string' || !b.token.startsWith('sk-ant-oat') || typeof b.prompt !== 'string' || typeof b.system !== 'string') return json(res, 422, { error: 'run' });
    if (running >= MAX_RUNS) return json(res, 429, { error: 'busy' });
    running++;
    try {
      const r = await run({ token: b.token, model: typeof b.model === 'string' ? b.model : '', effort: typeof b.effort === 'string' ? b.effort : '', system: b.system, prompt: b.prompt });
      return json(res, r.error ? 502 : 200, r);
    } finally {
      running--;
    }
  }
  const m = url.pathname.match(/^\/sessions(?:\/([0-9a-f-]{36}))?(\/code)?$/);
  if (!m) return json(res, 404, { error: 'not_found' });
  const [, id, code] = m;
  if (!id && req.method === 'POST') {
    const b = await body(req);
    if (!['CLAUDE', 'CODEX'].includes(b.provider)) return json(res, 422, { error: 'provider' });
    // Um login por vez para o mesmo dono: o anterior é cancelado.
    for (const old of sessions.values()) {
      if (old.owner === String(b.owner || '')) { finish(old, 'cancelled'); sessions.delete(old.id); }
    }
    if (sessions.size >= MAX_SESSIONS) return json(res, 429, { error: 'busy' });
    return json(res, 201, view(start(b.provider, String(b.owner || ''))));
  }
  const s = id ? sessions.get(id) : null;
  if (!s) return json(res, 404, { error: 'not_found' });
  if (req.method === 'GET' && !code) return json(res, 200, view(s));
  if (req.method === 'POST' && code) {
    const b = await body(req);
    const value = String(b.code || '').trim();
    if (s.provider !== 'CLAUDE' || s.status !== 'waiting' || !value || value.length > 2000) return json(res, 422, { error: 'code' });
    s.error = null;
    s.status = 'completing';
    s.child.stdin.write(value);
    setTimeout(() => { try { s.child.stdin.write('\r'); } catch {} }, 300);
    return json(res, 200, view(s));
  }
  if (req.method === 'DELETE' && !code) {
    finish(s, 'cancelled');
    sessions.delete(s.id);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: 'method' });
});

// Logins encerrados (erro, expirado) saem da memória depois de 2 min, para a tela ainda ler o motivo.
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (['error', 'expired', 'cancelled'].includes(s.status) && now - s.createdAt > 2 * 60 * 1000) sessions.delete(s.id);
    if (now - s.createdAt > TTL_MS + 5 * 60 * 1000) { finish(s, 'expired'); wipe(s); sessions.delete(s.id); }
  }
}, 30_000).unref();

mkdirSync(ROOT, { recursive: true, mode: 0o700 });
server.listen(PORT, () => console.log(`ai-login na porta ${PORT}`));
