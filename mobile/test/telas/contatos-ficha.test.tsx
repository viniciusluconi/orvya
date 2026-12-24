import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Linking } from 'react-native';
import { ANA, MESSAGES, PADARIA, SUMMARY } from '../dados/contatos';
import { chooseFromMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { ContactScreen } from '@/features/contatos/ContactScreen';
import { confirm } from '@/lib/dialogs';
import type { Me } from '@/lib/me';

jest.mock('@/lib/dialogs', () => ({
  ...jest.requireActual('@/lib/dialogs'),
  confirm: jest.fn(async () => true),
  confirmDiscard: jest.fn(async () => true),
}));

const NOTIFICATION = {
  id: 'n-1',
  type: 'MOVEMENTS',
  email: 'ana.lima@exemplo.com.br',
  lastSentAt: '2026-12-21T10:30:00.000Z',
  isActive: true,
};

const openContact = (
  url = '/contatos/c-ana',
  answers: Record<string, unknown> = {},
  { me }: { me?: Me } = {},
) =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, 'contatos/[id]/index': ContactScreen },
    {
      'GET /contacts/:id': ({ path }: { path: string }) => (path.endsWith('c-padaria') ? PADARIA : ANA),
      'GET /contacts/:id/summary': SUMMARY,
      'GET /captain/status': { available: false },
      'GET /financial/accounts': [],
      ...answers,
    },
    {
      me,
      others: [
        'contatos/index',
        'contatos/[id]/editar',
        'contatos/mensagem',
        'processos/novo',
        'honorarios/novo',
        'agenda',
      ],
    },
  );

const tabs = () => screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel);

beforeEach(() => jest.clearAllMocks());

test('pessoa física: identificação, contato e o que mais estiver preenchido', async () => {
  await openContact();
  expect(await screen.findByRole('header', { name: 'Ana Souza Lima' })).toBeTruthy();
  for (const text of [
    'Pessoa física',
    'Criado em 01/12/2026 por Carla Mendes',
    'VIP',
    'Aninha',
    '529.982.247-25',
    '12.345.678-9 · SSP/SP · emissão 02/03/2010',
    '10/05/1990',
    'Dra.',
    'Feminino',
    'Casado(a)',
    'www.arquitetura.exemplo.com.br',
    'Av. Exemplo, 100 - ap. 12 · Centro · São Paulo/SP · CEP 01310-100',
    'Rosa Lima',
    'Recife · Brasil',
    'Arquiteta',
    '998877 · categoria AB · vence em 15/01/2030',
    'Conta corrente',
  ])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(/Prefere contato pela manhã/)).toBeTruthy();
  // Seções opcionais só mostram o que tem valor.
  expect(screen.queryByText('Nome do pai')).toBeNull();
  expect(screen.queryByText('PIS')).toBeNull();
  expect(server.missing).toEqual([]);
});

test('pessoa jurídica: campos próprios, e "—" no que falta em identificação e contato', async () => {
  await openContact('/contatos/c-padaria');
  expect(await screen.findByText('Nome fantasia')).toBeTruthy();
  for (const text of [
    'Pessoa jurídica',
    'Pão Bom',
    '11.222.333/0001-81',
    'ISENTO',
    'Bruno Reis',
    'Gerente',
    'Sim',
  ])
    expect(screen.getByText(text)).toBeTruthy();
  // Atividade econômica, código, telefone, e-mail, site e endereço.
  expect(screen.getAllByText('—')).toHaveLength(6);
  expect(screen.queryByText('Conta bancária')).toBeNull();
  expect(screen.queryByText('Nascimento')).toBeNull();
  for (const action of ['Ligar', 'WhatsApp', 'E-mail'])
    expect(screen.getByRole('button', { name: action })).toBeDisabled();
});

