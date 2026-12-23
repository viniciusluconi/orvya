export const canFullscreen = (): boolean => typeof document.documentElement.requestFullscreen === 'function';

/**
 * Entra em tela cheia. O navegador só deixa a partir de um gesto: o Enter ou o clique de agora ainda vale por alguns segundos; se
 * já não valer, entra na próxima tecla ou no próximo clique, enquanto a CLI estiver aberta (`wanted`).
 */
export async function enterFullscreen(wanted: () => boolean): Promise<void> {
  if (!canFullscreen() || document.fullscreenElement) return;
  const go = () => document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  try {
    await go();
  } catch {
    const again = () => {
      window.removeEventListener('pointerdown', again, true);
      window.removeEventListener('keydown', again, true);
      if (wanted() && !document.fullscreenElement) go().catch(() => undefined);
    };
    window.addEventListener('pointerdown', again, true);
    window.addEventListener('keydown', again, true);
  }
}

export async function leaveFullscreen(): Promise<void> {
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
}
