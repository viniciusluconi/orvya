// presentation/messages.ts (adaptado ao Orvya: textos de diálogo, botões e LIST_TEXT)
import type { CalcError } from '../engine/errors';
import { compToYm, plusDays } from '../engine/local-date';
import type {
  CalculationWarning,
  IndexCode,
  InterestKind,
  InterestRule,
  RateRef,
  SeriesCode,
} from '../engine/types';
import { DEFAULT_CUTOVER_12, DEFAULT_LEGAL_RATE_START } from '../engine/interest';
import { formatDate, formatMonth, formatPct } from './format';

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

/** Rótulo de cada modalidade no formulário. */
export const INTEREST_FORM_LABELS: Record<Exclude<InterestKind, 'NONE'>, string> = {
  COUNTING: 'Juros de contagem',
  LEGAL_RATE_TEMA1368:
    'Taxa Legal (Lei 14.905/2024: SELIC − IPCA), aplicada também a períodos anteriores (STJ, Tema 1368)',
  LEGAL_RATE_12_6: 'Taxa Legal a partir de 30/08/2024; 12% a.a. de 12/02/2003 a 29/08/2024; 6% a.a. antes',
  SAVINGS: 'Juros da poupança (sem TR), capitalização mensal',
  SELIC_DAILY: 'SELIC diária, capitalização composta',
};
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

/** Rótulos dos campos citados em details.field (validação). */
export const FIELD_LABELS: Record<string, string> = {
  description: 'Descrição do cálculo',
  index: 'Índice de correção',
  deflate: 'Deflacionar',
  'interest.kind': 'Tipo de juros',
  'interest.ratePct': 'Taxa de juros (%)',
  'interest.period': 'Período da taxa',
  'interest.compound': 'Capitalização',
  'interest.proRata': 'Pró-rata',
  'interest.cutover12Date': 'Início dos juros de 12% a.a.',
  'interest.legalRateStartDate': 'Início da Taxa Legal',
  'penalty.percent': 'Multa (%)',
  'penalty.onInterest': 'Multa sobre os juros',
  'penalty.onFutureInstallments': 'Multa sobre parcelas a vencer',
  'attorneyFee.type': 'Tipo de honorários',
  'attorneyFee.value': 'Honorários',
  'attorneyFee.onPenalty': 'Honorários sobre a multa',
  article523: 'Art. 523, §1º, do CPC',
  freeField: 'Campo livre',
  'freeField.description': 'Campo livre – descrição',
  'freeField.value': 'Campo livre – valor',
  items: 'Parcelas',
  'items.value': 'Valor',
  'items.description': 'Descrição',
  'items.kind': 'Tipo',
};

const n = (v: unknown) => String(v).replace('.', ',');
const d = (v: unknown) => formatDate(String(v));

