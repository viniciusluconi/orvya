// Uso: node scripts/icons.mjs <pasta "package" do pacote font-awesome@4.7.0 (npm pack font-awesome@4.7.0)>
// Gera src/icon-paths.ts só com desenhos do Font Awesome 4.7 (https://fontawesome.com/v4/icons/), lidos da fonte SVG
// (fonts/fontawesome-webfont.svg) pelo código de cada nome em css/font-awesome.css.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Nome do app (também identifica os ícones dos avisos persistidos) -> nome no Font Awesome 4.7. Onde o FA 4 tem a versão
// em contorno ("-o"), ela é a escolhida, como o traço Regular de antes; sem equivalente exato, o desenho mais próximo.
const FA4 = {
  'address-book': 'address-book-o',
  'align-center': 'align-center',
  'align-justify': 'align-justify',
  'align-left': 'align-left',
  'align-right': 'align-right',
  'analytics': 'bar-chart',
  'angle-down': 'angle-down',
  'angle-left': 'angle-left',
  'angle-right': 'angle-right',
  'angle-up': 'angle-up',
  'archive': 'archive',
  'arrow-down': 'arrow-down',
  'arrow-left': 'arrow-left',
  'arrow-right': 'arrow-right',
  'arrow-up': 'arrow-up',
  'ban': 'ban',
  'bars': 'bars',
  'bell': 'bell-o',
  'bell-slash': 'bell-slash-o',
  'binoculars': 'binoculars',
  'bold': 'bold',
  'bolt': 'bolt',
  'book-open': 'book',
  'box': 'cube',
  'brackets-curly': 'code',
  'briefcase': 'briefcase',
  'building': 'building-o',
  'bullhorn': 'bullhorn',
  'bullseye-pointer': 'bullseye',
  'calculator': 'calculator',
  'calendar': 'calendar-o',
  'calendar-alt': 'calendar',
  'calendar-check': 'calendar-check-o',
  'calendar-plus': 'calendar-plus-o',
  'camera': 'camera',
  'chart-area': 'area-chart',
  'chart-bar': 'bar-chart',
  'chart-column': 'bar-chart',
  'chart-line': 'line-chart',
  'check': 'check',
  'check-circle': 'check-circle-o',
  'check-double': 'check-circle',
  'check-square': 'check-square-o',
  'circle': 'circle-o',
  'circle-user': 'user-circle-o',
  'clipboard-list': 'clipboard',
  'clock': 'clock-o',
  'clone': 'clone',
  'cloud': 'cloud',
  'cloud-download': 'cloud-download',
  'cloud-upload-alt': 'cloud-upload',
  'code-merge': 'code-fork',
  'cog': 'cog',
  'comment-alt': 'comment-o',
  'comment-alt-lines': 'commenting-o',
  'comment-dot': 'commenting',
  'comment-lines': 'commenting-o',
  'comment-plus': 'comment',
  'comments': 'comments-o',
  'compress': 'compress',
  'copy': 'files-o',
  'credit-card': 'credit-card',
  'database': 'database',
  'desktop': 'desktop',
  'dollar-sign': 'dollar',
  'download': 'download',
  'edit': 'edit',
  'ellipsis-h': 'ellipsis-h',
  'ellipsis-v': 'ellipsis-v',
  'envelope': 'envelope-o',
  'envelope-circle-check': 'envelope-open-o',
  'envelope-open': 'envelope-open-o',
  'exchange': 'exchange',
  'exclamation': 'exclamation',
  'exclamation-circle': 'exclamation-circle',
  'exclamation-triangle': 'exclamation-triangle',
  'expand': 'expand',
  'external-link': 'external-link',
  'eye': 'eye',
  'eye-slash': 'eye-slash',
  'file-alt': 'file-text-o',
  'file-check': 'file-o',
  'file-csv': 'file-excel-o',
  'file-edit': 'pencil-square-o',
  'file-excel': 'file-excel-o',
  'file-image': 'file-image-o',
  'file-pdf': 'file-pdf-o',
  'file-signature': 'pencil-square-o',
  'file-upload': 'upload',
  'file-word': 'file-word-o',
  'file-zipper': 'file-archive-o',
  'filter': 'filter',
  'flag': 'flag-o',
  'folder': 'folder-o',
  'folder-open': 'folder-open-o',
  'funnel-x': 'filter',
  'gavel': 'gavel',
  'globe': 'globe',
  'grip-vertical': 'ellipsis-v',
  'hand-holding-usd': 'money',
  'hdd': 'hdd-o',
  'highlighter': 'paint-brush',
  'history': 'history',
  'house': 'home',
  'id-card': 'id-card-o',
  'inbox': 'inbox',
  'info': 'info',
  'info-circle': 'info-circle',
  'italic': 'italic',
  'key': 'key',
  'landmark': 'university',
  'language': 'language',
  'layer-group': 'clone',
  'life-ring': 'life-ring',
  'lightbulb': 'lightbulb-o',
  'link': 'link',
  'list': 'list',
  'list-ol': 'list-ol',
  'list-plus': 'list-alt',
  'list-ul': 'list-ul',
  'lock': 'lock',
  'map-marker-alt': 'map-marker',
  'memory': 'microchip',
  'message-dots': 'commenting-o',
  'microchip': 'microchip',
  'microphone': 'microphone',
  'minus': 'minus',
  'minus-square': 'minus-square-o',
  'money-bill': 'money',
  'monitor-heart-rate': 'heartbeat',
  'moon': 'moon-o',
  'network-wired': 'sitemap',
  'newspaper': 'newspaper-o',
  'outdent': 'outdent',
  'palette': 'paint-brush',
  'paper-plane': 'paper-plane-o',
  'paperclip': 'paperclip',
  'paste': 'clipboard',
  'pause': 'pause',
  'pen-to-square': 'pencil',
  'phone': 'phone',
  'play': 'play',
  'play-circle': 'play-circle-o',
  'plug': 'plug',
  'plugs': 'plug',
  'plus': 'plus',
  'power-off': 'power-off',
  'print': 'print',
  'qrcode': 'qrcode',
  'question-circle': 'question-circle-o',
  'receipt': 'file-text-o',
  'remove-format': 'eraser',
  'repeat': 'repeat',
  'robot': 'cogs',
  'rocket-launch': 'rocket',
  'rss': 'rss',
  'search': 'search',
  'search-minus': 'search-minus',
  'server': 'server',
  'share-alt': 'share-alt',
  'shield': 'shield',
  'shield-check': 'shield',
  'sidebar': 'columns',
  'sign-in': 'sign-in',
  'sign-out': 'sign-out',
  'signature': 'pencil',
  'sitemap': 'sitemap',
  'sliders-h': 'sliders',
  'smile': 'smile-o',
  'sms': 'mobile',
  'sort': 'sort',
  'sort-alt': 'sort-amount-desc',
  'sort-asc': 'sort-asc',
  'sort-desc': 'sort-desc',
  'sparkles': 'magic',
  'spinner': 'spinner',
  'spinner-third': 'circle-o-notch',
  'square': 'square-o',
  'star': 'star-o',
  'star-half-alt': 'star-half-o',
  'stars': 'star',
  'stop-circle': 'stop-circle-o',
  'stopwatch': 'hourglass-o',
  'sun': 'sun-o',
  'sync-alt': 'refresh',
  'table': 'table',
  'tachometer-alt': 'tachometer',
  'tag': 'tag',
  'tasks': 'tasks',
  'terminal': 'terminal',
  'th': 'th',
  'th-large': 'th-large',
  'thumbs-down': 'thumbs-o-down',
  'thumbs-up': 'thumbs-o-up',
  'times': 'times',
  'times-circle': 'times-circle-o',
  'times-octagon': 'times-circle',
  'trash-alt': 'trash-o',
  'trend-up': 'line-chart',
  'underline': 'underline',
  'undo': 'undo',
  'undo-alt': 'rotate-left',
  'upload': 'upload',
  'usd-circle': 'usd',
  'user': 'user-o',
  'user-check': 'user',
  'user-edit': 'user-circle',
  'user-headset': 'headphones',
  'user-plus': 'user-plus',
  'user-slash': 'user-times',
  'user-sound': 'handshake-o',
  'user-tag': 'id-badge',
  'user-times': 'user-times',
  'users': 'users',
  'wallet': 'credit-card-alt',
  'webhooks-logo': 'plug',
  'whatsapp': 'whatsapp',
  'wifi': 'wifi',
  'wifi-1': 'wifi',
  'wifi-2': 'wifi',
  'wifi-slash': 'ban',
  'window-minimize': 'window-minimize',
  'wrench': 'wrench',
};

