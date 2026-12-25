export interface SystemClock {
  value: Date;
  zone: string;
  onChoose: (value: Date) => void;
}

/** O relógio do sistema, no lugar da roda dentro da folha: só o Android tem um (systemClock.android.ts). */
export const openSystemClock = null as ((clock: SystemClock) => void) | null;
