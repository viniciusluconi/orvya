import { PlanLimitsService } from '../tenants/plan-limits.service';
import { processSearchCatalog, resetModalityAvailability } from './engine/server/process-search/availability';
import { DatajudError, datajudByNumbers } from './engine/server/cnj/datajud';
import { Injectable } from '@nestjs/common';
import { normalizeCourtName, type SearchApiSource, type SearchApiSourceUpdate } from '@orvya/shared';
import type { PublicCourt } from '@prisma/client';
import { AuditService } from '../../core/audit.service';
import { Ctx } from '../../core/context';
import { CryptoService } from '../../core/crypto.service';
import { Errors } from '../../core/errors';
import { JobsService } from '../../core/jobs.service';
import { PrismaService } from '../../core/prisma.service';
import { RateLimitService } from '../../core/rate-limit.service';
import { bindSearchRuntime } from './engine/server/runtime';
import {
  clearIntegration,
  getIntegration,
  recordIntegrationTest,
  saveIntegration,
} from './engine/server/integrationConfig';
import * as courts from './engine/server/publicCourts/admin';
import { PUBLIC_COURT_DEFS, PUBLIC_COURTS, type PublicGrade } from './engine/server/publicCourts/courts';
import {
  deleteCourtAccount,
  isAccountCourt,
  keepCourtSessionsAlive,
  saveCourtAccount,
  testCourtLogin,
} from './engine/server/publicCourts/courtAccount';
import { checkCaptchaBalance } from './engine/server/publicCourts/captcha';
import { cleanupPublicEvents, type StatsPeriod } from './engine/server/publicCourts/events';
import { testDatajud } from './engine/server/cnj/datajud';
import { resetDjenClient, testDjen } from './engine/server/cnj/djen';
import { runDailyList, testDailyList } from './engine/server/cnj/dailyList';
import { clearJusbrRefusal, clearJusbrSession, keepJusbrSessionAlive } from './engine/server/jusbr/session';
import { readJusbrConfig } from './engine/server/jusbr/config';
import { CertificateFileError, readPfx } from './engine/server/jusbr/certificate';
import { jusbrPanelInfo, resetJusbrClient, testJusbr } from './engine/server/jusbr/admin';
import { listPlatformCredentials } from './engine/server/admin/credentials';
import { coverageOverview } from './engine/server/quality/coverage';

@Injectable()
export class SearchApiService {
  constructor(
    private readonly prisma: PrismaService,
    crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly rate: RateLimitService,
    private readonly jobs: JobsService,
    private readonly limits: PlanLimitsService,
  ) {
    bindSearchRuntime({ prisma, crypto });
    jobs.cron('searchApi.sessions', '* * * * *', async () => {
      await keepJusbrSessionAlive();
      await keepCourtSessionsAlive();
    });
    jobs.cron('searchApi.captcha.balance', '0 */6 * * *', () => checkCaptchaBalance());
    jobs.cron('searchApi.dailyList', '35 * * * *', () => this.readDailyList());
    jobs.cron('searchApi.probes', '0 4 * * 1', () => this.probeCourts());
    jobs.cron('searchApi.datajud.enrich', '0 */8 * * *', () => this.enrichDatajud());
    jobs.cron('searchApi.metrics', '15 3 * * *', () => this.recordMetrics());
    jobs.cron('searchApi.cleanup', '30 3 * * *', () => cleanupPublicEvents());
  }
  async weeklyOabRerun() {
    return (await getIntegration('JUSBR')).config.weeklyOabRerun === 'ON';
  }
  async catalog() {
    const catalog = await processSearchCatalog();
    return {
      version: catalog.version,
      checkedAt: catalog.checkedAt,
      items: catalog.modalities.map((modality) => ({
        ...modality,
        available: modality.availability.state !== 'disabled',
      })),
    };
  }
  court(slug: string): PublicCourt {
    const court = PUBLIC_COURTS.find((c) => PUBLIC_COURT_DEFS[c].slug === slug);
    if (!court) throw Errors.notFound('Conector não encontrado.');
    return court;
  }
  async availability() {
    const overview = await courts.publicCourtsOverview('24h');
    const sources = await Promise.all((['JUSBR', 'DATAJUD', 'DJEN', 'CNJ_DAILY_LIST'] as const).map(async kind => {
      const [state, heartbeat] = await Promise.all([getIntegration(kind), this.prisma.admin.serviceHeartbeat.findUnique({ where: { service: kind } })]);
      return { name: kind === 'CNJ_DAILY_LIST' ? 'Lista diária CNJ' : kind, enabled: state.enabled, status: !state.enabled ? 'Desativado' : heartbeat?.ok ? 'Funcionando' : heartbeat ? 'Precisa de atenção' : 'Não verificado', lastSeenAt: heartbeat?.lastSeenAt ?? null };
    }));
    return { summary: overview.summary, courts: overview.courts.map(c => ({ name: c.label, status: c.status, message: c.message })), sources };
  }

