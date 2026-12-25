import type { ElementType } from 'react';
import * as runtime from 'react/jsx-dev-runtime';
import { dressed } from './dressed';

/** O mesmo que `jsxRuntime.ts`, para o app em desenvolvimento. */
const develop = runtime as unknown as {
  Fragment: unknown;
  jsxDEV: (type: ElementType, props: object, ...rest: unknown[]) => unknown;
};
export const Fragment = develop.Fragment;
export const jsxDEV = (type: ElementType, props: object, ...rest: unknown[]) =>
  develop.jsxDEV(dressed(type, props), props, ...rest);
