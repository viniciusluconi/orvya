// Gera src/icon-paths.ts com os desenhos dos ícones do app, só com os ícones em uso. Os pacotes não ficam no
// repositório: o arquivo gerado é o próprio catálogo, e o script lê os SVGs das pastas extraídas. Ele não executa nada
// dos pacotes: lê o texto de cada SVG, confere o formato e converte o desenho.
//
// Pacotes, pelo prefixo do nome:
// - sem prefixo: pacote Light do Orvya (icons-light.zip, enviado pelo dono em 25/11/2026), com o desenho cheio de
//   `filled` no pacote Solid (icons-solid.zip); nomes e desenhos do Font Awesome 5 Pro, como "angle-down";
// - `ph-`: Phosphor Icons 2.1.1 (MIT), pesos Light e Fill, para o que o pacote do dono não tem, como "ph-trend-up";
// - `fl-`: Fluent UI System Icons (MIT), tamanho 20, Regular e Filled, como "fl-mail-checkmark".
// - Font Awesome 4.7 (fonte SIL OFL 1.1): desenho de contorno dos ícones do pacote do dono que têm estilo regular, pelo
//   critério da própria Font Awesome: os nomes da v4 que a tabela de migração da v5 (js/v4-shims.js do pacote
//   @fortawesome/fontawesome-free 5.15.4) leva a um ícone `far` com o nome do catálogo (REGULAR_V4, abaixo), decisão do
//   dono em 25/11/2026. Os desenhos cheios (`filled`) continuam do pacote Solid do dono. Com o prefixo `fa4-`, desenhos da
//   v4 que convivem com o ícone de mesmo nome do pacote do dono (como "fa4-exclamation").
// As licenças dos pacotes gratuitos estão em packages/ui/icons-third-party-LICENSES.txt.
//
//   node scripts/icons.mjs --light <pasta> --solid <pasta>     relê do pacote do dono os ícones do catálogo
//   node scripts/icons.mjs --phosphor <assets> --fluent <icons> relê os ícones dos pacotes gratuitos
//   node scripts/icons.mjs --fa4 <font-awesome>                 relê da Font Awesome 4.7 os ícones de REGULAR_V4
//   node scripts/icons.mjs [pastas] nome …                      inclui ícones
//   node scripts/icons.mjs [pastas] --fill nome …               inclui ícones também com o desenho cheio de `filled`
//   node scripts/icons.mjs --remove nome …                      tira ícones (sem precisar dos pacotes)
//   node scripts/icons.mjs --remove-fill nome …                 tira só o desenho cheio
// Pastas: a light/ e a solid/ dos zips do dono, a assets/ do pacote npm @phosphor-icons/core e a icons/ do pacote npm
// @fluentui/svg-icons, e a raiz do pacote npm font-awesome@4.7.0 (fonts/fontawesome-webfont.svg e
// scss/_variables.scss). Os ícones de um pacote cuja pasta não foi informada ficam com o desenho que já está no catálogo;
// os de REGULAR_V4 só mudam com --fa4 (o --light não os devolve ao traço Light).
//
// Grade: cada ícone vai para a grade quadrada de 640, com o traço na espessura do pacote e o desenho ocupando cerca de
// 80% da caixa. O pacote do dono vem da grade da fonte de origem, com 512 unidades de altura (de -64 a 448, eixo y para
// cima, daí o transform "translate(0 448) scale(1 -1)") e largura de 64 a 640: o gerador aplica esse transform e centra
// o ícone sem mudar a escala, e os mais largos (640) cabem sem encolher. O Phosphor (grade de 256) e o Fluent (grade de
// 20) só mudam de escala, com o respiro que já têm.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GRID = 640;
const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../src/icon-paths.ts');
const NAME = /^(?:ph-|fl-)?[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATH_DATA = '[MmLlHhVvCcSsQqTtAaZz0-9.,\\-+eE\\s]+';
const FONT_SVG = new RegExp(`^<svg xmlns="http://www\\.w3\\.org/2000/svg" viewBox="0 0 (\\d+) 512" role="img" aria-label="([a-z0-9-]+)"><title>\\2</title><path transform="translate\\(0 448\\) scale\\(1 -1\\)" d="(${PATH_DATA})"/></svg>\\s*$`);
const PHOSPHOR_SVG = new RegExp(`^<svg xmlns="http://www\\.w3\\.org/2000/svg" viewBox="0 0 256 256" fill="currentColor"><path d="(${PATH_DATA})"/></svg>\\s*$`);
const FLUENT_SVG = new RegExp(`^<svg xmlns="http://www\\.w3\\.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path d="(${PATH_DATA})"/></svg>\\s*$`);

// Pacote de cada ícone, pelo prefixo: pasta e arquivo do desenho de contorno e do cheio, e a conversão para a grade.
const PACKS = {
  owner: {
    option: { outline: '--light', filled: '--solid' },
    file: (name, filled) => `${name}.svg`,
    read(svg, name) {
      const match = svg.match(FONT_SVG);
      if (!match || match[2] !== name) return undefined;
      const width = Number(match[1]);
      if (width < 1 || width > GRID || width % 2) throw new Error(`${name}.svg tem largura fora da grade: ${width}.`);
      // y invertido a partir da linha de base (448) e 64 de respiro em cima e embaixo; x centrado na grade.
      return { d: match[3], map: (x, y) => [x + (GRID - width) / 2, 448 - y + (GRID - 512) / 2], scale: 1, flip: true };
    },
  },
  ph: {
    option: { outline: '--phosphor', filled: '--phosphor' },
    file: (name, filled) => (filled ? `fill/${name}-fill.svg` : `light/${name}-light.svg`),
    read(svg) {
      const match = svg.match(PHOSPHOR_SVG);
      return match && { d: match[1], map: (x, y) => [x * 2.5, y * 2.5], scale: 2.5, flip: false };
    },
  },
  fl: {
    option: { outline: '--fluent', filled: '--fluent' },
    file: (name, filled) => `${name.replaceAll('-', '_')}_20_${filled ? 'filled' : 'regular'}.svg`,
    read(svg) {
      const match = svg.match(FLUENT_SVG);
      return match && { d: match[1], map: (x, y) => [x * 32, y * 32], scale: 32, flip: false };
    },
  },
};
// Ícones do pacote do dono com estilo regular na Font Awesome, pelo nome da v4 (FA 4.7) de cada um.
const REGULAR_V4 = {
  'address-book': 'address-book-o',
  bell: 'bell-o',
  'bell-slash': 'bell-slash-o',
  building: 'building-o',
  calendar: 'calendar-o',
  'calendar-check': 'calendar-check-o',
  'calendar-plus': 'calendar-plus-o',
  'chart-bar': 'bar-chart-o',
  'check-circle': 'check-circle-o',
  'check-square': 'check-square-o',
  circle: 'circle-o',
  clock: 'clock-o',
  comments: 'comments-o',
  copy: 'files-o',
  'credit-card': 'credit-card',
  envelope: 'envelope-o',
  'envelope-open': 'envelope-open-o',
  eye: 'eye',
  'eye-slash': 'eye-slash',
  'file-alt': 'file-text-o',
  flag: 'flag-o',
  folder: 'folder-o',
  'folder-open': 'folder-open-o',
  hdd: 'hdd-o',
  'id-card': 'id-card-o',
  'life-ring': 'life-ring',
  lightbulb: 'lightbulb-o',
  'minus-square': 'minus-square-o',
  moon: 'moon-o',
  newspaper: 'newspaper-o',
  'paper-plane': 'paper-plane-o',
  'play-circle': 'play-circle-o',
  'question-circle': 'question-circle-o',
  smile: 'smile-o',
  square: 'square-o',
  star: 'star-o',
  'stop-circle': 'stop-circle-o',
  sun: 'sun-o',
  'thumbs-down': 'thumbs-o-down',
  'thumbs-up': 'thumbs-o-up',
  'times-circle': 'times-circle-o',
  'trash-alt': 'trash-o',
  user: 'user-o',
  // Nomes com o prefixo fa4-: desenhos da v4 pedidos pelo dono em 25/11/2026, que não substituem o ícone de mesmo nome
  // do pacote dele: o avatar do cabeçalho (fa-user-circle, f2bd) e a prioridade das atividades (fa-exclamation, f12a).
  'fa4-user-circle': 'user-circle',
  'fa4-exclamation': 'exclamation',
  // A lupa das buscas no desenho da v4 (fa-search, f002), pedida pelo dono em 25/11/2026, sem desenho cheio próprio.
  search: 'search',
  // Áreas de arrastar e enviar arquivos (FileDrop): só o ícone fa-upload (f093) no lugar do botão, pedido em 25/11/2026.
  'fa4-upload': 'upload',
  // O + do botão Adicionar do cabeçalho (fa-plus, f067), pedido em 25/11/2026.
  'fa4-plus': 'plus',
  // O "Dispensar" das publicações (fa-window-minimize, f2d1), no lugar do minus, pedido em 25/11/2026.
  'fa4-window-minimize': 'window-minimize',
};

// Font Awesome 4.7, lida da fonte SVG do pacote npm: grade de 1792 unidades (de -256 a 1536, eixo y para cima) e largura
// de cada glifo. Vai para a grade de 640 com 512 de altura (os mesmos 80% da caixa), centrada.
let fa4Glyphs;
function readFa4(name) {
  const folder = folders['--fa4'];
  if (!fa4Glyphs) {
    const variables = readFileSync(join(folder, 'scss/_variables.scss'), 'utf8');
    const codes = new Map([...variables.matchAll(/\$fa-var-([a-z0-9-]+):\s*"\\(f[0-9a-f]+)";/g)].map((m) => [m[1], parseInt(m[2], 16)]));
    const svg = readFileSync(join(folder, 'fonts/fontawesome-webfont.svg'), 'utf8');
    const byCode = new Map();
    for (const [tag] of svg.matchAll(/<glyph\b[^>]*\/>/g)) {
      const attr = (key) => tag.match(new RegExp(`\\s${key}="([^"]*)"`))?.[1];
      const unicode = attr('unicode')?.match(/^&#x([0-9a-f]+);$/i);
      const d = attr('d');
      if (unicode && d && new RegExp(`^${PATH_DATA}$`).test(d)) byCode.set(parseInt(unicode[1], 16), { d, width: Number(attr('horiz-adv-x') ?? 1536) });
    }
    fa4Glyphs = { codes, byCode };
  }
  const glyph = fa4Glyphs.byCode.get(fa4Glyphs.codes.get(REGULAR_V4[name]));
  if (!glyph) throw new Error(`"${REGULAR_V4[name]}" (${name}) não existe na Font Awesome 4.7.`);
  const scale = 512 / 1792;
  if (glyph.width * scale > GRID) throw new Error(`${REGULAR_V4[name]} é largo demais para a grade.`);
  return convert({ d: glyph.d, map: (x, y) => [x * scale + (GRID - glyph.width * scale) / 2, (1536 - y) * scale + (GRID - 512) / 2], scale, flip: true }, name);
}

const packOf = (name) => (name.startsWith('ph-') ? ['ph', name.slice(3)] : name.startsWith('fl-') ? ['fl', name.slice(3)] : ['owner', name]);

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

// Argumentos: pastas dos pacotes; nomes soltos entram no catálogo; depois de --fill, entram também com o desenho cheio;
// depois de --remove, saem; depois de --remove-fill, perdem só o desenho cheio.
const folders = {};
let mode = 'add';
const add = new Set();
const fill = new Set();
const remove = new Set();
const removeFill = new Set();
const args = process.argv.slice(2);
const FOLDER_OPTIONS = ['--light', '--solid', '--phosphor', '--fluent', '--fa4'];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (FOLDER_OPTIONS.includes(arg)) {
    const folder = args[++i];
    if (!folder || !(existsSync(folder) && statSync(folder).isDirectory())) throw new Error(`Pasta não encontrada para ${arg}: ${folder ?? ''}`);
    folders[arg] = resolve(folder);
  } else if (['--fill', '--remove', '--remove-fill'].includes(arg)) mode = arg;
  else if (arg.startsWith('-')) throw new Error(`Opção desconhecida: ${arg}`);
  else if (!NAME.test(arg)) throw new Error(`Nome inválido: ${arg} (use o nome do arquivo do pacote, com o prefixo ph- ou fl- nos gratuitos).`);
  else if (mode === '--remove') remove.add(arg);
  else if (mode === '--remove-fill') removeFill.add(arg);
  else {
    add.add(arg);
    if (mode === '--fill') fill.add(arg);
  }
}

const format = (tenths) => (tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1));

