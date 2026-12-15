import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COPY_DONE_MS, CopyButton, copyText, FeedbackProvider } from '@orvya/ui';

// Cópia para a área de transferência: a função única (`copyText`, antes em `lib/clipboard`) e o botão único
// (`CopyButton`), usados no aplicativo, no Super Admin e no portal.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const stubClipboard = (writeText = vi.fn().mockResolvedValue(undefined)) => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
};

describe('copyText', () => {
  it('só confirma a cópia depois que o navegador a aceita', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const toast = { success: vi.fn(), error: vi.fn() };
    expect(await copyText('conteúdo', toast, 'Link copiado.')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('conteúdo');
    expect(toast.success).toHaveBeenCalledWith('Link copiado.', { id: undefined });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('conclui o aviso "processando" que buscou o texto', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const toast = { success: vi.fn(), error: vi.fn() };
    await copyText('https://exemplo/feed.ics', toast, 'Link da agenda copiado.', 'ical');
    expect(toast.success).toHaveBeenCalledWith('Link da agenda copiado.', { id: 'ical' });
  });

  it.each([false, true])(
    'oferece alternativa manual se o clipboard estiver indisponível ou negado (%s)',
    async (missing) => {
      vi.stubGlobal(
        'navigator',
        missing
          ? {}
          : { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Permission denied')) } },
      );
      const toast = { success: vi.fn(), error: vi.fn() };
      expect(await copyText('conteúdo', toast)).toBe(false);
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('copie manualmente'), {
        id: undefined,
      });
    },
  );
});

describe('CopyButton', () => {
  it('só ícone: o rótulo é o nome acessível; copia, mostra ✓ e o aviso, e volta ao ícone de copiar', async () => {
    const writeText = stubClipboard();
    render(
      <FeedbackProvider>
        <CopyButton
          iconOnly
          text="0000.1111"
          label="Copiar linha digitável"
          message="Linha digitável copiada."
        />
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Copiar linha digitável' });
    expect(button.getAttribute('aria-label')).toBe('Copiar linha digitável');
    expect(button.querySelector('[data-symbol="copy"]')).toBeTruthy();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0000.1111'));
    await waitFor(() => expect(button.querySelector('[data-symbol="copy-check"]')).toBeTruthy());
    expect(button.hasAttribute('data-copied')).toBe(true);
    expect(await screen.findByText('Linha digitável copiada.')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(COPY_DONE_MS + 10);
    });
    expect(button.querySelector('[data-symbol="copy"]')).toBeTruthy();
    expect(button.hasAttribute('data-copied')).toBe(false);
  });

  it('com texto: botão "Copiar" com contorno por padrão e aviso "Copiado." sem mensagem própria', async () => {
    stubClipboard();
    render(
      <FeedbackProvider>
        <CopyButton text="https://orvya.net/webhook" />
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Copiar' });
    expect(button.getAttribute('data-variant')).toBe('outline');
    fireEvent.click(button);
    expect(await screen.findByText('Copiado.')).toBeTruthy();
  });

  it('falha do navegador: aviso com a alternativa manual e sem ✓', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('Permission denied')));
    render(
      <FeedbackProvider>
        <CopyButton text="segredo" label="Copiar token" />
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Copiar token' });
    fireEvent.click(button);
    expect(
      await screen.findByText('Não foi possível copiar. Selecione o texto e copie manualmente.'),
    ).toBeTruthy();
    expect(button.querySelector('[data-symbol="check"]')).toBeNull();
  });

  it('sem texto não aparece; com `disabled` explícito fica visível e desabilitado (o valor ainda vai carregar)', () => {
    const { rerender } = render(
      <FeedbackProvider>
        <CopyButton text={null} label="Copiar link" />
      </FeedbackProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Copiar link' })).toBeNull();
    rerender(
      <FeedbackProvider>
        <CopyButton text="" disabled={false} label="Copiar link" variant="default" block />
      </FeedbackProvider>,
    );
    const button = screen.getByRole('button', { name: 'Copiar link' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('data-variant')).toBe('default');
    expect(button.className).toContain('w-full');
  });
});
