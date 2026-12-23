import { router, Stack, type Href } from 'expo-router';
import type { ComponentType } from 'react';
import { consultation } from '../dados/atendimentos';
import { matterItem, mattersPage } from '../dados/processos';
import {
  act,
  fireEvent,
  ME,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';
import { NewMatterScreen } from '@/features/processos/formularios/NewMatterScreen';
import { MattersScreen } from '@/features/processos/MattersScreen';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';

const CNJ = '1000123-64.2026.8.26.0100';
const FROM_CONTACT = '/processos/novo?contato=c1&contatoNome=Marina%20Prates';

const AUTHOR = { id: 'r-autor', label: 'Autor', oppositeId: 'r-reu' };
const DEFENDANT = { id: 'r-reu', label: 'Réu', oppositeId: 'r-autor' };

const suggest = ({ query }: ServerRequest) => {
  const term = query.get('q') ?? '';
  const all: Record<string, { id: string; label: string }[]> = {
    contact: [
      { id: 'c1', label: 'Marina Prates' },
      { id: 'c2', label: 'Banco Lagoa Clara' },
    ],
    'stakeholder-role': [AUTHOR, DEFENDANT],
    court: [{ id: 't1', label: 'TJSP' }],
    responsible: [{ id: 'e1', label: 'Equipe Cível', kind: 'TEAM' } as never],
    team: [{ id: 'e2', label: 'Equipe Trabalhista' }],
  };
  return (all[query.get('type') ?? ''] ?? []).filter(({ label }) => label.includes(term));
};

const open = (url = '/processos/novo', answers: Record<string, unknown> = {}, me = ME) =>
  openScreen(
    url,
    { 'processos/novo': NewMatterScreen },
    { 'GET /suggest': suggest, 'POST /matters': { id: 'm9' }, ...answers },
    { me, others: ['inicio', 'processos/[id]/index'] },
  );

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const check = async (name: string) => fireEvent.press(await screen.findByRole('checkbox', { name }));
const choose = async (field: string | RegExp, option: string) => {
  await press(field);
  await fireEvent.press((await screen.findAllByText(option)).at(-1)!);
};
const sent = () => server.sent('POST /matters')[0].body as Record<string, unknown>;

describe('processo novo', () => {
  test('em branco, aponta as partes; o número errado também não passa', async () => {
    await open();
    await screen.findByLabelText('Número do processo');
    await type('Número do processo', '1000123002026826010');
    expect(screen.queryByText('Número CNJ inválido')).toBeNull();
    // Com o último algarismo, o dígito errado já aparece, antes de salvar.
    await type('Número do processo', '10001230020268260100');
    expect(screen.getByText('Número CNJ inválido')).toBeTruthy();
    await press('Salvar');
    expect(await screen.findByText('Informe ao menos um cliente')).toBeTruthy();
    expect(screen.getByText('Número CNJ inválido')).toBeTruthy();
    expect(screen.getByText('Número do processo, Partes')).toBeTruthy();
    expect(server.sent('POST /matters')).toEqual([]);
  });

  test('cadastra com cliente do contato, contato novo pelo nome e a qualificação oposta sugerida', async () => {
    await open(FROM_CONTACT);
    // O contato de onde a pessoa veio já é o cliente.
    await press(/^Marina Prates, sem qualificação/);
    await choose('Qualificação, obrigatório', 'Autor');
    await press('Concluir');
    expect(await screen.findByLabelText('Marina Prates, Autor')).toBeTruthy();

    await press('Adicionar ao polo passivo');
    // Réu é o par de Autor.
    await waitFor(() =>
      expect(screen.getByLabelText('Qualificação').props.accessibilityValue.text).toBe('Réu'),
    );
    await press('Nome, obrigatório');
    await fireEvent.changeText(await screen.findByPlaceholderText('Digite para pesquisar'), 'Loja Nova');
    await press('Adicionar “Loja Nova”');
    expect(await screen.findByText('Contato novo: será cadastrado ao salvar.')).toBeTruthy();
    await press('Concluir');

    await type('Número do processo', '10001236420268260100');
    await choose('Tribunal', 'TJSP');
    await type('Valor da causa', '15800,00');
    await type('Assunto', 'Cobrança indevida');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/processos/m9'));
    expect(sent()).toMatchObject({
      type: 'LAWSUIT',
      title: 'Marina Prates x Loja Nova',
      cnjNumber: '10001236420268260100',
      instance: 'FIRST',
      courtId: 't1',
      claimValue: '15800.00',
      subject: 'Cobrança indevida',
      responsibleId: 'u-carla',
      visibility: 'PUBLIC',
      judicialSecrecy: false,
      parties: [
        { contactId: 'c1', roleId: 'r-autor', pole: 'ACTIVE', isClient: true, isMainClient: true },
        {
          contactId: null,
          contactName: 'Loja Nova',
          roleId: 'r-reu',
          pole: 'PASSIVE',
          isClient: false,
          isMainClient: false,
        },
      ],
    });
    expect(server.missing).toEqual([]);
  });

  test('extrajudicial esconde o que é do tribunal e troca os nomes dos campos', async () => {
    await open('/processos/novo?tipo=CASE');
    expect(await screen.findByLabelText('Descrição')).toBeTruthy();
    expect(screen.getByText('Descrição e observações')).toBeTruthy();
    for (const label of ['Número do processo', 'Tribunal', 'Valor da causa', 'Link no tribunal'])
      expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.queryByText('Buscar dados')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Judicial'));
    expect(screen.getByLabelText('Número do processo')).toBeTruthy();
  });

  test('a linha aberta e deixada sem nome não fica no formulário', async () => {
    await open();
    await press('Adicionar ao polo ativo');
    await press('Concluir');
    expect(await screen.findByText('Informe o nome do envolvido')).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText('Fechar').at(-1)!);
    await waitFor(() => expect(screen.queryByText('Nome da parte')).toBeNull());
  });

  test('com dois clientes, dá para dizer qual é o principal', async () => {
    await open('/processos/novo?atendimento=a1&atendimentoNome=Contrato', {
      'POST /consultations/a1/convert': {
        type: 'LAWSUIT',
        title: 'Contrato',
        fromConsultationId: 'a1',
        responsibleId: 'u-carla',
        clients: [
          { id: 'c1', name: 'Marina Prates' },
          { id: 'c2', name: 'Otávio Lemos' },
        ],
        notes: null,
      },
    });
    expect(await screen.findByLabelText('Marina Prates, sem qualificação, cliente principal')).toBeTruthy();
    await press(/^Otávio Lemos/);
    await check('Cliente principal');
    await press('Concluir');
    expect(await screen.findByLabelText('Otávio Lemos, sem qualificação, cliente principal')).toBeTruthy();
    expect(screen.getByLabelText('Marina Prates, sem qualificação')).toBeTruthy();
  });

  test('responsável pode ser uma equipe, e o acesso por equipe pede qual', async () => {
    await open(FROM_CONTACT);
    await press(/^Marina Prates, sem qualificação/);
    await choose('Qualificação, obrigatório', 'Autor');
    await press('Concluir');
    await choose('Responsável, obrigatório', 'Equipe Cível');
    await fireEvent.press(screen.getByLabelText('Equipe selecionada'));
    await press('Salvar');
    // O texto do campo vazio e o do erro são o mesmo.
    expect(await screen.findAllByText('Selecione a equipe')).toHaveLength(2);
    expect(server.sent('POST /matters')).toEqual([]);
    await choose('Equipe, obrigatório', 'Equipe Trabalhista');
    await check('Processo em segredo de justiça');
    await press('Salvar');
    await waitFor(() => expect(server.sent('POST /matters')).toHaveLength(1));
    expect(sent()).toMatchObject({
      responsibleId: null,
      responsibleTeamId: 'e1',
      visibility: 'TEAM',
      teamId: 'e2',
      judicialSecrecy: true,
    });
  });
});

