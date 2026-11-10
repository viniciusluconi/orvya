import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm';

type LinkHandlers = Pick<ILink, 'activate' | 'hover' | 'leave'>;
type LinkTerminal = Pick<Terminal, 'buffer' | 'cols'>;
type Row = { line: IBufferLine; y: number; text: string; columns: number };

// Os mesmos delimitadores de URL do addon-web-links, preservando query e fragmento.
const URL_PATTERN = /https?:[/]{2}[^\s"'!*(){}|\\\^<>`]*[^\s"':,.!?{}|\\\^~\[\]`()<>]/gi;
const MAX_WINDOW_LENGTH = 65_536;

function readRow(term: LinkTerminal, y: number): Row | undefined {
  const line = term.buffer.active.getLine(y - 1);
  if (!line) return;
  let columns = Math.min(line.length, term.cols);
  // Descarta só células vazias; espaços realmente impressos delimitam a URL.
  while (columns > 0 && !line.getCell(columns - 1)?.getChars()) columns--;
  if (columns) columns += (line.getCell(columns - 1)?.getWidth() ?? 1) - 1;
  return { line, y, columns, text: line.translateToString(false, 0, columns) };
}

function continues(previous: Row, next: Row, cols: number): boolean {
  if (next.line.isWrapped) return true;
  // CLIs também fazem o wrap com CRLF, às vezes reservando a última coluna.
  // Só junta tokens contíguos na borda, sem consumir instruções ou outro link.
  return previous.columns >= cols - 1
    && /[^\s]$/.test(previous.text)
    && /^[^\s"'<>`{}|\\]+$/.test(next.text)
    && !/^https?:\/\//i.test(next.text);
}

function positionAt(rows: Row[], offset: number, end: boolean) {
  for (const row of rows) {
    if (offset >= row.text.length) { offset -= row.text.length; continue; }
    for (let x = 0; x < row.columns; x++) {
      const cell = row.line.getCell(x)!;
      const width = cell.getWidth();
      if (!width) continue;
      const length = cell.getChars().length || 1;
      if (offset < length) return { x: x + (end ? width : 1), y: row.y };
      offset -= length;
    }
  }
}

/** Complementa o addon padrão com links que atravessam linhas físicas da CLI. */
export function createCliTerminalLinkProvider(term: LinkTerminal, handlers: LinkHandlers): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const current = readRow(term, y);
      if (!current) { callback(undefined); return; }
      const rows = [current];
      let length = current.text.length;
      let previous: Row | undefined;
      while ((previous = readRow(term, rows[0].y - 1)) && continues(previous, rows[0], term.cols)) {
        rows.unshift(previous);
        length += previous.text.length;
        if (length > MAX_WINDOW_LENGTH) { callback(undefined); return; }
      }
      let next: Row | undefined;
      while ((next = readRow(term, rows.at(-1)!.y + 1)) && continues(rows.at(-1)!, next, term.cols)) {
        rows.push(next);
        length += next.text.length;
        if (length > MAX_WINDOW_LENGTH) { callback(undefined); return; }
      }

      const links: ILink[] = [];
      const text = rows.map((row) => row.text).join('');
      for (const match of text.matchAll(URL_PATTERN)) {
        const uri = match[0];
        try { new URL(uri); } catch { continue; }
        const start = positionAt(rows, match.index!, false);
        const end = positionAt(rows, match.index! + uri.length - 1, true);
        if (!start || !end || start.y === end.y || y < start.y || y > end.y) continue;
        links.push({ text: uri, range: { start, end }, ...handlers });
      }
      callback(links);
    },
  };
}
