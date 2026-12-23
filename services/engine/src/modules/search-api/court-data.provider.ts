import { modalityById } from './engine/server/process-search/catalog';
import { Injectable, Logger } from '@nestjs/common';
import { formatMatterTitle, onlyDigits } from '@orvya/shared';
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';
import { Ctx } from '../../core/context';
import { AppError, Errors } from '../../core/errors';
import { PrismaService } from '../../core/prisma.service';
import {
  hasRegistrablePoles,
  mergeCourtParties,
  type CourtDataProvider,
  type CourtLawsuit,
  type CourtMovement,
  type CourtParty,
  type CourtSearchOptions,
  type CourtCollectionOptions,
} from '../matters/court-data.provider';
import { SearchApiService } from './search-api.service';
import { getIntegration } from './engine/server/integrationConfig';
import { getPublicCourtConfig } from './engine/server/publicCourts/config';
import { PUBLIC_COURT_DEFS, publicRouteFromCnj } from './engine/server/publicCourts/courts';
import { queryPublicCourt } from './engine/server/publicCourts/service';

/** O conector do tribunal lê o processo: ligado e sem a leitura só pelo JUS.BR (`jusbrOnly`). */
async function courtReads(court: Parameters<typeof getPublicCourtConfig>[0]): Promise<boolean> {
  const config = await getPublicCourtConfig(court);
  return config.enabled && !config.jusbrOnly;
}
import { recordFallback } from './engine/server/publicCourts/events';
import { PUBLIC_SEALED_MESSAGE, PublicCourtError, type PublicProcess } from './engine/server/publicCourts/types';
import { LOOKUP_RESERVE_SHARE } from './engine/server/publicCourts/captchaBudget';
import { MONITORING_COURT_BUSY_MESSAGE, MONITORING_COURT_DAILY_LIMIT_MESSAGE } from '../monitors/monitoring-schedule';
import { searchProcesses } from './engine/server/jusbr/client';
import { fetchMovementPage } from './engine/server/jusbr/movements';
import { JusbrError } from './engine/server/jusbr/errors';
import { withDispatchRecord, type DispatchRecord } from './engine/server/jusbr/http';
import { getJusbrConfig } from './engine/server/jusbr/config';
import { DjenError, forEachCommunicationPage, type DjenCommunication } from './engine/server/cnj/djen';
import type { Priority } from './engine/server/cnj/rate-limiter';
import { APP_TIMEZONE, nextDayStart, todayKey } from './engine/lib/dates';
import { normalizeDegree, type DegreeCode } from './engine/lib/cnj';
import { logServerFailure } from './engine/server/securityLog';
import type { LookupRow } from './engine/lib/jusbr';

const instance = (grade?: string | null): CourtLawsuit['instance'] =>
  grade === 'G2' || grade === 'TR' ? 'SECOND' : grade === 'SUP' ? 'SUPERIOR' : 'FIRST';
const utc = (at: string) =>
  /(?:Z|[+-]\d\d:\d\d)$/.test(at) ? new Date(at).toISOString() : fromZonedTime(at, APP_TIMEZONE).toISOString();

const POLE_ROLE: Record<CourtParty['pole'], string> = { ACTIVE: 'Autor', PASSIVE: 'Réu', THIRD: 'Terceiro interessado' };
/** Título pelas partes dos polos ativo e passivo; o terceiro interessado não entra no título. */
const lawsuitTitle = (parties: CourtParty[], fallback: string) =>
  formatMatterTitle(parties.map((party) => ({ name: party.name, pole: party.pole === 'THIRD' ? null : party.pole })), fallback);

/** Polo do destinatário na Comunica: "A", "P", "T" ou por extenso ("Polo ativo", "Terceiro interessado"). */
export function djenPole(polo: string | null): CourtParty['pole'] | null {
  const value = (polo ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^POLO\s+/, '')
    .trim();
  if (value === 'A' || value.startsWith('ATIV')) return 'ACTIVE';
  if (value === 'P' || value.startsWith('PASSIV')) return 'PASSIVE';
  if (['T', 'I', 'O', 'TI'].includes(value) || /TERCEIR|INTERESSAD|OUTRO/.test(value)) return 'THIRD';
  return null;
}

/**
 * Agrega uma comunicação ao processo: as partes de todas as publicações se somam (cada intimação traz só
 * os destinatários daquele ato). Antes, só a primeira publicação de cada processo era aproveitada.
 */
function collectCommunication(found: Map<string, CourtLawsuit>, p: DjenCommunication) {
  if (!p.active || p.canceled) return;
  const parties = p.recipients.flatMap((recipient): CourtParty[] => {
    const pole = djenPole(recipient.polo);
    return pole ? [{ name: recipient.nome, role: POLE_ROLE[pole], pole }] : [];
  });
  const current = found.get(p.processNumber);
  const day = /^\d{4}-\d{2}-\d{2}/.test(p.availableAt ?? '') ? p.availableAt.slice(0, 10) : null;
  if (current) {
    current.parties = mergeCourtParties(current.parties, parties);
    current.title = lawsuitTitle(current.parties, p.processNumberMasked);
    current.actionType ||= p.className ?? '';
    current.courtBranch ||= p.organ;
    current.courtCode ||= p.court || null;
    current.lastPublicationAt = latestDay(current.lastPublicationAt, day);
    return;
  }
  const merged = mergeCourtParties(parties);
  found.set(p.processNumber, {
    cnjNumber: p.processNumber,
    courtCode: p.court || null,
    instance: 'FIRST',
    title: lawsuitTitle(merged, p.processNumberMasked),
    actionType: p.className ?? '',
    courtBranch: p.organ,
    courtForum: '',
    subject: '',
    claimValue: '',
    distributedAt: '',
    parties: merged,
    provenance: { source: 'DJEN', collectedAt: new Date().toISOString(), complete: false },
    lastPublicationAt: day,
  });
}

/** A mais recente entre datas AAAA-MM-DD (as vazias não contam). */
function latestDay(...days: (string | null | undefined)[]): string | null {
  return days.filter((day): day is string => !!day).sort().at(-1) ?? null;
}

