// Gera src/icon-paths.ts com os desenhos dos ícones do app, só com os ícones em uso. O pacote não fica no repositório:
// o arquivo gerado é o próprio catálogo, e o script lê os SVGs da pasta extraída. Ele não executa nada do pacote: lê o
// texto de cada SVG, confere o formato e copia o desenho.
//
// Pacote: Fluent UI System Icons, da Microsoft (o pacote do Windows 11), em `@fluentui/svg-icons` 1.1.347, licença MIT
// (nota em packages/ui/icons-third-party-LICENSES.txt). No app, no Portal do Cliente e no Super Admin desde 26/11/2026
// (pedido do dono, no lugar do Font Awesome Pro). Cada ícone sai do desenho de 20 × 20: o estilo Regular em todo o app e
// o Filled no desenho cheio de `filled`, só nos ícones de FILLED (estado selecionado e status). Arquivos lidos:
// `<nome>_20_regular.svg` e `<nome>_20_filled.svg` da pasta icons/ do pacote (npm pack @fluentui/svg-icons@1.1.347).
// Os nomes do catálogo são os do app (o contrato das telas, também gravado no banco nos avisos globais) e cada um aponta
// para o ícone do Fluent em FLUENT, abaixo. Para incluir um ícone, acrescente a linha em FLUENT e rode o script com o
// nome.
//
//   node scripts/icons.mjs --fluent <pasta icons>                relê do pacote os ícones do catálogo
//   node scripts/icons.mjs [--fluent <pasta icons>] nome …        inclui ícones
//   node scripts/icons.mjs [--fluent <pasta icons>] --fill nome … inclui ícones também com o desenho cheio de `filled`
//   node scripts/icons.mjs --remove nome …                       tira ícones (sem precisar do pacote)
//   node scripts/icons.mjs --remove-fill nome …                  tira só o desenho cheio
// Sem a pasta, os ícones ficam com o desenho que já está no catálogo.
//
// Grade: a do próprio Fluent, 20 × 20 (viewBox "0 0 20 20"), sem mudar escala nem posição. Os ícones com mais de um
// <path> (todos de uma cor só) viram um desenho só, com os caminhos em sequência (cada um começando em M absoluto).
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GRID = 20;
const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../src/icon-paths.ts');
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FILE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const PATH_DATA = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9.,\-+eE\s]+$/;
const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
// O `m` do começo de um caminho vale como M (absoluto), com os pares seguintes em `l` relativo; ao juntar os caminhos ele
// precisa virar M, senão seria lido a partir do fim do caminho anterior.
const LEADING_MOVE = new RegExp(`^m\\s*(${NUMBER})[\\s,]*(${NUMBER})[\\s,]*`);
function absoluteStart(d) {
  const match = d.match(LEADING_MOVE);
  if (!match) return d;
  const rest = d.slice(match[0].length);
  return `M${match[1]} ${match[2]}${/^[+\-.\d]/.test(rest) ? `l${rest}` : rest}`;
}
const FLUENT_SVG = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="20" height="20" viewBox="0 0 20 20">((?:<path(?: fill="#[0-9a-fA-F]{6}")? d="[^"]+"\/>)+)<\/svg>\s*$/;
const FLUENT_PATH = /<path(?: fill="#[0-9a-fA-F]{6}")? d="([^"]+)"\/>/g;

// Ícones que ficam no Regular mesmo com `filled` (o X, o +, o check e as reticências): no Filled eles só engrossam.
const FILL_AS_REGULAR = new Set(['check', 'ellipsis-v', 'plus', 'times']);

