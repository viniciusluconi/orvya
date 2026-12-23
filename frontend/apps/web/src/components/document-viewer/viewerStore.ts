import { api } from '@/lib/api';

/** O que o visualizador abre: o nome mostrado (e usado ao baixar) e como ler o arquivo. */
export interface DocumentViewerSource {
  /** Nome no cabeçalho; também o nome do arquivo baixado quando a API não manda outro. */
  name: string;
  /** Lê o arquivo (pela API, já autenticada). */
  load: (signal: AbortSignal) => Promise<{ blob: Blob; name?: string; type?: string | null }>;
  /**
   * Endereço da mesma origem que mostra o arquivo `inline` numa aba nova, para imprimir pelo leitor do navegador (um
   * blob: abriria em branco, barrado pela CSP herdada). Sem ele, o botão "Abrir em nova aba" não aparece.
   */
  tabUrl?: string;
  /** Liga o botão Editar nos .docx: o arquivo que o editor (ONLYOFFICE) abre e grava por cima. */
  edit?: DocEditTarget;
  /** Depois de gravar a edição: a tela de origem atualiza a lista (tamanho, data). */
  onSaved?: () => void;
}

/** Arquivo editável: documento (Documentos) ou anexo de atividade, de lançamento financeiro ou de despesa. */
export type DocEditTarget =
  | { type: 'document'; id: string }
  | { type: 'activityAttachment'; id: string; attachmentId: string }
  | { type: 'entryAttachment' | 'expenseAttachment'; id: string; index: number; attachmentId?: string };

export type Kind = 'pdf' | 'docx' | 'image' | 'other';

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Se o visualizador sabe mostrar o arquivo, pelo nome ou pelo tipo: PDF, Word (.docx) e imagens. Os demais (planilhas,
 * .doc antigo, XML) continuam sendo baixados direto.
 */
export function canViewDocument(name?: string | null, type?: string | null) {
  const n = name?.toLowerCase() ?? '';
  const t = type?.toLowerCase() ?? '';
  return (
    n.endsWith('.pdf') ||
    n.endsWith('.docx') ||
    IMAGE_NAME.test(n) ||
    t === 'application/pdf' ||
    t === DOCX_TYPE ||
    /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(t)
  );
}

/** O tipo pelo conteúdo (assinatura do arquivo), com o nome e o tipo da resposta só para desempatar. */
export async function kindOf(blob: Blob, name: string, type: string | null | undefined): Promise<Kind> {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  if (new TextDecoder('latin1').decode(head).includes('%PDF-')) return 'pdf';
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  const t = type?.toLowerCase() ?? '';
  if (zip && (/\.docx$/i.test(name) || t.startsWith(DOCX_TYPE))) return 'docx';
  if (t.startsWith('image/') && !t.includes('svg')) return 'image';
  if (IMAGE_NAME.test(name)) return 'image';
  return 'other';
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Um visualizador por vez, para o app inteiro: as telas pedem por `openDocumentViewer` e o `DocumentViewerHost`
// (montado uma vez em main.tsx) desenha.
let current: (DocumentViewerSource & { key: number }) | null = null;
export const getCurrentDocument = () => current;
let counter = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
export const subscribeDocumentViewer = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Abre o visualizador de documentos em tela cheia, por cima da tela atual. */
export function openDocumentViewer(source: DocumentViewerSource) {
  current = { ...source, key: ++counter };
  emit();
}

export function closeDocumentViewer() {
  current = null;
  emit();
}

/**
 * Abre no visualizador um arquivo servido pela API (caminho sem o /api/v1, como em `api.download`). `tab` liga o botão
 * "Abrir em nova aba" pelo mesmo endereço, para imprimir; `edit` liga o botão Editar nos .docx.
 */
export function viewApiFile(
  path: string,
  options: {
    name: string;
    query?: Record<string, string>;
    tab?: boolean;
    edit?: DocEditTarget;
    onSaved?: () => void;
  },
) {
  const qs = options.query ? `?${new URLSearchParams(options.query)}` : '';
  openDocumentViewer({
    name: options.name,
    load: (signal) => api.file(path, options.query, options.name, signal),
    tabUrl: options.tab ? `/api/v1${path}${qs}` : undefined,
    edit: options.edit,
    onSaved: options.onSaved,
  });
}

