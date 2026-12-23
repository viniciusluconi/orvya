import { AlertsService, type NotifyInput } from '../alerts/alerts.service';
import type { CanceledPublication } from '../publications/publication.provider';
import { cleanHtml } from '../../core/sanitize';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma.service';
import { JobsService } from '../../core/jobs.service';
import { AuditService } from '../../core/audit.service';
import { CryptoService } from '../../core/crypto.service';
import { Ctx } from '../../core/context';
import { DjenPublicationProvider } from './djen.provider';
import { DjenError } from './engine/server/cnj/djen';
import { withOperationLease } from './engine/server/operationLease';
import { AppError, Errors } from '../../core/errors';
import { linkPublicationsToMatters } from '../publications/publications.service';

/**
 * Releitura dos últimos dias a cada rodada: o DJEN continua disponibilizando comunicações com data
 * de dias já consultados (em 29/10/2026, a OAB pesquisada tinha 208 no DJEN e 107 gravadas). Antes,
 * a consulta começava no dia da última rodada e essas comunicações nunca entravam. As repetidas
 * são descartadas pelo id (`skipDuplicates`), sem alerta.
 */
const RECAPTURE_DAYS = 7;

/**
 * Pausa pedida pelo DJEN (429) ou aberta por falhas seguidas: a rodada espera e segue de onde estava, desde que a espera
 * termine neste prazo, contado do início dela (o Laravel aguarda a rodada por 30 minutos). Antes, as pesquisas seguintes
 * falhavam em segundos e só voltavam na outra rodada, duas horas depois.
 */
const MAX_PAUSE_MS = 15 * 60_000;

function pauseOf(error: unknown): number | null {
  return error instanceof DjenError && (error.code === 'PAUSED' || error.code === 'CIRCUIT_OPEN') ? error.retryAfterMs : null;
}

/**
 * Início do período lido no DJEN. A primeira leitura começa em `activeFrom`: 48 horas no futuro para os nomes cadastrados
 * à mão (a pesquisa só entra na rodada depois disso) e 15 dias no passado para a OAB das boas-vindas, que assim traz as
 * publicações recentes logo na primeira rodada. Depois, relê os últimos RECAPTURE_DAYS dias, nunca antes de `activeFrom`.
 *
 * Trocar os termos empurra `activeFrom` para 48 horas à frente numa pesquisa que já lia: a primeira leitura depois dessa
 * carência retoma de onde parou. Antes, começava em `activeFrom`, e o que saiu no DJEN no intervalo nunca era lido.
 */
export function captureSince(search: { lastSyncAt: Date | null; activeFrom: Date }): Date {
  if (!search.lastSyncAt) return search.activeFrom;
  const lookback = new Date(search.lastSyncAt.getTime() - RECAPTURE_DAYS * 86_400_000);
  if (search.lastSyncAt < search.activeFrom) return lookback;
  return lookback > search.activeFrom ? lookback : search.activeFrom;
}

/**
 * Comunicação que o DJEN devolveu sem identificador ou data: não há como gravá-la, e quem recebe as publicações precisa
 * conferi-la na fonte. Ela volta em toda releitura do período; a chave do conteúdo faz o aviso sair uma vez só.
 */
function unreadableNotice(search: { id: string; tenantId: string; name: string }, keys: string[], hash: (value: string) => string): NotifyInput {
  const one = keys.length === 1;
  return {
    tenantId: search.tenantId,
    category: 'PUBLICATION',
    prefKey: 'publications',
    important: true,
    email: true,
    title: one ? '1 comunicação do DJEN não pôde ser lida' : `${keys.length} comunicações do DJEN não puderam ser lidas`,
    body: `${one ? 'Ela chegou' : 'Elas chegaram'} sem identificador ou data e não ${one ? 'entrou' : 'entraram'} em Publicações. Consulte “${search.name}” em comunica.pje.jus.br para não perder um prazo.`,
    link: '/app/publications',
    dedupeKey: `djen-unreadable:${search.id}:${hash([...keys].sort().join())}`,
  };
}

