import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, FeedbackProvider, IconButton, Tooltip, useToast } from '@orvya/ui';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Notifications({ action = () => {} }: { action?: () => void }) {
  const toast = useToast();
  return (
    <>
      {(['success', 'error', 'warning', 'info'] as const).map((tone) => (
        <Button
          key={tone}
          onClick={() =>
            tone === 'error' ? toast.error(tone) : toast[tone](tone, { label: 'Desfazer', onClick: action })
          }
        >
          {tone}
        </Button>
      ))}
    </>
  );
}

describe('notificações com Sonner do preset', () => {
  it('mantém os quatro estados do aplicativo e a ação de desfazer', async () => {
    const action = vi.fn();
    render(
      <FeedbackProvider>
        <Notifications action={action} />
      </FeedbackProvider>,
    );
    for (const tone of ['success', 'error', 'warning', 'info'])
      fireEvent.click(screen.getByRole('button', { name: tone }));
    await waitFor(() => expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(4));
    const warning = document.querySelector<HTMLElement>('[data-sonner-toast][data-type="warning"]')!;
    fireEvent.click(within(warning).getByRole('button', { name: 'Desfazer' }));
    expect(action).toHaveBeenCalledOnce();
    const error = document.querySelector<HTMLElement>('[data-sonner-toast][data-type="error"]')!;
    fireEvent.click(within(error).getByRole('button', { name: 'Fechar aviso' }));
    await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="error"]')).toBeNull());
  });
});

describe('ciclo de vida das operações', () => {
  const toasts = () => [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')];
  function Operation({ run }: { run: (toast: ReturnType<typeof useToast>) => void }) {
    const toast = useToast();
    return <Button onClick={() => run(toast)}>Executar</Button>;
  }

  it('o aviso de processando é substituído pelo resultado no mesmo lugar, sem acumular', async () => {
    let finish!: (value: number) => void;
    render(
      <FeedbackProvider>
        <Operation
          run={(toast) =>
            void toast.promise(
              new Promise<number>((r) => {
                finish = r;
              }),
              {
                loading: 'Atualizando 50 processos…',
                success: (n) => `${n} processos atualizados com sucesso`,
              },
            )
          }
        />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0].dataset.type).toBe('loading');
    expect(toasts()[0].textContent).toContain('Atualizando 50 processos…');
    // Sem fechar sozinho nem botão de fechar enquanto a operação não termina.
    expect(within(toasts()[0]).queryByRole('button', { name: 'Fechar aviso' })).toBeNull();
    await act(async () => finish(50));
    await waitFor(() => expect(toasts()[0].dataset.type).toBe('success'));
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].textContent).toContain('50 processos atualizados com sucesso');
  });

  it('o resultado com botão direto nas opções ainda substitui o processando e mostra a descrição', async () => {
    const open = vi.fn();
    render(
      <FeedbackProvider>
        <Operation
          run={(toast) => {
            const id = toast.loading('Enviando para assinatura…');
            toast.warning('O envelope ficou como rascunho.', {
              id,
              description: 'Falta o e-mail de um signatário.',
              label: 'Abrir rascunho',
              onClick: open,
            });
          }}
        />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    await waitFor(() => expect(toasts()[0]?.dataset.type).toBe('warning'));
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0].textContent).toContain('Falta o e-mail de um signatário.');
    fireEvent.click(within(toasts()[0]).getByRole('button', { name: 'Abrir rascunho' }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('falha vira erro com "Tentar novamente"; resultado parcial vira atenção', async () => {
    const retry = vi.fn();
    render(
      <FeedbackProvider errorMessage={() => 'Sem conexão com o servidor.'}>
        <Operation
          run={(toast) => {
            void toast
              .promise(Promise.reject(new TypeError('Failed to fetch')), {
                loading: 'Salvando…',
                success: 'Salvo',
                retry,
              })
              .catch(() => undefined);
            void toast.promise(Promise.resolve({ done: 35, failed: 15 }), {
              loading: 'Excluindo…',
              success: (r) => ({
                tone: 'warning',
                message: `${r.done} de 50 excluídos. ${r.failed} falharam.`,
              }),
            });
          }}
        />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-type="error"]')).not.toBeNull(),
    );
    const error = document.querySelector<HTMLElement>('[data-sonner-toast][data-type="error"]')!;
    expect(error.textContent).toContain('Sem conexão com o servidor.');
    fireEvent.click(within(error).getByRole('button', { name: 'Tentar novamente' }));
    expect(retry).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast][data-type="warning"]')?.textContent).toContain(
        '35 de 50 excluídos',
      ),
    );
    expect(toasts()).toHaveLength(2);
  });

  it('operação cancelada apenas fecha o aviso de processando', async () => {
    render(
      <FeedbackProvider>
        <Operation
          run={(toast) =>
            void toast
              .promise(Promise.reject(new DOMException('cancelada', 'AbortError')), {
                loading: 'Realizando busca…',
                success: 'ok',
              })
              .catch(() => undefined)
          }
        />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(document.querySelector('[data-sonner-toast][data-type="error"]')).toBeNull();
    expect(document.querySelector('[data-sonner-toast][data-type="success"]')).toBeNull();
  });

  it('operações simultâneas têm avisos independentes', async () => {
    render(
      <FeedbackProvider>
        <Operation
          run={(toast) => {
            const a = toast.loading('Enviando documento…');
            const b = toast.loading('Sincronizando agenda…');
            toast.success('Documento enviado', { id: a });
            expect(b).not.toBe(a);
          }}
        />
      </FeedbackProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    await waitFor(() => expect(toasts()).toHaveLength(2));
    expect(
      toasts()
        .map((t) => t.dataset.type)
        .sort(),
    ).toEqual(['loading', 'success']);
  });
});