// Nome do app → ícone do Fluent UI System Icons (o mesmo nome nos estilos Regular e Filled, em 20 × 20).
const FLUENT = {
  'address-book': 'book_contacts',
  'align-center': 'text_align_center',
  'align-justify': 'text_align_justify',
  'align-left': 'text_align_left',
  'align-right': 'text_align_right',
  analytics: 'data_bar_vertical',
  'angle-down': 'chevron_down',
  'angle-left': 'chevron_left',
  'angle-right': 'chevron_right',
  'angle-up': 'chevron_up',
  archive: 'archive',
  'arrow-down': 'arrow_down',
  'arrow-left': 'arrow_left',
  'arrow-right': 'arrow_right',
  'arrow-up': 'arrow_up',
  ban: 'prohibited',
  bars: 'navigation',
  bell: 'alert',
  'bell-slash': 'alert_off',
  binoculars: 'search_visual',
  bold: 'text_bold',
  bolt: 'flash',
  'book-open': 'book_open',
  box: 'box',
  'brackets-curly': 'braces',
  briefcase: 'briefcase',
  building: 'building',
  bullhorn: 'megaphone',
  'bullseye-pointer': 'target_arrow',
  calculator: 'calculator',
  calendar: 'calendar_ltr',
  'calendar-alt': 'calendar_month',
  'calendar-check': 'calendar_checkmark',
  'calendar-plus': 'calendar_add',
  camera: 'camera',
  'chart-area': 'data_area',
  'chart-bar': 'data_bar_vertical',
  'chart-line': 'data_line',
  check: 'checkmark',
  'check-circle': 'checkmark_circle',
  'check-double': 'checkmark_circle',
  'check-square': 'checkbox_checked',
  circle: 'circle',
  'circle-user': 'person_circle',
  'clipboard-list': 'clipboard_task_list_ltr',
  clock: 'clock',
  'cloud-download': 'cloud_arrow_down',
  'code-merge': 'merge',
  cog: 'settings',
  'comment-alt': 'chat',
  'comment-alt-lines': 'chat_multiple',
  'comment-dot': 'comment',
  'comment-lines': 'chat',
  'comment-plus': 'comment_add',
  comments: 'chat_multiple',
  compress: 'arrow_minimize',
  copy: 'copy',
  'credit-card': 'payment',
  database: 'database',
  desktop: 'desktop',
  'dollar-sign': 'currency_dollar_euro',
  download: 'arrow_download',
  'ellipsis-h': 'more_horizontal',
  'ellipsis-v': 'more_vertical',
  envelope: 'mail',
  'envelope-circle-check': 'mail_checkmark',
  'envelope-open': 'mail_read',
  exchange: 'arrow_swap',
  exclamation: 'important',
  'exclamation-circle': 'error_circle',
  'exclamation-triangle': 'warning',
  expand: 'arrow_maximize',
  'external-link': 'open',
  eye: 'eye',
  'eye-slash': 'eye_off',
  'file-alt': 'document_text',
  'file-check': 'document_checkmark',
  'file-edit': 'document_edit',
  'file-upload': 'document_arrow_up',
  filter: 'filter',
  flag: 'flag',
  folder: 'folder',
  'folder-open': 'folder_open',
  'funnel-x': 'filter_dismiss',
  gavel: 'gavel',
  globe: 'globe',
  'grip-vertical': 're_order_dots_vertical',
  'hand-holding-usd': 'money_hand',
  hdd: 'hard_drive',
  highlighter: 'highlight',
  history: 'history',
  'id-card': 'contact_card',
  inbox: 'mail_inbox',
  'info-circle': 'info',
  italic: 'text_italic',
  key: 'key',
  landmark: 'building_bank',
  language: 'local_language',
  'layer-group': 'layer',
  'life-ring': 'chat_help',
  lightbulb: 'lightbulb',
  link: 'link',
  'list-ol': 'text_number_list_ltr',
  'list-plus': 'task_list_add',
  'list-ul': 'text_bullet_list_ltr',
  lock: 'lock_closed',
  'map-marker-alt': 'location',
  memory: 'ram',
  microchip: 'developer_board',
  microphone: 'mic',
  minus: 'subtract',
  'minus-square': 'checkbox_indeterminate',
  'money-bill': 'money',
  'monitor-heart-rate': 'heart_pulse',
  moon: 'weather_moon',
  'network-wired': 'network_check',
  newspaper: 'news',
  outdent: 'text_indent_decrease_ltr',
  palette: 'color',
  'paper-plane': 'send',
  paperclip: 'attach',
  paste: 'clipboard_paste',
  pause: 'pause',
  'pen-fancy': 'pen',
  pencil: 'edit',
  phone: 'call',
  play: 'play',
  'play-circle': 'play_circle',
  plug: 'plug_connected',
  plugs: 'plug_disconnected',
  plus: 'add',
  'power-off': 'power',
  print: 'print',
  qrcode: 'qr_code',
  'question-circle': 'question_circle',
  receipt: 'receipt',
  'remove-format': 'text_clear_formatting',
  repeat: 'arrow_repeat_all',
  robot: 'bot',
  'rocket-launch': 'rocket',
  rss: 'rss',
  search: 'search',
  'search-minus': 'zoom_out',
  server: 'server',
  'share-alt': 'share',
  shield: 'shield',
  'shield-check': 'shield_checkmark',
  'sign-in': 'arrow_enter',
  'sign-out': 'sign_out',
  signature: 'signature',
  sitemap: 'organization',
  'sliders-h': 'options',
  smile: 'emoji',
  sms: 'chat_mail',
  sort: 'arrow_sort',
  'sort-alt': 'arrow_sort',
  sparkles: 'sparkle',
  'spinner-third': 'spinner_ios',
  square: 'square',
  star: 'star',
  'star-half-alt': 'star_half',
  stars: 'sparkle',
  'stop-circle': 'record_stop',
  stopwatch: 'timer',
  sun: 'weather_sunny',
  'sync-alt': 'arrow_sync',
  table: 'table',
  'tachometer-alt': 'gauge',
  tag: 'tag',
  tasks: 'task_list_ltr',
  terminal: 'window_console',
  th: 'grid',
  'th-large': 'grid',
  'thumbs-down': 'thumb_dislike',
  'thumbs-up': 'thumb_like',
  times: 'dismiss',
  'times-circle': 'dismiss_circle',
  'times-octagon': 'dismiss_square',
  'trash-alt': 'delete',
  'trend-up': 'arrow_trending',
  underline: 'text_underline',
  undo: 'arrow_undo',
  'undo-alt': 'arrow_reply',
  upload: 'arrow_upload',
  'usd-circle': 'currency_dollar_euro',
  user: 'person',
  'user-check': 'person_available',
  'user-edit': 'person_edit',
  'user-headset': 'person_support',
  'user-plus': 'person_add',
  'user-slash': 'person_prohibited',
  'user-sound': 'person_voice',
  'user-times': 'person_delete',
  users: 'people',
  wallet: 'wallet',
  'webhooks-logo': 'plug_connected',
  wifi: 'wifi_1',
  'wifi-2': 'wifi_2',
  'wifi-slash': 'wifi_off',
  'window-minimize': 'subtract',
  wrench: 'wrench',
};
// Catálogo atual, lido do arquivo gerado.
function readBlock(text, declaration) {
  const map = new Map();
  const start = text.indexOf(declaration);
  if (start < 0) return map;
  const body = text.slice(start, text.indexOf('\n}', start));
  for (const [, name, d] of body.matchAll(/^ {2}'?([a-z0-9-]+)'?: '([^']+)',$/gm)) map.set(name, d);
  return map;
}
const currentText = existsSync(target) ? readFileSync(target, 'utf8') : '';
const current = readBlock(currentText, 'export const ICON_PATHS = {');
const currentFilled = readBlock(currentText, 'export const ICON_PATHS_FILLED');

