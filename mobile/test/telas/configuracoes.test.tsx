import { setStringAsync } from 'expo-clipboard';
import { Stack } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import type { ComponentType } from 'react';
import { Linking } from 'react-native';
import { answerAlert, OFFICE } from '../dados/configuracoes';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { AssistantSettingsScreen } from '@/features/configuracoes/assistente/AssistantSettingsScreen';
import { NewTeamScreen, TeamFormScreen } from '@/features/configuracoes/equipes/TeamFormScreen';
import { TeamsScreen } from '@/features/configuracoes/equipes/TeamsScreen';
import { OfficeFormScreen } from '@/features/configuracoes/escritorio/OfficeFormScreen';
import { OfficeScreen } from '@/features/configuracoes/escritorio/OfficeScreen';
import { NewTagScreen, TagFormScreen } from '@/features/configuracoes/etiquetas/TagFormScreen';
import { TagsScreen } from '@/features/configuracoes/etiquetas/TagsScreen';
import { HolidayFormScreen } from '@/features/configuracoes/feriados/HolidayFormScreen';
import { HolidaysScreen } from '@/features/configuracoes/feriados/HolidaysScreen';
import { SettingsScreen } from '@/features/configuracoes/SettingsScreen';
import { InviteScreen, MemberFormScreen } from '@/features/configuracoes/usuarios/MemberFormScreen';
import { MemberScreen } from '@/features/configuracoes/usuarios/MemberScreen';
import { MembersScreen } from '@/features/configuracoes/usuarios/MembersScreen';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

const ROUTES = {
  _layout: Stack as ComponentType,
  'configuracoes/index': SettingsScreen,
  'configuracoes/escritorio/index': OfficeScreen,
  'configuracoes/escritorio/editar': OfficeFormScreen,
};
const NOT_ADMIN = person({ membership: { isAdmin: false } });
const READ_ONLY = person({ tenant: { readOnly: true } });
const OFFLINE = () => {
  throw new TypeError('Network request failed');
};

const open = (url: string, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    ROUTES,
    { 'GET /office': OFFICE, 'GET /captain/status': { available: true }, ...answers },
    options,
  );

const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

afterEach(() => jest.restoreAllMocks());

describe('menu', () => {
  test.each([
    ['Dados do escritório', '/configuracoes/escritorio'],
    ['Usuários e acessos', '/configuracoes/usuarios'],
    ['Equipes', '/configuracoes/equipes'],
    ['Etiquetas', '/configuracoes/etiquetas'],
    ['Feriados', '/configuracoes/feriados'],
    ['Assistente', '/configuracoes/assistente'],
  ])('%s leva à tela da seção', async (label, pathname) => {
    await open(
      '/configuracoes',
      {},
      {
        others: [
          'configuracoes/usuarios/index',
          'configuracoes/equipes/index',
          'configuracoes/etiquetas/index',
          'configuracoes/feriados/index',
          'configuracoes/assistente',
        ],
      },
    );
    await fireEvent.press(await screen.findByRole('button', { name: label }));
    expect(screen).toHavePathname(pathname);
    expect(server.missing).toEqual([]);
  });

  test('sem o Assistente no escritório, a seção dele não aparece', async () => {
    await open('/configuracoes', { 'GET /captain/status': { available: false } });
    await screen.findByText('Feriados');
    await waitFor(() => expect(server.sent('GET /captain/status')).toHaveLength(1));
    expect(screen.queryByText('Assistente')).toBeNull();
    // O que ficou só no computador é dito em texto, sem botão.
    expect(screen.getByText('Outras configurações estão disponíveis no Orvya pelo computador.')).toBeTruthy();
    for (const absent of ['Plano de uso', 'Integrações', 'Tabelas', 'Zona de perigo'])
      expect(screen.queryByText(absent)).toBeNull();
  });
});

test.each<[string, ComponentType]>([
  ['menu', SettingsScreen],
  ['dados do escritório', OfficeScreen],
  ['edição do escritório', OfficeFormScreen],
  ['usuários', MembersScreen],
  ['usuário', MemberScreen],
  ['convite', InviteScreen],
  ['edição do usuário', MemberFormScreen],
  ['equipes', TeamsScreen],
  ['nova equipe', NewTeamScreen],
  ['edição da equipe', TeamFormScreen],
  ['etiquetas', TagsScreen],
  ['nova etiqueta', NewTagScreen],
  ['edição da etiqueta', TagFormScreen],
  ['feriados', HolidaysScreen],
  ['novo feriado', HolidayFormScreen],
  ['Assistente', AssistantSettingsScreen],
])('quem não administra não vê nada de %s, e nada é pedido ao servidor', async (_name, Screen) => {
  await openScreen('/tela', { _layout: Stack as ComponentType, tela: Screen }, {}, { me: NOT_ADMIN });
  expect(await screen.findByText('Acesso restrito')).toBeTruthy();
  expect(screen.getByText('Somente administradores do escritório acessam esta área.')).toBeTruthy();
  expect(server.requests).toEqual([]);
});

