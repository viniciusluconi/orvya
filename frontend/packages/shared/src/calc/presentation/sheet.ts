// presentation/sheet.ts
import { currencySymbol } from '../engine/currency';
import { D } from '../engine/decimal';
import { comp, compToYm, plusDays, type LocalDate } from '../engine/local-date';
import type {
  CalculationInput,
  CalculationItemResult,
  CalculationResult,
  DecimalString,
} from '../engine/types';
import {
  formatBRL,
  formatDate,
  formatDateTimeBR,
  formatFactor,
  formatMoney,
  formatMonth,
  formatPct,
} from './format';
import {
  INDEX_LABELS,
  UI_TEXT,
  interestColumn,
  interestHeader,
  isDailySeries,
  seriesLabel,
  warningNotes,
} from './messages';

export type ColumnKey =
  | 'seq'
  | 'description'
  | 'date'
  | 'value'
  | 'updatedValue'
  | 'interest'
  | 'interestPeriod'
  | 'penalty'
  | 'total';
export type Sign = '' | '(+)' | '(−)';
export interface SheetColumn {
  key: ColumnKey;
  label: string;
  numeric: boolean;
}
export interface SheetRow {
  seq: number;
  isFuture: boolean;
  isPayment: boolean;
  cells: Partial<Record<ColumnKey, string>>;
  memo: string[]; // memória de cálculo (linha expansível), unir com ' · '
}
export interface SummaryLine {
  label: string;
  sign: Sign;
  value: string;
  emphasis: 'normal' | 'subtotal' | 'total';
}
export interface VerticalBlock {
  title: string;
  lines: Array<{ label: string; sign: Sign; value: string }>;
}
/** Modelo de exibição da planilha: usado pela tela (tabela e vertical), pela impressão e pelo PDF. */
export interface Sheet {
  title: string;
  description: string; // '' = linha omitida
  headerLines: string[];
  columns: SheetColumn[];
  rows: SheetRow[];
  totals: Partial<Record<ColumnKey, string>>;
  summary: SummaryLine[];
  vertical: VerticalBlock[];
  notes: string[];
}

/** Acréscimo no resumo: "(+)" com o valor; negativo: "(−)" com o valor absoluto. */
const signed = (x: DecimalString, symbol: string): { sign: Sign; value: string } =>
  D(x).isNeg() && !D(x).isZero()
    ? { sign: '(−)', value: formatBRL(D(x).abs().toFixed(), symbol) }
    : { sign: '(+)', value: formatBRL(x, symbol) };

const period = (from: LocalDate | null, to: LocalDate | null): string | null =>
  from && to ? `${formatDate(from)} a ${formatDate(to)}` : null;

