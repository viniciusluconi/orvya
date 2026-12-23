import { api } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { appendFile, validateFiles, type FileLimits, type PickedFile } from '@/lib/files';

/**
 * Cada arquivo vai num envio próprio: a soma deles deixa de ter limite, o andamento aparece arquivo por arquivo e uma
 * falha não desfaz os que já entraram. O resultado é o mesmo do web, que cria um documento por arquivo.
 */
export const DOCUMENT_LIMITS = { maxBytesTotal: Infinity } satisfies FileLimits;

/** Confere os arquivos escolhidos. Além dos limites do web, recusa o vazio, que abriria em branco. */
export function checkFiles(files: PickedFile[], limits: FileLimits = DOCUMENT_LIMITS) {
  const { accepted, messages } = validateFiles(
    files.filter((file) => file.size > 0),
    limits,
  );
  const empty = files.filter((file) => file.size <= 0).map((file) => `${file.name}: o arquivo está vazio.`);
  return { accepted, messages: [...empty, ...messages] };
}

/** Descrição sugerida: o nome do arquivo, quando é um só. */
export const suggestedDescription = (files: PickedFile[]) =>
  files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : '';

export interface UploadResult {
  sent: PickedFile[];
  /** Continuam no formulário, para tentar de novo. */
  left: PickedFile[];
  /** Por que parou; vazio quando tudo entrou ou quando a pessoa cancelou. */
  error?: unknown;
}

/** Envia os arquivos um a um, com os mesmos campos. Para na primeira falha que atingiria também os seguintes. */
export async function uploadDocuments(
  files: PickedFile[],
  fields: Record<string, string | null | undefined>,
  { signal, onSending }: { signal: AbortSignal; onSending: (file: PickedFile, sent: PickedFile[]) => void },
): Promise<UploadResult> {
  const sent: PickedFile[] = [];
  const refused: PickedFile[] = [];
  let error: unknown;
  for (const [index, file] of files.entries()) {
    if (signal.aborted) return { sent, left: [...refused, ...files.slice(index)], error };
    onSending(file, [...sent]);
    try {
      await api.upload('/documents', documentForm('files', file, fields), file.size, { signal });
      sent.push(file);
    } catch (failure) {
      if (signal.aborted) return { sent, left: [...refused, ...files.slice(index)], error };
      error = failure;
      // Só o tamanho é problema de um arquivo; o resto (internet, acesso, vínculos) se repetiria em cada um.
      if (!(failure instanceof ApiError && failure.status === 413))
        return { sent, left: [...refused, ...files.slice(index)], error };
      refused.push(file);
    }
  }
  return { sent, left: refused, error };
}

/** Arquivo e campos de texto no formato de envio. Campo vazio desvincula; ausente não vai. */
export function documentForm(
  name: 'files' | 'file',
  file: PickedFile,
  fields: Record<string, string | null | undefined>,
) {
  const form = new FormData();
  appendFile(form, name, file);
  for (const [field, value] of Object.entries(fields))
    if (value !== undefined) form.append(field, value ?? '');
  return form;
}
