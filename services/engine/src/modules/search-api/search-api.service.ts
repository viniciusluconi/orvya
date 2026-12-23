import { processSearchCatalog, resetModalityAvailability } from './engine/server/process-search/availability';
import { Injectable } from '@nestjs/common';
import { type SearchApiSource, type SearchApiSourceUpdate } from '@orvya/shared';
import type { PublicCourt } from '@prisma/client';
import { AuditService } from '../../core/audit.service';
import { Ctx } from '../../core/context';
import { CryptoService } from '../../core/crypto.service';
import { Errors } from '../../core/errors';
import { JobsService } from '../../core/jobs.service';
import { PrismaService } from '../../core/prisma.service';
import { RateLimitService } from '../../core/rate-limit.service';
import { bindSearchRuntime } from './engine/server/runtime';
import { logServerFailure } from './engine/server/securityLog';
import {
  clearIntegration,
  getIntegration,
  recordIntegrationTest,
  saveIntegration,
} from './engine/server/integrationConfig';
import * as courts from './engine/server/publicCourts/admin';
import { PUBLIC_COURT_DEFS, PUBLIC_COURTS, type PublicGrade } from './engine/server/publicCourts/courts';
import {
  courtAccountView,
  deleteCourtAccount,
  isAccountCourt,
  keepCourtSessionsAlive,
  saveCourtAccount,
  testCourtLogin,
} from './engine/server/publicCourts/courtAccount';
import { checkCaptchaBalance } from './engine/server/publicCourts/captcha';
import { cleanupPublicEvents, type StatsPeriod } from './engine/server/publicCourts/events';
import { resetDjenClient, testDjen } from './engine/server/cnj/djen';
import { runDailyList, testDailyList } from './engine/server/cnj/dailyList';
import { clearJusbrRefusal, clearJusbrSession, keepJusbrSessionAlive } from './engine/server/jusbr/session';
import { accountHolder, readJusbrConfig } from './engine/server/jusbr/config';
import { CertificateFileError, readPfx } from './engine/server/jusbr/certificate';
import { jusbrPanelInfo, resetJusbrClient, testJusbr } from './engine/server/jusbr/admin';
import { listPlatformCredentials } from './engine/server/admin/credentials';
import { coverageOverview } from './engine/server/quality/coverage';
import { downCourts, publicStatusBoard, statusBoard } from './engine/server/admin/statusBoard';
import { publicCoverage } from './engine/server/admin/publicCoverage';
import { egressStatus } from './engine/server/publicCourts/egress';

@Injectable()
export class SearchApiService {
  constructor(
    private readonly prisma: PrismaService,
    crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly rate: RateLimitService,
    private readonly jobs: JobsService,
  ) {
    bindSearchRuntime({ prisma, crypto });
    jobs.cron('searchApi.sessions', '* * * * *', async () => {
      await keepJusbrSessionAlive();
      await keepCourtSessionsAlive();
    });
    jobs.cron('searchApi.captcha.balance', '0 */6 * * *', () => checkCaptchaBalance());
    jobs.cron('searchApi.dailyList', '35 * * * *', () => this.readDailyList());
    jobs.cron('searchApi.probes', '0 4 * * 1', () => this.probeCourts());
    jobs.cron('searchApi.probes.retry', '0 11,15 * * 1-5', () => this.retryDownCourts());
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
    const sources = await Promise.all((['JUSBR', 'DJEN', 'CNJ_DAILY_LIST'] as const).map(async kind => {
      const [state, heartbeat] = await Promise.all([getIntegration(kind), this.prisma.admin.serviceHeartbeat.findUnique({ where: { service: kind } })]);
      return { name: kind === 'CNJ_DAILY_LIST' ? 'Lista diária CNJ' : kind, enabled: state.enabled, status: !state.enabled ? 'Desativado' : heartbeat?.ok ? 'Funcionando' : heartbeat ? 'Precisa de atenção' : 'Não verificado', lastSeenAt: heartbeat?.lastSeenAt ?? null };
    }));
    return { summary: overview.summary, courts: overview.courts.map(c => ({ name: c.label, status: c.status, message: c.message })), sources };
  }

