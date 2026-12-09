import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DashboardFilters, type DashboardFilterValue } from './charts';

vi.mock('@/lib/lookups', () => ({
  suggest: () => async () => [
    { id: 'u1', label: 'Ana Souza' },
    { id: 'u2', label: 'Bruno Lima' },
  ],
}));

afterEach(cleanup);

const PERIODS = [
  { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mês' },
];

function Harness({ onChange, client }: { onChange: (next: DashboardFilterValue) => void; client?: boolean }) {
  const [value, setValue] = useState<DashboardFilterValue>({ period: 'week', people: [], client: null });
  return client ? (
    <DashboardFilters
      title="Filtros da visão geral"
      client
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  ) : (
    <DashboardFilters
      title="Filtros de teste"
      periods={PERIODS}
      defaultPeriod="week"
      people
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

it('separa período e responsáveis em botões, aplica cada um e mostra os aplicados como etiquetas removíveis', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);
  // Nada de seletor solto na barra: um botão por tipo de filtro, e o período padrão da tela não conta como filtro.
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Filtrar' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Período' }));
  let panel = screen.getByRole('dialog', { name: 'Filtros de teste: período' });
  expect(within(panel).getByRole('radio', { name: 'Esta semana' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(within(panel).getByRole('radio', { name: 'Este mês' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(panel).getByRole('button', { name: 'Aplicar' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'month', people: [], client: null });
  expect(screen.getByRole('button', { name: 'Período (1)' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Responsáveis' }));
  panel = screen.getByRole('dialog', { name: 'Filtros de teste: responsáveis' });
  expect(within(panel).queryByRole('radiogroup')).toBeNull();
  fireEvent.click(within(panel).getByRole('button', { name: 'Mostrar opções' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Bruno Lima' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Filtros de teste: responsáveis' })).getByRole('button', {
      name: 'Aplicar',
    }),
  );
  expect(onChange).toHaveBeenLastCalledWith({
    period: 'month',
    people: [{ id: 'u2', label: 'Bruno Lima' }],
    client: null,
  });
  expect(screen.getByRole('button', { name: 'Responsáveis (1)' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remover Período: Este mês' }));
  expect(onChange).toHaveBeenLastCalledWith({
    period: 'week',
    people: [{ id: 'u2', label: 'Bruno Lima' }],
    client: null,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Remover Responsável: Bruno Lima' }));
  expect(onChange).toHaveBeenLastCalledWith({ period: 'week', people: [], client: null });
});

it('na visão geral, filtra só pelo cliente, sem botão de período', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} client />);
  expect(screen.queryByRole('button', { name: 'Período' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cliente' }));
  const panel = screen.getByRole('dialog', { name: 'Filtros da visão geral: cliente' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Mostrar opções' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Ana Souza' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Filtros da visão geral: cliente' })).getByRole('button', {
      name: 'Aplicar',
    }),
  );
  expect(onChange).toHaveBeenLastCalledWith({
    period: 'week',
    people: [],
    client: { id: 'u1', label: 'Ana Souza' },
  });
  expect(screen.getByText('Cliente: Ana Souza')).toBeTruthy();
});
