import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { addDaysToKey, APP_TIMEZONE, keyToDbDate } from '../../lib/dates';
import { db } from '../db';
import { reportService } from '../heartbeat';
import { getIntegration } from '../integrationConfig';
import { logServerFailure } from '../securityLog';
import { formatInTimeZone } from 'date-fns-tz';
import { readLimitedJson } from '../outbound';
import { decompressDailyList } from './dailyListStream';
import { assertCnjOwnership } from './ownership';
import { applyChangeSignals, invalidateListHealth } from '../matters/changeSignals';

/**
 * Lista diária de processos modificados do CNJ (Portaria CNJ 316/2024, art. 8º): `GET …/processos:modificados-no-dia-anterior` devolve os caminhos
 * (sem `https://`) dos arquivos diários `processos_AAAAMMDD.json.bz2`, um array JSON com um registro
 * por linha. A rotina "lista diária do CNJ" (worker, de hora em hora) lê o arquivo do dia anterior a
 * partir da 00h30 de Brasília, uma vez por dia (`DailyListRun`, idempotente):
 * - download em stream, só de hosts permitidos (`*.jus.br`, bucket oficial e `extraHosts` do card), sem
 *   seguir redirecionamentos e com teto de tamanho;
 * - descompressão pelo `bzip2 -dc` (instalado na imagem) e leitura linha a linha, sem guardar o
 *   arquivo nem montar o JSON inteiro em memória;
 * - casamento contra os números dos processos monitorados (só eles: decisão de 14/10/2026), gravado
 *   em `ProcessChangeSignal` (30 dias) e aplicado em `changeSignals.ts`, no mesmo commit do DONE;
 * - com o dia anterior em dia (ou ainda não publicado), recupera por rodada um dos 6 dias antes dele que
 *   falhou, parou no meio ou nem foi tentado, sem baixar de novo arquivos concluídos e sem aumentar a
 *   frequência horária da rotina.
 * Os nomes dos campos são lidos com tolerância (número com máscara; operação, tribunal, instância,
 * órgão, classe, assunto, fase e situação em formatos observados na amostra de 14/10/2026); um
 * registro ilegível fica de fora com aviso no card, e o arquivo sem nenhum registro reconhecível, ou com
 * mais ilegíveis que legíveis, falha, em vez de passar por vazio.
 */

export const DAILY_LIST_ENDPOINT =
  'https://api-processo-integracao.data-lake.pdpj.jus.br/processo-api/api/v1/processos:modificados-no-dia-anterior';
/** Bucket público retornado pela listagem oficial (conferido em 18/10/2026); não libera outros buckets S3. */
const DAILY_LIST_FILE_HOSTS: readonly string[] = ['cnj-public.s3-sa-east-1.amazonaws.com'];
/** Teto do arquivo compactado (o de 12/10/2026 tinha 68,8 MB). */
const MAX_COMPRESSED_BYTES = 400 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30 * 60_000;
const RETENTION_DAYS = 30;
const START_HOUR = 0;
const START_MINUTE = 30;
/**
 * O CNJ publica o arquivo do dia D ao longo de D+1 (entre 0h35 e 12h35 em novembro de 2026). Até este horário
 * local de D+1, a ausência do arquivo é espera normal; depois dele, é falha da fonte e gera alerta.
 */
const PUBLISH_DEADLINE = '18:00';

export type DailyListRecord = {
  digits: string;
  operations: string[];
  court: string | null;
  instance: string | null;
  status: string | null;
  statusAt: Date | null;
  phase: string | null;
  organ: string | null;
  organCode: number | null;
  classCode: number | null;
  subjectCode: number | null;
};

/** Transporte (os testes passam respostas simuladas; nenhuma requisição sai da máquina). */
export type DailyListTransport = {
  listFiles: () => Promise<string[]>;
  /** Linhas do arquivo já descompactado. */
  lines: (url: URL, onBytes: (bytes: number) => void) => AsyncIterable<string>;
};

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && String(value).trim()
    ? String(value).trim()
    : null;
const int = (value: unknown): number | null => {
  const number =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isSafeInteger(number) ? number : null;
};

/** Primeiro valor presente entre as chaves (sem diferenciar maiúsculas). */
function pick(source: Json, keys: string[]): unknown {
  // O formato oficial usa estas chaves: evita reconstruir um Map para cada campo de cada registro.
  for (const key of keys) if (source[key] !== null && source[key] !== undefined) return source[key];
  const lower = new Map(Object.keys(source).map((key) => [key.toLowerCase(), key]));
  for (const key of keys) {
    const found = lower.get(key.toLowerCase());
    if (found !== undefined && source[found] !== null && source[found] !== undefined) return source[found];
  }
  return undefined;
}

