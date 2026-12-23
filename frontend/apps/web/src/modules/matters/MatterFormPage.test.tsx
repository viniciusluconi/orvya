import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import MatterFormPage, { type MatterEditField } from './MatterFormPage';
import type { MatterDetail } from './types';
import { formatCnj, type MatterLookupResult } from '@orvya/shared';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'owner' } }),
  usePerms: () => ({ can: () => false, feature: () => true, readOnly: false }),
}));

const existing = {
  id: 'matter',
  recordNumber: '0007',
  type: 'LAWSUIT',
  title: 'Cobrança',
  version: 1,
  instance: 'FIRST',
  responsibleId: 'owner',
  visibility: 'PUBLIC',
  courtDivision: '1ª',
  courtBranch: 'Vara Cível',
  courtForum: 'Foro Central',
  parties: [
    {
      contactId: 'client',
      contactName: 'Cliente',
      roleId: 'role',
      roleName: 'Autor',
      isClient: true,
      isMainClient: true,
    },
  ],
};
const clients: QueryClient[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/matters/matter') return existing;
    if (url === '/lookups/members') return [{ userId: 'owner', name: 'Responsável', status: 'ACTIVE' }];
    return [];
  });
  vi.mocked(api.put).mockResolvedValue({ id: 'matter' });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

function open(path = '/app/matters/new') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/app/matters/new" element={<MatterFormPage />} />
            <Route path="/app/matters/:id/edit" element={<MatterFormPage />} />
            <Route path="/app/matters/:id" element={<p>Processo salvo</p>} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mostra a referência da falha ao abrir a edição e recupera o formulário ao tentar novamente', async () => {
  let fail = true;
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url !== '/matters/matter') return [];
    if (fail)
      throw new ApiError(
        503,
        'UNAVAILABLE',
        'Serviço temporariamente indisponível.',
        undefined,
        'req-processo',
      );
    return existing;
  });
  open('/app/matters/matter/edit');
  const alert = within(await screen.findByRole('alert'));
  expect(alert.getByText('Não foi possível carregar o processo.')).toBeTruthy();
  expect(alert.getByText('Serviço temporariamente indisponível.')).toBeTruthy();
  expect(alert.getByText(/req-processo/)).toBeTruthy();
  fail = false;
  fireEvent.click(alert.getByRole('button', { name: 'Tentar novamente' }));
  expect((await screen.findByLabelText<HTMLInputElement>('Juízo')).value).toContain('Vara Cível');
});

const lookupResult: MatterLookupResult = {
  cnjNumber: '10001236420268260100',
  court: { id: 'court', code: 'TJSP', name: 'Tribunal de Justiça de São Paulo' },
  instance: 'SECOND',
  courtDivision: '2ª Vara Cível / Foro Central',
  actionType: 'Ação de cobrança',
  subject: 'Cobrança de contrato',
  claimValue: '15000.00',
  distributedAt: '2026-10-15',
  parties: [
    {
      contactId: 'client',
      contactName: 'Cliente localizado',
      roleId: 'autor',
      roleName: 'Autor',
      pole: 'ACTIVE',
      isClient: true,
    },
    {
      contactId: null,
      contactName: 'Réu localizado',
      roleId: 'reu',
      roleName: 'Réu',
      pole: 'PASSIVE',
      isClient: false,
    },
  ],
};

