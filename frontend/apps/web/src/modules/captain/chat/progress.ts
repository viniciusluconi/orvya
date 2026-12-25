import type { ChatMessage } from './api';

/**
 * Progresso de uma resposta do Assistente, montado na tela a partir dos eventos que chegam: a etapa inicial, uma etapa por
 * tipo de consulta (consultas seguidas do mesmo tipo viram uma etapa só) e "Escrevendo" quando o texto começa. Só existe
 * enquanto a resposta chega; o tempo de cada etapa é o do relógio de quem pergunta.
 */
export interface ProgressStep {
  label: string;
  startedAt: number;
  endedAt: number | null;
}

export interface Progress {
  startedAt: number;
  steps: ProgressStep[];
}

/** Etapa em que o texto da resposta está chegando. */
export const WRITING = 'Escrevendo';

/** A partir daqui, o progresso avisa que está demorando e lembra que dá para parar. */
export const SLOW_AFTER_MS = 15_000;

/**
 * Nome da etapa de cada consulta, na linguagem do escritório; as consultas de um mesmo assunto (prazos e o cálculo do
 * prazo, buscar e ler um contato) ficam na mesma etapa. Sem nome aqui, vale o rótulo que o servidor mandou.
 */
const PHASES: Record<string, string> = {
  buscar_processos: 'Procurando o processo',
  panorama_processos: 'Contando os processos',
  ver_processo: 'Lendo o processo',
  listar_documentos_dos_andamentos: 'Buscando os documentos no tribunal',
  ler_documento_do_andamento: 'Lendo os documentos do processo',
  ler_arquivo: 'Lendo os documentos do processo',
  listar_prazos: 'Conferindo prazos',
  calcular_prazo: 'Conferindo prazos',
  buscar_contatos: 'Lendo a ficha do contato',
  ver_contato: 'Lendo a ficha do contato',
  buscar_atividades: 'Conferindo a agenda',
  ver_atividade: 'Conferindo a agenda',
  buscar_documentos: 'Lendo os documentos',
  ver_documento: 'Lendo os documentos',
  listar_publicacoes: 'Lendo as publicações',
  ver_publicacao: 'Lendo as publicações',
  resumo_financeiro: 'Consultando o financeiro',
  propor_atividade: 'Preparando a atividade',
  fazer_em_lote: 'Preparando as alterações',
  gerar_documento: 'Gerando o documento',
  listar_modelos: 'Lendo os modelos do escritório',
  ver_modelo: 'Lendo os modelos do escritório',
};

export function phaseOf(tool: string, label: string): string {
  if (PHASES[tool]) return PHASES[tool];
  if (/^(criar|editar|mudar|excluir)_/.test(tool)) return 'Preparando a alteração';
  return label || 'Consultando o escritório';
}

export function startProgress(label: string, now = Date.now()): Progress {
  return { startedAt: now, steps: [{ label, startedAt: now, endedAt: null }] };
}

/** Progresso de uma resposta que segue no servidor e esta tela só acompanha: a etapa em que ela está, desde o começo. */
export function followProgress(message: ChatMessage): Progress {
  const at = Date.parse(message.startedAt ?? message.createdAt ?? '');
  const last = message.parts.at(-1);
  const label =
    last?.type === 'text' ? WRITING : last?.type === 'tool' ? phaseOf(last.name, last.label) : 'Entendendo o pedido';
  return startProgress(label, Number.isNaN(at) ? Date.now() : at);
}

/** Passa para a etapa `label`, fechando a atual; na mesma etapa, nada muda (devolve o mesmo objeto). */
export function advance(progress: Progress, label: string, now = Date.now()): Progress {
  const last = progress.steps.at(-1);
  if (last?.label === label) return progress;
  return {
    ...progress,
    steps: [
      ...progress.steps.map((s) => (s.endedAt === null ? { ...s, endedAt: now } : s)),
      { label, startedAt: now, endedAt: null },
    ],
  };
}

/** "8 s", "1 min 05 s". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total} s`;
  const min = Math.floor(total / 60);
  return `${min} min ${String(total % 60).padStart(2, '0')} s`;
}

/** Hora da fala, "14:32". */
export function timeOf(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/** Separador de dia entre as falas: "Hoje", "Ontem" ou "8 de dezembro" (com o ano, se for de outro ano). */
export function dayLabel(iso: string | null, now = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(at)) / 86_400_000);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Ontem';
  return at.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'long',
    ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}
