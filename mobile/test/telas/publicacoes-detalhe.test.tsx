import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Share } from 'react-native';
import {
  activity,
  analysis,
  answerAlert,
  answerMenu,
  ASSISTANT_ON,
  DEADLINE,
  detail,
  HEARING,
  MATTER,
  TEXT,
} from '../dados/publicacoes';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { PublicationScreen } from '@/features/publicacoes/PublicationScreen';
import type { PublicationDetail } from '@/features/publicacoes/types';
import type { Me } from '@/lib/me';

const mockCopy = jest.fn(async (_text: string) => true);
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockCopy(text) }));

/** Publicação no servidor: as ações mudam a situação, e a tela busca o resultado. */
let stored: PublicationDetail;

const treated = (status: PublicationDetail['status']) => () => {
  stored = {
    ...stored,
    status,
    treatedByName: status === 'RECEIVED' ? null : 'Carla Mendes',
    treatedAt: status === 'RECEIVED' ? null : '2026-12-22T13:05:00.000Z',
  };
  const { search: _search, activities: _activities, ...item } = stored;
  return item;
};

const open = (
  changes: Partial<PublicationDetail> = {},
  answers: Record<string, unknown> = {},
  { me, url = '/publicacoes/pub-1' }: { me?: Me; url?: string } = {},
) => {
  stored = detail(changes);
  return openScreen(
    url,
    { _layout: Stack as ComponentType, 'publicacoes/[id]': PublicationScreen },
    {
      'GET /publications/pub-1': () => stored,
      'GET /publications/:id/neighbors': { previousId: 'pub-0', nextId: 'pub-2', position: 2, total: 3 },
      'GET /publications/:id/suggestions': { suggestions: [] },
      'GET /captain/status': { available: false },
      'POST /publications/pub-1/complete': treated('ASSIGNED'),
      'POST /publications/pub-1/discard': treated('REJECTED'),
      'POST /publications/pub-1/restore': treated('RECEIVED'),
      ...answers,
    },
    {
      me,
      others: [
        'publicacoes',
        'publicacoes/[id]/atribuir',
        'processos/[id]',
        'processos/novo',
        'atividades/[id]',
        'atividades/nova',
        'assistente',
      ],
    },
  );
};

const READ_ONLY = person({ tenant: { readOnly: true } });
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const ready = () => screen.findByText('Texto da publicação');
const menu = async (choose = 'Cancelar') => {
  const shown = answerMenu(choose);
  await press('Mais ações');
  return shown[0];
};

afterEach(() => {
  jest.restoreAllMocks();
  mockCopy.mockClear();
});

