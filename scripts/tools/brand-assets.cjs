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
/** Cadeado do aviso de segurança dos e-mails (traço de 24 px). */
const LOCK = '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2.5"/>';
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

  // E-mails: PNG em 2x. Logo horizontal de 132 px, símbolo de 20 px no rodapé e cadeado de 18 px em Azul Profundo no
  // aviso de segurança. O destaque sobre Marinho não tem ícone.
  await png('backend/resources/orvya/brand/orvya-logo.png', logo, 264, 77);
  await png('backend/resources/orvya/brand/orvya-symbol.png', symbol, 40, 40);
  await png('backend/resources/orvya/brand/email/security.png', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="36" height="36"><g ${stroke(colors['identity-deep'])}>${LOCK}</g></svg>`, 36, 36);

  // PDFs do engine (planilha de cálculos e relatórios): logo horizontal em Azul Orvya.
  await png('services/engine/public/brand/orvya-logo.png', logo, 1037, 302);
})().catch((error) => { console.error(error); process.exit(1); });