// Lê os comandos do desenho, com os parâmetros de cada um; nos arcos, as duas flags são um caractere cada e podem vir
// sem separador ("0 01" ou "011").
function parse(d, name) {
  const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
  const commands = [];
  let i = 0;
  const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  skip();
  while (i < d.length) {
    const letter = d[i];
    if (!/[A-Za-z]/.test(letter) || !(letter.toUpperCase() in ARITY)) throw new Error(`${name}: comando de desenho não previsto: ${letter}`);
    i++;
    const arity = ARITY[letter.toUpperCase()];
    let first = true;
    do {
      const values = [];
      for (let k = 0; k < arity; k++) {
        skip();
        if (letter.toUpperCase() === 'A' && (k === 3 || k === 4)) {
          if (d[i] !== '0' && d[i] !== '1') throw new Error(`${name}: flag de arco inválida.`);
          values.push(Number(d[i++]));
          continue;
        }
        const match = d.slice(i).match(NUMBER);
        if (!match) throw new Error(`${name}: desenho incompleto.`);
        values.push(Number(match[0]));
        i += match[0].length;
      }
      // Pares extras depois de M viram L (m, l), como no SVG.
      commands.push([first || !/[Mm]/.test(letter) ? letter : letter === 'M' ? 'L' : 'l', values]);
      first = false;
      skip();
    } while (arity && i < d.length && !/[A-Za-z]/.test(d[i]));
  }
  return commands;
}