export function buildSheet(input: CalculationInput, res: CalculationResult, computedAt: string): Sheet {
  const df = res.correctionBaseDate;
  const indexLabel = INDEX_LABELS[input.index];
  const pen = input.penalty;
  const hasPenalty = D(pen.percent).gt(0);
  const penaltyPct = formatPct(pen.percent);
  const interestCol = interestColumn(input.interest);
  const fee = input.attorneyFee;
  // Antes de 01/07/1994 o valor digitado está na moeda da época: sai com o símbolo dela e não entra na soma em reais.
  const isOld = (it: { date: LocalDate }) => currencySymbol(it.date) !== 'R$';
  const hasOld = [...res.items, ...res.costs].some(isOld);
  // O motor só converte até a moeda da data de atualização (R-007), que também pode ser anterior ao Real.
  const symbol = hasOld ? currencySymbol(df) : 'R$';
  const money = (x: DecimalString) => formatBRL(x, symbol);

  // Cabeçalho
  const until =
    input.index === 'NONE'
      ? ''
      : input.index === 'CDI_DIARIO'
        ? ` (correção monetária até ${formatDate(plusDays(df, -1))})`
        : ` (correção monetária até ${formatMonth(compToYm(comp(df) - 1))})`;
  const deflated = input.deflate && input.index !== 'NONE' ? ' (com deflação)' : '';
  const headerLines = [
    `Data de atualização: ${formatDate(res.updateDate)}${until}`,
    `Índice de correção: ${indexLabel}${deflated}`,
    interestHeader(input.interest),
  ];
  if (hasPenalty) {
    const onInterest = pen.onInterest ? ' e os juros' : '';
    const onFuture = pen.onFutureInstallments ? '; inclui parcelas a vencer' : '';
    headerLines.push(`Multa: ${penaltyPct}% sobre o valor corrigido${onInterest}${onFuture}`);
  }
  if (D(fee.value).gt(0)) {
    const base = !hasPenalty ? '' : fee.onPenalty ? ', incluindo a multa' : ', sem incidência sobre a multa';
    headerLines.push(
      fee.type === 'FIXED'
        ? `Honorários: valor fixo de ${money(fee.value)}`
        : `Honorários: ${formatPct(fee.value)}% sobre o subtotal${base}`,
    );
  }
  if (input.article523 !== 'NONE') {
    headerLines.push(
      input.article523 === 'FINE_AND_FEES'
        ? 'Art. 523, §1º, do CPC: multa de 10% e honorários de 10%'
        : 'Art. 523, §1º, do CPC: multa de 10%',
    );
  }

  // Tabela
  const columns: SheetColumn[] = [
    { key: 'seq', label: 'Nº', numeric: false },
    { key: 'description', label: 'Descrição', numeric: false },
    { key: 'date', label: 'Data', numeric: false },
    { key: 'value', label: 'Valor original', numeric: true },
    { key: 'updatedValue', label: 'Valor corrigido', numeric: true },
  ];
  if (interestCol) {
    columns.push({ key: 'interest', label: interestCol, numeric: true });
    columns.push({
      key: 'interestPeriod',
      label: 'Período dos juros',
      numeric: false,
    });
  }
  if (hasPenalty)
    columns.push({
      key: 'penalty',
      label: `Multa (${penaltyPct}%)`,
      numeric: true,
    });
  columns.push({ key: 'total', label: 'Total', numeric: true });

  const correctionMemo = (
    it: Pick<CalculationItemResult, 'date' | 'competenceFrom' | 'competenceTo' | 'correctionFactor'>,
  ) => {
    if (input.index === 'NONE') return 'Correção: sem correção monetária';
    if (!it.competenceFrom || !it.competenceTo)
      return 'Correção: sem variação até a data de atualização · fator 1';
    const factor = `fator ${formatFactor(it.correctionFactor)}`;
    if (input.index === 'CDI_DIARIO') {
      return `Correção: ${indexLabel} de ${formatDate(it.date)} a ${formatDate(plusDays(df, -1))} · ${factor}`;
    }
    const n = comp(`${it.competenceTo}-01`) - comp(`${it.competenceFrom}-01`) + 1;
    const window = `de ${formatMonth(it.competenceFrom)} a ${formatMonth(it.competenceTo)}`;
    return `Correção: ${indexLabel} ${window} (${n} competência${n > 1 ? 's' : ''}) · ${factor}`;
  };
  const interestMemo = (it: CalculationItemResult) =>
    it.interestFrom
      ? `Juros: ${it.interestDays} dias / ${it.interestMonths} meses · fator ${formatFactor(it.interestFactor)}`
      : 'Juros: não incidem';

  const original = (it: { date: LocalDate; value: DecimalString }) =>
    `${currencySymbol(it.date)} ${formatMoney(it.value)}`;
  const rows: SheetRow[] = res.items.map((it) => ({
    seq: it.seq,
    isFuture: it.isFuture,
    isPayment: it.isPayment,
    cells: {
      seq: `${it.isFuture ? '*' : ''}${it.seq}`,
      description: it.description,
      date: formatDate(it.date),
      value: isOld(it) ? original(it) : formatMoney(it.value),
      updatedValue: formatMoney(it.updatedValue),
      interest: formatMoney(it.interest),
      interestPeriod: period(it.interestFrom, it.interestTo) ?? '—',
      penalty: formatMoney(it.penaltyDisplay),
      total: formatMoney(it.totalDisplay),
    },
    memo: interestCol ? [correctionMemo(it), interestMemo(it)] : [correctionMemo(it)],
  }));
  const t = res.columnTotals;
  const totals = {
    description: 'TOTAIS',
    value: res.items.some(isOld) ? '—' : formatMoney(t.value),
    updatedValue: formatMoney(t.updatedValue),
    interest: formatMoney(t.interest),
    penalty: formatMoney(t.penaltyDisplay),
    total: formatMoney(t.totalDisplay),
  };

  // Resumo
  const s = res.summary;
  const summary: SummaryLine[] = [];
  const subtotal = (label: string, value: DecimalString) =>
    summary.push({
      label,
      sign: '',
      value: money(value),
      emphasis: 'subtotal',
    });
  const addition = (label: string, value: DecimalString) =>
    summary.push({ label, ...signed(value, symbol), emphasis: 'normal' });

  subtotal('Subtotal', s.subtotalDisplay);
  if (!D(s.attorneyFee).isZero()) {
    const noPenalty = hasPenalty && !fee.onPenalty ? ', sem incidência sobre a multa' : '';
    addition(
      fee.type === 'FIXED'
        ? 'Honorários advocatícios (valor fixo)'
        : `Honorários advocatícios (${formatPct(fee.value)}%${noPenalty})`,
      s.attorneyFee,
    );
    subtotal('Subtotal', s.subtotalAfterFeesDisplay);
  }
  if (input.article523 !== 'NONE') {
    addition('Multa do art. 523, §1º, do CPC (10%)', s.art523Fine);
    if (input.article523 === 'FINE_AND_FEES')
      addition('Honorários do art. 523, §1º, do CPC (10%)', s.art523Fees);
    subtotal('Subtotal', s.subtotalAfter523Display);
  }
  for (const c of res.costs) {
    addition(
      `${formatDate(c.date)} – ${c.description || 'Custa/despesa'} – valor original ${original(c)}`,
      c.updatedValue,
    );
  }
  if (res.costs.length) subtotal('Subtotal de custas e despesas', s.costsTotal);
  if (s.freeField) addition(s.freeField.description || 'Outros valores', s.freeField.value);
  summary.push({
    label: 'TOTAL GERAL',
    sign: '',
    value: money(s.grandTotalDisplay),
    emphasis: 'total',
  });

  // Layout vertical
  const vertical: VerticalBlock[] = res.items.map((it) => {
    const lines: VerticalBlock['lines'] = [
      {
        label: `Valor original em ${formatDate(it.date)}`,
        sign: '',
        value: original(it),
      },
      { label: 'Valor corrigido', sign: '', value: money(it.updatedValue) },
    ];
    if (interestCol) {
      const p = period(it.interestFrom, it.interestTo) ?? 'não incidem';
      lines.push({ label: `${interestCol} – ${p}`, ...signed(it.interest, symbol) });
    }
    if (hasPenalty)
      lines.push({
        label: `Multa de ${penaltyPct}%`,
        ...signed(it.penaltyDisplay, symbol),
      });
    lines.push({
      label: 'Total da parcela',
      sign: '',
      value: money(it.totalDisplay),
    });
    return {
      title: `${it.isFuture ? '*' : ''}${it.seq}${it.description ? ` – ${it.description}` : ''}`,
      lines,
    };
  });

  // Notas e rodapé
  const notes = warningNotes(res.warnings ?? []);
  if (res.items.some((it) => it.isFuture)) notes.push(UI_TEXT.futureNote);
  if (hasOld) notes.push(UI_TEXT.oldCurrencyNote(symbol));
  const series = res.seriesCoverage.map((c) => {
    const until = isDailySeries(c.code) ? formatDate(c.coveredThrough) : formatMonth(c.coveredThrough);
    return `${seriesLabel(c.code)} até ${until}`;
  });
  const indices = series.length ? ` Índices: ${series.join('; ')}.` : '';
  notes.push(`Calculado em ${formatDateTimeBR(computedAt)}.${indices}`);

  const title = 'PLANILHA DE DÉBITOS JUDICIAIS';
  return {
    title,
    description: input.description,
    headerLines,
    columns,
    rows,
    totals,
    summary,
    vertical,
    notes,
  };
}
