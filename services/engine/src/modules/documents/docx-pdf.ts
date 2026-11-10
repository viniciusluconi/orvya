import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Errors } from '../../core/errors';
import { assertPassiveDocx, DocxReadError } from './docx';

const exec = promisify(execFile);
const binary = () => process.env.LIBREOFFICE_PATH || '/usr/bin/libreoffice';
export async function pdfAvailable() {
  try { await access(binary()); return true; } catch { return false; }
}
/** O conversor processa arquivo de terceiros: recebe só o necessário para rodar, nenhum segredo da API. */
const converterEnv = (dir: string): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
  LANG: process.env.LANG || 'C.UTF-8',
  ...(process.env.LC_ALL ? { LC_ALL: process.env.LC_ALL } : {}),
  ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
  HOME: dir,
  TMPDIR: dir,
});
let converting = 0;
/** Converte o DOCX preenchido, mantendo páginas, tabelas, imagens e cabeçalhos. */
export async function docxToPdf(buffer: Buffer): Promise<Buffer> {
  // Uploaded signature documents also reach this converter, without going through
  // the template compiler. Never let active relationships reach LibreOffice.
  try { assertPassiveDocx(buffer); }
  catch (error) {
    if (error instanceof DocxReadError) throw Errors.rule('INVALID_DOCUMENT', error.message);
    throw error;
  }
  if (!(await pdfAvailable())) throw Errors.rule('PDF_UNAVAILABLE', 'A conversão para PDF está indisponível. Use Word (.docx).');
  if (converting >= 2) throw Errors.rateLimited('Há documentos sendo convertidos. Tente novamente em instantes.');
  converting++;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), 'orvya-document-'));
    await writeFile(join(dir, 'document.docx'), buffer, { mode: 0o600 });
    await exec(binary(), [`-env:UserInstallation=file://${dir}/profile`, '--headless', '--nologo', '--nodefault', '--norestore', '--convert-to', 'pdf', '--outdir', dir, join(dir, 'document.docx')], { timeout: 60000, maxBuffer: 1024 * 1024, env: converterEnv(dir) });
    const result = await readFile(join(dir, 'document.pdf'));
    if (result.subarray(0, 4).toString() !== '%PDF') throw new Error('PDF inválido');
    return result;
  } catch (e) {
    throw Errors.rule('PDF_CONVERSION_FAILED', 'Não foi possível converter o documento para PDF. Tente Word (.docx).');
  } finally {
    converting--;
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
