import type { api } from '@/lib/api';
import type { Approval, Chat, Message, Proposal } from './types';

/** O que chega durante uma resposta, na ordem. `done` ou `error` vem uma vez; `chat` pode vir depois dele. */
export type StreamEvent =
  | { type: 'start'; chat: Chat | null; message: Message }
  | { type: 'text'; text: string }
  | { type: 'tool'; index: number; name: string; label: string }
  | { type: 'tool_done'; index: number; summary: string }
  | { type: 'proposal'; proposal: Proposal }
  | { type: 'approval'; index: number; summary: string; approval: Approval }
  | { type: 'done'; message: Message; chat: Chat | null }
  | { type: 'chat'; chat: Chat }
  | { type: 'error'; code: string | null; assistant?: Message };

const EVENTS = new Set<string>([
  'start',
  'text',
  'tool',
  'tool_done',
  'proposal',
  'approval',
  'done',
  'chat',
  'error',
] satisfies StreamEvent['type'][]);

/** Um bloco (`event:` e `data:`) como evento. Bloco desconhecido ou estragado volta vazio e é ignorado. */
export function parseFrame(frame: string): StreamEvent | null {
  let type = '';
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) type = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5));
  }
  if (!EVENTS.has(type) || !data.length) return null;
  try {
    return { ...JSON.parse(data.join('\n')), type } as StreamEvent;
  } catch {
    return null;
  }
}

export type StreamResponse = Pick<Awaited<ReturnType<typeof api.response>>, 'body' | 'text'>;

/**
 * Lê a resposta aos poucos. Um pedaço da rede pode acabar no meio de uma letra acentuada ou de um bloco: o que sobra
 * espera o próximo pedaço.
 */
export async function readStream(response: StreamResponse, onEvent: (event: StreamEvent) => void) {
  const emit = (frame: string) => {
    const event = parseFrame(frame);
    if (event) onEvent(event);
  };
  if (!response.body) {
    (await response.text()).replace(/\r\n/g, '\n').split('\n\n').forEach(emit);
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const frames = `${pending}${decoder.decode(value, { stream: true })}`
      .replace(/\r\n/g, '\n')
      .split('\n\n');
    pending = frames.pop() ?? '';
    frames.forEach(emit);
  }
  emit(pending + decoder.decode());
}
