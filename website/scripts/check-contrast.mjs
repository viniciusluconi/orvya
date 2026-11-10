// Lint estático de pares semânticos; não substitui medições do estilo computado ou auditoria WCAG.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { flattenTokens, resolveTokenValues } from '../../../packages/tokens/resolve.mjs';
const root = resolve(import.meta.dirname, '..');
const paths = ['public/orvya-identity.css', 'public/orvya-tokens.css', '../web/src/styles/shadcn.css', '../../packages/ui/promotions/black-november.css'];
const [identity, website, app, campaign] = await Promise.all(paths.map(path => readFile(resolve(root, path), 'utf8')));
const catalog = resolveTokenValues(flattenTokens(JSON.parse(await readFile(resolve(root, '../../packages/tokens/tokens.json'), 'utf8'))));
const email = Object.fromEntries(Object.entries(catalog).map(([key, color]) => [`--${key}`, color]));
const parse = css => Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)].map(match => [match[1], match[2].trim()]));
const [appLight, appDark] = app.split('.dark {');
// Nomes como --color-secondary têm papéis diferentes: o website define texto;
// no app, o Tailwind reserva esse nome para um preenchimento. Os pares de texto
// do website devem usar sua própria definição, sem importar o alias de fundo.
const light = { ...parse(appLight), ...parse(identity), ...parse(website), ...parse(campaign) };
const dark = { ...light, ...parse(appDark) };
function value(name, tokens, visiting = new Set()) {
  if (/^#[\da-f]{6}$/i.test(name)) return name;
  if (!tokens[name] || visiting.has(name)) throw Error(`Cor ausente ou circular: ${name}`);
  visiting.add(name);
  const current = tokens[name];
  const alias = /^var\((--[\w-]+)\)$/.exec(current);
  if (alias) return value(alias[1], tokens, visiting);
  if (/^#[\da-f]{6}$/i.test(current)) return current;
  // Neutros do tema são acromáticos: L³ é a luminância linear dos três canais.
  const neutral = /^oklch\(([\d.]+) 0 0\)$/.exec(current);
  if (neutral) {
    const linear = Number(neutral[1]) ** 3;
    const channel = Math.round(255 * (linear <= .0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - .055));
    return '#' + channel.toString(16).padStart(2, '0').repeat(3);
  }
  throw Error(`Formato não coberto pelo lint: ${name} = ${current}`);
}
function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
const pairs = [
  ['Texto principal', '--color-text', '--gray-white'],
  ['Texto secundário', '--color-secondary', '--gray-white'],
  ['Link', '--primary-text', '--background'],
  ['Link em superfície clara', '--primary-text', '--identity-primary-50'],
  ['Link hover', '--primary-text-hover', '--background'],
  ['Sidebar ativo em hover', '--primary-text', '--sidebar-accent'],
  ['Ação primária', '--primary-foreground', '--primary-action'],
  ['Ação hover', '--primary-foreground', '--primary-hover'],
  ['Ação pressionada', '--primary-foreground', '--primary-active'],
  ['Aviso informativo', '--primary-foreground', '--primary-action'],
  ['Badge informativo', '--primary-soft-foreground', '--primary-soft'],
  ['Seleção de texto', '--selection-foreground', '--selection'],
  ['Hero texto', '--site-on-strong', '--site-hero-start'],
  ['Hero apoio', '--site-on-strong-muted', '--site-hero-start'],
  ['Hero rótulo', '--blue-200', '--site-hero-start'],
  ['Hero final', '--site-on-strong-muted', '--site-hero-end'],
  ['Campanha apoio no gradiente', '--bn-muted', '--bn-pink'],
  ['Campanha ação', '--bn-ink', '--bn-lime'],
  ['Rodapé', '--site-footer-link', '--site-footer'],
  ['Destaque em fundo escuro', '--site-accent', '--site-dark'],
  ['Destaque no fundo mais escuro', '--site-accent', '--site-dark-deep'],
  ['Ação em fundo escuro', '--site-accent-ink', '--site-accent'],
  ['Ação em fundo escuro, hover', '--site-accent-ink', '--site-accent-hover'],
  ['Texto em cartão sólido', '--site-on-strong', '--site-card-strong'],
  ['Texto em cartão sólido, hover', '--site-on-strong', '--site-card-strong-hover'],
  ['Rótulo em cartão sólido', '--blue-200', '--site-card-strong'],
  ['Texto das camadas antes de acender', '--blue-300', '--site-dark'],
  ['Economia', '--color-success-900', '--color-success-100'],
  ['Foco sólido', '--focus-outline', '--background', 3],
  ['Foco no hero', '--site-on-strong', '--site-hero-start', 3],
  ['Foco no rodapé', '--site-on-strong', '--site-footer', 3],
];
const darkPairs = [
  ['Link escuro', '--primary-text', '--background'],
  ['Link sobre card escuro', '--primary-text', '--card'],
  ['Link hover escuro', '--primary-text-hover', '--background'],
  ['Ação escura', '--primary-foreground', '--primary-action'],
  ['Ação hover escura', '--primary-foreground', '--primary-hover'],
  ['Badge escuro', '--primary-soft-foreground', '--primary-soft'],
  ['Seleção escura', '--selection-foreground', '--selection'],
  ['Foco sólido escuro', '--ring', '--background', 3],
];
const emailPairs = [
  ['E-mail: texto', '--email-text', '--email-surface'],
  ['E-mail: texto de apoio', '--email-muted', '--email-surface'],
  ['E-mail: rodapé externo', '--email-muted', '--email-background'],
  ['E-mail: link', '--identity-primary-text', '--email-surface'],
  ['E-mail: ação', '--identity-primary-foreground', '--identity-primary-action'],
  ['E-mail: ação hover', '--identity-primary-foreground', '--identity-primary-hover'],
  ['E-mail: código', '--email-subtle-text', '--email-subtle'],
  ['E-mail: nota', '--email-muted', '--email-subtle'],
];
const measure = (pairs, tokens, theme) => pairs.map(([label, foregroundToken, backgroundToken, minimum = 4.5]) => {
  const foreground = value(foregroundToken, tokens), background = value(backgroundToken, tokens);
  const a = luminance(foreground), b = luminance(background), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  return { label, theme, foregroundToken, backgroundToken, foreground, background, ratio: Number(ratio.toFixed(6)), minimum, passes: ratio >= minimum };
});
const report = [...measure(pairs, light, 'light'), ...measure(darkPairs, dark, 'dark'), ...measure(emailPairs, email, 'email-light')];
await writeFile(resolve(root, 'qa-contraste.json'), JSON.stringify({ method: 'Cálculo sRGB estático dos tokens; neutros OKLCH convertidos para sRGB. Não valida overlays, alfa, imagens ou estado computado.', pairs: report }, null, 2) + '\n');
const failed = report.filter(pair => !pair.passes);
console.log(`lint-palette-contrast: ${report.length} pares semânticos, ${failed.length} falhas`);
if (failed.length) { console.error(JSON.stringify(failed, null, 2)); process.exitCode = 1; }
