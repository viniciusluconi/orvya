import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ActivityDetail } from './api';
import { ActivityReminderButton } from './ActivityReminderButton';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('exige escolher Web ou App antes de abrir o WhatsApp com o lembrete', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<ActivityReminderButton activity={{ type: 'TASK', title: 'Enviar petição' } as ActivityDetail} />);
  const button = screen.getByRole('button', { name: 'Lembrar' });
  const icon = button.querySelector('svg[data-slot="whatsapp-icon"]');
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
  expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
  expect(icon?.getAttribute('fill')).toBe('currentColor');
  expect(button.textContent).toBe('');
  for (const [name, protocol] of [['WhatsApp Web', 'https:'], ['WhatsApp App (Windows)', 'whatsapp:']]) {
    fireEvent.click(button);
    const previous = open.mock.calls.length;
    const option = await screen.findByRole('menuitem', { name });
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
    expect(open).toHaveBeenCalledTimes(previous);
    fireEvent.click(option);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    const call = open.mock.calls.at(-1)!;
    expect(new URL(String(call[0])).protocol).toBe(protocol);
    expect(new URL(String(call[0])).searchParams.get('text')).toBe('*Lembrete*\n\nTarefa: Enviar petição');
    expect(call.slice(1)).toEqual(['_blank', 'noopener,noreferrer']);
  }
});
