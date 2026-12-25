import type { ReactNode } from 'react';

/**
 * O acompanhamento do teclado do app já alcança as folhas. Um segundo, dentro delas, calaria o primeiro ao sair: o teclado
 * passaria a cobrir a caixa de mensagem e o botão de salvar.
 */
export const ModalKeyboard = ({ children }: { children: ReactNode }) => children;