// Argumentos: pasta do pacote; nomes soltos entram no catálogo; depois de --fill, entram também com o desenho cheio;
// depois de --remove, saem; depois de --remove-fill, perdem só o desenho cheio.
let folder;
let mode = 'add';
const add = new Set();
const fill = new Set();
const remove = new Set();
const removeFill = new Set();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--fluent') {
    const value = args[++i];
    if (!value || !(existsSync(value) && statSync(value).isDirectory())) throw new Error(`Pasta não encontrada para ${arg}: ${value ?? ''}`);
    folder = resolve(value);
  } else if (['--fill', '--remove', '--remove-fill'].includes(arg)) mode = arg;
  else if (arg.startsWith('-')) throw new Error(`Opção desconhecida: ${arg}`);
  else if (!NAME.test(arg)) throw new Error(`Nome inválido: ${arg} (use o nome do catálogo, como "angle-down").`);
  else if (mode === '--remove') remove.add(arg);
  else if (mode === '--remove-fill') removeFill.add(arg);
  else {
    add.add(arg);
    if (mode === '--fill') fill.add(arg);
  }
}

// Desenho do ícone no estilo pedido (regular ou filled), ou undefined sem a pasta.
function read(name, style) {
  if (!folder) return undefined;
  const file = FLUENT[name];
  if (!file) throw new Error(`"${name}" não tem ícone do Fluent em FLUENT (scripts/icons.mjs).`);
  if (!FILE.test(file)) throw new Error(`Nome de arquivo inválido em FLUENT: ${file}`);
  const path = resolve(folder, `${file}_20_${style}.svg`);
  if (!path.startsWith(`${folder}/`)) throw new Error(`Nome inválido: ${name}`);
  if (!existsSync(path)) throw new Error(`"${file}" (${name}) não existe em 20 × 20 no estilo ${style} (${path}).`);
  if (statSync(path).size > 64 * 1024) throw new Error(`${path} é maior que o esperado para um ícone.`);
  const svg = readFileSync(path, 'utf8');
  const match = svg.match(FLUENT_SVG);
  if (!match) throw new Error(`Formato inesperado em ${path}: ${svg.slice(0, 200)}`);
  const parts = [...match[1].matchAll(FLUENT_PATH)].map((m) => m[1].trim());
  for (const d of parts) if (!PATH_DATA.test(d)) throw new Error(`${name}: desenho fora do formato esperado em ${path}.`);
  return parts.map(absoluteStart).join('');
}

