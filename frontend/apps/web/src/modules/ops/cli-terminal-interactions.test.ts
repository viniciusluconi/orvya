import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCliTerminalSelection, handleCliTerminalKey, openCliTerminalLink } from './cli-terminal-interactions';

afterEach(() => { vi.restoreAllMocks(); window.getSelection()?.removeAllRanges(); document.body.replaceChildren(); });

function key(options: KeyboardEventInit = {}, type = 'keydown') {
  return new KeyboardEvent(type, { key: 'c', ctrlKey: true, cancelable: true, ...options });
}

describe('atalhos do terminal CLI', () => {
  it.each([{ ctrlKey: true }, { ctrlKey: false, metaKey: true }])('copia seleção sem repassar interrupção ao shell (%o)', (options) => {
    const copy = vi.fn();
    const event = key(options);
    expect(handleCliTerminalKey(event, { element: undefined, getSelection: () => 'texto selecionado' }, copy)).toBe(false);
    expect(copy).toHaveBeenCalledExactlyOnceWith('texto selecionado');
    expect(event.defaultPrevented).toBe(true);
  });

  it('mantém Ctrl+C sem seleção e não intercepta outros atalhos', () => {
    const copy = vi.fn();
    for (const event of [key(), key({ altKey: true }), key({ key: 'a' }), key({}, 'keyup')]) {
      expect(handleCliTerminalKey(event, { element: undefined, getSelection: () => '' }, copy)).toBe(true);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(copy).not.toHaveBeenCalled();
  });

  it('copia também a seleção nativa da camada de acessibilidade, apenas dentro deste terminal', () => {
    const element = document.createElement('div');
    element.textContent = 'Saída selecionada';
    document.body.append(element);
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()!.addRange(range);
    const term = { element, getSelection: () => '' };
    const copy = vi.fn();
    expect(handleCliTerminalKey(key(), term, copy)).toBe(false);
    expect(copy).toHaveBeenCalledWith('Saída selecionada');
    expect(getCliTerminalSelection({ element: document.createElement('div'), getSelection: () => '' })).toBe('');
  });

  it('não envia Ctrl+V ao shell e deixa o navegador emitir paste', () => {
    const event = key({ key: 'v' });
    expect(handleCliTerminalKey(event, { element: undefined, getSelection: () => '' }, vi.fn())).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignora o texto retido pelo textarea interno depois de desfazer a seleção', () => {
    const element = document.createElement('div');
    const textarea = document.createElement('textarea');
    element.append(textarea);
    document.body.append(element);
    const range = document.createRange();
    range.selectNodeContents(textarea);
    vi.spyOn(window, 'getSelection').mockReturnValue({
      anchorNode: textarea, focusNode: textarea, rangeCount: 1,
      toString: () => 'última cópia', getRangeAt: () => range,
    } as unknown as Selection);
    const event = key();
    const copy = vi.fn();
    expect(handleCliTerminalKey(event, { element, getSelection: () => '' }, copy)).toBe(true);
    expect(copy).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

it.each(['http://localhost:3000/login?token=abc&state=xyz', 'https://example.com/path?q=a%20b#section'])('abre %s em nova aba', (uri) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  openCliTerminalLink(new MouseEvent('click'), uri);
  expect(open).toHaveBeenCalledExactlyOnceWith(uri, '_blank', 'noopener,noreferrer');
});

it.each(['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,test', 'não é URL'])('não abre protocolo ou endereço inválido: %s', (uri) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  openCliTerminalLink(new MouseEvent('click'), uri);
  expect(open).not.toHaveBeenCalled();
});
