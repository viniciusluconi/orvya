import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { HearingSuggestionBadges, HearingSuggestions } from './HearingSuggestions';
import type { AlertRow } from './types';

const mocks = vi.hoisted(() => ({ quickAdd: vi.fn().mockResolvedValue(undefined), readOnly: false }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => mocks.quickAdd }));
vi.mock('@/lib/auth', () => ({ usePerms: () => ({ readOnly: mocks.readOnly }) }));
const clients: QueryClient[] = [];
beforeEach(() => {
  mocks.readOnly = false;
  mocks.quickAdd.mockClear();
  vi.spyOn(api, 'post').mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function open(overrides: Partial<MovementHearingSuggestion> = {}) {
  const suggestion: MovementHearingSuggestion = {
    event: 'SCHEDULED',
    action: 'CREATE',
    title: 'Audiência de conciliação',
    movementId: 'movement',
    date: '2026-12-18',
    time: '14:30',
    previousDate: null,
    modality: 'VIRTUAL',
    location: null,
    meetingUrl: 'https://meet.example/sala',
    activities: [],
    canApply: true,
    rule: 'SCHEDULED/AGENDADA_PARA',
    confidence: 0.9,
    ...overrides,
  };
  const alert: AlertRow = {
    id: 'notice',
    category: 'MOVEMENT',
    title: 'Novo andamento recebido',
    body: 'Processo',
    important: false,
    link: '/app/matters/matter',
    readAt: null,
    createdAt: '2026-11-02T12:00:00Z',
    matter: { id: 'matter', title: 'Processo da audiência', cnjNumber: null },
    hearingSuggestions: [suggestion],
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <HearingSuggestions alert={alert} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Sugestão:/ }));
  return suggestion;
}

it('mostra uma badge curta e abre direto o formulário de criação com os dados detectados', async () => {
  const suggestion = open({ excerpt: 'Audiência de conciliação agendada para 18/12/2026 às 14h30.' });
  expect(screen.getByText('Criar audiência · 18/12/2026 · 14:30 · Virtual')).toBeTruthy();
  await waitFor(() =>
    expect(mocks.quickAdd).toHaveBeenCalledWith(
      'HEARING',
      expect.objectContaining({
        matterId: 'matter',
        matterLabel: 'Processo da audiência',
        movementId: 'movement',
        hearingSuggestion: suggestion,
        editId: undefined,
      }),
    ),
  );
  expect(screen.queryByRole('button', { name: 'Revisar atividade' })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
  // Ao salvar a atividade, a sugestão é dada como tratada e não volta no alerta.
  mocks.quickAdd.mock.calls[0][1].onSaved();
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/handled'),
  );
});

it('redesignação sem audiência ativa também abre direto a criação', async () => {
  open({ event: 'RESCHEDULED' });
  await waitFor(() =>
    expect(mocks.quickAdd).toHaveBeenCalledWith('HEARING', expect.objectContaining({ editId: undefined })),
  );
});

it('redesignação da única audiência ativa abre direto a edição', async () => {
  open({
    event: 'RESCHEDULED',
    action: 'RESCHEDULE',
    activities: [{ id: 'only', title: 'Conciliação', startAt: null, canApply: true }],
  });
  await waitFor(() =>
    expect(mocks.quickAdd).toHaveBeenCalledWith('HEARING', expect.objectContaining({ editId: 'only' })),
  );
});

it('usa a ação recebida, como no painel que fecha antes de abrir o formulário', () => {
  const onSelect = vi.fn();
  const suggestion = {
    event: 'SCHEDULED',
    action: 'CREATE',
    title: 'Audiência',
    movementId: 'm',
    date: null,
    time: null,
    previousDate: null,
    modality: null,
    location: null,
    meetingUrl: null,
    activities: [],
    canApply: true,
    rule: 'SCHEDULED/SEM_DATA',
    confidence: 0.4,
  } as MovementHearingSuggestion;
  const alert: AlertRow = {
    id: 'a',
    category: 'MOVEMENT',
    title: 'Novo andamento',
    body: null,
    important: false,
    link: null,
    readAt: null,
    createdAt: '2026-11-02T12:00:00Z',
    matter: { id: 'matter', title: 'Processo', cnjNumber: null },
    hearingSuggestions: [suggestion],
  };
  const qc = new QueryClient();
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <HearingSuggestions alert={alert} onSelect={onSelect} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Sugestão:/ }));
  expect(onSelect).toHaveBeenCalledWith(suggestion);
  expect(mocks.quickAdd).not.toHaveBeenCalled();
});

