import {
  ANALYSIS,
  COMPARISON,
  EMPTY_OVERVIEW,
  MEMBERS,
  OVERVIEW,
  PERSONAL,
  STRATEGIC,
} from '../dados/inicio';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { DashboardsScreen } from '@/features/paineis/DashboardsScreen';
import { todayIso } from '@/lib/format';

const open = (
  section = '',
  answers: Record<string, unknown> = {},
  { me }: { me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    `/paineis${section && `?secao=${section}`}`,
    { paineis: DashboardsScreen },
    {
      'GET /dashboards/overview': OVERVIEW,
      'GET /dashboards/strategic': STRATEGIC,
      'GET /dashboards/personal': PERSONAL,
      'GET /dashboards/compare': COMPARISON,
      'GET /dashboards/activities': ANALYSIS,
      'GET /lookups/members': MEMBERS,
      ...answers,
    },
    { me },
  );

const lastQuery = (path: string) => server.sent(`GET ${path}`).at(-1)!.query;

/** O gráfico só se desenha depois de medido. */
async function measureChart() {
  await fireEvent(await screen.findByTestId('grafico'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 240 } },
  });
}

const openFilters = async () => fireEvent.press(await screen.findByLabelText(/^Filtrar/));
/** O botão da folha de filtros vem depois do das folhas abertas dentro dela. */
const applyFilters = async () => fireEvent.press((await screen.findAllByText('Aplicar')).at(-1)!);
const applyChoice = async () => fireEvent.press((await screen.findAllByText('Aplicar'))[0]);

test('Visão geral mostra os atrasados por pessoa, a movimentação e os processos ativos', async () => {
  await open();
  expect(await screen.findByLabelText('Carla Mendes: 4, 3 prazos, 1 audiência')).toBeTruthy();
  expect(screen.getByLabelText('Equipe Triagem: 2, 1 prazo, 1 tarefa')).toBeTruthy();
  expect(screen.getByText('1.197')).toBeTruthy();
  expect(screen.getByText('+10,7%')).toBeTruthy();
  expect(screen.getByText('-3,2%')).toBeTruthy();
  expect(screen.getByText('Hoje: 1 processo judicial ativo e 5 extrajudiciais.')).toBeTruthy();
  expect(lastQuery('/dashboards/overview').get('period')).toBe('30');
  expect(server.missing).toEqual([]);
});

