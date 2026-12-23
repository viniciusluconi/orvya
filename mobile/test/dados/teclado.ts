import type { Component, ReactElement } from 'react';
import { Dimensions, TextInput, View } from 'react-native';
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller';
import { act, screen } from '../telas';

type Node = ReturnType<typeof screen.getByLabelText>;

/**
 * Abre um teclado de mentira por cima do botão `title`, com o campo em uso logo acima dele, e diz se a tela guarda espaço
 * para os dois aparecerem. As medidas são as de um iPhone de 874 pontos de altura.
 */
export async function keyboardKeeps(title: string): Promise<boolean> {
  const [field, button, keyboard] = [{ top: 442, bottom: 486 }, { top: 546, bottom: 594 }, 538];
  const far = { top: 0, bottom: 0 };
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
    getBoundingClientRect: () => field,
  } as never);
  jest
    .mocked(KeyboardController.state)
    .mockReturnValue({ height: Dimensions.get('window').height - keyboard } as never);
  const view = View.prototype as { getBoundingClientRect?: unknown };
  view.getBoundingClientRect = function (this: Component<{ children?: ReactElement<{ title?: string }> }>) {
    return this.props.children?.props?.title === title ? button : far;
  };
  await act(async () =>
    jest
      .mocked(KeyboardEvents.addListener)
      .mock.calls.filter(([event]) => event === 'keyboardWillShow')
      .forEach(([, listener]) => listener({} as never)),
  );
  delete view.getBoundingClientRect;
  let node: Node | null = screen.getByLabelText(title);
  while (node && node.props.bottomOffset === undefined) node = node.parent;
  return !!node && button.bottom - field.bottom < (node.props.bottomOffset as number);
}