describe('leitura', () => {
  test('mostra o texto com os destaques, os dados ao tocar e copia o número', async () => {
    await open();
    await ready();
    expect(screen.getByRole('header', { name: 'Publicação de 21/12/2026' })).toBeTruthy();
    expect(screen.getByText('prazo de 15 (quinze) dias')).toBeTruthy();
    expect(screen.getByText(/^Intimação: fica a parte autora/)).toBeTruthy();
    expect(screen.queryByText('Nome acompanhado')).toBeNull();

    await press('Detalhes da publicação');
    expect(screen.getByText('Recebida automaticamente')).toBeTruthy();
    expect(screen.getByText('Carla Mendes · OAB/SP 123456')).toBeTruthy();
    expect(screen.getByText('21/12/2026, 15:20')).toBeTruthy();

    await press('Copiar número do processo');
    expect(mockCopy).toHaveBeenCalledWith('1000123-64.2026.8.26.0100');
    expect(await screen.findByText('Número do processo copiado.')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('adicionada à mão muda o nome da data; uma origem interna não aparece', async () => {
    await open({ source: 'PROVIDER', content: '<p>Vistos.</p>' });
    await ready();
    expect(await screen.findByText('Data da publicação 21/12/2026')).toBeTruthy();
    await press('Detalhes da publicação');
    expect(screen.queryByText('Origem')).toBeNull();
    expect(screen.queryByText('PROVIDER')).toBeNull();
    expect(screen.getByText('Vistos.')).toBeTruthy();
    // Sem prazo nem data no texto, não há o que destacar.
    expect(screen.queryByText('Destacar prazos e datas')).toBeNull();
  });

  test('os destaques desligam, menos o termo pesquisado na lista', async () => {
    await open({}, {}, { url: '/publicacoes/pub-1?situacao=RECEIVED&q=réplica' });
    await ready();
    expect(screen.getByText('réplica')).toBeTruthy();
    await fireEvent(screen.getByLabelText('Destacar prazos e datas'), 'valueChange', false);
    expect(screen.queryByText('prazo de 15 (quinze) dias')).toBeNull();
    expect(screen.getByText('réplica')).toBeTruthy();
  });

  test('copia e compartilha o texto pelo menu', async () => {
    await open();
    await ready();
    expect(await menu('Copiar texto')).toEqual([
      'Copiar texto',
      'Compartilhar texto',
      'Não é do escritório',
      'Cancelar',
    ]);
    expect(mockCopy).toHaveBeenCalledWith(TEXT);
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await menu('Compartilhar texto');
    expect(share).toHaveBeenCalledWith({ message: `Publicação de 21/12/2026 · TJSP\n\n${TEXT}` });
  });
});

describe('estados', () => {
  test('excluída ou sem acesso: explica e leva à lista', async () => {
    await open(
      {},
      { 'GET /publications/pub-1': new Refusal(404, 'NOT_FOUND', 'Publicação não encontrada.') },
    );
    expect(await screen.findByText('Publicação não encontrada')).toBeTruthy();
    await press('Voltar para publicações');
    await waitFor(() => expect(screen).toHavePathname('/publicacoes'));
  });

  test('falha do servidor: deixa tentar de novo', async () => {
    await open({}, { 'GET /publications/pub-1': new Refusal(500, 'ERRO', 'Falha interna.') });
    expect(
      await screen.findByText('Não foi possível carregar a publicação.', {}, { timeout: 8000 }),
    ).toBeTruthy();
    server.on({ 'GET /publications/pub-1': () => stored });
    await press('Tentar novamente');
    expect(await ready()).toBeTruthy();
  }, 15000);

  test('colaborador não abre a publicação, e nenhum pedido sai', async () => {
    await open({}, {}, { me: person({ membership: { profile: 'COLLABORATOR' } }) });
    expect(await screen.findByText('Você não tem acesso às publicações')).toBeTruthy();
    expect(server.requests).toEqual([]);
  });

  test('só para consulta: lê, sem tratar, vincular, criar nem excluir', async () => {
    await open(
      { activities: [activity()], activitiesCount: 1 },
      { 'GET /publications/:id/suggestions': { suggestions: [DEADLINE] } },
      { me: READ_ONLY },
    );
    await ready();
    expect(await screen.findByText('Prazo para réplica')).toBeTruthy();
    expect(screen.getByText('Esta publicação não está vinculada a um processo.')).toBeTruthy();
    expect(screen.getByText('Apresentar réplica')).toBeTruthy();
    for (const name of [
      'Concluir',
      'Dispensar',
      'Vincular',
      'Revisar e criar a atividade',
      'Adicionar atividade sem concluir a publicação',
    ])
      expect(button(name)).toBeNull();
    expect(await menu()).toEqual(['Copiar texto', 'Compartilhar texto', 'Cancelar']);
  });

  test('só para consulta, sem sugestão nem atividade, o cartão diz que não há nenhuma', async () => {
    await open({}, {}, { me: READ_ONLY });
    await ready();
    expect(await screen.findByText('Nenhuma atividade criada a partir desta publicação.')).toBeTruthy();
  });
});

describe('tratamento', () => {
  test('conclui e oferece a próxima da mesma lista', async () => {
    await open({}, {}, { url: '/publicacoes/pub-1?situacao=RECEIVED&tipo=INTIMATION&q=réplica&periodo=7d' });
    await ready();
    expect(Object.fromEntries(server.sent('GET /publications/pub-1/neighbors')[0].query)).toEqual({
      status: 'RECEIVED',
      kind: 'INTIMATION',
      q: 'réplica',
      period: '7d',
    });
    await press('Concluir');
    expect(await screen.findByText('Publicação concluída.')).toBeTruthy();
    expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(1);
    expect(button('Concluir')).toBeNull();
    expect(await screen.findByText('Concluída por Carla Mendes em 22/12/2026, 10:05')).toBeTruthy();
    // Tratada, ela saiu das recebidas, mas a próxima continua sendo a de lá.
    await waitFor(() =>
      expect(server.sent('GET /publications/pub-1/neighbors').at(-1)!.query.get('status')).toBe('RECEIVED'),
    );
    await press('Ir para a próxima');
    expect(screen).toHavePathname('/publicacoes/pub-2');
    expect(screen).toHaveSearchParams({
      id: 'pub-2',
      situacao: 'RECEIVED',
      tipo: 'INTIMATION',
      q: 'réplica',
      periodo: '7d',
    });
  });

  test('com prazo no texto e nada na agenda, pergunta antes de concluir', async () => {
    await open({}, { 'GET /publications/:id/suggestions': { suggestions: [DEADLINE, HEARING] } });
    await screen.findByText('Prazo para réplica');
    const asked = answerAlert('Voltar');
    await press('Concluir');
    expect(asked).toEqual([
      'Concluir sem criar atividades? O texto indica 2 prazos ou audiências. Concluir agora não cria nenhuma atividade na agenda.',
    ]);
    expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
    answerAlert('Concluir sem atividades');
    await press('Concluir');
    expect(await screen.findByText('Publicação concluída.')).toBeTruthy();
  });

  describe('concluir antes de a leitura do texto chegar', () => {
    /** As sugestões só chegam quando o teste mandar. */
    const slow = () => {
      let arrive = () => {};
      const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      const answers = {
        'GET /publications/:id/suggestions': async () => {
          await arrived;
          return { suggestions: [DEADLINE] };
        },
      };
      return { answers, arrive: () => act(async () => arrive()) };
    };

    test('espera por ela e pergunta sobre o prazo', async () => {
      const { answers, arrive } = slow();
      await open({}, answers);
      await ready();
      const asked = answerAlert('Voltar');
      await press('Concluir');
      expect(asked).toEqual([]);
      expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
      await arrive();
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]).toContain('O texto indica um prazo (vence em 12/02/2027).');
      expect(server.sent('GET /publications/pub-1/suggestions')).toHaveLength(1);
      expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
      await waitFor(() => expect(button('Concluir')).toBeEnabled());
    });

    test('quem passa para a próxima no meio da espera desiste: nada é perguntado nem concluído', async () => {
      const { answers, arrive } = slow();
      await open({}, { ...answers, 'GET /publications/pub-2': detail({ id: 'pub-2' }) });
      await ready();
      await waitFor(() => expect(button('Próxima publicação')).toBeEnabled());
      const asked = answerAlert('Concluir sem atividades');
      await press('Concluir');
      await press('Próxima publicação');
      expect(screen).toHavePathname('/publicacoes/pub-2');
      await arrive();
      await act(async () => undefined);
      expect(asked).toEqual([]);
      expect(server.sent('POST /publications/pub-1/complete')).toHaveLength(0);
    });
  });

  test('dispensa, e restaurar devolve as ações de sempre', async () => {
    await open({}, { 'GET /publications/:id/neighbors': { previousId: null, nextId: null } });
    await ready();
    answerAlert('Dispensar');
    await press('Dispensar');
    expect(
      await screen.findByText('Publicação dispensada. Ela fica em Dispensadas e pode ser restaurada.'),
    ).toBeTruthy();
    expect(button('Voltar para a lista')).toBeTruthy();
    await press('Restaurar');
    expect(await screen.findByText('A publicação voltou para Recebidas.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Concluir' })).toBeTruthy();
    expect(button('Restaurar')).toBeNull();
  });

  test('"não é do escritório" exclui e segue para a vizinha', async () => {
    await open({}, { 'POST /publications/pub-1/exclude': { id: 'pub-1', excluded: true } });
    await ready();
    await waitFor(() => expect(button('Próxima publicação')).toBeEnabled());
    const asked = answerAlert('Excluir do aplicativo');
    await menu('Não é do escritório');
    await waitFor(() => expect(screen).toHavePathname('/publicacoes/pub-2'));
    expect(asked[0]).toContain('Esta publicação não é do escritório?');
    expect(server.sent('POST /publications/pub-1/exclude')).toHaveLength(1);
    expect(await screen.findByText('A publicação foi excluída do aplicativo.')).toBeTruthy();
  });

  test('outra pessoa concluiu antes: avisa e mostra a situação atual', async () => {
    await open(
      {},
      {
        'POST /publications/pub-1/complete': () => {
          treated('ASSIGNED')();
          return new Refusal(409, 'PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi concluída.');
        },
      },
    );
    await ready();
    await press('Concluir');
    expect(await screen.findByText('Esta publicação já foi concluída.')).toBeTruthy();
    expect(await screen.findByText('Concluída por Carla Mendes em 22/12/2026, 10:05')).toBeTruthy();
  });

  test('aberta já concluída não tem barra de tratamento', async () => {
    await open({
      status: 'ASSIGNED',
      matter: MATTER,
      treatedByName: 'Rafael Costa',
      treatedAt: '2026-12-22T13:05:00.000Z',
    });
    await ready();
    expect(screen.getByText('Concluída')).toBeTruthy();
    expect(screen.getByText('Nenhuma atividade criada a partir desta publicação.')).toBeTruthy();
    for (const name of ['Concluir', 'Dispensar', 'Restaurar', 'Trocar', 'Ir para a próxima'])
      expect(button(name)).toBeNull();
    // Sem lista de origem, as vizinhas são as da própria situação.
    expect(server.sent('GET /publications/pub-1/neighbors')[0].query.get('status')).toBe('ASSIGNED');
    expect(server.sent('GET /publications/pub-1/suggestions')).toHaveLength(0);
    await fireEvent.press(screen.getByText('Ver publicações do processo'));
    expect(screen).toHavePathname('/processos/p1');
    expect(screen).toHaveSearchParams({ id: 'p1', secao: 'publicacoes' });
  });

  test('anterior e próxima ficam na barra, no lugar da tela atual', async () => {
    await open();
    await ready();
    await waitFor(() => expect(button('Publicação anterior')).toBeEnabled());
    await press('Publicação anterior');
    expect(screen).toHavePathname('/publicacoes/pub-0');
  });
});

