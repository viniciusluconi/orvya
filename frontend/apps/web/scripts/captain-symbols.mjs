// Uso: node apps/web/scripts/captain-symbols.mjs (na pasta frontend, com acesso à internet)
// Gera src/modules/captain/chat/symbols.ts: os desenhos do Material Symbols Rounded no peso 600 (sem preenchimento,
// grau 0, tamanho óptico 24; `nome:fill`, preenchido) que o chat do Captain usa no lugar dos do catálogo do app (Lucide). Os SVGs oficiais vêm de
// fonts.gstatic.com/s/i/short-term/release/materialsymbolsrounded/<nome>/wght600/24px.svg (Apache License 2.0).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Nome no catálogo do app (packages/ui/src/icon-paths.ts) -> nome no Material Symbols. Só os ícones que aparecem no chat
// do Captain e nos componentes que ele abre (menus, modais, cartões); os demais seguem o desenho do catálogo.
const SYMBOLS = {
  analytics: 'bar_chart',
  'angle-down': 'keyboard_arrow_down',
  'angle-left': 'chevron_left',
  'angle-right': 'chevron_right',
  'angle-up': 'keyboard_arrow_up',
  'arrow-down': 'arrow_downward',
  'arrow-left': 'arrow_back',
  'arrow-right': 'arrow_forward',
  'arrow-up': 'arrow_upward',
  bolt: 'bolt',
  'book-open': 'menu_book',
  bullhorn: 'campaign',
  calculator: 'calculate',
  calendar: 'calendar_today',
  'calendar-alt': 'calendar_month',
  'calendar-check': 'event_available',
  'calendar-plus': 'calendar_add_on',
  check: 'check',
  'check-circle': 'check_circle',
  'check-double': 'done_all',
  'check-square': 'check_box',
  circle: 'circle',
  'clipboard-list': 'assignment',
  clock: 'schedule',
  cog: 'settings',
  'comment-dot': 'chat_bubble',
  copy: 'content_copy',
  'dollar-sign': 'attach_money',
  download: 'download',
  edit: 'edit',
  'ellipsis-h': 'more_horiz',
  'ellipsis-v': 'more_vert',
  envelope: 'mail',
  'exclamation-circle': 'error',
  'exclamation-triangle': 'warning',
  'external-link': 'open_in_new',
  'file-alt': 'description',
  'file-image': 'image',
  'file-pdf': 'picture_as_pdf',
  'file-signature': 'contract_edit',
  'file-word': 'article',
  folder: 'folder',
  gavel: 'gavel',
  'hand-holding-usd': 'payments',
  history: 'history',
  info: 'info',
  'info-circle': 'info',
  'layer-group': 'layers',
  lightbulb: 'lightbulb',
  link: 'link',
  list: 'list',
  'paper-plane': 'send',
  paperclip: 'attach_file',
  pause: 'pause:fill',
  'pen-to-square': 'edit_square',
  pin: 'push_pin',
  plus: 'add',
  'question-circle': 'help',
  search: 'search',
  sparkles: 'auto_awesome',
  'spinner-third': 'progress_activity',
  // Parar: o quadrado cheio, como nos players.
  square: 'stop:fill',
  star: 'star',
  'stop-circle': 'stop_circle',
  stopwatch: 'timer',
  'sync-alt': 'refresh',
  table: 'table',
  tasks: 'checklist',
  th: 'grid_view',
  'thumbs-down': 'thumb_down',
  'thumbs-up': 'thumb_up',
  times: 'close',
  'times-circle': 'cancel',
  'trash-alt': 'delete',
  user: 'person',
  'user-plus': 'person_add',
  'user-sound': 'record_voice_over',
  users: 'group',
  wrench: 'build',
};

const out = fileURLToPath(new URL('../src/modules/captain/chat/symbols.ts', import.meta.url));
const entries = [];
for (const [name, spec] of Object.entries(SYMBOLS)) {
  // `nome:fill`: a variante preenchida.
  const [symbol, fill] = spec.split(':');
  const url = `https://fonts.gstatic.com/s/i/short-term/release/materialsymbolsrounded/${symbol}/wght600${fill ? 'fill1' : ''}/24px.svg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${symbol}: HTTP ${res.status}`);
  const svg = await res.text();
  const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
  if (!paths.length || !svg.includes('viewBox="0 -960 960 960"'))
    throw new Error(`${symbol}: SVG inesperado`);
  const key = /^[a-z]+$/.test(name) ? name : `'${name}'`;
  entries.push(`  ${key}: '${paths.join(' ')}',`);
}

writeFileSync(
  out,
  `// Gerado por apps/web/scripts/captain-symbols.mjs.
/*! Material Symbols Rounded (Google), peso 600 - https://fonts.google.com/icons - License: Apache 2.0 */
import type { IconName } from '@orvya/ui/icons';

/**
 * Desenhos do chat do Captain (Material Symbols Rounded, peso 600), na grade de 960 com a origem em y = -960. A moldura
 * recorta 40 unidades de cada lado, como o \`1 1 22 22\` dos desenhos do catálogo, para os dois terem o mesmo tamanho.
 */
export const CAPTAIN_SYMBOL_VIEWBOX = '40 -920 880 880';

export const CAPTAIN_SYMBOLS: Partial<Record<IconName, string>> = {
${entries.join('\n')}
};
`,
);
console.log(`${entries.length} desenhos em ${out}`);