const root = process.argv[2];
if (!root) throw new Error('Informe a pasta "package" do font-awesome@4.7.0.');
const font = readFileSync(join(root, 'fonts/fontawesome-webfont.svg'), 'utf8');
const css = readFileSync(join(root, 'css/font-awesome.css'), 'utf8');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
if (version !== '4.7.0') throw new Error('Esperado o font-awesome 4.7.0, veio ' + version);

// Grade da fonte: em de 1792, linha de base em 1536 a partir do topo. Os desenhos ocupam a faixa de 128 a 1664 (1536 de
// altura) do em, que vira a altura do viewBox; a largura é a do glifo (horiz-adv-x).
const ASCENT = 1536, TOP = 128, HEIGHT = 1536, DEFAULT_ADV = 1536;

const codes = {};
for (const m of css.matchAll(/((?:\.fa-[a-z0-9-]+:before,?\s*)+)\{\s*content:\s*"\\([0-9a-f]+)";\s*\}/g))
  for (const n of m[1].matchAll(/\.fa-([a-z0-9-]+):before/g)) codes[n[1]] = parseInt(m[2], 16);
const glyphs = {};
for (const m of font.matchAll(/<glyph\b([^>]*)\/>/g)) {
  const attrs = Object.fromEntries([...m[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
  if (!attrs.unicode?.startsWith('&#x') || !attrs.d) continue;
  glyphs[parseInt(attrs.unicode.slice(3, -1), 16)] = { adv: Number(attrs['horiz-adv-x'] ?? DEFAULT_ADV), d: attrs.d };
}

// A fonte usa o eixo y para cima; o SVG, para baixo: y' = ASCENT - y nos absolutos e dy' = -dy nos relativos.
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const num = (v) => String(Math.round(v * 100) / 100);
function flip(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g);
  const parts = [];
  let i = 0, cmd = null;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      cmd = tokens[i++];
      parts.push(cmd);
      if (cmd.toUpperCase() === 'Z') continue;
    }
    const U = cmd.toUpperCase(), rel = cmd !== U;
    const a = tokens.slice(i, i + ARGS[U]).map(Number);
    i += ARGS[U];
    const fy = (y) => (rel ? -y : ASCENT - y);
    const out = U === 'H' ? a : U === 'V' ? [fy(a[0])] : U === 'A' ? [a[0], a[1], -a[2], a[3], a[4] ? 0 : 1, a[5], fy(a[6])] : a.map((v, k) => (k % 2 ? fy(v) : v));
    parts.push(out.map(num).join(' '));
    if (U === 'M') cmd = rel ? 'l' : 'L';
  }
  return parts.join(' ').replace(/ ?([a-zA-Z]) ?/g, '$1').replace(/ -/g, '-');
}