  overview(period: StatsPeriod) {
    return courts.publicCourtsOverview(period);
  }
  /** Visão geral: uma linha por integração, com o estado em três cores e as contagens do período. */
  board(period: StatsPeriod) {
    return statusBoard(period);
  }
  /** Saídas alternativas dos tribunais (VMs da AWS): saúde, reservas automáticas e hosts. */
  egress() {
    return egressStatus();
  }
  /** Página pública de status: só nome e estado (sem contagens nem mensagens). */
  publicStatus() {
    return publicStatusBoard();
  }
  /** Cobertura pública dos tribunais (página do site): sigla, UFs, instâncias, sistemas e forma de coleta. */
  publicCoverage() {
    return publicCoverage();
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
  trts(period: StatsPeriod) {
    return courts.trtOverview(period);
  }
  async saveTrts(input: unknown) {
    const user = await this.prisma.admin.user.findUniqueOrThrow({
      where: { id: Ctx.userId() },
      select: { email: true },
    });
    const result = await courts.saveTrtSettings(input, user);
    await this.log('trts.update', 'PJE_JT', input);
    return result;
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
    const account2 = jusbrAccount2Config(state.config);
    if (account2) config.account2 = { ...account2, cpf: undefined };
    const maskCpf = (value: unknown) =>
      value ? String(value).replace(/^(\d{3})\d+(\d{2})$/, '$1.•••.•••-$2') : null;
    return {
      kind,
      enabled: state.enabled,
      config,
      configured:
        kind === 'JUSBR' ? !!readJusbrConfig(state).account : true,
      configured2: kind === 'JUSBR' ? !!readJusbrConfig(state).accounts[1] : false,
      identity2: account2?.authMethod === 'PASSWORD' ? maskCpf(account2.cpf) : null,
      secrets: Object.fromEntries(
        Object.entries(state.secrets).map(([k, v]) => [
          k,
          { configured: !!v, masked: null },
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
      const certificate = readCertificateField(input.certificate, input.certificatePassword, 'certificate');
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
      const config: Record<string, unknown> = Object.fromEntries(
        ['dailyQuotaOffice', 'dailyQuotaGlobal', 'weeklyOabRerun', 'pace', 'sessionLanes']
          .filter((k) => input[k as keyof SearchApiSourceUpdate] !== undefined)
          .map((k) => [k, input[k as keyof SearchApiSourceUpdate]]),
      );
      Object.assign(config, {
        authMethod,
        ...(input.cpf ? { cpf: input.cpf } : {}),
        ...(certificate ? { certificate: certificate.info } : {}),
      });
      const secrets: Record<string, string | undefined> = {
        password: input.password,
        totpSecret: input.totpSecret,
        ...(certificate ? { certificateKey: certificate.privateKey, certificateChain: certificate.certChain } : {}),
      };
      // Conexão 2: as mesmas opções da 1, em `config.account2` e nos segredos com sufixo `2`. Só entra
      // quando já existe ou quando chega algum dado dela (o modo de entrada sozinho não cria a conexão).
      const removeSecrets: string[] = [];
      const previous2 = jusbrAccount2Config(current.config);
      const sent2 = Boolean(input.cpf2 || input.password2 || input.totpSecret2 || input.certificate2);
      if (input.removeAccount2) {
        config.account2 = null;
        removeSecrets.push('password2', 'totpSecret2', 'certificateKey2', 'certificateChain2');
      } else if (previous2 || sent2) {
        const method2 = input.authMethod2 ?? (previous2?.authMethod === 'CERTIFICATE' ? 'CERTIFICATE' : 'PASSWORD');
        const certificate2 = readCertificateField(input.certificate2, input.certificatePassword2, 'certificate2');
        if (
          method2 === 'PASSWORD' &&
          (!(input.cpf2 || previous2?.cpf) ||
            !(input.password2 || current.secrets.password2) ||
            !(input.totpSecret2 || current.secrets.totpSecret2))
        )
          throw Errors.rule('JUSBR_ACCOUNT2_REQUIRED', 'Informe CPF, senha e chave TOTP da conexão 2.');
        if (method2 === 'CERTIFICATE' && !certificate2 && !current.secrets.certificateKey2)
          throw Errors.field('certificate2', 'Escolha um certificado A1 para a conexão 2.');
        config.account2 = {
          ...(previous2 ?? {}),
          authMethod: method2,
          ...(input.cpf2 ? { cpf: input.cpf2 } : {}),
          ...(certificate2 ? { certificate: certificate2.info } : {}),
        };
        Object.assign(secrets, {
          password2: input.password2,
          totpSecret2: input.totpSecret2,
          ...(certificate2
            ? { certificateKey2: certificate2.privateKey, certificateChain2: certificate2.certChain }
            : {}),
        });
      }
      // As duas conexões precisam ser de titulares diferentes: duas sessões da mesma conta, cada
      // uma com o próprio login, derrubariam uma à outra.
      const merged = { ...current.secrets };
      for (const [k, v] of Object.entries(secrets)) if (v?.trim()) merged[k] = v.trim();
      for (const k of removeSecrets) delete merged[k];
      const planned = readJusbrConfig({ ...current, config: { ...current.config, ...config }, secrets: merged });
      const [first, second] = planned.accounts;
      if (first && second && accountHolder(first) && accountHolder(first) === accountHolder(second))
        throw Errors.field(
          second.method === 'PASSWORD' ? 'cpf2' : 'certificate2',
          'A conexão 2 precisa ser de outro titular (a mesma conta nas duas derruba as sessões).',
        );
      await saveIntegration(kind, {
        enabled: input.enabled,
        config,
        secrets,
        removeSecrets,
        credentialKeys: [
          'authMethod', 'cpf', 'password', 'totpSecret', 'certificateKey', 'certificateChain',
          'account2', 'password2', 'totpSecret2', 'certificateKey2', 'certificateChain2',
        ],
      });
      const before = readJusbrConfig(current).accounts;
      const after = readJusbrConfig(await getIntegration(kind)).accounts;
      for (const [index, account] of after.entries()) {
        const fingerprint = account?.fingerprint;
        if (fingerprint !== before[index]?.fingerprint) await clearJusbrSession(index);
        else if (fingerprint) await clearJusbrRefusal(fingerprint, index);
      }
    } else {
      await saveIntegration(kind, {
        enabled: input.enabled,
        config: kind === 'CNJ_DAILY_LIST' && input.extraHosts ? { extraHosts: input.extraHosts } : {},
      });
    }
    await this.log('source.update', kind, { changed: true, enabled: input.enabled });
    return this.source(kind);
  }
  async testSource(kind: SearchApiSource) {
    await this.sensitive();
    const r =
      kind === 'JUSBR' ? await testJusbr() : kind === 'DJEN' ? await testDjen() : await testDailyList();
    await recordIntegrationTest(kind, r.ok, r.message);
    await this.log('source.test', kind, r);
    return r;
  }
  async removeSource(kind: SearchApiSource) {
    if (kind !== 'JUSBR') throw Errors.rule('NO_CREDENTIALS', 'Esta fonte não possui credenciais.');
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
  /**
   * Os tribunais em vermelho são testados de novo em horário comercial: de madrugada, muitos estão em manutenção, e a
   * falha ficava no painel até a semana seguinte. Conta recusada fica de fora: repetir a senha poderia bloqueá-la.
   */
  async retryDownCourts() {
    const down: PublicCourt[] = [];
    for (const court of await downCourts()) {
      const account = isAccountCourt(court) ? await courtAccountView(court) : null;
      if (!account?.useAccount || !account.refused) down.push(court);
    }
    return this.probeCourts(down);
  }
  async probeCourts(selected: readonly PublicCourt[] = PUBLIC_COURTS) {
    let tested = 0;
    const day = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    for (const court of selected) {
      if (!(await getIntegration(PUBLIC_COURT_DEFS[court].integration)).enabled) continue;
      const result = await courts.testPublicCourt(court).catch((error) => {
        logServerFailure(`publicCourts:probe/${court}`, error);
        return null;
      });
      if (!result) continue;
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

/** Dados públicos salvos da conexão 2 do JUS.BR (`config.account2`), ou `null` sem ela. */
function jusbrAccount2Config(config: Record<string, unknown>): Record<string, unknown> | null {
  const value = config.account2;
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Lê o .pfx enviado num campo do painel (`certificate` ou `certificate2`), ou `null` sem arquivo. */
function readCertificateField(
  file: string | undefined,
  password: string | undefined,
  field: 'certificate' | 'certificate2',
): ReturnType<typeof readPfx> | null {
  if (!file) return null;
  try {
    return readPfx(file, password ?? '');
  } catch (error) {
    if (error instanceof CertificateFileError)
      throw Errors.field(error.field === 'certificatePassword' ? `${error.field}${field.slice(11)}` : field, error.message);
    throw error;
  }
}