describe('a partir de outro registro', () => {
  test('de um atendimento, traz clientes, responsável e a primeira anotação, e grava o vínculo', async () => {
    await open('/processos/novo?atendimento=a1&atendimentoNome=Contrato', {
      'POST /consultations/a1/convert': {
        type: 'LAWSUIT',
        title: 'Contrato',
        fromConsultationId: 'a1',
        responsibleId: 'u-rafael',
        clients: consultation().clients,
        notes: 'Primeira conversa por telefone.',
      },
      'GET /lookups/members': [{ userId: 'u-rafael', name: 'Rafael Costa', status: 'ACTIVE' }],
    });
    expect((await screen.findByLabelText('Observações')).props.value).toBe('Primeira conversa por telefone.');
    await waitFor(() =>
      expect(screen.getByLabelText('Responsável, obrigatório').props.accessibilityValue.text).toBe(
        'Rafael Costa',
      ),
    );
    await press(/^Marina Prates, sem qualificação/);
    await choose('Qualificação, obrigatório', 'Autor');
    await press('Concluir');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/processos/m9'));
    expect(server.sent('POST /consultations/a1/convert')[0].body).toEqual({ type: 'LAWSUIT' });
    expect(sent()).toMatchObject({ fromConsultationId: 'a1', responsibleId: 'u-rafael' });
  });

  test('atendimento que a pessoa não vê mais: explica no lugar do formulário', async () => {
    await open('/processos/novo?atendimento=a1&atendimentoNome=Contrato', {
      'POST /consultations/a1/convert': new Refusal(404, 'NOT_FOUND', 'Atendimento não encontrado.'),
    });
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
    expect(screen.queryByLabelText('Número do processo')).toBeNull();
  });

  test('de uma publicação, traz o número e volta para ela depois de salvar', async () => {
    await open('/processos/novo?publicacao=pub1&publicacaoNome=Di%C3%A1rio', {
      'GET /publications/pub1': { id: 'pub1', cnjNumber: '10001236420268260100' },
    });
    expect((await screen.findByLabelText('Número do processo')).props.value).toBe(CNJ);
    await press('Adicionar ao polo ativo');
    await choose('Nome, obrigatório', 'Marina Prates');
    await choose('Qualificação', 'Autor');
    await check('Cliente');
    await press('Concluir');
    await press('Salvar');
    // Sem tela anterior no teste, voltar leva ao Início.
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(sent()).toMatchObject({ cnjNumber: '10001236420268260100' });
  });
});

