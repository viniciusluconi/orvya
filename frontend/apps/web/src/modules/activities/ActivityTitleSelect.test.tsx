import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { Field, FeedbackProvider } from '@orvya/ui';
import type { ActivityTitleItem, ActivityTitleType } from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { ActivityTitleSelect } from './ActivityTitleSelect';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderSelect(type: ActivityTitleType = 'EVENT', initial: ActivityTitleItem | null = null, legacyTitle?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const changed = vi.fn();
  function Form() {
    const [item, setItem] = useState(initial);
    return <Field label="Título" htmlFor="af-title"><ActivityTitleSelect type={type} value={item?.id ?? ''} legacyTitle={legacyTitle} onChange={(next) => { setItem(next); changed(next); }} /></Field>;
  }
  render(<QueryClientProvider client={qc}><FeedbackProvider><Form /></FeedbackProvider></QueryClientProvider>);
  return { qc, changed };
}

it.each(['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as const)('carrega somente o catálogo de %s e mantém a ação de cadastro com fundo cinza por último', async (type) => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([{ id: 'first', type, name: 'Primeiro título' }]);
  const { qc, changed } = renderSelect(type);
  await waitFor(() => expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('combobox'));
  expect(get).toHaveBeenCalledWith(`/activity-title-items/${type}`, undefined, { signal: expect.any(AbortSignal) });
  const options = screen.getAllByRole('option');
  expect(options.at(-1)?.textContent).toBe('Cadastrar novo');
  expect(options.at(-1)?.className).toContain('bg-accent');
  expect(options.at(-1)?.querySelector('[data-symbol="add"]')).toBeTruthy();
  expect((screen.getByRole('combobox', { name: 'Título' }) as HTMLSelectElement).value).toBe('');
  fireEvent.click(screen.getByRole('option', { name: 'Primeiro título' }));
  expect(changed).toHaveBeenCalledWith({ id: 'first', type, name: 'Primeiro título' });
  qc.clear();
});