it('busca pelo CNJ e preenche os dados e partes no rascunho, sem salvar automaticamente', async () => {
  vi.mocked(api.post).mockImplementation(async (path) =>
    path === '/matters/lookup' ? lookupResult : { id: 'saved' },
  );
  open();
  fireEvent.change(screen.getByLabelText('Número do processo'), {
    target: { value: formatCnj(lookupResult.cnjNumber) },
  });
  fireEvent.change(screen.getByLabelText('Observações'), { target: { value: 'Anotação do escritório' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar dados' }));
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>('Juízo').value).toBe(lookupResult.courtDivision),
  );
  expect(api.post).toHaveBeenCalledWith('/matters/lookup', {
    cnjNumber: lookupResult.cnjNumber,
    courtId: undefined,
  });
  expect(screen.getByLabelText<HTMLInputElement>('Assunto').value).toBe(lookupResult.subject);
  expect(screen.getByLabelText<HTMLTextAreaElement>('Observações').value).toBe('Anotação do escritório');
  expect(screen.getByDisplayValue('Cliente localizado')).toBeTruthy();
  expect(screen.getByDisplayValue('Réu localizado')).toBeTruthy();
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/matters',
      expect.objectContaining({
        courtId: 'court',
        instance: 'SECOND',
        actionType: lookupResult.actionType,
        claimValue: '15000.00',
        distributedAt: '2026-10-15',
        subject: lookupResult.subject,
        parties: expect.arrayContaining([
          expect.objectContaining({ contactId: 'client', isClient: true, roleId: 'autor', pole: 'ACTIVE' }),
          expect.objectContaining({
            contactName: 'Réu localizado',
            isClient: false,
            roleId: 'reu',
            pole: 'PASSIVE',
          }),
        ]),
      }),
    ),
  );
});

it('valida o CNJ antes da consulta e preserva o formulário quando a busca falha', async () => {
  open();
  fireEvent.change(screen.getByLabelText('Número do processo'), { target: { value: '123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar dados' }));
  await screen.findByText('Informe um número CNJ válido para buscar os dados.');
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Número do processo'), {
    target: { value: formatCnj(lookupResult.cnjNumber) },
  });
  fireEvent.change(screen.getByLabelText('Juízo'), { target: { value: 'Juízo informado' } });
  vi.mocked(api.post).mockRejectedValue(
    new ApiError(404, 'NOT_FOUND', 'Nenhum processo encontrado para este número.'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Buscar dados' }));
  await screen.findByText('Nenhum processo encontrado para este número.');
  expect(screen.getByLabelText<HTMLInputElement>('Juízo').value).toBe('Juízo informado');
});

