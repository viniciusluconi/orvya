import { isMac, isTouch, preferences } from './preferences';

/** Os atalhos da CLI: as teclas de cada ação, as do Mac e as que a pessoa trocou. */
const KEYS: Record<string, { keys: string[]; mac?: string[] }> = {
  'tab.new': { keys: ['Ctrl+Shift+T', 'Ctrl+Shift+Enter'], mac: ['Meta+T'] },
  'tab.next': { keys: ['Ctrl+Shift+Right', 'Ctrl+PageDown'] },
  'tab.previous': { keys: ['Ctrl+Shift+Left', 'Ctrl+PageUp'] },
  'pane.close': { keys: ['Ctrl+Shift+W', 'Ctrl+Shift+Backspace'], mac: ['Meta+W'] },
  'pane.right': { keys: ['Ctrl+Shift+E'], mac: ['Meta+D'] },
  'pane.down': { keys: ['Ctrl+Shift+O'], mac: ['Shift+Meta+D'] },
  'pane.zoom': { keys: ['Ctrl+Shift+X'] },
  'pane.together': { keys: ['Ctrl+Shift+G'] },
  'text.copy': { keys: ['Ctrl+Shift+C'] },
  'text.paste': { keys: ['Ctrl+Shift+V'] },
  'text.all': { keys: ['Ctrl+Shift+A'] },
  'text.search': { keys: ['Ctrl+Shift+F'], mac: ['Meta+F'] },
  'text.clear': { keys: ['Ctrl+Shift+K'], mac: ['Meta+K'] },
  'scroll.top': { keys: ['Ctrl+Shift+Home'] },
  'scroll.bottom': { keys: ['Ctrl+Shift+End'] },
  'command.previous': { keys: ['Ctrl+Shift+Up'] },
  'command.next': { keys: ['Ctrl+Shift+Down'] },
  'panel.files': { keys: ['Ctrl+Shift+B'] },
  'panel.commands': { keys: ['Ctrl+Shift+S'] },
  'panel.history': { keys: ['Ctrl+Shift+H'] },
  'view.bigger': { keys: ['Ctrl++'], mac: ['Meta++'] },
  'view.smaller': { keys: ['Ctrl+-'], mac: ['Meta+-'] },
  'view.usual': { keys: ['Ctrl+0'], mac: ['Meta+0'] },
  'view.fullscreen': { keys: ['F11'] },
  'app.palette': { keys: ['Ctrl+Shift+P'], mac: ['Shift+Meta+P'] },
  'app.preferences': { keys: ['Ctrl+,'], mac: ['Meta+,'] },
  'app.bar': { keys: ['Ctrl+F6'] },
  'app.lock': { keys: ['Ctrl+Shift+L'] },
};

const NAMES: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ' ': 'Space',
  Escape: 'Esc',
};
const MODIFIERS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'Dead'];

/** A combinação apertada, como `Ctrl+Shift+T`; null quando são só as teclas que se somam às outras. */
export function pressed(e: KeyboardEvent): string | null {
  if (MODIFIERS.includes(e.key) || e.isComposing) return null;
  let key = NAMES[e.key] ?? e.key;
  // Letras e números pela tecla: com Alt ou Shift, o caractere muda de um teclado para o outro.
  if (/^(Digit|Numpad)\d$/.test(e.code) && (e.ctrlKey || e.altKey || e.metaKey)) key = e.code.slice(-1);
  else if (/^[a-z]$/i.test(key)) key = key.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.ctrlKey || e.metaKey)) key = e.code.slice(-1);
  if (key === '=' || key === '+') key = '+';
  if (key === '_') key = '-';
  const shift = e.shiftKey && !['+', '-'].includes(key);
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', e.metaKey && 'Meta', key]
    .filter(Boolean)
    .join('+');
}

/** As teclas em vigor de uma ação: as que a pessoa escolheu ou as de sempre. */
export function keysOf(action: string): string[] {
  const own = preferences.keys[action];
  if (own !== undefined) return own ? [own] : [];
  return [...((isMac && KEYS[action]?.mac) || []), ...(KEYS[action]?.keys ?? [])];
}

/** A ação de uma combinação de teclas. */
export function actionOf(combination: string, actions: Iterable<string>): string | null {
  for (const action of actions) if (keysOf(action).includes(combination)) return action;
  return null;
}

/** Serve como atalho: com Ctrl, Alt ou ⌘, ou uma tecla de função. Sem isso, seria uma letra que falta no terminal. */
export const usable = (combination: string): boolean =>
  /^(Ctrl|Alt|Meta)\+|\+Meta\+|^F\d{1,2}$/.test(combination) ||
  /^Shift\+(F\d{1,2}|Meta\+.)/.test(combination);

const SYMBOLS: Record<string, string> = {
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Space: 'Espaço',
};
const MAC: Record<string, string> = {
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Meta: '⌘',
  Enter: '↩',
  Backspace: '⌫',
};

/** Como a pessoa lê: `Ctrl+Shift+T` ou, no Mac, `⌃⇧T`. */
export function written(combination: string): string {
  const parts = combination
    .split(/\+(?=.)/)
    .map((part) => SYMBOLS[part] ?? (isMac ? (MAC[part] ?? part) : part === 'Meta' ? 'Win' : part));
  return parts.join(isMac ? '' : '+');
}

export const shortcutOf = (action: string): string => {
  const [first] = keysOf(action);
  return first ? written(first) : '';
};

/** O atalho ao lado da ação, nos menus; na tela de toque, sem teclado, nada. */
export const hintOf = (action: string): string => (isTouch() ? '' : shortcutOf(action));
