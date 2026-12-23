import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { Linking } from 'react-native';
import { CONTEXT, MESSAGES, TEMPLATES } from '../dados/contatos';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { MessagesPanel } from '@/features/mensagens/MessagesPanel';
import { SendMessageScreen } from '@/features/mensagens/SendMessageScreen';
import { confirmDiscard } from '@/lib/dialogs';

jest.mock('@/lib/dialogs', () => ({
  ...jest.requireActual('@/lib/dialogs'),
  confirm: jest.fn(async () => false),
  confirmDiscard: jest.fn(async () => false),
}));

beforeEach(() => jest.clearAllMocks());

const ANA = { id: 'c-ana', label: 'Ana Souza Lima' };
const FORM = '/contatos/mensagem?contato=c-ana&contatoNome=Ana%20Souza%20Lima';

const ContactPanel = () => <MessagesPanel contact={ANA} />;
const MatterPanel = () => <MessagesPanel matter={{ id: 'm-1', label: 'Ana x Banco' }} />;

/** O servidor troca as variáveis conhecidas; aqui basta o que os textos do teste usam. */
const render = ({ body }: { body: unknown }) => {
  const { subject, body: text, matterId } = body as Record<string, string | null>;
  const title = CONTEXT.matters.find(({ id }) => id === matterId)?.title ?? '';
  const fill = (value: string) =>
    value.replace('{{cliente.nome}}', ANA.label).replace('{{processo.titulo}}', title);
  return { subject: subject && fill(subject), body: fill(text ?? '') };
};

const openForm = (answers = {}, url = FORM, options = {}) =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, 'contatos/mensagem': SendMessageScreen },
    {
      'GET /messages/context': CONTEXT,
      'GET /message-templates': TEMPLATES,
      'POST /messages/render': render,
      ...answers,
    },
    options,
  );

const choose = async (field: string, option: string) => {
  await fireEvent.press(await screen.findByRole('button', { name: field }));
  await fireEvent.press(await screen.findByText(option));
};

const write = (field: string, text: string) => fireEvent.changeText(screen.getByLabelText(field), text);