function codeOf(value: unknown): number | null {
  if (record(value)) return int(pick(value, ['codigo', 'code', 'id']));
  return int(value);
}
function nameOf(value: unknown): string | null {
  if (record(value)) return text(pick(value, ['nome', 'descricao', 'name', 'sigla']));
  return text(value);
}

/** Uma linha do arquivo → registro (ou `null`: abertura/fechamento do array, linha ilegível). */
function dailyListEntry(line: string): { source: Json; digits: string } | null {
  const trimmed = line.trim().replace(/,$/, '');
  if (!trimmed || trimmed === '[' || trimmed === ']') return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!record(value)) return null;
  const digits = (text(pick(value, ['numeroProcesso', 'numero', 'processo', 'numeroUnico'])) ?? '').replace(
    /\D/g,
    '',
  );
  if (digits.length !== 20) return null;
  return { source: value, digits };
}

/** Uma linha legível; mantém o contrato tolerante usado na inspeção de amostras. */
export function parseDailyListLine(line: string): DailyListRecord | null {
  const entry = dailyListEntry(line);
  return entry ? dailyListRecord(entry.source, entry.digits) : null;
}

function dailyListRecord(value: Json, digits: string): DailyListRecord {
  const rawOperations = pick(value, ['tipoOperacao', 'tiposOperacao', 'operacoes', 'operacao']);
  const operations = (Array.isArray(rawOperations) ? rawOperations : [rawOperations])
    .map((item) => nameOf(item)?.toUpperCase() ?? null)
    .filter((item): item is string => Boolean(item))
    .map((item) => item.slice(0, 40));
  const tribunal = pick(value, ['tribunal', 'siglaTribunal']);
  const organ = pick(value, ['orgaoJulgador', 'orgao']);
  const situation = pick(value, ['situacao', 'situacaoAtual']);
  const statusDate =
    text(record(situation) ? pick(situation, ['data', 'dataHora', 'dataSituacao']) : null) ??
    text(pick(value, ['dataSituacaoAtual', 'dataSituacao', 'dataHoraSituacao']));
  const statusAt = statusDate && !Number.isNaN(Date.parse(statusDate)) ? new Date(statusDate) : null;
  return {
    digits,
    operations: [...new Set(operations)],
    court:
      (record(tribunal) ? text(pick(tribunal, ['sigla', 'nome'])) : text(tribunal))?.slice(0, 20) ?? null,
    instance: text(pick(value, ['instancia', 'grau']))?.slice(0, 30) ?? null,
    status: nameOf(situation)?.slice(0, 200) ?? null,
    statusAt,
    phase: nameOf(pick(value, ['fase', 'faseProcessual']))?.slice(0, 100) ?? null,
    organ: nameOf(organ)?.slice(0, 300) ?? null,
    organCode: record(organ) ? int(pick(organ, ['id', 'codigo', 'idLocal'])) : null,
    classCode: codeOf(pick(value, ['classe', 'classeProcessual'])),
    subjectCode: codeOf(pick(value, ['assunto', 'assuntoPrincipal'])),
  };
}

/** `*.jus.br`, bucket público oficial ou extras do card (sem portas, sem credenciais). */
export function allowedHost(url: URL, extraHosts: string[]): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return (
    host === 'jus.br' ||
    host.endsWith('.jus.br') ||
    DAILY_LIST_FILE_HOSTS.includes(host) ||
    extraHosts.includes(host)
  );
}

function getStream(url: URL, onBytes: (bytes: number) => void): Promise<Readable> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { timeout: REQUEST_TIMEOUT_MS, headers: { Accept: '*/*' } },
      (response) => {
        // Sem seguir redirecionamentos: só o arquivo do host conferido.
        if (response.statusCode !== 200) {
          response.destroy();
          reject(new Error(`HTTP ${response.statusCode ?? 0}`));
          return;
        }
        let total = 0;
        const counted = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            total += chunk.length;
            onBytes(chunk.length);
            callback(total > MAX_COMPRESSED_BYTES ? new Error('Arquivo acima do teto.') : null, chunk);
          },
        });
        // pipeline propaga também truncamento e fechamento antecipado pelo consumidor.
        void pipeline(response, counted).catch((error) => counted.destroy(error));
        resolve(counted);
      },
    );
    request.on('timeout', () => request.destroy(new Error('Tempo esgotado.')));
    request.on('error', reject);
  });
}

