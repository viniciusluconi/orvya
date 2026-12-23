import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { answerAlert, CNJ, CNJ_MASKED, demands, matterDetail, party } from '../dados/processos';
import {
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';
import { DemandsCard } from '@/features/processos/DemandsCard';
import { DemandFormScreen } from '@/features/processos/formularios/DemandFormScreen';
import { EditMatterScreen } from '@/features/processos/formularios/EditMatterScreen';
import { InstanceFormScreen } from '@/features/processos/formularios/InstanceFormScreen';
import type { MatterDetail } from '@/features/processos/types';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';

const CLIENT = party();
const matter = (changes: Partial<MatterDetail> = {}) => matterDetail({ id: 'm1', ...changes });

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const choose = async (field: string | RegExp, option: string) => {
  await press(field);
  await fireEvent.press((await screen.findAllByText(option)).at(-1)!);
};

/** Título e texto da última pergunta feita. */
const asked = (alert: ReturnType<typeof answerAlert>) => alert.mock.calls.at(-1)!.slice(0, 2).join(' ');

afterEach(() => jest.restoreAllMocks());

describe('edição do processo', () => {
  const open = (group: string, saved = matter(), answers: Record<string, unknown> = {}, options = {}) =>
    openScreen(
      `/processos/m1/editar?grupo=${group}`,
      { 'processos/[id]/editar': EditMatterScreen },
      { 'GET /matters/m1': saved, 'PUT /matters/m1': saved, 'GET /suggest': [], ...answers },
      { others: ['inicio'], ...options },
    );
  const put = () => server.sent('PUT /matters/m1')[0];

  test('valores: mostra só os campos do grupo e envia o processo inteiro com a versão', async () => {
    await open('values');
    expect((await screen.findByLabelText('Valor da causa')).props.value).toBe('144.177,30');
    expect(screen.getByText('Marina Prates x Banco Aurora S.A.')).toBeTruthy();
    for (const label of ['Número do processo', 'Assunto', 'Responsável, obrigatório'])
      expect(screen.queryByLabelText(label)).toBeNull();
    await type('Valor da condenação', '2500,50');
    await press('Salvar alterações');
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(put().headers['If-Match']).toBe('3');
    expect(put().body).toMatchObject({
      convictionValue: '2500.50',
      claimValue: '144177.3',
      cnjNumber: CNJ,
      courtDivision: '2ª Vara Cível de Santos/SP',
      subject: 'Juros abusivos em financiamento',
      notes: null,
      responsibleId: 'u-carla',
      parties: [{ contactId: 'c1', isMainClient: true }, { contactId: 'c2' }],
    });
    expect(server.missing).toEqual([]);
  });

  test('assunto e observações: no extrajudicial, o assunto se chama descrição', async () => {
    await open('notes', matter({ type: 'CASE', cnjNumber: null, court: null, courtId: null }));
    expect((await screen.findByLabelText('Descrição')).props.value).toBe('Juros abusivos em financiamento');
    await type('Observações', 'Novo recado.');
    await press('Salvar alterações');
    await waitFor(() => expect(server.sent('PUT /matters/m1')).toHaveLength(1));
    expect(put().body).toMatchObject({ type: 'CASE', notes: 'Novo recado.', cnjNumber: null });
  });

  test('partes: tirar o cliente impede salvar, com o erro no lugar', async () => {
    await open('parties');
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Marina Prates é cliente' }));
    await press('Salvar alterações');
    expect(await screen.findByText('Informe ao menos um cliente')).toBeTruthy();
    // Depois da recusa, cada mudança é conferida na hora.
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Banco Aurora S.A. é cliente' }));
    await waitFor(() => expect(screen.queryByText('Informe ao menos um cliente')).toBeNull());
    await press('Salvar alterações');
    await waitFor(() => expect(server.sent('PUT /matters/m1')).toHaveLength(1));
    expect((put().body as { parties: object[] }).parties).toMatchObject([
      { contactId: 'c1', isClient: false, isMainClient: false },
      { contactId: 'c2', isClient: true },
    ]);
  });

  test('partes: remove uma parte', async () => {
    await open('parties');
    await press('Banco Aurora S.A., Réu');
    await press('Remover parte');
    await waitFor(() => expect(screen.queryByText('Banco Aurora S.A.')).toBeNull());
    await press('Salvar alterações');
    await waitFor(() => expect(server.sent('PUT /matters/m1')).toHaveLength(1));
    expect((put().body as { parties: object[]; title: string }).title).toBe('Marina Prates');
  });

  test('alguém alterou antes: avisa, mantém o que foi digitado e só recarrega se a pessoa quiser', async () => {
    let version = 3;
    await open('values', matter(), {
      'GET /matters/m1': () => matter({ version, claimValue: version === 3 ? '144177.3' : '99000' }),
      'PUT /matters/m1': () => {
        version = 4;
        return new Refusal(
          409,
          'VERSION_CONFLICT',
          'Este registro foi alterado por outra pessoa. Recarregue a página e tente novamente.',
        );
      },
    });
    await screen.findByLabelText('Valor da condenação');
    await type('Valor da condenação', '2500,50');
    const alert = answerAlert('Continuar aqui');
    await press('Salvar alterações');
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(asked(alert)).toContain('Este registro foi alterado por outra pessoa.');
    expect(asked(alert)).not.toContain('página');
    expect(screen.getByLabelText('Valor da condenação').props.value).toBe('2.500,50');

    answerAlert('Recarregar');
    await press('Salvar alterações');
    await waitFor(() => expect(screen.getByLabelText('Valor da causa').props.value).toBe('99.000,00'));
    expect(screen.getByLabelText('Valor da condenação').props.value).toBe('');
  });

  test('processo importado sem cliente: pede para completar as partes junto do que se quer editar', async () => {
    await open('values', matter({ parties: [{ ...CLIENT, isClient: false, isMainClient: false }] }));
    expect(await screen.findByText('Complete as partes do processo')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Marina Prates é cliente' }));
    await type('Valor da condenação', '100,00');
    await press('Salvar alterações');
    await waitFor(() => expect(server.sent('PUT /matters/m1')).toHaveLength(1));
    expect(put().body).toMatchObject({
      convictionValue: '100.00',
      parties: [{ contactId: 'c1', isClient: true }],
    });
  });

  test('vinculado ao tribunal: número, tribunal e tipo ficam travados, com o motivo', async () => {
    await open('process', matter({ isMonitored: true }));
    expect(
      await screen.findByText(
        'Desvincule o processo do tribunal antes de alterar o número CNJ ou o tribunal.',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Número do processo').props.editable).toBe(false);
    expect(screen.getByLabelText('Tribunal').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Extrajudicial').props.accessibilityState.disabled).toBe(true);
    await type('Juízo', '8ª Vara Cível');
    await press('Salvar alterações');
    await waitFor(() => expect(server.sent('PUT /matters/m1')).toHaveLength(1));
    expect(put().body).toMatchObject({ courtDivision: '8ª Vara Cível', courtId: 'tj' });
  });

  test('mudar para extrajudicial pergunta antes', async () => {
    await open('process');
    const alert = answerAlert('Cancelar');
    await fireEvent.press(await screen.findByLabelText('Extrajudicial'));
    expect(asked(alert)).toContain('Alterar para extrajudicial?');
    expect(screen.getByLabelText('Número do processo')).toBeTruthy();
    answerAlert('Alterar tipo');
    await fireEvent.press(screen.getByLabelText('Extrajudicial'));
    await waitFor(() => expect(screen.queryByLabelText('Número do processo')).toBeNull());
  });

  test('um problema fora do grupo aberto diz qual é o campo', async () => {
    await open('notes', matter(), {
      'PUT /matters/m1': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'responsibleId', message: 'Responsável inválido' }],
      }),
    });
    await screen.findByLabelText('Assunto');
    await press('Salvar alterações');
    expect(await screen.findByText('Responsável: Responsável inválido')).toBeTruthy();
  });

  test('sem permissão, ou em escritório só para consulta, mostra o motivo', async () => {
    await open('values', matter({ permissions: { canEdit: false, canDelete: false } }));
    expect(await screen.findByText('Você não tem permissão para editar este processo.')).toBeTruthy();
    expect(screen.queryByLabelText('Valor da causa')).toBeNull();
  });

  test('escritório só para consulta não edita', async () => {
    await open('values', matter(), {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Sem acesso')).toBeTruthy();
  });
});

describe('recurso e desdobramento', () => {
  const INSTANCES = {
    root: { instance: 'FIRST' },
    items: [
      {
        id: 'i1',
        kind: 'APPEAL',
        parentId: null,
        instance: 'SECOND',
        courtId: 't1',
        court: { id: 't1', code: 'TJSP', name: 'Tribunal de Justiça - SP' },
        cnjNumber: null,
        status: 'ACTIVE',
        isMonitored: false,
      },
    ],
  };
  const PLAN = { limits: { monitoredLawsuits: 10 }, usage: { monitoredLawsuits: 3 } };
  const open = (
    kind: 'APPEAL' | 'INCIDENT',
    answers: Record<string, unknown> = {},
    plan: typeof PLAN | null = PLAN,
  ) =>
    openScreen(
      `/processos/m1/recurso?tipo=${kind}`,
      { 'processos/[id]/recurso': InstanceFormScreen },
      {
        'GET /matters/m1/instances': INSTANCES,
        'GET /suggest': [{ id: 't1', label: 'TJSP', sublabel: 'Tribunal de Justiça - SP' }],
        ...answers,
      },
      { others: ['inicio'], me: { ...person({}), plan } },
    );
  const sent = () => server.sent('POST /matters/m1/instances')[0].body;

  test('recurso pelo tribunal: confere, confirma o resumo e adiciona', async () => {
    await open('APPEAL', { 'POST /matters/m1/instances': { isMonitored: true, found: true } });
    await press('Adicionar recurso');
    expect(await screen.findByText('Tribunal, Tipo de pesquisa')).toBeTruthy();
    await choose('Tribunal, obrigatório', 'TJSP');
    await choose('Tipo de pesquisa, obrigatório', 'Pelo número do processo (CNJ)');
    await type('Número do processo', CNJ);
    await fireEvent.press(screen.getByLabelText('Acompanhar após cadastrar'));
    const alert = answerAlert('Adicionar recurso');
    await press('Adicionar recurso');
    expect(await screen.findByText('Recurso adicionado.')).toBeTruthy();
    expect(asked(alert)).toContain(`2º Grau · TJSP · ${CNJ_MASKED}`);
    expect(sent()).toEqual({
      kind: 'APPEAL',
      mode: 'AUTO',
      monitor: true,
      parentId: null,
      instance: 'SECOND',
      courtId: 't1',
      searchType: 'CNJ',
      cnjNumber: CNJ_MASKED,
    });
    // Recurso não pode ser de 1º grau e não escolhe a origem.
    expect(screen.queryByText('Desdobramento de')).toBeNull();
  });

  test('desdobramento manual, a partir de um recurso', async () => {
    await open('INCIDENT', { 'POST /matters/m1/instances': { isMonitored: false } });
    await fireEvent.press(await screen.findByLabelText('Adicionar manualmente'));
    await choose('Desdobramento de, obrigatório', 'Recurso · 2º Grau (TJSP)');
    await choose('Instância, obrigatório', '1º Grau');
    await choose('Tribunal, obrigatório', 'TJSP');
    answerAlert('Adicionar desdobramento');
    await press('Adicionar desdobramento');
    expect(await screen.findByText('Desdobramento adicionado.')).toBeTruthy();
    expect(sent()).toMatchObject({
      kind: 'INCIDENT',
      mode: 'MANUAL',
      parentId: 'i1',
      instance: 'FIRST',
      searchType: null,
      cnjNumber: null,
    });
  });

  test('desistir na confirmação não envia nada e mantém o formulário', async () => {
    await open('APPEAL');
    await fireEvent.press(await screen.findByLabelText('Adicionar manualmente'));
    await choose('Tribunal, obrigatório', 'TJSP');
    const alert = answerAlert('Cancelar');
    await press('Adicionar recurso');
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(server.sent('POST /matters/m1/instances')).toEqual([]);
    expect(screen).toHavePathname('/processos/m1/recurso');
  });

  test('sem vaga, avisa sem falar em plano; não encontrado no tribunal, o cadastro fica', async () => {
    await open(
      'APPEAL',
      { 'POST /matters/m1/instances': { isMonitored: false, found: false } },
      { limits: { monitoredLawsuits: 3 }, usage: { monitoredLawsuits: 3 } },
    );
    expect(
      await screen.findByText(
        'O escritório atingiu o limite de processos acompanhados. Você ainda pode consultar e cadastrar.',
      ),
    ).toBeTruthy();
    await choose('Tribunal, obrigatório', 'TJSP');
    await choose('Tipo de pesquisa, obrigatório', 'Pelo número de origem');
    answerAlert('Adicionar recurso');
    await press('Adicionar recurso');
    expect(
      await screen.findByText('Processo não localizado no tribunal. O cadastro foi salvo.'),
    ).toBeTruthy();
  });

  test('sem os números do escritório, não diz que as vagas acabaram', async () => {
    await open('APPEAL', {}, null);
    expect(await screen.findByText(/^A consulta não usa vagas/)).toBeTruthy();
    expect(screen.queryByText(/atingiu o limite/)).toBeNull();
  });

  test('a recusa do servidor aparece no campo', async () => {
    await open('APPEAL', {
      'POST /matters/m1/instances': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [
          { path: 'searchType', message: 'O processo não possui número para pesquisa de origem' },
          { path: 'courtId', message: 'Tribunal inválido' },
        ],
      }),
    });
    await choose('Tribunal, obrigatório', 'TJSP');
    await choose('Tipo de pesquisa, obrigatório', 'Pelo número de origem');
    answerAlert('Adicionar recurso');
    await press('Adicionar recurso');
    expect(await screen.findByText('O processo não possui número para pesquisa de origem')).toBeTruthy();
    expect(screen.getByText('Tribunal inválido')).toBeTruthy();
  });
});

describe('valor do processo', () => {
  const OPTIONS = {
    economicIndexes: [
      { value: 'IPCA', label: 'IPCA', hasSeries: true, lastMonth: '2026-09' },
      { value: 'OTN', label: 'OTN', hasSeries: false, lastMonth: null },
    ],
    riskTypes: [
      { value: 1, label: 'Provável' },
      { value: 2, label: 'Possível' },
    ],
  };
  const DEMAND = {
    id: 'd1',
    subject: 'Danos morais',
    originalValue: '10000',
    baseDate: '2025-01-01T00:00:00.000Z',
    indexCode: 'IPCA',
    interestType: 2,
    interestPct: '1.5',
    penaltyType: null,
    penaltyPct: null,
    risk: 1,
    riskLabel: 'Provável',
    provisionPct: '50',
    correctedValue: null,
    provisionValue: '5000.00',
    correctedProvisionValue: '5000.00',
  };
  const open = (search = '', answers: Record<string, unknown> = {}) =>
    openScreen(
      `/processos/m1/valor${search}`,
      { 'processos/[id]/valor': DemandFormScreen },
      { 'GET /reference/demand-types': OPTIONS, ...answers },
      { others: ['inicio'] },
    );

  test('adiciona com índice, juros e risco', async () => {
    await open('', { 'POST /matters/m1/demands': DEMAND });
    await screen.findByLabelText('Matéria');
    await press('Salvar');
    expect(await screen.findByText('Matéria, Valor original, Data base')).toBeTruthy();
    await type('Matéria', 'Danos materiais');
    await type('Valor original', '10000,50');
    await press('Data base, obrigatório');
    // A grade também mostra dias dos meses vizinhos: o primeiro dia 5 é o do mês aberto.
    await fireEvent.press((await screen.findAllByTestId(/^day-\d{4}-\d{2}-05$/))[0]);
    await choose('Índice de correção', 'OTN');
    expect(
      await screen.findByText('Índice sem dados para o período: o valor original será mantido.'),
    ).toBeTruthy();
    expect(screen.queryByText('Juros incidem')).toBeNull();
    await type('Juros (% ao mês)', '1,5a');
    await choose('Juros incidem', 'Sobre o valor corrigido');
    await choose('Risco', 'Possível');
    await press('Salvar');
    expect(await screen.findByText('Valor adicionado.')).toBeTruthy();
    expect(server.sent('POST /matters/m1/demands')[0].body).toMatchObject({
      subject: 'Danos materiais',
      originalValue: '10000.50',
      indexCode: 'OTN',
      interestPct: '1,5',
      interestType: '2',
      penaltyPct: null,
      risk: '2',
      provisionPct: null,
    });
    expect(server.missing).toEqual([]);
  });

  test('sem resposta a tempo, o valor pode ter entrado: manda conferir, com a lista de trás já atualizada', async () => {
    const lists = () => server.sent('GET /matters/m1/demands').length;
    await openScreen(
      '/processos/m1',
      {
        _layout: Stack as ComponentType,
        'processos/[id]/index': () => <DemandsCard matterId="m1" canEdit />,
        'processos/[id]/valor': DemandFormScreen,
      },
      { 'GET /matters/m1/demands': demands(), 'GET /reference/demand-types': OPTIONS },
    );
    await waitFor(() => expect(lists()).toBe(1));
    await press('Adicionar valor');
    await screen.findByLabelText('Matéria');
    await type('Matéria', 'Danos materiais');
    await type('Valor original', '10000,50');
    await press('Data base, obrigatório');
    await fireEvent.press((await screen.findAllByTestId(/^day-\d{4}-\d{2}-05$/))[0]);
    jest.spyOn(api, 'post').mockRejectedValueOnce(new NetworkError(true));
    await press('Salvar');
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(lists()).toBe(2));
  });

  test('edita o valor escolhido, com os percentuais em vírgula', async () => {
    await open('?demanda=d1', {
      'GET /matters/m1/demands': { items: [DEMAND] },
      'PUT /matters/m1/demands/d1': ({ body }: ServerRequest) => body,
    });
    expect((await screen.findByLabelText('Matéria')).props.value).toBe('Danos morais');
    expect(screen.getByLabelText('Juros (% ao mês)').props.value).toBe('1,5');
    expect(screen.getByLabelText('Índice de correção').props.accessibilityValue.text).toBe(
      'IPCA (até 09/2026)',
    );
    await type('Multa (%)', '10');
    await press('Salvar');
    expect(await screen.findByText('Valor atualizado.')).toBeTruthy();
    expect(server.sent('PUT /matters/m1/demands/d1')[0].body).toMatchObject({
      baseDate: '2025-01-01',
      interestType: '2',
      penaltyPct: '10',
      penaltyType: '1',
    });
  });

  test('percentual fora do limite volta no campo; valor excluído não abre', async () => {
    await open('?demanda=d1', {
      'GET /matters/m1/demands': { items: [DEMAND] },
      'PUT /matters/m1/demands/d1': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'provisionPct', message: 'Percentual inválido' }],
      }),
    });
    await screen.findByLabelText('Matéria');
    await press('Salvar');
    expect(await screen.findByText('Percentual inválido')).toBeTruthy();
    expect(screen.getByText('Provisão', { exact: true })).toBeTruthy();
  });

  test('valor que outra pessoa excluiu', async () => {
    await open('?demanda=d9', { 'GET /matters/m1/demands': { items: [DEMAND] } });
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });
});