/** Data anterior a `STALE_AFTER_DAYS` dias atrás (vazia não conta). */
function olderThanStale(day: string | null | undefined): boolean {
  if (!day) return false;
  const limit = new Date(Date.now() - STALE_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
  return day < limit;
}

/**
 * Acervo antigo, fora da importação automática: último andamento (JUS.BR ou tribunal) há mais de
 * `STALE_AFTER_DAYS` e nenhuma publicação no DJEN nesse período. Só a publicação não basta: a data dela
 * não é a do último andamento (em 02/12/2026, 754 processos ativos tinham a última publicação em 2024).
 */
function staleLawsuit(lastMovementAt: string | null, lastPublicationAt: string | null): boolean {
  return olderThanStale(lastMovementAt) && !(lastPublicationAt && !olderThanStale(lastPublicationAt));
}

/** Sigla do tribunal comparável entre fontes ("TRT-9", "TRT9" e "trt9" são o mesmo). */
const courtKey = (code: string | null | undefined) => (code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A busca foi pausada ou removida: interrompe tudo, sem tratar como falha de fonte. */
const isStop = (error: unknown) => error instanceof AppError && error.code === 'SEARCH_STOPPED';

/** Campos da capa que as demais fontes completam quando a Comunica não os traz. */
const COVER_FIELDS = ['courtCode', 'actionType', 'courtBranch', 'courtForum', 'subject', 'claimValue', 'distributedAt'] as const;
/** Processos da busca em lote completados pelo conector do tribunal (a fonte mais lenta), por busca. */
const COMPLEMENT_LIMIT = 200;
/** Páginas da lista do JUS.BR por OAB (100 processos cada): até 10.000 processos por busca. */
const JUSBR_OAB_MAX_PAGES = 100;
/**
 * Prazos da busca por OAB, contados do início: a leitura do DJEN para em `OAB_DISCOVERY_BUDGET_MS`
 * e o complemento das partes em `OAB_COMPLEMENT_BUDGET_MS`, para a busca terminar antes da espera
 * do Laravel (3.300 s) com o que foi achado. Antes, um advogado com milhares de processos passava
 * do prazo e a busca inteira era marcada como interrompida. A releitura semanal usa prazos curtos.
 */
const OAB_DISCOVERY_BUDGET_MS = 47 * 60_000;
const OAB_COMPLEMENT_BUDGET_MS = 51 * 60_000;
const OAB_RERUN_DISCOVERY_BUDGET_MS = 20 * 60_000;
const OAB_RERUN_COMPLEMENT_BUDGET_MS = 25 * 60_000;
/** Processo sem andamento conhecido há mais de dois anos fica marcado (`stale`). */
const STALE_AFTER_DAYS = 730;
/** Recusas do JUS.BR que valem só para o processo consultado (as demais desligam a fonte na busca). */
const JUSBR_PROCESS_CODES = new Set(['REFUSED', 'NOT_FOUND', 'INVALID']);
/** Fim da leitura do DJEN pelo prazo (não é falha da fonte). */
class DiscoveryDeadline extends Error {}
/** Falhas que valem para toda a busca: não adianta tentar a fonte de novo nos processos seguintes. */
const SOURCE_EXHAUSTED = new Set(['SEARCH_NOT_CONFIGURED', 'JUSBR_QUOTA']);
/**
 * Recusas da própria capacidade do conector (nada saiu para o tribunal): na coleta automática, o
 * processo espera a vaga ou o dia seguinte. Antes, essas recusas caíam no JUS.BR: em 05/11/2026 o teto
 * diário do Projudi (1.400 coletas de monitoramento) e a fila de vagas esgotaram em uma hora as 200
 * consultas do escritório no JUS.BR, e a carteira inteira ficou como "Falha de conexão com o tribunal".
 */
const COURT_CAPACITY_CODES: ReadonlySet<PublicCourtError['code']> = new Set(['BUSY', 'DAILY_LIMIT', 'LOGIN_COOLDOWN']);
/** Falha do recurso que a próxima coleta costuma resolver: não vale gastar a cota do JUS.BR nem trocar de fonte. */
const APPEAL_RETRY_CODES: ReadonlySet<PublicCourtError['code']> = new Set([
  ...COURT_CAPACITY_CODES,
  'UNAVAILABLE',
  'TIMEOUT',
  'RATE_LIMITED',
  'CIRCUIT_OPEN',
]);
/** O mesmo no JUS.BR: a cota do dia e as falhas do próprio serviço. */
const JUSBR_RETRY_CODES: ReadonlySet<string> = new Set([
  'JUSBR_QUOTA',
  'PROCESS_DAILY_LIMIT',
  'PAUSED',
  'BUSY',
  'CIRCUIT_OPEN',
  'UNAVAILABLE',
  'SSO_UNAVAILABLE',
  'LOGIN_COOLDOWN',
]);
const BUSY_RETRY_MS = 30 * 60_000;
/**
 * Coletas automáticas pelo JUS.BR por processo e dia: uma basta para a atualização diária. Conta só a
 * 1ª página de cada coleta (as seguintes da mesma coleta terminam o histórico sem nova cobrança), e as leituras
 * dos dois graus de uma coleta (`idempotencyKey`) valem uma.
 */
const PROCESS_DAILY_JUSBR_MONITORING = 1;

function courtCapacityError(error: PublicCourtError) {
  const daily = error.code === 'DAILY_LIMIT';
  return new AppError(429, 'COURT_CAPACITY', daily ? MONITORING_COURT_DAILY_LIMIT_MESSAGE : MONITORING_COURT_BUSY_MESSAGE, {
    code: error.code,
    daily,
    retryAfterMs: daily ? null : Math.max(BUSY_RETRY_MS, error.retryAfterMs ?? 0),
  });
}

@Injectable()
export class RealCourtDataProvider implements CourtDataProvider {
  readonly name = 'tribunais-cnj';
  private readonly log = new Logger('OabSearch');
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: SearchApiService,
  ) {}
  private requireSelectedCourt(code: string | null | undefined, options: CourtCollectionOptions | undefined, hasModality: boolean) {
    if (!options?.selectedSource || hasModality) return;
    const selected = code?.toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!selected || !Object.hasOwn(PUBLIC_COURT_DEFS, selected))
      throw Errors.rule('SEARCH_NOT_CONFIGURED', 'O tribunal escolhido não possui conector nativo habilitado.');
  }
  private resolveCourt(digits: string, code?: string | null) {
    const selected = code?.toUpperCase().replace(/[^A-Z0-9_]/g, '');
    const routed = publicRouteFromCnj(digits)?.court;
    if (
      routed &&
      selected &&
      Object.hasOwn(PUBLIC_COURT_DEFS, selected) &&
      PUBLIC_COURT_DEFS[selected as keyof typeof PUBLIC_COURT_DEFS].acronym === PUBLIC_COURT_DEFS[routed].acronym
    )
      return routed;
    return selected && Object.hasOwn(PUBLIC_COURT_DEFS, selected)
      ? (selected as keyof typeof PUBLIC_COURT_DEFS)
      : routed;
  }
  private mapPublic(p: PublicProcess, collectedAt = new Date()): CourtLawsuit {
    const parties = mergeCourtParties(
      p.parties.map((p) => ({
        name: p.name,
        role: p.role ?? POLE_ROLE[p.pole],
        pole: p.pole,
        ...(p.document ? { document: p.document } : {}),
      })),
    );
    return {
      cnjNumber: p.digits,
      courtCode: PUBLIC_COURT_DEFS[p.court].acronym,
      instance: instance(p.grade),
      title: lawsuitTitle(parties, p.number),
      actionType: p.classe ?? '',
      courtBranch: p.division ?? '',
      courtForum: '',
      subject: p.subjects.map((s) => s.name).join('; '),
      claimValue: p.claimAmount == null ? '' : String(p.claimAmount),
      distributedAt: p.filedAt?.slice(0, 10) ?? '',
      parties,
      provenance: {
        source: p.court,
        system: p.system,
        collectedAt: collectedAt.toISOString(),
        complete: p.movementsComplete,
      },
      movements: p.movements.map((m) => ({
        occurredAt: utc(m.at),
        text: [m.description, m.detail].filter(Boolean).join('\n'),
        sourceKey: m.key,
        source: p.court,
        provisional: false,
      })),
      lastMovementAt: latestDay(...p.movements.map((m) => (/^\d{4}-\d{2}-\d{2}/.test(m.at) ? m.at.slice(0, 10) : null))),
    };
  }
  private mapJusbr(row: LookupRow): CourtLawsuit {
    const parties = mergeCourtParties(
      row.parties.map((p) => ({ name: p.name, role: p.role ?? POLE_ROLE[p.pole], pole: p.pole })),
    );
    return {
      cnjNumber: row.digits,
      courtCode: row.court.acronym,
      instance: instance(row.degree),
      title: lawsuitTitle(parties, row.number),
      actionType: row.classe?.name ?? '',
      courtBranch: row.division?.name ?? '',
      courtForum: '',
      subject: row.subjects.map((s) => s.name).join('; '),
      claimValue: row.claimAmount == null ? '' : String(row.claimAmount),
      distributedAt: (row.distributedAt ?? row.filedAt)?.slice(0, 10) ?? '',
      parties,
      provenance: { source: 'JUSBR', collectedAt: new Date().toISOString(), complete: false },
      lastMovementAt: row.lastMovementAt?.slice(0, 10) ?? null,
    };
  }
  /**
   * `MONITORING`: coleta automática. Para quando o dia já consumiu a parte da cota não reservada à
   * busca manual (`LOOKUP_RESERVE_SHARE`), para o monitoramento não deixar a busca da pessoa sem cota.
   */
  private async jusbr<T>(task: () => Promise<T>, kind: 'LOOKUP' | 'MONITORING' = 'LOOKUP', digits = '', collection = ''): Promise<T> {
    const tenantId = Ctx.tenantId();
    const collectionId = collection.slice(-64) || 'request';
    const cfg = await getJusbrConfig();
    if (!cfg.enabled || !cfg.account)
      throw Errors.rule(
        'SEARCH_NOT_CONFIGURED',
        'A busca judicial está indisponível. Solicite a configuração ao administrador da plataforma.',
      );
    // Serialize quota reservations before the external request; failed requests also consume the
    // reservation, unless nothing left for the JUS.BR (integration suspended, login cooldown, queue):
    // before, a suspended integration kept failing without requests and exhausted the daily quota.
    const reservation = await this.prisma.admin.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('search-api-jusbr-quota'))`;
      const day = fromZonedTime(todayKey(APP_TIMEZONE) + 'T00:00:00', APP_TIMEZONE);
      const global = await tx.publicCollectionUse.count({
        where: { source: 'JUSBR', reused: false, createdAt: { gte: day } },
      });
      const office = await tx.publicCollectionUse.count({
        where: { source: 'JUSBR', tenantId, reused: false, createdAt: { gte: day } },
      });
      const cap = (quota: number) => (kind === 'LOOKUP' ? quota : Math.floor(quota * (1 - LOOKUP_RESERVE_SHARE)));
      if (
        (cfg.dailyQuotaGlobal > 0 && global >= cap(cfg.dailyQuotaGlobal)) ||
        (cfg.dailyQuotaOffice > 0 && office >= cap(cfg.dailyQuotaOffice))
      )
        throw Errors.rule('JUSBR_QUOTA', 'Limite diário de consultas judiciais atingido.', { retryAt: nextDayStart().toISOString() });
      // Teto por processo na coleta automática: um número que falha sempre não esgota sozinho a cota
      // do escritório e atrasa a carteira inteira (03/12/2026: 46 sigilosos do Projudi gastavam as 140).
      // `digits` vem só na 1ª página da coleta; o processo espera o dia seguinte (adiamento, não falha).
      // A mesma coleta lê o número uma vez por grau (1º e 2º no mesmo número): essas não contam entre si.
      if (kind === 'MONITORING' && digits) {
        const own = await tx.publicCollectionUse.count({
          where: { source: 'JUSBR', tenantId, numberDigits: digits, reused: false, createdAt: { gte: day }, ...(collection ? { collectionId: { not: collectionId } } : {}) },
        });
        if (own >= PROCESS_DAILY_JUSBR_MONITORING)
          throw Errors.rule('PROCESS_DAILY_LIMIT', 'Consulta diária deste processo já realizada.', { retryAt: nextDayStart().toISOString() });
      }
      return tx.publicCollectionUse.create({
        data: {
          source: 'JUSBR',
          tenantId,
          numberDigits: digits,
          collectionId,
          kind,
          collectedAt: new Date(),
        },
        select: { id: true },
      });
    });
    const dispatch: DispatchRecord = { sent: false };
    try {
      return await withDispatchRecord(dispatch, task);
    } catch (error) {
      if (!dispatch.sent)
        await this.prisma.admin.publicCollectionUse.deleteMany({ where: { id: reservation.id } }).catch(() => undefined);
      if (error instanceof JusbrError)
        throw Errors.upstream(
          // "Não encontrado" é resposta do JUS.BR, não falha do serviço: o texto diz o que houve.
          error.code === 'NOT_FOUND'
            ? 'O processo não foi encontrado nas consultas públicas.'
            : 'O serviço de consulta judicial não concluiu a operação. Tente novamente após a regularização do serviço.',
          { code: error.code, ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {}) },
        );
      throw error;
    }
  }
  /**
   * Todas as publicações do processo na Comunica CNJ (DJEN), com as partes somadas. `background`: worker,
   * que espera as pausas do limitador; nas telas, a pausa vira falha e a consulta segue nas demais fontes.
   */
  private async djenByProcess(digits: string, background: boolean, assertActive?: () => Promise<void>): Promise<CourtLawsuit | null> {
    await assertActive?.();
    if (!(await getIntegration('DJEN')).enabled) return null;
    const found = new Map<string, CourtLawsuit>();
    try {
      await forEachCommunicationPage(
        { numeroProcesso: digits, dataDisponibilizacaoFim: todayKey(APP_TIMEZONE) },
        { priority: 'HIGH', waitPause: background, beforeRequest: assertActive },
        async (items) => {
          for (const item of items) if (item.processNumber === digits) collectCommunication(found, item);
        },
      );
    } catch (error) {
      // Leitura incompleta: as publicações já recebidas ainda identificam o processo.
      if (!(error instanceof DjenError) || !found.size) throw error;
    }
    return found.get(digits) ?? null;
  }
  /**
   * Complemento da Comunica, sempre nesta ordem: o tribunal do número (conta da plataforma e, se ela não
   * concluir, a consulta pública com o 2Captcha — `queryPublicCourt`) e, só depois, o JUS.BR.
   */
  private async lookupSources(digits: string, courtCode?: string | null, assertActive?: () => Promise<void>): Promise<CourtLawsuit | null> {
    await assertActive?.();
    const candidate = this.resolveCourt(digits, courtCode);
    let eventId: string | null = null;
    if (candidate && (await courtReads(candidate))) {
      const r = await queryPublicCourt(digits, { kind: 'LOOKUP', tenantId: Ctx.tenantId(), court: candidate });
      eventId = r.eventId;
      if (r.ok) return this.mapPublic(r.process, r.collectedAt);
    }
    const cfg = await getJusbrConfig();
    if (!cfg.enabled || !cfg.account) {
      if (eventId) await recordFallback(eventId, 'UNAVAILABLE', 0);
      throw Errors.rule(
        'SEARCH_NOT_CONFIGURED',
        'Nenhuma fonte judicial habilitada conseguiu concluir esta consulta. Verifique a configuração em API Buscas.',
      );
    }
    const started = Date.now();
    try {
      await assertActive?.();
      const page = await this.jusbr(() =>
        searchProcesses({ type: 'NUMERO', value: digits, cursor: null }, { publicOnly: true }),
      );
      const row = page.rows.find((r) => r.digits === digits);
      if (eventId) await recordFallback(eventId, row ? 'SUCCESS' : 'NOT_FOUND', Date.now() - started);
      return row ? this.mapJusbr(row) : null;
    } catch (error) {
      if (eventId) await recordFallback(eventId, 'ERROR', Date.now() - started);
      throw error;
    }
  }
  /**
   * A Comunica é a base; a outra fonte só preenche o que falta (capa, instância, partes de outros polos) e
   * entrega os andamentos completos, quando os tiver, para a importação não consultar de novo.
   */
  private mergeLawsuits(base: CourtLawsuit | null, complement: CourtLawsuit | null): CourtLawsuit | null {
    if (!base || !complement) return base ?? complement;
    const merged: CourtLawsuit = { ...base };
    const fields: string[] = [];
    for (const field of COVER_FIELDS)
      if (!merged[field] && complement[field]) {
        Object.assign(merged, { [field]: complement[field] });
        fields.push(field);
      }
    if (base.provenance?.source === 'DJEN' && complement.instance !== base.instance) {
      merged.instance = complement.instance;
      fields.push('instance');
    }
    // Os papéis do tribunal ("Exequente", "Requerido") têm preferência sobre os polos genéricos da Comunica.
    merged.parties = mergeCourtParties(complement.parties, base.parties);
    if (merged.parties.length > base.parties.length) fields.push('parties');
    merged.title = lawsuitTitle(merged.parties, base.title);
    if (complement.movements) merged.movements = complement.movements;
    const source = complement.provenance?.source;
    merged.provenance = {
      source: base.provenance?.source ?? source ?? 'DJEN',
      collectedAt: base.provenance?.collectedAt ?? new Date().toISOString(),
      complete: !!complement.provenance?.complete,
      ...(complement.provenance?.system ? { system: complement.provenance.system } : {}),
      enrichment: [
        ...(base.provenance?.enrichment ?? []),
        ...(source && fields.length ? [{ source, provisional: false, fields }] : []),
      ],
    };
    return merged;
  }
  async searchByCnj(
    cnj: string,
    courtCode?: string | null,
    options?: CourtSearchOptions,
  ): Promise<CourtLawsuit | null> {
    await options?.assertActive?.();
    const digits = onlyDigits(cnj);
    const modality = options?.modalityId ? modalityById(options.modalityId) : null;
    if (options?.modalityId && !modality) throw Errors.rule('SEARCH_INVALID', 'Modalidade inexistente.');
    this.requireSelectedCourt(courtCode, options, !!modality);
    if (modality?.source === 'JUSBR' || modality?.source === 'STF') {
      const page = await this.jusbr(() =>
        searchProcesses(
          {
            type: modality.source === 'STF' ? 'STF' : 'NUMERO',
            value: modality.source === 'STF' ? cnj : digits,
            cursor: null,
          },
          {
            publicOnly: true,
            ...(options?.parameters?.grau === 'G1' || options?.parameters?.grau === 'G2'
              ? { degree: options.parameters.grau }
              : {}),
          },
        ),
      );
      const row = modality.source === 'STF' ? page.rows[0] : page.rows.find((item) => item.digits === digits);
      return row ? this.mapJusbr(row) : null;
    }
    if (options?.selectedSource || modality?.source === 'COURT') {
      // Fonte escolhida pela pessoa: só ela é consultada.
      const candidate = this.resolveCourt(digits, modality?.court ?? courtCode);
      if (candidate && (await courtReads(candidate))) {
        const r = await queryPublicCourt(digits, {
          kind: 'LOOKUP',
          tenantId: Ctx.tenantId(),
          court: candidate,
          ...(modality?.grade === 'G1' ? { grade: 'G1' as const } : {}),
          ...(modality?.grade === 'G2' || modality?.grade === 'TR' ? { onlyGrade: modality.grade } : {}),
        });
        if (r.ok) return this.mapPublic(r.process, r.collectedAt);
        if (r.error.code === 'NOT_FOUND') return null;
        throw Errors.rule('SEARCH_SOURCE_UNAVAILABLE', r.error.message, { code: r.error.code });
      }
      throw Errors.rule('SEARCH_NOT_CONFIGURED', 'O conector escolhido está desativado ou o tribunal é consultado só pelo JUS.BR.');
    }
    // Busca automática, como a busca em lote: primeiro todas as publicações da Comunica CNJ (DJEN); depois o
    // conector do tribunal ou o JUS.BR completam o que faltar.
    const background = !!options?.idempotencyKey;
    const djenEnabled = (await getIntegration('DJEN')).enabled;
    let djen: CourtLawsuit | null = null;
    let failure: unknown = null;
    if (djenEnabled)
      try {
        djen = await this.djenByProcess(digits, background, options?.assertActive);
      } catch (error) {
        failure = error;
      }
    let complement: CourtLawsuit | null = null;
    await options?.assertActive?.();
    try {
      complement = await this.lookupSources(digits, courtCode ?? djen?.courtCode, options?.assertActive);
    } catch (error) {
      // Com a Comunica respondendo, a falta de fonte complementar não é falha da consulta.
      if (!(error instanceof AppError && error.code === 'SEARCH_NOT_CONFIGURED') || !djenEnabled) failure = error;
    }
    const found = this.mergeLawsuits(djen, complement);
    if (!found) {
      if (failure instanceof DjenError) throw Errors.upstream(failure.message, { code: `DJEN_${failure.code}` });
      if (failure) throw failure;
      return null;
    }
    return found;
  }
  /**
   * Busca por OAB (método híbrido, testado em 02/12/2026 com três escritórios):
   * 1. Descoberta em paralelo: a lista do JUS.BR por OAB (100 processos por consulta, com capa e partes
   *    completas) e todas as publicações do advogado na Comunica CNJ (DJEN). Cada processo sai assim que
   *    tem dois polos; os do JUS.BR chegam em segundos. As fontes se completam: o JUS.BR não tem o acervo
   *    antigo do Projudi (TJPR) e o DJEN só vê processos com publicações recentes (em SP, o JUS.BR trouxe
   *    2.558 processos e o DJEN 549).
   * 2. Complemento dos que seguem sem dois polos, nesta ordem (acertos nas amostras): JUS.BR por número
   *    (24 de 36), todas as publicações do processo no DJEN (10 de 36) e, por último, o conector do
   *    tribunal (4 de 36, o mais lento). Cada fonte esgotada (cota, suspensão, pausa) sai do restante.
   * Prazos (`OAB_*_BUDGET_MS`) garantem que a busca termine com o que achou. Processos sem andamento
   * (JUS.BR ou tribunal) nem publicação há mais de dois anos saem marcados (`stale`), fora da
   * importação automática.
   * O que ficou de fora (fonte que falhou, prazo ou processo sem as partes) sai em `onGaps`.
   * Na releitura semanal (`since`), o JUS.BR entra com a cota das rotinas e só traz processos com
   * andamento a partir de `since`.
   */
  async searchByOab(
    oabNumber: string,
    uf: string,
    courtCode?: string | null,
    since?: Date | null,
    options?: CourtSearchOptions,
  ): Promise<CourtLawsuit[]> {
    await options?.assertActive?.();
    const started = Date.now();
    const rerun = !!since;
    const discoveryDeadline = started + (rerun ? OAB_RERUN_DISCOVERY_BUDGET_MS : OAB_DISCOVERY_BUDGET_MS);
    const complementDeadline = started + (rerun ? OAB_RERUN_COMPLEMENT_BUDGET_MS : OAB_COMPLEMENT_BUDGET_MS);
    const jusbrKind = rerun ? 'MONITORING' : 'LOOKUP';
    const djen = new Map<string, CourtLawsuit>();
    const jusbr = new Map<string, CourtLawsuit>();
    const extra = new Map<string, CourtLawsuit>();
    const view = (digits: string): CourtLawsuit | null => {
      const fromJusbr = jusbr.get(digits);
      const fromDjen = djen.get(digits);
      const more = extra.get(digits);
      const base = this.mergeDiscovery(fromJusbr, fromDjen);
      const merged = base && more ? this.mergeLawsuits(base, more) : (base ?? more ?? null);
      if (!merged) return null;
      const last = latestDay(fromJusbr?.lastMovementAt, more?.lastMovementAt);
      const publication = latestDay(fromDjen?.lastPublicationAt, more?.lastPublicationAt);
      return { ...merged, lastMovementAt: last, lastPublicationAt: publication, stale: staleLawsuit(last, publication) };
    };
    const ready = (digits: string) => {
      const lawsuit = view(digits);
      return !!lawsuit && hasRegistrablePoles(lawsuit.parties);
    };
    // Cada processo sai quando tem dois polos e de novo quando uma fonte acrescenta algo (o Laravel
    // mescla pelo número): a versão mais completa sempre substitui a anterior.
    const published = new Map<string, string>();
    const publish = async (list: Iterable<string>) => {
      await options?.assertActive?.();
      const out: CourtLawsuit[] = [];
      const keys: Array<[string, string]> = [];
      for (const digits of new Set(list)) {
        const lawsuit = view(digits);
        if (!lawsuit || !hasRegistrablePoles(lawsuit.parties)) continue;
        const key = JSON.stringify([
          lawsuit.parties.length, lawsuit.actionType, lawsuit.subject, lawsuit.claimValue, lawsuit.distributedAt,
          lawsuit.courtBranch, lawsuit.instance, lawsuit.lastMovementAt, lawsuit.lastPublicationAt, lawsuit.provenance?.source, !!lawsuit.movements,
        ]);
        if (published.get(digits) === key) continue;
        out.push(lawsuit);
        keys.push([digits, key]);
      }
      if (!out.length || !options?.onResults) return;
      await options.onResults(out);
      for (const [digits, key] of keys) published.set(digits, key);
    };

    // ---------- 1. Descoberta: JUS.BR e DJEN ao mesmo tempo ----------
    let jusbrUsable = true;
    let jusbrRead = false;
    let jusbrPages = 0;
    const jusbrTask = (async () => {
      const cfg = await getJusbrConfig();
      if (!cfg.enabled || !cfg.account) {
        jusbrUsable = false;
        jusbrRead = true;
        return;
      }
      const oab = `${uf}${oabNumber}`.toUpperCase().replace(/[^0-9A-Z]/g, '');
      const sinceDay = since ? formatInTimeZone(since, APP_TIMEZONE, 'yyyy-MM-dd') : null;
      const wanted = courtCode ? courtKey(courtCode) : null;
      let cursor: string | null = null;
      for (let page = 0; page < JUSBR_OAB_MAX_PAGES && Date.now() < discoveryDeadline; page++) {
        await options?.assertActive?.();
        const result = await this.jusbr(
          () => searchProcesses({ type: 'OAB', value: oab, cursor }, { publicOnly: true, exhaustive: true }),
          jusbrKind,
        );
        jusbrPages++;
        const fresh: string[] = [];
        for (const row of result.rows) {
          if (wanted && courtKey(row.court.acronym) !== wanted) continue;
          const lawsuit = this.mapJusbr(row);
          if (sinceDay && (lawsuit.lastMovementAt ?? '') < sinceDay) continue;
          jusbr.set(row.digits, lawsuit);
          fresh.push(row.digits);
        }
        await publish(fresh);
        cursor = result.cursor;
        if (!cursor || !result.pagination?.rawCount) {
          jusbrRead = !result.pagination?.invalidCursor;
          break;
        }
      }
    })().catch((error) => {
      if (isStop(error)) throw error;
      // Fonte complementar: a falha do JUS.BR (cota, suspensão, indisponibilidade) não derruba a busca,
      // que segue com o DJEN; ele também sai do complemento desta busca.
      jusbrUsable = false;
      logServerFailure('search/oab:jusbr-listing', error);
    });
    let djenStopped = false;
    const djenTask = forEachCommunicationPage(
      {
        numeroOab: oabNumber.toUpperCase().replace(/\s/g, ''),
        ufOab: uf,
        ...(courtCode ? { siglaTribunal: courtCode } : {}),
        ...(since ? { dataDisponibilizacaoInicio: formatInTimeZone(since, APP_TIMEZONE, 'yyyy-MM-dd') } : {}),
        dataDisponibilizacaoFim: todayKey(APP_TIMEZONE),
      },
      // Roda no worker: espera as pausas do limitador em vez de falhar. Os avisos vão para o card do
      // DJEN; a leitura incompleta falha no fim (DjenError).
      {
        priority: 'HIGH',
        waitPause: true,
        beforeRequest: async () => {
          await options?.assertActive?.();
          if (Date.now() >= discoveryDeadline) throw new DiscoveryDeadline();
        },
      },
      async (items) => {
        for (const p of items) collectCommunication(djen, p);
        await publish(items.map((p) => p.processNumber));
      },
    ).catch((error) => {
      // Prazo da descoberta: segue com o que foi lido (um advogado com dezenas de milhares de
      // publicações não cabe numa busca; a releitura semanal continua a partir daqui).
      if (error instanceof DiscoveryDeadline) {
        djenStopped = true;
        return;
      }
      throw error;
    });
    const [djenOutcome, jusbrOutcome] = await Promise.allSettled([djenTask, jusbrTask]);
    if (jusbrOutcome.status === 'rejected') throw jusbrOutcome.reason;
    if (djenOutcome.status === 'rejected') {
      const error = djenOutcome.reason;
      if (!(error instanceof DjenError)) throw error;
      if (['PAUSED', 'BUSY', 'CIRCUIT_OPEN'].includes(error.code)) throw Errors.rateLimited(error.message);
      throw Errors.upstream(error.message, { code: `DJEN_${error.code}` });
    }

    // ---------- 2. Complemento dos processos sem dois polos ----------
    const addExtra = (digits: string, lawsuit: CourtLawsuit | null) => {
      if (!lawsuit) return;
      const current = extra.get(digits);
      extra.set(digits, current ? this.mergeLawsuits(current, lawsuit)! : lawsuit);
    };
    const residual = [...new Set([...jusbr.keys(), ...djen.keys()])].filter((digits) => !ready(digits));
    let djenUsable = true;
    let courtUsable = true;
    let courtUsed = 0;
    let complemented = 0;
    let left = 0;
    for (const [index, digits] of residual.entries()) {
      if (Date.now() >= complementDeadline) {
        left = residual.length - index;
        break;
      }
      await options?.assertActive?.();
      if (jusbrUsable) {
        try {
          const page = await this.jusbr(
            () => searchProcesses({ type: 'NUMERO', value: digits, cursor: null }, { publicOnly: true }),
            jusbrKind,
          );
          const row = page.rows.find((item) => item.digits === digits);
          addExtra(digits, row ? this.mapJusbr(row) : null);
        } catch (error) {
          if (isStop(error)) throw error;
          const code = error instanceof AppError ? String(error.details?.code ?? error.code) : '';
          if (!JUSBR_PROCESS_CODES.has(code)) jusbrUsable = false;
        }
        if (ready(digits)) {
          complemented++;
          await publish([digits]);
          continue;
        }
      }
      if (djenUsable) {
        try {
          // Sem esperar pausas do limitador: pausado, o DJEN sai do complemento e a fila segue.
          addExtra(digits, await this.djenByProcess(digits, false, options?.assertActive));
        } catch (error) {
          if (isStop(error)) throw error;
          if (!(error instanceof DjenError)) throw error;
          if (['PAUSED', 'BUSY', 'CIRCUIT_OPEN'].includes(error.code)) djenUsable = false;
        }
        if (ready(digits)) {
          complemented++;
          await publish([digits]);
          continue;
        }
      }
      if (courtUsable && courtUsed < COMPLEMENT_LIMIT) {
        courtUsed++;
        try {
          addExtra(digits, await this.courtLookup(digits, view(digits)?.courtCode, options?.assertActive));
        } catch (error) {
          if (isStop(error)) throw error;
          if (error instanceof AppError && SOURCE_EXHAUSTED.has(error.code)) courtUsable = false;
        }
        if (ready(digits)) complemented++;
        await publish([digits]);
      }
    }

    // ---------- 3. Fim: todos com dois polos ----------
    const registrable = [...new Set([...jusbr.keys(), ...djen.keys(), ...extra.keys()])]
      .map((digits) => view(digits))
      .filter((lawsuit): lawsuit is CourtLawsuit => !!lawsuit && hasRegistrablePoles(lawsuit.parties));
    await publish(registrable.map((lawsuit) => lawsuit.cnjNumber));
    const incomplete = !jusbrRead || djenStopped || left > 0;
    const withoutParties = residual.filter((digits) => !ready(digits));
    if (incomplete || withoutParties.length) options?.onGaps?.({ incomplete, withoutParties });
    this.log.log({
      area: 'search/oab',
      rerun,
      jusbrPages,
      jusbr: jusbr.size,
      djen: djen.size,
      registrable: registrable.length,
      stale: registrable.filter((lawsuit) => lawsuit.stale).length,
      residual: residual.length,
      complemented,
      left,
      jusbrRead,
      djenStopped,
      seconds: Math.round((Date.now() - started) / 1000),
    });
    return registrable;
  }

  /**
   * Junta o mesmo processo achado nas duas listas: a capa e os papéis do JUS.BR têm preferência
   * (classe, assunto, valor, distribuição e vara completos), e as partes das publicações se somam.
   */
  private mergeDiscovery(fromJusbr?: CourtLawsuit, fromDjen?: CourtLawsuit): CourtLawsuit | null {
    if (!fromJusbr || !fromDjen) return fromJusbr ?? fromDjen ?? null;
    const parties = mergeCourtParties(fromJusbr.parties, fromDjen.parties);
    const added = parties.length > fromJusbr.parties.length;
    const provenance = fromJusbr.provenance ?? { source: 'JUSBR', collectedAt: new Date().toISOString(), complete: false };
    return {
      ...fromJusbr,
      courtCode: fromJusbr.courtCode || fromDjen.courtCode,
      actionType: fromJusbr.actionType || fromDjen.actionType,
      courtBranch: fromJusbr.courtBranch || fromDjen.courtBranch,
      parties,
      title: lawsuitTitle(parties, fromJusbr.title),
      provenance: added
        ? { ...provenance, enrichment: [...(provenance.enrichment ?? []), { source: 'DJEN', provisional: false, fields: ['parties'] }] }
        : provenance,
    };
  }

  /** Só o conector do tribunal do número (conta da plataforma ou consulta pública), sem o JUS.BR. */
  private async courtLookup(digits: string, courtCode?: string | null, assertActive?: () => Promise<void>): Promise<CourtLawsuit | null> {
    await assertActive?.();
    const candidate = this.resolveCourt(digits, courtCode);
    if (!candidate || !(await courtReads(candidate))) return null;
    const r = await queryPublicCourt(digits, { kind: 'LOOKUP', tenantId: Ctx.tenantId(), court: candidate });
    return r.ok ? this.mapPublic(r.process, r.collectedAt) : null;
  }

  /**
   * Andamentos do 2º grau pelo JUS.BR quando o tribunal não abre o recurso (o 1º grau já veio dele). Sem cota ou com o
   * JUS.BR fora, a coleta segue só com o 1º grau; na primeira carga (`initial`), espera o recurso.
   */
  private async jusbrAppeal(cnj: string, initial: boolean, options?: CourtCollectionOptions): Promise<CourtMovement[]> {
    try {
      return await this.fetchMovements(cnj, null, null, {
        ...options,
        grade: undefined,
        onSnapshot: undefined,
        modalityId: 'jusbr.numero',
        parameters: { grau: 'G2' },
      });
    } catch (error) {
      if (isStop(error)) throw error;
      if (initial && error instanceof AppError && JUSBR_RETRY_CODES.has(String(error.details?.code ?? error.code))) throw error;
      logServerFailure('search/movements:appeal', error);
      return [];
    }
  }

  async fetchMovements(
    cnj: string,
    courtCode?: string | null,
    since?: Date | null,
    options?: CourtCollectionOptions,
  ): Promise<CourtMovement[]> {
    const digits = onlyDigits(cnj);
    const modality = options?.modalityId ? modalityById(options.modalityId) : null;
    if (options?.modalityId && !modality) throw Errors.rule('SEARCH_INVALID', 'Modalidade inexistente.');
    this.requireSelectedCourt(courtCode, options, !!modality);
    const candidate =
      modality?.source === 'JUSBR' || modality?.source === 'STF'
        ? null
        : this.resolveCourt(digits, modality?.court ?? courtCode);
    if (candidate && (await courtReads(candidate))) {
      const signal = await this.prisma.admin.processChangeSignal.findFirst({
        where: { numberDigits: digits, ...(since ? { createdAt: { gt: since } } : {}) },
        orderBy: { createdAt: 'desc' },
      });
      const r = await queryPublicCourt(digits, {
        kind: 'MONITORING',
        court: candidate,
        tenantId: Ctx.tenantId(),
        ...(modality?.grade === 'G1' ? { grade: 'G1' as const } : {}),
        ...(modality?.grade === 'G2' || modality?.grade === 'TR' ? { onlyGrade: modality.grade } : {}),
        ...(options?.grade === 'G1' ? { grade: 'G1' as const } : {}),
        ...(options?.grade === 'G2' || options?.grade === 'TR' ? { onlyGrade: options.grade } : {}),
        // Um sucesso servido de cache não autoriza reutilizar a mesma fotografia
        // indefinidamente a cada intervalo de monitoramento sem sinal da lista diária.
        freshAfter: signal?.createdAt && (!since || signal.createdAt > since) ? signal.createdAt : since,
      });
      const only = !!options?.selectedSource || modality?.source === 'COURT';
      // Coleta parcial (recurso, andamento ou página que não abriu): vale o que o tribunal mostrou. Antes, um recurso
      // ilegível jogava fora também o 1º grau, e o processo ficava sem andamentos novos.
      if (r.ok && (r.process.movementsComplete || r.process.movements.length)) {
        const snapshot = this.mapPublic(r.process, r.collectedAt);
        // Histórico longo, que continua na próxima coleta: entra inteiro, para os antigos não virarem novidade. Quando a
        // leitura já passou da última coleta completa, os novos são gravados na hora.
        const read = snapshot.movements!.map((movement) => movement.occurredAt).sort()[0];
        if (r.process.movementsCursor && !(since && read < since.toISOString()))
          throw Errors.upstream('O tribunal devolveu um histórico parcial. A sincronização será retomada.');
        // Primeira carga: também espera o recurso e as páginas que costumam abrir na próxima coleta, pelo mesmo motivo.
        const { appealError } = r.process;
        if (!since && appealError && options?.automatic && COURT_CAPACITY_CODES.has(appealError))
          throw courtCapacityError(new PublicCourtError(appealError));
        if (!since && (r.process.movementsRetry || (appealError && APPEAL_RETRY_CODES.has(appealError))))
          throw Errors.upstream('O tribunal devolveu um histórico parcial. A sincronização será retomada.');
        const appeal =
          appealError && !only && !APPEAL_RETRY_CODES.has(appealError) ? await this.jusbrAppeal(cnj, !since, options) : [];
        options?.onSnapshot?.(snapshot);
        return [...appeal, ...snapshot.movements!];
      }
      const error = r.ok
        ? new PublicCourtError('INVALID_RESPONSE', 'O tribunal não mostrou os andamentos do processo.')
        : r.error;
      if (options?.automatic && COURT_CAPACITY_CODES.has(error.code)) throw courtCapacityError(error);
      // Segredo de justiça: a consulta pública do JUS.BR também não mostra; não gasta a cota à toa.
      if (options?.automatic && error.code === 'NOT_FOUND' && error.message === PUBLIC_SEALED_MESSAGE)
        throw Errors.rule('SEARCH_SEALED', PUBLIC_SEALED_MESSAGE);
      if (only) throw Errors.rule('SEARCH_SOURCE_UNAVAILABLE', error.message, { code: error.code });
    }
    if (options?.selectedSource || modality?.source === 'COURT')
      throw Errors.rule('SEARCH_NOT_CONFIGURED', 'O conector escolhido está desativado ou o tribunal é consultado só pelo JUS.BR.');
    const out: CourtMovement[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    // A sigla do grau vem crua de cada fase ("G2", "TR", "JE"…; superiores pelo tribunal): compara o grau
    // normalizado, como o resto da coleta, para o filtro de 2º grau/superior não descartar tudo.
    const wanted = options?.grade === 'TR' ? 'G2' : options?.grade ?? options?.parameters?.grau;
    const filtered = wanted === 'G1' || wanted === 'G2' || wanted === 'SUP';
    const degrees = new Map<string, DegreeCode>();
    const degreeOf = (grau: string | null, tribunal: string | null) => {
      const key = `${grau ?? ''}|${tribunal ?? ''}`;
      if (!degrees.has(key)) degrees.set(key, normalizeDegree(grau, tribunal));
      return degrees.get(key)!;
    };
    let found = false;
    for (let page = 0; page < 200; page++) {
      // Quem pediu pode ter desistido (o Laravel espera 300 s): a página seguinte gastaria a cota à toa.
      await options?.assertActive?.();
      const r: Awaited<ReturnType<typeof fetchMovementPage>> = await this.jusbr(
        () => fetchMovementPage(digits, cursor, { publicOnly: true }),
        options?.automatic ? 'MONITORING' : 'LOOKUP',
        cursor ? '' : digits,
        options?.idempotencyKey,
      );
      found ||= !!r.capa?.phaseList?.some((phase) => degreeOf(phase.degree, phase.court) === wanted);
      if (r.capa) options?.onSnapshot?.(this.mapJusbr(r.capa));
      out.push(
        ...r.movements
          .filter((m) => !filtered || degreeOf(m.degree, m.tribunal) === wanted)
          .map((m) => ({
            occurredAt: utc(m.at),
            text: m.description,
            sourceKey: m.key,
            source: 'JUSBR',
            provisional: false,
          })),
      );
      if (r.complete) {
        // Sem a tramitação do grau pedido, uma lista vazia viraria coleta concluída.
        if (filtered && !found && !out.length)
          throw Errors.upstream('O processo não foi encontrado nesta instância nas consultas públicas.', { code: 'GRADE_NOT_FOUND' });
        return out;
      }
      if (!r.cursor || seen.has(r.cursor)) throw Errors.upstream('A paginação dos andamentos não avançou.');
      seen.add(r.cursor);
      cursor = r.cursor;
    }
    throw Errors.upstream('O histórico atingiu o limite de páginas sem concluir a leitura.');
  }
}