  overview(period: StatsPeriod) {
    return courts.publicCourtsOverview(period);
  }
  detail(slug: string, period: StatsPeriod) {
    return courts.publicCourtDetail(this.court(slug), period);
  }
  events(slug: string, page: number, limit: number) {
    return courts.publicCourtEvents(this.court(slug), { cursor: (page - 1) * limit, limit });
  }
  credentials() {
    return listPlatformCredentials();
  }
  coverage() {
    return coverageOverview();
  }
  captcha(period: StatsPeriod) {
    return courts.captchaDetail(period);
  }
  captchaSolves(page: number, limit: number) {
    return courts.captchaSolves({ cursor: (page - 1) * limit, limit });
  }
  private async sensitive() {
    await this.rate.hit(`searchApi:admin:${Ctx.userId()}`, 30, 60);
  }
  private log(action: string, id: string, after?: unknown) {
    resetModalityAvailability();
    return this.audit.log({
      action: `searchApi.${action}`,
      entity: 'GlobalSetting',
      entityId: id,
      tenantId: null,
      after,
    });
  }
  async saveCourt(slug: string, input: unknown) {
    const court = this.court(slug);
    const user = await this.prisma.admin.user.findUniqueOrThrow({
      where: { id: Ctx.userId() },
      select: { email: true },
    });
    await courts.savePublicCourt(court, input, user);
    await this.log('court.update', court, input);
    return this.detail(slug, '7d');
  }
  async testCourt(slug: string, grade?: PublicGrade) {
    await this.sensitive();
    const r = await courts.testPublicCourt(this.court(slug), grade);
    await this.log('court.test', slug, r);
    return r;
  }
  async account(slug: string, operation: 'save' | 'delete' | 'test', input?: unknown) {
    const court = this.court(slug);
    if (!isAccountCourt(court)) throw Errors.notFound('Este conector não possui acesso com conta.');
    await this.sensitive();
    const result =
      operation === 'save'
        ? await saveCourtAccount(court, input)
        : operation === 'delete'
          ? await deleteCourtAccount(court)
          : await testCourtLogin(court);
    await this.log(`account.${operation}`, court, operation === 'save' ? { changed: true } : undefined);
    return result;
  }
  async saveCaptcha(input: unknown) {
    await this.sensitive();
    const r = await courts.saveCaptcha(input);
    await this.log('captcha.update', 'TWOCAPTCHA', { changed: true });
    return r;
  }
  async testCaptcha() {
    await this.sensitive();
    const r = await courts.testCaptcha();
    await this.log('captcha.test', 'TWOCAPTCHA', r);
    return r;
  }
  async clearCaptcha() {
    await clearIntegration('TWOCAPTCHA');
    await this.log('captcha.delete', 'TWOCAPTCHA');
    return this.captcha('7d');
  }
  async source(kind: SearchApiSource) {
    const state = await getIntegration(kind);
    const heartbeat = await this.prisma.admin.serviceHeartbeat.findUnique({ where: { service: kind } });
    const config = { ...state.config };
    delete config.cpf;
    delete config.accountUsername;
    return {
      kind,
      enabled: state.enabled,
      config,
      configured:
        kind === 'JUSBR' ? !!readJusbrConfig(state).account : kind === 'DATAJUD' ? !!state.secrets.apiKey : true,
      secrets: Object.fromEntries(
        Object.entries(state.secrets).map(([k, v]) => [
          k,
          { configured: !!v, masked: ['apiKey'].includes(k) ? `••••${v.slice(-4)}` : null },
        ]),
      ),
      identity: state.config.cpf ? String(state.config.cpf).replace(/^(\d{3})\d+(\d{2})$/, '$1.•••.•••-$2') : null,
      lastTest: state.lastTestAt
        ? { at: state.lastTestAt, ok: state.lastTestOk, message: state.lastTestMessage }
        : null,
      lastUsedAt: heartbeat?.ok ? heartbeat.lastSeenAt : null,
      heartbeat: heartbeat ? { ok: heartbeat.ok, message: heartbeat.message, at: heartbeat.lastSeenAt } : null,
      info: kind === 'JUSBR' ? await jusbrPanelInfo() : null,
      runs:
        kind === 'CNJ_DAILY_LIST'
          ? await this.prisma.admin.dailyListRun
              .findMany({ orderBy: { day: 'desc' }, take: 30 })
              .then((rows) => rows.map((r) => ({ ...r, bytes: String(r.bytes) })))
          : [],
      usage: await this.prisma.admin.apiRateState.findUnique({ where: { service: kind } }).then((r) =>
        r
          ? {
              intervalMs: r.intervalMs,
              pausedUntil: r.pausedUntil,
              circuitOpenUntil: r.circuitOpenUntil,
              accessBlockedStatus: r.accessBlockedStatus,
              inFlight: Array.isArray(r.inFlight) ? r.inFlight.length : 0,
            }
          : null,
      ),
    };
  }
  async saveSource(kind: SearchApiSource, input: SearchApiSourceUpdate) {
    await this.sensitive();
    if (kind === 'DJEN')
      throw Errors.rule('SEARCH_SOURCE_READ_ONLY', 'O DJEN é um serviço público sem configuração de credenciais.');
    const current = await getIntegration(kind);
    if (kind === 'JUSBR') {
      const authMethod = input.authMethod ?? (current.config.authMethod === 'CERTIFICATE' ? 'CERTIFICATE' : 'PASSWORD');
      let certificate: ReturnType<typeof readPfx> | null = null;
      if (input.certificate) {
        try {
          certificate = readPfx(input.certificate, input.certificatePassword ?? '');
        } catch (error) {
          if (error instanceof CertificateFileError) throw Errors.field(error.field, error.message);
          throw error;
        }
      }
      if (
        authMethod === 'PASSWORD' &&
        input.enabled !== false &&
        (!(input.cpf || current.config.cpf) ||
          !(input.password || current.secrets.password) ||
          !(input.totpSecret || current.secrets.totpSecret))
      )
        throw Errors.rule('JUSBR_ACCOUNT_REQUIRED', 'Informe CPF, senha e chave TOTP para configurar a conta.');
      if (input.enabled !== false && authMethod === 'CERTIFICATE' && !certificate && !current.secrets.certificateKey)
        throw Errors.field('certificate', 'Escolha um certificado A1.');
      const config = Object.fromEntries(
        ['dailyQuotaOffice', 'dailyQuotaGlobal', 'weeklyOabRerun', 'pace', 'sessionLanes']
          .filter((k) => input[k as keyof SearchApiSourceUpdate] !== undefined)
          .map((k) => [k, input[k as keyof SearchApiSourceUpdate]]),
      );
      await saveIntegration(kind, {
        enabled: input.enabled,
        config: {
          ...config,
          authMethod,
          ...(input.cpf ? { cpf: input.cpf } : {}),
          ...(certificate ? { certificate: certificate.info } : {}),
        },
        secrets: {
          password: input.password,
          totpSecret: input.totpSecret,
          ...(certificate ? { certificateKey: certificate.privateKey, certificateChain: certificate.certChain } : {}),
        },
        credentialKeys: ['authMethod', 'cpf', 'password', 'totpSecret', 'certificateKey', 'certificateChain'],
      });
      const next = await getIntegration(kind);
      const fingerprint = readJusbrConfig(next).account?.fingerprint;
      if (fingerprint !== readJusbrConfig(current).account?.fingerprint) await clearJusbrSession();
      else if (fingerprint) await clearJusbrRefusal(fingerprint);
    } else {
      if (kind === 'DATAJUD' && input.enabled && !(input.apiKey || current.secrets.apiKey))
        throw Errors.field('apiKey', 'Informe a chave pública do DataJud.');
      await saveIntegration(kind, {
        enabled: input.enabled,
        config: kind === 'CNJ_DAILY_LIST' && input.extraHosts ? { extraHosts: input.extraHosts } : {},
        secrets: kind === 'DATAJUD' ? { apiKey: input.apiKey } : undefined,
        credentialKeys: ['apiKey'],
      });
    }
    await this.log('source.update', kind, { changed: true, enabled: input.enabled });
    return this.source(kind);
  }
  async testSource(kind: SearchApiSource) {
    await this.sensitive();
    const r =
      kind === 'JUSBR'
        ? await testJusbr()
        : kind === 'DATAJUD'
          ? await testDatajud()
          : kind === 'DJEN'
            ? await testDjen()
            : await testDailyList();
    await recordIntegrationTest(kind, r.ok, r.message);
    await this.log('source.test', kind, r);
    return r;
  }
  async removeSource(kind: SearchApiSource) {
    if (!['JUSBR', 'DATAJUD'].includes(kind)) throw Errors.rule('NO_CREDENTIALS', 'Esta fonte não possui credenciais.');
    await clearIntegration(kind);
    if (kind === 'JUSBR') await clearJusbrSession();
    await this.log('source.delete', kind);
    return this.source(kind);
  }
  async restart(kind: SearchApiSource) {
    if (kind === 'JUSBR') resetJusbrClient();
    if (kind === 'DJEN') resetDjenClient();
    await this.log('source.restart', kind);
    return { ok: true };
  }
  async jobStatus(id: string) {
    await this.jobs.ready();
    const job = await this.jobs.queue.getJob(id);
    if (!job || job.name !== 'searchApi.dailyList' || job.data.__userId !== Ctx.userId())
      throw Errors.notFound('Execução não encontrada.');
    return this.jobs.status(id);
  }
  async dailyRun() {
    const job = await this.jobs.enqueue('searchApi.dailyList', {}, { attempts: 1 });
    await this.log('dailyList.enqueue', 'CNJ_DAILY_LIST', { jobId: job.id });
    return { jobId: job.id };
  }
  /**
   * DataJud residual: preenche só classe, assunto, vara e distribuição ainda vazios nos processos monitorados.
   * Não grava andamentos nem partes; a base é a Comunica CNJ e os andamentos vêm do tribunal ou do JUS.BR.
   */
  async enrichDatajud() {
    const config = await getIntegration('DATAJUD');
    if (!config.enabled || !config.secrets.apiKey) return { enriched: 0 };
    const offices = await this.prisma.admin.processMonitoring.findMany({
      where: { requested: true },
      distinct: ['tenantId'],
      select: { tenantId: true },
    });
    const candidates = await this.prisma.admin.tenant.findMany({
      where: {
        id: { in: offices.map((office) => office.tenantId) },
        status: { in: ['ACTIVE', 'TRIAL'] },
        deletedAt: null,
      },
      select: { id: true, subscription: { select: { plan: { select: { features: true } } } } },
    });
    const activeOffices = candidates.filter((office) => {
      const features = office.subscription?.plan.features;
      return !features || typeof features !== 'object' || Array.isArray(features) || features.lawsuitSearch !== false;
    });
    for (const office of activeOffices) await this.limits.monitoringQuota(office.id);
    const targets = await this.prisma.admin.monitoringTarget.findMany({
      where: {
        tenantId: { in: activeOffices.map((office) => office.id) },
        instanceId: null,
        monitoring: { requested: true, suspended: false },
      },
      include: { monitoring: true },
    });
    const matters = await this.prisma.admin.matter.findMany({
      where: {
        id: { in: targets.map((target) => target.matterId) },
        deletedAt: null,
        status: 'ACTIVE',
        OR: [
          { actionType: null },
          { actionType: '' },
          { subject: null },
          { subject: '' },
          // Sem juízo: nenhum dos três campos preenchido (o cadastro grava o juízo em courtDivision).
          {
            AND: [
              { OR: [{ courtDivision: null }, { courtDivision: '' }] },
              { OR: [{ courtBranch: null }, { courtBranch: '' }] },
              { OR: [{ courtForum: null }, { courtForum: '' }] },
            ],
          },
          { distributedAt: null },
        ],
      },
      select: { id: true, instance: true },
    });
    const byMatter = new Map(matters.map((row) => [row.id, row]));
    const rows = targets.filter((target) => byMatter.has(target.matterId));
    let enriched = 0;
    for (let offset = 0; offset < rows.length; offset += 100) {
      const batch = rows.slice(offset, offset + 100);
      let documents: Awaited<ReturnType<typeof datajudByNumbers>>;
      try {
        documents = await datajudByNumbers([...new Set(batch.map((row) => row.monitoring.cnjNumber))], {
          priority: 'LOW',
          coverOnly: true,
        });
      } catch (error) {
        if (!(error instanceof DatajudError)) throw error;
        // Chave recusada é configuração a corrigir no painel: a falha fica registrada com o motivo real.
        if (error.code === 'FORBIDDEN') throw Errors.upstream(error.message, { code: error.code });
        // Pausa, limite, circuito aberto ou resposta parcial do DataJud: a rodada para aqui sem falhar o cron.
        // O que já foi gravado fica; os processos restantes voltam na próxima rodada (a cada 8 h).
        console.warn(`[datajud] Enriquecimento adiado (${error.code}): ${error.message} ${enriched} processo(s) completado(s) nesta rodada.`);
        return { enriched, deferred: error.code };
      }
      for (const row of batch) {
        const instance = byMatter.get(row.matterId)!.instance;
        const degree = instance === 'SECOND' ? 'G2' : instance === 'FIRST' ? 'G1' : null;
        const data = documents.get(row.monitoring.cnjNumber)?.find((record) => !degree || record.degree === degree);
        if (!data) continue;
        const persisted = await Ctx.runAsTenant(row.tenantId, () =>
          this.prisma.tx(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${row.tenantId + ':monitoring-quota'},0))`;
            const current = await tx.monitoringTarget.findFirst({
              where: {
                id: row.id,
                tenantId: row.tenantId,
                monitoring: {
                  id: row.monitoringId,
                  requested: true,
                  suspended: false,
                  generation: row.monitoring.generation,
                },
              },
            });
            if (!current) return false;
            await tx.$queryRaw`SELECT id FROM "Matter" WHERE id=${row.matterId} AND "tenantId"=${row.tenantId} FOR UPDATE`;
            const matter = await tx.matter.findFirst({
              where: { id: row.matterId, tenantId: row.tenantId, deletedAt: null, status: 'ACTIVE' },
            });
            if (!matter) return false;
            // Juízo no formato do app ("3º Juizado Especial Cível de Cascavel/PR"), só para processo ainda sem juízo.
            const court =
              !matter.courtDivision && !matter.courtBranch && !matter.courtForum && data.organ
                ? normalizeCourtName(data.organ.name, {
                    actionType: matter.actionType || data.classe?.name,
                    cnjNumber: matter.cnjNumber ?? row.monitoring.cnjNumber,
                    instance: matter.instance,
                  })
                : '';
            const fields = {
              ...(!matter.actionType && data.classe ? { actionType: data.classe.name } : {}),
              ...(!matter.subject && data.subjects.length
                ? { subject: data.subjects.map((subject) => subject.name).join('; ') }
                : {}),
              ...(court ? { courtDivision: court } : {}),
              ...(!matter.distributedAt && data.filedAt
                ? { distributedAt: new Date(data.filedAt.slice(0, 10) + 'T00:00:00Z') }
                : {}),
            };
            if (!Object.keys(fields).length) return false;
            await tx.matter.updateMany({ where: { id: matter.id, tenantId: row.tenantId }, data: fields });
            await this.audit.log(
              {
                action: 'searchApi.datajud.enrich',
                entity: 'Matter',
                entityId: row.matterId,
                tenantId: row.tenantId,
                after: { source: 'DATAJUD', provisional: true, fields: Object.keys(fields), loadedAt: data.loadedAt },
              },
              tx,
            );
            return true;
          }),
        );
        if (persisted) enriched++;
      }
    }
    return { enriched };
  }

  async readDailyList() {
    const started = new Date();
    const result = await runDailyList();
    if (!result) {
      const failed = await this.prisma.admin.dailyListRun.findFirst({
        where: { status: 'FAILED', startedAt: { gte: started } },
        orderBy: { startedAt: 'desc' },
      });
      if (failed) throw Errors.upstream(failed.error ?? 'Falha na leitura da lista diária.');
    }
    return result;
  }
  async probeCourts() {
    let tested = 0;
    const day = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    for (const court of PUBLIC_COURTS) {
      if (!(await getIntegration(PUBLIC_COURT_DEFS[court].integration)).enabled) continue;
      const result = await courts.testPublicCourt(court);
      const data = {
        day,
        scope: 'COURT',
        scopeKey: court,
        metric: 'probe_ok',
        value: result.ok ? 1 : 0,
        sample: 1,
      };
      await this.prisma.admin.qualityMetricDaily.upsert({
        where: { day_scope_scopeKey_metric: { day, scope: 'COURT', scopeKey: court, metric: 'probe_ok' } },
        create: data,
        update: { value: data.value, sample: 1 },
      });
      tested++;
    }
    await this.log('court.probes', 'scheduled', { tested });
    return { tested };
  }
  async recordMetrics() {
    const day = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    const rows = await this.prisma.admin.matter.findMany({
      where: { deletedAt: null, isMonitored: true },
      select: { cnjNumber: true, courtId: true, actionType: true, lastMovementAt: true, title: true },
    });
    const monitors = await this.prisma.admin.processMonitoring.findMany({
      where: { requested: true, suspended: false, lastCompleteAt: { not: null } },
      select: { lastCompleteAt: true },
    });
    const ages = monitors.map((m) => (Date.now() - m.lastCompleteAt!.getTime()) / 3600000).sort((a, b) => a - b);
    const put = (metric: string, value: number, sample: number) =>
      this.prisma.admin.qualityMetricDaily.upsert({
        where: { day_scope_scopeKey_metric: { day, scope: 'PLATFORM', scopeKey: '', metric } },
        create: { day, scope: 'PLATFORM', scopeKey: '', metric, value, sample },
        update: { value, sample },
      });
    if (rows.length)
      await put(
        'completeness_index',
        rows.reduce(
          (sum, r) =>
            sum + [r.cnjNumber, r.courtId, r.actionType, r.lastMovementAt, r.title].filter(Boolean).length / 5,
          0,
        ) / rows.length,
        rows.length,
      );
    if (ages.length) {
      await put(
        'monitoring_age_p95_hours',
        ages[Math.min(ages.length - 1, Math.ceil(ages.length * 0.95) - 1)],
        ages.length,
      );
      await put('monitoring_age_p50_hours', ages[Math.floor(ages.length / 2)], ages.length);
      await put('monitoring_fresh_24h_ratio', ages.filter((age) => age <= 24).length / ages.length, ages.length);
    }
    const daily = await this.prisma.admin.dailyListRun.findFirst({ orderBy: { day: 'desc' } });
    if (daily) await put('daily_list_run_ok', daily.status === 'DONE' ? 1 : 0, 1);
    await put('metrics_recorded', 1, rows.length);
    const stats = await courts.publicCourtsOverview('24h');
    for (const row of stats.courts)
      for (const [metric, value] of Object.entries({
        public_lookup_events: row.total,
        public_lookup_success_ratio: row.total ? row.success / row.total : 0,
        captcha_cost_usd: row.costUsd,
      }))
        await this.prisma.admin.qualityMetricDaily.upsert({
          where: { day_scope_scopeKey_metric: { day, scope: 'COURT', scopeKey: row.court, metric } },
          create: { day, scope: 'COURT', scopeKey: row.court, metric, value: value ?? 0, sample: row.total },
          update: { value: value ?? 0, sample: row.total },
        });
    return { monitored: rows.length };
  }
}
