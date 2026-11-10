import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../core/prisma.service';
import type { SearchApiService } from './search-api.service';
import { RealCourtDataProvider } from './court-data.provider';
import { forEachCommunicationPage, type DjenCommunication } from './engine/server/cnj/djen';
import { getIntegration } from './engine/server/integrationConfig';

vi.mock('./engine/server/cnj/djen', async (original) => ({
  ...(await original<typeof import('./engine/server/cnj/djen')>()),
  forEachCommunicationPage: vi.fn(),
}));
vi.mock('./engine/server/integrationConfig', async (original) => ({
  ...(await original<typeof import('./engine/server/integrationConfig')>()),
  getIntegration: vi.fn(async () => ({ enabled: false, secrets: {} })),
}));
afterEach(() => vi.restoreAllMocks());

const communication = (number: string, recipients: DjenCommunication['recipients']): DjenCommunication => ({
  id: 1, hash: 'fixture', availableAt: '2026-11-03', court: 'TJSP', communicationType: 'Intimação', documentType: null,
  organ: '1ª Vara', organId: null, text: '', processNumber: number, processNumberMasked: number,
  className: 'Procedimento comum', classCode: null, numeroComunicacao: null, medium: 'D', link: null,
  active: true, canceled: false, cancelReason: null, recipients, lawyers: [],
});

it('publica processos elegíveis antes de ler a próxima página, sem repetir o que já foi publicado', async () => {
  const one = '00000010120268260001', two = '00000020220268260002';
  const events: string[] = [];
  vi.mocked(forEachCommunicationPage).mockImplementation(async (_parameters, _options, page) => {
    await page([communication(one, [{ nome: 'Autora', polo: 'A' }, { nome: 'Réu', polo: 'P' }]), communication(two, [{ nome: 'Outra autora', polo: 'A' }])]);
    expect(events).toEqual([one]);
    events.push('segunda página');
    await page([communication(one, [{ nome: 'Autora', polo: 'A' }]), communication(two, [{ nome: 'Outro réu', polo: 'P' }])]);
    expect(events).toEqual([one, 'segunda página', two]);
  });
  const provider = new RealCourtDataProvider({} as PrismaService, {} as SearchApiService);
  const results = await provider.searchByOab('123456', 'SP', null, null, {
    idempotencyKey: 'stream-test', onAccepted: async () => {},
    onResults: async (items) => { events.push(...items.map((item) => item.cnjNumber)); },
  });
  expect(results.map((item) => item.cnjNumber)).toEqual([one, two]);
  expect(vi.mocked(getIntegration)).toHaveBeenCalledWith('DATAJUD');
});
