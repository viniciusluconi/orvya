#!/usr/bin/env bash
# Reproduz o defeito do URL.canParse e mostra o efeito do patch proposto no zod 4.6.7 (cópia do harness da revisão).
set -eu
ZOD=/root/orvya-php/review/contratos-rotina/harness/node_modules/zod
SCRIPT=$(mktemp --suffix=.cjs)
cat > "$SCRIPT" <<'JS'
const { z } = require('/zod');
if (process.argv[2] === 'patch') URL.canParse = (input, base) => { try { new URL(input, base); return true; } catch { return false; } };
const url = z.string().url();
let falhou = null;
for (let i = 0; i < 50000; i++) { url.safeParse('https://a' + i + '.com'); if (!url.safeParse('https://é.com').success) { falhou = i; break; } }
console.log(process.version, process.argv[2] === 'patch' ? 'com o patch:' : 'sem o patch:', falhou === null ? 'z.string().url() estável em 50000 validações' : `z.string().url() recusou https://é.com após ${falhou} validações`);
JS
for img in node:20-bookworm-slim node:22-bookworm-slim node:24-bookworm-slim; do
  for mode in sem patch; do docker run --rm -v "$ZOD":/zod:ro -v "$SCRIPT":/t.cjs:ro "$img" node /t.cjs "$mode"; done
done
rm -f "$SCRIPT"
