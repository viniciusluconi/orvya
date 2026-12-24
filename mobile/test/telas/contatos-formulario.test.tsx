import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { ANA, PADARIA } from '../dados/contatos';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { EditContactScreen, NewContactScreen } from '@/features/contatos/formulario/ContactFormScreen';
import { confirm, confirmDiscard } from '@/lib/dialogs';

jest.mock('@/lib/dialogs', () => ({
  ...jest.requireActual('@/lib/dialogs'),
  confirm: jest.fn(async () => true),
  confirmDiscard: jest.fn(async () => true),
}));

let mockKeys = 0;
jest.mock('expo-crypto', () => ({
  ...jest.requireActual('expo-crypto'),
  randomUUID: () => `chave-${++mockKeys}`,
}));

const others = ['contatos/[id]/index', 'agenda'];
const openNew = (query = '', answers: Record<string, unknown> = {}) =>
  openScreen(
    `/contatos/novo${query}`,
    { _layout: Stack as ComponentType, 'contatos/novo': NewContactScreen },
    { 'GET /contacts/duplicates': [], 'POST /contacts': { ...ANA, id: 'c-novo' }, ...answers },
    { others },
  );
const openEdit = (contact: object = ANA, answers: Record<string, unknown> = {}) =>
  openScreen(
    '/contatos/c-ana/editar',
    { _layout: Stack as ComponentType, 'contatos/[id]/editar': EditContactScreen },
    {
      'GET /contacts/duplicates': [],
      'GET /contacts/c-ana': contact,
      'PUT /contacts/c-ana': contact,
      ...answers,
    },
    { others },
  );

const write = (label: string, text: string, index = 0) =>
  fireEvent.changeText(screen.getAllByLabelText(label)[index], text);
const save = () => fireEvent.press(screen.getByRole('button', { name: 'Salvar' }));
const body = (route: string) => server.sent(route).at(-1)!.body as Record<string, any>;
const choose = async (field: string, option: string, index = 0) => {
  await fireEvent.press(screen.getAllByRole('button', { name: field })[index]);
  await fireEvent.press((await screen.findAllByText(option)).at(-1)!);
};

beforeEach(() => jest.clearAllMocks());

