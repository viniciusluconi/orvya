// design-sync: foundation (token) cards + token reference files for the Orvya UI project.
//
// Runs AFTER package-build.mjs / resync.mjs (they wipe the output dir), from frontend/:
//   node .design-sync/build-foundations.mjs ./ds-bundle
// Writes into <out>/tokens/:
//   identity.css, layout.css      verbatim copies of packages/tokens/dist (brand + layout scales)
//   theme.css                     the app's semantic layer (:root + @theme inline) from apps/web shadcn.css
// and into <out>/components/foundations/<Name>/<Name>.html: hand-authored foundation cards (Colors, Typography, Spacing) with
//                                 @dsCard markers; swatches render from the live CSS variables, so
//                                 they always match the shipped stylesheet.
// Every Tailwind utility a card names is checked against the compiled _ds_bundle.css; a name that
// doesn't exist there is dropped from the card (and reported) - designs can only use compiled classes.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? 'ds-bundle');
const tokensOut = join(out, 'tokens');
// Cards live under components/ (the only tree the app indexes for @dsCard markers); with no .jsx
// beside them the app registers a card but no component.
const cardsOut = join(out, 'components', 'foundations');
const css = readFileSync(join(out, '_ds_bundle.css'), 'utf8');
const esc = (c) => c.replace(/[^a-zA-Z0-9_-]/g, (m) => '\\' + m);
const selRx = (cls) => new RegExp('\\.' + esc(cls).replace(/\\/g, '\\\\') + '(?=[\\s{:,.>\\[])');
const has = (cls) => selRx(cls).test(css);
const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const dropped = [];
const util = (cls) => {
  if (has(cls)) return cls;
  dropped.push(cls);
  return null;
};

rmSync(tokensOut, { recursive: true, force: true });
rmSync(cardsOut, { recursive: true, force: true });
mkdirSync(tokensOut, { recursive: true });
copyFileSync(join(root, 'packages/tokens/dist/identity.css'), join(tokensOut, 'identity.css'));
copyFileSync(join(root, 'packages/tokens/dist/layout.css'), join(tokensOut, 'layout.css'));
{
  const shad = readFileSync(join(root, 'apps/web/src/styles/shadcn.css'), 'utf8');
  const block = (start) => {
    const i = shad.indexOf(start);
    if (i < 0) return '';
    let depth = 0;
    for (let j = shad.indexOf('{', i); j < shad.length; j++) {
      if (shad[j] === '{') depth++;
      else if (shad[j] === '}' && --depth === 0) return shad.slice(i, j + 1);
    }
    return '';
  };
  writeFileSync(
    join(tokensOut, 'theme.css'),
    '/* Semantic theme layer of apps/web (shadcn preset). Reference copy for reading - the live values ship in\n' +
      '   styles.css -> _ds_bundle.css. `@theme inline` maps each --color-<name> to the Tailwind utilities\n' +
      '   bg-<name> / text-<name> / border-<name>. */\n' +
      block('\n:root {').trim() +
      '\n\n' +
      block('@theme inline {') +
      '\n',
  );
}

const page = (group, title, body, height) => `<!-- @dsCard group="${group}" viewport="1000x${height}" -->
<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
  <link rel="stylesheet" href="../../../styles.css">
  <style>
    body{margin:0;padding:24px;background:var(--background);color:var(--foreground);font-family:var(--font-sans)}
    h2{font-size:var(--text-lg);font-weight:400;margin:0 0 4px}
    h3{font-size:11px;font-weight:400;text-transform:uppercase;color:var(--muted-foreground);margin:24px 0 8px;letter-spacing:.02em}
    p.lead{font-size:var(--text-sm);color:var(--muted-foreground);margin:0 0 8px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
    .sw{border:1px solid var(--border);border-radius:var(--radius-md);overflow:hidden;font-size:12px}
    .sw .c{height:52px}
    .sw .m{padding:6px 8px;line-height:1.35}
    .sw code,.row code{font-family:var(--font-mono);font-size:11px;color:var(--muted-foreground)}
    .ramp{display:flex;border-radius:var(--radius-md);overflow:hidden;border:1px solid var(--border)}
    .ramp div{flex:1;height:56px;display:flex;align-items:flex-end;padding:4px;font-size:10px}
    .row{display:flex;align-items:center;gap:16px;padding:6px 0;border-bottom:1px solid var(--border)}
    .row .k{width:180px;flex-shrink:0}
  </style>
</head><body>
${body}
</body></html>
`;

const swatch = (v, label, utilName) => {
  if (!defined.has(v)) {
    dropped.push(v);
    return '';
  }
  const u = utilName ? util(utilName) : null;
  return `<div class="sw"><div class="c" style="background:var(${v})"></div><div class="m"><strong>${label}</strong><br><code>var(${v})</code>${u ? `<br><code>${u}</code>` : ''}</div></div>`;
};

