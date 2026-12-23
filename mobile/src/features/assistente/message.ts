import { splitSources, type Source } from './sources';
import { isInternal } from './steps';
import type {
  ActivityKind,
  ActivityProposal,
  Approval,
  DraftProposal,
  FileProposal,
  Message,
  Part,
  Proposal,
  TextPart,
  ToolPart,
} from './types';

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; tools: ToolPart[] }
  | { kind: 'approval'; name: string; approval: Approval };

/**
 * A resposta na ordem em que chegou: texto, consultas seguidas num bloco só de etapas e cada alteração pedida num cartão
 * de confirmação.
 */
export function toSegments(parts: Part[]): Segment[] {
  const segments: Segment[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      if (part.text.trim()) segments.push({ kind: 'text', text: part.text });
    } else if (part.type === 'tool') {
      const last = segments.at(-1);
      if (part.approval) segments.push({ kind: 'approval', name: part.name, approval: part.approval });
      else if (last?.kind === 'tools') last.tools.push(part);
      else segments.push({ kind: 'tools', tools: [part] });
    }
  }
  return segments;
}

/** Texto inteiro da resposta, sem a lista de fontes, para copiar e compartilhar. */
export function answerText(message: Message): string {
  const parts = message.parts.filter((part): part is TextPart => part.type === 'text');
  const text = parts.length ? parts.map((part) => part.text).join('\n\n') : message.content;
  return splitSources(text).text.trim();
}

export const approvalsOf = (message: Message): Approval[] =>
  message.parts.flatMap((part) => (part.type === 'tool' && part.approval ? [part.approval] : []));

/** Alterações que ainda esperam a pessoa. Sem `callId`, a resposta não terminou de ser gravada. */
export const pendingOf = (message: Message) =>
  approvalsOf(message).filter(
    (approval): approval is Approval & { callId: string } =>
      approval.state === 'requested' && !!approval.callId,
  );

/** Quem segue a conversa sem responder descarta os pedidos: o servidor faz o mesmo, e nada é gravado. */
export function skipApprovals(message: Message): Message {
  if (!approvalsOf(message).some((approval) => approval.state === 'requested')) return message;
  return {
    ...message,
    parts: message.parts.map((part) =>
      part.type === 'tool' && part.approval?.state === 'requested'
        ? { ...part, summary: 'Não confirmada', approval: { ...part.approval, state: 'skipped' } }
        : part,
    ),
  };
}

/** O que o Assistente faz agora, embaixo do que já chegou. */
export type Activity =
  | { kind: 'thinking' }
  /** Uma consulta terminou e a próxima parte ainda não veio. */
  | { kind: 'working'; label: string }
  /** O texto parou de chegar no meio. */
  | { kind: 'writing' }
  /** A própria etapa em curso já mostra. */
  | { kind: 'none' };

export function activityOf(message: Message, resuming: string | null): Activity {
  const last = message.parts.at(-1);
  if (message.parts.every((part) => part.type === 'tool' && isInternal(part))) return { kind: 'thinking' };
  if (last?.type === 'text') return { kind: 'writing' };
  if (last?.type !== 'tool') return { kind: 'none' };
  if (last.approval) return { kind: 'working', label: resuming ?? 'Retomando a resposta' };
  return last.summary !== null || isInternal(last)
    ? { kind: 'working', label: 'Analisando os resultados' }
    : { kind: 'none' };
}

export type ReadyDocument = FileProposal | DraftProposal;

export const isDocument = (proposal: Proposal): proposal is ReadyDocument =>
  proposal.type === 'FILE' || proposal.type === 'DOCUMENT';

const ACTIVITIES = new Set<string>(['DEADLINE', 'TASK', 'HEARING', 'EVENT'] satisfies ActivityKind[]);
export const isActivity = (proposal: Proposal): proposal is ActivityProposal => ACTIVITIES.has(proposal.type);

/** Nome estável do documento: a resposta troca de id quando termina, o documento não. */
export const documentKey = (document: ReadyDocument) =>
  document.type === 'FILE'
    ? `file:${document.files.map((file) => file.id).join()}`
    : `draft:${document.title}:${document.content.length}`;

/** Documentos prontos da conversa, do mais novo ao mais antigo. */
export function documentsOf(messages: Message[]): ReadyDocument[] {
  const found = new Map<string, ReadyDocument>();
  for (const document of messages.flatMap((message) => message.proposals).filter(isDocument))
    found.set(documentKey(document), document);
  return [...found.values()].reverse();
}

const NEXT = {
  document: [
    'Apresente os principais pontos do documento',
    'Recomende os próximos passos práticos',
    'Verifique os possíveis riscos e prazos',
  ],
  court: [
    'Resuma os entendimentos mais favoráveis',
    'Aponte os entendimentos contrários',
    'Redija um parágrafo com essas citações',
  ],
  law: [
    'Explique como isso se aplica na prática',
    'Recomende os próximos passos práticos',
    'Verifique os possíveis riscos e prazos',
  ],
  record: [
    'Apresente os principais pontos em tópicos',
    'Recomende os próximos passos práticos',
    'Verifique os possíveis riscos e prazos',
  ],
};

/** Continuações sugeridas no fim da última resposta, pelo que ela trouxe. Tocar numa envia a pergunta. */
export function followUps(message: Message, sources: Source[]): string[] {
  // Carnê, documento assinado e peça pronta já são o fim do pedido.
  if (message.proposals.some((proposal) => proposal.type === 'FILE' && proposal.source)) return [];
  if (message.proposals.some(isDocument)) return NEXT.document;
  // Fonte de tribunal trata de precedentes; com a lei ou outro site oficial, a continuação é a prática.
  if (sources.some((source) => source.host.endsWith('.jus.br'))) return NEXT.court;
  if (sources.length) return NEXT.law;
  const read = message.parts.some(
    (part) => part.type === 'tool' && /processo|andamento|arquivo|documento|publicac/.test(part.name),
  );
  return read ? NEXT.record : [];
}