describe('buscar dados no tribunal', () => {
  const FOUND = {
    cnjNumber: '10001236420268260100',
    court: { id: 't1', code: 'TJSP', name: 'Tribunal de Justiça - SP' },
    instance: 'SECOND',
    courtDivision: '3ª Vara Cível de São Paulo/SP',
    actionType: 'Procedimento Comum Cível',
    subject: 'Contratos bancários',
    claimValue: '9000.00',
    distributedAt: '2026-08-01',
    parties: [
      {
        contactId: 'c1',
        contactName: 'Marina Prates',
        roleId: 'r-autor',
        roleName: 'Autor',
        pole: 'ACTIVE',
        isClient: false,
      },
    ],
  };
  const startSearch = async () => {
    await screen.findByLabelText('Número do processo');
    await type('Número do processo', '10001236420268260100');
    await press('Buscar dados');
  };

  test('preenche os campos e as partes', async () => {
    await open('/processos/novo', { 'POST /matters/lookup': FOUND });
    await startSearch();
    expect(
      await screen.findByText('Os dados encontrados foram preenchidos. Revise os campos antes de salvar.'),
    ).toBeTruthy();
    expect(server.sent('POST /matters/lookup')[0].body).toEqual({
      cnjNumber: '10001236420268260100',
      courtId: null,
    });
    expect(screen.getByLabelText('Juízo').props.value).toBe('3ª Vara Cível de São Paulo/SP');
    expect(screen.getByLabelText('Valor da causa').props.value).toBe('9.000,00');
    expect(screen.getByLabelText('Instância').props.accessibilityValue.text).toBe('2º Grau');
    expect(screen.getByLabelText('Marina Prates, Autor')).toBeTruthy();
  });

  test('um número incompleto nem chega ao tribunal', async () => {
    await open();
    await screen.findByLabelText('Número do processo');
    await type('Número do processo', '1000123');
    await press('Buscar dados');
    expect(await screen.findByText('Informe um número CNJ válido para buscar os dados.')).toBeTruthy();
    expect(server.sent('POST /matters/lookup')).toEqual([]);
  });

  test('enquanto busca, não salva; mudar o número descarta a resposta', async () => {
    let answer: (value: unknown) => void = () => undefined;
    await open('/processos/novo', {
      'POST /matters/lookup': () => new Promise((resolve) => (answer = resolve)),
    });
    await startSearch();
    expect(await screen.findByText('Buscando dados do processo…')).toBeTruthy();
    expect(screen.getByLabelText('Salvar').props.accessibilityState.disabled).toBe(true);
    await type('Número do processo', '100012364202682601');
    answer(FOUND);
    await waitFor(() => expect(screen.queryByText('Buscando dados do processo…')).toBeNull());
    expect(screen.getByLabelText('Juízo').props.value).toBe('');
  });

  test('tribunal fora do ar: texto sem nome técnico, e o que foi digitado continua', async () => {
    await open('/processos/novo', {
      'POST /matters/lookup': new Refusal(
        503,
        'ENGINE_UNAVAILABLE',
        'Serviço de processamento indisponível. Tente novamente em instantes.',
      ),
    });
    await startSearch();
    expect(
      await screen.findByText('O tribunal não respondeu agora. Tente novamente em instantes.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Número do processo').props.value).toBe(CNJ);
  });

  test('escritório sem a busca nos tribunais não vê o botão', async () => {
    await open('/processos/novo', {}, person({ features: { lawsuitSearch: false } }));
    expect(await screen.findByLabelText('Número do processo')).toBeTruthy();
    expect(screen.queryByText('Buscar dados')).toBeNull();
  });
});