async function* bzipLines(url: URL, onBytes: (bytes: number) => void): AsyncIterable<string> {
  const compressed = await getStream(url, onBytes);
  yield* decompressDailyList(compressed);
}

const httpsTransport: DailyListTransport = {
  async listFiles() {
    const response = await fetch(DAILY_LIST_ENDPOINT, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${response.status}`);
    }
    const json = await readLimitedJson<unknown>(response, 2 * 1024 * 1024);
    const list = Array.isArray(json)
      ? json
      : record(json)
        ? ((Object.values(json).find(Array.isArray) as unknown[] | undefined) ?? [])
        : [];
    return list.flatMap((item) => (typeof item === 'string' ? [item] : []));
  },
  lines: bzipLines,
};

/** Caminho do arquivo do dia (`processos_AAAAMMDD`) na lista; `null` sem ele. */
export function fileForDay(paths: string[], day: string): URL | null {
  const stamp = day.replace(/-/g, '');
  const path = paths.find((item) => item.includes(`processos_${stamp}`));
  if (!path) return null;
  try {
    return new URL(/^https?:\/\//i.test(path) ? path : `https://${path.replace(/^\/+/, '')}`);
  } catch {
    return null;
  }
}

/** Antes do limite de publicação do arquivo de `day` (horário local de D+1). */
function awaitingPublication(day: string, now: Date): boolean {
  return formatInTimeZone(now, APP_TIMEZONE, 'yyyy-MM-dd HH:mm') < `${addDaysToKey(day, 1)} ${PUBLISH_DEADLINE}`;
}

/**
 * Dia a recuperar entre os 6 anteriores a `day`: falho, parado no meio ou sem execução nenhuma (serviço fora do ar,
 * integração desligada), desde que o arquivo dele ainda esteja publicado. Primeiro os que nem terminaram, depois os que
 * falharam há mais tempo: um arquivo que sempre falha não prende os outros. Dia anterior à primeira lista lida aqui não
 * é falta.
 */
async function missedDay(day: string, now: Date, files: string[]): Promise<string | null> {
  const first = await db.dailyListRun.findFirst({ orderBy: { day: 'asc' } });
  if (!first) return null;
  const from = addDaysToKey(day, -6);
  const rows = await db.dailyListRun.findMany({ where: { day: { gte: keyToDbDate(from), lt: keyToDbDate(day) } } });
  const runs = new Map(rows.map((run) => [run.day.toISOString().slice(0, 10), run]));
  const missed: string[] = [];
  for (let key = from; key < day; key = addDaysToKey(key, 1)) {
    const run = runs.get(key);
    if (run?.status === 'DONE' || (run && runningNow(run, now)) || keyToDbDate(key) < first.day) continue;
    if (fileForDay(files, key)) missed.push(key);
  }
  const triedAt = (key: string) => runs.get(key)?.finishedAt?.getTime() ?? 0;
  return missed.sort((a, b) => triedAt(a) - triedAt(b))[0] ?? null;
}

/** Execução em andamento; depois de 2 horas, é uma que parou no meio. */
function runningNow(run: { status: string; startedAt: Date }, now: Date): boolean {
  return run.status === 'RUNNING' && now.getTime() - run.startedAt.getTime() < 2 * 3_600_000;
}

/** Card do painel (API Buscas › Lista diária do CNJ): interruptor e hosts extras do bucket. */
export async function dailyListConfig(): Promise<{ enabled: boolean; extraHosts: string[] }> {
  const state = await getIntegration('CNJ_DAILY_LIST');
  const extra = Array.isArray(state.config.extraHosts)
    ? state.config.extraHosts
    : typeof state.config.extraHosts === 'string'
      ? state.config.extraHosts.split(/[\s,]+/)
      : [];
  return {
    enabled: state.enabled,
    extraHosts: extra
      .filter((item): item is string => typeof item === 'string' && /^[a-z0-9.-]+$/i.test(item))
      .map((item) => item.toLowerCase()),
  };
}

/**
 * Lê a lista de `day` e grava os sinais dos processos monitorados. Devolve o resumo; `null` quando
 * já lida, desligada, ainda cedo ou com o arquivo ainda não publicado (antes de `PUBLISH_DEADLINE`).
 */
export async function runDailyList(
  options: { now?: Date; day?: string; transport?: DailyListTransport; force?: boolean } = {},
): Promise<{ day: string; records: number; matched: number } | null> {
  const now = options.now ?? new Date();
  const config = await dailyListConfig();
  if (!config.enabled && !options.force) return null;
  const local = formatInTimeZone(now, APP_TIMEZONE, 'HH:mm');
  if (
    !options.force &&
    local < `${String(START_HOUR).padStart(2, '0')}:${String(START_MINUTE).padStart(2, '0')}`
  )
    return null;
  let day = options.day ?? addDaysToKey(formatInTimeZone(now, APP_TIMEZONE, 'yyyy-MM-dd'), -1);
  const previous = await db.dailyListRun.findUnique({ where: { day: keyToDbDate(day) } });
  if (options.day && previous?.status === 'DONE') return null;
  if (previous && runningNow(previous, now)) return null;
  const interest = new Set(
    (
      await db.$queryRaw<
        { numberDigits: string }[]
      >`SELECT DISTINCT "cnjNumber" AS "numberDigits" FROM "ProcessMonitoring" WHERE "requested"=true AND "suspended"=false`
    ).map((row) => row.numberDigits),
  );
  // Sem destinatários, não baixa centenas de MB nem marca um arquivo não lido como concluído.
  if (!interest.size) return null;
  const transport = options.transport ?? httpsTransport;
  // Arquivo ainda não publicado, dentro do horário normal: não reserva o dia, não grava falha nem rebaixa o sinal
  // da fonte (a próxima rodada, de hora em hora, tenta de novo). Erro na listagem segue o caminho de sempre: a
  // reserva abaixo lista de novo e registra a falha.
  let listed: URL | null | undefined;
  let files: string[] | undefined;
  try {
    files = await transport.listFiles();
    listed = fileForDay(files, day);
  } catch {
    listed = undefined;
  }
  if (previous?.status === 'DONE' || (listed === null && !options.force && awaitingPublication(day, now))) {
    const missed = files && !options.day ? await missedDay(day, now, files) : null;
    if (!files || !missed) return null;
    day = missed;
    listed = fileForDay(files, day);
  }
  const date = keyToDbDate(day);
  // No SQL cru, o Date vira timestamptz e pode recuar o dia no fuso do PostgreSQL.
  // A chave textual com cast explícito preserva o mesmo dia das consultas Prisma @db.Date.
  const claimed = await db.$queryRaw<{ day: Date }[]>`
    INSERT INTO "DailyListRun" ("day", "status", "startedAt") VALUES (${day}::date, 'RUNNING', ${now})
    ON CONFLICT ("day") DO UPDATE SET "status" = 'RUNNING', "startedAt" = EXCLUDED."startedAt",
      "error" = NULL, "finishedAt" = NULL, "bytes" = 0, "records" = 0, "matched" = 0
    WHERE "DailyListRun"."status" <> 'DONE' AND
      ("DailyListRun"."status" <> 'RUNNING' OR "DailyListRun"."startedAt" < ${new Date(now.getTime() - 2 * 3_600_000)})
    RETURNING "day"`;
  if (!claimed.length) return null;
  const started = Date.now();
  let bytes = 0;
  let records = 0;
  let unreadable = 0;
  let maxRss = process.memoryUsage().rss;
  const matched = new Map<string, DailyListRecord>();
  try {
    const url = listed ?? fileForDay(await transport.listFiles(), day);
    if (!url) throw new Error('O arquivo do dia ainda não foi publicado.');
    if (!allowedHost(url, config.extraHosts))
      throw new Error(`Host do arquivo fora da lista permitida (${url.hostname}).`);
    for await (const line of transport.lines(url, (count) => {
      bytes += count;
    })) {
      const entry = dailyListEntry(line);
      if (!entry) {
        if (line.trim() && !['[', ']'].includes(line.trim())) unreadable += 1;
        continue;
      }
      records += 1;
      if (records % 100_000 === 0) maxRss = Math.max(maxRss, process.memoryUsage().rss);
      if (!interest.has(entry.digits)) continue;
      // Só normaliza operações e metadados dos números monitorados; os demais só contam.
      const parsed = dailyListRecord(entry.source, entry.digits);
      const current = matched.get(parsed.digits);
      matched.set(
        parsed.digits,
        current
          ? { ...current, ...parsed, operations: [...new Set([...current.operations, ...parsed.operations])] }
          : parsed,
      );
    }
    if (records === 0) throw new Error('Nenhum registro reconhecível no arquivo (formato mudou?).');
    // Um registro ilegível não custa os demais: antes, o dia inteiro falhava e o mesmo arquivo era baixado a cada hora.
    if (unreadable > records) throw new Error('A maior parte da lista está ilegível (formato mudou?).');
    maxRss = Math.max(maxRss, process.memoryUsage().rss);
    // Publica os sinais e a conclusão juntos. Lotes pequenos evitam uma ida ao banco por processo
    // e limitam o JSON temporário; uma falha não expõe metade do arquivo como uma leitura completa.
    await db.$transaction(
      async (tx) => {
        await assertCnjOwnership(tx);
        const items = matched.values();
        for (;;) {
          const batch: (DailyListRecord & { id: string })[] = [];
          while (batch.length < 500) {
            const next = items.next();
            if (next.done) break;
            batch.push({ ...next.value, id: randomUUID() });
          }
          if (!batch.length) break;
          await tx.$executeRaw`
          INSERT INTO "ProcessChangeSignal" ("id", "numberDigits", "day", "operations", "court", "instance",
            "status", "statusAt", "phase", "organ", "organCode", "classCode", "subjectCode")
          SELECT x."id", x."digits", ${day}::date, x."operations", x."court", x."instance", x."status", x."statusAt",
            x."phase", x."organ", x."organCode", x."classCode", x."subjectCode"
          FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS x("id" text, "digits" text, "operations" text[],
            "court" text, "instance" text, "status" text, "statusAt" timestamptz, "phase" text, "organ" text,
            "organCode" integer, "classCode" integer, "subjectCode" integer)
          ON CONFLICT ("numberDigits", "day") DO UPDATE SET "operations" = EXCLUDED."operations",
            "court" = EXCLUDED."court", "instance" = EXCLUDED."instance", "status" = EXCLUDED."status",
            "statusAt" = EXCLUDED."statusAt", "phase" = EXCLUDED."phase", "organ" = EXCLUDED."organ",
            "organCode" = EXCLUDED."organCode", "classCode" = EXCLUDED."classCode", "subjectCode" = EXCLUDED."subjectCode"`;
        }
        await applyChangeSignals(day, now, tx);
        await assertCnjOwnership(tx);
        const finished = await tx.dailyListRun.updateMany({
          where: { day: date, status: 'RUNNING', startedAt: now },
          data: {
            status: 'DONE',
            bytes: BigInt(bytes),
            records,
            matched: matched.size,
            rssMb: Math.round(maxRss / 1_048_576),
            finishedAt: new Date(),
          },
        });
        if (!finished.count)
          throw new Error('A reserva da lista diária foi substituída; os sinais não foram publicados.');
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    invalidateListHealth();
    await db.processChangeSignal.deleteMany({
      where: { day: { lt: keyToDbDate(addDaysToKey(day, -RETENTION_DAYS)) } },
    });
    await db.dailyListRun.deleteMany({ where: { day: { lt: keyToDbDate(addDaysToKey(day, -90)) } } });
    const ignored = unreadable
      ? `${unreadable} ${unreadable === 1 ? 'registro ilegível foi ignorado' : 'registros ilegíveis foram ignorados'} na lista de ${day.split('-').reverse().join('/')}.`
      : null;
    await reportService('CNJ_DAILY_LIST', true, ignored, { force: true });
    console.log(
      `[lista diária] ${day}: ${records} registros, ${unreadable} ilegíveis, ${matched.size} de processos monitorados, ${Math.round((Date.now() - started) / 1000)} s.`,
    );
    return { day, records, matched: matched.size };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.slice(0, 500) : 'Falha na leitura da lista diária.';
    const failed = await db.dailyListRun.updateMany({
      where: { day: date, status: 'RUNNING', startedAt: now },
      data: { status: 'FAILED', error: message, bytes: BigInt(bytes), records, finishedAt: new Date() },
    });
    // Executor substituído não rebaixa o sinal da execução que assumiu e pode já ter terminado.
    if (failed.count) await reportService('CNJ_DAILY_LIST', false, message, { force: true });
    logServerFailure('cnj/daily-list', error);
    return null;
  }
}

/** "Testar" do card: lista os arquivos publicados (sem baixar nenhum). */
export async function testDailyList(transport: DailyListTransport = httpsTransport) {
  try {
    const files = await transport.listFiles();
    return files.length
      ? { ok: true, message: `A lista do CNJ respondeu com ${files.length} arquivos diários.` }
      : { ok: false, message: 'A lista do CNJ respondeu sem arquivos.' };
  } catch (error) {
    return {
      ok: false,
      message: `A lista do CNJ não respondeu (${error instanceof Error ? error.message : 'falha'}).`,
    };
  }
}
