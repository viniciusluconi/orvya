import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api';
import { ActivityDescriptionEditor, useActivityNotes } from './ActivityDescriptionEditor';
import type { ActivityDetail } from './api';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

type Notes = Pick<ActivityDetail, 'id' | 'version' | 'description'>;

/** O campo e o rodapé da página flutuante: "Salvar" no lugar de "Concluir" enquanto há alteração. */
function Harness({ initial, canEdit }: { initial: Notes; canEdit: boolean }) {
  // Sem nova busca: o que vale é o que o "Salvar" grava no cache (na página, a busca vem da API).
  const { data } = useQuery<Notes>({
    queryKey: ['activity', initial.id],
    queryFn: () => initial,
    initialData: initial,
    enabled: false,
  });
  const notes = useActivityNotes(data);
  return (
    <>
      <ActivityDescriptionEditor notes={notes} canEdit={canEdit} />
      {notes.dirty && canEdit ? (
        <button type="button" onClick={() => void notes.save()}>
          Salvar
        </button>
      ) : (
        <button type="button">Concluir</button>
      )}
    </>
  );
}

function show(description: string | null, canEdit = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const view = render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <Harness initial={{ id: 'a1', version: 3, description }} canEdit={canEdit} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { qc, view };
}

const field = () => screen.getByRole('textbox', { name: 'Observações' }) as HTMLTextAreaElement;

it('mostra o campo sempre aberto e troca "Concluir" por "Salvar" só enquanto o texto muda', () => {
  show('Original');
  expect(field().value).toBe('Original');
  expect(screen.getByRole('button', { name: 'Concluir' })).toBeTruthy();
  fireEvent.change(field(), { target: { value: 'Alterado' } });
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Concluir' })).toBeNull();
  fireEvent.change(field(), { target: { value: 'Original  ' } });
  expect(screen.getByRole('button', { name: 'Concluir' })).toBeTruthy();
});

it('"Salvar" grava com as quebras de linha e devolve o "Concluir"', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ id: 'a1', version: 4, description: 'Linha 1\nLinha 2' });
  const { qc } = show('Linha 1');
  fireEvent.change(field(), { target: { value: 'Linha 1\nLinha 2\n' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/activities/a1?scope=this',
      { description: 'Linha 1\nLinha 2' },
      { 'If-Match': '3' },
    ),
  );
  expect(await screen.findByText('Atividade atualizada.')).toBeTruthy();
  expect(qc.getQueryData(['activity', 'a1'])).toEqual({
    id: 'a1',
    version: 4,
    description: 'Linha 1\nLinha 2',
  });
  expect(await screen.findByRole('button', { name: 'Concluir' })).toBeTruthy();
  expect(field().value).toBe('Linha 1\nLinha 2');
});

it('Ctrl+Enter também salva; texto só com espaços apaga as observações', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ id: 'a1', version: 4, description: null });
  show('Texto');
  fireEvent.change(field(), { target: { value: '   ' } });
  fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true });
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/activities/a1?scope=this', { description: null }, { 'If-Match': '3' }),
  );
});

it('mantém o texto e o "Salvar" quando a gravação falha', async () => {
  vi.spyOn(api, 'put').mockRejectedValue(
    new ApiError(409, 'VERSION_CONFLICT', 'Esta atividade foi alterada por outra pessoa.'),
  );
  show('Original');
  fireEvent.change(field(), { target: { value: 'Novo texto' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(await screen.findByText('Esta atividade foi alterada por outra pessoa.')).toBeTruthy();
  expect(field().value).toBe('Novo texto');
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeTruthy();
});

it('sem texto, o campo vazio pede as observações como no formulário', () => {
  show(null);
  expect(field().value).toBe('');
  expect(field().placeholder).toBe('Digite as observações');
});

it('somente leitura: mostra o texto sem campo e omite o bloco vazio', () => {
  const { view } = show('Só leitura', false);
  expect(screen.getByText('Só leitura')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  view.unmount();
  show(null, false);
  expect(screen.queryByText(/observações/i)).toBeNull();
});