test('os dados se copiam com um toque e cada canal abre o próprio aplicativo', async () => {
  const copy = jest.spyOn(Clipboard, 'setStringAsync').mockResolvedValue(true);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openContact();
  await fireEvent.press(await screen.findByRole('button', { name: 'CPF, 529.982.247-25' }));
  expect(copy).toHaveBeenCalledWith('529.982.247-25');
  expect(await screen.findByText('Copiado.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Ligar para (11) 91234-5678' }));
  expect(open).toHaveBeenLastCalledWith('tel:11912345678');
  // O fax aparece, mas não recebe ligação nem WhatsApp.
  expect(screen.getByRole('button', { name: 'Telefone, (11) 3232-1010, Fax' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Ligar para (11) 3232-1010' })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: /^Ver no mapa: Av. Exemplo, 100/ }));
  expect(open).toHaveBeenLastCalledWith(
    `https://maps.apple.com/?q=${encodeURIComponent('Av. Exemplo, 100 - ap. 12 · Centro · São Paulo/SP · CEP 01310-100')}`,
  );

  await fireEvent.press(screen.getByRole('button', { name: 'WhatsApp para (11) 91234-5678' }));
  expect(screen).toHavePathname('/contatos/mensagem');
  expect(screen).toHaveSearchParams({
    contato: 'c-ana',
    contatoNome: 'Ana Souza Lima',
    canal: 'whatsapp',
    para: '(11) 91234-5678',
  });
});

test('com mais de um número, "Ligar" abre a lista deles no próprio botão', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openContact();
  const menus = chooseFromMenus('(11) 91234-5678');
  await fireEvent.press(await screen.findByRole('button', { name: 'Ligar' }));
  // O fax não recebe ligação.
  expect(menus[0].options).toEqual(['(11) 98765-4321', '(11) 91234-5678']);
  expect(open).toHaveBeenLastCalledWith('tel:11912345678');
  // O WhatsApp vai direto: quem escolhe o número é o formulário da mensagem.
  await fireEvent.press(screen.getByRole('button', { name: 'WhatsApp' }));
  expect(screen).toHavePathname('/contatos/mensagem');
  expect(menus).toHaveLength(1);
});

test('as seções do web, com as quantidades, e a seção pedida no endereço', async () => {
  await openContact('/contatos/c-ana?secao=mensagens', {
    'GET /messages': MESSAGES,
    'GET /financial/accounts': [{ id: 'a-1', name: 'Conta', chargeEnabled: true, isActive: true }],
  });
  expect(await screen.findByText('Audiência confirmada')).toBeTruthy();
  await waitFor(() => expect(tabs()).toContain('Cobranças'));
  expect(tabs()).toEqual([
    'Cadastro',
    'Documentos, 2',
    'Atendimentos, 1',
    'Processos, 3',
    'Despesas',
    'Honorários, 4',
    'Cobranças',
    'Notificações, 1',
    'Mensagens',
    'Comentários',
    'Assinaturas',
    'Histórico',
  ]);
  const menus = chooseFromMenus('Cadastro');
  await fireEvent.press(screen.getByRole('button', { name: 'Todas as seções' }));
  expect(menus[0].options).toContain('Honorários (4)');
  expect(menus[0].selected).toBe('Mensagens');
  expect(await screen.findByText('Identificação')).toBeTruthy();
});

test('sem o financeiro, os honorários e a assinatura digital, as seções deles não existem', async () => {
  await openContact(
    '/contatos/c-ana?secao=honorarios',
    {
      'GET /contacts/:id/summary': {
        ...SUMMARY,
        counts: { ...SUMMARY.counts, expenses: null, honoraries: null },
      },
    },
    {
      me: person({
        membership: {
          profile: 'COLLABORATOR',
          isAdmin: false,
          canAccessFinancial: false,
          canAccessHonoraries: false,
        } as never,
        features: { odsign: false },
      }),
    },
  );
  // A seção pedida não é visível para esta pessoa: abre o cadastro.
  expect(await screen.findByText('Identificação')).toBeTruthy();
  for (const hidden of ['Despesas', 'Honorários', 'Cobranças', 'Assinaturas'])
    expect(tabs().some((label) => label.startsWith(hidden))).toBe(false);
  expect(server.sent('GET /financial/accounts')).toHaveLength(0);
});

test('adicionar leva o contato para o formulário, conforme as permissões', async () => {
  await openContact();
  const menus = chooseFromMenus('Processo');
  await fireEvent.press(await screen.findByRole('button', { name: 'Adicionar ao contato' }));
  expect(menus[0].options).toEqual(['Processo', 'Atendimento', 'Documento', 'Honorário', 'Despesa']);
  await waitFor(() => expect(screen).toHavePathname('/processos/novo'));
  expect(screen).toHaveSearchParams({ contato: 'c-ana', contatoNome: 'Ana Souza Lima' });
});

test('exclui e volta para a lista', async () => {
  await openContact('/contatos/c-ana', { 'DELETE /contacts/c-ana': undefined });
  const menus = chooseFromMenus('Excluir contato');
  await fireEvent.press(await screen.findByRole('button', { name: 'Mais ações' }));
  expect(menus[0].options).toEqual(['Etiquetas', 'Excluir contato']);
  expect(await screen.findByText('O contato foi excluído.')).toBeTruthy();
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
});

test('sem permissão no contato, não edita nem exclui', async () => {
  await openContact('/contatos/c-ana', { 'GET /contacts/:id': { ...ANA, canEdit: false, canDelete: false } });
  const menus = chooseFromMenus();
  await fireEvent.press(await screen.findByRole('button', { name: 'Mais ações' }));
  expect(menus[0].options).toEqual(['Etiquetas']);
  expect(screen.queryByRole('button', { name: 'Editar contato' })).toBeNull();
});

test('escritório só para consulta não oferece nenhuma alteração', async () => {
  await openContact('/contatos/c-ana', {}, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByText('Identificação')).toBeTruthy();
  for (const name of ['Adicionar ao contato', 'Editar contato', 'Mais ações', 'Mensagem'])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'Ligar' })).toBeEnabled();
});

