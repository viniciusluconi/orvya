import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { KnowledgeDocument } from './api';
import DocumentsPanel from './DocumentsPanel';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function show(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>{ui}</FeedbackProvider>
    </QueryClientProvider>,
  );
}

/** Abre o menu ⋮ do item e escolhe a ação. */
async function choose(item: string, action: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Ações de ${item}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

const DOC: KnowledgeDocument = {
  id: 'd1',
  assistantId: 'a1',
  title: 'Perguntas do site',
  kind: 'URL',
  sourceUrl: 'https://exemplo.adv.br/faq',
  mimeType: null,
  sizeBytes: null,
  status: 'READY',
  error: null,
  responseCount: 4,
  syncEnabled: true,
  lastSyncedAt: null,
  createdAt: null,
};

function open(items: KnowledgeDocument[], limit = 50) {
  vi.spyOn(api, 'get').mockResolvedValue({ items, limit } as never);
  show(<DocumentsPanel assistantId="a1" />);
}

it('"Ler de novo" avisa que apaga as perguntas não editadas, inclusive as no ar, antes de fazer', async () => {
  open([DOC]);
  const post = vi.spyOn(api, 'post').mockResolvedValue(DOC as never);
  await choose('Perguntas do site', 'Ler de novo');
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toMatch(/que ninguém editou saem da base, inclusive as que estão no ar/);
  expect(dialog.textContent).toMatch(/gasta créditos/);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Ler de novo' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/captain/knowledge/documents/d1/reindex', {}));
});

it('sem pergunta a perder, "Ler de novo" roda direto', async () => {
  open([{ ...DOC, status: 'FAILED', responseCount: 0 }]);
  const post = vi.spyOn(api, 'post').mockResolvedValue(DOC as never);
  await choose('Perguntas do site', 'Ler de novo');
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a releitura diária diz o que troca quando a página muda', async () => {
  open([DOC]);
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar documento' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Endereço na web' }));
  expect(await screen.findByText(/Quando a página muda, as perguntas dela que ninguém editou são trocadas/)).toBeTruthy();
});

it('exclui dizendo quantas perguntas saem, no singular e no plural', async () => {
  for (const [responseCount, text] of [
    [0, '«Perguntas do site» sai da base. Não tem como desfazer.'],
    [1, '«Perguntas do site» sai da base com a pergunta que veio dele. Não tem como desfazer.'],
    [4, '«Perguntas do site» sai da base com as 4 perguntas que vieram dele. Não tem como desfazer.'],
  ] as const) {
    open([{ ...DOC, responseCount }]);
    await choose('Perguntas do site', 'Excluir');
    expect(await screen.findByText(text)).toBeTruthy();
    cleanup();
  }
});

it('no limite do plano, diz por que não dá para adicionar', async () => {
  open([DOC], 1);
  expect(await screen.findByText(/O plano permite 1 documento\. Para adicionar outro, exclua este\./)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Adicionar documento' }) as HTMLButtonElement).disabled).toBe(true);
});