@Injectable()
export class PublicationCaptureService {
  private readonly log = new Logger('DjenCapture');
  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: DjenPublicationProvider,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly alerts: AlertsService,
    jobs: JobsService,
  ) {
    jobs.cron('searchApi.publications', '0 */2 * * *', () => this.capture());
  }
  /**
   * `synced` e `failed` (ids das pesquisas) deixam o Laravel mostrar ao escritório a situação da última captura:
   * a falha não avança `lastSyncAt`, então o período é lido de novo na rodada seguinte, sem perder publicações.
   * Pesquisa ocupada por outra captura (`BUSY`), desativada no meio ou de escritório inativo não entra em nenhuma das listas.
   *
   * Aviso: cada publicação entra na fila (`alertPending`) com quem deve saber dela, no mesmo commit da gravação, e o Laravel
   * o entrega a partir do banco, com o total por pessoa. Assim ele não depende de a rodada inteira terminar, e a primeira
   * leitura de uma pesquisa avisa como as demais.
   */
  async capture() {
    // As lidas há mais tempo primeiro: com a ordem fixa, a rodada que para no meio deixava sempre as mesmas para trás.
    const searches = await this.prisma.admin.publicationSearch.findMany({
      where: { isActive: true, activeFrom: { lte: new Date() } },
      orderBy: [{ lastSyncAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    });
    const pausesUntil = Date.now() + MAX_PAUSE_MS;
    let added = 0;
    const synced: string[] = [];
    const failed: string[] = [];
    for (let index = 0; index < searches.length; index++) {
      const search = searches[index];
      try {
        const outcome = await Ctx.runAsTenant(search.tenantId, () =>
          withOperationLease(
            `djen:${search.id}`,
            { maxMs: 20 * 60000, busy: () => Errors.rule('BUSY', 'Pesquisa em andamento.') },
            async (): Promise<number | null> => {
              const tenant = await this.prisma.admin.tenant.findUnique({
                where: { id: search.tenantId },
                select: { status: true, deletedAt: true, subscription: { select: { plan: { select: { features: true } } } } },
              });
              if (!tenant || tenant.deletedAt || !['ACTIVE', 'TRIAL'].includes(tenant.status)) return null;
              const features = tenant.subscription?.plan.features;
              if (features && typeof features === 'object' && !Array.isArray(features) && features.publications === false) return null;
              const startedAt = new Date();
              const unreadable: string[] = [];
              const canceled: CanceledPublication[] = [];
              const rows = await this.provider.fetchNew(search, captureSince(search), {
                onUnreadable: (keys) => void unreadable.push(...keys),
                onCanceled: (items) => void canceled.push(...items),
              });
              const publicationId = (p: { externalId?: string | null }) => `djen_${this.crypto.sha256(search.tenantId + ':' + p.externalId)}`;
              const result = await this.prisma.tx(async (tx) => {
                await tx.$queryRaw`SELECT "id" FROM "PublicationSearch" WHERE "id" = ${search.id} AND "tenantId" = ${search.tenantId} FOR UPDATE`;
                const current = await tx.publicationSearch.findFirst({
                  where: { id: search.id, tenantId: search.tenantId, isActive: true },
                });
                if (!current) return null;
                const count = await tx.publication.createMany({
                  data: rows.map((p) => ({
                    id: publicationId(p),
                    tenantId: search.tenantId,
                    searchId: search.id,
                    source: 'DJEN',
                    publishedAt: p.publishedAt,
                    journal: p.journal,
                    content: cleanHtml(p.content),
                    cnjNumber: p.cnjNumber,
                    communicationType: p.communicationType ?? null,
                    courtUnit: p.courtUnit ?? null,
                    sourceUrl: p.sourceUrl ?? null,
                    alertPending: true,
                    alertUserIds: current.recipientIds,
                    alertedUserIds: [],
                  })),
                  skipDuplicates: true,
                });
                // A que outra pesquisa já trouxe também interessa aos destinatários desta. Sem a lista (gravada antes da
                // fila de avisos), nenhuma das duas condições vale e ela fica como está.
                for (const userId of current.recipientIds)
                  await tx.publication.updateMany({
                    where: {
                      id: { in: rows.map(publicationId) },
                      tenantId: search.tenantId,
                      status: 'RECEIVED',
                      canceledAt: null,
                      NOT: { alertUserIds: { has: userId } },
                    },
                    data: { alertUserIds: { push: userId }, alertPending: true },
                  });
                // Cancelada depois de capturada: marcada e de volta à fila, para o Laravel avisar quem já sabia dela.
                for (const item of canceled)
                  await tx.publication.updateMany({
                    where: { id: publicationId(item), tenantId: search.tenantId, status: { not: 'EXCLUDED' }, canceledAt: null },
                    data: { canceledAt: item.canceledAt ?? startedAt, cancelReason: item.reason, alertPending: true },
                  });
                await tx.publicationSearch.updateMany({
                  where: { id: search.id, tenantId: search.tenantId, isActive: true },
                  data: { lastSyncAt: startedAt },
                });
                return { added: count.count, recipientIds: current.recipientIds };
              });
              if (!result) return null;
              // As publicações já estão gravadas e `lastSyncAt` avançou: uma falha no vínculo, no aviso ou na
              // auditoria não é falha do DJEN e não pode marcar a pesquisa com "Falha na captura".
              const settle = async (step: string, task: () => Promise<unknown>) => {
                try {
                  await task();
                } catch (error) {
                  this.log.warn({ searchId: search.id, step, error: error instanceof Error ? error.name : 'UnknownError' });
                }
              };
              if (result.added > 0) await settle('link', () => linkPublicationsToMatters(this.prisma, search.tenantId));
              if (unreadable.length && result.recipientIds.length)
                await settle('alert', () =>
                  this.alerts.notify(result.recipientIds, unreadableNotice(search, unreadable, (value) => this.crypto.sha256(value))),
                );
              await settle('audit', () =>
                this.audit.log({
                  action: 'searchApi.publications.capture',
                  entity: 'PublicationSearch',
                  entityId: search.id,
                  after: { added: result.added },
                }),
              );
              return result.added;
            },
          ),
        );
        if (outcome !== null) {
          added += outcome;
          synced.push(search.id);
        }
      } catch (error) {
        const pauseMs = pauseOf(error);
        if (pauseMs !== null && Date.now() + pauseMs <= pausesUntil) {
          await new Promise((resolve) => setTimeout(resolve, Math.max(1_000, pauseMs)));
          index--; // a mesma pesquisa, do começo
          continue;
        }
        if (!(error instanceof AppError && error.code === 'BUSY')) failed.push(search.id);
        this.log.warn({ searchId: search.id, error: error instanceof Error ? error.name : 'UnknownError' });
      }
    }
    return { searches: searches.length, added, synced, failed };
  }
}
