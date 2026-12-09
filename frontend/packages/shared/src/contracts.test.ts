import { describe, expect, it } from 'vitest';
import {
  activityListQuery,
  billListQuery,
  contactSchema,
  documentFileFieldsSchema,
  documentLinkSchema,
  documentUpdateSchema,
  activityUpdateSchema,
  entryListQuery,
  isoDate,
  isValidISODate,
  planUpdateSchema,
  publicationImportItem,
  workspaceStatisticsSchema,
  workspaceSummarySchema,
} from './index';

describe('contratos de datas', () => {
  it.each([
    '2026-02-29',
    '2026-02-30',
    '2026-04-31',
    '2026-13-01',
    '2026-00-01',
    '0000-01-01',
    '2026-01-00',
    '2026-1-01',
    'inválida',
  ])('rejeita %s sem normalizar o calendário', (date) => {
    expect(isValidISODate(date)).toBe(false);
    expect(isoDate.safeParse(date).success).toBe(false);
    expect(contactSchema.safeParse({ name: 'Contato', birthDate: date }).success).toBe(false);
    expect(entryListQuery.safeParse({ from: date }).success).toBe(false);
  });

  it.each(['2024-02-29', '2026-02-28', '2000-02-29', '0001-01-01', '2026-12-31'])('aceita %s', (date) => {
    expect(isoDate.parse(date)).toBe(date);
  });

  it('valida intervalos, meses e datas de importação', () => {
    expect(activityListQuery.safeParse({ from: 'não-é-data' }).success).toBe(false);
    expect(activityListQuery.safeParse({ from: '2026-10-27', to: '2026-10-28T23:59:59-03:00' }).success).toBe(
      true,
    );
    expect(billListQuery.safeParse({ month: '2026-99' }).success).toBe(false);
    expect(billListQuery.safeParse({ month: '2026-10' }).success).toBe(true);
    for (const publishedAt of ['31/02/2026', '2026-10-27lixo'])
      expect(
        publicationImportItem.safeParse({ publishedAt, content: 'Conteúdo de publicação' }).success,
      ).toBe(false);
    expect(
      publicationImportItem.safeParse({ publishedAt: '27/10/2026', content: 'Conteúdo de publicação' })
        .success,
    ).toBe(true);
  });
});

describe('contratos de documentos', () => {
  it.each([
    'javascript:alert(1)',
    'data:text/html,oi',
    'ftp://example.com/a',
    'https://user:pass@example.com',
    'https://',
  ])('rejeita link inseguro ou inválido: %s', (url) => {
    expect(documentLinkSchema.safeParse({ description: 'Link', url }).success).toBe(false);
    expect(documentUpdateSchema.safeParse({ url }).success).toBe(false);
  });

  it('normaliza links e preserva atualizações parciais', () => {
    expect(documentLinkSchema.parse({ description: 'Link', url: 'example.com/doc' }).url).toBe(
      'https://example.com/doc',
    );
    expect(documentUpdateSchema.parse({ url: 'example.com/doc' }).url).toBe('https://example.com/doc');
    expect(documentUpdateSchema.parse({ description: 'Novo título' }).matterId).toBeUndefined();
    expect(documentUpdateSchema.parse({ matterId: '' }).matterId).toBeNull();
  });
});

describe('atualizações parciais', () => {
  it('não aplica defaults de criação nos campos ausentes', () => {
    const activity = activityUpdateSchema.parse({ title: 'Novo título' });
    expect(activity.title).toBe('Novo título');
    expect(activity.priority).toBeUndefined();
    expect(activity.allDay).toBeUndefined();
    const plan = planUpdateSchema.parse({ name: 'Novo nome' });
    expect(plan.isActive).toBeUndefined();
    expect(plan.trialDays).toBeUndefined();
    expect(plan.maxUsers).toBeUndefined();
  });
});

describe('contratos dos resumos da área de trabalho', () => {
  it('distingue totais ocultos de totais zerados e exige serialização monetária textual', () => {
    const base = {
      activeConsultations: 0,
      honorariesToBill: null,
      expensesToBill: null,
      documents30d: 0,
      movements30d: 0,
      updatedAt: '2026-11-03T00:00:00Z',
    };
    expect(workspaceStatisticsSchema.safeParse(base).success).toBe(true);
    expect(
      workspaceStatisticsSchema.safeParse({ ...base, honorariesToBill: '123.45', expensesToBill: '0' })
        .success,
    ).toBe(true);
    expect(workspaceStatisticsSchema.safeParse({ ...base, honorariesToBill: 123.45 }).success).toBe(false);
    expect(workspaceStatisticsSchema.safeParse({ ...base, updatedAt: 'inválida' }).success).toBe(false);
  });
  it('recusa métricas incompletas ou contadores negativos', () => {
    const base = {
      commitments: { today: 0, overdue: 0, next7Days: 0 },
      matters: { newMovementsToday: 0, withoutMovements30dActive: 0, withoutMovements60dActive: 0 },
    };
    expect(workspaceSummarySchema.safeParse(base).success).toBe(true);
    expect(workspaceSummarySchema.safeParse({ ...base, matters: {} }).success).toBe(false);
    expect(
      workspaceSummarySchema.safeParse({ ...base, commitments: { ...base.commitments, today: -1 } }).success,
    ).toBe(false);
  });
});
