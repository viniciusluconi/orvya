import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { aiReadable, type AiAnalysis, type MatterAiResult, type MovementAiResult } from './api';
import { AiPending } from './AiParts';
import { DocumentAiModal } from './DocumentAiModal';
import { DraftModal } from './DraftModal';
import { MatterAiSummaryCard } from './MatterAiSummaryCard';
import { MovementExplainModal } from './MovementExplainModal';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider>{ui}</FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

function analysis<R>(kind: AiAnalysis['kind'], result: R, extra: Partial<AiAnalysis<R>> = {}): AiAnalysis<R> {
  return {
    id: 'a1', kind, status: 'DONE', result, errorMessage: null, model: 'claude-opus-5-5', modelLabel: 'Claude Opus 5.5', stale: false, feedback: null,
    requestedByName: 'Ana', createdAt: '2026-11-25T12:00:00.000Z', finishedAt: '2026-11-25T12:00:20.000Z', ...extra,
  };
}

describe('análise com IA', () => {
  it('só pede o resumo do processo quando a pessoa clica e mostra a linha do tempo numa gaveta', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: null } as never);
    const done = analysis<MatterAiResult>('MATTER_SUMMARY', {
      summary: 'Ação de cobrança na fase de citação.', current: 'A ré foi citada.', timeline: [{ date: '2026-10-01', event: 'Citação da ré.' }],
      nextSteps: ['Aguardar a contestação.'], attention: [], notes: ['O processo tem 300 andamentos: a análise considerou os 200 mais recentes.'],
    });
    const post = vi.spyOn(api, 'post').mockResolvedValue(done as never);
    wrap(<MatterAiSummaryCard matterId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar resumo com IA' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'MATTER_SUMMARY', id: 'm1', refresh: false }));
    const drawer = await screen.findByRole('dialog', { name: 'Resumo com IA' });
    expect(await within(drawer).findByText('Ação de cobrança na fase de citação.')).toBeTruthy();
    expect(screen.getByText(/Citação da ré\./)).toBeTruthy();
    expect(screen.getByText('Aguardar a contestação.')).toBeTruthy();
    expect(screen.getByText(/considerou os 200 mais recentes/)).toBeTruthy();
    expect(screen.getByText(/^Gerado por IA em .+\.$/)).toBeTruthy();
    expect(screen.queryByText(/Claude Opus 5\.5|a pedido de|Pode conter erros/)).toBeNull();
  });

  it('a explicação do andamento é revisada antes de ir ao portal', async () => {
    const done = analysis<MovementAiResult>('MOVEMENT_CLIENT', { texto: 'O processo foi enviado ao juiz.', internalNote: 'Sentença pode ser desfavorável.', notes: [] }, { clientText: 'O processo foi enviado ao juiz.', canPublish: true, publishedAt: null });
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: done } as never);
    const put = vi.spyOn(api, 'put').mockResolvedValue({ ...done, clientText: 'Texto revisado.' } as never);
    wrap(<MovementExplainModal movement={{ id: 'mv1', occurredAt: '2026-11-20T15:00:00.000Z', shareWithClient: false }} onClose={vi.fn()} />);
    const textarea = (await screen.findByLabelText('Explicação para o cliente')) as HTMLTextAreaElement;
    expect(textarea.value).toBe('O processo foi enviado ao juiz.');
    expect(screen.getByText('Sentença pode ser desfavorável.')).toBeTruthy();
    fireEvent.change(textarea, { target: { value: 'Texto revisado.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/ai-analyses/a1/client-text', { text: 'Texto revisado.', publish: false }));
  });

  it('processo em segredo de justiça mostra o motivo no lugar do botão', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: null, blockedReason: 'Processo em segredo de justiça: a análise com IA fica desligada para ele.' } as never);
    const post = vi.spyOn(api, 'post');
    wrap(<MatterAiSummaryCard matterId="m1" />);
    expect(await screen.findByText(/Processo em segredo de justiça/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gerar resumo com IA' })).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('a minuta pede o tipo e manda as orientações e os documentos escolhidos', async () => {
    vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
      if (path === '/ai-analyses/latest') return { analysis: null, blockedReason: null };
      if (path === '/documents') return { items: [
        { id: 'd1', kind: 'FILE', description: 'Petição do autor', fileName: 'inicial.pdf', mimeType: 'application/pdf' },
        { id: 'd2', kind: 'FILE', description: 'Foto', fileName: 'foto.jpg', mimeType: 'image/jpeg' },
      ] };
      return [];
    }) as typeof api.get);
    const post = vi.spyOn(api, 'post').mockResolvedValue(analysis('DRAFT', null, { status: 'QUEUED', result: null }) as never);
    wrap(<DraftModal matterId="m1" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar minuta' }));
    expect(await screen.findByText('Escolha o tipo de documento.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Tipo de documento/), { target: { value: 'REPLICA' } });
    fireEvent.change(screen.getByLabelText('Orientações para a minuta'), { target: { value: 'Rebater a negativa da dívida.' } });
    // Só os documentos que a IA lê aparecem.
    expect(screen.queryByRole('checkbox', { name: 'Foto' })).toBeNull();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Petição do autor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gerar minuta' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'DRAFT', id: 'm1', refresh: true, options: { type: 'REPLICA', instructions: 'Rebater a negativa da dívida.', documentIds: ['d1'], templateId: null } }));
  });

  it('a leitura do documento abre o painel e só começa depois da confirmação', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: null } as never);
    const post = vi.spyOn(api, 'post').mockResolvedValue(analysis('DOCUMENT', null, { status: 'QUEUED' }) as never);
    const onClose = vi.fn();
    wrap(<DocumentAiModal document={{ id: 'd1', description: 'Contrato de locação' }} onClose={onClose} />);
    const drawer = await screen.findByRole('dialog', { name: 'Leitura com IA' });
    expect(await within(drawer).findByText('Começar a leitura com IA?')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Começar leitura' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'DOCUMENT', id: 'd1', refresh: false }));
    const status = await within(drawer).findByRole('status');
    expect(status.getAttribute('data-ai-pending')).not.toBeNull();
    expect(within(status).getByText('Lendo o documento com IA…')).toBeTruthy();
  });

  it('cancelar a confirmação fecha o painel sem pedir a análise', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: null } as never);
    const post = vi.spyOn(api, 'post');
    const onClose = vi.fn();
    wrap(<DocumentAiModal document={{ id: 'd1', description: 'Petição inicial' }} kind="DOCUMENT_REVIEW" onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('o carregamento da IA tem o desenho próprio e diz o que está sendo feito', () => {
    wrap(<AiPending label="Resumindo o processo com IA" />);
    const status = screen.getByRole('status');
    expect(status.className).toContain('ai-outline');
    expect(status.className).toContain('ai-thinking');
    expect(status.querySelector('[data-symbol="sparkles"]')).not.toBeNull();
    expect(screen.getByText('Resumindo o processo com IA…')).toBeTruthy();
  });

  it('lê com IA só os formatos que o servidor aceita', () => {
    expect(aiReadable({ kind: 'FILE', fileName: 'contrato.pdf', mimeType: 'application/pdf' })).toBe(true);
    expect(aiReadable({ kind: 'FILE', fileName: 'peticao.docx', mimeType: null })).toBe(true);
    expect(aiReadable({ kind: 'FILE', fileName: 'foto.jpg', mimeType: 'image/jpeg' })).toBe(false);
    expect(aiReadable({ kind: 'LINK', fileName: null, mimeType: null })).toBe(false);
    expect(aiReadable({ kind: 'STANDARD', fileName: null, mimeType: null })).toBe(true);
  });
});