it('só cancela a audiência ativa depois da confirmação', async () => {
  open({
    event: 'CANCELED',
    action: 'CANCEL',
    activities: [{ id: 'hearing', title: 'Conciliação', startAt: null, canApply: true }],
  });
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelamento' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/activities/hearing/cancel', { sourceMovementId: 'movement' }),
  );
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/handled'),
  );
});

it('exige selecionar uma audiência quando existem várias candidatas', async () => {
  open({
    event: 'RESCHEDULED',
    action: 'RESCHEDULE',
    activities: [
      { id: 'first', title: 'Conciliação', startAt: null, canApply: true },
      { id: 'second', title: 'Instrução', startAt: null, canApply: true },
    ],
  });
  expect((screen.getByRole('button', { name: 'Revisar atividade' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  // A lista abre no menu compartilhado do `Select`, e a escolha grava no `<select>`.
  const select = screen.getByRole('combobox', { name: 'Audiência ativa' });
  fireEvent.pointerDown(select, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(select, { button: 0 });
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: 'Instrução' }));
  fireEvent.click(screen.getByRole('button', { name: 'Revisar atividade' }));
  await waitFor(() =>
    expect(mocks.quickAdd).toHaveBeenCalledWith('HEARING', expect.objectContaining({ editId: 'second' })),
  );
});

it.each([false, true])(
  'permite consultar, mas não aplicar sem acesso de escrita: readOnly=%s',
  (readOnly) => {
    mocks.readOnly = readOnly;
    open({ canApply: readOnly });
    expect((screen.getByRole('button', { name: 'Revisar atividade' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText('Seu acesso permite consultar esta sugestão.')).toBeTruthy();
  },
);

function renderBadge(overrides: Partial<MovementHearingSuggestion> = {}) {
  const suggestion: MovementHearingSuggestion = {
    event: 'SCHEDULED',
    action: 'CREATE',
    title: 'Audiência de conciliação',
    movementId: 'movement',
    date: '2026-12-18',
    time: '14:30',
    previousDate: null,
    modality: 'VIRTUAL',
    location: null,
    meetingUrl: null,
    activities: [],
    canApply: true,
    rule: 'SCHEDULED/AGENDADA_PARA',
    confidence: 0.9,
    feedback: null,
    ...overrides,
  };
  const alert: AlertRow = {
    id: 'notice',
    category: 'MOVEMENT',
    title: 'Novo andamento recebido',
    body: 'Processo',
    important: false,
    link: null,
    readAt: null,
    createdAt: '2026-11-02T12:00:00Z',
    matter: { id: 'matter', title: 'Processo da audiência', cnjNumber: null },
    hearingSuggestions: [suggestion],
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <HearingSuggestions alert={alert} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return suggestion;
}

it('registra o polegar para cima sem abrir o formulário', async () => {
  renderBadge();
  fireEvent.click(screen.getByRole('button', { name: 'Sugestão correta' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/feedback', {
      vote: 'UP',
    }),
  );
  expect(mocks.quickAdd).not.toHaveBeenCalled();
  expect(await screen.findByText('Obrigado! A sugestão foi marcada como correta.')).toBeTruthy();
});

it('o polegar para baixo marca a sugestão como incorreta e permite desfazer', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  renderBadge();
  fireEvent.click(screen.getByRole('button', { name: 'Sugestão incorreta' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/feedback', {
      vote: 'DOWN',
    }),
  );
  expect(
    await screen.findByText('Sugestão marcada como incorreta. Ela não será exibida novamente.'),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }));
  await waitFor(() =>
    expect(del).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/feedback'),
  );
});

it('mostra o voto atual e repetir o voto o desfaz', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  renderBadge({ feedback: 'UP' });
  const up = screen.getByRole('button', { name: 'Sugestão correta' });
  expect(up.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Sugestão incorreta' }).getAttribute('aria-pressed')).toBe(
    'false',
  );
  fireEvent.click(up);
  await waitFor(() =>
    expect(del).toHaveBeenCalledWith('/alerts/notice/hearing-suggestions/movement/feedback'),
  );
  expect(api.post).not.toHaveBeenCalled();
});

it('destaca as sugestões de baixa confiança para conferência', () => {
  renderBadge({ confidence: 0.3 });
  expect(screen.getByRole('button', { name: /Sugestão:/ }).getAttribute('title')).toBe(
    'Sugestão com baixa confiança: confira a data no andamento.',
  );
});

describe('fora do aviso, na lista de andamentos do processo', () => {
  const origin = { matter: { id: 'matter', title: 'Processo da audiência', cnjNumber: null } };
  function renderInMatter(overrides: Partial<MovementHearingSuggestion> = {}) {
    const suggestion: MovementHearingSuggestion = {
      event: 'SCHEDULED',
      action: 'CREATE',
      title: 'Audiência de conciliação',
      movementId: 'movement',
      date: '2026-12-18',
      time: '14:30',
      previousDate: null,
      modality: 'VIRTUAL',
      location: null,
      meetingUrl: null,
      activities: [],
      canApply: true,
      rule: 'SCHEDULED/AGENDADA_PARA',
      confidence: 0.9,
      feedback: null,
      ...overrides,
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(qc);
    const refresh = vi.spyOn(qc, 'invalidateQueries');
    render(
      <QueryClientProvider client={qc}>
        <FeedbackProvider>
          <HearingSuggestionBadges origin={origin} suggestions={[suggestion]} />
        </FeedbackProvider>
      </QueryClientProvider>,
    );
    return { suggestion, refresh };
  }
  const matterList = { queryKey: ['matters', 'matter', 'hearing-suggestions'] };

  it('registra o voto no processo e atualiza a lista e as notificações', async () => {
    const { refresh } = renderInMatter();
    fireEvent.click(screen.getByRole('button', { name: 'Sugestão incorreta' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/matters/matter/hearing-suggestions/movement/feedback', {
        vote: 'DOWN',
      }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledWith(matterList));
    expect(refresh).toHaveBeenCalledWith({ queryKey: ['alerts'] });
  });

  it('desfaz o voto pelo processo', async () => {
    const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
    renderInMatter();
    fireEvent.click(screen.getByRole('button', { name: 'Sugestão incorreta' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith('/matters/matter/hearing-suggestions/movement/feedback'),
    );
  });

  it('ao salvar a audiência atualiza a lista sem chamar a rota do aviso', async () => {
    const { suggestion, refresh } = renderInMatter();
    fireEvent.click(screen.getByRole('button', { name: /Sugestão:/ }));
    await waitFor(() =>
      expect(mocks.quickAdd).toHaveBeenCalledWith(
        'HEARING',
        expect.objectContaining({
          matterId: 'matter',
          movementId: 'movement',
          hearingSuggestion: suggestion,
        }),
      ),
    );
    mocks.quickAdd.mock.calls[0][1].onSaved();
    await waitFor(() => expect(refresh).toHaveBeenCalledWith(matterList));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('cancela a audiência sem chamar a rota do aviso', async () => {
    const { refresh } = renderInMatter({
      event: 'CANCELED',
      action: 'CANCEL',
      activities: [{ id: 'hearing', title: 'Conciliação', startAt: null, canApply: true }],
    });
    fireEvent.click(screen.getByRole('button', { name: /Sugestão:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelamento' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/activities/hearing/cancel', { sourceMovementId: 'movement' }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledWith(matterList));
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});
