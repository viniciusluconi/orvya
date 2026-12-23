import { router, Stack, type Href } from 'expo-router';
import { View } from 'react-native';
import { NO_CREDITS, status } from '../dados/assistente';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { ContactAssistantCard, MatterAssistantCard } from '@/features/assistente/cards';
import { useAskAssistant, type Subject } from '@/features/assistente/open';
import { Button } from '@/components/Button';

const SUMMARY = {
  result: {
    summary: 'Ação de cobrança em fase de instrução.',
    current: 'Aguarda a audiência.',
    timeline: [
      { date: '2026-03-02', event: 'Distribuição da ação' },
      { date: null, event: 'Audiência designada' },
    ],
    nextSteps: ['Confirmar as testemunhas'],
    attention: ['Procuração vence em janeiro'],
  },
  notes: ['Foram lidos os 40 andamentos mais recentes.'],
  model: 'motor-interno-1',
};

const topic = (n: number) => ({
  title: `Assunto ${n}`,
  detail: `Detalhe ${n}`,
  action: `Ação ${n}`,
  sources: [{ type: 'MATTER', id: `m${n}`, label: `Processo ${n}`, link: `/app/matters/m${n}` }],
});
const INSIGHTS = {
  insight: {
    topics: [1, 2, 3, 4].map(topic),
    notes: [],
    model: 'motor-interno-1',
    at: '2026-12-20T15:30:00Z',
  },
  stale: false,
  pending: [
    {
      id: 'a1',
      type: 'TASK',
      title: 'Enviar procuração',
      date: '2026-12-10',
      overdue: true,
      link: '/app/calendar?activity=a1',
    },
  ],
  overdueCharges: [
    { id: 'f1', number: 12, dueDate: '2026-12-05', value: '350.00', link: '/app/financial/bills?bill=f1' },
  ],
};
const EMPTY = { insight: null, stale: false, pending: [], overdueCharges: null };

const Matter = () => (
  <View>
    <MatterAssistantCard matterId="m1" title="Marina x Horizonte" />
  </View>
);
const Secret = () => <MatterAssistantCard matterId="m1" secrecy />;
const Contact = () => <ContactAssistantCard contactId="c9" />;

const open = (Screen: () => React.ReactNode, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/ficha',
    { _layout: Stack, ficha: Screen },
    { 'GET /captain/status': status(), ...answers },
    {
      others: ['assistente/nova', 'processos/[id]', 'atividades/[id]', 'financeiro/faturas/[id]', 'perfil'],
      ...options,
    },
  );

const TASK = 'POST /captain/tasks/matters/m1';
const READ_ONLY = { me: person({ tenant: { readOnly: true } }) };

describe('resumo do processo', () => {
  test('resume a pedido e leva para a conversa sobre o processo', async () => {
    let finish!: (value: unknown) => void;
    await open(Matter, { [TASK]: () => new Promise((resolve) => (finish = resolve)) });
    expect(await screen.findByText('Assistente')).toBeTruthy();
    await fireEvent.press(screen.getByText('Resumir processo'));
    expect(await screen.findByText('Lendo os andamentos e as publicações…')).toBeTruthy();
    await waitFor(() => expect(server.sent(TASK)).toHaveLength(1));
    await act(async () => finish(SUMMARY));
    expect(await screen.findByText('Ação de cobrança em fase de instrução.')).toBeTruthy();
    expect(screen.getByText('Situação atual: Aguarda a audiência.')).toBeTruthy();
    expect(screen.getByText('02/03/2026 · Distribuição da ação')).toBeTruthy();
    expect(screen.getByText('Sem data · Audiência designada')).toBeTruthy();
    expect(screen.getByText('Confirmar as testemunhas')).toBeTruthy();
    expect(screen.getByText('Procuração vence em janeiro')).toBeTruthy();
    expect(screen.getByText('Foram lidos os 40 andamentos mais recentes.')).toBeTruthy();
    expect(screen.getByText('Gerado pelo Assistente. Confira antes de usar.')).toBeTruthy();
    expect(screen.queryByText(/motor-interno/)).toBeNull();
    // Cada resumo gasta créditos: a situação é lida de novo.
    await waitFor(() => expect(server.sent('GET /captain/status')).toHaveLength(2));

    await fireEvent.press(screen.getByText('Conversar sobre este processo'));
    expect(screen).toHavePathname('/assistente/nova');
    expect(screen).toHaveSearchParams({ processo: 'm1', processoNome: 'Marina x Horizonte' });
    expect(server.missing).toEqual([]);
  });

  test('o pedido continua quando a pessoa sai, e o resultado espera por ela', async () => {
    let finish!: (value: unknown) => void;
    await open(Matter, { [TASK]: () => new Promise((resolve) => (finish = resolve)) });
    await fireEvent.press(await screen.findByText('Resumir processo'));
    await waitFor(() => expect(server.sent(TASK)).toHaveLength(1));
    await act(async () => router.replace('/perfil'));
    await act(async () => finish(SUMMARY));
    await act(async () => router.replace('/ficha' as Href));
    expect(await screen.findByText('Ação de cobrança em fase de instrução.')).toBeTruthy();
    expect(server.sent(TASK)).toHaveLength(1);
  });

  test('a recusa mostra o motivo, sem o nome do fornecedor, e deixa tentar de novo', async () => {
    await open(Matter, { [TASK]: new Refusal(502, 'UPSTREAM_ERROR', 'O Claude Code não respondeu.') });
    await fireEvent.press(await screen.findByText('Resumir processo'));
    expect(
      await screen.findByText('O Assistente não conseguiu responder agora. Tente de novo.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Claude/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Resumir processo' })).toBeEnabled();
  });

  test('segredo de justiça: explica por que o Assistente fica desligado', async () => {
    await open(Secret);
    expect(
      await screen.findByText('Processo em segredo de justiça: o Assistente fica desligado para ele.'),
    ).toBeTruthy();
    expect(screen.queryByText('Resumir processo')).toBeNull();
  });

  test('sem créditos: o botão desliga e o motivo não fala em comprar', async () => {
    await open(Matter, { 'GET /captain/status': NO_CREDITS });
    expect(
      await screen.findByText(
        'O limite de uso do Assistente deste mês foi atingido. Ele volta no dia 1º do próximo mês.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resumir processo' })).toBeDisabled();
  });

  test('some no escritório sem o Assistente e no modo somente leitura', async () => {
    await open(Matter, { 'GET /captain/status': { available: false } });
    await waitFor(() => expect(server.sent('GET /captain/status')).toHaveLength(1));
    expect(screen.queryByText('Assistente')).toBeNull();
  });

  test('no modo somente leitura não há o que pedir', async () => {
    await open(Matter, {}, READ_ONLY);
    await waitFor(() => expect(server.sent('GET /captain/status')).toHaveLength(1));
    expect(screen.queryByText('Resumir processo')).toBeNull();
  });
});

