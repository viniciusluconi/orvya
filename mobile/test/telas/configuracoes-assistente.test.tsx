import type { ComponentType } from 'react';
import { Stack } from 'expo-router';
import { ACCOUNT, ASSISTANT_USAGE } from '../dados/configuracoes';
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
import { AssistantSettingsScreen } from '@/features/configuracoes/assistente/AssistantSettingsScreen';
import type { AssistantAccount } from '@/features/configuracoes/assistente/account';

const ROUTES = { _layout: Stack as ComponentType, 'configuracoes/assistente': AssistantSettingsScreen };
const FEATURES = '/configuracoes/assistente';
const ACCESS = `${FEATURES}?secao=utilizacao`;
const USAGE = `${FEATURES}?secao=consumo`;

const open = (url = FEATURES, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    ROUTES,
    {
      'GET /captain/account': ACCOUNT,
      'GET /captain/usage': ASSISTANT_USAGE,
      'GET /captain/legal-base': { legalBase: { version: 1, label: '1.0', baseDate: '11/12/2026' } },
      'GET /captain/status': { available: true },
      ...answers,
    },
    options,
  );
const withUsage = (usage: Partial<AssistantAccount['usage']>, limit: number | null = null) => ({
  'GET /captain/account': { ...ACCOUNT, monthlyCreditLimit: limit, usage: { ...ACCOUNT.usage, ...usage } },
});

const toggle = (name: string) => screen.getByRole('switch', { name });
const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

test('mostra as funções ligadas e desligadas, e a base jurídica', async () => {
  await open();
  expect(await screen.findByText('Botão Assistente nos textos')).toBeTruthy();
  expect(toggle('Publicações').props.value).toBe(true);
  expect(toggle('Base de conhecimento').props.value).toBe(false);
  expect(screen.getByText('Processos em segredo de justiça ficam sempre de fora.')).toBeTruthy();
  expect(await screen.findByText(/versão 1, de 11\/12\/2026/)).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('falha ao carregar mostra "Tentar novamente", sem as seções', async () => {
  await open(FEATURES, { 'GET /captain/account': new Refusal(422, 'ERRO', 'Tente em instantes.') });
  expect(await screen.findByText('Tente em instantes.')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  server.on({ 'GET /captain/account': ACCOUNT });
  await press('Tentar novamente');
  expect(await screen.findByText('Botão Assistente nos textos')).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Utilização' })).toBeTruthy();
});

test('nenhuma seção fala de plano, preço ou compra', async () => {
  await open();
  await screen.findByText('Botão Assistente nos textos');
  const forbidden = /plano|comprar|contratar|R\$|extra/i;
  expect(screen.queryByText(forbidden)).toBeNull();
  await fireEvent.press(screen.getByRole('tab', { name: 'Utilização' }));
  await screen.findByText('Quem pode usar o Assistente');
  expect(screen.queryByText(forbidden)).toBeNull();
  await fireEvent.press(screen.getByRole('tab', { name: 'Uso e consumo' }));
  await screen.findByText('Por pessoa');
  expect(screen.queryByText(forbidden)).toBeNull();
});

test('liga uma função na hora e avisa', async () => {
  await open(FEATURES, {
    'PUT /captain/account': { ...ACCOUNT, features: { ...ACCOUNT.features, knowledge: true } },
  });
  await screen.findByText('Base de conhecimento');
  await fireEvent(toggle('Base de conhecimento'), 'valueChange', true);
  expect(await screen.findByText('Base de conhecimento: ligado.')).toBeTruthy();
  expect(server.sent('PUT /captain/account')[0].body).toEqual({ features: { knowledge: true } });
  expect(toggle('Base de conhecimento').props.value).toBe(true);
});

test('duas chaves seguidas: cada resposta só mexe na sua', async () => {
  const saved = { ...ACCOUNT.features };
  await open(FEATURES, {
    'PUT /captain/account': async ({ body }: ServerRequest) => {
      const { features } = body as { features: Partial<typeof saved> };
      // A primeira resposta demora e sai sem a segunda mudança.
      const answer = { ...ACCOUNT, features: { ...saved, ...features } };
      Object.assign(saved, features);
      await new Promise((resolve) => setTimeout(resolve, 40));
      return answer;
    },
  });
  await screen.findByText('Publicações');
  await fireEvent(toggle('Publicações'), 'valueChange', false);
  await fireEvent(toggle('Processos'), 'valueChange', false);
  expect(toggle('Publicações').props.value).toBe(false);
  expect(toggle('Processos').props.value).toBe(false);
  await screen.findByText('Processos: desligado.');
  expect(toggle('Publicações').props.value).toBe(false);
  expect(toggle('Processos').props.value).toBe(false);
});

test('recusada, a chave volta ao que estava', async () => {
  await open(FEATURES, { 'PUT /captain/account': new Refusal(422, 'ERRO', 'Não foi possível salvar.') });
  await screen.findByText('Publicações');
  await fireEvent(toggle('Publicações'), 'valueChange', false);
  expect(await screen.findByText('Não foi possível salvar.')).toBeTruthy();
  expect(toggle('Publicações').props.value).toBe(true);
});

test('restringe o uso aos administradores', async () => {
  await open(ACCESS, { 'PUT /captain/account': { ...ACCOUNT, members: 'ADMINS' } });
  expect(await screen.findByRole('radio', { name: 'Toda a equipe' })).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'Só administradores' }));
  expect(await screen.findByText('Só os administradores usam o Assistente.')).toBeTruthy();
  expect(server.sent('PUT /captain/account')[0].body).toEqual({ members: 'ADMINS' });
  expect(screen.getByRole('radio', { name: 'Só administradores' })).toBeChecked();
});

