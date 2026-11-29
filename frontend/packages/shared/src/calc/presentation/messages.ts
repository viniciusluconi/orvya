// presentation/messages.ts (adaptado ao Orvya: textos de diálogo, botões e LIST_TEXT)
import { plusDays } from '../engine/local-date';
import type {
  IndexCode,
  InterestRule,
  RateRef,
  SeriesCode,
} from '../engine/types';
import { DEFAULT_CUTOVER_12, DEFAULT_LEGAL_RATE_START } from '../engine/interest';
import { formatDate, formatPct } from './format';

/** Rótulos dos índices (seletor, cabeçalho da planilha e mensagens). */
export const INDEX_LABELS: Record<IndexCode, string> = {
  IPCA: 'IPCA (IBGE)',
  IPCA_15: 'IPCA-15 (IBGE)',
  IPCA_E: 'IPCA-E (IBGE)',
  INPC: 'INPC (IBGE)',
  IGP_M: 'IGP-M (FGV)',
  IGP_DI: 'IGP-DI (FGV)',
  IPA_DI: 'IPA-DI (FGV)',
  IPC_DI: 'IPC-DI / IPC-Brasil (FGV)',
  IPC_FIPE: 'IPC-FIPE (FIPE)',
  IPC_IBGE: 'IPC-IBGE (extinto)',
  CDI_MENSAL: 'CDI mensal (% a.m.)',
  CDI_DIARIO: 'CDI diário (% a.d.)',
  NONE: 'Sem correção',
};
/** Rótulos das origens de taxa usadas em RATE_NOT_AVAILABLE. */
export const RATE_LABELS: Record<RateRef, string> = {
  TAXA_LEGAL: 'Taxa Legal',
  SELIC_DIARIA: 'SELIC diária',
  SELIC_META: 'meta SELIC',
  POUPANCA: 'juros da poupança',
  JUROS_6_12: 'juros de 6% e 12% a.a.',
};
export const seriesLabel = (code: SeriesCode): string =>
  code === 'TAXA_LEGAL' || code === 'SELIC_DIARIA' || code === 'SELIC_META'
    ? RATE_LABELS[code]
    : INDEX_LABELS[code];
/** Séries exibidas por dia (as demais, por mês). */
export const isDailySeries = (code: string): boolean =>
  code === 'CDI_DIARIO' || code === 'SELIC_DIARIA' || code === 'SELIC_META';

const PERIOD = {
  MONTH: ['mês', 'm'],
  YEAR: ['ano', 'a'],
  DAY: ['dia', 'd'],
} as const;

/** Linha "Juros de mora" do cabeçalho da planilha. */
export function interestHeader(rule: InterestRule): string {
  switch (rule.kind) {
    case 'NONE':
      return 'Sem juros de mora';
    case 'COUNTING': {
      const regime = rule.compound ? 'compostos' : 'simples';
      const proRata = rule.proRata && rule.period !== 'DAY' ? ', pró-rata' : '';
      return `Juros de mora: ${regime} de ${formatPct(rule.ratePct)}% ao ${PERIOD[rule.period][0]}${proRata}`;
    }
    case 'LEGAL_RATE_TEMA1368':
      return 'Juros de mora: Taxa Legal (Lei 14.905/2024) com retroação do Tema 1368/STJ';
    case 'LEGAL_RATE_12_6': {
      const c12 = rule.cutover12Date ?? DEFAULT_CUTOVER_12;
      const tl0 = rule.legalRateStartDate ?? DEFAULT_LEGAL_RATE_START;
      const twelve = `12% a.a. de ${formatDate(c12)} a ${formatDate(plusDays(tl0, -1))}`;
      return `Juros de mora: Taxa Legal desde ${formatDate(tl0)}; ${twelve}; 6% a.a. antes`;
    }
    case 'SAVINGS':
      return 'Juros de mora: juros da poupança (sem TR)';
    case 'SELIC_DAILY':
      return 'Juros de mora: SELIC diária';
  }
}
/** Título da coluna de juros; null = coluna omitida. */
export function interestColumn(rule: InterestRule): string | null {
  switch (rule.kind) {
    case 'NONE':
      return null;
    case 'COUNTING':
      return `Juros (${formatPct(rule.ratePct)}% a.${PERIOD[rule.period][1]}.)`;
    case 'LEGAL_RATE_TEMA1368':
    case 'LEGAL_RATE_12_6':
      return 'Juros (Taxa Legal)';
    case 'SAVINGS':
      return 'Juros (poupança)';
    case 'SELIC_DAILY':
      return 'Juros (SELIC)';
  }
}


/** Mensagens de estado da interface. */
export const UI_TEXT = {
  errorsTitle: 'O cálculo não pode ser executado. Corrija os itens abaixo:',
  warningsTitle: 'Atenção',
  stale: 'Os índices foram revisados depois do último cálculo. Recalcule para atualizar os valores.',
  recalculate: 'Recalcular',
  calculating: 'Calculando…',
  networkError: 'Não foi possível calcular agora. Tente novamente.',
  leaveTitle: 'Sair sem salvar?',
  leaveText: 'As alterações feitas nesta tela não foram salvas.',
  keepEditing: 'Continuar editando',
  leaveConfirm: 'Sair sem salvar',
  cancel: 'Cancelar',
  clearTitle: 'Limpar todos os campos do formulário?',
  clearConfirm: 'Limpar',
  generatorRemove: (from: number, to: number) =>
    `As linhas ${from} a ${to} possuem dados e serão removidas. Continuar?`,
  futureNote: '(*) Parcela com vencimento posterior à data de atualização: sem correção e sem juros.',
  currencyHelp:
    'Informe o valor na moeda vigente na data da parcela, sem converter nem cortar zeros; ' +
    'a conversão para real é automática.',
  indexHelp:
    'Sem índice convencionado ou fixado na decisão, o art. 389 do Código Civil prevê o IPCA-15 (IBGE). ' +
    'A Taxa Legal (CC, art. 406) desconta da SELIC a variação do IPCA-15 (Res. CMN 5.171/2024).',
} as const;
