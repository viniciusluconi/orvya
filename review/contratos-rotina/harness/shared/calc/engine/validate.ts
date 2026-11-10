// engine/validate.ts
import { D } from './decimal';
import { isValidLocalDate, type LocalDate } from './local-date';
import { CalcError, ValidationFailed, type ErrorCode } from './errors';
import { DEFAULT_CUTOVER_12, DEFAULT_LEGAL_RATE_START } from './interest';
import {
  INDEX_CODES,
  INTEREST_KINDS,
  type Article523Mode,
  type AttorneyFee,
  type CalculationInput,
  type CalculationItemInput,
  type FreeField,
  type IndexCode,
  type InterestRule,
  type ItemKind,
  type Penalty,
} from './types';

export const MAX_ITEMS = 480;
const NUM = /^-?\d+(\.\d+)?$/; // decimal com ponto, sem separador de milhar
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '';

/**
 * Valida o corpo JSON recebido pela API e devolve um CalculationInput normalizado.
 * Lança ValidationFailed com TODOS os erros encontrados. `seq` das parcelas = posição (1..n).
 */
export function validateInput(raw: unknown): CalculationInput {
  const errors: CalcError[] = [];
  const fail = (code: ErrorCode, details: Obj = {}) => {
    errors.push(new CalcError(code, details));
  };
  const r = isObj(raw) ? raw : {};

  const text = (v: unknown, field: string, max: number, seq?: number): string => {
    if (isEmpty(v)) return '';
    if (typeof v !== 'string' || v.length > max) {
      fail('INVALID_FIELD', typeof v === 'string' ? { field, max, seq } : { field, seq });
      return '';
    }
    return v;
  };
  const flag = (v: unknown, field: string, dflt: boolean): boolean => {
    if (v === undefined) return dflt;
    if (typeof v !== 'boolean') {
      fail('INVALID_FIELD', { field });
      return dflt;
    }
    return v;
  };
  const choice = <T extends string>(
    v: unknown,
    field: string,
    allowed: readonly T[],
    dflt?: T,
    seq?: number,
  ): T => {
    if (v === undefined && dflt !== undefined) return dflt;
    if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
    fail('INVALID_FIELD', { field, seq });
    return allowed[0];
  };
  /** Número em texto (número JSON é recusado), até `dp` casas e 15 dígitos inteiros; faixa [min, max] opcional. */
  const num = (v: unknown, field: string, dp: number, min?: string, max?: string, seq?: number): string => {
    if (
      typeof v !== 'string' ||
      !NUM.test(v) ||
      (v.split('.')[1]?.length ?? 0) > dp ||
      v.replace('-', '').split('.')[0].length > 15
    ) {
      fail('INVALID_NUMBER', { field, seq });
      return '0';
    }
    const x = D(v);
    if ((min !== undefined && x.lt(min)) || (max !== undefined && x.gt(max))) {
      fail('OUT_OF_RANGE', { field, min, max, seq });
      return '0';
    }
    return v;
  };
  const date = (v: unknown, code: ErrorCode, seq?: number): LocalDate | null => {
    if (isEmpty(v)) return null;
    if (typeof v === 'string' && isValidLocalDate(v)) return v;
    fail(code, { seq, value: String(v) });
    return null;
  };

  const updateDate = date(r.updateDate, 'INVALID_UPDATE_DATE');
  if (updateDate === null && isEmpty(r.updateDate)) fail('INVALID_UPDATE_DATE', { value: '' });
  const description = text(r.description, 'description', 400);
  const index = choice<IndexCode>(r.index, 'index', INDEX_CODES);
  const deflate = flag(r.deflate, 'deflate', false);

  // Juros
  const ri = isObj(r.interest) ? r.interest : {};
  const kind = choice(ri.kind, 'interest.kind', INTEREST_KINDS, 'NONE');
  let interest: InterestRule = { kind: 'NONE' };
  if (kind === 'COUNTING') {
    const ratePct = num(ri.ratePct, 'interest.ratePct', 2, '0', '100');
    const period = choice(ri.period, 'interest.period', ['MONTH', 'YEAR', 'DAY'] as const, 'MONTH');
    const compound = flag(ri.compound, 'interest.compound', false);
    const proRata = flag(ri.proRata, 'interest.proRata', false);
    // taxa 0 = sem juros
    interest = D(ratePct).isZero() ? { kind: 'NONE' } : { kind, ratePct, period, compound, proRata };
  } else if (kind === 'LEGAL_RATE_12_6') {
    const opt = (v: unknown, field: string) => {
      if (isEmpty(v)) return undefined;
      if (typeof v === 'string' && isValidLocalDate(v)) return v;
      fail('INVALID_FIELD', { field });
      return undefined;
    };
    const cutover12Date = opt(ri.cutover12Date, 'interest.cutover12Date');
    const legalRateStartDate = opt(ri.legalRateStartDate, 'interest.legalRateStartDate');
    if ((cutover12Date ?? DEFAULT_CUTOVER_12) >= (legalRateStartDate ?? DEFAULT_LEGAL_RATE_START)) {
      fail('INVALID_FIELD', { field: 'interest.cutover12Date' }); // 12% precisa começar antes da Taxa Legal
    }
    interest = {
      kind,
      ...(cutover12Date ? { cutover12Date } : {}),
      ...(legalRateStartDate ? { legalRateStartDate } : {}),
    };
  } else {
    interest = { kind } as InterestRule;
  }

  // Multa, honorários, art. 523, campo livre
  const rp = isObj(r.penalty) ? r.penalty : {};
  const penalty: Penalty = {
    percent: isEmpty(rp.percent) ? '0' : num(rp.percent, 'penalty.percent', 2, '0', '100'),
    onInterest: flag(rp.onInterest, 'penalty.onInterest', false),
    onFutureInstallments: flag(rp.onFutureInstallments, 'penalty.onFutureInstallments', false),
  };
  const rf = isObj(r.attorneyFee) ? r.attorneyFee : {};
  const feeType = choice(rf.type, 'attorneyFee.type', ['PERCENT', 'FIXED'] as const, 'PERCENT');
  const attorneyFee: AttorneyFee = {
    type: feeType,
    value: isEmpty(rf.value)
      ? '0'
      : num(rf.value, 'attorneyFee.value', 2, '0', feeType === 'PERCENT' ? '100' : undefined),
    onPenalty: flag(rf.onPenalty, 'attorneyFee.onPenalty', true),
  };
  const article523 = choice<Article523Mode>(
    r.article523,
    'article523',
    ['NONE', 'FINE', 'FINE_AND_FEES'],
    'NONE',
  );
  let freeField: FreeField | null = null;
  if (isObj(r.freeField)) {
    const ffDescription = text(r.freeField.description, 'freeField.description', 100);
    const ffValue = isEmpty(r.freeField.value) ? '0' : num(r.freeField.value, 'freeField.value', 2);
    freeField = D(ffValue).isZero() ? null : { description: ffDescription, value: ffValue };
  } else if (r.freeField !== undefined && r.freeField !== null) {
    fail('INVALID_FIELD', { field: 'freeField' });
  }

  // Parcelas
  const items: CalculationItemInput[] = [];
  if (!Array.isArray(r.items)) fail('INVALID_FIELD', { field: 'items' });
  else if (r.items.length > MAX_ITEMS) fail('TOO_MANY_ITEMS', { max: MAX_ITEMS });
  else {
    r.items.forEach((rawItem, i) => {
      const it = isObj(rawItem) ? rawItem : {};
      const seq = i + 1;
      items.push({
        seq,
        date: date(it.date, 'INVALID_ITEM_DATE', seq),
        value: isEmpty(it.value) ? null : num(it.value, 'items.value', 2, undefined, undefined, seq),
        interestFrom: date(it.interestFrom, 'INVALID_INTEREST_FROM', seq),
        description: text(it.description, 'items.description', 50, seq),
        kind: choice<ItemKind>(it.kind, 'items.kind', ['DEBIT', 'COST'], 'DEBIT', seq),
      });
    });
    if (!items.some((it) => it.date) && !errors.some((e) => e.code === 'INVALID_ITEM_DATE')) fail('NO_ITEMS');
  }

  // remove chaves undefined dos detalhes (seq/min/max opcionais)
  for (const e of errors)
    for (const k of Object.keys(e.details)) if (e.details[k] === undefined) delete e.details[k];
  if (errors.length) throw new ValidationFailed(errors);
  return {
    description,
    updateDate: updateDate!,
    index,
    deflate,
    interest,
    penalty,
    attorneyFee,
    article523,
    freeField,
    items,
  };
}
