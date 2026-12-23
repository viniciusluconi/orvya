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

/** Copia o texto e confirma no toast ("Token copiado."); sem permissão, explica como copiar. */
export async function copyText(text: string, what: string): Promise<void> {
  if (await writeClipboard(text)) toast(`${what} copiado.`);
  else toast('Não foi possível copiar. Selecione o texto e copie.', 'error');
}
