import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollJumpButtons } from './ScrollJumpButtons';

const root = document.documentElement;
function page(scrollHeight: number, scrollTop: number, clientHeight = 800) {
  Object.defineProperty(root, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: clientHeight });
  Object.defineProperty(root, 'scrollTop', { configurable: true, value: scrollTop, writable: true });
}
async function scrollTo(scrollTop: number) {
  root.scrollTop = scrollTop;
  await act(async () => { fireEvent.scroll(window); await new Promise((r) => requestAnimationFrame(() => r(null))); });
}
const visible = (label: string) => !screen.getByRole('button', { name: label, hidden: true }).className.includes('invisible');

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ScrollJumpButtons', () => {
  it('perto do topo mostra só "ir ao final"; no meio, os dois; perto do final, só "ir ao topo"', async () => {
    page(3000, 0);
    render(<ScrollJumpButtons />);
    await scrollTo(0);
    expect(visible('Ir para o final')).toBe(true);
    expect(visible('Ir para o topo')).toBe(false);

    await scrollTo(1100);
    expect(visible('Ir para o final')).toBe(true);
    expect(visible('Ir para o topo')).toBe(true);

    await scrollTo(2150);
    expect(visible('Ir para o final')).toBe(false);
    expect(visible('Ir para o topo')).toBe(true);
  });

  it('não aparece em páginas que cabem na tela', async () => {
    page(850, 0);
    render(<ScrollJumpButtons />);
    await scrollTo(0);
    expect(screen.queryByRole('button', { hidden: true })).toBeNull();
  });

  it('rola até o topo e até o final', async () => {
    const spy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    page(3000, 1100);
    render(<ScrollJumpButtons />);
    await scrollTo(1100);
    fireEvent.click(screen.getByRole('button', { name: 'Ir para o topo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ir para o final' }));
    expect(spy).toHaveBeenNthCalledWith(1, expect.objectContaining({ top: 0 }));
    expect(spy).toHaveBeenNthCalledWith(2, expect.objectContaining({ top: 3000 }));
  });
});
