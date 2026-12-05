import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EmojiButton, Reactions } from './emoji';

afterEach(cleanup);

it('reage, mostra a reação da equipe e tira a própria tocando nela', () => {
  const onReact = vi.fn();
  const { rerender } = render(<Reactions reactions={null} mine={false} onReact={onReact} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reagir' }));
  fireEvent.click(screen.getByRole('button', { name: '❤️' }));
  expect(onReact).toHaveBeenLastCalledWith('❤️');
  expect(screen.queryByRole('dialog', { name: 'Reagir' })).toBeNull();

  rerender(<Reactions reactions={{ visitor: '❤️', team: '🙏' }} mine={false} onReact={onReact} />);
  expect((screen.getByRole('button', { name: 'Reação da equipe 🙏' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Sua reação ❤️; tirar' }));
  expect(onReact).toHaveBeenLastCalledWith(null);
});

it('o botão de emojis da caixa de mensagem devolve o emoji escolhido', () => {
  const onPick = vi.fn();
  render(<EmojiButton onPick={onPick} />);
  fireEvent.click(screen.getByRole('button', { name: 'Emojis' }));
  fireEvent.click(screen.getByRole('button', { name: '👍' }));
  expect(onPick).toHaveBeenCalledWith('👍');
});
