// O rosto animado do Captain: o pacote oficial `@chatwoot/captain-avatar` (MIT, sem dependências), o mesmo que o
// Copilot do Chatwoot usa — uma cabeça em 3D com rosto de LEDs que mostra o que o Captain está fazendo. São ~75 kB de
// WebGL, então o pacote é baixado só quando o avatar vai aparecer de fato; onde não há WebGL2, a tela fica com a marca
// parada e nada é baixado.

import { useEffect, useRef, useState } from 'react';
import type { CaptainAvatar as Handle } from '@chatwoot/captain-avatar';
import { cn } from '@orvya/ui/lib/utils';
import { CaptainMark, type CaptainState } from './icons';

/**
 * O avatar só desenha com WebGL2 em hardware de verdade. Conferir antes evita baixar o pacote onde ele não teria como
 * aparecer. É a mesma checagem do Chatwoot (`copilot/avatarSupport.js`).
 */
let supported: boolean | null = null;

export function supportsCaptainAvatar(): boolean {
  if (supported !== null) return supported;
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    supported = !!gl;
  } catch {
    supported = false;
  }
  return supported;
}

/**
 * Avatar animado do Captain. `state` diz o que ele está fazendo; `paused` segura a pose parada (para quem prefere
 * menos movimento). Um clique faz o Captain pular, o que avisa pelo `onPoke`. Se o navegador não der conta, avisa pelo
 * `onUnsupported` e quem usa troca pela marca parada.
 */
export function CaptainAvatar({
  size,
  state = 'idle',
  label,
  entrance = false,
  paused = false,
  className,
  onUnsupported,
  onPoke,
}: {
  size: number;
  state?: CaptainState;
  label: string;
  entrance?: boolean;
  paused?: boolean;
  className?: string;
  onUnsupported?: () => void;
  onPoke?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const avatar = useRef<Handle | null>(null);
  // Os retornos de chamada ficam numa referência: trocar de função não recria o avatar (o que reiniciaria a animação).
  const events = useRef({ onUnsupported, onPoke });
  events.current = { onUnsupported, onPoke };
  // O estado atual, para o avatar já nascer na pose certa quando o pacote termina de chegar.
  const stateRef = useRef(state);
  stateRef.current = state;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const el = host.current;
    if (el === null) return;
    let live = true;
    let handle: Handle | null = null;
    const stops: (() => void)[] = [];
    void (async () => {
      const mod = await import('@chatwoot/captain-avatar');
      // O efeito pode ter sido desfeito enquanto o pacote chegava.
      if (!live) return;
      handle = mod.createCaptainAvatar(el, {
        states: [mod.thinking, mod.searching, mod.working, mod.typing, mod.happy, mod.error, mod.sleeping],
        size,
        entrance,
        label,
      });
      avatar.current = handle;
      stops.push(handle.on('unsupported', () => events.current.onUnsupported?.()));
      stops.push(handle.on('poke', () => events.current.onPoke?.()));
      if (!handle.supported) events.current.onUnsupported?.();
      // O estado pode ter mudado enquanto o pacote chegava.
      handle.update({ state: stateRef.current, paused: pausedRef.current });
    })();
    return () => {
      live = false;
      stops.forEach((stop) => stop());
      handle?.destroy();
      avatar.current = null;
    };
    // `size`, `entrance` e `label` entram na criação; `state` e `paused` vão pelo `update` abaixo, para que trocar de
    // estado não recrie o avatar nem reinicie a animação.
  }, [size, entrance, label]);

  useEffect(() => {
    avatar.current?.update({ state, paused });
  }, [state, paused]);

  return <div ref={host} className={className} />;
}

/** Marca ou avatar, conforme o navegador: é o que as telas usam para não repetir a escolha. */
export function CaptainFace({
  size,
  state = 'idle',
  label,
  entrance = false,
  paused = false,
  className,
  onPoke,
}: {
  size: number;
  state?: CaptainState;
  label: string;
  entrance?: boolean;
  paused?: boolean;
  className?: string;
  onPoke?: () => void;
}) {
  const [canRender, setCanRender] = useState(() => supportsCaptainAvatar());
  if (!canRender) {
    // A marca parada no lugar do rosto: menor que o canvas, porque o avatar desenha a cabeça com folga em volta.
    return <CaptainMark size={Math.round(size * 0.6)} className={cn('captain-mark', className)} />;
  }
  return (
    <CaptainAvatar
      size={size}
      state={state}
      label={label}
      entrance={entrance}
      paused={paused}
      className={className}
      onPoke={onPoke}
      onUnsupported={() => setCanRender(false)}
    />
  );
}
