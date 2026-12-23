import { reactive, watch } from './reactive';
import { IDLE_MINUTES, KEEP_MINUTES } from './protocol';
import { SCHEMES } from './themes';

/** As escolhas de quem usa a CLI, guardadas só neste navegador, sem nada do que se digita. */
export interface Preferences {
  // Aparência
  scheme: string;
  font: 'roboto' | 'system' | 'other';
  fontName: string;
  size: number;
  line: number;
  cursor: 'block' | 'bar' | 'underline';
  blink: boolean;
  contrast: '1' | '4.5' | '7';
  // Comportamento
  scrollback: number;
  folder: 'root' | 'same';
  copyOnSelect: boolean;
  windowsKeys: boolean;
  rightClick: 'menu' | 'paste';
  warnPaste: boolean;
  /** O nome mudou quando passou a nascer ligada: o `clipboard: false` já guardado era só o padrão antigo. */
  programsCopy: boolean;
  bell: 'visual' | 'sound' | 'off';
  notify: boolean;
  marks: boolean;
  images: boolean;
  optionMeta: boolean;
  reader: boolean;
  gpu: boolean;
  // Tela e segurança
  fullscreen: boolean;
  leave: boolean;
  idle: number;
  keep: number;
  panel: number;
  /** Atalhos trocados pela pessoa, pelo nome da ação; vazio: sem atalho. */
  keys: Record<string, string>;
}

export const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const isWindows = typeof navigator !== 'undefined' && /Win/.test(navigator.platform || navigator.userAgent);
export const isTouch = (): boolean => window.matchMedia('(pointer: coarse)').matches;

export const SIZES = { least: 8, most: 32, usual: 14 };
export const LINES = [1, 1.15, 1.3, 1.5];
export const SCROLLBACK = [1000, 5000, 10_000, 50_000];

const DEFAULTS: Preferences = {
  scheme: 'orvya',
  font: 'roboto',
  fontName: '',
  size: SIZES.usual,
  line: 1.15,
  cursor: 'block',
  blink: true,
  contrast: '4.5',
  scrollback: 10_000,
  folder: 'root',
  copyOnSelect: false,
  // Como no Terminal do Windows: Ctrl+C copia quando há texto selecionado, e Ctrl+V cola.
  windowsKeys: isWindows,
  rightClick: 'menu',
  warnPaste: true,
  // O Claude Code, o vim e o tmux capturam o mouse e copiam por aqui: desligada, a cópia deles se perde.
  programsCopy: true,
  bell: 'visual',
  notify: false,
  marks: true,
  images: false,
  optionMeta: false,
  reader: false,
  gpu: true,
  fullscreen: true,
  leave: true,
  idle: 30,
  keep: 480,
  panel: 380,
  keys: {},
};

const STORE = 'orvya.cli';

/** O que se aceita do armazenamento: o que veio estragado, ou de uma versão antiga, volta ao padrão. */
const ACCEPTED: Partial<Record<keyof Preferences, (value: never) => boolean>> = {
  scheme: (v: string) => SCHEMES.some((s) => s.key === v),
  font: (v: string) => ['roboto', 'system', 'other'].includes(v),
  fontName: (v: string) => v.length <= 80,
  size: (v: number) => v >= SIZES.least && v <= SIZES.most,
  line: (v: number) => LINES.includes(v),
  cursor: (v: string) => ['block', 'bar', 'underline'].includes(v),
  contrast: (v: string) => ['1', '4.5', '7'].includes(v),
  scrollback: (v: number) => SCROLLBACK.includes(v),
  folder: (v: string) => ['root', 'same'].includes(v),
  rightClick: (v: string) => ['menu', 'paste'].includes(v),
  bell: (v: string) => ['visual', 'sound', 'off'].includes(v),
  idle: (v: number) => IDLE_MINUTES.includes(v),
  keep: (v: number) => KEEP_MINUTES.includes(v),
  panel: (v: number) => v >= 280 && v <= 720,
  keys: (v: Record<string, unknown>) => v !== null && Object.values(v).every((k) => typeof k === 'string'),
};

function saved(): Partial<Preferences> {
  try {
    const data = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(
      (Object.keys(DEFAULTS) as (keyof Preferences)[])
        .filter(
          (key) => typeof data[key] === typeof DEFAULTS[key] && (ACCEPTED[key]?.(data[key] as never) ?? true),
        )
        .map((key) => [key, data[key]]),
    );
  } catch {
    return {}; // sem armazenamento, as escolhas valem só nesta página
  }
}

export const preferences = reactive<Preferences>({ ...DEFAULTS, ...saved() });

watch(preferences, () => {
  try {
    localStorage.setItem(STORE, JSON.stringify(preferences));
  } catch {
    // idem
  }
});

export function resetPreferences(): void {
  Object.assign(preferences, DEFAULTS, { keys: {} });
}

export function fontOf(p: Preferences): string {
  if (p.font === 'system')
    return 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace';
  const name = p.fontName.replace(/["\\;{}]/g, '').trim();
  return p.font === 'other' && name ? `"${name}", "Roboto Mono", monospace` : '"Roboto Mono", monospace';
}