describe('recusas ao salvar', () => {
  const fill = async (answers: Record<string, unknown>) => {
    await open(FROM_CONTACT, answers);
    await press(/^Marina Prates, sem qualificação/);
    await choose('Qualificação, obrigatório', 'Autor');
    await press('Concluir');
    await press('Salvar');
  };

  test('o erro de uma parte aparece na linha dela', async () => {
    await fill({
      'POST /matters': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'parties[0].contactId', message: 'Contato não encontrado' }],
      }),
    });
    expect(await screen.findByLabelText('Marina Prates, Autor, Contato não encontrado')).toBeTruthy();
    expect(screen.getByText('Partes', { exact: true })).toBeTruthy();
  });

  test('um erro sem campo na tela leva a mensagem no aviso do topo', async () => {
    await fill({
      'POST /matters': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'fromConsultationId', message: 'Atendimento já vinculado a um processo' }],
      }),
    });
    expect(await screen.findByText('Atendimento: Atendimento já vinculado a um processo')).toBeTruthy();
  });

  test('sem resposta a tempo, o processo pode ter entrado: manda conferir, com a lista de trás já atualizada', async () => {
    await openScreen(
      '/processos',
      {
        _layout: Stack as ComponentType,
        'processos/index': MattersScreen,
        'processos/novo': NewMatterScreen,
      },
      {
        'GET /suggest': suggest,
        'POST /matters/search': mattersPage([matterItem()]),
        'GET /saved-views': [],
        'GET /tags': [],
      },
    );
    await waitFor(() => expect(server.sent('POST /matters/search')).toHaveLength(1));
    await act(async () => router.push(FROM_CONTACT as Href));
    await press(/^Marina Prates, sem qualificação/);
    await choose('Qualificação, obrigatório', 'Autor');
    await press('Concluir');
    jest.spyOn(api, 'post').mockRejectedValueOnce(new NetworkError(true));
    await press('Salvar');
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(server.sent('POST /matters/search')).toHaveLength(2));
    jest.restoreAllMocks();
  });

  test('outra recusa vira aviso, e o formulário continua como estava', async () => {
    await fill({
      'POST /matters': new Refusal(
        422,
        'MATTER_RECORD_NUMBER_EXHAUSTED',
        'A numeração de fichas deste escritório atingiu o limite de 9999.',
      ),
    });
    expect(
      await screen.findByText('A numeração de fichas deste escritório atingiu o limite de 9999.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Marina Prates, Autor')).toBeTruthy();
    expect(screen).toHavePathname('/processos/novo');
  });
});
