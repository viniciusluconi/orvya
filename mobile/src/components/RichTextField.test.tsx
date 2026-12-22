import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { RichTextField, type RichTextFieldProps } from './RichTextField';

const onChange = jest.fn();
let setValue: (html: string) => void;

/** Tela que guarda o valor, como um formulário. */
function Form({ initial, ...props }: { initial: string } & Partial<RichTextFieldProps>) {
  const [value, set] = useState(initial);
  useEffect(() => {
    setValue = set;
  }, []);
  return (
    <RichTextField
      label="Registro"
      {...props}
      value={value}
      onChange={(html) => {
        onChange(html);
        set(html);
      }}
    />
  );
}

const input = () => screen.getByLabelText('Registro');
const type = (text: string) => fireEvent.changeText(input(), text);
const answer = async (label: string) => {
  const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2];
  await act(async () => buttons?.find((button) => button.text === label)?.onPress?.());
};

beforeEach(() => {
  onChange.mockClear();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

const FORMATTED = '<h2>Resumo</h2><p style="text-align:center">Texto <a href="https://a.b">site</a></p>';

test.each([
  '',
  '<p>a</p><p></p><p>b<br />c</p>',
  '<div>antigo</div>solto <b>x</b>',
  '<ul><li>a</li></ul>',
  FORMATTED,
])('abrir, focar e sair sem digitar não altera %j', async (html) => {
  await render(<Form initial={html} />);
  const field = screen.queryByLabelText('Registro');
  if (field) {
    await fireEvent(field, 'focus');
    await fireEvent(field, 'blur');
  }
  expect(onChange).not.toHaveBeenCalled();
});

test('o texto digitado sai em HTML', async () => {
  await render(<Form initial="" />);
  expect(input()).toHaveProp('placeholder', 'Digite seu texto aqui');
  await type('Reunião <1>\n- ligar');
  expect(onChange).toHaveBeenLastCalledWith('<p>Reunião &lt;1&gt;</p><ul><li><p>ligar</p></li></ul>');
  expect(input()).toHaveDisplayValue('Reunião <1>\n- ligar');
  await type('');
  expect(onChange).toHaveBeenLastCalledWith('');
});

test('desfazer o que digitou devolve o HTML original, mesmo o que o app escreveria de outro jeito', async () => {
  const html = '<div>antigo</div>solto <b>x</b>';
  await render(<Form initial={html} />);
  await type('antigo\nsolto xy');
  expect(onChange).toHaveBeenLastCalledWith('<p>antigo</p><p>solto <strong>x</strong>y</p>');
  await type('antigo\nsolto x');
  expect(onChange).toHaveBeenLastCalledWith(html);
});

test('mantém o negrito e avisa que ele continua', async () => {
  await render(<Form initial="<p>O <strong>prazo</strong> vence</p>" />);
  expect(screen.getByText(/negrito, o itálico e o sublinhado do texto são mantidos/)).toBeTruthy();
  await type('O prazo vence hoje');
  expect(onChange).toHaveBeenLastCalledWith('<p>O <strong>prazo</strong> vence hoje</p>');
});

test('formatação especial só abre para edição depois do aviso', async () => {
  await render(<Form initial={FORMATTED} />);
  expect(screen.queryByLabelText('Registro')).toBeNull();
  expect(screen.getByRole('header', { name: 'Resumo' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Editar como texto simples' }));
  expect(Alert.alert).toHaveBeenCalledWith(
    'Editar como texto simples?',
    expect.stringContaining('será perdida'),
    expect.anything(),
    expect.anything(),
  );
  await answer('Cancelar');
  expect(screen.queryByLabelText('Registro')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Editar como texto simples' }));
  await answer('Editar');
  expect(input()).toHaveDisplayValue('Resumo\nTexto site');
  expect(onChange).not.toHaveBeenCalled();

  await type('Resumo\nTexto site novo');
  expect(onChange).toHaveBeenLastCalledWith('<p>Resumo</p><p>Texto site novo</p>');
  expect(input()).toHaveDisplayValue('Resumo\nTexto site novo');
});

test('um valor novo de fora troca o texto', async () => {
  await render(<Form initial="<p>a</p>" />);
  await type('ab');
  await act(async () => setValue('<p>outro</p>'));
  expect(input()).toHaveDisplayValue('outro');
  await act(async () => setValue(FORMATTED));
  expect(screen.queryByLabelText('Registro')).toBeNull();
  await act(async () => setValue(''));
  expect(input()).toHaveDisplayValue('');
});

test('desabilitado mostra o conteúdo, sem edição', async () => {
  await render(<Form initial={FORMATTED} disabled />);
  expect(screen.getByText('Resumo')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

test('mostra o erro no lugar da dica', async () => {
  await render(<Form initial="" error="Obrigatório" />);
  expect(screen.getByText('Obrigatório')).toBeTruthy();
  expect(screen.queryByText(/Para fazer uma lista/)).toBeNull();
});