/** Texto exato de cada erro. */
export function errorMessage(e: CalcError): string {
  const x = e.details;
  const seq = x.seq !== undefined ? `Parcela ${x.seq}: ` : '';
  const field = FIELD_LABELS[String(x.field)] ?? String(x.field);
  const where = x.seq !== undefined ? `Parcela ${x.seq} – ${field}` : field; // erros de campo
  const index = x.index as IndexCode | undefined;
  const indexLabel = index ? INDEX_LABELS[index] : '';
  const cover = (v: unknown) => (index && isDailySeries(index) ? d(v) : formatMonth(String(v)));
  switch (e.code) {
    case 'INVALID_UPDATE_DATE':
      return 'Informe uma data de atualização válida (DD/MM/AAAA).';
    case 'INVALID_ITEM_DATE':
      return `Parcela ${x.seq}: data inválida (${x.value}).`;
    case 'INVALID_INTEREST_FROM':
      return `Parcela ${x.seq}: data de início dos juros inválida (${x.value}).`;
    case 'INVALID_NUMBER':
      return `${where}: valor numérico inválido.`;
    case 'OUT_OF_RANGE':
      return x.max !== undefined
        ? `${where}: informe um valor entre ${n(x.min)} e ${n(x.max)}.`
        : `${where}: informe um valor maior ou igual a ${n(x.min)}.`;
    case 'INVALID_FIELD':
      return x.max !== undefined
        ? `${where}: use no máximo ${x.max} caracteres.`
        : `${where}: valor inválido.`;
    case 'TOO_MANY_ITEMS':
      return 'O cálculo aceita no máximo 480 parcelas.';
    case 'NO_ITEMS':
      return 'Informe ao menos uma parcela com data.';
    case 'INDEX_NOT_AVAILABLE':
      return (
        `O índice ${indexLabel} está publicado até ${cover(x.coveredThrough)}. ` +
        `Use data de atualização até ${d(x.maxUpdateDate)}.`
      );
    case 'ITEM_BEFORE_INDEX_START':
      return index === 'NONE'
        ? `${seq}a opção "Sem correção" aceita somente parcelas a partir de ${d(x.firstDate)}.`
        : `${seq}o índice ${indexLabel} só está disponível a partir de ${cover(x.firstDate)}.`;
    case 'INDEX_GAP': {
      const month = formatMonth(compToYm(Number(x.competence)));
      return `A série ${indexLabel} está incompleta em ${month}. Avise o administrador.`;
    }
    case 'RATE_NOT_AVAILABLE': {
      const rate = RATE_LABELS[x.series as RateRef];
      if (x.firstDate !== undefined)
        return `${seq}a taxa de juros (${rate}) só está disponível a partir de ${d(x.firstDate)}.`;
      const text =
        `taxa de juros (${rate}) indisponível em ${d(x.date)}.` +
        (x.maxUpdateDate !== undefined ? ` Use data de atualização até ${d(x.maxUpdateDate)}.` : '');
      return seq ? `${seq}${text}` : `T${text.slice(1)}`;
    }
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

/** Rótulos fixos de formulário, grade, planilha e impressão. */
export const FORM_TEXT = {
  pageTitle: 'Cálculo de débitos judiciais',
  sections: {
    data: 'Dados do cálculo',
    interest: 'Juros moratórios',
    adjustments: 'Multa, honorários e art. 523 do CPC',
    items: 'Parcelas',
  },
  description: 'Descrição',
  matter: 'Processo',
  person: 'Pessoa',
  updateDate: 'Data da correção',
  index: 'Índice',
  indexGroups: {
    prices: 'Índices de preços',
    market: 'Mercado financeiro',
    none: 'Sem correção',
  },
  indexOption: (label: string, from: string, to: string) => `${label} — ${from} a ${to}`,
  deflate: 'Deflacionar',
  deflateHelp: 'Aplicar fator menor que 1 quando a inflação acumulada for negativa.',
  interestFamily: { counting: 'Juros de contagem', special: 'Juros especiais' },
  rate: 'Taxa (%)',
  ratePeriods: { MONTH: 'Mensal', YEAR: 'Anual', DAY: 'Diário' },
  proRata: 'Pró-rata',
  capitalization: {
    simple: 'Capitalização simples',
    compound: 'Capitalização composta',
  },
  penalty: 'Multa (%)',
  penaltyOnInterest: 'Incidir sobre os juros',
  penaltyOnFuture: 'Incidir sobre parcelas a vencer',
  fees: 'Honorários',
  feeTypes: { PERCENT: 'Percentual (%)', FIXED: 'Valor fixo (R$)' },
  feesOnPenalty: 'Incidir sobre a multa',
  art523: 'Art. 523, §1º, do CPC',
  art523Options: {
    FINE_AND_FEES: 'Multa 10% + honorários 10%',
    FINE: 'Somente multa 10%',
    NONE: 'Não aplicar',
  },
  art523Help: 'Sobre parcelas + honorários; não incide sobre custas.',
  generator: {
    title: 'Gerar parcelas',
    count: 'Quantidade',
    start: 'Data inicial',
    periods: {
      MONTHLY: 'Mensal',
      WEEKLY: 'Semanal',
      DAILY: 'Diário',
      YEARLY: 'Anual',
    },
    button: 'Gerar',
  },
  gridColumns: ['Nº', 'Data', 'Valor (1)', 'Juros a partir de (2)', 'Descrição', 'Tipo (3)', 'Ações'],
  itemKinds: { DEBIT: 'Débito / pagamento', COST: 'Custa / despesa' },
  addRow: 'Adicionar parcela', // com o ícone Plus
  rowCounter: (n: number) => `${n} de 480 parcelas`,
  gridNotes: [
    '(1) Valor negativo = pagamento ou abatimento: recebe correção e juros, mas não multa.',
    '(2) Preencha somente se os juros começarem em data diferente da data da parcela.',
    '(3) Custas e despesas recebem só correção monetária e aparecem no resumo.',
  ],
  rowActions: {
    up: 'Mover para cima',
    down: 'Mover para baixo',
    duplicate: 'Duplicar parcela',
    remove: 'Remover parcela',
  },
  formActions: {
    clear: 'Limpar formulário',
    save: 'Salvar',
    calculate: 'Calcular',
  },
  sheetActions: {
    back: 'Voltar e editar', // com o ícone ArrowLeft
    save: 'Salvar',
    duplicate: 'Duplicar',
    print: 'Imprimir',
    pdf: 'Exportar PDF',
    saveToDocuments: 'Salvar em Documentos',
    table: 'Tabela',
    vertical: 'Vertical',
  },
  printFooter: (page: number, pages: number, computedAt: string) =>
    `Página ${page} de ${pages} · Calculado em ${computedAt}`,
} as const;

/** Lista, vínculos, toasts e documento salvo no Orvya. */
export const LIST_TEXT = {
  title: 'Cálculos',
  newButton: 'Cálculo',
  searchPlaceholder: 'Buscar pela descrição',
  statusFilter: 'Situação',
  statuses: {
    DRAFT: 'Rascunho',
    COMPUTED: 'Calculado',
    STALE: 'Desatualizado',
  },
  // Orvya: opção "todas" do filtro e rótulos dos chips de filtro da lista
  statusAll: 'Todas',
  chips: { matter: 'Processo', person: 'Pessoa', status: 'Situação' },
  columns: [
    'Descrição',
    'Processo ou pessoa',
    'Atualizado até',
    'Total',
    'Situação',
    'Criado por',
    'Alterado em',
  ],
  noDescription: 'Cálculo sem descrição',
  countLabel: 'cálculos',
  emptyTitle: 'Nenhum cálculo salvo',
  emptyText: 'Atualize débitos judiciais com correção monetária, juros, multa e honorários.',
  rowActions: { duplicate: 'Duplicar', delete: 'Excluir' },
  deleteTitle: 'Excluir este cálculo?',
  deleteText: 'O cálculo e todos os resultados salvos serão apagados.',
  deleteConfirm: 'Excluir',
  matterLabel: 'Processo (opcional)',
  personLabel: 'Pessoa (opcional)',
  saveFirst: 'Salve o cálculo antes.',
  toasts: {
    saved: 'Cálculo salvo.',
    duplicated: 'Cálculo duplicado.',
    deleted: 'Cálculo excluído.',
    savedToDocuments: 'PDF salvo em Documentos.',
  },
  pdfFileName: 'Calculo de debitos',
  documentTitle: 'Cálculo de débitos judiciais',
  copySuffix: ' (cópia)',
} as const;
