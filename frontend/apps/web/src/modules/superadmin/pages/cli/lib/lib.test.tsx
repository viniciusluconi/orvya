import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pastedOf } from './clipboard';
import { nextTick, observer, reactive, watch } from './reactive';
import { dateAndTime, matches, parentOf, pastedName, quoted, sizeOf } from './text';

afterEach(cleanup);

describe('estado da CLI no React', () => {
  it('a tela acompanha só o que leu, também em listas', async () => {
    const state = reactive({ list: [1], other: 0 });
    const drawn = vi.fn();
    const View = observer(function View() {
      drawn();
      return <p>{state.list.join(', ')}</p>;
    });
    render(<View />);
    await act(async () => void state.list.push(2));
    expect(screen.getByText('1, 2')).toBeTruthy();
    const before = drawn.mock.calls.length;
    await act(async () => void state.other++);
    expect(drawn.mock.calls.length).toBe(before);
  });

  it('o observador junta as mudanças seguidas e para quando mandado', async () => {
    const state = reactive({ n: 0 });
    const seen = vi.fn();
    const stop = watch(() => state.n, seen);
    state.n = 1;
    state.n = 2;
    await nextTick();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0].slice(0, 2)).toEqual([2, 0]);
    stop();
    state.n = 3;
    await nextTick();
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('textos da CLI', () => {
  it('protege o caminho para o shell e acha a pasta acima', () => {
    expect(quoted("/tmp/a b'c; rm")).toMatch(/^'.*'$/);
    expect(quoted("a'b")).not.toBe("'a'b'");
    expect(parentOf('/var/log')).toBe('/var');
    expect(parentOf('/var')).toBe('/');
  });
  it('data e hora de Brasília, tamanhos e busca sem acento', () => {
    expect(dateAndTime(Date.UTC(2026, 11, 23, 3, 5) / 1000)).toBe('23/12/2026 às 00:05');
    expect(sizeOf(2048)).toMatch(/2.*KB|2.*KiB/i);
    expect(matches('Situação do serviço', 'situacao')).toBe(true);
  });
});

describe('colar na CLI', () => {
  const image = new File(['x'], 'image.png', { type: 'image/png' });
  const data = (text: string, ...files: File[]) =>
    ({ getData: () => text, files }) as unknown as DataTransfer;

  it('a imagem copiada vai como arquivo, e o texto como texto', () => {
    expect(pastedOf(data('', image))).toEqual({ text: '', files: [image] });
    expect(pastedOf(data('ls -la'))).toEqual({ text: 'ls -la', files: [] });
  });
  it('o texto do Word ganha da imagem dele, e o arquivo ganha do próprio nome', () => {
    expect(pastedOf(data('um parágrafo', image)).files).toEqual([]);
    expect(pastedOf(data('image.png', image))).toEqual({ text: '', files: [image] });
  });
  it('o nome no servidor não precisa de aspas', () => {
    const name = pastedName('Captura de tela às 10.30 (2).png', 'ab12');
    expect(name).toBe('colado-ab12-Captura-de-tela-as-10.30-2-.png');
    expect(quoted(name)).toBe(name);
  });
});
