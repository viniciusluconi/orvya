#!/usr/bin/env node
// Gera os derivados da identidade visual a partir dos arquivos oficiais (docs/identidade-visual/arquivos-da-marca):
// favicon e ícone do aplicativo, SVGs públicos da marca, PNGs 2x dos e-mails (logo, símbolo e ícones dos modelos) e o
// logo dos PDFs do engine. Os derivados usam os traçados originais e as cores do app.
//
// Precisa do sharp (librsvg), que ainda vem nas dependências do engine só por causa deste script. Na raiz do
// repositório, com a imagem do engine da versão em uso (APP_VERSION do .env):
//   docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/repo" -w /repo --entrypoint node "orvya-php/engine:$(sed -n 's/^APP_VERSION=//p' .env)" scripts/tools/brand-assets.cjs
'use strict';
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { dirname, join } = require('node:path');

const sharp = require(require.resolve('sharp', { paths: [process.cwd(), '/app/node_modules', join(__dirname, '../../services/engine/node_modules')] }));
const ROOT = join(__dirname, '../..');
const SRC = join(ROOT, 'docs/identidade-visual/arquivos-da-marca');
/** Remove os metadados C2PA (manifesto em base64) e os atributos que só servem a eles. */
const strip = (svg) => svg.replace(/<metadata>[\s\S]*?<\/metadata>/g, '').replace(/\s+xmlns:c2pa="[^"]*"/, '').trim() + '\n';
const out = (file, data) => {
  const target = join(ROOT, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`${file} (${data.length} bytes)`);
};
const png = async (file, svg, width, height) => out(file, await sharp(Buffer.from(svg), { density: 72 * 8 }).resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9, palette: false }).toBuffer());


/** Ícones dos modelos de e-mail: traço de 1,8 em grade de 24, como no template base da identidade. */
const ICONS = {
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  document: '<path d="M7 3.5h7l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/><path d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h5"/>',
  publication: '<path d="M4.5 5.5h11V18a2 2 0 0 0 2 2H6.5a2 2 0 0 1-2-2z"/><path d="M15.5 9h3a1.5 1.5 0 0 1 1.5 1.5V18a2 2 0 0 1-4 0M7.5 9h5M7.5 12.5h5M7.5 16h3"/>',
  money: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
  access: '<path d="M13.5 4.5H18a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-4.5"/><path d="M10 8l4 4-4 4M14 12H4.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2.5"/>',
  office: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17"/>',
  task: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12.25l2.5 2.5 4.5-5"/>',
  notification: '<path d="M18 16.5H6l1.25-1.75V10.5a4.75 4.75 0 0 1 9.5 0v4.25z"/><path d="M10.25 19.5a1.9 1.9 0 0 0 3.5 0"/>',
  operation: '<rect x="4" y="4.5" width="16" height="6.5" rx="2"/><rect x="4" y="13" width="16" height="6.5" rx="2"/><path d="M8 7.75h.01M8 16.25h.01"/>',
};
const stroke = (color, width = 1.8) => `fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;

(async () => {
  const { flattenTokens, resolveTokenValues } = await import('../../frontend/packages/tokens/resolve.mjs');
  const colors = resolveTokenValues(flattenTokens(require('../../frontend/packages/tokens/tokens.json')));
  const read = (file) => strip(readFileSync(join(SRC, file), 'utf8'))
    .replaceAll('fill="#007EBD"', `fill="${colors['identity-brand']}"`)
    .replaceAll('fill="#FFFFFF"', `fill="${colors['identity-primary-foreground']}"`);
  const logo = read('logo/orvya-logo-azul.svg');
  const logoWhite = read('logo/orvya-logo-branco.svg');
  const symbol = read('simbolo/orvya-simbolo-azul.svg');
  const symbolWhite = read('simbolo/orvya-simbolo-branco.svg');
  const profile = read('perfil-redes/orvya-perfil-azul.svg');

  // Favicon: símbolo sem fundo em Azul Orvya, centrado num quadrado (o arquivo oficial tem 2139 × 2166).
  const square = (svg) => svg.replace(/viewBox="0 0 2139.01 2165.67" width="[^"]+" height="[^"]+"/, 'viewBox="-13.33 0 2165.67 2165.67" width="32" height="32"');
  out('frontend/apps/web/public/favicon.svg', square(symbol));
  await png('frontend/apps/web/public/favicon.png', square(symbol), 96, 96);
  // Ícone do aplicativo (iOS arredonda os cantos sozinho): fundo Azul Orvya inteiro e símbolo branco com 54% da largura.
  await png('frontend/apps/web/public/apple-touch-icon.png', profile, 180, 180);

  // SVGs públicos (mesmos nomes de antes, agora com a arte oficial).
  out('frontend/apps/web/public/brand/orvya-logo.svg', logo);
  out('frontend/apps/web/public/brand/orvya-logo-white.svg', logoWhite);
  out('frontend/apps/web/public/brand/orvya-symbol-white.svg', symbolWhite);

  // E-mails: PNG em 2x. Logo horizontal de 132 px, símbolo de 20 px no rodapé, ícone do modelo em quadro Céu de 48 px
  // com o mesmo raio nos quatro cantos (ícone em Marinho) e cadeado de 18 px em Azul Profundo no aviso de segurança.
  await png('backend/resources/orvya/brand/orvya-logo.png', logo, 264, 77);
  await png('backend/resources/orvya/brand/orvya-symbol.png', symbol, 40, 40);
  for (const [name, icon] of Object.entries(ICONS)) {
    const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="96" height="96"><rect width="48" height="48" rx="14" fill="${colors['identity-sky']}"/><g transform="translate(12 12)" ${stroke(colors['identity-navy'])}>${icon}</g></svg>`;
    await png(`backend/resources/orvya/brand/email/${name}.png`, tile, 96, 96);
  }
  await png('backend/resources/orvya/brand/email/security.png', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="36" height="36"><g ${stroke(colors['identity-deep'])}>${ICONS.lock}</g></svg>`, 36, 36);

  // PDFs do engine (planilha de cálculos e relatórios): logo horizontal em Azul Orvya.
  await png('services/engine/public/brand/orvya-logo.png', logo, 1037, 302);
})().catch((error) => { console.error(error); process.exit(1); });