it('cadastra pelo dropdown vazio e seleciona o novo título', async () => {
  const entries: ActivityTitleItem[] = [];
  vi.spyOn(api, 'get').mockImplementation(async () => [...entries] as never);
  const saved: ActivityTitleItem = { id: 'created', type: 'DEADLINE', name: 'Contestação' };
  const post = vi.spyOn(api, 'post').mockImplementation(async () => { entries.push(saved); return saved as never; });
  const { qc, changed } = renderSelect('DEADLINE');
  await waitFor(() => expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('combobox'));
  expect(screen.getAllByRole('option').at(-1)?.textContent).toBe('Cadastrar novo');
  fireEvent.click(screen.getByRole('option', { name: 'Cadastrar novo' }));
  const dialog = screen.getByRole('dialog', { name: 'Cadastrar item — Prazo' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Título' }), { target: { value: '  Contestação  ' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(saved));
  expect(post).toHaveBeenCalledWith('/activity-title-items/DEADLINE', { name: 'Contestação', defaultDescription: null });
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
  await waitFor(() => expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('combobox'));
  expect(screen.getByRole('option', { name: 'Título antigo (título atual)' })).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: 'Cadastrar novo' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
  const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Título' });
  expect(select.selectedOptions[0].label).toBe('Título antigo (título atual)');
  await waitFor(() => expect(document.activeElement).toBe(select));
  expect(changed).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  qc.clear();
});

it.each(['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as const)('cadastra a busca sem resultado de %s diretamente e seleciona a resposta do servidor', async (type) => {
  const entries: ActivityTitleItem[] = [{ id: 'existing', type, name: 'Título existente' }];
  vi.spyOn(api, 'get').mockImplementation(async () => [...entries] as never);
  const saved: ActivityTitleItem = { id: 'created-inline', type, name: 'Revisão de documentos', defaultDescription: null };
  const post = vi.spyOn(api, 'post').mockImplementation(async () => { entries.push(saved); return saved as never; });
  const { qc, changed } = renderSelect(type);
  const input = screen.getByRole('combobox') as HTMLSelectElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.click(input);
  fireEvent.change(screen.getByRole('combobox', { name: 'Título' }), { target: { value: '  Revisão de documentos  ' } });
  fireEvent.click(screen.getByRole('option', { name: 'Cadastrar novo “Revisão de documentos”' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(saved));
  expect(post).toHaveBeenCalledWith(`/activity-title-items/${type}`, { name: 'Revisão de documentos', defaultDescription: null });
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(input.selectedOptions[0].label).toBe('Revisão de documentos'));
  expect(input.value).toBe(saved.id);
  expect(input.getAttribute('aria-expanded')).toBe('false');
  expect(qc.getQueryData(['activity-title-items', type])).toContainEqual(saved);
  qc.clear();
});

it('Enter cadastra uma única vez, espera a API e não submete o formulário da atividade', async () => {
  const entries: ActivityTitleItem[] = [];
  vi.spyOn(api, 'get').mockImplementation(async () => [...entries] as never);
  let resolve!: (item: ActivityTitleItem) => void;
  const saved: ActivityTitleItem = { id: 'created-once', type: 'TASK', name: 'Analisar contrato' };
  const post = vi.spyOn(api, 'post').mockImplementation(() => new Promise(resolveRequest => { resolve = item => { entries.push(item); resolveRequest(item as never); }; }));
  const { qc, changed } = renderSelect('TASK');
  const input = screen.getByRole('combobox') as HTMLSelectElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.click(input);
  fireEvent.change(screen.getByRole('combobox', { name: 'Título' }), { target: { value: 'Analisar contrato' } });
  expect(fireEvent.keyDown(screen.getByRole('combobox', { name: 'Título' }), { key: 'Enter' })).toBe(false);
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Título' }), { key: 'Enter' });
  expect(post).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  // Enquanto a API cadastra, a lista fecha e o seletor fica desabilitado e ocupado (o foco volta para ele).
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(input.getAttribute('aria-busy')).toBe('true');
  expect(input.disabled).toBe(true);
  resolve(saved);
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(input.disabled).toBe(false));
  expect(input.value).toBe(saved.id);
  expect(input.selectedOptions[0].label).toBe(saved.name);
  qc.clear();
});

it('preserva a seleção e a busca quando a criação falha e permite tentar novamente', async () => {
  const initial: ActivityTitleItem = { id: 'initial', type: 'EVENT', name: 'Reunião' };
  const saved: ActivityTitleItem = { id: 'new-event', type: 'EVENT', name: 'Conferir proposta' };
  const entries = [initial];
  vi.spyOn(api, 'get').mockImplementation(async () => [...entries] as never);
  const post = vi.spyOn(api, 'post')
    .mockRejectedValueOnce(new ApiError(422, 'VALIDATION_ERROR', 'Verifique os campos.', { fieldErrors: [{ path: 'name', message: 'Não foi possível cadastrar este título.' }] }))
    .mockImplementation(async () => { entries.push(saved); return saved as never; });
  const { qc, changed } = renderSelect('EVENT', initial);
  const input = screen.getByRole('combobox') as HTMLSelectElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.click(input);
  fireEvent.change(screen.getByRole('combobox', { name: 'Título' }), { target: { value: 'Conferir proposta' } });
  fireEvent.click(screen.getByRole('option', { name: 'Cadastrar novo “Conferir proposta”' }));
  await screen.findAllByText('Não foi possível cadastrar este título.');
  expect(changed).not.toHaveBeenCalled();
  expect(input.selectedOptions[0].label).toBe('Reunião');
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Título' }).value).toBe('Conferir proposta');
  expect(input.getAttribute('aria-expanded')).toBe('true');
  expect(input.value).toBe(initial.id);
  expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Título' }));
  fireEvent.click(screen.getByRole('option', { name: 'Cadastrar novo “Conferir proposta”' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(saved));
  expect(post).toHaveBeenCalledTimes(2);
  expect(input.value).toBe(saved.id);
  expect(input.selectedOptions[0].label).toBe(saved.name);
  qc.clear();
});

it('pesquisa sem diferenciar acentos e não cadastra ao escolher um título existente', async () => {
  const item: ActivityTitleItem = { id: 'hearing', type: 'HEARING', name: 'Audiência de instrução' };
  vi.spyOn(api, 'get').mockResolvedValue([item]);
  const post = vi.spyOn(api, 'post');
  const { qc, changed } = renderSelect('HEARING');
  const input = screen.getByRole('combobox') as HTMLSelectElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  fireEvent.click(input);
  fireEvent.change(screen.getByRole('combobox', { name: 'Título' }), { target: { value: 'audiencia' } });
  fireEvent.click(screen.getByRole('option', { name: item.name }));
  expect(changed).toHaveBeenCalledWith(item);
  expect(post).not.toHaveBeenCalled();
  qc.clear();
});
