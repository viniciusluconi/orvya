import { Platform } from 'react-native';
import type { Scheme } from '@/theme/themed';
import { pairOf } from '@/theme/themed';

/**
 * Troca as cores do tema pela versão de agora, dentro de um estilo ou de uma propriedade. Os estilos do app são criados uma
 * vez só, e por isso o resultado de cada objeto fica guardado por tema. O que não tem cor volta como veio: o React Native
 * compara por identidade, e um objeto novo à toa redesenharia a tela.
 */
const known: Record<Scheme, WeakMap<object, unknown>> = { light: new WeakMap(), dark: new WeakMap() };

export function paint<T>(value: T, scheme: Scheme): T {
  if (typeof value === 'string') return (pairOf(value)?.[scheme] ?? value) as T;
  if (!isPlain(value)) return value;
  const cache = known[scheme];
  const done = cache.get(value);
  if (done !== undefined) return done as T;
  const next = Array.isArray(value) ? paintList(value, scheme) : paintObject(value, scheme);
  cache.set(value, next);
  return next as T;
}

function paintList(list: unknown[], scheme: Scheme): unknown[] {
  let changed = false;
  const next = list.map((item) => {
    const painted = paint(item, scheme);
    if (painted !== item) changed = true;
    return painted;
  });
  return changed ? next : list;
}

function paintObject(source: object, scheme: Scheme): object {
  let next: Record<string, unknown> | null = null;
  for (const [key, item] of Object.entries(source)) {
    const painted = paint(item, scheme);
    if (painted === item) continue;
    next ??= { ...source };
    next[key] = painted;
  }
  return withoutShadows(next ?? source);
}

/** Antes do Android 9 não há a sombra do estilo: vale a do sistema, sem a qual um botão branco some no branco. */
const OLD = Number(Platform.Version) < 28;
function withoutShadows(style: object): object {
  if (!OLD || !('boxShadow' in style)) return style;
  const { boxShadow: _shadow, ...rest } = style;
  return { ...rest, elevation: 2 };
}

/** Listas e objetos comuns. Um estilo animado, um valor nativo e um elemento do React passam intactos. */
function isPlain(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return true;
  return (
    Object.getPrototypeOf(value) === Object.prototype && !('viewDescriptors' in value) && !('$$typeof' in value)
  );
}

/** Propriedades que levam cor ou estilo nos componentes das bibliotecas. */
const PAINTED = /[sS]tyle$|[cC]olors?$|^android_ripple$/;
const keys = new Map<string, boolean>();
const isPainted = (key: string) => {
  let answer = keys.get(key);
  if (answer === undefined) keys.set(key, (answer = PAINTED.test(key)));
  return answer;
};

type Props = Record<string, unknown>;

/** As propriedades de um componente nas cores do tema de agora. Um estilo em função é pintado a cada resposta. */
export function paintProps<P extends object>(props: P, scheme: Scheme): P {
  let next: Props | null = null;
  for (const key in props) {
    if (!isPainted(key)) continue;
    const value = (props as Props)[key];
    const painted =
      typeof value === 'function'
        ? (...args: unknown[]) => paint((value as (...args: unknown[]) => unknown)(...args), scheme)
        : paint(value, scheme);
    if (painted === value) continue;
    next ??= { ...props } as Props;
    next[key] = painted;
  }
  return (next as P | null) ?? props;
}
