// O que o avatar do Captain mostra, como no Copilot do Chatwoot (`components-next/copilot/Copilot.vue`).
//
// Durante a volta: a consulta em curso decide entre procurar e trabalhar, uma consulta que falhou mostra o erro, e sem
// consulta nenhuma ele pensa. Terminada a volta, o Captain fica contente por um momento — ou com cara de erro, se a
// resposta falhou. Fora disso, ele digita junto com quem escreve, e dorme depois de um tempo parado.

import { useEffect, useRef, useState } from 'react';
import type { CaptainState } from '@/modules/captain/icons';

/** Depois deste tempo parado, o Captain dorme. Qualquer atividade o acorda. */
const SLEEP_AFTER = 2 * 60 * 1000;

const HAPPY_DURATION = 2_500;

const ERROR_DURATION = 4_000;

/** Consulta cujo nome começa com um destes é busca: o Captain procura em vez de trabalhar. */
const SEARCH_PREFIXES = ['buscar', 'listar', 'panorama', 'ver_'];

export interface CaptainTurn {
  /** O Captain está respondendo agora. */
  working: boolean;
  /** A consulta em curso, quando há uma. */
  step: { name: string; failed: boolean } | null;
  /** Há texto escrito no composer. */
  typing: boolean;
  /** Como a última volta terminou, ou `null` enquanto ela corre. */
  finished: 'ok' | 'failed' | null;
}

const duringTurn = (turn: CaptainTurn): CaptainState | null => {
  if (!turn.working) return null;
  if (turn.step === null) return 'thinking';
  if (turn.step.failed) return 'error';
  return SEARCH_PREFIXES.some((prefix) => turn.step?.name.startsWith(prefix)) ? 'searching' : 'working';
};

/**
 * O estado do avatar e a frase que acompanha o avatar acima do composer. `poke` acorda o Captain: as telas chamam no
 * foco do composer e no clique no avatar.
 */
export function useCaptainAvatarState(turn: CaptainTurn): {
  state: CaptainState;
  poke: () => void;
} {
  const active = duringTurn(turn);
  const [reaction, setReaction] = useState<CaptainState | null>(null);
  const [sleeping, setSleeping] = useState(false);
  const previous = useRef<CaptainState | null>(active);

  // A volta que acabou de terminar deixa o Captain contente, ou com cara de erro.
  useEffect(() => {
    const was = previous.current;
    previous.current = active;
    if (active !== null || was === null || turn.finished === null) return;
    const face: CaptainState = turn.finished === 'failed' ? 'error' : 'happy';
    setReaction(face);
    const timer = setTimeout(() => setReaction(null), face === 'error' ? ERROR_DURATION : HAPPY_DURATION);
    return () => clearTimeout(timer);
  }, [active, turn.finished]);

  const awake: CaptainState = active ?? reaction ?? (turn.typing ? 'typing' : 'idle');

  // Só adormece parado: qualquer outro estado mantém o Captain acordado. Depois de um `poke`, a contagem recomeça.
  useEffect(() => {
    if (awake !== 'idle') {
      setSleeping(false);
      return;
    }
    if (sleeping) return;
    const timer = setTimeout(() => setSleeping(true), SLEEP_AFTER);
    return () => clearTimeout(timer);
  }, [awake, sleeping]);

  return {
    state: sleeping ? 'sleeping' : awake,
    poke: () => setSleeping(false),
  };
}
