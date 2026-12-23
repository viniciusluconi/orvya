import { Injectable } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import type {
  CaptureHooks,
  PublicationProvider,
  PublicationSearchRef,
  RawPublication,
} from '../publications/publication.provider';
import { forEachCommunicationPage } from './engine/server/cnj/djen';
import { ufsOf } from './engine/server/admin/publicCoverage';
import { APP_TIMEZONE, isDateKey } from './engine/lib/dates';
import { SearchApiService } from './search-api.service';
import { PrismaService } from '../../core/prisma.service';
import { DJEN_QUERY_COURTS } from './engine/lib/publications';

@Injectable()
export class DjenPublicationProvider implements PublicationProvider {
  readonly name = 'DJEN';
  readonly automatic = true;
  constructor(
    _runtime: SearchApiService,
    private readonly prisma: PrismaService,
  ) {}
  async fetchNew(search: PublicationSearchRef, since: Date | null, hooks: CaptureHooks = {}): Promise<RawPublication[]> {
    const result: RawPublication[] = [];
    const normalize = (code: string) =>
      code === 'TJDF' ? 'TJDFT' : /^TRE[A-Z]{2}$/.test(code) ? code.replace('TRE', 'TRE-') : code;
    // Abrangência por estado: os tribunais dos estados escolhidos e os superiores (sem UF no cadastro), como o
    // cadastro da pesquisa informa ("Todas as opções incluem os tribunais superiores"). Os regionais (TRT e TRF) vêm do
    // mapa de atendimento: no catálogo, cada um está só no estado da sede e com outra sigla ("TRF-4").
    const regional = DJEN_QUERY_COURTS.filter((c) => /^TR[TF]\d/.test(c) && ufsOf(c).some((uf) => search.states.includes(uf)));
    const selected =
      search.scope !== 'ALL'
        ? (
            await this.prisma.admin.court.findMany({
              where: { OR: [{ uf: { in: search.states } }, { kind: 'SUPERIOR' }] },
              select: { code: true },
            })
          ).map((c) => c.code)
        : [];
    const courts = selected.length
      ? [...new Set([...selected.map(normalize).filter((c) => DJEN_QUERY_COURTS.includes(c)), ...regional])]
      : search.scope === 'ALL'
        ? [undefined]
        : [];
    if (!courts.length) return [];
    // Datas do DJEN são dias: gravadas às 12h de Brasília, para não mudarem de dia em nenhum fuso.
    const noon = (day: string) => new Date(day + 'T12:00:00-03:00');

    for (const court of courts)
      await forEachCommunicationPage(
        {
          ...(search.oabNumber && search.oabUf
            ? { numeroOab: search.oabNumber, ufOab: search.oabUf }
            : search.personKind === 'PJ'
              ? { nomeParte: search.name }
              : { nomeAdvogado: search.name }),
          ...(court ? { siglaTribunal: court } : {}),
          ...(since
            ? { dataDisponibilizacaoInicio: formatInTimeZone(since, APP_TIMEZONE, 'yyyy-MM-dd') }
            : {}),
          dataDisponibilizacaoFim: formatInTimeZone(new Date(), APP_TIMEZONE, 'yyyy-MM-dd'),
        },
        // Rotina do worker: espera as pausas do limitador. Os avisos vão para o card do DJEN; a
        // leitura que passa do teto falha no fim e o período é lido de novo na próxima rodada (sem
        // avançar `lastSyncAt`). Antes, qualquer aviso (inclusive o do teto) encerrava a captura.
        { priority: 'LOW', waitPause: true, includeUnnumbered: true, onUnreadable: hooks.onUnreadable },
        async (items) => {
          hooks.onCanceled?.(
            items
              .filter((p) => p.canceled)
              .map((p) => ({
                externalId: String(p.id),
                canceledAt: p.canceledAt && isDateKey(p.canceledAt.slice(0, 10)) ? noon(p.canceledAt.slice(0, 10)) : null,
                reason: p.cancelReason,
              })),
          );
          for (const p of items)
            if (p.active && !p.canceled)
              result.push({
                publishedAt: noon(p.availableAt),
                journal: p.court,
                content: p.text,
                cnjNumber: p.processNumber || null,
                communicationType: p.communicationType,
                courtUnit: p.organ || null,
                // O endereço vira link na tela: só uma página da internet.
                sourceUrl: p.link && /^https?:\/\//i.test(p.link) ? p.link : null,
                externalId: String(p.id),
              });
        },
      );
    return result;
  }
}
