import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { MessageButtons } from './MessageButtons';
import type { OutInteractive } from './types';

afterEach(cleanup);

const show = (interactive: OutInteractive) => render(<FeedbackProvider><MessageButtons interactive={interactive} /></FeedbackProvider>);

it('no modelo, o link abre em outra aba, o telefone liga e o Copiar código copia o cupom', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  show({ type: 'template', buttons: [
    { kind: 'url', title: 'Ver boleto', url: 'https://app.orvya.net/b/abc' },
    { kind: 'phone', title: 'Ligar', phone: '+55 45 99999-0000' },
    { kind: 'copy', title: 'Copiar código', code: 'BLACK10' },
    { kind: 'reply', title: 'Parar promoções' },
    { kind: 'url', title: 'Sem endereço' },
  ] });
  const link = screen.getByRole('link', { name: 'Ver boleto' });
  expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://app.orvya.net/b/abc', '_blank', 'noopener noreferrer']);
  expect(screen.getByRole('link', { name: 'Ligar' }).getAttribute('href')).toBe('tel:+5545999990000');
  fireEvent.click(screen.getByRole('button', { name: 'Copiar código' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('BLACK10'));
  expect(screen.queryByRole('link', { name: 'Sem endereço' })).toBeNull();
  expect(screen.getByText('Parar promoções').closest('button, a')).toBeNull();
});

it('na lista, o botão mostra e esconde as opções enviadas', () => {
  show({ type: 'list', button: 'Dar nota', rows: [{ id: 'r5', title: '5 - Ótimo', description: 'Resolveu tudo' }] });
  const toggle = screen.getByRole('button', { name: 'Dar nota' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('5 - Ótimo')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByText('5 - Ótimo')).toBeTruthy();
  expect(screen.getByText('Resolveu tudo')).toBeTruthy();
  fireEvent.click(toggle);
  expect(screen.queryByText('5 - Ótimo')).toBeNull();
});
