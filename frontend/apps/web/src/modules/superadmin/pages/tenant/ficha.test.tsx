import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api';
import { date, todayIso } from '@/lib/format';
import { AuditList } from '../../components/shared';
import type { TenantDetail } from '../../components/TenantActionModal';
import OfficeDetailPage from '../accounts/OfficeDetailPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'operator',
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['CLIENTS', 'BILLING', 'PLATFORM'],
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const office = (id: string, over: Partial<TenantDetail> = {}) =>
  ({
    id,
    name: `Escritório ${id}`,
    slug: id.toLowerCase(),
    document: null,
    oabNumber: null,
    ccm: null,
    email: null,
    phone: null,
    website: null,
    address: null,
    timezone: 'America/Sao_Paulo',
    status: 'ACTIVE',
    trialEndsAt: null,
    suspendedAt: null,
    suspendedReason: null,
    internalNotes: null,
    customLimits: null,
    deletedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    owner: null,
    subscription: null,
    planLimits: null,
    limits: {},
    usage: {},
    limitSources: {},
    recentAudit: [],
    activeMembers: 1,
    recentExport: null,
    ...over,
  }) as unknown as TenantDetail;

/** Abre a ficha com os escritórios dados; `saved` troca o que a API devolve na próxima leitura. */
function open(...offices: TenantDetail[]) {
  const stored = new Map(offices.map((t) => [t.id, t]));
  const get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    const id = /^\/superadmin\/tenants\/([^/]+)$/.exec(path)?.[1];
    return (id ? stored.get(id) : { attribution: null, howHeard: null, data: [], total: 0 }) as never;
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  function Shortcuts() {
    const navigate = useNavigate();
    return (
      <>
        <button onClick={() => navigate('/o/B')}>ir ao B</button>
        <button onClick={() => navigate(-1)}>voltar</button>
      </>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/o/${offices[0].id}`]}>
        <FeedbackProvider>
          <Shortcuts />
          <Routes>
            <Route path="/o/:id" element={<OfficeDetailPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    get,
    client,
    store: (t: TenantDetail) => stored.set(t.id, t),
    reload: (id: string) => client.refetchQueries({ queryKey: ['sa', 'tenant', id], exact: true }),
  };
}

const notes = async () =>
  (await screen.findByRole('textbox', { name: 'Observações internas' })) as HTMLTextAreaElement;
const saveNotes = () => screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;

it('as observações de um escritório não aparecem na ficha de outro', async () => {
  open(office('A', { internalNotes: 'Nota do A' }), office('B', { internalNotes: 'Nota do B' }));
  expect((await notes()).value).toBe('Nota do A');
  fireEvent.click(screen.getByText('ir ao B'));
  await screen.findByRole('heading', { level: 1, name: 'Escritório B' });
  expect((await notes()).value).toBe('Nota do B');
  fireEvent.click(screen.getByText('voltar'));
  await screen.findByRole('heading', { level: 1, name: 'Escritório A' });
  expect((await notes()).value).toBe('Nota do A');
  expect(saveNotes().disabled).toBe(true);
});

it('a observação gravada por outra pessoa entra no campo, e Salvar não a apaga', async () => {
  const { store, reload } = open(office('A', { internalNotes: 'Antiga' }));
  await notes();
  store(office('A', { internalNotes: 'Gravada por outra pessoa' }));
  await reload('A');
  await waitFor(async () => expect((await notes()).value).toBe('Gravada por outra pessoa'));
  expect(saveNotes().disabled).toBe(true);
  fireEvent.change(await notes(), { target: { value: 'Meu texto' } });
  expect(saveNotes().disabled).toBe(false);
  store(office('A', { internalNotes: 'Outra mudança' }));
  await reload('A');
  await screen.findByText(/Os dados salvos foram atualizados durante sua edição/);
  expect((await notes()).value).toBe('Meu texto');
});

it('salvar as observações manda só elas e volta a ficar sem mudança', async () => {
  const { store } = open(office('A', { internalNotes: 'Antiga' }));
  const patch = vi.spyOn(api, 'patch').mockImplementation(async () => {
    const saved = office('A', { internalNotes: 'Nova' });
    store(saved);
    return saved as never;
  });
  fireEvent.change(await notes(), { target: { value: 'Nova ' } });
  fireEvent.click(saveNotes());
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/superadmin/tenants/A', { internalNotes: 'Nova ' }),
  );
  await waitFor(async () => expect((await notes()).value).toBe('Nova'));
  expect(saveNotes().disabled).toBe(true);
  expect(screen.queryByText(/Os dados salvos foram atualizados durante sua edição/)).toBeNull();
  fireEvent.change(await notes(), { target: { value: 'Mais uma' } });
  expect(saveNotes().disabled).toBe(false);
});

it('as observações não mudam enquanto são salvas, e o que se digita logo depois fica', async () => {
  const { get } = open(office('A', { internalNotes: 'Antiga' }));
  let finish!: (saved: TenantDetail) => void;
  let fail!: (e: Error) => void;
  vi.spyOn(api, 'patch').mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        finish = resolve as never;
        fail = reject;
      }),
  );
  const field = await notes();
  fireEvent.change(field, { target: { value: 'Primeira parte' } });
  fireEvent.click(saveNotes());
  await waitFor(() => expect(field.readOnly).toBe(true));
  // A falha devolve o campo com o texto por salvar.
  fail(new Error('sem rede'));
  await waitFor(() => expect(field.readOnly).toBe(false));
  expect(field.value).toBe('Primeira parte');
  fireEvent.click(saveNotes());
  await waitFor(() => expect(field.readOnly).toBe(true));

  // Salvo, com a releitura da ficha ainda a caminho.
  const saved = office('A', { internalNotes: 'Primeira parte' });
  let reread!: () => void;
  const read = get.getMockImplementation()!;
  get.mockImplementation((path: string) =>
    path === '/superadmin/tenants/A'
      ? new Promise((resolve) => {
          reread = () => resolve({ ...saved, website: 'https://relida.adv.br' } as never);
        })
      : read(path),
  );
  finish(saved);
  await waitFor(() => expect(field.readOnly).toBe(false));
  expect(saveNotes().disabled).toBe(true);
  fireEvent.change(field, { target: { value: 'Primeira parte e mais um trecho' } });
  await waitFor(() => expect(reread).toBeTruthy());
  reread();
  await screen.findByText('https://relida.adv.br');
  expect(field.value).toBe('Primeira parte e mais um trecho');
  expect(saveNotes().disabled).toBe(false);
  expect(screen.queryByText(/Os dados salvos foram atualizados durante sua edição/)).toBeNull();
});

it('mostra o CEP que o escritório cadastrou e o devolve ao salvar o cadastro', async () => {
  const address = { zipCode: '01310-100', street: 'Avenida Paulista', city: 'São Paulo', state: 'SP' };
  open(office('A', { address }));
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  await screen.findByText(/01310-100/);
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  expect((within(drawer).getByLabelText('CEP') as HTMLInputElement).value).toBe('01310-100');
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect(patch.mock.calls[0][1]).toMatchObject({ address });
  // As observações ficam em outro cartão: esta gaveta não as manda.
  expect(patch.mock.calls[0][1]).not.toHaveProperty('internalNotes');
});

it('lê também o CEP gravado com o nome antigo e o manda no campo certo', async () => {
  open(office('A', { address: { postalCode: '80010-000', city: 'Curitiba' } }));
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  await screen.findByText(/80010-000/);
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect((patch.mock.calls[0][1] as { address: unknown }).address).toEqual({
    zipCode: '80010-000',
    city: 'Curitiba',
  });
});

const today = todayIso();
/** Escritório do plano de 1.500 processos com 1.200 monitorados. */
const busy = (over: Partial<TenantDetail> = {}) =>
  office('A', {
    planLimits: { maxUsers: 10, monitoredLawsuits: 1500, publicationNames: 5 },
    limits: { maxUsers: 10, monitoredLawsuits: 1500, publicationNames: 5 },
    usage: {
      users: 4,
      maxUsers: 4,
      monitoredLawsuits: 1200,
      suspendedMonitorings: 0,
      publicationNames: 1,
    },
    ...over,
  });
async function openLimits(t: TenantDetail) {
  open(t);
  const put = vi.spyOn(api, 'put').mockResolvedValue({} as never);
  fireEvent.click(await screen.findByRole('tab', { name: 'Plano e limites' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Conceder exceção' }));
  const dialog = await screen.findByRole('dialog', { name: /^Limites de/ });
  return {
    put,
    dialog,
    plan: (label: string) =>
      fireEvent.click(within(dialog).getByRole('checkbox', { name: `Usar do plano — ${label}` })),
    value: (label: string, text: string) =>
      fireEvent.change(within(dialog).getByRole('textbox', { name: `Valor — ${label}` }), {
        target: { value: text },
      }),
    until: (label: string, text: string) =>
      fireEvent.change(within(dialog).getByRole('textbox', { name: `Validade — ${label}` }), {
        target: { value: text },
      }),
    save: () => fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar limites' })),
  };
}

it.each([
  ['1.500', 1500],
  ['1500', 1500],
  ['10.000', 10000],
])('lê o limite do jeito que a tela o escreve: %s', async (text, value) => {
  const limits = await openLimits(busy());
  limits.plan('Processos monitorados');
  limits.value('Processos monitorados', text);
  limits.save();
  await waitFor(() => expect(limits.put).toHaveBeenCalledOnce());
  expect(limits.put.mock.calls[0]).toEqual([
    '/superadmin/tenants/A/limits',
    {
      limits: {
        maxUsers: null,
        monitoredLawsuits: { value, expiresAt: null },
        publicationNames: null,
      },
      reason: null,
    },
  ]);
});

it.each(['1.5', '1,5', '1.50', '1500,00', '1.500,00', '0.500'])(
  'recusa o limite ambíguo com o motivo no campo: %s',
  async (text) => {
    const limits = await openLimits(busy());
    limits.plan('Processos monitorados');
    limits.value('Processos monitorados', text);
    limits.save();
    await within(limits.dialog).findByText('Informe um número inteiro, como 1500 ou 1.500.');
    expect(limits.put).not.toHaveBeenCalled();
  },
);

it('não aceita exceção sem valor nem com validade que já passou', async () => {
  const limits = await openLimits(busy());
  limits.plan('Usuários');
  limits.until('Usuários', '31/12/2025');
  limits.save();
  await within(limits.dialog).findByText('Informe o valor ou marque "Usar do plano".');
  await within(limits.dialog).findByText('Escolha hoje ou uma data futura.');
  expect(limits.put).not.toHaveBeenCalled();
  limits.value('Usuários', '20');
  limits.until('Usuários', date(today));
  limits.save();
  await waitFor(() =>
    expect(limits.put.mock.calls[0]?.[1]).toMatchObject({
      limits: { maxUsers: { value: 20, expiresAt: today } },
    }),
  );
});

it('mostra no campo o motivo que o servidor devolveu', async () => {
  const limits = await openLimits(busy());
  limits.put.mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'limits.maxUsers.expiresAt', message: 'Escolha hoje ou uma data futura.' }],
    }),
  );
  limits.plan('Usuários');
  limits.value('Usuários', '20');
  limits.save();
  await within(limits.dialog).findByText('Escolha hoje ou uma data futura.');
});

it('pede confirmação antes de gravar um limite abaixo do uso atual', async () => {
  const limits = await openLimits(busy());
  limits.plan('Processos monitorados');
  limits.value('Processos monitorados', '2');
  limits.plan('Usuários');
  limits.value('Usuários', '3');
  limits.save();
  const ask = await screen.findByRole('dialog', { name: 'Salvar limite abaixo do uso atual?' });
  expect(ask.textContent).toContain(
    'Processos monitorados: 1.200 em uso e novo limite de 2. Ao salvar, 1.198 processos deixam de ser acompanhados.',
  );
  expect(ask.textContent).toContain(
    'Usuários: 4 em uso e novo limite de 3. O que já existe continua, mas nada novo pode ser incluído.',
  );
  fireEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByText(/deixam de ser acompanhados/)).toBeNull());
  expect(limits.put).not.toHaveBeenCalled();
  limits.save();
  const again = await screen.findByRole('dialog', { name: 'Salvar limite abaixo do uso atual?' });
  fireEvent.click(within(again).getByRole('button', { name: 'Salvar limites' }));
  await waitFor(() => expect(limits.put).toHaveBeenCalledOnce());
});

it('confirma também a volta ao plano quando ela fica abaixo do uso', async () => {
  const limits = await openLimits(
    busy({
      planLimits: { maxUsers: 10, monitoredLawsuits: 100, publicationNames: 5 },
      customLimits: { monitoredLawsuits: { value: 1500, expiresAt: null } },
    }),
  );
  limits.plan('Processos monitorados');
  limits.save();
  await screen.findByText(/1\.200 em uso e novo limite de 100\. Ao salvar, 1\.100 processos/);
  expect(limits.put).not.toHaveBeenCalled();
});

it('abre a exceção já vencida como limite do plano', async () => {
  const limits = await openLimits(
    busy({ customLimits: { maxUsers: { value: 50, expiresAt: '2025-12-31' } } }),
  );
  expect(
    within(limits.dialog)
      .getByRole('checkbox', { name: 'Usar do plano — Usuários' })
      .getAttribute('aria-checked'),
  ).toBe('true');
});

it('escreve suspensos e vagas no singular e no plural', async () => {
  const { store, reload } = open(
    busy({ usage: { maxUsers: 1, monitoredLawsuits: 1499, suspendedMonitorings: 1, publicationNames: 0 } }),
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Plano e limites' }));
  await screen.findByText('1 suspenso · 1 vaga');
  store(busy());
  await reload('A');
  await screen.findByText('0 suspensos · 300 vagas');
});

it('Editar escritório marca o campo que o servidor recusou', async () => {
  open(office('A', { address: { city: 'Campinas' } }));
  const errors = {
    oabNumber: 'Motivo da OAB.',
    ccm: 'Motivo do CCM.',
    phone: 'Motivo do telefone.',
    website: 'Motivo do site.',
    email: 'E-mail inválido.',
    'address.zipCode': 'Motivo do CEP.',
    'address.state': 'Máximo de 2 caracteres.',
    'address.city': 'Motivo da cidade.',
  };
  vi.spyOn(api, 'patch').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: Object.entries(errors).map(([path, message]) => ({ path, message })),
    }),
  );
  await notes();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  const state = within(drawer).getByLabelText('UF') as HTMLInputElement;
  expect(state.maxLength).toBe(2);
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await within(drawer).findByText('Máximo de 2 caracteres.');
  for (const message of Object.values(errors)) expect(within(drawer).getByText(message)).toBeTruthy();
  expect(state.getAttribute('aria-invalid')).toBe('true');
});

it('não oferece o fuso do escritório, que nada usa', async () => {
  open(office('A'));
  const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
  await notes();
  expect(screen.queryByText('Fuso horário')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  expect(within(drawer).queryByText('Fuso horário')).toBeNull();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect(patch.mock.calls[0][1]).not.toHaveProperty('timezone');
});

const NOTICE = 'A cobrança da assinatura continua. Para encerrá-la, use Cancelar assinatura.';
const paying = (over: Partial<NonNullable<TenantDetail['subscription']>> = {}) =>
  ({
    id: 's1',
    status: 'ACTIVE',
    cycle: 'MONTHLY',
    billingType: 'CREDIT_CARD',
    isComplimentary: false,
    value: '219.00',
    cancelAt: null,
    pendingPlan: null,
    plan: { id: 'p1', code: 'PROFISSIONAL', name: 'Escritório' },
    ...over,
  }) as NonNullable<TenantDetail['subscription']>;
async function openSuspend(t: TenantDetail) {
  open(t);
  const trigger = await screen.findByRole('button', { name: 'Mais ações' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Suspender' }));
  return screen.findByRole('dialog', { name: 'Suspender escritório?' });
}

it('Suspender avisa que a assinatura continua cobrando', async () => {
  const dialog = await openSuspend(office('A', { subscription: paying() }));
  expect(within(dialog).getByText(NOTICE)).toBeTruthy();
});

it.each([
  ['cortesia', paying({ isComplimentary: true })],
  ['teste grátis', paying({ status: 'TRIAL' })],
  ['sem assinatura', null],
])('Suspender não fala em cobrança quando não há: %s', async (_name, subscription) => {
  const dialog = await openSuspend(office('A', { subscription }));
  expect(within(dialog).queryByText(NOTICE)).toBeNull();
});

it.each([
  ['TRIAL_EXPIRED', 'Teste grátis encerrado'],
  ['PAYMENT_REQUIRED', 'Contratação sem pagamento'],
])('escreve em português o motivo da suspensão %s', async (suspendedReason, label) => {
  open(office('A', { status: 'SUSPENDED', suspendedAt: '2026-12-01T12:00:00Z', suspendedReason }));
  await screen.findByText(new RegExp(`Motivo: ${label}\\.`));
});

it('mantém a ficha e a janela aberta quando a releitura falha, e avisa', async () => {
  const { get, reload, client } = open(office('A'));
  await notes();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  const drawer = await screen.findByRole('dialog', { name: 'Editar escritório' });
  fireEvent.change(within(drawer).getByLabelText('OAB'), { target: { value: 'PR 1234' } });
  const answer = get.getMockImplementation()!;
  get.mockRejectedValue(new Error('sem rede'));
  await reload('A');
  await waitFor(() => expect(client.getQueryState(['sa', 'tenant', 'A'])?.status).toBe('error'));
  expect((within(drawer).getByLabelText('OAB') as HTMLInputElement).value).toBe('PR 1234');
  await screen.findByText(/Não foi possível atualizar esta ficha/);
  get.mockImplementation(answer);
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente', hidden: true }));
  await waitFor(() => expect(screen.queryByText(/Não foi possível atualizar esta ficha/)).toBeNull());
});

it('sem dado nenhum, a falha ocupa a página', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('sem rede'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/o/A']}>
        <FeedbackProvider>
          <Routes>
            <Route path="/o/:id" element={<OfficeDetailPage />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Tentar novamente' });
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});

it('o histórico continua na tela quando a releitura falha', async () => {
  const row = {
    id: 'log1',
    createdAt: '2026-12-01T12:00:00Z',
    actor: null,
    actorRole: null,
    impersonator: null,
    action: 'tenant.update',
    actionLabel: 'Escritório alterado',
    entity: 'Tenant',
    entityId: 'A',
    tenant: null,
    ip: null,
    reason: null,
  };
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: [row], page: 1, pageSize: 30, total: 1 } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <AuditList path="/superadmin/tenants/A/audit" />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Escritório alterado');
  get.mockRejectedValue(new Error('sem rede'));
  await client.refetchQueries();
  await screen.findByText(/Não foi possível atualizar o histórico/);
  expect(screen.getByText('Escritório alterado')).toBeTruthy();
});

it.each([
  [1, 'há 1 dia'],
  [2, 'há 2 dias'],
])('diz há quantos dias o pagamento venceu: %i', async (overdueDays, text) => {
  open(
    office('A', {
      subscription: paying(),
      billingSummary: { nextDueAt: '2027-01-10T00:00:00.000Z', overdueDays, overdueValue: '219.00' },
    }),
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Assinatura e faturas' }));
  const row = (await screen.findByText('Pagamento vencido')).parentElement!;
  expect(row.textContent).toMatch(new RegExp(`R\\$\\s219,00 em atraso ${text}$`));
});

it('o próximo vencimento é o mesmo no topo e na assinatura', async () => {
  open(
    office('A', {
      subscription: paying({ currentPeriodEnd: '2026-12-10T00:00:00.000Z' }),
      billingSummary: { nextDueAt: null, overdueDays: 12, overdueValue: '219.00' },
    }),
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Assinatura e faturas' }));
  await screen.findByText('Pagamento vencido');
  const labels = screen.getAllByText('Próximo vencimento');
  expect(labels).toHaveLength(2);
  for (const label of labels) expect(label.parentElement!.textContent).toBe('Próximo vencimento—');
});