const names = new Set([...current.keys(), ...add]);
for (const name of remove) names.delete(name);
const filledNames = new Set([...currentFilled.keys(), ...fill]);
for (const name of [...remove, ...removeFill]) filledNames.delete(name);
for (const name of filledNames) if (!names.has(name)) filledNames.delete(name);
if (!names.size) throw new Error('Catálogo vazio: informe os nomes dos ícones.');
for (const name of names) if (!NAME.test(name)) throw new Error(`Nome fora do padrão no catálogo: ${name}.`);
for (const name of add) if (!FLUENT[name]) throw new Error(`Acrescente "${name}" em FLUENT (scripts/icons.mjs) antes de incluí-lo.`);

function build(list, style, previous) {
  return [...list].sort().map((name) => {
    const source = style === 'filled' && FILL_AS_REGULAR.has(name) ? 'regular' : style;
    const d = read(name, source) ?? previous.get(name);
    if (!d) throw new Error(`Sem desenho ${style} para ${name}: informe a pasta do pacote com --fluent.`);
    return [name, d];
  });
}
const catalog = build(names, 'regular', current);
const filledCatalog = build(filledNames, 'filled', currentFilled);

const key = (name) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `'${name}'`);
const source = [
  '// Gerado por packages/ui/scripts/icons.mjs — não editar à mão.',
  '// Ícones do app, só os em uso: Fluent UI System Icons (@fluentui/svg-icons 1.1.347), Copyright (c) Microsoft',
  '// Corporation, licença MIT - https://github.com/microsoft/fluentui-system-icons',
  '// Dois estilos, no desenho de 20 × 20 (o ícone do Fluent de cada nome está em FLUENT, em scripts/icons.mjs): Regular em',
  '// ICON_PATHS e Filled em ICON_PATHS_FILLED (só os exibidos com `filled`). Cada valor é o `d` do desenho na grade',
  '// quadrada de 20 (viewBox "0 0 20 20").',
  '',
  `export const ICON_GRID = ${GRID};`,
  '',
  '/** Estilo Regular: o de todo o app. */',
  'export const ICON_PATHS = {',
  ...catalog.map(([name, d]) => `  ${key(name)}: '${d}',`),
  '} satisfies Record<string, string>;',
  '',
  'export type IconName = keyof typeof ICON_PATHS;',
  '',
  '/** Estilo Filled: desenho cheio dos ícones exibidos com `filled` (estado selecionado e status). */',
  'export const ICON_PATHS_FILLED: Partial<Record<IconName, string>> = {',
  ...filledCatalog.map(([name, d]) => `  ${key(name)}: '${d}',`),
  '};',
  '',
].join('\n');
writeFileSync(target, source);
console.log(`icons: ${catalog.length} ícones no catálogo (Regular), ${filledCatalog.length} com o desenho cheio (Filled).`);