describe('processo', () => {
  test('vincula ao processo de mesmo número com um toque', async () => {
    await open(
      { matterSuggestion: MATTER },
      {
        'POST /publications/pub-1/link': () =>
          (stored = { ...stored, matter: MATTER, matterSuggestion: null }),
      },
    );
    await ready();
    expect(screen.getByText(/^Ficha 0012 - 1000123/)).toBeTruthy();
    await press('Vincular a este processo');
    expect(
      await screen.findByText('Publicação vinculada ao processo Marina Prates x Banco Aurora S.A..'),
    ).toBeTruthy();
    expect(server.sent('POST /publications/pub-1/link')[0].body).toEqual({ matterId: 'p1' });
    expect(await screen.findByText(/^A publicação está vinculada ao processo/)).toBeTruthy();
    // Vincular não conclui.
    expect(button('Concluir')).toBeTruthy();
  });

  test('escolhe outro na pesquisa; a recusa do servidor aparece no campo', async () => {
    await open(
      { matter: MATTER },
      {
        'GET /suggest': [
          { id: 'p2', label: 'Loja Central x Otávio Lemos', sublabel: 'Ficha 0020 · Extrajudicial' },
        ],
        'POST /publications/pub-1/link': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'matterId', message: 'Processo não encontrado.' }],
        }),
      },
    );
    await ready();
    await press('Trocar');
    await fireEvent.press(await screen.findByText('Loja Central x Otávio Lemos'));
    await press('Vincular');
    expect(await screen.findByText('Processo não encontrado.')).toBeTruthy();
    expect(server.sent('POST /publications/pub-1/link')[0].body).toEqual({ matterId: 'p2' });
    await press('Cancelar');
    expect(button('Trocar')).toBeTruthy();
    expect(screen.queryByText('Processo não encontrado.')).toBeNull();
  });

  test('sem processo com o número, cadastra um já com ele', async () => {
    await open();
    await ready();
    expect(button('Vincular')).toBeDisabled();
    await fireEvent.press(screen.getByText('Cadastrar processo'));
    expect(screen).toHavePathname('/processos/novo');
    expect(screen).toHaveSearchParams({
      publicacao: 'pub-1',
      publicacaoNome: 'Publicação de 21/12/2026 · TJSP',
      cnj: '10001236420268260100',
    });
  });
});

