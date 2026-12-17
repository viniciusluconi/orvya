import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { Field, FeedbackProvider } from '@orvya/ui';
import type { ActivityTitleItem, ActivityTitleType } from '@orvya/shared';
import { api } from '@/lib/api';
import { ActivityTitleSelect } from './ActivityTitleSelect';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderSelect(
  type: ActivityTitleType = 'EVENT',
  initial: ActivityTitleItem | null = null,
  legacyTitle?: string,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const changed = vi.fn();
  function Form() {
    const [item, setItem] = useState(initial);
    return (
      <Field label="Título" htmlFor="af-title">
        <ActivityTitleSelect
          type={type}
          value={item?.id ?? ''}
          legacyTitle={legacyTitle}
          onChange={(next) => {
            setItem(next);
            changed(next);
          }}
        />
      </Field>
    );
  }
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <Form />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { qc, changed };
}

it.each(['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as const)(
  'carrega somente o catálogo de %s e oferece o cadastro num botão ao lado da lista nativa',
  async (type) => {
    const get = vi.spyOn(api, 'get').mockResolvedValue([{ id: 'first', type, name: 'Primeiro título' }]);
    const { qc, changed } = renderSelect(type);
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' });
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(get).toHaveBeenCalledWith(`/activity-title-items/${type}`, undefined, {
      signal: expect.any(AbortSignal),
    });
    expect(screen.queryByRole('option', { name: 'Cadastrar novo' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cadastrar novo' })).toBeTruthy();
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'first' } });
    expect(changed).toHaveBeenCalledWith({ id: 'first', type, name: 'Primeiro título' });
    qc.clear();
  },
);

it('cadastra pelo botão ao lado e seleciona o novo título', async () => {
  const entries: ActivityTitleItem[] = [];
  vi.spyOn(api, 'get').mockImplementation(async () => [...entries] as never);
  const saved: ActivityTitleItem = { id: 'created', type: 'DEADLINE', name: 'Contestação' };
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    entries.push(saved);
    return saved as never;
  });
  const { qc, changed } = renderSelect('DEADLINE');
  await waitFor(() =>
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' }).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar novo' }));
  const dialog = screen.getByRole('dialog', { name: 'Cadastrar item — Prazo' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Título' }), {
    target: { value: '  Contestação  ' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(saved));
  expect(post).toHaveBeenCalledWith('/activity-title-items/DEADLINE', {
    name: 'Contestação',
    defaultDescription: null,
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' });
  expect(select.value).toBe(saved.id);
  expect(select.selectedOptions[0].label).toBe('Contestação');
  qc.clear();
});

it('cancelar cadastro mantém a seleção e um título antigo não preenche o catálogo', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post');
  const { qc, changed } = renderSelect('HEARING', null, 'Título antigo');
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' });
  await waitFor(() => expect(select.disabled).toBe(false));
  expect(
    screen.getByRole<HTMLOptionElement>('option', { name: 'Título antigo (título atual)' }).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar novo' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(select.selectedOptions[0].label).toBe('Título antigo (título atual)');
  expect(changed).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  qc.clear();
});

it('escolher um título existente não cadastra', async () => {
  const item: ActivityTitleItem = { id: 'hearing', type: 'HEARING', name: 'Audiência de instrução' };
  vi.spyOn(api, 'get').mockResolvedValue([item]);
  const post = vi.spyOn(api, 'post');
  const { qc, changed } = renderSelect('HEARING');
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' });
  await waitFor(() => expect(select.disabled).toBe(false));
  fireEvent.change(select, { target: { value: item.id } });
  expect(changed).toHaveBeenCalledWith(item);
  expect(post).not.toHaveBeenCalled();
  qc.clear();
});

function renderSuggested(suggested: { suggestedId?: string; suggestedTitle?: string }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const changed = vi.fn();
  function Form() {
    const [item, setItem] = useState<ActivityTitleItem | null>(null);
    return (
      <Field label="Título" htmlFor="af-title">
        <ActivityTitleSelect
          type="DEADLINE"
          value={item?.id ?? ''}
          {...suggested}
          onChange={(next) => {
            setItem(next);
            changed(next);
          }}
        />
      </Field>
    );
  }
  render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>
        <Form />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { qc, changed, select: screen.getByRole<HTMLSelectElement>('combobox', { name: 'Título' }) };
}

const deadlineTitles: ActivityTitleItem[] = [
  { id: 'contestacao', type: 'DEADLINE', name: 'Contestação' },
  { id: 'replica', type: 'DEADLINE', name: 'Réplica' },
];

it('a sugestão pelo id (o título proposto pelo Assistente) vem selecionada, como quem escolhe na lista', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(deadlineTitles);
  const { qc, changed, select } = renderSuggested({ suggestedId: 'replica', suggestedTitle: 'Contestação' });
  await waitFor(() => expect(select.value).toBe('replica'));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith(deadlineTitles[1]);
  qc.clear();
});

it('sem id, a sugestão vale pelo nome, sem acentos nem caixa; sem correspondente, nada é selecionado', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(deadlineTitles);
  const first = renderSuggested({ suggestedTitle: '  CONTESTACAO ' });
  await waitFor(() => expect(first.select.value).toBe('contestacao'));
  expect(first.changed).toHaveBeenCalledWith(deadlineTitles[0]);
  first.qc.clear();
  cleanup();

  const second = renderSuggested({ suggestedTitle: 'Apresentar contestação' });
  await waitFor(() => expect(second.select.disabled).toBe(false));
  expect(second.select.value).toBe('');
  expect(second.changed).not.toHaveBeenCalled();
  second.qc.clear();
});
