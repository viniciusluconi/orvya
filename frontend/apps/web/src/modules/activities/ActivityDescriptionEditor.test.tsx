import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api';
import { ActivityDescriptionEditor } from './ActivityDescriptionEditor';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

function show(description: string | null, canEdit = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const activity = { id: 'a1', version: 3, description };
  const view = render(<QueryClientProvider client={qc}><FeedbackProvider><ActivityDescriptionEditor activity={activity} canEdit={canEdit} /></FeedbackProvider></QueryClientProvider>);
  return { qc, view };
}

it('edita as observações no lugar e salva com Ctrl+Enter preservando as quebras de linha', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ id: 'a1', version: 4, description: 'Linha 1\nLinha 2' });
  const { qc } = show('Linha 1');
  fireEvent.click(screen.getByRole('button', { name: 'Editar observações' }));
  const field = screen.getByRole('textbox', { name: 'Observações' });
  expect((field as HTMLTextAreaElement).value).toBe('Linha 1');
  fireEvent.change(field, { target: { value: 'Linha 1\nLinha 2\n' } });
  fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
  await waitFor(() => expect(put).toHaveBeenCalledWith('/activities/a1?scope=this', { description: 'Linha 1\nLinha 2' }, { 'If-Match': '3' }));
  expect(await screen.findByText('Atividade atualizada.')).toBeTruthy();
  expect(qc.getQueryData(['activity', 'a1'])).toEqual({ id: 'a1', version: 4, description: 'Linha 1\nLinha 2' });
  expect(screen.queryByRole('textbox', { name: 'Observações' })).toBeNull();
});

it('salva ao sair do campo e não chama a API quando nada mudou', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ id: 'a1', version: 4, description: null });
  show('Texto');
  fireEvent.click(screen.getByRole('button', { name: 'Editar observações' }));
  fireEvent.blur(screen.getByRole('textbox', { name: 'Observações' }));
  expect(screen.queryByRole('textbox', { name: 'Observações' })).toBeNull();
  expect(put).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Editar observações' }));
  const field = screen.getByRole('textbox', { name: 'Observações' });
  fireEvent.change(field, { target: { value: '   ' } });
  fireEvent.blur(field);
  await waitFor(() => expect(put).toHaveBeenCalledWith('/activities/a1?scope=this', { description: null }, { 'If-Match': '3' }));
});

it('Esc descarta a edição sem salvar', () => {
  const put = vi.spyOn(api, 'put');
  show('Original');
  fireEvent.click(screen.getByRole('button', { name: 'Editar observações' }));
  const field = screen.getByRole('textbox', { name: 'Observações' });
  fireEvent.change(field, { target: { value: 'Alterado' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Editar observações' }).textContent).toBe('ObservaçõesOriginal');
  expect(put).not.toHaveBeenCalled();
});

it('mantém o texto em edição e avisa quando a gravação falha', async () => {
  vi.spyOn(api, 'put').mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'Esta atividade foi alterada por outra pessoa.'));
  show('Original');
  fireEvent.click(screen.getByRole('button', { name: 'Editar observações' }));
  const field = screen.getByRole('textbox', { name: 'Observações' });
  fireEvent.change(field, { target: { value: 'Novo texto' } });
  fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
  expect(await screen.findByText('Esta atividade foi alterada por outra pessoa.')).toBeTruthy();
  expect((screen.getByRole('textbox', { name: 'Observações' }) as HTMLTextAreaElement).value).toBe('Novo texto');
});

it('somente leitura: mostra o texto sem permitir edição e omite o bloco vazio', () => {
  const { view } = show('Só leitura', false);
  expect(screen.getByText('Só leitura')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  fireEvent.click(screen.getByText('Só leitura'));
  expect(screen.queryByRole('textbox')).toBeNull();
  view.unmount();
  show(null, false);
  expect(screen.queryByText(/observações/i)).toBeNull();
});

it('oferece adicionar observações quando ainda não há texto', () => {
  show(null);
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar observações' }));
  expect(screen.getByRole('textbox', { name: 'Observações' })).toBeTruthy();
});
