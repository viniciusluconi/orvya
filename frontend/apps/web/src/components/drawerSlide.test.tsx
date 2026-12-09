import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider, Modal } from '@orvya/ui';

/*
 * Gavetas da direita (`Modal` com `placement="drawer"`, no app e no Super Admin): entram deslizando da direita, saem de
 * volta para a direita numa cópia inerte (o React tira a gaveta da página na hora) e não escurecem a página ao fundo.
 * O jsdom não tem a API de animações: o teste simula `animate`.
 */

interface FakeAnimation {
  target: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  playState: AnimationPlayState;
  finished: Promise<void>;
  finish: () => void;
  cancel: () => void;
}

let animations: FakeAnimation[] = [];
const nativeAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');

function fakeAnimate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  let done = () => {};
  const animation: FakeAnimation = {
    target: this,
    keyframes,
    options,
    playState: 'running',
    finished: new Promise<void>((resolve) => {
      done = resolve;
    }),
    finish: () => {
      animation.playState = 'finished';
      done();
    },
    cancel: () => {
      animation.playState = 'idle';
    },
  };
  animations.push(animation);
  return animation as unknown as Animation;
}

beforeEach(() => {
  animations = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: fakeAnimate,
  });
});

afterEach(() => {
  // Sem a API de animações, desmontar o que sobrou não deixa cópias para o próximo teste.
  if (nativeAnimate) Object.defineProperty(Element.prototype, 'animate', nativeAnimate);
  else delete (Element.prototype as Partial<Element>).animate;
  vi.restoreAllMocks();
  cleanup();
  ghosts().forEach((ghost) => ghost.remove());
});

/** Tela que deixa de renderizar a gaveta ao fechar (a maioria) ou que a mantém montada com `open={false}`. */
function Screen({
  placement = 'drawer',
  keepMounted = false,
}: {
  placement?: 'drawer' | 'center';
  keepMounted?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const modal = (
    <Modal open={open} placement={placement} title="Detalhes" onClose={() => setOpen(false)}>
      <label htmlFor="note">Observação</label>
      <input id="note" />
    </Modal>
  );
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir
      </button>
      {keepMounted || open ? modal : null}
    </>
  );
}

/** Confirmação aberta de dentro da gaveta, que fecha as duas de uma vez (ex.: excluir). */
function Stacked() {
  const [drawer, setDrawer] = useState(false);
  const [child, setChild] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setDrawer(true)}>
        Abrir
      </button>
      {drawer && (
        <Modal open placement="drawer" title="Detalhes" onClose={() => setDrawer(false)}>
          <button type="button" onClick={() => setChild(true)}>
            Excluir
          </button>
          {child && (
            <Modal open title="Excluir?" onClose={() => setChild(false)}>
              <button
                type="button"
                onClick={() => {
                  setChild(false);
                  setDrawer(false);
                }}
              >
                Excluir de vez
              </button>
            </Modal>
          )}
        </Modal>
      )}
    </>
  );
}

const openDrawer = () => fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
const closeDrawer = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  });
function ghosts() {
  return document.querySelectorAll<HTMLElement>('[data-slot="drawer-content"][data-state="closed"]');
}

describe('gaveta da direita', () => {
  it('entra deslizando da direita sobre a página, sem escurecer o fundo', () => {
    render(
      <FeedbackProvider>
        <Screen />
      </FeedbackProvider>,
    );
    openDrawer();
    expect(animations).toHaveLength(1);
    expect(animations[0].target).toBe(screen.getByRole('dialog', { name: 'Detalhes' }));
    expect(animations[0].keyframes).toEqual([{ transform: 'translateX(100%)' }, { transform: 'none' }]);
    expect(animations[0].options).toEqual({ duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    const overlay = document.querySelector('[data-slot="drawer-overlay"]');
    expect(overlay?.className).toContain('bg-transparent');
    expect(overlay?.className).not.toContain('bg-modal-overlay');
  });

  it.each([
    ['que deixa de ser renderizada', false],
    ['que fica montada fechada', true],
  ])(
    'ao fechar a gaveta %s, uma cópia inerte sai deslizando para a direita e some no fim',
    async (_, keepMounted) => {
      render(
        <FeedbackProvider>
          <Screen keepMounted={keepMounted} />
        </FeedbackProvider>,
      );
      openDrawer();
      animations[0].finish();
      fireEvent.change(screen.getByLabelText('Observação'), { target: { value: 'Ligar amanhã' } });
      await closeDrawer();

      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(ghosts()).toHaveLength(1));
      const [ghost] = ghosts();
      expect(ghost.getAttribute('aria-hidden')).toBe('true');
      expect(ghost.inert).toBe(true);
      expect(ghost.style.pointerEvents).toBe('none');
      expect(ghost.hasAttribute('role')).toBe(false);
      expect(ghost.hasAttribute('data-overlay-layer')).toBe(false);
      expect(ghost.querySelector('[id]')).toBeNull();
      // O que estava digitado continua na cópia enquanto ela sai.
      expect(ghost.querySelector('input')?.value).toBe('Ligar amanhã');

      const exit = animations.at(-1)!;
      expect(exit.target).toBe(ghost);
      expect(exit.keyframes).toEqual([{ transform: 'none' }, { transform: 'translateX(100%)' }]);
      expect(exit.options).toEqual({ duration: 200, easing: 'ease-in', fill: 'forwards' });
      await act(async () => {
        exit.finish();
        await exit.finished;
      });
      expect(ghosts()).toHaveLength(0);
    },
  );

  it('escondida por outra camada, fecha junto com ela sem deixar cópia', async () => {
    render(
      <FeedbackProvider>
        <Stacked />
      </FeedbackProvider>,
    );
    openDrawer();
    animations[0].finish();
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    expect(document.querySelector<HTMLElement>('[data-slot="drawer-content"]')?.hidden).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Excluir de vez' }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ghosts()).toHaveLength(0);
    expect(animations).toHaveLength(1);
  });

  it('no StrictMode, que solta e religa a ref ao montar, entra uma vez e não deixa cópia', async () => {
    render(
      <StrictMode>
        <FeedbackProvider>
          <Screen />
        </FeedbackProvider>
      </StrictMode>,
    );
    openDrawer();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('dialog', { name: 'Detalhes' })).toBeTruthy();
    expect(animations).toHaveLength(1);
    expect(ghosts()).toHaveLength(0);
  });

  it('com "reduzir movimento" no sistema, abre e fecha sem animar', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          addEventListener() {},
          removeEventListener() {},
          addListener() {},
          removeListener() {},
        }) as unknown as MediaQueryList,
    );
    render(
      <FeedbackProvider>
        <Screen />
      </FeedbackProvider>,
    );
    openDrawer();
    await closeDrawer();
    expect(animations).toHaveLength(0);
    expect(ghosts()).toHaveLength(0);
  });

  it('o modal central não desliza e mantém o fundo escurecido', () => {
    render(
      <FeedbackProvider>
        <Screen placement="center" />
      </FeedbackProvider>,
    );
    openDrawer();
    expect(screen.getByRole('dialog', { name: 'Detalhes' })).toBeTruthy();
    expect(animations).toHaveLength(0);
    expect(document.querySelector('[data-slot="dialog-overlay"]')?.className).toContain('bg-modal-overlay');
  });
});