// Desenhos que no FA 4 ficam encostados no topo da faixa (sobra embaixo): o viewBox desce para centralizá-los na altura.
// pencil-square-o/edit ocupa de 128 a 1536; o centro passa a ser 832.
const OFFSET_Y = { 'pencil-square-o': -64, 'edit': -64 };

const entries = Object.entries(FA4).map(([name, fa]) => {
  const glyph = glyphs[codes[fa]];
  if (!glyph) throw new Error(`Ícone ausente no Font Awesome 4.7: ${fa} (${name})`);
  return `  '${name}': { viewBox: '0 ${TOP + (OFFSET_Y[fa] ?? 0)} ${glyph.adv} ${HEIGHT}', d: '${flip(glyph.d)}' },`;
});

// Grava num temporário e renomeia: com o HMR, o Vite nunca lê o arquivo pela metade.
const target = new URL('../src/icon-paths.ts', import.meta.url);
const temporary = new URL('../src/icon-paths.ts.tmp', import.meta.url);
writeFileSync(temporary, [
  '// Gerado por scripts/icons.mjs.',
  '/*! Font Awesome 4.7.0 by @davegandy - https://fontawesome.com/v4/ - License: SIL OFL 1.1 (font), MIT (code) */',
  'export const ICON_PATHS = {',
  ...entries,
  '} satisfies Record<string, { viewBox: string; d: string }>;',
  '',
  'export type IconName = keyof typeof ICON_PATHS;',
  '',
].join('\n'));
renameSync(temporary, target);
console.log(`${entries.length} ícones do Font Awesome ${version}`);