test('tocar numa pessoa mostra o que compõe a barra', async () => {
  await open();
  await fireEvent.press(await screen.findByLabelText('Carla Mendes: 4, 3 prazos, 1 audiência'));
  expect(screen.getByText('3 prazos, 1 audiência')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Carla Mendes: 4, 3 prazos, 1 audiência'));
  expect(screen.queryByText('3 prazos, 1 audiência')).toBeNull();
});

test('o gráfico se lê e se percorre pelo VoiceOver, da coluna mais recente para trás', async () => {
  await open();
  const chart = await screen.findByLabelText('Gráfico: andamentos por semana, de 05/10 a 26/10');
  expect(chart).toHaveAccessibilityValue({ text: '26/10: Andamentos 6' });
  await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  expect(chart).toHaveAccessibilityValue({ text: '19/10: Andamentos 4' });
  await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(chart).toHaveAccessibilityValue({ text: '26/10: Andamentos 6' });
});

test('tocar numa coluna mostra os valores dela; por mês, as colunas mudam', async () => {
  await open();
  await measureChart();
  await fireEvent.press(screen.getByTestId('coluna-s3', { includeHiddenElements: true }));
  expect(screen.getByLabelText('Gráfico: andamentos por semana, de 05/10 a 26/10')).toHaveAccessibilityValue({
    text: '19/10: Andamentos 4',
  });
  await fireEvent.press(screen.getByLabelText('Por mês'));
  expect(screen.getByLabelText('Gráfico: andamentos por mês, de nov/26 a dez/26')).toHaveAccessibilityValue({
    text: 'dez/26: Andamentos 10',
  });
});

test('os mesmos dados abrem em linhas', async () => {
  await open();
  await fireEvent.press(await screen.findByLabelText('Ver dados: Movimentação de processos do escritório'));
  expect(await screen.findByText('Andamentos por semana.')).toBeTruthy();
  expect(screen.getByLabelText('Semana de 26/10: 6')).toBeTruthy();
});

test('o período muda a consulta, e o cliente filtra o painel', async () => {
  await open('', {
    'GET /suggest': [{ id: 'c1', label: 'Marina Prates', sublabel: 'Cliente', isClient: true }],
  });
  await fireEvent.press(await screen.findByText('Últimos 30 dias'));
  await fireEvent.press(await screen.findByText('Últimos 90 dias'));
  await waitFor(() => expect(lastQuery('/dashboards/overview').get('period')).toBe('90'));

  await openFilters();
  await fireEvent.press(await screen.findByText('Todos os clientes'));
  await fireEvent.press(await screen.findByLabelText('Marina Prates, Cliente'));
  await applyFilters();
  await waitFor(() => expect(lastQuery('/dashboards/overview').get('clientId')).toBe('c1'));
  expect(server.sent('GET /suggest')[0].query.get('type')).toBe('client');
  await fireEvent.press(await screen.findByLabelText('Remover Cliente: Marina Prates'));
  await waitFor(() => expect(screen.queryByText('Cliente: Marina Prates')).toBeNull());
  expect(screen.getByLabelText('Filtrar')).toBeTruthy();
});

test('sem dados, cada cartão diz o que falta', async () => {
  await open('', { 'GET /dashboards/overview': EMPTY_OVERVIEW });
  expect(await screen.findByText('Nenhuma atividade atrasada.')).toBeTruthy();
  expect(screen.getByText('Nenhum processo ativo')).toBeTruthy();
  expect(screen.queryByLabelText(/^Ver dados/)).toBeNull();
});

test('a falha oferece tentar de novo', async () => {
  await open('', { 'GET /dashboards/overview': new Refusal(422) });
  const retry = await screen.findByText('Tentar novamente');
  server.on({ 'GET /dashboards/overview': OVERVIEW });
  await fireEvent.press(retry);
  expect(await screen.findByText('Atividades atrasadas do escritório')).toBeTruthy();
  expect(await screen.findByText('1.197')).toBeTruthy();
});

test('Gestão estratégica mostra oito pessoas e abre a lista completa', async () => {
  await open('gestao');
  expect(await screen.findByLabelText('Bruno Teles: 5')).toBeTruthy();
  expect(screen.getByLabelText('Carla Mendes: 25 (62,5%)')).toBeTruthy();
  expect(screen.getByText('40 processos ativos, independentemente do período.')).toBeTruthy();
  expect(screen.getByText('Nenhuma atividade concluída no período')).toBeTruthy();
  expect(screen.queryByText('Pessoa 9')).toBeNull();
  await fireEvent.press(screen.getByText('Ver todos (10)'));
  expect(await screen.findByLabelText('Pessoa 10: 1, 1 tarefa')).toBeTruthy();
  expect(lastQuery('/dashboards/strategic').get('period')).toBe('month');
});

test('com poucos responsáveis, a movimentação explica por que não aparece', async () => {
  await open('gestao', {
    'GET /dashboards/strategic': {
      ...STRATEGIC,
      movementByResponsible: { insufficient: true, items: [] },
    },
  });
  expect(
    await screen.findByText('São necessários ao menos 3 responsáveis com processos ativos.'),
  ).toBeTruthy();
});

test('período e responsáveis filtram a Gestão estratégica, e as etiquetas tiram cada um', async () => {
  await open('gestao');
  await openFilters();
  await fireEvent.press((await screen.findAllByText('Este mês')).at(-1)!);
  await fireEvent.press(await screen.findByText('Este ano'));
  await fireEvent.press(await screen.findByText('Todos os responsáveis'));
  await fireEvent.press(await screen.findByLabelText('Bruno Teles'));
  await fireEvent.press(screen.getByLabelText('Lia Prado'));
  await applyChoice();
  await applyFilters();
  await waitFor(() => expect(lastQuery('/dashboards/strategic').get('period')).toBe('year'));
  expect(lastQuery('/dashboards/strategic').getAll('responsibleIds')).toEqual(['u-bruno', 'u-lia']);
  expect(await screen.findByLabelText('Filtrar (2)')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('Remover Período: Este ano'));
  await fireEvent.press(await screen.findByLabelText('Remover Responsável: Bruno Teles'));
  await waitFor(() => expect(lastQuery('/dashboards/strategic').getAll('responsibleIds')).toEqual(['u-lia']));
  expect(lastQuery('/dashboards/strategic').get('period')).toBe('month');
});

test('Estatísticas pessoais mostram os doze meses, sem filtros', async () => {
  await open('pessoais');
  expect(
    await screen.findByLabelText('Gráfico: atividades concluídas por mês, de nov/26 a dez/26'),
  ).toHaveAccessibilityValue({ text: 'dez/26: Prazos 6, Audiências 7, Eventos 3, Tarefas 13' });
  expect(screen.queryByText('Filtrar')).toBeNull();
});

test('Análise de atividades começa pela semana', async () => {
  await open('atividades');
  expect(await screen.findByLabelText('Lia Prado: 3, 1 prazo, 2 tarefas')).toBeTruthy();
  expect(screen.getByText('Nenhuma atividade concluída nos últimos 3 meses')).toBeTruthy();
  expect(lastQuery('/dashboards/activities').get('period')).toBe('week');
});

test('Comparativo mostra o período, os sete números e as linhas por responsável', async () => {
  await open('comparativo');
  expect(
    await screen.findByText('01/12/2026 a 22/12/2026 (22 dias), comparado a 09/11/2026 a 30/11/2026.'),
  ).toBeTruthy();
  expect(screen.getByLabelText('Atividades concluídas: 9. +12,5%, antes 8')).toBeTruthy();
  expect(screen.getByLabelText('Prazos cumpridos: 13. sem base, antes 0')).toBeTruthy();
  expect(screen.getByLabelText('Atividades criadas: 1.252. 0%, antes 1.252')).toBeTruthy();
  expect(screen.getByText('Carla Mendes')).toBeTruthy();
  expect(screen.getByLabelText('Atividades concluídas: 12, +20%')).toBeTruthy();
  expect(screen.getByLabelText('Prazos cumpridos: 6, sem base')).toBeTruthy();
  const query = lastQuery('/dashboards/compare');
  expect([query.get('from'), query.get('to')]).toEqual([`${todayIso().slice(0, 7)}-01`, todayIso()]);
});

test('o Comparativo separa pessoas de equipes e aceita um período próprio', async () => {
  await open('comparativo', {
    'GET /suggest': [
      { id: 'u-bruno', label: 'Bruno Teles', sublabel: 'bruno@exemplo.com.br', kind: 'USER' },
      { id: 't-triagem', label: 'Triagem', sublabel: 'Equipe · 2 membros', kind: 'TEAM' },
    ],
  });
  await openFilters();
  await fireEvent.press(await screen.findByText('Este mês'));
  await fireEvent.press(await screen.findByText('Outro período'));
  expect(await screen.findByText('De')).toBeTruthy();
  expect(screen.getByText('Até')).toBeTruthy();
  await fireEvent.press(screen.getByText('Todo o escritório'));
  await fireEvent.press(await screen.findByLabelText('Bruno Teles, bruno@exemplo.com.br'));
  await fireEvent.press(screen.getByLabelText('Triagem, Equipe · 2 membros'));
  await fireEvent.press(screen.getByText('Concluir'));
  await applyFilters();
  await waitFor(() => expect(lastQuery('/dashboards/compare').getAll('userIds')).toEqual(['u-bruno']));
  expect(lastQuery('/dashboards/compare').getAll('teamIds')).toEqual(['t-triagem']);
  expect(await screen.findByText('Equipe: Triagem')).toBeTruthy();
  expect(screen.getByText('Responsável: Bruno Teles')).toBeTruthy();
});

test('sem nada no período, o Comparativo sugere outro', async () => {
  await open('comparativo', { 'GET /dashboards/compare': { ...COMPARISON, rows: [] } });
  expect(await screen.findByText('Nada no período')).toBeTruthy();
});

test('as abas trocam o painel e guardam a escolha no endereço', async () => {
  await open();
  await fireEvent.press(await screen.findByRole('tab', { name: 'Análise de atividades' }));
  expect(screen).toHavePathnameWithParams('/paineis?secao=atividades');
  expect(await screen.findByText('Atividades a concluir')).toBeTruthy();
});

test('sem o recurso, nada é consultado e a tela explica', async () => {
  await open('', {}, { me: person({ features: { reports: false } }) });
  expect(await screen.findByText('Função não disponível')).toBeTruthy();
  expect(server.requests.filter(({ path }) => path.startsWith('/dashboards'))).toEqual([]);
});
