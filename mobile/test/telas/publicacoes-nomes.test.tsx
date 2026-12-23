import { router, Stack, type Href } from 'expo-router';
import type { ComponentType } from 'react';
import { answerAlert, answerMenu, MEMBERS, search, searches } from '../dados/publicacoes';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { NameFormScreen } from '@/features/publicacoes/NameFormScreen';
import { NamesScreen } from '@/features/publicacoes/NamesScreen';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';
import type { Me } from '@/lib/me';

const CARLA = search({ recipientIds: ['u-carla', 'u-rafael'] });
const FIRM = search({
  id: 's2',
  personKind: 'PJ',
  name: 'Silva Advocacia',
  homonymRisk: true,
  oabNumber: null,
  oabUf: null,
  scope: 'MANY_STATES',
  states: ['SP', 'RJ'],
});

const open = async (answers: Record<string, unknown> = {}, { me, form }: { me?: Me; form?: string } = {}) => {
  await openScreen(
    '/publicacoes/nomes',
    {
      _layout: Stack as ComponentType,
      'publicacoes/nomes/index': NamesScreen,
      'publicacoes/nomes/novo': NameFormScreen,
      'publicacoes/nomes/[id]': NameFormScreen,
    },
    {
      'GET /publication-searches': searches([CARLA, FIRM]),
      'GET /lookups/members': MEMBERS,
      ...answers,
    },
    { me },
  );
  if (form) {
    await waitFor(() => expect(server.sent('GET /publication-searches')).not.toHaveLength(0));
    await act(async () => router.push(`/publicacoes/nomes/${form}` as Href));
  }
};

const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const choose = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));

afterEach(() => jest.restoreAllMocks());