describe('adicionar contato', () => {
  test('pessoa física: máscaras, linhas em branco de fora, e a ficha nova aberta em seguida', async () => {
    await openNew();
    expect(await screen.findByText('Identificação')).toBeTruthy();
    await write('Nome', '  Ana Souza Lima ');
    await write('CPF', '52998224725');
    expect(screen.getByDisplayValue('529.982.247-25')).toBeTruthy();
    await write('Número', '+55 11 98765-4321');
    expect(screen.getByDisplayValue('(11) 98765-4321')).toBeTruthy();
    await choose('Perfil', 'Cliente');
    await choose('Estado civil', 'Casado(a)');
    await save();

    await waitFor(() => expect(screen).toHavePathname('/contatos/c-novo'));
    expect(await screen.findByText('Contato salvo.')).toBeTruthy();
    expect(body('POST /contacts')).toMatchObject({
      kind: 'PERSON',
      isClient: true,
      name: 'Ana Souza Lima',
      nickname: null,
      maritalStatus: 'MARRIED',
      phones: [{ type: 'MOBILE_BUSINESS', number: '(11) 98765-4321', operator: null }],
      // A linha de e-mail que o formulário já traz ficou em branco: não é enviada.
      emails: [],
      websites: [],
      addresses: [],
      documents: { cpf: '52998224725', cnpj: null },
    });
    expect(server.sent('POST /contacts')[0].headers['Idempotency-Key']).toBe('chave-1');
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(server.missing).toEqual([]);
  });

  test('nome e perfil vindos de quem abriu o formulário', async () => {
    await openNew('?nome=Bruno%20Reis&cliente=1');
    expect(await screen.findByDisplayValue('Bruno Reis')).toBeTruthy();
    await save();
    await waitFor(() => expect(server.sent('POST /contacts')).toHaveLength(1));
    expect(body('POST /contacts')).toMatchObject({ name: 'Bruno Reis', isClient: true });
  });

  test('confere os campos e resume o que falta, na ordem da tela', async () => {
    await openNew();
    await screen.findByText('Identificação');
    await write('CPF', '11111111111');
    await write('Email', 'ana@');
    await fireEvent.press(screen.getByText('Adicionar endereço'));
    await write('Rua', 'Av. Exemplo');
    await save();
    expect(await screen.findByText('Nome, CPF, E-mails, Endereços')).toBeTruthy();
    expect(screen.getByText('CPF inválido.')).toBeTruthy();
    expect(screen.getByText('E-mail inválido.')).toBeTruthy();
    // Nome, CEP, número, bairro, cidade e estado.
    expect(screen.getAllByText('Obrigatório')).toHaveLength(6);
    expect(server.sent('POST /contacts')).toHaveLength(0);

    await write('Nome', 'Ana');
    expect(await screen.findByText('CPF, E-mails, Endereços')).toBeTruthy();
  });

  test('pessoa jurídica tem os próprios campos, e o CPF digitado antes não vai junto', async () => {
    await openNew();
    await screen.findByText('Identificação');
    await write('CPF', '52998224725');
    await fireEvent.press(screen.getByText('Pessoa jurídica'));
    await write('Empresa', 'Padaria Exemplo Ltda.');
    await write('CNPJ', '11222333000181');
    await write('Inscrição estadual', 'ISENTO');
    await write('Pessoa de contato', 'Bruno Reis');
    await fireEvent.press(screen.getByText('Optante pelo Simples Nacional'));
    expect(screen.queryByText('Dados complementares')).toBeNull();
    expect(screen.queryByText('Usar CPF')).toBeNull();
    await save();
    await waitFor(() => expect(server.sent('POST /contacts')).toHaveLength(1));
    expect(body('POST /contacts')).toMatchObject({
      kind: 'COMPANY',
      name: 'Padaria Exemplo Ltda.',
      contactPerson: 'Bruno Reis',
      simplesNacional: true,
      documents: { cpf: null, cnpj: '11222333000181', stateRegistration: 'ISENTO' },
    });
  });

  test('um CPF inválido por trás do CNPJ volta à tela em vez de travar o envio sem explicação', async () => {
    await openNew();
    await screen.findByText('Identificação');
    await write('Nome', 'Ana');
    await write('CPF', '111');
    await fireEvent.press(screen.getByText('Usar CNPJ'));
    expect(screen.getByLabelText('CNPJ')).toBeTruthy();
    await save();
    expect(await screen.findByText('CPF inválido.')).toBeTruthy();
    expect(screen.getByDisplayValue('111')).toBeTruthy();
  });

  test('o CEP completa só o que está vazio', async () => {
    const lookup = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        logradouro: 'Rua do CEP',
        bairro: 'Bairro do CEP',
        localidade: 'Recife',
        uf: 'PE',
      }),
    } as Response);
    await openNew();
    await screen.findByText('Identificação');
    await fireEvent.press(screen.getByText('Adicionar endereço'));
    await write('Rua', 'Rua escrita à mão');
    await write('CEP', '50050200');
    expect(await screen.findByDisplayValue('Bairro do CEP')).toBeTruthy();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('Rua escrita à mão')).toBeTruthy();
    expect(screen.getByDisplayValue('Recife')).toBeTruthy();
    expect(screen.getByText('PE')).toBeTruthy();
    lookup.mockRestore();
  });

  test('avisa de contato repetido sem impedir de salvar, e mostra quem é', async () => {
    await openNew('', {
      'GET /contacts/duplicates': [{ id: 'c-ana', name: 'Ana Souza Lima', matches: ['document', 'email'] }],
      'GET /contacts/c-ana': ANA,
    });
    await screen.findByText('Identificação');
    await write('Nome', 'Ana S. Lima');
    await write('CPF', '529.982');
    await write('CPF', '529.982.247-25');
    expect(await screen.findByText('Pode ser um contato repetido')).toBeTruthy();
    // Um CPF pela metade não vai ao servidor.
    expect(server.sent('GET /contacts/duplicates')).toHaveLength(1);
    expect(server.sent('GET /contacts/duplicates')[0].query.get('document')).toBe('529.982.247-25');
    expect(screen.getByText(/já tem o mesmo CPF\/CNPJ e o mesmo e-mail/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Ana Souza Lima'));
    expect(await screen.findByText('Abrir este contato')).toBeTruthy();
    expect(await screen.findByText('São Paulo/SP')).toBeTruthy();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Fechar' }).at(-1)!);

    await save();
    await waitFor(() => expect(server.sent('POST /contacts')).toHaveLength(1));
  });

  test('a recusa do servidor vai para a linha certa, mesmo com uma linha em branco antes', async () => {
    await openNew('', {
      'POST /contacts': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'phones.0.number', message: 'Número recusado.' }],
      }),
    });
    await screen.findByText('Identificação');
    await write('Nome', 'Ana');
    await fireEvent.press(screen.getByText('Adicionar telefone'));
    await write('Número', '11987654321', 1);
    await save();
    expect(await screen.findByText('Número recusado.')).toBeTruthy();
    // No título do grupo e no aviso do alto da tela.
    expect(screen.getAllByText('Telefones')).toHaveLength(2);
    // Tirar a linha em branco não leva o erro para outra.
    await fireEvent.press(screen.getByRole('button', { name: 'Remover telefone 1' }));
    expect(screen.getByDisplayValue('(11) 98765-4321')).toBeTruthy();
    expect(screen.queryByText('Número recusado.')).toBeNull();
  });

  test('repetir o envio depois de uma falha usa a mesma chave; mudar os dados, outra', async () => {
    await openNew('', {
      'POST /contacts': () => {
        throw new TypeError('Network request failed');
      },
    });
    await screen.findByText('Identificação');
    await write('Nome', 'Ana');
    await save();
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeTruthy();
    await save();
    await waitFor(() => expect(server.sent('POST /contacts')).toHaveLength(2));
    await write('Apelido', 'Aninha');
    await save();
    await waitFor(() => expect(server.sent('POST /contacts')).toHaveLength(3));
    const [first, second, third] = server
      .sent('POST /contacts')
      .map(({ headers }) => headers['Idempotency-Key']);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });
});

