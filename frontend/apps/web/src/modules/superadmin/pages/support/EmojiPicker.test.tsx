import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EmojiPicker } from './EmojiPicker';

afterEach(() => { cleanup(); localStorage.removeItem('orvya.support.emojis'); });

it('navega pelas categorias por teclado, nomeia o painel e mantém a escolha nos recentes', async () => {
  const pick = vi.fn();
  render(<EmojiPicker onPick={pick} onClose={vi.fn()} />);
  const selected = screen.getByRole('tab', { name: 'Smileys e pessoas', selected: true });
  selected.focus();
  fireEvent.keyDown(selected, { key: 'ArrowLeft' });
  const recent = screen.getByRole('tab', { name: 'Recentes' });
  await waitFor(() => expect(document.activeElement).toBe(recent));
  fireEvent.click(recent);
  expect(within(screen.getByRole('tabpanel', { name: 'Recentes' })).getByRole('heading', { name: 'Nenhum emoji recente' })).toBeTruthy();
  fireEvent.click(selected);
  fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Smileys e pessoas' })).getByRole('button', { name: '😀' }));
  expect(pick).toHaveBeenCalledWith('😀');
  fireEvent.click(recent);
  expect(within(screen.getByRole('tabpanel', { name: 'Recentes' })).getByRole('button', { name: '😀' })).toBeTruthy();
});