describe('mensagens do contato', () => {
  test('mostra o histórico, com a situação de cada mensagem, e abre a mensagem inteira', async () => {
    await openScreen(
      '/painel',
      { painel: ContactPanel },
      { 'GET /messages': MESSAGES },
      { others: ['processos/[id]'] },
    );
    expect(await screen.findByText('Audiência confirmada')).toBeTruthy();
    expect(server.sent('GET /messages')[0].query.get('contactId')).toBe('c-ana');
    expect(screen.getByText('Enviado')).toBeTruthy();
    expect(screen.getByText('Conversa aberta')).toBeTruthy();
    // Uma situação que o app não conhece aparece neutra, sem o código do servidor.
    expect(screen.getByText('Sem situação')).toBeTruthy();
    expect(screen.getByText('20/12/2026, 10:30 · Carla Mendes')).toBeTruthy();

    await fireEvent.press(screen.getByText('Audiência confirmada'));
    expect(
      await screen.findByText(
        'E-mail para Ana Souza Lima, ana.lima@exemplo.com.br, em 20/12/2026, 10:30, por Carla Mendes.',
      ),
    ).toBeTruthy();
    // Uma vez na linha, resumida, e outra na folha, inteira.
    expect(screen.getAllByText(/A audiência foi confirmada para o dia 20/)).toHaveLength(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Ana Souza Lima x Banco Exemplo' }));
    expect(screen).toHavePathname('/processos/m-1');
    expect(server.missing).toEqual([]);
  });

  test('vazio, e "Enviar mensagem" leva ao formulário do contato', async () => {
    await openScreen(
      '/painel',
      { painel: ContactPanel },
      { 'GET /messages': [] },
      { others: ['contatos/mensagem'] },
    );
    expect(await screen.findByText('Nenhuma mensagem enviada')).toBeTruthy();
    await fireEvent.press(screen.getByText('Enviar mensagem'));
    expect(screen).toHavePathname('/contatos/mensagem');
    expect(screen).toHaveSearchParams({ contato: 'c-ana', contatoNome: 'Ana Souza Lima' });
  });

  test('escritório só para consulta não oferece o envio', async () => {
    await openScreen(
      '/painel',
      { painel: ContactPanel },
      { 'GET /messages': MESSAGES },
      { me: person({ tenant: { readOnly: true } }) },
    );
    expect(await screen.findByText('Audiência confirmada')).toBeTruthy();
    expect(screen.queryByText('Enviar mensagem')).toBeNull();
  });

  test('no processo, o envio depende de haver partes', async () => {
    await openScreen(
      '/painel',
      { painel: MatterPanel },
      {
        'GET /messages': [],
        'GET /matters/m-1/overview': { matter: { parties: [] } },
      },
    );
    expect(await screen.findByText('Nenhuma mensagem enviada')).toBeTruthy();
    await waitFor(() => expect(server.sent('GET /matters/m-1/overview')).toHaveLength(1));
    expect(server.sent('GET /messages')[0].query.get('matterId')).toBe('m-1');
    expect(screen.queryByText('Enviar mensagem')).toBeNull();
  });

  test('sem conexão, oferece tentar de novo', async () => {
    await openScreen(
      '/painel',
      { painel: ContactPanel },
      {
        'GET /messages': () => {
          throw new TypeError('Network request failed');
        },
      },
    );
    expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
    server.on({ 'GET /messages': MESSAGES });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Audiência confirmada')).toBeTruthy();
  }, 15_000);
});

describe('enviar mensagem', () => {
  test('e-mail: escolhe o primeiro endereço que recebe, preenche o modelo e envia', async () => {
    await openForm({ 'POST /messages/email': MESSAGES[0] }, FORM);
    expect(await screen.findByText('ana.lima@exemplo.com.br')).toBeTruthy();

    await choose('Processo', 'Ana Souza Lima x Banco Exemplo');
    await choose('Modelo', 'Novidade no processo');
    expect(await screen.findByDisplayValue('Novidade: Ana Souza Lima x Banco Exemplo')).toBeTruthy();
    expect(server.sent('POST /messages/render')[0].body).toMatchObject({
      contactId: 'c-ana',
      matterId: 'm-1',
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    await waitFor(() => expect(server.sent('POST /messages/email')).toHaveLength(1));
    expect(server.sent('POST /messages/email')[0].body).toEqual({
      contactId: 'c-ana',
      matterId: 'm-1',
      templateId: 'tpl-novidade',
      to: 'ana.lima@exemplo.com.br',
      subject: 'Novidade: Ana Souza Lima x Banco Exemplo',
      body: 'Olá, Ana Souza Lima. Novidade em Ana Souza Lima x Banco Exemplo.',
    });
    expect(await screen.findByText('E-mail enviado.')).toBeTruthy();
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(server.missing).toEqual([]);
  });

  test('trocar o processo refaz o texto do modelo; com o texto editado, só avisa', async () => {
    await openForm();
    await choose('Processo', 'Ana Souza Lima x Banco Exemplo');
    await choose('Modelo', 'Novidade no processo');
    expect(await screen.findByDisplayValue(/Novidade em Ana Souza Lima x Banco/)).toBeTruthy();

    await choose('Processo', 'Inventário da família Lima');
    expect(await screen.findByDisplayValue(/Novidade em Inventário da família Lima/)).toBeTruthy();

    await write('Mensagem', 'Texto meu sobre o inventário.');
    await choose('Processo', 'Nenhum');
    expect(await screen.findByText(/O texto foi personalizado com outro processo/)).toBeTruthy();
    expect(screen.getByDisplayValue('Texto meu sobre o inventário.')).toBeTruthy();
    expect(server.sent('POST /messages/render')).toHaveLength(2);
  });

  test('a resposta rápida entra depois do que já foi escrito', async () => {
    await openForm();
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Mensagem', 'Bom dia, Ana.');
    await choose('Modelo', 'Resposta rápida: Pedir documentos');
    expect(await screen.findByDisplayValue('Bom dia, Ana.\n\nEnvie uma foto do RG.')).toBeTruthy();
  });

  test('confere os campos antes de enviar', async () => {
    await openForm();
    await screen.findByText('ana.lima@exemplo.com.br');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    expect(await screen.findByText('Assunto, Mensagem')).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(2);
    expect(server.sent('POST /messages/email')).toHaveLength(0);
  });

  test('sair com um texto escrito pergunta antes; sem nada escrito, só fecha', async () => {
    await openForm({}, FORM, { others: ['inicio'] });
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Mensagem', 'Bom dia.');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(confirmDiscard).toHaveBeenCalledTimes(1));
    expect(screen.getByDisplayValue('Bom dia.')).toBeTruthy();
    await write('Mensagem', '');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
  });

  test('WhatsApp: começa pelo número marcado, registra e abre a conversa', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openForm(
      { 'POST /messages/whatsapp': { message: MESSAGES[1], url: 'https://wa.me/5511912345678?text=Oi' } },
      `${FORM}&canal=whatsapp`,
    );
    expect(await screen.findByText('(11) 91234-5678')).toBeTruthy();
    expect(screen.queryByText('Assunto')).toBeNull();
    await write('Mensagem', 'Oi');
    await fireEvent.press(screen.getByRole('button', { name: 'Abrir no WhatsApp' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/5511912345678?text=Oi'));
    expect(server.sent('POST /messages/whatsapp')[0].body).toEqual({
      contactId: 'c-ana',
      matterId: null,
      templateId: null,
      to: '(11) 91234-5678',
      body: 'Oi',
    });
    expect(await screen.findByText('Mensagem registrada no histórico.')).toBeTruthy();
  });

  test('quem partiu de um dos telefones da ficha já o encontra escolhido', async () => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openForm(
      { 'POST /messages/whatsapp': { message: MESSAGES[1], url: 'https://wa.me/5511987654321?text=Oi' } },
      `${FORM}&canal=whatsapp&para=${encodeURIComponent('(11) 98765-4321')}`,
    );
    expect(await screen.findByText('(11) 98765-4321')).toBeTruthy();
    await write('Mensagem', 'Oi');
    await fireEvent.press(screen.getByRole('button', { name: 'Abrir no WhatsApp' }));
    await waitFor(() => expect(server.sent('POST /messages/whatsapp')).toHaveLength(1));
    expect(server.sent('POST /messages/whatsapp')[0].body).toMatchObject({ to: '(11) 98765-4321' });
  });

  test('escritório só para consulta: aberto por um endereço guardado, diz por que não envia', async () => {
    await openForm({}, FORM, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(screen.queryByLabelText('Mensagem')).toBeNull();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(server.sent('GET /messages/context')).toHaveLength(0);
  });

  test('um texto maior que o do WhatsApp não é cortado nem enviado', async () => {
    await openForm();
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Mensagem', 'a'.repeat(2100));
    await fireEvent.press(screen.getByText('WhatsApp'));
    expect(await screen.findByText('Passou 100 do máximo de 2000 caracteres')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Abrir no WhatsApp' }));
    expect(await screen.findByText('Máximo de 2000 caracteres')).toBeTruthy();
    expect(server.sent('POST /messages/whatsapp')).toHaveLength(0);
  });

  test('sem e-mail no cadastro, começa pelo WhatsApp; sem endereço nenhum, não dá para enviar', async () => {
    await openForm({ 'GET /messages/context': { ...CONTEXT, emails: [], matters: [] } });
    expect(await screen.findByText('(11) 91234-5678')).toBeTruthy();
    await fireEvent.press(screen.getByText('E-mail'));
    expect(await screen.findByText('O contato não tem e-mail no cadastro.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar e-mail' })).toBeDisabled();
    expect(screen.queryByText('Processo')).toBeNull();
  });

  test('cliente descadastrado: só administradores reativam', async () => {
    const optedOut = {
      ...CONTEXT,
      optOutAt: '2026-11-01T10:00:00+00:00',
      emails: [{ address: 'ana.lima@exemplo.com.br', blocked: 'OPT_OUT' }],
    };
    let answer: object = optedOut;
    await openForm({
      'GET /messages/context': () => answer,
      'POST /messages/opt-in': () => {
        answer = CONTEXT;
      },
    });
    expect(await screen.findByText('O cliente pediu para não receber e-mails do escritório.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar e-mail' })).toBeDisabled();
    await fireEvent.press(screen.getByText('Reativar'));
    expect(await screen.findByText('O cliente volta a receber e-mails do escritório.')).toBeTruthy();
    expect(server.sent('POST /messages/opt-in')[0].body).toEqual({ contactId: 'c-ana' });
    await waitFor(() =>
      expect(screen.queryByText('O cliente pediu para não receber e-mails do escritório.')).toBeNull(),
    );
  });

  test('quem não administra vê o aviso do descadastro, sem o botão', async () => {
    await openForm({ 'GET /messages/context': { ...CONTEXT, optOutAt: '2026-11-01T10:00:00+00:00' } }, FORM, {
      me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } as never }),
    });
    expect(await screen.findByText('O cliente pediu para não receber e-mails do escritório.')).toBeTruthy();
    expect(screen.queryByText('Reativar')).toBeNull();
  });

  test('a recusa do servidor aparece no campo ou no aviso, e o texto fica', async () => {
    await openForm({
      'POST /messages/email': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'to', message: 'Escolha um e-mail do cadastro do contato.' }],
      }),
    });
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Assunto', 'Oi');
    await write('Mensagem', 'Bom dia.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    expect(await screen.findByText('Escolha um e-mail do cadastro do contato.')).toBeTruthy();

    server.on({
      'POST /messages/email': new Refusal(429, 'RATE_LIMITED', 'Limite de 60 mensagens por hora atingido.'),
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    expect(await screen.findByText('Limite de 60 mensagens por hora atingido.')).toBeTruthy();
    expect(screen.getByDisplayValue('Bom dia.')).toBeTruthy();
  });

  test('com o e-mail enviado, a tela fecha sem esperar o histórico responder', async () => {
    let sent = false;
    const slow = (answer: unknown) => () => (sent ? new Promise(() => undefined) : answer);
    await openForm(
      {
        'GET /messages/context': slow(CONTEXT),
        'GET /message-templates': slow(TEMPLATES),
        'POST /messages/email': () => {
          sent = true;
          return MESSAGES[0];
        },
      },
      FORM,
      { others: ['inicio'] },
    );
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Assunto', 'Oi');
    await write('Mensagem', 'Bom dia.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    expect(await screen.findByText('E-mail enviado.')).toBeTruthy();
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
  });

  test.each([
    ['a internet cai', () => Promise.reject(new TypeError('Network request failed'))],
    ['o servidor cai no meio', () => new Refusal(502, 'HTTP_ERROR')],
  ])('quando %s, o envio pode ter saído: mostra a última mensagem do histórico', async (_case, lost) => {
    await openForm({ 'POST /messages/email': lost, 'GET /messages': [MESSAGES[0]] });
    await screen.findByText('ana.lima@exemplo.com.br');
    await write('Assunto', 'Oi');
    await write('Mensagem', 'Bom dia.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar e-mail' }));
    expect(await screen.findByText('Não recebemos a confirmação do envio')).toBeTruthy();
    expect(
      await screen.findByText(
        'A última mensagem registrada para este contato é “Audiência confirmada”, de 20/12/2026, 10:30. Se for esta, não envie de novo.',
      ),
    ).toBeTruthy();
    // O aviso não manda tentar de novo, e o texto continua no lugar.
    expect(screen.getByText('Não recebemos a confirmação do envio. Confira antes de repetir.')).toBeTruthy();
    expect(screen.getByDisplayValue('Bom dia.')).toBeTruthy();
    expect(server.sent('POST /messages/email')).toHaveLength(1);
  });

  test('no processo, escolhe entre as partes, com o cliente principal primeiro, e trocar recomeça o texto', async () => {
    const party = (id: string, name: string, isClient = false, isMainClient = false) => ({
      id: `p-${id}`,
      contactId: id,
      contactName: name,
      isClient,
      isMainClient,
    });
    await openForm(
      {
        'GET /matters/m-1/overview': {
          matter: {
            parties: [
              party('c-banco', 'Banco Exemplo'),
              party('c-ana', ANA.label, true, true),
              party('c-ana', ANA.label),
            ],
          },
        },
        'POST /messages/email': MESSAGES[0],
      },
      '/contatos/mensagem?processo=m-1&processoNome=Ana%20x%20Banco',
    );
    expect(await screen.findByText(ANA.label)).toBeTruthy();
    await waitFor(() => expect(server.sent('GET /messages/context')).toHaveLength(1));
    expect(server.sent('GET /messages/context')[0].query.get('matterId')).toBe('m-1');
    // Já está no processo: não há outro para escolher.
    expect(screen.queryByText('A mensagem fica também no histórico do processo.')).toBeNull();
    expect(screen.getByText(/Fica no histórico do contato e do processo/)).toBeTruthy();

    await write('Mensagem', 'Texto para a Ana.');
    await choose('Contato, obrigatório', 'Banco Exemplo');
    await waitFor(() => expect(server.sent('GET /messages/context')).toHaveLength(2));
    expect(server.sent('GET /messages/context')[1].query.get('contactId')).toBe('c-banco');
    expect(screen.queryByDisplayValue('Texto para a Ana.')).toBeNull();
  });
});
