import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ActivityDetail } from './api';
import { ActivityReminderButton } from './ActivityReminderButton';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('abre direto a página do WhatsApp com o lembrete, sem menu de Web ou App', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<ActivityReminderButton activity={{ type: 'TASK', title: 'Enviar petição' } as ActivityDetail} />);
  const button = screen.getByRole('button', { name: 'Lembrar pelo WhatsApp' });
  // Ícone do WhatsApp do catálogo (logo do Font Awesome 4.7, que o Lucide não tem), na caixa do X ao lado.
  const icon = button.querySelector('[data-symbol="whatsapp"]');
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
  expect(icon?.querySelector('svg')?.getAttribute('fill')).toBe('currentColor');
  expect(button.textContent).toBe('');
  expect(button.hasAttribute('aria-haspopup')).toBe(false);
  fireEvent.click(button);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(open).toHaveBeenCalledTimes(1);
  const [url, ...rest] = open.mock.calls[0]!;
  expect(new URL(String(url)).origin).toBe('https://wa.me');
  expect(new URL(String(url)).searchParams.get('text')).toBe('*Lembrete*\n\nTarefa: Enviar petição');
  expect(rest).toEqual(['_blank', 'noopener,noreferrer']);
});
