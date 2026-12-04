import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CaptainComposerMenu, CaptainConversationButton } from './CaptainCopilot';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const wrap = (node: React.ReactNode) => render(<MemoryRouter><FeedbackProvider>{node}</FeedbackProvider></MemoryRouter>);

it('sem texto, o Captain da caixa só sugere a resposta; com texto, reescreve e devolve para a caixa', async () => {
  const onText = vi.fn();
  const post = vi.spyOn(api, 'post').mockResolvedValue({ text: ' Olá! Já verifiquei a sua fatura. ' } as never);
  const view = wrap(<CaptainComposerMenu conversationId="c1" text="" onText={onText} />);
  fireEvent.click(screen.getByRole('button', { name: 'Captain' }));
  expect(await screen.findByRole('menuitem', { name: 'Sugerir resposta' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Tom profissional' })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sugerir resposta' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/captain/copilot/conversations/c1/suggest', {}));
  await waitFor(() => expect(onText).toHaveBeenCalledWith('Olá! Já verifiquei a sua fatura.'));
  view.unmount();

  wrap(<CaptainComposerMenu conversationId="c1" text="oi vou ver isso" onText={onText} />);
  fireEvent.click(screen.getByRole('button', { name: 'Captain' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Tom profissional' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/captain/copilot/rewrite', { operation: 'professional', content: 'oi vou ver isso', conversationId: 'c1' }));
});

it('o painel da conversa resume, responde perguntas e manda a sugestão para a caixa de mensagem', async () => {
  const onSuggestion = vi.fn();
  const post = vi.spyOn(api, 'post').mockImplementation(async (path: string) => {
    if (path.endsWith('/summary')) return { text: 'A pessoa quer trocar o plano.' } as never;
    if (path.endsWith('/ask')) return { text: 'O escritório está no plano Essencial.' } as never;
    if (path.endsWith('/faqs')) return { faqs: [{ id: 'f1', question: 'Como troco de plano?' }] } as never;
    return { text: 'Posso trocar agora para você.' } as never;
  });
  wrap(<CaptainConversationButton conversationId="c1" canReply onSuggestion={onSuggestion} />);
  fireEvent.click(screen.getByRole('button', { name: 'Captain' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Resumir' }));
  expect(await screen.findByText('A pessoa quer trocar o plano.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Pergunta ao Captain'), { target: { value: 'Qual o plano?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Perguntar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/superadmin/captain/copilot/conversations/c1/ask', { question: 'Qual o plano?' }));
  expect(await screen.findByText('O escritório está no plano Essencial.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Gerar FAQs' }));
  expect(await screen.findByText('Como troco de plano?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sugerir' }));
  await waitFor(() => expect(onSuggestion).toHaveBeenCalledWith('Posso trocar agora para você.'));
});

it('sem permissão de responder, o painel não sugere resposta nem gera FAQs', async () => {
  wrap(<CaptainConversationButton conversationId="c1" canReply={false} onSuggestion={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Captain' }));
  expect(await screen.findByRole('button', { name: 'Resumir' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sugerir' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Gerar FAQs' })).toBeNull();
});