it('ignora a resposta de uma busca quando o número do processo mudou', async () => {
  let finish!: (value: MatterLookupResult) => void;
  vi.mocked(api.post).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  open();
  fireEvent.change(screen.getByLabelText('Número do processo'), {
    target: { value: formatCnj(lookupResult.cnjNumber) },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar dados' }));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('Número do processo'), { target: { value: '123' } });
  await act(async () => finish(lookupResult));
  expect(screen.getByLabelText<HTMLInputElement>('Juízo').value).toBe('');
  expect(screen.queryByDisplayValue('Cliente localizado')).toBeNull();
});

it('preserva campos alterados enquanto a consulta está em andamento', async () => {
  let finish!: (value: MatterLookupResult) => void;
  vi.mocked(api.post).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  open();
  fireEvent.change(screen.getByLabelText('Número do processo'), {
    target: { value: formatCnj(lookupResult.cnjNumber) },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar dados' }));
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('Juízo'), { target: { value: 'Juízo revisado pelo usuário' } });
  await act(async () => finish(lookupResult));
  expect(screen.getByLabelText<HTMLInputElement>('Juízo').value).toBe('Juízo revisado pelo usuário');
  expect(screen.getByLabelText<HTMLInputElement>('Assunto').value).toBe(lookupResult.subject);
});

it('alterna Judicial e Extrajudicial no mesmo cadastro e preserva o juízo durante a alternância', () => {
  open();
  const judicial = screen.getByRole<HTMLInputElement>('radio', { name: 'Judicial' });
  const extrajudicial = screen.getByRole<HTMLInputElement>('radio', { name: 'Extrajudicial' });
  expect(judicial.getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByLabelText('Ficha')).toBeNull();
  expect(screen.queryByLabelText('Pasta')).toBeNull();
  fireEvent.change(screen.getByLabelText('Juízo'), { target: { value: '2ª Vara Cível / Foro Central' } });
  fireEvent.click(extrajudicial);
  expect(extrajudicial.getAttribute('aria-checked')).toBe('true');
  expect(judicial.getAttribute('aria-checked')).toBe('false');
  expect(screen.queryByLabelText('Juízo')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Adicionar processo' })).toBeTruthy();
  fireEvent.click(judicial);
  expect(screen.getByLabelText<HTMLInputElement>('Juízo').value).toBe('2ª Vara Cível / Foro Central');
  expect(extrajudicial.getAttribute('aria-checked')).toBe('false');
});

it('reúne os campos antigos em Juízo e salva sem duplicar Vara e Foro', async () => {
  open('/app/matters/matter/edit');
  const court = await screen.findByLabelText<HTMLInputElement>('Juízo');
  expect(screen.queryByLabelText('Ficha')).toBeNull();
  expect(court.value).toBe('1ª / Vara Cível / Foro Central');
  expect(screen.queryByLabelText('Título')).toBeNull();
  expect(screen.queryByLabelText('Vara')).toBeNull();
  expect(screen.queryByLabelText('Foro')).toBeNull();
  fireEvent.change(court, { target: { value: '2ª Vara Cível / Foro Regional' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/matters/matter',
      expect.objectContaining({
        type: 'LAWSUIT',
        courtDivision: '2ª Vara Cível / Foro Regional',
        courtBranch: null,
        courtForum: null,
      }),
      { 'If-Match': '1' },
    ),
  );
});

it('envia a classificação extrajudicial ao editar um processo existente', async () => {
  open('/app/matters/matter/edit');
  fireEvent.change(await screen.findByLabelText('Link no tribunal'), { target: { value: 'link inválido' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Extrajudicial' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Alterar tipo' }));
  await waitFor(() =>
    expect(screen.getByRole('radio', { name: 'Extrajudicial' }).getAttribute('aria-checked')).toBe('true'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/matters/matter',
      expect.objectContaining({ type: 'CASE', tribunalUrl: null }),
      { 'If-Match': '1' },
    ),
  );
});

function openInline(field?: MatterEditField, matter: object = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/matters/matter']}>
        <FeedbackProvider>
          <MatterFormPage
            inline
            field={field}
            initialMatter={{ ...existing, ...matter } as unknown as MatterDetail}
            onSaved={onSaved}
            onCancel={onCancel}
          />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onSaved, onCancel };
}

it('edita um campo no detalhe e preserva os demais valores, incluindo o juízo legado', async () => {
  const { onSaved } = openInline('notes');
  const input = await screen.findByLabelText<HTMLTextAreaElement>('Observações');
  expect(screen.queryByLabelText('Juízo')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Editar processo' })).toBeNull();
  expect(document.activeElement).toBe(document.body);
  fireEvent.change(input, { target: { value: 'Observação atualizada no detalhe' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/matters/matter',
      expect.objectContaining({
        notes: 'Observação atualizada no detalhe',
        responsibleId: 'owner',
        courtDivision: '1ª',
        courtBranch: 'Vara Cível',
        courtForum: 'Foro Central',
        parties: expect.arrayContaining([expect.objectContaining({ contactId: 'client', roleId: 'role' })]),
      }),
      { 'If-Match': '1' },
    ),
  );
  expect(onSaved).toHaveBeenCalledWith({ id: 'matter' });
});

it('mantém a validação e o rascunho durante a edição de um campo', async () => {
  const { onSaved } = openInline('tribunalUrl');
  const input = await screen.findByLabelText<HTMLInputElement>('Link no tribunal');
  fireEvent.change(input, { target: { value: 'link inválido' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await screen.findByText('Link inválido');
  expect(api.put).not.toHaveBeenCalled();
  expect(input.value).toBe('link inválido');
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'https://tribunal.example/processo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

it('mantém o rascunho quando outro usuário alterou a versão do processo', async () => {
  vi.mocked(api.put).mockRejectedValue(
    new ApiError(409, 'VERSION_CONFLICT', 'O processo foi alterado por outra pessoa.'),
  );
  const { onSaved } = openInline('notes');
  const input = await screen.findByLabelText<HTMLTextAreaElement>('Observações');
  fireEvent.change(input, { target: { value: 'Rascunho que precisa ser preservado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await screen.findByText('O processo foi alterado por outra pessoa.');
  expect(input.value).toBe('Rascunho que precisa ser preservado');
  expect(onSaved).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(false);
});

it('preserva a edição ao cancelar a confirmação e descarta somente por escolha explícita', async () => {
  const { onCancel } = openInline('notes');
  const input = await screen.findByLabelText<HTMLInputElement>('Observações');
  fireEvent.change(input, { target: { value: 'Não gravar' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  await screen.findByRole('dialog', { name: 'Descartar alterações?' });
  expect(onCancel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Descartar alterações?' })).toBeNull());
  expect(input.value).toBe('Não gravar');
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Descartar alterações' }));
  await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
  expect(api.put).not.toHaveBeenCalled();
});

/** Abre o Autocomplete pelo campo e escolhe a opção. */
async function choose(combobox: HTMLElement, option: string | RegExp) {
  fireEvent.click(combobox);
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

function suggestions() {
  vi.mocked(api.get).mockImplementation(async (url, params) => {
    const type = (params as { type?: string } | undefined)?.type;
    if (url === '/matters/matter') return existing;
    if (url === '/lookups/members') return [{ userId: 'owner', name: 'Responsável', status: 'ACTIVE' }];
    if (url === '/suggest' && type === 'contact')
      return [
        { id: 'maria', label: 'Maria Cliente' },
        { id: 'banco', label: 'Banco Réu' },
      ];
    if (url === '/suggest' && type === 'stakeholder-role')
      return [
        { id: 'autor', label: 'Autor' },
        { id: 'reu', label: 'Réu' },
      ];
    if (url === '/suggest' && type === 'responsible')
      return [
        { id: 'owner', label: 'Responsável', kind: 'USER' },
        { id: 'team', label: 'Equipe Cível', sublabel: 'Equipe · 2 membros', kind: 'TEAM' },
      ];
    return [];
  });
}

it('começa pelo tipo e pelo número e cadastra as partes por polo, clientes ou não', async () => {
  suggestions();
  vi.mocked(api.post).mockResolvedValue({ id: 'saved' });
  open();
  const judicial = screen.getByRole('radio', { name: 'Judicial' });
  const number = screen.getByLabelText('Número do processo');
  const after = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(judicial, number)).toBe(true);
  for (const label of ['Instância', 'Juízo', 'Valor da causa', 'Responsável'])
    expect(after(number, screen.getByLabelText(label))).toBe(true);
  expect(screen.queryByText('Clientes')).toBeNull();
  expect(screen.queryByText('Outros envolvidos')).toBeNull();
  fireEvent.change(number, { target: { value: formatCnj(lookupResult.cnjNumber) } });

  const active = screen.getByRole('region', { name: 'Polo ativo' });
  const passive = screen.getByRole('region', { name: 'Polo passivo' });
  // As partes (obrigatórias) vêm logo depois dos dados do processo, antes do assunto e do responsável.
  expect(after(screen.getByLabelText('Valor da causa'), active)).toBe(true);
  for (const label of ['Assunto', 'Observações', 'Responsável'])
    expect(after(passive, screen.getByLabelText(label))).toBe(true);
  await choose(within(active).getByRole('combobox', { name: 'Parte 1 do polo ativo' }), 'Maria Cliente');
  fireEvent.click(within(active).getByRole('checkbox', { name: 'Parte 1 do polo ativo é cliente' }));
  await choose(
    within(active).getByRole('combobox', { name: 'Qualificação da parte 1 do polo ativo' }),
    'Autor',
  );
  // O polo passivo, ainda sem qualificação, recebe a oposta.
  await waitFor(() =>
    expect(
      within(passive).getByRole<HTMLInputElement>('combobox', {
        name: 'Qualificação da parte 1 do polo passivo',
      }).value,
    ).toBe('Réu'),
  );
  await choose(within(passive).getByRole('combobox', { name: 'Parte 1 do polo passivo' }), 'Banco Réu');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/matters',
      expect.objectContaining({
        title: 'Maria Cliente x Banco Réu',
        responsibleId: 'owner',
        responsibleTeamId: null,
        parties: [
          expect.objectContaining({ contactId: 'maria', roleId: 'autor', pole: 'ACTIVE', isClient: true }),
          expect.objectContaining({ contactId: 'banco', roleId: 'reu', pole: 'PASSIVE', isClient: false }),
        ],
      }),
    ),
  );
});

it('exige ao menos uma parte marcada como cliente e move a parte entre os polos', async () => {
  suggestions();
  open();
  const active = screen.getByRole('region', { name: 'Polo ativo' });
  await choose(within(active).getByRole('combobox', { name: 'Parte 1 do polo ativo' }), 'Maria Cliente');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(await screen.findByText('Informe ao menos um cliente')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(within(active).getByRole('button', { name: 'Mover para o polo passivo' }));
  const passive = screen.getByRole('region', { name: 'Polo passivo' });
  await waitFor(() =>
    expect(within(passive).getAllByRole('combobox', { name: /^Parte \d do polo passivo$/ })).toHaveLength(2),
  );
  expect(within(passive).getByDisplayValue('Maria Cliente')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar ao polo ativo' }));
  expect(within(active).getAllByRole('combobox', { name: /^Parte \d do polo ativo$/ })).toHaveLength(1);
});

it('aceita uma equipe como responsável e envia a equipe no lugar do usuário', async () => {
  suggestions();
  open('/app/matters/matter/edit');
  const responsible = await screen.findByRole<HTMLInputElement>('combobox', { name: 'Responsável' });
  await waitFor(() => expect(responsible.value).toBe('Responsável'));
  await choose(responsible, /Equipe Cível/);
  expect(responsible.value).toBe('Equipe Cível');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/matters/matter',
      expect.objectContaining({ responsibleId: null, responsibleTeamId: 'team' }),
      { 'If-Match': '1' },
    ),
  );
});

it('avisa quando o atendimento não carrega e só abre o cadastro depois de trazer os dados dele', async () => {
  let fail = true;
  vi.mocked(api.post).mockImplementation(async (path) => {
    if (path !== '/consultations/atendimento/convert') return { id: 'saved' };
    if (fail) throw new ApiError(503, 'UNAVAILABLE', 'Serviço temporariamente indisponível.');
    return {
      title: 'x',
      clients: [{ id: 'c1', name: 'Ana Cliente' }],
      responsibleId: 'owner',
      notes: 'Relato inicial',
    };
  });
  open('/app/matters/new?type=LAWSUIT&fromConsultation=atendimento');
  const alert = within(await screen.findByRole('alert'));
  expect(alert.getByText('Não foi possível carregar o atendimento.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
  fail = false;
  fireEvent.click(alert.getByRole('button', { name: 'Tentar novamente' }));
  expect((await screen.findByLabelText<HTMLTextAreaElement>('Observações')).value).toBe('Relato inicial');
});

it('avisa quando o contato do cadastro não carrega', async () => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/contacts/c1') throw new ApiError(500, 'INTERNAL', 'Erro inesperado.');
    return [];
  });
  open('/app/matters/new?clientId=c1');
  expect(
    within(await screen.findByRole('alert')).getByText('Não foi possível carregar o contato.'),
  ).toBeTruthy();
});

it('diz por extenso o erro de um campo que não está na gaveta', async () => {
  vi.mocked(api.put).mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'responsibleId', message: 'Responsável inválido' }],
    }),
  );
  openInline('notes');
  fireEvent.change(await screen.findByLabelText('Observações'), { target: { value: 'Nova' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(
    await screen.findByText('Corrija antes em “Responsável e acesso”: Responsável inválido.'),
  ).toBeTruthy();
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
});

it('edita as observações do processo cujo acesso era de uma equipe excluída', async () => {
  openInline('notes', { visibility: 'TEAM', teamId: null });
  fireEvent.change(await screen.findByLabelText('Observações'), { target: { value: 'Nova' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  expect(vi.mocked(api.put).mock.calls[0][1]).toMatchObject({
    notes: 'Nova',
    visibility: 'TEAM',
    teamId: null,
  });
});

it('edita as observações de processo sem cliente marcado, sem exigir mexer nas partes', async () => {
  const imported = {
    ...existing,
    subject: null,
    notes: null,
    parties: [{ ...existing.parties[0], roleId: null, roleName: null, isClient: false, isMainClient: false }],
  } as unknown as MatterDetail;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <MatterFormPage inline fields={['subject', 'notes']} initialMatter={imported} onSaved={vi.fn()} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Observações'), { target: { value: 'Nova observação' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  expect(vi.mocked(api.put).mock.calls[0][1]).toMatchObject({
    notes: 'Nova observação',
    parties: [{ contactId: 'client', isClient: false }],
  });
});
