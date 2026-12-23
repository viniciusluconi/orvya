import type { MenuAction } from './dialogs';

// Prévia no navegador, só para desenvolvimento: o React Native não desenha alertas nem menus fora do aparelho. O app
// publicado usa dialogs.ts.

export type { MenuAction };

function open(label: string, lines: (string | undefined)[], buttons: { label: string; run: () => void }[]) {
  const layer = document.createElement('div');
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-label', label);
  layer.style.cssText =
    'position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.4);font:16px Inter-Regular,sans-serif';
  const box = document.createElement('div');
  box.style.cssText =
    'width:100%;max-width:480px;padding:16px;background:white;border-radius:16px 16px 0 0;display:grid;gap:8px';
  for (const line of lines.filter(Boolean)) {
    const text = document.createElement('p');
    text.textContent = line ?? '';
    text.style.margin = '0';
    box.append(text);
  }
  for (const button of buttons) {
    const element = document.createElement('button');
    element.textContent = button.label;
    element.style.cssText = 'min-height:44px;border:0;border-radius:12px;font:inherit';
    element.onclick = () => {
      layer.remove();
      button.run();
    };
    box.append(element);
  }
  layer.append(box);
  document.body.append(layer);
}

export function confirm({
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
}: {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) =>
    open(
      title,
      [title, message],
      [
        { label: confirmLabel, run: () => resolve(true) },
        { label: cancelLabel, run: () => resolve(false) },
      ],
    ),
  );
}

export function inform({ title, message }: { title: string; message?: string }) {
  open(title, [title, message], [{ label: 'Entendi', run: () => undefined }]);
}

export function showMenu(actions: MenuAction[], options: { title?: string; message?: string } = {}) {
  const visible = actions.filter((action) => !action.hidden && !action.disabled);
  if (!visible.length) return;
  open(
    options.title ?? 'Menu',
    [options.title, options.message],
    [
      ...visible.map((action) => ({ label: action.label, run: action.onPress })),
      { label: 'Cancelar', run: () => undefined },
    ],
  );
}

export const confirmDiscard = () =>
  confirm({
    title: 'Descartar alterações?',
    message: 'Há alterações não salvas. Descartá-las encerra esta edição.',
    confirmLabel: 'Descartar alterações',
    cancelLabel: 'Continuar editando',
  });
