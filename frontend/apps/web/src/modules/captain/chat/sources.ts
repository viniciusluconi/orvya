import type { ChatMessage } from './api';

/** Página consultada na pesquisa em sites oficiais e citada na resposta. */
export interface Source {
  title: string;
  url: string;
  /** "stj.jus.br". */
  host: string;
}

/** O bloco que o servidor põe no fim da resposta (OfficeLlmClient::sourcesText): "**Fontes:**" e um link por linha. */
const BLOCK = /\n*\*\*Fontes:\*\*\n((?:- \[[^\]\n]*\]\([^)\s]+\)(?:\n|$))+)\s*$/;
const LINK = /^- \[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)$/gim;

/** Separa o texto da resposta das fontes do fim dele: elas aparecem em "Ver fontes", no painel ao lado. */
export function splitSources(text: string): { text: string; sources: Source[] } {
  const block = BLOCK.exec(text);
  if (!block) return { text, sources: [] };
  const sources: Source[] = [];
  for (const [, title, url] of block[1].matchAll(LINK)) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '');
      sources.push({ title: title.trim() || host, url, host });
    } catch {
      /* endereço malformado: fica de fora */
    }
  }
  return sources.length ? { text: text.slice(0, block.index), sources } : { text, sources };
}

const INLINE = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;

/** Links de fora do Orvya no meio do texto: na resposta com pesquisa, o Assistente às vezes cita a fonte ali. */
function inlineSources(text: string): Source[] {
  const sources: Source[] = [];
  for (const [, title, url] of text.matchAll(INLINE)) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '');
      if (host !== window.location.hostname) sources.push({ title: title.replace(/[*_`]/g, '').trim() || host, url, host });
    } catch {
      /* endereço malformado: fica de fora */
    }
  }
  return sources;
}

/** Todas as fontes de uma resposta, sem repetir o endereço. */
export function messageSources(message: ChatMessage): Source[] {
  const found = new Map<string, Source>();
  const researched = message.parts.some((p) => p.type === 'tool' && /^web_(search|fetch)$/.test(p.name));
  for (const part of message.parts) {
    if (part.type !== 'text') continue;
    const { text, sources } = splitSources(part.text);
    for (const source of [...sources, ...(researched ? inlineSources(text) : [])])
      if (!found.has(source.url)) found.set(source.url, source);
  }
  return [...found.values()];
}
