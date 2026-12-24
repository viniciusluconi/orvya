import { View } from 'react-native';
import { answerMenu } from '../dados/publicacoes';
import { openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server } from '../telas';
import { MatterPublicationsPanel } from '@/features/publicacoes/MatterPublicationsPanel';
import type { Me } from '@/lib/me';

const LONG =
  'Ficam as partes intimadas para que se manifestem sobre o laudo pericial juntado aos autos. '.repeat(3);

const movement = (id: string, changes: Record<string, unknown> = {}) => ({
  id,
  sourceKey: `publication:djen_${id}`,
  occurredAt: '2026-12-21T15:00:00.000Z',
  contentHtml: `<p><strong>Publicação — TJSP</strong></p><p>${LONG}</p>`,
  ...changes,
});

const Matter = () => (
  <View style={{ flex: 1 }}>
    <MatterPublicationsPanel matterId="p1" />
  </View>
);

const open = (answers: Record<string, unknown> = {}, me?: Me) =>
  openScreen(
    '/processos/p1',
    { 'processos/[id]': Matter },
    {
      'GET /matters/p1/movements': {
        items: [
          movement('m1'),
          movement('m2', { contentHtml: '<p><strong>Publicação</strong></p><p>Vistos.</p>' }),
        ],
        total: 2,
        nextCursor: null,
      },
      ...answers,
    },
    { me, others: ['publicacoes/[id]', 'atividades/nova'] },
  );

afterEach(() => jest.restoreAllMocks());

test('lista as publicações do processo e abre a publicação', async () => {
  await open();
  expect(await screen.findByText('2 publicações')).toBeTruthy();
  expect(server.sent('GET /matters/p1/movements')[0].query.get('source')).toBe('PUBLICATION');
  expect(screen.getAllByText('21/12/2026')).toHaveLength(2);
  expect(screen.getByText('TJSP')).toBeTruthy();
  // O título interno do andamento não se repete.
  expect(screen.queryByText(/^Publicação/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Publicação de 21\/12\/2026, TJSP/ }));
  expect(screen).toHavePathname('/publicacoes/djen_m1');
  expect(server.missing).toEqual([]);
});

test('cria atividade ligada ao processo e à publicação', async () => {
  await open();
  await screen.findByText('2 publicações');
  const shown = answerMenu('Prazo');
  await fireEvent.press(screen.getAllByRole('button', { name: 'Criar atividade a partir da publicação' })[0]);
  expect(shown[0]).toEqual(['Prazo', 'Audiência', 'Tarefa']);
  expect(screen).toHavePathname('/atividades/nova');
  expect(screen).toHaveSearchParams({
    tipo: 'DEADLINE',
    processo: 'p1',
    processoNome: '',
    publicacao: 'djen_m1',
    publicacaoNome: 'Publicação de 21/12/2026 · TJSP',
    descricao: 'Criada a partir da publicação de 21/12/2026 (TJSP).',
  });
});

test('quem não vê Publicações lê o texto ali mesmo e só cria tarefa', async () => {
  await open({}, person({ membership: { profile: 'COLLABORATOR' } }));
  await screen.findByText('2 publicações');
  expect(screen.getByText('Ler mais')).toBeTruthy();
  await fireEvent.press(screen.getByText('Ler mais'));
  expect(screen.getByText('Ler menos')).toBeTruthy();
  expect(screen).toHavePathname('/processos/p1');
  // Com um item só, o menu ainda diz o que vai ser criado; a publicação não entra no vínculo.
  const shown = answerMenu('Tarefa');
  await fireEvent.press(screen.getAllByRole('button', { name: 'Criar atividade a partir da publicação' })[0]);
  expect(shown[0]).toEqual(['Tarefa']);
  expect(openedMenus[0].title).toBe('Criar atividade a partir da publicação');
  expect(screen).toHaveSearchParams({
    tipo: 'TASK',
    processo: 'p1',
    processoNome: '',
    descricao: 'Criada a partir da publicação de 21/12/2026 (TJSP).',
  });
});

test('sem publicações, e sem criar nada em escritório só para consulta', async () => {
  await open({ 'GET /matters/p1/movements': { items: [], total: 0, nextCursor: null } });
  expect(await screen.findByText('Nenhuma publicação vinculada')).toBeTruthy();
});

test('só para consulta não oferece criar atividade', async () => {
  await open({}, person({ tenant: { readOnly: true } }));
  await screen.findByText('2 publicações');
  expect(screen.queryByRole('button', { name: 'Criar atividade a partir da publicação' })).toBeNull();
});

test('falha ao carregar deixa tentar de novo', async () => {
  await open({ 'GET /matters/p1/movements': new Refusal(500, 'ERRO', 'Falha interna.') });
  expect(await screen.findByText('Falha interna.', {}, { timeout: 8000 })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
}, 15000);
