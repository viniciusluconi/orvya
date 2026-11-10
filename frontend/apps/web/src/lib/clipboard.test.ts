import { afterEach, expect, it, vi } from 'vitest';
import { copyText } from './clipboard';

afterEach(() => vi.unstubAllGlobals());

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
      missing ? {} : { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Permission denied')) } },
    );
    const toast = { success: vi.fn(), error: vi.fn() };
    expect(await copyText('conteúdo', toast)).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('copie manualmente'), { id: undefined });
  },
);