describe('editar contato', () => {
  test('envia a ficha inteira, com só o que mudou de diferente', async () => {
    await openEdit({ ...ANA, campoNovo: 'do servidor' });
    expect(await screen.findByDisplayValue('Ana Souza Lima')).toBeTruthy();
    expect(screen.getByText('10/05/1990')).toBeTruthy();
    // O endereço gravado aparece resumido.
    expect(
      screen.getByText('Av. Exemplo, 100 - ap. 12 · Centro · São Paulo/SP · CEP 01310-100'),
    ).toBeTruthy();
    await write('Apelido', 'Ana L.');
    await save();
    expect(await screen.findByText('Contato atualizado.')).toBeTruthy();
    const {
      id,
      tenantId,
      photoKey,
      createdById,
      createdByName,
      createdAt,
      updatedAt,
      deletedAt,
      messagesOptOutAt,
      tagIds,
      tags,
      canEdit,
      canDelete,
      ...record
    } = ANA;
    expect(body('PUT /contacts/c-ana')).toEqual({
      ...record,
      nickname: 'Ana L.',
      birthDate: '1990-05-10',
      campoNovo: 'do servidor',
    });
    await waitFor(() => expect(screen).toHavePathname('/agenda'));
  });

  test('mexer num documento preserva os outros', async () => {
    await openEdit();
    await screen.findByDisplayValue('Ana Souza Lima');
    await fireEvent.press(screen.getByRole('button', { name: 'Outros documentos, 1 preenchido' }));
    await write('Número, PIS', '123.45678.90-1');
    await save();
    await waitFor(() => expect(server.sent('PUT /contacts/c-ana')).toHaveLength(1));
    expect(body('PUT /contacts/c-ana').documents).toMatchObject({
      cpf: '52998224725',
      pis: '123.45678.90-1',
      rg: { number: '12.345.678-9', issuer: 'SSP/SP', issuedAt: '2010-03-02' },
      cnh: { number: '998877', category: 'AB', expiresAt: '2030-01-15' },
    });
  });

  test('a ficha alterada por outra pessoa pede confirmação antes de ser trocada', async () => {
    let updatedAt = ANA.updatedAt;
    await openEdit(ANA, { 'GET /contacts/c-ana': () => ({ ...ANA, updatedAt }) });
    await screen.findByDisplayValue('Ana Souza Lima');
    updatedAt = '2026-12-22T10:00:00.000Z';
    await write('Apelido', 'Ana L.');
    jest.mocked(confirm).mockResolvedValueOnce(false);
    await save();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(server.sent('PUT /contacts/c-ana')).toHaveLength(0);
    expect(screen.getByDisplayValue('Ana L.')).toBeTruthy();
    await save();
    await waitFor(() => expect(server.sent('PUT /contacts/c-ana')).toHaveLength(1));
  });

  test('abre a seção recolhida que o servidor recusou', async () => {
    await openEdit(ANA, {
      'PUT /contacts/c-ana': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'comments', message: 'Máximo de 5000 caracteres' }],
      }),
    });
    await screen.findByDisplayValue('Ana Souza Lima');
    expect(screen.queryByLabelText('Comentários')).toBeNull();
    await save();
    expect(await screen.findByText('Máximo de 5000 caracteres')).toBeTruthy();
    expect(screen.getByDisplayValue(/Prefere contato pela manhã/)).toBeTruthy();
  });

  test('pessoa jurídica com CPF antigo: ele aparece e não some sozinho', async () => {
    const documents = { ...PADARIA.documents, cpf: '52998224725' };
    await openEdit({ ...PADARIA, id: 'c-ana', documents });
    expect(await screen.findByDisplayValue('529.982.247-25')).toBeTruthy();
    await write('Cargo', 'Dono');
    await save();
    await waitFor(() => expect(server.sent('PUT /contacts/c-ana')).toHaveLength(1));
    expect(body('PUT /contacts/c-ana')).toMatchObject({ contactRole: 'Dono', documents });
  });

  test('pessoa jurídica: um CPF digitado por engano não trava o envio nem fica gravado escondido', async () => {
    await openEdit({ ...PADARIA, id: 'c-ana' });
    await fireEvent.press(await screen.findByText('Pessoa física'));
    await write('CPF', '123');
    await fireEvent.press(screen.getByText('Pessoa jurídica'));
    expect(screen.queryByLabelText('CPF')).toBeNull();
    await write('Cargo', 'Dono');
    await save();
    await waitFor(() => expect(server.sent('PUT /contacts/c-ana')).toHaveLength(1));
    expect(body('PUT /contacts/c-ana')).toMatchObject({
      kind: 'COMPANY',
      documents: { cpf: null, cnpj: '11222333000181', stateRegistration: 'ISENTO' },
    });
  });

  test('sem permissão, o aviso do servidor aparece e nada se perde', async () => {
    await openEdit(ANA, {
      'PUT /contacts/c-ana': new Refusal(
        403,
        'FORBIDDEN',
        'Você não tem permissão para editar este contato.',
      ),
    });
    await screen.findByDisplayValue('Ana Souza Lima');
    await write('Apelido', 'Ana L.');
    await save();
    expect(await screen.findByText('Você não tem permissão para editar este contato.')).toBeTruthy();
    expect(screen.getByDisplayValue('Ana L.')).toBeTruthy();
  });

  test('contato que não existe mais', async () => {
    await openEdit(new Refusal(404, 'NOT_FOUND', 'Contato não encontrado.'));
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  });
});

describe('sem poder gravar', () => {
  const readOnly = person({ tenant: { readOnly: true } });

  test('escritório só para consulta: os formulários dizem por quê e não pedem nada ao servidor', async () => {
    await openScreen(
      '/contatos/novo',
      { _layout: Stack as ComponentType, 'contatos/novo': NewContactScreen },
      {},
      { me: readOnly },
    );
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(screen.queryByLabelText('Nome')).toBeNull();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();

    await openScreen(
      '/contatos/c-ana/editar',
      { _layout: Stack as ComponentType, 'contatos/[id]/editar': EditContactScreen },
      { 'GET /contacts/c-ana': ANA },
      { me: readOnly },
    );
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(server.sent('GET /contacts/c-ana')).toHaveLength(0);
  });

  test('quem não pode editar este contato vê o motivo no lugar dos campos', async () => {
    await openEdit({ ...ANA, canEdit: false });
    expect(await screen.findByText('Você não tem permissão para editar este contato.')).toBeTruthy();
    expect(screen.queryByDisplayValue('Ana Souza Lima')).toBeNull();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  });
});
