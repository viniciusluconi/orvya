import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import type { Assistant } from './api';
import AssistantsPanel from './AssistantsPanel';

afterEach(cleanup);

const ASSISTANT: Assistant = {
  id: 'a1',
  name: 'Assistente do escritório',
  description: null,
  instructions: null,
  responseGuidelines: [],
  guardrails: [],
  enabled: true,
  isDefault: true,
  createdAt: null,
  documents: 0,
  approvedResponses: 0,
  pendingResponses: 0,
};

const open = (items: Assistant[], limit: number) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <AssistantsPanel items={items} limit={limit} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
const button = () => screen.getByRole('button', { name: 'Novo assistente' }) as HTMLButtonElement;

it('no limite do plano, diz por que "Novo assistente" está apagado', () => {
  open([ASSISTANT], 1);
  expect(button().disabled).toBe(true);
  expect(screen.getByText('O plano permite 1 assistente.')).toBeTruthy();
  cleanup();
  open([ASSISTANT, { ...ASSISTANT, id: 'a2', name: 'Outro', isDefault: false }], 2);
  expect(screen.getByText('O plano permite 2 assistentes. Para criar outro, exclua um.')).toBeTruthy();
  cleanup();
  open([ASSISTANT], 3);
  expect(button().disabled).toBe(false);
  expect(screen.queryByText(/O plano permite/)).toBeNull();
});

it('com mais de um assistente, diz que é o padrão que responde nas conversas', async () => {
  open([ASSISTANT, { ...ASSISTANT, id: 'a2', name: 'Outro', isDefault: false }], 3);
  expect(screen.getByText(/Nas conversas, quem responde é o assistente padrão/)).toBeTruthy();
  // O padrão não pode ser excluído: a ação nem aparece, em vez de ficar apagada sem explicação.
  fireEvent.click(screen.getByRole('button', { name: 'Ações de Assistente do escritório' }));
  expect(await screen.findByRole('menuitem', { name: 'Editar' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Excluir' })).toBeNull();
});