describe('atividades', () => {
  test('mostra as sugestões, as já criadas e as que a pessoa não vê', async () => {
    await open(
      {
        matter: MATTER,
        activities: [
          activity(),
          activity({ id: 'a2', type: 'TASK', title: 'Ligar para a cliente', status: 'DONE' }),
        ],
        activitiesCount: 3,
      },
      { 'GET /publications/:id/suggestions': { suggestions: [DEADLINE] } },
    );
    expect(await screen.findByText('Prazo para réplica')).toBeTruthy();
    expect(screen.getByText('Prazo · Vence em 12/02/2027')).toBeTruthy();
    expect(screen.getByText('Já criadas')).toBeTruthy();
    expect(screen.getByText('Vence em 12/02/2027 · Rafael Costa')).toBeTruthy();
    expect(screen.getByText('Mais 1 atividade que você não tem acesso para ver.')).toBeTruthy();
    await press('Revisar e criar a atividade');
    expect(screen).toHavePathname('/publicacoes/pub-1/atribuir');
  });

  test('as que acabaram de ser criadas não aparecem como sem acesso enquanto não chegam', async () => {
    await open({ matter: MATTER });
    await ready();
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    server.on({
      // Quem conclui recebe a contagem nova antes da lista das atividades.
      'POST /publications/pub-1/complete': () => {
        const item = treated('ASSIGNED')();
        stored = { ...stored, activities: [activity()], activitiesCount: 1 };
        return { ...item, activitiesCount: 1 };
      },
      'GET /publications/pub-1': async () => {
        await arrived;
        return stored;
      },
    });
    await press('Concluir');
    expect(await screen.findByText('Publicação concluída.')).toBeTruthy();
    expect(screen.queryByText(/não tem acesso para ver/)).toBeNull();
    await act(async () => arrive());
    expect(await screen.findByText('Apresentar réplica')).toBeTruthy();
    expect(screen.queryByText(/não tem acesso para ver/)).toBeNull();
  });

  test('abre a atividade criada', async () => {
    await open({ activities: [activity()], activitiesCount: 1 });
    await ready();
    await press(/^Prazo: Apresentar réplica, Vence em/);
    expect(screen).toHavePathname('/atividades/a1');
  });

  test('o "+" cria uma avulsa ligada à publicação e ao processo', async () => {
    await open({ matter: MATTER });
    await ready();
    const shown = answerMenu('Audiência');
    await press('Adicionar atividade sem concluir a publicação');
    expect(shown[0]).toEqual(['Prazo', 'Audiência', 'Tarefa', 'Evento', 'Cancelar']);
    expect(screen).toHavePathname('/atividades/nova');
    expect(screen).toHaveSearchParams({
      tipo: 'HEARING',
      processo: 'p1',
      processoNome: 'Marina Prates x Banco Aurora S.A.',
      publicacao: 'pub-1',
      publicacaoNome: 'Publicação de 21/12/2026 · TJSP',
      descricao: 'Criada a partir da publicação de 21/12/2026 (TJSP).',
    });
  });

  test('dispensada não oferece criar atividades', async () => {
    await open({ status: 'REJECTED' });
    await ready();
    expect(button('Adicionar atividade')).toBeNull();
    expect(button('Restaurar')).toBeTruthy();
  });

  test('a leitura do texto falhou: fica só o botão de criar à mão', async () => {
    await open({}, { 'GET /publications/:id/suggestions': new Refusal(500) });
    await ready();
    await waitFor(() => expect(button('Criar atividades')).toBeEnabled());
    expect(screen.queryByText('Sugestões a partir do texto')).toBeNull();
  });
});

