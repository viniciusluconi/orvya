import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MiniCalendar } from '@orvya/ui';
import { Calendar } from '@orvya/ui/shadcn/calendar';

afterEach(cleanup);

it.each(['default', 'lg'] as const)(
  'mantém o destaque de hoje ao selecionar a data no calendário %s',
  (size) => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const { container } = render(<MiniCalendar size={size} value={today} onSelect={vi.fn()} />);
    const selected = container.querySelector(`[data-date="${today}"]`)!;
    expect(selected.getAttribute('aria-current')).toBe('date');
    expect(selected.classList.contains('rounded-full')).toBe(true);
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(selected.closest('td')!.classList.contains('rounded-full')).toBe(true);
    expect(selected.closest('td')!.classList.contains('data-[selected=true]:rounded-none')).toBe(false);
  },
);

it('marca os compromissos por dia e soma o total do mês, ignorando os dias de fora', () => {
  const counts = { '2026-11-05': 19, '2026-11-06': 12, '2026-11-07': 1, '2026-11-09': 6, '2026-12-01': 4 };
  const { container, getByRole } = render(
    <MiniCalendar size="lg" value="2026-11-07" counts={counts} onSelect={vi.fn()} />,
  );
  expect(container.querySelector('[data-date="2026-11-05"] [data-slot="counter"]')!.textContent).toBe('19');
  expect(container.querySelector('[data-date="2026-11-08"] [data-slot="counter"]')).toBeNull();
  expect(container.querySelector('[data-date="2026-12-01"] [data-slot="counter"]')).toBeNull();
  expect(container.querySelector('.rdp-caption_label, [role="status"]')!.textContent).toContain('38');
  expect(getByRole('button', { name: /5 de novembro de 2026, 19 compromissos/ })).toBeTruthy();
});

it('aplica aos atalhos os mesmos limites inclusivos dos dias', () => {
  const onSelect = vi.fn();
  const { getByRole } = render(
    <MiniCalendar
      value="2026-11-05"
      min="2026-11-05"
      max="2026-11-06"
      onSelect={onSelect}
      shortcuts={[
        { label: 'Anterior', iso: '2026-11-04' },
        { label: 'Início', iso: '2026-11-05' },
        { label: 'Fim', iso: '2026-11-06' },
        { label: 'Posterior', iso: '2026-11-07' },
      ]}
    />,
  );
  for (const name of ['Anterior', 'Início', 'Fim', 'Posterior'])
    fireEvent.click(getByRole('button', { name }));
  expect(onSelect.mock.calls).toEqual([['2026-11-05'], ['2026-11-06']]);
});

it('avisa o mês visível ao abrir e ao navegar', () => {
  const onMonthChange = vi.fn();
  const { getByRole } = render(
    <MiniCalendar size="lg" value="2026-11-07" onMonthChange={onMonthChange} onSelect={vi.fn()} />,
  );
  expect(onMonthChange).toHaveBeenLastCalledWith('2026-11');
  fireEvent.click(getByRole('button', { name: 'Próximo mês' }));
  expect(onMonthChange).toHaveBeenLastCalledWith('2026-12');
});

it('preserva o preenchimento contínuo no meio de um intervalo de datas', () => {
  const today = new Date(2026, 10, 5, 12);
  const { container } = render(
    <Calendar
      mode="range"
      today={today}
      defaultMonth={today}
      selected={{ from: new Date(2026, 10, 4, 12), to: new Date(2026, 10, 6, 12) }}
    />,
  );
  const middle = container.querySelector('[data-range-middle="true"]')!;
  expect(middle.classList.contains('data-[range-middle=true]:rounded-none')).toBe(true);
  expect(middle.closest('td')!.classList.contains('data-[selected=true]:rounded-none')).toBe(true);
});
