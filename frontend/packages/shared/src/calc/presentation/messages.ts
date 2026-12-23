// presentation/messages.ts (adaptado ao Orvya: textos de diálogo, botões e LIST_TEXT)
import { plusDays } from '../engine/local-date';
import type { CalculationWarning, IndexCode, InterestRule, RateRef, SeriesCode } from '../engine/types';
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
      return 'Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês (início nos dias 29 a 31 conta do dia 1º do mês seguinte)';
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

/** Texto exato de cada aviso. */
export function warningMessage(w: CalculationWarning): string {
  switch (w.code) {
    case 'ROW_WITHOUT_DATE_IGNORED':
      return `Parcela ${w.seq} tem valor, mas não tem data, e foi ignorada.`;
    case 'INTEREST_FROM_AFTER_UPDATE':
      return `Parcela ${w.seq}: os juros começam na data de atualização ou depois dela e ficaram zerados.`;
    case 'FUTURE_ITEMS':
      return 'Há parcelas com vencimento posterior à data de atualização (marcadas com *).';
    case 'SELIC_WITH_CORRECTION':
      return 'A SELIC já inclui atualização monetária; verifique se a correção pelo índice deve ser mantida.';
  }
}

/** Posições das parcelas, com três ou mais seguidas em intervalo: "1 a 4 e 8". */
function seqList(seqs: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < seqs.length; i++) {
    let end = i;
    while (seqs[end + 1] === seqs[end] + 1) end++;
    if (end - i >= 2) {
      parts.push(`${seqs[i]} a ${seqs[end]}`);
      i = end;
    } else parts.push(`${seqs[i]}`);
  }
  const last = parts.pop() ?? '';
  return parts.length ? `${parts.join(', ')} e ${last}` : last;
}

/**
 * Avisos para quem confere o resultado, com as parcelas do mesmo aviso juntas. FUTURE_ITEMS fica de fora: a planilha já o
 * explica em `futureNote`.
 */
export function warningNotes(warnings: CalculationWarning[]): string[] {
  const codes = [...new Set(warnings.map((w) => w.code))].filter((code) => code !== 'FUTURE_ITEMS');
  return codes.map((code) => {
    const group = warnings.filter((w) => w.code === code);
    if (group.length === 1) return warningMessage(group[0]);
    const items = `Parcelas ${seqList(group.map((w) => w.seq ?? 0))}`;
    return code === 'ROW_WITHOUT_DATE_IGNORED'
      ? `${items} têm valor, mas não têm data, e foram ignoradas.`
      : `${items}: os juros começam na data de atualização ou depois dela e ficaram zerados.`;
  });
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
  /** `symbol` é a moeda dos valores corrigidos. */
  oldCurrencyNote: (symbol: string) =>
    'Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos ' +
    (symbol === 'R$' ? 'já estão convertidos para real.' : `estão em ${symbol}, sem conversão para real.`),
  currencyHelp:
    'Informe o valor na moeda vigente na data da parcela, sem converter nem cortar zeros; ' +
    'a conversão para a moeda da data de atualização é automática.',
  indexHelp:
    'Sem índice convencionado ou fixado na decisão, o art. 389, parágrafo único, do Código Civil prevê o IPCA (IBGE). ' +
    'A Taxa Legal (CC, art. 406) desconta da SELIC a variação do IPCA-15 (Res. CMN 5.171/2024).',
} as const;
