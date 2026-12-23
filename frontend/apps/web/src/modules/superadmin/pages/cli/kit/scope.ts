let root: HTMLElement | null = null;

/**
 * Onde abrem as janelas, os menus, os avisos e as dicas da CLI: um elemento no fim da página, com o desenho dela
 * (styles/kit.css vale só dentro de `.ods-scope`), por cima do Console Admin.
 */
export function scopeRoot(): HTMLElement {
  if (!root?.isConnected) {
    root = document.createElement('div');
    root.className = 'ods-scope ods-scope--over';
    document.body.append(root);
  }
  return root;
}

/** Junta as classes que valem. */
export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(' ');
