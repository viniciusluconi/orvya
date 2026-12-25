import type { ElementType, Key } from 'react';
import * as runtime from 'react/jsx-runtime';
import { dressed } from './dressed';

/**
 * O `react/jsx-runtime` das telas no Android (metro.config.js faz a troca): cada elemento passa por `dressed`, que põe o
 * componente pintado no lugar do original. O iPhone continua com o do React.
 */
export const Fragment = runtime.Fragment;
export const jsx = (type: ElementType, props: object, key?: Key) =>
  runtime.jsx(dressed(type, props), props, key);
export const jsxs = (type: ElementType, props: object, key?: Key) =>
  runtime.jsxs(dressed(type, props), props, key);
