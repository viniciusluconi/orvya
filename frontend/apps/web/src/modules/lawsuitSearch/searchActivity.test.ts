import { describe, expect, it } from 'vitest';
import { searchActivity, type LawsuitSearch } from './api';

const NOW = Date.parse('2026-11-12T15:00:00Z');
const search = (patch: Partial<LawsuitSearch>): LawsuitSearch => ({
  id: Math.random().toString(36),
  mode: 'CNJ',
  status: 'FOUND',
  cnjNumber: null,
  cnjFormatted: null,
  oabNumber: null,
  oabUf: null,
  court: null,
  matterId: null,
  matterTitle: null,
  result: [],
  resultCount: 1,
  createdAt: '2026-11-12T14:00:00Z',
  finishedAt: '2026-11-12T14:01:00Z',
  ...patch,
});

describe('ponto de situação do Monitor de buscas', () => {
  it('pulsa em azul enquanto houver busca em andamento', () => {
    expect(
      searchActivity(
        [search({ status: 'FAILED' }), search({ status: 'QUEUED' as LawsuitSearch['status'] })],
        NOW,
      ),
    ).toBe('running');
  });

  it('verde, amarelo ou vermelho conforme as buscas concluídas nas últimas 24 horas', () => {
    expect(searchActivity([search({ status: 'FOUND' }), search({ status: 'LINKED' })], NOW)).toBe('found');
    expect(searchActivity([search({ status: 'FOUND' }), search({ status: 'FAILED' })], NOW)).toBe('partial');
    expect(searchActivity([search({ status: 'FAILED' })], NOW)).toBe('failed');
  });

  it('some sem buscas recentes, só com nenhum processo encontrado ou só com sincronizações de monitoramento', () => {
    expect(searchActivity([], NOW)).toBeNull();
    expect(
      searchActivity([search({ status: 'FAILED', finishedAt: '2026-11-10T10:00:00Z' })], NOW),
    ).toBeNull();
    expect(searchActivity([search({ status: 'NOT_FOUND' as LawsuitSearch['status'] })], NOW)).toBeNull();
    expect(searchActivity([search({ mode: 'LINK', status: 'FAILED' })], NOW)).toBeNull();
  });
});
