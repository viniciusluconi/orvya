import { ORVYA_URL } from '@/lib/config';
import type { Message } from './types';

/** Página oficial consultada numa pesquisa e citada na resposta. */
export interface Source {
  title: string;
  url: string;
  /** "stj.jus.br". */
  host: string;
}

/** O servidor termina a resposta com pesquisa com "**Fontes:**" e um link por linha. */
const BLOCK = /\n*\*\*Fontes:\*\*\n((?:- \[[^\]\n]*\]\([^)\s]+\)(?:\n|$))+)\s*$/;
const LINE = /^- \[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)$/gim;
const INLINE = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;

const hostOf = (url: string) => /^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(url)?.[1].toLowerCase() ?? '';
const toSource = (title: string, url: string): Source => ({
  title: title.replace(/[*_`]/g, '').trim() || hostOf(url),
  url,
  host: hostOf(url),
});

/** Separa o texto da lista de fontes do fim dele, que aparece em "Ver fontes". */
export function splitSources(text: string): { text: string; sources: Source[] } {
  const block = BLOCK.exec(text);
  if (!block) return { text, sources: [] };
  const sources = [...block[1].matchAll(LINE)].map(([, title, url]) => toSource(title, url));
  return sources.length ? { text: text.slice(0, block.index), sources } : { text, sources };
}

/** Todas as fontes de uma resposta, sem repetir o endereço. Com pesquisa, os links de fora no meio do texto contam. */
export function messageSources(message: Message): Source[] {
  const researched = message.parts.some(
    (part) => part.type === 'tool' && /^web_(search|fetch)$/.test(part.name),
  );
  const own = hostOf(ORVYA_URL);
  const found = new Map<string, Source>();
  for (const part of message.parts) {
    if (part.type !== 'text') continue;
    const { text, sources } = splitSources(part.text);
    const inline = researched
      ? [...text.matchAll(INLINE)]
          .map(([, title, url]) => toSource(title, url))
          .filter((source) => source.host !== own)
      : [];
    for (const source of [...sources, ...inline]) if (!found.has(source.url)) found.set(source.url, source);
  }
  return [...found.values()];
}