test('salva e tira o teto de créditos', async () => {
  await open(ACCESS, {
    'PUT /captain/account': ({ body }: ServerRequest) => ({ ...ACCOUNT, ...(body as object) }),
  });
  const field = await screen.findByLabelText('Teto de créditos por mês');
  expect(field.props.placeholder).toBe('Sem teto');
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  await fireEvent.changeText(field, '0');
  await press('Salvar');
  expect(await screen.findByText('Use pelo menos 1 crédito.')).toBeTruthy();
  expect(server.sent('PUT /captain/account')).toEqual([]);
  await fireEvent.changeText(field, '300 cr');
  await press('Salvar');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled());
  expect(screen.getByLabelText('Teto de créditos por mês').props.value).toBe('300');
  await fireEvent.changeText(field, '');
  await press('Salvar');
  await waitFor(() => expect(server.sent('PUT /captain/account')).toHaveLength(2));
  expect(server.sent('PUT /captain/account').map(({ body }) => body)).toEqual([
    { monthlyCreditLimit: 300 },
    { monthlyCreditLimit: null },
  ]);
});

test('mostra o saldo do mês e onde os créditos foram gastos', async () => {
  await open(USAGE);
  expect(await screen.findByText('12/2026')).toBeTruthy();
  // Frações arredondadas para baixo, como no web.
  expect(screen.getByText('376,5 de 500 restantes')).toBeTruthy();
  expect(screen.getByText('42 respostas no mês.')).toBeTruthy();
  expect(await screen.findByLabelText('Perguntas: 113,4')).toBeTruthy();
  expect(screen.getByLabelText('Processos: 0')).toBeTruthy();
  expect(screen.getByLabelText('Rafael Prado: 23,4')).toBeTruthy();
  expect(screen.getByText('2 pedidos falharam e não gastaram créditos.')).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('mês sem uso: a API manda a lista por função vazia', async () => {
  await open(USAGE, { 'GET /captain/usage': { byFeature: [], byUser: [], failed: 0 } });
  expect(await screen.findByText('Ninguém usou o Assistente neste mês.')).toBeTruthy();
  expect(screen.getByLabelText('Textos: 0')).toBeTruthy();
});

test.each([
  ['acabando', { low: true, left: 40, used: 460 }, 'Restam menos de 20% dos créditos do mês.'],
  [
    'no fim',
    { low: true, blocked: true, left: 0, used: 500 },
    'Os créditos deste mês acabaram. O Assistente volta a responder no dia 1º.',
  ],
])('saldo %s', async (_name, usage, text) => {
  await open(USAGE, withUsage(usage));
  expect(await screen.findByText(text)).toBeTruthy();
});

test('com teto menor que os créditos do mês, mostra os dois', async () => {
  await open(USAGE, withUsage({ total: 300, left: 299, used: 1, actions: 1 }, 300));
  expect(await screen.findByText('1 resposta no mês · teto do escritório: 300 de 500.')).toBeTruthy();
});

test('sem o consumo, o saldo continua na tela', async () => {
  await open(USAGE, { 'GET /captain/usage': new Refusal(422, 'ERRO', 'Tente em instantes.') });
  expect(await screen.findByText('Tente em instantes.')).toBeTruthy();
  expect(screen.getByText('376,5 de 500 restantes')).toBeTruthy();
});

test('indisponível no momento: avisa sem detalhe técnico', async () => {
  await open(FEATURES, { 'GET /captain/account': { ...ACCOUNT, ready: false } });
  expect(
    await screen.findByText('O Assistente está indisponível no momento. A equipe do Orvya já foi avisada.'),
  ).toBeTruthy();
});

test('escritório sem o Assistente: explica, sem seções', async () => {
  await open(FEATURES, { 'GET /captain/account': { ...ACCOUNT, available: false } });
  expect(await screen.findByText('O Assistente não está disponível para o seu escritório.')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
});

test('escritório só para consulta: vê tudo, sem mudar nada', async () => {
  await open(FEATURES, {}, { me: person({ tenant: { readOnly: true } }) });
  await screen.findByText('Publicações');
  expect(toggle('Publicações')).toBeDisabled();
  await fireEvent.press(screen.getByRole('tab', { name: 'Utilização' }));
  expect(await screen.findByText('Toda a equipe')).toBeTruthy();
  expect(screen.getByText('Sem teto')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
});