describe('assuntos do cliente', () => {
  const STORED = 'GET /captain/contacts/c9/insights';
  const GENERATE = 'POST /captain/tasks/contacts/c9';

  test('mostra os primeiros assuntos, as pendências e as cobranças, e abre cada registro', async () => {
    await open(Contact, { [STORED]: INSIGHTS });
    expect(await screen.findByText('Assunto 1')).toBeTruthy();
    expect(screen.getByText('Ação sugerida: Ação 3')).toBeTruthy();
    expect(screen.queryByText('Assunto 4')).toBeNull();
    await fireEvent.press(screen.getByText('Ver todos'));
    expect(screen.getByText('Assunto 4')).toBeTruthy();
    expect(
      screen.getByText('Gerado pelo Assistente em 20/12/2026, 12:30. Confira antes de usar.'),
    ).toBeTruthy();
    expect(screen.getByText('Vencida')).toBeTruthy();
    expect(screen.getByText(/^Fatura 12 R\$.350,00 · venceu em 05\/12\/2026$/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Processo 2'));
    expect(screen).toHavePathname('/processos/m2');
    await act(async () => router.back());
    await fireEvent.press(screen.getByText(/^Enviar procuração/));
    expect(screen).toHavePathname('/atividades/a1');
    expect(server.missing).toEqual([]);
  });

  test('gera a pedido, e "Refazer" troca o que está guardado', async () => {
    let version = 1;
    await open(Contact, {
      [STORED]: { ...EMPTY, stale: true },
      [GENERATE]: () => ({ ...INSIGHTS, insight: { ...INSIGHTS.insight, topics: [topic(version++)] } }),
    });
    expect(
      await screen.findByText(
        'Os processos ou atendimentos deste cliente mudaram desde a última vez. Gere de novo.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('Gerar insights do cliente'));
    expect(await screen.findByText('Assunto 1')).toBeTruthy();
    await fireEvent.press(screen.getByText('Refazer'));
    expect(await screen.findByText('Assunto 2')).toBeTruthy();
    expect(screen.queryByText('Assunto 1')).toBeNull();
    expect(server.sent(GENERATE)).toHaveLength(2);
  });

  test('sem conseguir ler o que está guardado, deixa tentar de novo', async () => {
    let fails = true;
    await open(Contact, {
      [STORED]: () => (fails ? new Refusal(500, 'INTERNAL', 'Tente mais tarde.') : INSIGHTS),
    });
    await screen.findByText('Tentar novamente');
    fails = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Assunto 1')).toBeTruthy();
  });

  test('no modo somente leitura, lê o que está guardado e não pede de novo', async () => {
    await open(Contact, { [STORED]: INSIGHTS }, READ_ONLY);
    expect(await screen.findByText('Assunto 1')).toBeTruthy();
    expect(screen.queryByText('Refazer')).toBeNull();
  });

  test('no modo somente leitura e sem nada guardado, o cartão não aparece', async () => {
    await open(Contact, { [STORED]: EMPTY }, READ_ONLY);
    await waitFor(() => expect(server.sent(STORED)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('Assistente')).toBeNull());
  });
});

describe('"Perguntar ao Assistente" no menu dos registros', () => {
  const subject = (type: Subject['type']): Subject => ({ type, id: 'x1', label: 'Nome do registro' });
  const Menu = () => {
    const ask = useAskAssistant();
    return (['consultation', 'activity', 'document'] as const).map((type) => {
      const { label, hidden, onPress } = ask(subject(type));
      return hidden ? null : <Button key={type} title={`${label}: ${type}`} onPress={onPress} />;
    });
  };

  test.each([
    ['consultation', { atendimento: 'x1', atendimentoNome: 'Nome do registro' }],
    ['activity', { atividade: 'x1', atividadeNome: 'Nome do registro' }],
    ['document', { documento: 'x1', documentoNome: 'Nome do registro' }],
  ])('%s: a conversa abre com o registro', async (type, params) => {
    await open(Menu);
    await fireEvent.press(await screen.findByText(`Perguntar ao Assistente: ${type}`));
    expect(screen).toHavePathname('/assistente/nova');
    expect(screen).toHaveSearchParams(params);
  });

  test('some quando a conversa está desligada no escritório', async () => {
    const features = { ...status().features!, copilot: false };
    await open(Menu, { 'GET /captain/status': status({ features }) });
    await waitFor(() => expect(server.sent('GET /captain/status')).toHaveLength(1));
    expect(screen.queryByText(/^Perguntar ao Assistente/)).toBeNull();
  });
});