describe('nomes acompanhados', () => {
  test('mostra cada nome com a situação, a abrangência e quem recebe', async () => {
    await open();
    expect(await screen.findByText('Carla Mendes')).toBeTruthy();
    expect(screen.getByText('OAB 123456/SP · Todos os diários')).toBeTruthy();
    expect(await screen.findByText('Quem recebe: Carla Mendes, Rafael Costa')).toBeTruthy();
    expect(screen.getByText('Pessoa jurídica · possui homônimos')).toBeTruthy();
    expect(screen.getByText('Diferentes estados: SP, RJ')).toBeTruthy();
    expect(screen.getAllByText('Ativa')).toHaveLength(2);
    await press(/^Carla Mendes, Ativa/);
    expect(screen).toHavePathname('/publicacoes/nomes/s1');
    expect(server.missing).toEqual([]);
  });

  test('uma falha avisa com palavras simples, sem o texto técnico', async () => {
    await open({
      'GET /publication-searches': searches([
        search({ lastError: 'Não foi possível consultar o DJEN.', lastErrorAt: '2026-12-22T13:05:00.000Z' }),
      ]),
    });
    expect(await screen.findByText('A última busca de publicações falhou para 1 nome')).toBeTruthy();
    expect(screen.getByText('Falha na busca')).toBeTruthy();
    expect(screen.getByText('Última tentativa em 22/12/2026, 10:05')).toBeTruthy();
    expect(screen.queryByText(/DJEN/)).toBeNull();
  });

  test('sem nomes, convida a cadastrar', async () => {
    await open({ 'GET /publication-searches': searches([]) });
    expect(await screen.findByText('Você ainda não cadastrou nomes para receber publicações')).toBeTruthy();
    await press('Cadastrar nome');
    expect(screen).toHavePathname('/publicacoes/nomes/novo');
  });

  test('falha ao carregar não vira lista vazia', async () => {
    await open({ 'GET /publication-searches': new Refusal(500, 'ERRO', 'Falha interna.') });
    expect(await screen.findByText('Falha interna.', {}, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText(/ainda não cadastrou/)).toBeNull();
  }, 15000);

  test('com todos os nomes em uso, explica em vez de abrir o formulário', async () => {
    await open({ 'GET /publication-searches': searches([CARLA], 1) });
    await screen.findByText('Carla Mendes');
    const asked = answerAlert('Entendi');
    await press('Cadastrar nome');
    expect(asked[0]).toContain('O escritório já usa todos os nomes disponíveis.');
    expect(screen).toHavePathname('/publicacoes/nomes');
  });

  test('escritório sem nomes disponíveis: só o aviso, sem botão e sem falar de plano', async () => {
    await open({ 'GET /publication-searches': searches([], 0) });
    expect(await screen.findByText('Seu escritório não tem nomes disponíveis para acompanhar.')).toBeTruthy();
    expect(button('Cadastrar nome')).toBeNull();
    expect(screen.queryByText(/plano/i)).toBeNull();
  });

  test('excluir pergunta, envia e atualiza a lista', async () => {
    await open({ 'DELETE /publication-searches/:id': undefined });
    await screen.findByText('Carla Mendes');
    answerMenu('Excluir');
    const asked = answerAlert('Excluir mesmo assim');
    server.on({ 'GET /publication-searches': searches([FIRM]) });
    await press('Ações de Carla Mendes');
    expect(await screen.findByText('Pesquisa excluída.')).toBeTruthy();
    expect(asked).toEqual(['Excluir pesquisa? Você deixará de receber publicações para este nome.']);
    expect(server.sent('DELETE /publication-searches/s1')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText('Carla Mendes')).toBeNull());
  });

  test('só para consulta: mostra os nomes, sem cadastrar, editar nem excluir', async () => {
    await open({}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Carla Mendes')).toBeTruthy();
    expect(button('Cadastrar nome')).toBeNull();
    expect(button('Ações de Carla Mendes')).toBeNull();
    expect(button(/^Carla Mendes, Ativa/)).toBeNull();
  });

  test('colaborador vê o motivo, e nenhum pedido sai', async () => {
    await open({}, { me: person({ membership: { profile: 'COLLABORATOR' } }) });
    expect(await screen.findByText('Você não tem acesso às publicações')).toBeTruthy();
    expect(server.sent('GET /publication-searches')).toHaveLength(0);
  });
});

describe('formulário do nome', () => {
  test('confere os campos obrigatórios e cadastra', async () => {
    await open({ 'POST /publication-searches': search() }, { form: 'novo' });
    await screen.findByText('Nome para pesquisar', { exact: false });
    await press('Salvar');
    expect(await screen.findByText('Informe o nome completo')).toBeTruthy();
    // O aviso do topo segue a ordem da tela.
    expect(
      screen.getByText('Nome para pesquisar, O nome tem homônimos?, OAB (número), UF da OAB, Quem recebe'),
    ).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(3);
    expect(screen.getByText('Informe quem recebe as publicações')).toBeTruthy();
    expect(server.sent('POST /publication-searches')).toHaveLength(0);

    await type('Nome para pesquisar', '  Beatriz Fontes ');
    await choose('Não');
    await type('OAB (número)', '98.765');
    await press('UF da OAB, obrigatório');
    await fireEvent.press(await screen.findByText('BA'));
    await type('CPF', '52998224725');
    await choose('Diferentes estados');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'BA' }));
    await press('Quem recebe, obrigatório');
    expect(screen.queryByText('André Castro')).toBeNull();
    await fireEvent.press(await screen.findByText('Rafael Costa'));
    await press('Aplicar');
    await press('Salvar');
    expect(await screen.findByText('Selecione ao menos dois estados')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'SE' }));
    await press('Salvar');
    expect(
      await screen.findByText('Pesquisa cadastrada. Você começará a receber publicações em até 48h.'),
    ).toBeTruthy();
    expect(server.sent('POST /publication-searches')[0].body).toEqual({
      kind: 'DIARIO',
      personKind: 'PF',
      name: 'Beatriz Fontes',
      homonymRisk: false,
      oabNumber: '98765',
      oabUf: 'BA',
      cpf: '52998224725',
      scope: 'MANY_STATES',
      states: ['BA', 'SE'],
      recipientIds: ['u-rafael'],
      isActive: true,
    });
    await waitFor(() => expect(screen).toHavePathname('/publicacoes/nomes'));
  });

  test('empresa não pede OAB nem CPF, e o CPF digitado antes não vai junto', async () => {
    await open({ 'POST /publication-searches': FIRM }, { form: 'novo' });
    await screen.findByText('CPF');
    await type('CPF', '52998224725');
    await fireEvent.press(screen.getByRole('tab', { name: 'Pessoa jurídica' }));
    expect(screen.queryByText('CPF')).toBeNull();
    await type('Nome para pesquisar', 'Fontes Advocacia');
    await choose('Sim');
    await press('Quem recebe, obrigatório');
    await fireEvent.press(await screen.findByText('Carla Mendes (eu)'));
    await press('Aplicar');
    await press('Salvar');
    await waitFor(() => expect(server.sent('POST /publication-searches')).toHaveLength(1));
    expect(server.sent('POST /publication-searches')[0].body).toMatchObject({
      personKind: 'PJ',
      cpf: null,
      oabNumber: null,
      oabUf: null,
      homonymRisk: true,
      states: [],
    });
  });

  test('sem resposta a tempo, o nome pode ter entrado: manda conferir a lista, e não repetir', async () => {
    await open({}, { form: 'novo' });
    await screen.findByText('CPF');
    await fireEvent.press(screen.getByRole('tab', { name: 'Pessoa jurídica' }));
    await type('Nome para pesquisar', 'Fontes Advocacia');
    await choose('Sim');
    await press('Quem recebe, obrigatório');
    await fireEvent.press(await screen.findByText('Carla Mendes (eu)'));
    await press('Aplicar');
    const before = server.sent('GET /publication-searches').length;
    jest.spyOn(api, 'post').mockRejectedValueOnce(new NetworkError(true));
    await press('Salvar');
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    // A lista por trás já é a de agora quando a pessoa for conferir.
    await waitFor(() => expect(server.sent('GET /publication-searches').length).toBeGreaterThan(before));
  });

  test('editar avisa da espera ao mudar o nome, guarda a situação e tira quem saiu do escritório', async () => {
    const paused = search({ isActive: false, recipientIds: ['u-carla', 'u-andre'] });
    await open(
      {
        'GET /publication-searches': searches([paused]),
        'PUT /publication-searches/:id': paused,
      },
      { form: 's1' },
    );
    expect(await screen.findByDisplayValue('Carla Mendes')).toBeTruthy();
    const warning = 'Ao mudar o nome ou a OAB, as publicações voltam a chegar em até 48h.';
    expect(screen.queryByText(warning)).toBeNull();
    await type('Nome para pesquisar', 'Carla Mendes Prado');
    expect(screen.getByText(warning)).toBeTruthy();
    await press('Salvar');
    expect(await screen.findByText('Pesquisa atualizada.')).toBeTruthy();
    expect(server.sent('PUT /publication-searches/s1')[0].body).toMatchObject({
      name: 'Carla Mendes Prado',
      isActive: false,
      recipientIds: ['u-carla'],
    });
  });

  test('a recusa do servidor aparece no campo, e o limite, com as palavras do app', async () => {
    await open(
      {
        'PUT /publication-searches/:id': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'recipientIds', message: 'Usuário não encontrado no escritório.' }],
        }),
      },
      { form: 's1' },
    );
    await screen.findByDisplayValue('Carla Mendes');
    await press('Salvar');
    expect(await screen.findByText('Usuário não encontrado no escritório.')).toBeTruthy();
    server.on({
      'PUT /publication-searches/:id': new Refusal(
        402,
        'PLAN_LIMIT_REACHED',
        'Limite do plano atingido. Faça o upgrade do seu plano.',
      ),
    });
    await press('Salvar');
    expect(await screen.findByText('O escritório já usa todos os nomes disponíveis.')).toBeTruthy();
    expect(screen).toHavePathname('/publicacoes/nomes/s1');
  });

  test('nome que não existe mais: explica e leva aos nomes atuais', async () => {
    await open({}, { form: 'nao-existe' });
    expect(await screen.findByText('Nome não encontrado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    await press('Ver os nomes atuais');
    expect(screen).toHavePathname('/publicacoes/nomes');
  });

  test('só para consulta: explica e não deixa salvar', async () => {
    await open({}, { form: 's1', me: person({ tenant: { readOnly: true } }) });
    expect(
      await screen.findByText(
        'O escritório está em modo somente leitura. No momento, só é possível consultar.',
      ),
    ).toBeTruthy();
    expect(button('Salvar')).toBeDisabled();
  });
});
