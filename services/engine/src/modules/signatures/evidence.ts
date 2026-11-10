import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Ctx } from '../../core/context';
type Tx = Prisma.TransactionClient;

/**
 * Trilha de evidências da Assinatura digital (`SignatureEvidence`), portada do ODSign
 * (`core/evidence/evidence.service.ts`): cada registro guarda o hash do anterior, e o primeiro
 * encadeia num hash de gênese do envelope. O hash cobre a JSON canônica (chaves ordenadas) de
 * `{seq, envelopeId, type, actor, payload, occurredAt, prevHash}`, com o IP e o navegador da
 * requisição dentro do payload (quando a ação os traz); alterar qualquer registro quebra a
 * cadeia a partir dele. A tabela é só de inserção (gatilho da migração `digital_signatures`).
 *
 * Números fracionários do payload (a localização do navegador, por exemplo) vão com no máximo 15
 * dígitos significativos: com os 17 dígitos de um `double`, o motor do Prisma grava e lê o JSONB
 * com o último dígito trocado, e o hash do registro deixa de conferir.
 */

/** Origem do registro: `office:<userId>`, `signer:<signerId>` ou `system`; IP e navegador da requisição. */
export type EvidenceMeta = { actor?: string | null; ip?: string | null; userAgent?: string | null };

export const sha256 = (value: string | Buffer | Uint8Array) =>
  createHash('sha256').update(value).digest('hex');

/** JSON canônica: chaves em ordem, sem espaços; `undefined` some como no `JSON.stringify`. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value))
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** Fracionários com até 15 dígitos significativos, que voltam iguais do JSONB (ver o cabeçalho). */
export function stableNumbers(value: unknown): unknown {
  if (typeof value === 'number')
    return Number.isFinite(value) && !Number.isInteger(value) ? Number(value.toPrecision(15)) : value;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(stableNumbers);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, stableNumbers(v)]),
  );
}

export const genesisHash = (envelopeId: string) => sha256(`genesis:${envelopeId}`);

export function evidenceHash(e: {
  seq: number;
  envelopeId: string;
  type: string;
  actor?: string | null;
  payload: unknown;
  occurredAt: Date;
  prevHash: string;
}): string {
  return sha256(
    canonicalJson({
      seq: e.seq,
      envelopeId: e.envelopeId,
      type: e.type,
      actor: e.actor ?? null,
      payload: e.payload ?? {},
      occurredAt: e.occurredAt.toISOString(),
      prevHash: e.prevHash,
    }),
  );
}

/** Acrescenta um registro; a trava por envelope serializa a sequência entre processos. */
export async function appendEvidence(
  tx: Tx,
  envelopeId: string,
  type: string,
  text: string,
  payload: Record<string, unknown> = {},
  meta: EvidenceMeta = {},
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`signature-evidence:${envelopeId}`}))`;
  const last = await tx.signatureEvidence.findFirst({
    where: { envelopeId },
    orderBy: { seq: 'desc' },
    select: { seq: true, hash: true },
  });
  const seq = (last?.seq ?? 0) + 1;
  const prevHash = last?.hash ?? genesisHash(envelopeId);
  const occurredAt = new Date();
  // IP e navegador da requisição também entram no payload (e no hash) de todo evento que os traz,
  // não só nas colunas. Registros antigos seguem verificáveis: o hash cobre o payload gravado.
  const ip = meta.ip?.slice(0, 100) ?? null;
  const userAgent = meta.userAgent?.slice(0, 500) ?? null;
  const withRequest = {
    ...(ip !== null ? { ip } : {}),
    ...(userAgent !== null ? { userAgent } : {}),
    ...payload,
  };
  // O valor gravado é o mesmo que entra no hash: ida e volta pela JSON.
  const stored = JSON.parse(canonicalJson(stableNumbers(withRequest))) as Prisma.InputJsonValue;
  await tx.signatureEvidence.create({
    data: {
      tenantId: Ctx.tenantId(),
      envelopeId,
      seq,
      type,
      actor: meta.actor ?? null,
      text: text.slice(0, 1000),
      payload: stored,
      ip,
      userAgent,
      occurredAt,
      prevHash,
      hash: evidenceHash({
        seq,
        envelopeId,
        type,
        actor: meta.actor ?? null,
        payload: stored,
        occurredAt,
        prevHash,
      }),
    },
  });
}

const LEGACY_MAX_FRACTIONS = 6;

function nextFloat(x: number, steps: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigInt64(0, view.getBigInt64(0) + BigInt(steps));
  return view.getFloat64(0);
}

/**
 * Payloads possíveis de um registro gravado antes do `stableNumbers`: cada fracionário com até
 * 15 dígitos (como sai hoje) é exato; os de 16 ou 17 podem ter voltado do JSONB a 1 ULP do valor
 * que entrou no hash. Gera as combinações com o valor lido e os vizinhos de cada um.
 */
function legacyPayloads(payload: unknown): unknown[] {
  const paths: (string | number)[][] = [];
  const walk = (v: unknown, path: (string | number)[]) => {
    if (
      typeof v === 'number' &&
      Number.isFinite(v) &&
      !Number.isInteger(v) &&
      Number(v.toPrecision(15)) !== v
    )
      paths.push(path);
    else if (Array.isArray(v)) v.forEach((item, i) => walk(item, [...path, i]));
    else if (v !== null && typeof v === 'object')
      for (const [k, item] of Object.entries(v)) walk(item, [...path, k]);
  };
  walk(payload, []);
  if (paths.length === 0 || paths.length > LEGACY_MAX_FRACTIONS) return [];
  const out: unknown[] = [];
  for (let combo = 1; combo < 3 ** paths.length; combo++) {
    const copy = JSON.parse(JSON.stringify(payload)) as Record<string | number, unknown>;
    let rest = combo;
    for (const path of paths) {
      const step = (rest % 3) - 1;
      rest = Math.floor(rest / 3);
      if (step === 0) continue;
      const parent = path
        .slice(0, -1)
        .reduce<Record<string | number, unknown>>((o, k) => o[k] as Record<string | number, unknown>, copy);
      const key = path[path.length - 1]!;
      parent[key] = nextFloat(parent[key] as number, step);
    }
    out.push(copy);
  }
  return out;
}

/**
 * Primeiro `seq` com a cadeia quebrada, ou `null` se íntegra. Registros antigos com fracionários
 * de 16 ou 17 dígitos (a localização de quem assinou) conferem também com cada número a 1 ULP do
 * lido (`legacyPayloads`): a diferença vem da ida e volta pelo JSONB, não de alteração do registro.
 */
export function verifyChain(
  envelopeId: string,
  events: {
    seq: number;
    type: string;
    actor?: string | null;
    payload: unknown;
    occurredAt: Date;
    prevHash: string;
    hash: string;
  }[],
): number | null {
  let prev = genesisHash(envelopeId);
  let expected = 1;
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.seq !== expected || e.prevHash !== prev) return e.seq;
    if (
      evidenceHash({ ...e, envelopeId }) !== e.hash &&
      !legacyPayloads(e.payload).some((payload) => evidenceHash({ ...e, envelopeId, payload }) === e.hash)
    )
      return e.seq;
    prev = e.hash;
    expected++;
  }
  return null;
}
