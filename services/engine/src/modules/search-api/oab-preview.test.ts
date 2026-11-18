import { describe, expect, it } from 'vitest';
import { oabPreview } from './oab-preview';

const item = (processNumber: string, active = true) => ({ processNumber, active });

describe('busca pública pela OAB', () => {
  it('conta as publicações ativas e os processos distintos de todas as páginas', async () => {
    const pages = [
      { count: 150, items: [...Array.from({ length: 99 }, (_, i) => item(`000000${i % 40}`.padStart(20, '0'))), item('x', false)] },
      { count: 150, items: Array.from({ length: 50 }, (_, i) => item(`9${i}`.padStart(20, '0'))) },
    ];
    const asked: number[] = [];
    const result = await oabPreview({ oabNumber: '123456', uf: 'PR', since: '2025-11-18', until: '2026-11-18', maxPages: 20 }, async (page) => {
      asked.push(page);
      return pages[page - 1];
    });
    expect(asked).toEqual([1, 2]);
    expect(result).toEqual({ publications: 149, matters: 90, complete: true, pagesRead: 2 });
  });

  it('com mais páginas que o teto, usa o total do DJEN e os processos viram um piso', async () => {
    const result = await oabPreview({ oabNumber: '1', uf: 'SP', since: '2025-11-18', until: '2026-11-18', maxPages: 2 }, async (page) => ({
      count: 5000,
      items: Array.from({ length: 100 }, (_, i) => item(`${page}-${i % 10}`)),
    }));
    expect(result).toEqual({ publications: 5000, matters: 20, complete: false, pagesRead: 2 });
  });
});