// ---- Colors
{
  const ramp = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
    .map(
      (n) =>
        `<div style="background:var(--identity-primary-${n});color:${n >= 600 ? 'var(--identity-primary-foreground)' : 'var(--identity-overlay)'}">${n}</div>`,
    )
    .join('');
  const semantic = [
    ['--background', 'Fundo', 'bg-background'],
    ['--foreground', 'Texto', 'text-foreground'],
    ['--primary', 'Primária', 'bg-primary'],
    ['--primary-action', 'Ação primária', 'bg-primary-action'],
    ['--primary-text', 'Texto/link primário', 'text-primary-text'],
    ['--primary-soft', 'Primária suave', 'bg-primary-soft'],
    ['--secondary', 'Secundária', 'bg-secondary'],
    ['--muted', 'Muted (superfície)', 'bg-muted'],
    ['--muted-foreground', 'Texto secundário', 'text-muted-foreground'],
    ['--accent', 'Accent', 'bg-accent'],
    ['--card', 'Card', 'bg-card'],
    ['--border', 'Borda', 'border-border'],
    ['--divider', 'Divisória de linhas', 'border-divider'],
    ['--field', 'Fundo de campo de pesquisa', 'bg-field'],
    ['--input', 'Borda de campo', 'border-input'],
    ['--ring', 'Ring', 'ring-ring'],
  ]
    .map(([v, l, u]) => swatch(v, l, u))
    .join('');
  const brand = [
    ['--identity-brand', 'Azul Orvya · logotipo'],
    ['--identity-primary', 'Azul primário · ícones e gráficos'],
    ['--identity-deep', 'Azul Profundo · botões, links e textos em azul'],
    ['--identity-support', 'Turquesa · gráficos'],
    ['--identity-navy', 'Marinho · textos, títulos e fundos escuros'],
    ['--identity-sky', 'Céu · logo e destaques sobre Marinho'],
    ['--identity-mist', 'Bruma · superfícies, cartões e seleção'],
    ['--identity-graphite', 'Grafite · texto secundário e legendas'],
  ]
    .map(([v, l]) => swatch(v, l))
    .join('');
  const status = [
    ['--success', 'Verde · em dia', 'text-success'],
    ['--success-soft', 'Verde suave', 'bg-success-soft'],
    ['--warning', 'Âmbar · atenção', 'text-warning'],
    ['--warning-soft', 'Âmbar suave', 'bg-warning-soft'],
    ['--destructive', 'Vermelho · atrasado', 'text-destructive'],
    ['--destructive-soft', 'Vermelho suave', 'bg-destructive-soft'],
  ]
    .map(([v, l, u]) => swatch(v, l, u))
    .join('');
  const charts = [1, 2, 3, 4, 5].map((n) => swatch(`--chart-${n}`, `Gráfico ${n}`, `bg-chart-${n}`)).join('');
  const body = `<h2>Cores</h2><p class="lead">As cores do SEEU seguem os papéis semânticos do Orvya. A escala <code>--identity-primary-*</code> também é usada em <code>blue-*</code> no Tailwind. Use o token semântico correspondente ao papel da cor.</p>
<h3>Cores da interface e da marca</h3><div class="grid">${brand}</div>
<h3>Escala primária</h3><div class="ramp">${ramp}</div>
<h3>Papéis semânticos</h3><div class="grid">${semantic}</div>
<h3>Status</h3><div class="grid">${status}</div>
<h3>Gráficos</h3><div class="grid">${charts}</div>`;
  mkdirSync(join(cardsOut, 'Colors'), { recursive: true });
  writeFileSync(join(cardsOut, 'Colors/Colors.html'), page('Colors', 'Cores', body, 1100));
}

