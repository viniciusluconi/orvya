import { FeedbackProvider } from '@orvya/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render as baseRender, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import {
  CompletionPromptProvider,
  completeActivity,
  useCancellationPrompt,
  useCompletionPrompt,
  type CompletionInput,
} from './ActivityCompletion';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const render = (ui: ReactElement) =>
  baseRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

function Trigger({ onDone }: { onDone: (value: CompletionInput | null) => void }) {
  const ask = useCompletionPrompt();
  return (
    <button onClick={() => void ask({ id: 'a1', type: 'TASK', title: 'Protocolar recurso' }).then(onDone)}>
      Concluir agora
    </button>
  );
}

it('pede o resultado sem exigi-lo e devolve o que foi informado', async () => {
  const onDone = vi.fn();
  render(
    <FeedbackProvider>
      <CompletionPromptProvider>
        <Trigger onDone={onDone} />
      </CompletionPromptProvider>
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Concluir agora' }));
  const dialog = await screen.findByRole('dialog', { name: 'Concluir tarefa' });
  expect(dialog.textContent).toContain('Protocolar recurso');
  expect(screen.getByRole('button', { name: 'Concluir' }).hasAttribute('disabled')).toBe(false);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Recurso protocolado.' } });
  expect(screen.getByText('Arraste os documentos aqui ou clique para escolher no computador')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith({ result: 'Recurso protocolado.', files: [] }));
});

it('cancelar não conclui', async () => {
  const onDone = vi.fn();
  render(
    <FeedbackProvider>
      <CompletionPromptProvider>
        <Trigger onDone={onDone} />
      </CompletionPromptProvider>
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Concluir agora' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(null));
});

it('envia JSON sem documentos e multipart com documentos', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const upload = vi.spyOn(api, 'upload').mockResolvedValue({});
  await completeActivity('a1', { result: '  ', files: [] });
  expect(post).toHaveBeenCalledWith('/activities/a1/complete', {});
  const file = new File(['x'], 'ata.pdf', { type: 'application/pdf' });
  await completeActivity('a1', { result: 'Feito', files: [file] });
  const form = upload.mock.calls[0][1] as FormData;
  expect(upload.mock.calls[0][0]).toBe('/activities/a1/complete');
  expect(form.get('result')).toBe('Feito');
  expect(form.getAll('files')).toHaveLength(1);
});

it('o diálogo de conclusão tem só "Cancelar" e "Concluir"; o cancelamento tem só "Cancelar" e "Cancelar …" com motivo', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const submit = vi.fn();
  const done = vi.fn();
  function Triggers() {
    const ask = useCompletionPrompt();
    const askCancel = useCancellationPrompt();
    return (
      <>
        <button
          onClick={() => void ask({ id: 'a1', type: 'HEARING', title: 'Audiência de exemplo' }, submit)}
        >
          Abrir conclusão
        </button>
        <button
          onClick={() =>
            void askCancel({ id: 'a1', type: 'HEARING', title: 'Audiência de exemplo' }).then(done)
          }
        >
          Abrir cancelamento
        </button>
      </>
    );
  }
  render(
    <FeedbackProvider>
      <CompletionPromptProvider>
        <Triggers />
      </CompletionPromptProvider>
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Abrir conclusão' }));
  const completion = within(await screen.findByRole('dialog', { name: 'Concluir audiência' }));
  expect(
    completion
      .getAllByRole('button')
      .filter((b) => b.closest('[data-slot="dialog-footer"]'))
      .map((b) => b.textContent),
  ).toEqual(['Cancelar', 'Concluir']);
  fireEvent.click(completion.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: 'Abrir cancelamento' }));
  const cancel = within(await screen.findByRole('dialog', { name: 'Cancelar audiência' }));
  expect(cancel.getByText('Motivo')).toBeTruthy();
  expect(cancel.queryByText('Resultado')).toBeNull();
  expect(
    cancel
      .getAllByRole('button')
      .filter((b) => b.closest('[data-slot="dialog-footer"]'))
      .map((b) => b.textContent),
  ).toEqual(['Cancelar', 'Cancelar audiência']);
  fireEvent.change(cancel.getByRole('textbox'), { target: { value: 'Audiência redesignada.' } });
  fireEvent.click(cancel.getByRole('button', { name: 'Cancelar audiência' }));
  await waitFor(() => expect(done).toHaveBeenCalledWith(true));
  expect(post).toHaveBeenCalledWith('/activities/a1/cancel', { result: 'Audiência redesignada.' });
  expect(submit).not.toHaveBeenCalled();
});

it('abre direto no cancelamento; "Cancelar" fecha sem cancelar e o motivo é opcional', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const done = vi.fn();
  function CancelTrigger() {
    const ask = useCancellationPrompt();
    return (
      <button onClick={() => void ask({ id: 'a1', type: 'TASK', title: 'Protocolar recurso' }).then(done)}>
        Abrir
      </button>
    );
  }
  render(
    <FeedbackProvider>
      <CompletionPromptProvider>
        <CancelTrigger />
      </CompletionPromptProvider>
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Cancelar tarefa' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(done).toHaveBeenLastCalledWith(false));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar tarefa' }));
  await waitFor(() => expect(done).toHaveBeenLastCalledWith(true));
  expect(post).toHaveBeenCalledWith('/activities/a1/cancel', {});
});

it('mantém o resultado e o diálogo após erro; retry confirma só depois da resposta', async () => {
  const submit = vi.fn().mockRejectedValueOnce(new Error('falha sintética')).mockResolvedValue({});
  const done = vi.fn();
  function SubmitTrigger() {
    const ask = useCompletionPrompt();
    return (
      <button
        onClick={() =>
          void ask({ id: 'synthetic', type: 'TASK', title: 'Atividade de exemplo' }, submit).then(done)
        }
      >
        Abrir conclusão
      </button>
    );
  }
  render(
    <FeedbackProvider>
      <CompletionPromptProvider>
        <SubmitTrigger />
      </CompletionPromptProvider>
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Abrir conclusão' }));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Resultado sintético' } });
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await screen.findByText(/O resultado e os documentos foram mantidos/);
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Resultado sintético');
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() =>
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ result: 'Resultado sintético' })),
  );
  expect(submit).toHaveBeenCalledTimes(2);
});
