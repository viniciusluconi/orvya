import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { aiReadable, type AiAnalysis, type MatterAiResult, type MovementAiResult } from './api';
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
  it('só pede o resumo do processo quando a pessoa clica e mostra a linha do tempo', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ analysis: null } as never);
    const done = analysis<MatterAiResult>('MATTER_SUMMARY', {
      summary: 'Ação de cobrança na fase de citação.', current: 'A ré foi citada.', timeline: [{ date: '2026-10-01', event: 'Citação da ré.' }],
      nextSteps: ['Aguardar a contestação.'], attention: [], notes: ['O processo tem 300 andamentos: a análise considerou os 200 mais recentes.'],
    });
    const post = vi.spyOn(api, 'post').mockResolvedValue(done as never);
    wrap(<MatterAiSummaryCard matterId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar resumo com IA' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/ai-analyses', { kind: 'MATTER_SUMMARY', id: 'm1', refresh: false }));
    expect(await screen.findByText('Ação de cobrança na fase de citação.')).toBeTruthy();
    expect(screen.getByText(/Citação da ré\./)).toBeTruthy();
    expect(screen.getByText('Aguardar a contestação.')).toBeTruthy();
    expect(screen.getByText(/considerou os 200 mais recentes/)).toBeTruthy();
    expect(screen.getByText(/Gerado por IA \(Claude Opus 5\.5\)/)).toBeTruthy();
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

  it('lê com IA só os formatos que o servidor aceita', () => {
    expect(aiReadable({ kind: 'FILE', fileName: 'contrato.pdf', mimeType: 'application/pdf' })).toBe(true);
    expect(aiReadable({ kind: 'FILE', fileName: 'peticao.docx', mimeType: null })).toBe(true);
    expect(aiReadable({ kind: 'FILE', fileName: 'foto.jpg', mimeType: 'image/jpeg' })).toBe(false);
    expect(aiReadable({ kind: 'LINK', fileName: null, mimeType: null })).toBe(false);
    expect(aiReadable({ kind: 'STANDARD', fileName: null, mimeType: null })).toBe(true);
  });
});