// ---- Typography
{
  const sizes = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'].filter((s) => defined.has(`--text-${s}`));
  const rows = sizes
    .map((s) => {
      const u = util(`text-${s}`);
      return `<div class="row"><div class="k"><code>${u ?? `var(--text-${s})`}</code></div><div style="font-size:var(--text-${s});line-height:var(--text-${s}--line-height)">Ação de cobrança — Mercado Bom Preço</div></div>`;
    })
    .join('');
  const weights = [
    ['font-normal', 400],
    ['font-medium', 500],
    ['font-semibold', 600],
    ['font-bold', 700],
  ]
    .map(([c, w]) => {
      const u = util(c);
      return u
        ? `<div class="row"><div class="k"><code>${u}</code></div><div style="font-weight:${w}">Honorários contratuais · R$ 32.400,00</div></div>`
        : '';
    })
    .join('');
  const roles = [
    [
      'Título de página (PageHeader, font-heading)',
      'font-family:var(--font-heading);font-size:var(--text-2xl);font-weight:400;letter-spacing:-0.01em',
      'Processos',
    ],
    [
      'Título de modal (font-heading)',
      'font-family:var(--font-heading);font-size:var(--text-2xl);font-weight:400;letter-spacing:-0.01em',
      'Adicionar tarefa',
    ],
    [
      'Título de card e aba',
      'font-family:var(--font-heading);font-size:var(--text-base);font-weight:400;letter-spacing:-0.01em',
      'Dados do processo',
    ],
    [
      'Corpo (padrão do app)',
      'font-size:var(--text-sm)',
      'Cliente relatou atraso no pagamento das parcelas do contrato.',
    ],
    [
      'Cabeçalho de tabela',
      'font-size:var(--text-xs);font-weight:600;text-transform:uppercase;color:var(--muted-foreground)',
      'Distribuído em',
    ],
    [
      'Botão com fundo',
      'font-size:var(--text-xs);font-weight:600;text-transform:uppercase;letter-spacing:0.04375rem',
      'Adicionar tarefa',
    ],
    ['Texto auxiliar', 'font-size:var(--text-xs);color:var(--muted-foreground)', 'Atualizado às 18:38'],
  ]
    .map(([k, s, t]) => `<div class="row"><div class="k">${k}</div><div style="${s}">${t}</div></div>`)
    .join('');
  const body = `<h2>Tipografia</h2><p class="lead"><strong>Roboto</strong>, a fonte única, em textos, interface, dados e códigos, com algarismos tabulares (<code>font-sans</code> / <code>var(--font-sans)</code>, já aplicada ao corpo), e também em títulos, destaques e números grandes (<code>font-heading</code>, com o espaçamento de −1%). Arquivos Regular 400 (também os 500) e SemiBold 600 (também os 700), com as itálicas; ícones do Font Awesome Pro Regular em SVG, na escala de 16, 18, 20, 24, 32 e 40 px. Corpo padrão: <code>text-sm</code> (14px).</p>
<h3>Escala</h3>${rows}<h3>Pesos</h3>${weights}<h3>Papéis no app</h3>${roles}`;
  mkdirSync(join(cardsOut, 'Typography'), { recursive: true });
  writeFileSync(join(cardsOut, 'Typography/Typography.html'), page('Type', 'Tipografia', body, 1000));
}

// ---- Spacing
{
  const spaces = Array.from({ length: 13 }, (_, i) => `--space-${i}`).filter((v) => defined.has(v));
  const rows = spaces
    .map(
      (v) =>
        `<div class="row"><div class="k"><code>var(${v})</code></div><div style="height:12px;width:var(${v});background:var(--primary);border-radius:2px"></div><code data-v="${v}"></code></div>`,
    )
    .join('');
  const gaps = ['gap-1', 'gap-2', 'gap-3', 'gap-4', 'gap-6', 'gap-8', 'p-4', 'px-4', 'py-2']
    .map(util)
    .filter(Boolean);
  const radii = [
    ['--radius-sm', 'rounded-sm'],
    ['--radius-md', 'rounded-md'],
    ['--radius-lg', 'rounded-lg'],
    ['--radius-xl', 'rounded-xl'],
  ]
    .filter(([v]) => defined.has(v))
    .map(([v, c]) => {
      const u = util(c);
      return `<div class="sw" style="width:120px"><div class="c" style="background:var(--muted);border-radius:var(${v});margin:8px"></div><div class="m"><code>var(${v})</code>${u ? `<br><code>${u}</code>` : ''}</div></div>`;
    })
    .join('');
  const controls = ['--control-h-sm', '--control-h-md', '--control-h-lg']
    .filter((v) => defined.has(v))
    .map(
      (v) =>
        `<div class="row"><div class="k"><code>var(${v})</code></div><div style="height:var(${v});width:160px;border:1px solid var(--input);border-radius:var(--radius-control-md)"></div><code data-v="${v}"></code></div>`,
    )
    .join('');
  const body = `<h2>Espaçamento e raios</h2><p class="lead">Escala <code>--space-*</code> de <code>@orvya/tokens</code> (layout) e a escala Tailwind (<code>--spacing</code> = 4px: <code>${gaps.join('</code>, <code>')}</code>…). Componentes já trazem o próprio espaçamento; use isto no layout entre eles.</p>
<h3>--space-*</h3>${rows}<h3>Raios</h3><div style="display:flex;gap:12px;flex-wrap:wrap">${radii}</div><h3>Altura de controles</h3>${controls}
<script>for (const el of document.querySelectorAll('code[data-v]')) el.textContent = getComputedStyle(document.documentElement).getPropertyValue(el.dataset.v).trim();</script>`;
  mkdirSync(join(cardsOut, 'Spacing'), { recursive: true });
  writeFileSync(join(cardsOut, 'Spacing/Spacing.html'), page('Spacing', 'Espaçamento', body, 1100));
}

if (dropped.length)
  console.error(`build-foundations: dropped (not in compiled CSS): ${[...new Set(dropped)].join(', ')}`);
console.error(
  `build-foundations: tokens/ -> identity.css, layout.css, theme.css; components/foundations/ -> 3 cards`,
);
