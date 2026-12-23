import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Question } from './conversationState';
import type { Mention } from './types';

export const EMPTY: Question = { content: '', mentions: [], skill: null, deep: false, files: [] };

export const MAX_MENTIONS = 6;
export const MAX_LENGTH = 8000;

export const isBlank = ({ content, mentions, skill, files }: Question) =>
  !content.trim() && !mentions.length && !skill && !files.length;

/** Texto só com o "@" ou o "/", de uma escolha que não foi feita, nunca vira mensagem. */
const LONE_TRIGGER = /^[@/]$/;

export const canSend = ({ content, skill, files }: Question) =>
  !!skill || files.length > 0 || (!!content.trim() && !LONE_TRIGGER.test(content.trim()));

export const addMention = (question: Question, mention: Mention): Question => ({
  ...question,
  mentions: question.mentions.some((other) => other.type === mention.type && other.id === mention.id)
    ? question.mentions
    : [...question.mentions, mention].slice(0, MAX_MENTIONS),
});

/** A pergunta que não foi aceita volta para a caixa, antes do que a pessoa já escreveu depois dela. */
export function putBack(returned: Question, current: Question): Question {
  if (isBlank(current)) return returned;
  return {
    ...returned,
    content: [returned.content, current.content].filter(Boolean).join('\n\n').slice(0, MAX_LENGTH),
    mentions: current.mentions.reduce(addMention, returned).mentions,
    files: [...returned.files, ...current.files],
  };
}

/**
 * Rascunhos por conversa. Ficam na memória, junto das consultas da sessão: somem ao sair da conta ou trocar de escritório,
 * e nada do que foi escrito vai para o disco.
 */
const drafts = new WeakMap<QueryClient, Map<string, Question>>();
const NEW = 'nova';

/** O que está na caixa. Volta quando a pessoa reabre a conversa; `initial` abre uma conversa nova já preenchida. */
export function useDraft(chatId: string | null, initial: Question | null) {
  const client = useQueryClient();
  const [stored] = useState(() => {
    const found = drafts.get(client) ?? new Map<string, Question>();
    drafts.set(client, found);
    return found;
  });
  const [draft, setDraft] = useState(() => initial ?? stored.get(chatId ?? NEW) ?? EMPTY);
  // A conversa aberta a partir de um registro não deixa rascunho para a próxima conversa nova.
  const key = chatId ?? (initial ? null : NEW);
  const previous = useRef(key);
  useEffect(() => {
    // A conversa nova começou: o que está na caixa agora é dela.
    if (previous.current && previous.current !== key) stored.delete(previous.current);
    previous.current = key;
    if (!key) return;
    if (isBlank(draft)) stored.delete(key);
    else stored.set(key, draft);
  }, [key, draft, stored]);
  return [draft, setDraft] as const;
}
