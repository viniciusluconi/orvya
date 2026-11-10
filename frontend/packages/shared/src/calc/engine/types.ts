// engine/types.ts
import type { LocalDate } from './local-date';

/** Número decimal em texto, com ponto e sem separador de milhar: "1234.56", "-300.00", "0.9968". */
export type DecimalString = string;

export type IndexCode =
  | 'IPCA'
  | 'IPCA_15'
  | 'IPCA_E'
  | 'INPC'
  | 'IGP_M'
  | 'IGP_DI'
  | 'IPA_DI'
  | 'IPC_DI'
  | 'IPC_FIPE'
  | 'IPC_IBGE'
  | 'CDI_MENSAL'
  | 'CDI_DIARIO'
  | 'NONE';
export const INDEX_CODES: readonly IndexCode[] = [
  'IPCA',
  'IPCA_15',
  'IPCA_E',
  'INPC',
  'IGP_M',
  'IGP_DI',
  'IPA_DI',
  'IPC_DI',
  'IPC_FIPE',
  'IPC_IBGE',
  'CDI_MENSAL',
  'CDI_DIARIO',
  'NONE',
];
export const MONTHLY_INDEXES: ReadonlySet<IndexCode> = new Set<IndexCode>([
  'IPCA',
  'IPCA_15',
  'IPCA_E',
  'INPC',
  'IGP_M',
  'IGP_DI',
  'IPA_DI',
  'IPC_DI',
  'IPC_FIPE',
  'IPC_IBGE',
  'CDI_MENSAL',
]);
export type RateSeriesCode = 'TAXA_LEGAL' | 'SELIC_DIARIA' | 'SELIC_META';
/** Toda série armazenada no banco (modelo MonetaryIndex, exceto NONE). */
export type SeriesCode = Exclude<IndexCode, 'NONE'> | RateSeriesCode;
/** Origem de taxa citada no erro RATE_NOT_AVAILABLE: séries de juros e regras sem série própria. */
export type RateRef = RateSeriesCode | 'POUPANCA' | 'JUROS_6_12';

export interface SeriesCoverage {
  firstDate: LocalDate;
  coveredThrough: LocalDate;
}

export type InterestRule =
  | { kind: 'NONE' }
  | {
      kind: 'COUNTING';
      ratePct: DecimalString;
      period: 'DAY' | 'MONTH' | 'YEAR';
      compound: boolean;
      proRata: boolean;
    }
  | { kind: 'LEGAL_RATE_TEMA1368' }
  // datas padrão: cutover12Date = 2003-02-12; legalRateStartDate = 2024-08-30
  | {
      kind: 'LEGAL_RATE_12_6';
      cutover12Date?: LocalDate;
      legalRateStartDate?: LocalDate;
    }
  | { kind: 'SAVINGS' }
  | { kind: 'SELIC_DAILY' };
export type InterestKind = InterestRule['kind'];
export const INTEREST_KINDS: readonly InterestKind[] = [
  'NONE',
  'COUNTING',
  'LEGAL_RATE_TEMA1368',
  'LEGAL_RATE_12_6',
  'SAVINGS',
  'SELIC_DAILY',
];

export interface Penalty {
  percent: DecimalString;
  onInterest: boolean;
  onFutureInstallments: boolean;
}
export interface AttorneyFee {
  type: 'PERCENT' | 'FIXED';
  value: DecimalString;
  onPenalty: boolean;
}
/** Entidade conceitual Article523Adjustment: percentuais fixos de 10%. */
export type Article523Mode = 'NONE' | 'FINE' | 'FINE_AND_FEES';
export interface FreeField {
  description: string;
  value: DecimalString;
}
export type ItemKind = 'DEBIT' | 'COST';

/** Entidade CalculationItem (entrada). */
export interface CalculationItemInput {
  seq: number; // posição na grade, 1..480 (definida pelo validador)
  date: LocalDate | null; // null = linha ignorada
  value: DecimalString | null; // null = 0; negativo = pagamento/abatimento
  interestFrom: LocalDate | null; // "juros a partir de"
  description: string; // até 50 caracteres
  kind: ItemKind;
}

/** Entidade Calculation (entrada). Penalty, AttorneyFee, Article523Mode e FreeField = CalculationAdjustment. */
export interface CalculationInput {
  description: string; // até 400 caracteres
  updateDate: LocalDate;
  index: IndexCode;
  deflate: boolean;
  interest: InterestRule;
  penalty: Penalty;
  attorneyFee: AttorneyFee;
  article523: Article523Mode;
  freeField: FreeField | null;
  items: CalculationItemInput[];
}

/** Entidade CalculationItemResult (parcelas de débito/pagamento). */
export interface CalculationItemResult {
  seq: number;
  date: LocalDate;
  description: string;
  value: DecimalString;
  isPayment: boolean;
  isFuture: boolean;
  correctionFactor: DecimalString;
  updatedValue: DecimalString; // F (exato), A (2 casas)
  competenceFrom: string | null;
  competenceTo: string | null; // 'YYYY-MM': janela de correção (memória de cálculo)
  interestFrom: LocalDate | null;
  interestTo: LocalDate | null; // período exibido: t0 a t1 (null = sem juros)
  interestDays: number;
  interestMonths: number;
  interestFactor: DecimalString;
  interest: DecimalString; // FJ (exato), J (2 casas)
  penalty: DecimalString;
  penaltyDisplay: DecimalString; // M exato / exibido
  total: DecimalString;
  totalDisplay: DecimalString; // T exato / exibido
}
/** Custas e despesas (kind = COST): apenas correção. */
export interface CalculationCostResult {
  seq: number;
  date: LocalDate;
  description: string;
  value: DecimalString;
  competenceFrom: string | null;
  competenceTo: string | null;
  correctionFactor: DecimalString;
  updatedValue: DecimalString;
}
export type WarningCode =
  'ROW_WITHOUT_DATE_IGNORED' | 'INTEREST_FROM_AFTER_UPDATE' | 'FUTURE_ITEMS' | 'SELIC_WITH_CORRECTION';
export interface CalculationWarning {
  code: WarningCode;
  seq?: number;
}

/** Entidade CalculationResult. */
export interface CalculationResult {
  engineVersion: string;
  updateDate: LocalDate;
  correctionBaseDate: LocalDate; // DF
  index: IndexCode;
  interestKind: InterestKind;
  seriesCoverage: Array<{ code: SeriesCode } & SeriesCoverage>; // séries usadas (rodapé da planilha)
  items: CalculationItemResult[];
  costs: CalculationCostResult[];
  columnTotals: {
    value: DecimalString;
    updatedValue: DecimalString;
    interest: DecimalString;
    penalty: DecimalString;
    penaltyDisplay: DecimalString;
    total: DecimalString;
    totalDisplay: DecimalString;
  };
  summary: {
    subtotal: DecimalString;
    subtotalDisplay: DecimalString; // S1
    attorneyFee: DecimalString; // H
    subtotalAfterFees: DecimalString;
    subtotalAfterFeesDisplay: DecimalString; // S2
    art523Fine: DecimalString;
    art523Fees: DecimalString; // M523, H523
    subtotalAfter523: DecimalString;
    subtotalAfter523Display: DecimalString; // S3
    costsTotal: DecimalString; // C
    freeField: FreeField | null; // L (null se zero)
    grandTotal: DecimalString;
    grandTotalDisplay: DecimalString; // TOTAL
  };
  warnings: CalculationWarning[];
}
