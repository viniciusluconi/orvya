import { Terminal, type ILink, type ILinkProvider } from '@xterm/xterm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createCliTerminalLinkProvider } from './cli-terminal-links';

const terminals: Terminal[] = [];
// Estes testes usam o buffer real do xterm, sem abrir seu renderer no jsdom.
const canvas = vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null));
afterAll(() => canvas.mockRestore());
afterEach(() => { for (const term of terminals.splice(0)) term.dispose(); });

function terminal(cols = 80) {
  const term = new Terminal({ cols, rows: 24, scrollback: 1000 });
  terminals.push(term);
  const handlers = { activate: vi.fn(), hover: vi.fn(), leave: vi.fn() };
  return { term, handlers, provider: createCliTerminalLinkProvider(term, handlers) };
}

const write = (term: Terminal, text: string) => new Promise<void>((resolve) => term.write(text, resolve));
function linksAt(provider: ILinkProvider, y: number) {
  let links: ILink[] = [];
  provider.provideLinks(y, (value) => { links = value ?? []; });
  return links;
}

const uri = 'https://example.com/oauth/authorize?redirect_uri=https%3A%2F%2Fexample.com%2Fcallback'
  + '&scope=profile+inference&code_challenge=' + '0123456789abcdef'.repeat(12) + '&state=complete#finish';

describe('links do terminal em várias linhas', () => {
  it.each(['auto', 'crlf', 'reserved-column'] as const)('reúne a URL inteira em todas as linhas (%s)', async (wrap) => {
    const { term, provider, handlers } = terminal();
    const width = wrap === 'reserved-column' ? term.cols - 1 : term.cols;
    const lines = uri.match(new RegExp(`.{1,${width}}`, 'g'))!;
    await write(term, '\x1b[4m' + (wrap === 'auto' ? uri : lines.join('\r\n')) + '\x1b[0m\r\n\r\nHold Shift while selecting.');
    for (let y = 1; y <= lines.length; y++) {
      const links = linksAt(provider, y);
      expect(links).toHaveLength(1);
      expect(links[0].text).toBe(uri);
      expect(links[0].range).toEqual({ start: { x: 1, y: 1 }, end: { x: lines.at(-1)!.length, y: lines.length } });
      links[0].activate(new MouseEvent('click'), links[0].text);
      expect(handlers.activate).toHaveBeenLastCalledWith(expect.any(MouseEvent), uri);
    }
    expect(linksAt(provider, lines.length + 2)).toEqual([]);
  });

  it('mantém URLs com mais de 2048 caracteres completas, inclusive no scrollback', async () => {
    const { term, provider } = terminal();
    const long = uri + '&state=' + 'z'.repeat(5000);
    await write(term, 'log\r\n'.repeat(30) + long + '\r\n');
    const endY = 31 + Math.floor((long.length - 1) / term.cols);
    for (const y of [31, 50, endY]) expect(linksAt(provider, y)[0]?.text).toBe(long);
    expect(linksAt(provider, endY)[0].range.start).toEqual({ x: 1, y: 31 });
  });

  it('mapeia corretamente células largas e caracteres combinados antes do link', async () => {
    const { term, provider } = terminal(40);
    await write(term, '界e\u0301 ' + uri);
    expect(linksAt(provider, 1)[0].text).toBe(uri);
    expect(linksAt(provider, 1)[0].range.start).toEqual({ x: 5, y: 1 });
    expect(linksAt(provider, 2)[0].range).toEqual(linksAt(provider, 1)[0].range);
  });

  it('não acrescenta outro link nem instruções após uma URL que termina na borda', async () => {
    const { term, provider } = terminal(40);
    const exact = 'https://example.com/?state='.padEnd(80, 'a');
    await write(term, exact + '\r\nhttps://other.example/login\r\nHold Shift while selecting.');
    expect(linksAt(provider, 1)[0].text).toBe(exact);
    expect(linksAt(provider, 2)[0].text).toBe(exact);
    expect(linksAt(provider, 3)).toEqual([]); // URL independente fica com o addon padrão.
    expect(linksAt(provider, 4)).toEqual([]);
  });

  it('preserva espaços reais na borda e não junta linhas curtas ou vazias', async () => {
    const { term, provider } = terminal(40);
    await write(term, 'https://example.com/'.padEnd(40, ' ') + 'independent-text\r\n'
      + 'https://example.com/short\r\ncontinuation\r\n\r\nhttps://example.com/last');
    for (let y = 1; y <= 6; y++) expect(linksAt(provider, y)).toEqual([]);
  });

  it('recalcula as posições depois de redimensionar e descarta links apagados', async () => {
    const { term, provider } = terminal();
    await write(term, uri + '\r\n');
    term.resize(40, 24);
    const endY = Math.ceil(uri.length / 40);
    expect(linksAt(provider, endY)[0].text).toBe(uri);
    expect(linksAt(provider, endY)[0].range.end).toEqual({ x: (uri.length - 1) % 40 + 1, y: endY });
    await write(term, '\x1b[2J\x1b[HTexto sem link');
    expect(linksAt(provider, 1)).toEqual([]);
    expect(linksAt(provider, endY)).toEqual([]);
  });
});