describe('tema das notificações', () => {
  it('segue a classe do documento, e não a preferência de cor do sistema operacional', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      render(
        <FeedbackProvider>
          <Notifications />
        </FeedbackProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'success' }));
      await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).not.toBeNull());
      expect(document.querySelector('[data-sonner-toaster]')!.getAttribute('data-sonner-theme')).toBe(
        'light',
      );
      // As opções passadas pelo FeedbackProvider não descartam as classes do preset.
      expect(document.querySelector('[data-sonner-toast]')!.classList.contains('cn-toast')).toBe(true);
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('tooltip shadcn', () => {
  it('abre com teclado, preserva descrições externas e fecha com Escape', () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <span id="hint">Descrição externa</span>
        <IconButton label="Editar" aria-describedby="hint" />
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Editar' });
    expect(button.hasAttribute('title')).toBe(false);
    act(() => button.focus());
    act(() => vi.advanceTimersByTime(0));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Editar');
    const descriptions = button.getAttribute('aria-describedby')!.split(' ');
    expect(descriptions[0]).toBe('hint');
    expect(document.getElementById(descriptions[1])?.textContent).toContain('Editar');
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBe('hint');
  });

  it('abre pelo ponteiro e fecha quando o controle é acionado', () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <Button title="Ajuda">Campo</Button>
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Campo' });
    fireEvent.pointerMove(button, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.pointerDown(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('o Tooltip compartilhado abre do lado pedido (à direita no menu recuado) e descreve o alvo pelo teclado', () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <Tooltip side="right" content="Cadastre sua OAB para trazermos os processos em que você atua">
          <button type="button">Cadastre sua OAB</button>
        </Tooltip>
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Cadastre sua OAB' });
    act(() => button.focus());
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Cadastre sua OAB para trazermos os processos em que você atua',
    );
    expect(document.querySelector('[data-slot="tooltip-content"]')?.getAttribute('data-side')).toBe('right');
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Cadastre sua OAB para trazermos',
    );
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('remove o balão quando a navegação desmonta o controle', async () => {
    vi.useFakeTimers();
    function View() {
      const [shown, setShown] = useState(true);
      return (
        <FeedbackProvider>
          {shown && <Button title="Ajuda">Campo</Button>}
          <Button onClick={() => setShown(false)}>Navegar</Button>
        </FeedbackProvider>
      );
    }
    render(<View />);
    act(() => screen.getByRole('button', { name: 'Campo' }).focus());
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Navegar' }));
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