test('contato que não existe mais', async () => {
  await openContact('/contatos/c-ana', {
    'GET /contacts/:id': new Refusal(404, 'NOT_FOUND', 'Contato não encontrado.'),
  });
  expect(await screen.findByText('Contato não encontrado')).toBeTruthy();
  await fireEvent.press(screen.getByText('Voltar para contatos'));
  expect(screen).toHavePathname('/contatos');
});

test('sem conexão na abertura, oferece tentar de novo', async () => {
  await openContact('/contatos/c-ana', {
    'GET /contacts/:id': () => {
      throw new TypeError('Network request failed');
    },
  });
  expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
}, 15_000);

describe('notificações do contato', () => {
  const open = (answers = {}, options = {}) =>
    openContact(
      '/contatos/c-ana?secao=notificacoes',
      { 'GET /contacts/c-ana/notifications': [NOTIFICATION], ...answers },
      options,
    );

  test('lista os avisos com o último envio e remove com confirmação', async () => {
    await open({
      'GET /contacts/c-ana/notifications': [
        NOTIFICATION,
        { ...NOTIFICATION, id: 'n-2', type: 'BILLS', isActive: false },
      ],
      'DELETE /contacts/c-ana/notifications/n-1': undefined,
    });
    expect(await screen.findByText('Andamentos dos processos')).toBeTruthy();
    expect(screen.getByText('Último envio: 21/12/2026, 07:30')).toBeTruthy();
    expect(screen.getByText('Descadastrado pelo cliente')).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', {
        name: 'Remover notificação: Andamentos dos processos, ana.lima@exemplo.com.br',
      }),
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Deixar de enviar "Andamentos dos processos" para ana.lima@exemplo.com.br?',
      }),
    );
    expect(await screen.findByText('Notificação removida.')).toBeTruthy();
    expect(server.sent('DELETE /contacts/c-ana/notifications/n-1')).toHaveLength(1);
  });

  test('adiciona para um e-mail do cadastro e mostra a repetição no campo', async () => {
    await open({
      'GET /contacts/c-ana/notifications': [],
      'POST /contacts/c-ana/notifications': new Refusal(
        422,
        'VALIDATION_ERROR',
        'Revise os campos indicados',
        {
          fieldErrors: [{ path: 'email', message: 'Esta notificação já está cadastrada para este e-mail.' }],
        },
      ),
    });
    expect(await screen.findByText('Nenhuma notificação cadastrada')).toBeTruthy();
    await fireEvent.press(screen.getByText('Adicionar notificação'));
    expect(await screen.findByText(/Os andamentos novos dos tribunais/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Salvar'));
    expect(await screen.findByText('Esta notificação já está cadastrada para este e-mail.')).toBeTruthy();

    server.on({ 'POST /contacts/c-ana/notifications': NOTIFICATION });
    await fireEvent.press(screen.getByRole('button', { name: 'E-mail, obrigatório' }));
    await fireEvent.press(await screen.findByText('ana@arquitetura.exemplo.com.br'));
    await fireEvent.press(screen.getByText('Salvar'));
    expect(await screen.findByText('Notificação adicionada.')).toBeTruthy();
    expect(server.sent('POST /contacts/c-ana/notifications').at(-1)!.body).toEqual({
      type: 'MOVEMENTS',
      email: 'ana@arquitetura.exemplo.com.br',
    });
  });

  test('aceita outro e-mail e confere o que foi digitado', async () => {
    await open({ 'POST /contacts/c-ana/notifications': NOTIFICATION });
    await fireEvent.press(await screen.findByText('Adicionar notificação'));
    await fireEvent.press(await screen.findByRole('button', { name: 'E-mail, obrigatório' }));
    await fireEvent.press(await screen.findByText('Outro e-mail'));
    const field = await screen.findByPlaceholderText('email@exemplo.com.br');
    await fireEvent.changeText(field, 'financeiro@');
    await fireEvent.press(screen.getByText('Salvar'));
    expect(await screen.findByText('E-mail inválido.')).toBeTruthy();
    expect(server.sent('POST /contacts/c-ana/notifications')).toHaveLength(0);
    await fireEvent.changeText(field, 'financeiro@exemplo.com.br');
    await fireEvent.press(screen.getByText('Salvar'));
    await waitFor(() => expect(server.sent('POST /contacts/c-ana/notifications')).toHaveLength(1));
  });

  test('adicionar e remover mudam a lista na hora, sem esperar outra leitura dela', async () => {
    let changed = false;
    await open({
      'GET /contacts/c-ana/notifications': () => (changed ? new Promise(() => undefined) : [NOTIFICATION]),
      'POST /contacts/c-ana/notifications': () => {
        changed = true;
        return { ...NOTIFICATION, id: 'n-9', type: 'HEARINGS', lastSentAt: null };
      },
      'DELETE /contacts/c-ana/notifications/n-9': undefined,
    });
    await fireEvent.press(await screen.findByText('Adicionar notificação'));
    await fireEvent.press(await screen.findByText('Salvar'));
    expect(await screen.findByText('Notificação adicionada.')).toBeTruthy();
    expect(await screen.findByText('Audiências agendadas')).toBeTruthy();
    // A folha fechou: o botão dela não está mais à vista.
    await waitFor(() => expect(screen.queryByText('Salvar')).toBeNull());

    await fireEvent.press(
      screen.getByRole('button', {
        name: 'Remover notificação: Audiências agendadas, ana.lima@exemplo.com.br',
      }),
    );
    expect(await screen.findByText('Notificação removida.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Audiências agendadas')).toBeNull());
    expect(screen.getByText('Andamentos dos processos')).toBeTruthy();
  });

  test('só para consulta, os avisos aparecem sem ações', async () => {
    await open({}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Andamentos dos processos')).toBeTruthy();
    expect(screen.queryByText('Adicionar notificação')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remover notificação/ })).toBeNull();
  });
});
