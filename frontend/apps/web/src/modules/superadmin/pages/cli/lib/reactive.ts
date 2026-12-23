import { memo, useEffect, useRef, useSyncExternalStore, type FunctionComponent } from 'react';
import { flushSync } from 'react-dom';
import { ReactiveEffect, watch as observe, type WatchSource } from '@vue/reactivity';

/**
 * O estado da CLI é o mesmo do ODSign, de onde o módulo veio: objetos reativos do Vue (só o pacote da reatividade, sem os
 * componentes). Aqui fica a ponte com o React: `observer` desenha de novo o componente quando muda algo que ele leu, e `watch`
 * junta as mudanças do mesmo instante, como no Vue.
 */
export { computed, markRaw, reactive, ref, shallowReactive, shallowRef } from '@vue/reactivity';

const queue = new Set<() => void>();
let flushing = false;
function later(job: () => void): void {
  queue.add(job);
  if (flushing) return;
  flushing = true;
  queueMicrotask(() => {
    flushing = false;
    const jobs = [...queue];
    queue.clear();
    jobs.forEach((run) => run());
  });
}

/** Observa uma leitura; a resposta vem depois do que está acontecendo agora, uma vez só. Devolve como parar. */
export function watch<T>(
  source: WatchSource<T> | (T & object),
  changed: (value: T, before: T) => void,
  { immediate = false } = {},
): () => void {
  const handle = observe(source as WatchSource<T>, changed as (value: T, before: T | undefined) => void, {
    immediate,
    scheduler: (job, first) => (first ? job() : later(job)),
  });
  return () => handle.stop();
}

/** Depois que a tela mostrar o que mudou. */
export function nextTick(run: () => void = () => undefined): Promise<void> {
  return Promise.resolve().then(() => {
    flushSync(() => undefined);
    run();
  });
}

/** O que um componente leu na última vez em que foi desenhado. */
class Reading {
  private version = 0;
  private tell: (() => void) | null = null;
  private effect: ReactiveEffect | null = null;

  draw<T>(render: () => T): T {
    let result!: T;
    this.effect ??= new ReactiveEffect(() => undefined);
    this.effect.fn = () => (result = render());
    this.effect.scheduler = this.changed;
    this.effect.run();
    return result;
  }
  private readonly changed = () => {
    this.version++;
    this.tell?.();
  };
  readonly subscribe = (tell: () => void) => {
    this.tell = tell;
    // Solto e ligado de novo (o StrictMode faz isso de propósito): o que ele lia deixou de ser acompanhado.
    if (!this.effect) this.version++;
    return () => {
      this.tell = null;
      this.effect?.stop();
      this.effect = null;
    };
  };
  readonly current = () => this.version;
}

/** Componente que acompanha o estado reativo que lê. */
export function observer<P extends object>(component: FunctionComponent<P>) {
  function Observed(props: P) {
    const held = useRef<Reading | null>(null);
    const reading = (held.current ??= new Reading());
    useSyncExternalStore(reading.subscribe, reading.current);
    return reading.draw(() => component(props));
  }
  Observed.displayName = component.displayName ?? component.name;
  return memo(Observed) as unknown as FunctionComponent<P>;
}

/** `watch` enquanto o componente está na tela; com `after`, só depois de ela mostrar o que mudou. */
export function useWatch<T>(
  source: () => T,
  changed: (value: T, before: T | undefined) => void,
  { immediate = false, after = false } = {},
): void {
  const latest = useRef({ source, changed });
  useEffect(() => {
    latest.current = { source, changed };
  });
  useEffect(
    () =>
      watch<T>(
        () => latest.current.source(),
        (value, before) =>
          after
            ? void nextTick(() => latest.current.changed(value, before))
            : latest.current.changed(value, before),
        { immediate },
      ),
    [immediate, after],
  );
}
