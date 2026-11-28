import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DashboardFilters, type DashboardFilterValue } from './charts';

vi.mock('@/lib/lookups', () => ({
  suggest: () => async () => [{ id: 'u1', label: 'Ana Souza' }, { id: 'u2', label: 'Bruno Lima' }],
}));

afterEach(cleanup);

const PERIODS = [{ value: 'week', label: 'Esta semana' }, { value: 'month', label: 'Este mês' }];

function Harness({ onChange, client }: { onChange: (next: DashboardFilterValue) => void; client?: boolean }) {
  const [value, setValue] = useState<DashboardFilterValue>({ period: 'week', people: [], client: null });
  return client
    ? <DashboardFilters title="Filtros da visão geral" client value={value} onChange={(next) => { onChange(next); setValue(next); }} />
    : <DashboardFilters title="Filtros de teste" periods={PERIODS} defaultPeriod="week" people value={value} onChange={(next) => { onChange(next); setValue(next); }} />;
}

it('reúne período e responsáveis num só botão, aplica juntos e mostra os aplicados como etiquetas removíveis', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);
  // Nada de seletor solto na barra: só o botão Filtrar, e o período padrão da tela não conta como filtro.
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
  const panel = screen.getByRole('dialog', { name: 'Filtros de teste' });
  expect(within(panel).getByRole('radio', { name: 'Esta semana' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(within(panel).getByRole('radio', { name: 'Este mês' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Mostrar opções' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Bruno Lima' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filtros de teste' })).getByRole('button', { name: 'Aplicar' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'month', people: [{ id: 'u2', label: 'Bruno Lima' }], client: null });
  expect(screen.queryByRole('dialog', { name: 'Filtros de teste' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Filtrar (2)' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remover Período: Este mês' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'week', people: [{ id: 'u2', label: 'Bruno Lima' }], client: null });
  fireEvent.click(screen.getByRole('button', { name: 'Remover Responsável: Bruno Lima' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'week', people: [], client: null });
  expect(screen.getByRole('button', { name: 'Filtrar' })).toBeTruthy();
});

it('na visão geral, filtra só pelo cliente, sem grupo de período', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} client />);
  fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
  const panel = screen.getByRole('dialog', { name: 'Filtros da visão geral' });
  expect(within(panel).queryByRole('radiogroup')).toBeNull();
  fireEvent.click(within(panel).getByRole('button', { name: 'Mostrar opções' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Ana Souza' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filtros da visão geral' })).getByRole('button', { name: 'Aplicar' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'week', people: [], client: { id: 'u1', label: 'Ana Souza' } });
  expect(screen.getByText('Cliente: Ana Souza')).toBeTruthy();
});
