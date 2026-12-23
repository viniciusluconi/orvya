import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput, View } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { KeyboardScroll, MainAction, roomFor } from './KeyboardScroll';
import { Text } from './Text';

// Medidas de um iPhone de 874 pontos de altura, com o teclado e a barra de senhas a partir de 538.
const KEYBOARD_TOP = 538;
const visible = { top: 62, bottom: KEYBOARD_TOP };
const PASSWORD = { top: 442, bottom: 486 };
const EMAIL = { top: 350, bottom: 394 };
const ENTER = { top: 546, bottom: 594 };
/** Onde fica o fim do botão depois de a tela rolar: a linha em uso para a `room` pontos do teclado. */
const buttonAfter = (field: typeof EMAIL, room: number) =>
  ENTER.bottom - (field.bottom - (KEYBOARD_TOP - room));

describe('espaço entre o campo e o teclado', () => {
  test.each([
    ['a senha', PASSWORD],
    ['o e-mail, mais acima', EMAIL],
  ])('com %s em uso, o botão inteiro fica acima do teclado', (_, field) => {
    expect(buttonAfter(field, roomFor(field, ENTER, visible, 28))).toBeLessThan(KEYBOARD_TOP);
  });

  test('num campo de várias linhas, conta da primeira, que é onde se começa a escrever', () => {
    const area = { top: 400, bottom: 500 };
    expect(roomFor(area, ENTER, visible, 28)).toBe(594 - 444 + 24);
  });

  test('quando os dois não cabem, o campo e o nome dele ficam à vista', () => {
    const low = { top: 20, bottom: 200 };
    const room = roomFor({ top: 100, bottom: 144 }, { top: 400, bottom: 448 }, low, 28);
    // O nome do campo encosta no alto da área livre.
    expect(low.bottom - room - 44 - 28).toBe(low.top);
  });

  test('um botão acima do campo não muda nada', () => {
    expect(roomFor(ENTER, EMAIL, visible, 28)).toBe(24);
  });
});

describe('tela', () => {
  const heights = { height: 874, width: 402, scale: 3, fontScale: 1 };
  let button = ENTER;
  let focused: typeof EMAIL | null = null;

  beforeEach(() => {
    button = ENTER;
    focused = null;
    jest.spyOn(jest.requireActual('react-native'), 'useWindowDimensions').mockReturnValue(heights);
    jest
      .spyOn(TextInput.State, 'currentlyFocusedInput')
      .mockImplementation(() => (focused ? { getBoundingClientRect: () => focused } : null) as never);
    Object.assign(View.prototype, { getBoundingClientRect: () => button });
    jest.mocked(KeyboardController.state).mockReturnValue({ height: 874 - KEYBOARD_TOP } as never);
  });
  afterEach(() => {
    delete (View.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
    jest.restoreAllMocks();
  });

  const room = () => screen.getByTestId('tela').props.bottomOffset as number;
  /** O teclado abre, ou o campo em uso muda com ele aberto. */
  const use = (field: typeof EMAIL) =>
    act(async () => {
      focused = field;
      jest
        .mocked(KeyboardEvents.addListener)
        .mock.calls.filter(([event]) => event === 'keyboardWillShow')
        .forEach(([, listener]) => listener({} as never));
    });

  test('acompanha o campo em uso e o que empurra o botão', async () => {
    await render(
      <KeyboardScroll testID="tela">
        <MainAction>
          <Text>Entrar</Text>
        </MainAction>
      </KeyboardScroll>,
    );
    expect(room()).toBe(24);
    await use(EMAIL);
    expect(room()).toBe(594 - 394 + 24);
    await use(PASSWORD);
    expect(room()).toBe(594 - 486 + 24);
    // A recusa da senha aparece embaixo do campo, e o botão desce.
    button = { top: 568, bottom: 616 };
    await fireEvent(screen.getByText('Entrar').parent!, 'layout');
    expect(room()).toBe(616 - 486 + 24);
  });

  test('sem botão marcado, fica só o respiro de sempre', async () => {
    await render(
      <KeyboardScroll testID="tela" bottomOffset={96}>
        <Text>Conteúdo</Text>
      </KeyboardScroll>,
    );
    await use(PASSWORD);
    expect(room()).toBe(96);
  });
});
