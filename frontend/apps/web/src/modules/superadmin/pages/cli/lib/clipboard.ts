import { scopeRoot } from '../kit/scope';
import { toast } from './toast';

/** Copia o texto para a área de transferência; falso quando nenhum dos dois jeitos do navegador deixa. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Navegador de dentro de outro aplicativo costuma não ter o jeito novo: o antigo copia um campo selecionado.
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    const focused = document.activeElement as HTMLElement | null;
    (focused?.closest('[role=dialog]') ?? scopeRoot()).append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      focused?.focus();
    }
  }
}

/** O que há para colar: arquivos (a imagem de um print, por exemplo) ou texto. */
export interface Pasted {
  text: string;
  files: File[];
}

/**
 * O que veio no evento de colar. O Word e o Excel mandam o texto junto com uma imagem dele: vale o texto. O arquivo copiado de uma
 * pasta vem com o próprio nome como texto: vale o arquivo.
 */
export function pastedOf(data: DataTransfer | null): Pasted {
  const text = data?.getData('text/plain') ?? '';
  const files = [...(data?.files ?? [])];
  const names = files.map((file) => file.name).join('\n');
  const named = text.trim().replace(/\r\n?/g, '\n') === names;
  return !text.trim() || named ? { text: files.length ? '' : text, files } : { text, files: [] };
}

/** O que está na área de transferência, fora do evento de colar; o navegador pode perguntar à pessoa ou recusar. */
export async function readClipboard(): Promise<Pasted> {
  if (!navigator.clipboard.read) return { text: await navigator.clipboard.readText(), files: [] };
  const files: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    if (item.types.includes('text/plain')) {
      const text = await (await item.getType('text/plain')).text();
      if (text.trim()) return { text, files: [] };
    }
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) files.push(new File([await item.getType(type)], `imagem.${type.slice(6)}`, { type }));
  }
  return { text: '', files };
}

/** Copia o texto e confirma no toast ("Token copiado."); sem permissão, explica como copiar. */
export async function copyText(text: string, what: string): Promise<void> {
  if (await writeClipboard(text)) toast(`${what} copiado.`);
  else toast('Não foi possível copiar. Selecione o texto e copie.', 'error');
}
