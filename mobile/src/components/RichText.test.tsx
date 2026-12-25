/* eslint-disable no-restricted-syntax -- as cores aqui são dados dos textos lidos, não do visual do app */
import { Alert, Linking, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { colors, fonts, shadesOf } from '@/theme';
import { RichTextView } from './RichText';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

afterEach(() => jest.clearAllMocks());

test('desenha parágrafos com 12 entre eles e ignora os vazios', async () => {
  await render(<RichTextView html="<p>a</p><p></p><p>b</p><p><br></p>" />);
  expect(screen.getByText('a')).toHaveStyle({ fontSize: 15, lineHeight: 20, color: colors.text });
  const [first, second, blank] = screen.root!.children as (typeof screen.root)[];
  expect(first).not.toHaveStyle({ marginTop: 12 });
  expect(second).toHaveStyle({ marginTop: 12 });
  expect(second).toHaveTextContent('b');
  expect(blank).toHaveTextContent('', { exact: true });
  expect(screen.root!.children).toHaveLength(3);
});

test('aplica negrito, itálico, sublinhado, riscado, cores, código e marca-texto', async () => {
  await render(
    <RichTextView
      html={
        '<p><b>negrito</b><i>itálico</i><b><i>ambos</i></b><u><s>riscado</s></u>' +
        '<span style="color:#ff0000">cor</span><code>código</code><mark>marca</mark>' +
        '<mark style="background-color:#00ff00">verde</mark></p>'
      }
    />,
  );
  expect(screen.getByText('negrito')).toHaveStyle(fonts.semibold);
  expect(screen.getByText('itálico')).toHaveStyle({ ...fonts.regular, fontStyle: 'italic' });
  expect(screen.getByText('ambos')).toHaveStyle({ ...fonts.semibold, fontStyle: 'italic' });
  expect(screen.getByText('riscado')).toHaveStyle({ textDecorationLine: 'underline line-through' });
  // No escuro, a mesma cor clareia até ser lida.
  expect(shadesOf(StyleSheet.flatten(screen.getByText('cor').props.style).color)).toEqual({
    light: '#ff0000',
    dark: '#ff6666',
  });
  expect(screen.getByText('código')).toHaveStyle({ backgroundColor: colors.neutral, fontSize: 13 });
  expect(screen.getByText('marca')).toHaveStyle({ backgroundColor: colors.warningSoft });
  expect(screen.getByText('verde')).toHaveStyle({ backgroundColor: '#00ff00' });
  expect(shadesOf(StyleSheet.flatten(screen.getByText('verde').props.style).color).dark).toBe('#333333');
});

test('títulos, alinhamento, citação e listas', async () => {
  await render(
    <RichTextView
      html={
        '<h2 style="text-align:center">Título</h2><blockquote><p>citação</p></blockquote>' +
        '<ul><li><p>item</p><ol><li><p>dentro</p></li><li><p>outro</p></li></ol></li></ul>'
      }
    />,
  );
  expect(screen.getByRole('header', { name: 'Título' })).toHaveStyle({ fontSize: 20, textAlign: 'center' });
  expect(screen.getByText('Título')).toHaveStyle({
    ...fonts.semibold,
    fontSize: 20,
    lineHeight: 26,
  });
  expect(screen.getByText('citação')).toHaveStyle({ fontStyle: 'italic', color: colors.muted });
  expect(screen.getByText('•')).toBeTruthy();
  expect(screen.getByText('1.')).toBeTruthy();
  expect(screen.getByText('2.')).toBeTruthy();
  expect(screen.getByText('outro')).toBeTruthy();
});

test('tabela larga rola para o lado e a estreita ocupa a largura', async () => {
  const table = (cells: number) =>
    `<table><tr>${'<th>x</th>'.repeat(cells)}</tr><tr><td colspan="${cells}">fim</td></tr></table>`;
  await render(<RichTextView html={table(3)} />);
  expect(screen.getAllByText('x')).toHaveLength(3);
  expect(screen.getAllByText('x')[0]).toHaveStyle(fonts.semibold);
  expect(JSON.stringify(screen.toJSON())).not.toContain('ScrollView');
  await screen.rerender(<RichTextView html={table(5)} />);
  expect(JSON.stringify(screen.toJSON())).toContain('ScrollView');
});

test('links abrem no navegador do app; e-mail e telefone, no aplicativo do aparelho', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(
    <RichTextView html='<p><a href="https://a.com.br">site</a> <a href="mailto:a@b.com">e-mail</a> <a href="javascript:x">nada</a></p>' />,
  );
  expect(screen.getAllByRole('link')).toHaveLength(2);
  await fireEvent.press(screen.getByText('site'));
  expect(openBrowserAsync).toHaveBeenCalledWith('https://a.com.br', expect.anything());
  await fireEvent.press(screen.getByText('e-mail'));
  expect(openURL).toHaveBeenCalledWith('mailto:a@b.com');
});

test('avisa quando o aparelho não abre o endereço', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('sem telefone'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await render(<RichTextView html='<a href="tel:+551130000000">ligar</a>' />);
  await fireEvent.press(screen.getByText('ligar'));
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Não foi possível abrir o link', '+551130000000'));
});

test('o endereço de um registro do Orvya abre a tela do app, e não o navegador', async () => {
  const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
  await render(<RichTextView html='<a href="https://app.orvya.net/app/matters/p1">processo</a>' />);
  await fireEvent.press(screen.getByText('processo'));
  expect(navigate).toHaveBeenCalledWith('/processos/p1');
  expect(openBrowserAsync).not.toHaveBeenCalled();
});

test('onLinkPress substitui a abertura', async () => {
  const onLinkPress = jest.fn();
  await render(<RichTextView html='<a href="https://a.com.br">site</a>' onLinkPress={onLinkPress} />);
  await fireEvent.press(screen.getByText('site'));
  expect(onLinkPress).toHaveBeenCalledWith('https://a.com.br');
  expect(openBrowserAsync).not.toHaveBeenCalled();
});

test('com numberOfLines, tudo vira um texto só, que o iOS corta', async () => {
  await render(
    <RichTextView
      html="<h1>Título</h1><p>a<br>b</p><ol><li><p>c</p></li></ol><table><tr><td>d</td><td>e</td></tr></table>"
      numberOfLines={2}
      selectable
    />,
  );
  const text = screen.root!.children[0] as typeof screen.root;
  expect(text!.props).toMatchObject({ numberOfLines: 2, selectable: true });
  expect(text).toHaveTextContent('Título\na\nb\n1. c\nd  e', { normalizer: (value) => value });
});

test.each(['', null, undefined, '<p></p>', '<script>x</script>'])('%j não desenha nada', async (html) => {
  await render(<RichTextView html={html} />);
  expect(screen.toJSON()).toBeNull();
});
