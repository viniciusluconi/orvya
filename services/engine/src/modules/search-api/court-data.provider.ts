import { modalityById } from './engine/server/process-search/catalog';
import { Injectable } from '@nestjs/common';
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
import { recordFallback } from './engine/server/publicCourts/events';
import { type PublicCourtError, type PublicProcess } from './engine/server/publicCourts/types';
import { LOOKUP_RESERVE_SHARE } from './engine/server/publicCourts/captchaBudget';
import { MONITORING_COURT_BUSY_MESSAGE, MONITORING_COURT_DAILY_LIMIT_MESSAGE } from '../monitors/monitoring-schedule';
import { searchProcesses } from './engine/server/jusbr/client';
import { fetchMovementPage } from './engine/server/jusbr/movements';
import { JusbrError } from './engine/server/jusbr/errors';
import { withDispatchRecord, type DispatchRecord } from './engine/server/jusbr/http';
import { getJusbrConfig } from './engine/server/jusbr/config';
import { datajudByNumbers, type DatajudProcess } from './engine/server/cnj/datajud';
import { DjenError, forEachCommunicationPage, type DjenCommunication } from './engine/server/cnj/djen';
import type { Priority } from './engine/server/cnj/rate-limiter';
import { APP_TIMEZONE, nextDayStart, todayKey } from './engine/lib/dates';
import { normalizeDegree, type DegreeCode } from './engine/lib/cnj';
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
  if (current) {
    current.parties = mergeCourtParties(current.parties, parties);
    current.title = lawsuitTitle(current.parties, p.processNumberMasked);
    current.actionType ||= p.className ?? '';
    current.courtBranch ||= p.organ;
    current.courtCode ||= p.court || null;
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
  });
}

/** Campos da capa que as demais fontes completam quando a Comunica não os traz. */
const COVER_FIELDS = ['courtCode', 'actionType', 'courtBranch', 'courtForum', 'subject', 'claimValue', 'distributedAt'] as const;
/** Processos da busca em lote sem dois polos na Comunica completados nas demais fontes ativas, por busca. */
const COMPLEMENT_LIMIT = 200;
/** Falhas que valem para toda a busca: não adianta tentar a fonte de novo nos processos seguintes. */
const SOURCE_EXHAUSTED = new Set(['SEARCH_NOT_CONFIGURED', 'JUSBR_QUOTA']);
/**
 * Recusas da própria capacidade do conector (nada saiu para o tribunal): na coleta automática, o
 * processo espera a vaga ou o dia seguinte. Antes, essas recusas caíam no JUS.BR: em 05/11/2026 o teto
 * diário do Projudi (1.400 coletas de monitoramento) e a fila de vagas esgotaram em uma hora as 200
 * consultas do escritório no JUS.BR, e a carteira inteira ficou como "Falha de conexão com o tribunal".
 */
