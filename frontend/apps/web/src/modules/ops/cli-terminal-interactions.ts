import type { Terminal } from '@xterm/xterm';

type SelectionTerminal = Pick<Terminal, 'getSelection' | 'element'>;
type KeyEvent = Pick<KeyboardEvent, 'type' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat' | 'preventDefault' | 'stopPropagation'>;

export function getCliTerminalSelection(term: SelectionTerminal): string {
  const text = term.getSelection();
  if (text) return text;
  // A camada de acessibilidade também permite selecionar texto pelo navegador.
  const selection = window.getSelection();
  if (selection && term.element?.contains(selection.anchorNode) && term.element.contains(selection.focusNode)) {
    // O textarea interno pode reter o último texto copiado mesmo sem seleção visível.
    // O Range contém apenas o texto efetivamente selecionado no DOM.
    return selection.rangeCount ? selection.getRangeAt(0).toString() : '';
  }
  return '';
}

export function handleCliTerminalKey(event: KeyEvent, term: SelectionTerminal, copy: (text: string) => void): boolean {
  if (event.type !== 'keydown' || !(event.ctrlKey || event.metaKey) || event.altKey) return true;
  if (event.key.toLowerCase() === 'c') {
    const text = getCliTerminalSelection(term);
    if (!text) return true; // Sem seleção, Ctrl+C continua interrompendo o comando.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) copy(text);
    return false;
  }
  if (event.key.toLowerCase() === 'v') {
    // Preserva o paste nativo, inclusive de imagens, sem enviar um byte de controle.
    event.stopPropagation();
    return false;
  }
  return true;
}

export function openCliTerminalLink(event: MouseEvent, uri: string) {
  let url: URL;
  try { url = new URL(uri); } catch { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  event.preventDefault();
  window.open(url.href, '_blank', 'noopener,noreferrer');
}