describe('cartão do Assistente', () => {
  const on = { 'GET /captain/status': ASSISTANT_ON };

  test('some quando o escritório não tem o Assistente', async () => {
    await open();
    await ready();
    expect(screen.queryByText('Assistente')).toBeNull();
    expect(server.sent('GET /captain/publications/pub-1/triage')).toHaveLength(0);
  });

  test('mostra a leitura guardada, abre o resto e leva as sugestões ao formulário', async () => {
    await open({}, { ...on, 'GET /captain/publications/:id/triage': { triage: analysis() } });
    expect(await screen.findByText('Intimação para réplica')).toBeTruthy();
    expect(screen.getByText('Réplica à contestação · vence em 12/02/2027')).toBeTruthy();
    expect(
      screen.getByText('Análise automática do Assistente, 21/12/2026, 15:25. Confira antes de usar.'),
    ).toBeTruthy();
    expect(screen.queryByText('Pontos de atenção')).toBeNull();
    await press('Ver análise completa');
    expect(screen.getByText('Pontos de atenção')).toBeTruthy();
    expect(screen.getByText('CPC, art. 351.')).toBeTruthy();
    expect(button('Conversar sobre esta publicação')).toBeTruthy();
    await press('Adicionar atividade');
    expect(screen).toHavePathname('/publicacoes/pub-1/atribuir');
    expect(screen).toHaveSearchParams({ id: 'pub-1', origem: 'assistente' });
  });

  test('o menu leva a publicação para uma conversa', async () => {
    await open({}, { ...on, 'GET /captain/publications/:id/triage': { triage: null } });
    await screen.findByText('Resumir e sugerir prazo');
    expect(await menu()).toContain('Perguntar ao Assistente');
  });

  test('sem leitura guardada, pede uma e mostra o resultado', async () => {
    await open(
      {},
      {
        ...on,
        'GET /captain/publications/:id/triage': { triage: null },
        'POST /captain/tasks/publications/:id': analysis({ automatic: false }),
      },
    );
    expect(await screen.findByText('Resumo, providência e prazo sugerido, para você conferir.')).toBeTruthy();
    await press('Resumir e sugerir prazo');
    expect(await screen.findByText('Intimação para réplica')).toBeTruthy();
    expect(screen.getByText('Gerado pelo Assistente. Confira antes de usar.')).toBeTruthy();
    expect(server.sent('POST /captain/tasks/publications/pub-1')).toHaveLength(1);
  });

  test('concluída não oferece criar atividades pela leitura', async () => {
    await open(
      { status: 'ASSIGNED' },
      { ...on, 'GET /captain/publications/:id/triage': { triage: analysis() } },
    );
    expect(await screen.findByText('Intimação para réplica')).toBeTruthy();
    expect(button('Adicionar atividade')).toBeTruthy(); // o "+" do cartão Atividades
    expect(screen.getAllByRole('button', { name: 'Adicionar atividade' })).toHaveLength(1);
  });

  test('segredo de justiça: diz por que o Assistente não lê', async () => {
    const reason =
      'Processo em segredo de justiça: o Assistente fica desligado para ele e para as publicações e andamentos dele.';
    await open(
      {},
      { ...on, 'GET /captain/publications/:id/triage': new Refusal(422, 'CAPTAIN_SECRECY', reason) },
    );
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(button('Resumir e sugerir prazo')).toBeNull();
    // Nem o menu oferece a conversa, que gastaria créditos para dizer o mesmo.
    expect(await menu()).not.toContain('Perguntar ao Assistente');
  });
});
