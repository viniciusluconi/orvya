/**
 * Tipos do AI SDK (pacote `ai`) que os componentes do AI Elements usam, definidos aqui: o Assistente não usa o SDK — a
 * conversa vem do servidor do Orvya (SSE próprio) —, então o app não precisa do pacote só pelos tipos. Mesmos nomes e
 * formatos do AI SDK 6/7, para os componentes continuarem iguais aos do registro (registry.ai-sdk.dev).
 */

/** Arquivo de uma mensagem (anexo): `url` é um blob:, data: ou https:. */
export interface FileUIPart {
  type: 'file';
  mediaType: string;
  filename?: string;
  url: string;
}

/** Quem fala na mensagem. */
export type UIMessageRole = 'system' | 'user' | 'assistant';

/** Situação da conversa: pronta, pedido enviado, resposta chegando ou erro. */
export type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error';

/** Situação de uma chamada de ferramenta, da entrada à saída (com a pausa para a pessoa aprovar). */
export type ToolState =
  | 'input-streaming'
  | 'input-available'
  | 'approval-requested'
  | 'approval-responded'
  | 'output-available'
  | 'output-error'
  | 'output-denied';

/** Pedido de aprovação de uma ferramenta: sem `approved` enquanto espera a resposta da pessoa. */
export type ToolApproval =
  | { id: string; approved?: never; reason?: never }
  | { id: string; approved: boolean; reason?: string }
  | undefined;