test.each([
  ['Acesso restrito', OfficeFormScreen, NOT_ADMIN],
  ['Escritório em modo somente leitura', OfficeFormScreen, READ_ONLY],
  ['Escritório em modo somente leitura', InviteScreen, READ_ONLY],
  ['Escritório em modo somente leitura', NewTeamScreen, READ_ONLY],
  ['Escritório em modo somente leitura', NewTagScreen, READ_ONLY],
  ['Escritório em modo somente leitura', HolidayFormScreen, READ_ONLY],
])('formulário aberto por um link diz por que não abre e tem por onde sair: %s', async (reason, Form, me) => {
  await openScreen('/tela', { _layout: Stack as ComponentType, tela: Form }, {}, { me, others: ['agenda'] });
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(screen.queryByText('Salvar')).toBeNull();
  expect(server.requests).toEqual([]);
  await press('Cancelar');
  expect(screen).toHavePathname('/agenda');
});

describe('dados do escritório', () => {
  test('mostra os dados na ordem do web, com "—" no que falta', async () => {
    await open('/configuracoes/escritorio');
    expect(await screen.findByText('Silva Advocacia')).toBeTruthy();
    for (const text of [
      '11.222.333/0001-81',
      'Rua das Flores, 100 - Sala 3 · Centro · São Paulo/SP · CEP 01000-000',
      'SP 12.345',
      'Cível, Trabalhista',
      'Suspensos de 20/12 a 20/01',
      'Avisar o responsável após 3 dias',
      '—',
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('sem endereço nem áreas, e com um dia de espera, os textos acompanham', async () => {
    await open('/configuracoes/escritorio', {
      'GET /office': {
        ...OFFICE,
        address: null,
        practiceAreas: null,
        deadlineRecessSuspension: false,
        consultationWaitDays: 1,
      },
    });
    expect(await screen.findByText('Avisar o responsável após 1 dia')).toBeTruthy();
    expect(screen.getByText('Correm normalmente')).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(3);
  });

  test('email, telefone e site abrem nos aplicativos do iPhone', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open('/configuracoes/escritorio');
    await fireEvent.press(await screen.findByRole('link', { name: 'contato@exemplo.com.br' }));
    await fireEvent.press(screen.getByRole('link', { name: '(11) 3000-2026' }));
    await fireEvent.press(screen.getByRole('link', { name: 'www.exemplo.com.br' }));
    expect(openURL.mock.calls).toEqual([['mailto:contato@exemplo.com.br'], ['tel:+551130002026']]);
    expect(openBrowserAsync).toHaveBeenCalledWith('https://www.exemplo.com.br');
  });

  test('sem telefone no aparelho (iPad), o número é copiado', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('sem aplicativo'));
    await open('/configuracoes/escritorio');
    await fireEvent.press(await screen.findByRole('link', { name: '(11) 3000-2026' }));
    expect(await screen.findByText('Copiado')).toBeTruthy();
    expect(setStringAsync).toHaveBeenCalledWith('(11) 3000-2026');
  });

  test('não abriu nem copiou: o aviso diz isso e mostra o número', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('sem aplicativo'));
    jest.mocked(setStringAsync).mockRejectedValueOnce(new Error('sem acesso'));
    await open('/configuracoes/escritorio');
    await fireEvent.press(await screen.findByRole('link', { name: '(11) 3000-2026' }));
    expect(await screen.findByText('Não foi possível abrir nem copiar.')).toBeTruthy();
    expect(screen.getAllByText('(11) 3000-2026')).toHaveLength(2);
    expect(screen.queryByText('Copiado')).toBeNull();
  });

  test('escritório só para consulta: sem "Editar"', async () => {
    await open('/configuracoes/escritorio', {}, { me: READ_ONLY });
    expect(await screen.findByText('Silva Advocacia')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  });

  test('sem internet, avisa e carrega ao tentar de novo', async () => {
    await open('/configuracoes/escritorio', { 'GET /office': OFFLINE });
    expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
    server.on({ 'GET /office': OFFICE });
    await press('Tentar novamente');
    expect(await screen.findByText('Silva Advocacia')).toBeTruthy();
  }, 15_000);

  test('edita e envia todos os dados, porque o servidor troca o cadastro inteiro', async () => {
    await open('/configuracoes/escritorio', {
      'PUT /office': ({ body }: { body: object }) => ({ ...OFFICE, ...body }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen).toHavePathname('/configuracoes/escritorio/editar');
    expect((await screen.findByLabelText('CPF/CNPJ')).props.value).toBe('11.222.333/0001-81');
    await type('Nome', '  Silva & Prado Advocacia ');
    await type('Área de atuação', 'Cível, , Família ');
    await type('CCM', '1.234.567-8');
    await type('Atendimento aguardando o cliente', '7 dias');
    await fireEvent.press(screen.getByRole('checkbox', { name: /Suspender de 20\/12 a 20\/01/ }));
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/configuracoes/escritorio'));
    expect(server.sent('PUT /office')[0].body).toEqual({
      name: 'Silva & Prado Advocacia',
      document: '11222333000181',
      oabNumber: 'SP 12.345',
      ccm: '1.234.567-8',
      email: 'contato@exemplo.com.br',
      phone: '(11) 3000-2026',
      website: 'www.exemplo.com.br',
      address: {
        type: 'BUSINESS',
        zipCode: '01000-000',
        street: 'Rua das Flores',
        number: '100',
        district: 'Centro',
        complement: 'Sala 3',
        city: 'São Paulo',
        state: 'SP',
        country: 'Brasil',
      },
      practiceAreas: ['Cível', 'Família'],
      deadlineRecessSuspension: false,
      consultationWaitDays: 7,
    });
    expect(await screen.findByText('Dados do escritório atualizados.')).toBeTruthy();
    expect(await screen.findByText('Silva & Prado Advocacia')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('confere os campos antes de enviar e aponta cada parte que falta no endereço', async () => {
    await open('/configuracoes/escritorio/editar', { 'GET /office': { ...OFFICE, address: null } });
    await screen.findByLabelText('Nome');
    await type('Nome', ' ');
    await type('CPF/CNPJ', '11111111111');
    await type('Email', 'contato@');
    await type('Atendimento aguardando o cliente', '0');
    await type('Rua', 'Rua das Flores');
    await press('Salvar');
    expect(await screen.findByText('Revise os campos indicados')).toBeTruthy();
    expect(
      screen.getByText(
        'Nome, CPF/CNPJ, Email, Atendimento aguardando o cliente, CEP, Número, Bairro, Cidade, Estado',
      ),
    ).toBeTruthy();
    expect(screen.getByText('CPF/CNPJ inválido.')).toBeTruthy();
    expect(screen.getByText('E-mail inválido.')).toBeTruthy();
    expect(screen.getByText('Informe de 1 a 90 dias')).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(6);
    // Corrigir uma parte tira só o erro dela.
    await type('Bairro', 'Centro');
    expect(screen.getAllByText('Obrigatório')).toHaveLength(5);
    expect(server.sent('PUT /office')).toEqual([]);
  });

  test('sem nada além do país, o endereço vai vazio', async () => {
    await open('/configuracoes/escritorio/editar', {
      'GET /office': { ...OFFICE, address: null },
      'PUT /office': OFFICE,
    });
    await screen.findByLabelText('Rua');
    await press('Salvar');
    await waitFor(() => expect(server.sent('PUT /office')).toHaveLength(1));
    expect(server.sent('PUT /office')[0].body).toMatchObject({ address: null });
  });

  test('um CEP novo completa só o que está vazio', async () => {
    const lookup = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        logradouro: 'Avenida Brasil',
        bairro: 'Jardins',
        localidade: 'Campinas',
        uf: 'SP',
      }),
    } as Response);
    await open('/configuracoes/escritorio/editar', {
      'GET /office': { ...OFFICE, address: { street: 'Rua das Flores', country: 'Brasil' } },
    });
    await screen.findByLabelText('CEP');
    await type('CEP', '1301000');
    expect(lookup).not.toHaveBeenCalled();
    await type('CEP', '13010000');
    await waitFor(() => expect(field('Bairro').props.value).toBe('Jardins'));
    expect(lookup.mock.calls[0][0]).toBe('https://viacep.com.br/ws/13010000/json/');
    expect(field('CEP').props.value).toBe('13010-000');
    expect(field('Rua').props.value).toBe('Rua das Flores');
    expect(field('Cidade').props.value).toBe('Campinas');
  });

  test('CEP que não responde não atrapalha a digitação', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
    await open('/configuracoes/escritorio/editar');
    await screen.findByLabelText('CEP');
    await type('CEP', '13010000');
    await waitFor(() => expect(field('CEP').props.value).toBe('13010-000'));
    expect(field('Rua').props.value).toBe('Rua das Flores');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a recusa do servidor aparece no campo; as outras, num aviso', async () => {
    await open('/configuracoes/escritorio/editar', {
      'PUT /office': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'address.zipCode', message: 'CEP não encontrado.' }],
      }),
    });
    await screen.findByLabelText('CEP');
    await type('CCM', '1');
    await press('Salvar');
    expect(await screen.findByText('CEP não encontrado.')).toBeTruthy();
    server.on({ 'PUT /office': new Refusal(403, 'TENANT_READ_ONLY', 'Regularize a assinatura.') });
    await press('Salvar');
    expect(
      await screen.findByText(
        'O escritório está em modo somente leitura. No momento, só é possível consultar.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/assinatura/i)).toBeNull();
    expect(screen).toHavePathname('/configuracoes/escritorio/editar');
  });

  test('sair com alterações pergunta antes', async () => {
    await open('/configuracoes/escritorio');
    await fireEvent.press(await screen.findByRole('button', { name: 'Editar' }));
    await screen.findByLabelText('CCM');
    await type('CCM', '1');
    const alert = answerAlert('Continuar editando');
    await press('Cancelar');
    expect(alert).toHaveBeenCalledWith(
      'Descartar alterações?',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(screen).toHavePathname('/configuracoes/escritorio/editar');
    answerAlert('Descartar alterações');
    await press('Cancelar');
    await waitFor(() => expect(screen).toHavePathname('/configuracoes/escritorio'));
    expect(server.sent('PUT /office')).toEqual([]);
  });
});