const COURT_CAPACITY_CODES: ReadonlySet<PublicCourtError['code']> = new Set(['BUSY', 'DAILY_LIMIT', 'LOGIN_COOLDOWN']);
const BUSY_RETRY_MS = 30 * 60_000;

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
      p.parties.map((p) => ({ name: p.name, role: p.role ?? POLE_ROLE[p.pole], pole: p.pole })),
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
    };
  }
  /**
   * `MONITORING`: coleta automática. Para quando o dia já consumiu a parte da cota não reservada à
   * busca manual (`LOOKUP_RESERVE_SHARE`), para o monitoramento não deixar a busca da pessoa sem cota.
   */
  private async jusbr<T>(task: () => Promise<T>, kind: 'LOOKUP' | 'MONITORING' = 'LOOKUP'): Promise<T> {
    const tenantId = Ctx.tenantId();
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
      return tx.publicCollectionUse.create({
        data: {
          source: 'JUSBR',
          tenantId,
          numberDigits: '',
          collectionId: 'request',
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
          'O serviço de consulta judicial não concluiu a operação. Tente novamente após a regularização do serviço.',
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
    if (candidate && (await getPublicCourtConfig(candidate)).enabled) {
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
  /** DataJud é residual: só preenche classe, assunto, vara e distribuição ainda vazios, sem partes nem andamentos. */
  private async datajudResidual(items: CourtLawsuit[], priority: Priority = 'HIGH') {
    const pending = items.filter((p) => !p.actionType || !p.subject || !p.distributedAt || !p.courtBranch);
    if (!pending.length) return;
    const datajud = await getIntegration('DATAJUD');
    if (!datajud.enabled || !datajud.secrets.apiKey) return;
    // Complemento opcional: a falha do DataJud não descarta os processos achados nas demais fontes.
    const records = await datajudByNumbers([...new Set(pending.map((p) => p.cnjNumber))], {
      priority,
      coverOnly: true,
    }).catch(() => new Map<string, DatajudProcess[]>());
    for (const p of pending) {
      const values = records.get(p.cnjNumber) ?? [];
      const onlyDjen = p.provenance?.source === 'DJEN' && !p.provenance.enrichment?.length;
      const data = (onlyDjen ? null : values.find((value) => instance(value.degree) === p.instance)) ?? values[0];
      if (!data) continue;
      const fields = [
        ...(!p.actionType && data.classe?.name ? ['actionType'] : []),
        ...(!p.subject && data.subjects.length ? ['subject'] : []),
        ...(!p.courtBranch && data.organ?.name ? ['courtBranch'] : []),
        ...(!p.distributedAt && data.filedAt ? ['distributedAt'] : []),
      ];
      p.actionType ||= data.classe?.name ?? '';
      p.subject ||= data.subjects.map((s) => s.name).join('; ');
      p.courtBranch ||= data.organ?.name ?? '';
      p.distributedAt ||= data.filedAt?.slice(0, 10) ?? '';
      // A Comunica não informa o grau; sem outra fonte, o do DataJud é o melhor indício.
      if (onlyDjen) p.instance = instance(data.degree);
      if (fields.length && p.provenance)
        p.provenance.enrichment = [
          ...(p.provenance.enrichment ?? []),
          { source: 'DATAJUD', provisional: true, fields },
        ];
    }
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
      if (candidate && (await getPublicCourtConfig(candidate)).enabled) {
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
      throw Errors.rule('SEARCH_NOT_CONFIGURED', 'O conector escolhido está desativado.');
    }
    // Busca automática, como a busca em lote: primeiro todas as publicações da Comunica CNJ (DJEN); depois o
    // conector do tribunal ou o JUS.BR completam o que faltar; por último, o DataJud preenche lacunas da capa.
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
    await options?.assertActive?.();
    await this.datajudResidual([found], background ? 'LOW' : 'HIGH');
    return found;
  }
  async searchByOab(
    oabNumber: string,
    uf: string,
    courtCode?: string | null,
    since?: Date | null,
    options?: CourtSearchOptions,
  ): Promise<CourtLawsuit[]> {
    await options?.assertActive?.();
    const found = new Map<string, CourtLawsuit>();
    const published = new Set<string>();
    const publish = async (candidates: CourtLawsuit[]) => {
      await options?.assertActive?.();
      const ready = candidates.filter((item) => hasRegistrablePoles(item.parties) && !published.has(item.cnjNumber));
      if (!ready.length || !options?.onResults) return;
      await options.onResults(ready);
      ready.forEach((item) => published.add(item.cnjNumber));
    };
    // Roda no worker (busca em lote e rotina semanal): espera as pausas do limitador em vez de
    // falhar. Os avisos vão para o card do DJEN; a leitura incompleta falha no fim (DjenError).
    // Antes, qualquer aviso (inclusive o do teto, que agora divide o período) encerrava a busca.
    try {
      await forEachCommunicationPage(
        {
          numeroOab: oabNumber.toUpperCase().replace(/\s/g, ''),
          ufOab: uf,
          ...(courtCode ? { siglaTribunal: courtCode } : {}),
          ...(since ? { dataDisponibilizacaoInicio: formatInTimeZone(since, APP_TIMEZONE, 'yyyy-MM-dd') } : {}),
          dataDisponibilizacaoFim: todayKey(APP_TIMEZONE),
        },
        { priority: 'HIGH', waitPause: true, beforeRequest: options?.assertActive },
        async (items) => {
          for (const p of items) collectCommunication(found, p);
          await publish([...new Set(items.map((p) => p.processNumber))].flatMap((digits) => found.has(digits) ? [found.get(digits)!] : []));
        },
      );
    } catch (error) {
      if (!(error instanceof DjenError)) throw error;
      if (['PAUSED', 'BUSY', 'CIRCUIT_OPEN'].includes(error.code)) throw Errors.rateLimited(error.message);
      throw Errors.upstream(error.message, { code: `DJEN_${error.code}` });
    }
    // Processo encontrado = ao menos dois polos (ativo e passivo, ou um deles e o terceiro interessado).
    // Quem não chega lá pelas intimações do advogado é relido em todas as publicações do processo e, se
    // ainda faltar, nas demais fontes ativas da API Buscas (tribunal e JUS.BR).
    let complemented = 0;
    let sourcesAvailable = true;
    for (const digits of [...found.keys()]) {
      await options?.assertActive?.();
      let lawsuit = found.get(digits)!;
      if (hasRegistrablePoles(lawsuit.parties)) continue;
      try {
        const all = await this.djenByProcess(digits, true, options?.assertActive);
        if (all) {
          lawsuit.parties = mergeCourtParties(lawsuit.parties, all.parties);
          lawsuit.title = lawsuitTitle(lawsuit.parties, lawsuit.title);
          lawsuit.actionType ||= all.actionType;
          lawsuit.courtBranch ||= all.courtBranch;
        }
      } catch (error) {
        if (!(error instanceof DjenError)) throw error;
      }
      if (hasRegistrablePoles(lawsuit.parties)) { await publish([lawsuit]); continue; }
      if (!sourcesAvailable || complemented >= COMPLEMENT_LIMIT) continue;
      complemented++;
      try {
        lawsuit = this.mergeLawsuits(lawsuit, await this.lookupSources(digits, lawsuit.courtCode, options?.assertActive))!;
        found.set(digits, lawsuit);
      } catch (error) {
        if (error instanceof AppError && SOURCE_EXHAUSTED.has(error.code)) sourcesAvailable = false;
      }
      await publish([lawsuit]);
    }
    const registrable = [...found.values()].filter((lawsuit) => hasRegistrablePoles(lawsuit.parties));
    await publish(registrable);
    await options?.assertActive?.();
    await this.datajudResidual(registrable);
    return registrable;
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
    if (candidate && (await getPublicCourtConfig(candidate)).enabled) {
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
      if (r.ok) {
        if (!r.process.movementsComplete)
          throw Errors.upstream('O tribunal devolveu um histórico parcial. A sincronização será retomada.');
        const snapshot = this.mapPublic(r.process, r.collectedAt);
        options?.onSnapshot?.(snapshot);
        return snapshot.movements!;
      }
      if (options?.automatic && COURT_CAPACITY_CODES.has(r.error.code)) throw courtCapacityError(r.error);
      if (options?.selectedSource || modality?.source === 'COURT')
        throw Errors.rule('SEARCH_SOURCE_UNAVAILABLE', r.error.message, { code: r.error.code });
    }
    if (options?.selectedSource || modality?.source === 'COURT')
      throw Errors.rule('SEARCH_NOT_CONFIGURED', 'O conector escolhido está desativado.');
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
    for (let page = 0; page < 200; page++) {
      const r = await this.jusbr(
        () => fetchMovementPage(digits, cursor, { publicOnly: true }),
        options?.automatic ? 'MONITORING' : 'LOOKUP',
      );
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
      if (r.complete) return out;
      if (!r.cursor || seen.has(r.cursor)) throw Errors.upstream('A paginação dos andamentos não avançou.');
      seen.add(r.cursor);
      cursor = r.cursor;
    }
    throw Errors.upstream('O histórico atingiu o limite de páginas sem concluir a leitura.');
  }
}