// Converte o desenho para a grade de 640 com uma casa decimal. Cada ponto vem da posição exata do desenho original
// (transformada), e os comandos relativos medem a distância entre pontos já arredondados, sem acumular erro. T vira Q
// com o controle explícito; na inversão do eixo y, os arcos invertem a rotação e o sentido.
function convert(source, name) {
  const { d, map, scale, flip } = source;
  const P = (x, y) => map(x, y).map((value) => Math.round(value * 10));
  let out = '';
  let last = '';
  const write = (letter, values) => {
    let text = letter === last && letter !== 'M' && letter !== 'z' ? '' : letter;
    for (const [index, value] of values.entries()) text += (index > 0 || text === '') && !value.startsWith('-') ? ` ${value}` : value;
    out += text;
    last = letter;
  };
  const rel = (points) => points.flatMap(([x, y]) => [format(x - px), format(y - py)]);
  // o* = desenho original (exato); p* = ponto arredondado da saída, em décimos; q = último controle quadrático (exato).
  let ox = 0, oy = 0, sx = 0, sy = 0, px = 0, py = 0, spx = 0, spy = 0;
  let quad = null;
  for (const [letter, v] of parse(d, name)) {
    const upper = letter.toUpperCase();
    const relative = letter !== upper;
    const abs = (k) => [relative ? ox + v[k] : v[k], relative ? oy + v[k + 1] : v[k + 1]];
    let end;
    if (upper === 'Z') {
      write('z', []);
      [ox, oy, px, py, quad] = [sx, sy, spx, spy, null];
      continue;
    }
    if (upper === 'H' || upper === 'V') {
      end = upper === 'H' ? [relative ? ox + v[0] : v[0], oy] : [ox, relative ? oy + v[0] : v[0]];
      const [nx, ny] = P(...end);
      if (upper === 'H') write('h', [format(nx - px)]);
      else write('v', [format(ny - py)]);
      quad = null;
    } else if (upper === 'M') {
      end = abs(0);
      const [mx, my] = P(...end);
      write('M', [format(mx), format(my)]);
      [sx, sy, spx, spy] = [...end, mx, my];
      quad = null;
    } else if (upper === 'L') {
      end = abs(0);
      write('l', rel([P(...end)]));
      quad = null;
    } else if (upper === 'C') {
      end = abs(4);
      write('c', rel([P(...abs(0)), P(...abs(2)), P(...end)]));
      quad = null;
    } else if (upper === 'S') {
      end = abs(2);
      write('s', rel([P(...abs(0)), P(...end)]));
      quad = null;
    } else if (upper === 'Q' || upper === 'T') {
      const control = upper === 'Q' ? abs(0) : quad ? [2 * ox - quad[0], 2 * oy - quad[1]] : [ox, oy];
      end = upper === 'Q' ? abs(2) : abs(0);
      write('q', rel([P(...control), P(...end)]));
      quad = control;
    } else {
      end = abs(5);
      const [ex, ey] = P(...end);
      const radius = (value) => format(Math.round(Math.abs(value) * scale * 10));
      write('a', [radius(v[0]), radius(v[1]), format(Math.round((flip ? -v[2] : v[2]) * 10)), String(v[3]), String(flip ? 1 - v[4] : v[4]), format(ex - px), format(ey - py)]);
      quad = null;
    }
    [ox, oy] = end;
    [px, py] = P(...end);
    if (px < -10 || px > GRID * 10 + 10 || py < -10 || py > GRID * 10 + 10) throw new Error(`${name}: ponto fora da grade (${format(px)}, ${format(py)}).`);
  }
  if (!out.startsWith('M')) throw new Error(`${name}: o desenho não começa com M.`);
  return out;
}

