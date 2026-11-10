import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, Packer, Paragraph } from 'docx';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { docxToPdf } from './docx-pdf';

let dir: string;
const saved = { LIBREOFFICE_PATH: process.env.LIBREOFFICE_PATH, ENCRYPTION_KEY: process.env.ENCRYPTION_KEY };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orvya-conversor-'));
  // Conversor falso: devolve no "PDF" o ambiente que recebeu.
  const fake = join(dir, 'libreoffice');
  await writeFile(fake, '#!/bin/sh\nfor last; do :; done\n{ printf "%%PDF-1.7\\n"; env; } > "$(dirname "$last")/document.pdf"\n');
  await chmod(fake, 0o755);
  process.env.LIBREOFFICE_PATH = fake;
  process.env.ENCRYPTION_KEY = 'segredo-que-nao-pode-sair';
});
afterEach(async () => {
  process.env.LIBREOFFICE_PATH = saved.LIBREOFFICE_PATH;
  process.env.ENCRYPTION_KEY = saved.ENCRYPTION_KEY;
  await rm(dir, { recursive: true, force: true });
});

it('não entrega ao conversor o ambiente da API', async () => {
  const bytes = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Contrato')] }] }));
  const env = (await docxToPdf(bytes)).toString();
  expect(env).toContain('PATH=');
  expect(env).not.toContain('segredo-que-nao-pode-sair');
  expect(env).not.toContain('ENCRYPTION_KEY');
  expect(env).not.toContain('DATABASE_URL');
});
