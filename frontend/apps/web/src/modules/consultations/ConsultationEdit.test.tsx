import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import ConsultationDetailPage from './ConsultationDetailPage';
import ConsultationFormModal from './ConsultationFormModal';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ can: () => false, canCreateActivity: () => false, readOnly: false }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/modules/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));
vi.mock('@/modules/comments/FollowButton', () => ({ FollowButton: () => null }));
vi.mock('../tags/TagPicker', () => ({ TagPicker: () => null }));
vi.mock('@orvya/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@orvya/ui')>()),
  RichTextEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (v: string) => void;
    ariaLabel: string;
  }) => <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />,
}));

const opened = {
  id: 'c1',
  version: 'v1',
  subject: 'Inventario',
  status: 'ACTIVE',
  clientIds: ['ana'],
  clients: [{ id: 'ana', name: 'Ana' }],
  matterId: null,
  matter: null,
  responsibleName: 'Bruno',
  notes: [
    {
      id: 'n1',
      version: 'n-v1',
      contentHtml: '<p>Primeiro</p>',
      authorName: 'Bruno',
      occurredAt: '2026-12-01T12:00:00.000Z',
      permissions: { canEdit: true, canDelete: false },
    },
  ],
  permissions: { canEdit: true, canDelete: false },
};
const current = {
  ...opened,
  version: 'v2',
  matterId: 'm1',
  matter: { id: 'm1', title: 'Processo da Ana', type: 'CASE' },
  notes: [{ ...opened.notes[0], version: 'n-v2', contentHtml: '<p>Primeiro, com o valor</p>' }],
};
const conflict = () =>
  new ApiError(
    409,
    'VERSION_CONFLICT',
    'Este atendimento foi alterado por outra pessoa enquanto você editava.',
  );

function show(node: React.ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>{node}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockResolvedValueOnce(opened).mockResolvedValue(current);
});
afterEach(cleanup);

it('não grava o atendimento por cima do que outra pessoa mudou e oferece a versão atual', async () => {
  vi.mocked(api.put).mockRejectedValueOnce(conflict()).mockResolvedValue(current);
  const onClose = vi.fn();
  show(<ConsultationFormModal kind="CONSULTATION" context={{ editId: 'c1' }} onClose={onClose} />);
  fireEvent.change(await screen.findByLabelText(/Assunto/), { target: { value: 'Inventário' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/consultations/c1', expect.anything(), { 'If-Match': 'v1' }),
  );
  const dialog = within(await screen.findByRole('dialog', { name: 'Atendimento alterado por outra pessoa' }));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Carregar a versão atual' }));
  await waitFor(() => expect(screen.getByDisplayValue('Processo da Ana')).toBeTruthy());

  fireEvent.change(screen.getByLabelText(/Assunto/), { target: { value: 'Inventário' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenLastCalledWith(
      '/consultations/c1',
      expect.objectContaining({ subject: 'Inventário', matterId: 'm1' }),
      { 'If-Match': 'v2' },
    ),
  );
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it('não grava o registro por cima do que outra pessoa mudou e oferece a versão atual', async () => {
  vi.mocked(api.put).mockRejectedValueOnce(conflict()).mockResolvedValue(current);
  show(
    <Routes>
      <Route path="/app/consultations/:id" element={<ConsultationDetailPage />} />
    </Routes>,
    '/app/consultations/c1',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Editar registro' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Editar registro' }), {
    target: { value: '<p>Outro</p>' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith(
      '/consultations/c1/notes/n1',
      { contentHtml: '<p>Outro</p>' },
      { 'If-Match': 'n-v1' },
    ),
  );
  const dialog = within(await screen.findByRole('dialog', { name: 'Registro alterado por outra pessoa' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Carregar a versão atual' }));
  await waitFor(() =>
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Editar registro' }).value).toBe(
      '<p>Primeiro, com o valor</p>',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(api.put).toHaveBeenLastCalledWith('/consultations/c1/notes/n1', expect.anything(), {
      'If-Match': 'n-v2',
    }),
  );
});

const offline = () => new ApiError(503, 'UNAVAILABLE', 'Serviço temporariamente indisponível.');

it('se a versão atual do atendimento não carrega, tentar de novo busca outra vez', async () => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.get)
    .mockResolvedValueOnce(opened)
    .mockRejectedValueOnce(offline())
    .mockRejectedValueOnce(offline())
    .mockResolvedValue(current);
  vi.mocked(api.put).mockRejectedValueOnce(conflict());
  show(<ConsultationFormModal kind="CONSULTATION" context={{ editId: 'c1' }} onClose={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText(/Assunto/), { target: { value: 'Inventário' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar a versão atual' }));
  fireEvent.click(await screen.findByRole('button', { name: /Tentar/ }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  fireEvent.click(await screen.findByRole('button', { name: /Tentar/ }));
  expect(await screen.findByDisplayValue('Processo da Ana')).toBeTruthy();
});

it('se a versão atual do registro não carrega, o texto digitado continua e a tela avisa', async () => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.get).mockResolvedValueOnce(opened).mockRejectedValue(offline());
  vi.mocked(api.put).mockRejectedValueOnce(conflict());
  show(
    <Routes>
      <Route path="/app/consultations/:id" element={<ConsultationDetailPage />} />
    </Routes>,
    '/app/consultations/c1',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Editar registro' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Editar registro' }), {
    target: { value: '<p>Texto digitado</p>' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar a versão atual' }));
  expect(await screen.findByText('Serviço temporariamente indisponível.')).toBeTruthy();
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Editar registro' }).value).toBe(
    '<p>Texto digitado</p>',
  );
});