// Desenho do ícone no pacote, ou undefined quando a pasta do pacote não foi informada.
function read(name, filled) {
  if (!filled && Object.hasOwn(REGULAR_V4, name)) return folders['--fa4'] ? readFa4(name) : undefined;
  const [packName, file] = packOf(name);
  const pack = PACKS[packName];
  const option = pack.option[filled ? 'filled' : 'outline'];
  const folder = folders[option];
  if (!folder) return undefined;
  const path = resolve(folder, pack.file(file, filled));
  if (!path.startsWith(folder)) throw new Error(`Nome inválido: ${name}`);
  if (!existsSync(path)) throw new Error(`"${name}" não existe${filled ? ' com o desenho cheio' : ''} no pacote (${path}).`);
  if (statSync(path).size > 64 * 1024) throw new Error(`${path} é maior que o esperado para um ícone.`);
  const svg = readFileSync(path, 'utf8');
  const source = pack.read(svg, file);
  if (!source) throw new Error(`Formato inesperado em ${path}: ${svg.slice(0, 200)}`);
  return convert(source, name);
}

const names = new Set([...current.keys(), ...add]);
for (const name of remove) names.delete(name);
const filledNames = new Set([...currentFilled.keys(), ...fill]);
for (const name of [...remove, ...removeFill]) filledNames.delete(name);
for (const name of filledNames) if (!names.has(name)) filledNames.delete(name);
if (!names.size) throw new Error('Catálogo vazio: informe os nomes dos ícones.');

