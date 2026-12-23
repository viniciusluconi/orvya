import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatApproval, ChatMessage } from './api';
import { AssistantMessage } from './MessageView';

vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, readOnly: false }),
}));

afterEach(cleanup);

function show(approval: ChatApproval, name = 'excluir_cobranca') {
  const message: ChatMessage = {
    id: 'm1',
    role: 'ASSISTANT',
    content: '',
    parts: [{ type: 'tool', name, label: 'Preparando', summary: null, approval }],
    mentions: [],
    skill: null,
    proposals: [],
    status: 'OK',
    error: null,
    createdAt: '2026-12-23T12:00:00.000Z',
  };
  render(
    <MemoryRouter>
      <FeedbackProvider>
        <AssistantMessage message={message} last onDecide={vi.fn()} />
      </FeedbackProvider>
    </MemoryRouter>,
  );
}

it('valor longo do cartão abre inteiro antes de autorizar; o curto não corta', () => {
  const dates = Array.from({ length: 12 }, (_, i) => `10/${String(i + 1).padStart(2, '0')}/2027`).join(', ');
  show({
    state: 'requested',
    runId: 'r1',
    callId: 'c1',
    title: 'Emitir carnê',
    item: 'Maria',
    changes: [
      { label: 'Vencimento', before: null, after: dates },
      { label: 'Conta', before: null, after: 'Conta padrão' },
    ],
  });
  expect(screen.getByText(dates).className).toContain('line-clamp-3');
  expect(screen.getByText('Conta padrão').className).not.toContain('line-clamp-3');
  fireEvent.click(screen.getByRole('button', { name: 'Ver tudo' }));
  expect(screen.getByText(dates).className).not.toContain('line-clamp-3');
  expect(screen.getByRole('button', { name: 'Ver menos' }).getAttribute('aria-expanded')).toBe('true');
});

it('o que ficou por fazer aparece no cartão pronto', () => {
  show({
    state: 'done',
    runId: 'r1',
    callId: 'c1',
    title: 'Remover 2 cobranças',
    item: 'Conta padrão',
    changes: [],
    result: {
      label: 'Cobranças',
      href: '/app/charges',
      notice: '1 cobrança não foi removida: Maria: já foi paga.',
    },
  });
  expect(screen.getByText('1 cobrança não foi removida: Maria: já foi paga.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Abrir Cobranças' }).getAttribute('href')).toBe('/app/charges');
});

it('cada tipo de alteração tem o ícone do assunto', () => {
  const icon = (name: string) => {
    show({ state: 'requested', runId: 'r1', callId: name, title: name, changes: [] }, name);
    const svg = screen.getByRole('group', { name }).querySelector('svg, i');
    const key = svg?.outerHTML ?? '';
    cleanup();
    return key;
  };
  const icons = ['salvar_documento', 'criar_envelope', 'criar_cobranca', 'criar_atividade'].map(icon);
  expect(new Set(icons).size).toBe(4);
});