function build(list, filled, previous) {
  return [...list].sort().map((name) => {
    const d = read(name, filled) ?? previous.get(name);
    const [packName] = packOf(name);
    const option = PACKS[packName].option[filled ? 'filled' : 'outline'];
    if (!d) throw new Error(`Sem desenho${filled ? ' cheio' : ''} para ${name}: informe a pasta do pacote com ${option}.`);
    return [name, d];
  });
}
const catalog = build(names, false, current);
const filledCatalog = build(filledNames, true, currentFilled);

const key = (name) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `'${name}'`);
const source = [
  '// Gerado por packages/ui/scripts/icons.mjs — não editar à mão.',
  '// Ícones do app, só os em uso: pacote Light do Orvya (icons-light.zip, com o cheio do icons-solid.zip), sem prefixo,',
  '// com o contorno da Font Awesome 4.7 (SIL OFL 1.1) nos que têm estilo regular (REGULAR_V4 em scripts/icons.mjs);',
  '// Phosphor Icons (ph-) e Fluent UI System Icons (fl-), MIT, para o que ele não tem (licenças em',
  '// packages/ui/icons-third-party-LICENSES.txt). Cada valor é o `d` do desenho na grade quadrada de 640',
  `// (viewBox "0 0 ${GRID} ${GRID}"), com o desenho ocupando cerca de 80% da caixa.`,
  '',
  `export const ICON_GRID = ${GRID};`,
  '',
  'export const ICON_PATHS = {',
  ...catalog.map(([name, d]) => `  ${key(name)}: '${d}',`),
  '} satisfies Record<string, string>;',
  '',
  'export type IconName = keyof typeof ICON_PATHS;',
  '',
  '/** Desenho cheio dos ícones exibidos com `filled` (estado selecionado e status), do mesmo pacote. */',
  'export const ICON_PATHS_FILLED: Partial<Record<IconName, string>> = {',
  ...filledCatalog.map(([name, d]) => `  ${key(name)}: '${d}',`),
  '};',
  '',
].join('\n');
writeFileSync(target, source);
console.log(`icons: ${catalog.length} ícones no catálogo, ${filledCatalog.length} com o desenho cheio.`);
