/**
 * Blocos de item nas respostas do Assistente (10/12/2026). Cada processo, atividade, contato, documento, assinatura,
 * publicação, cálculo ou lançamento de que a resposta dá detalhes vem num bloco de código ```orvya, que o chat mostra
 * como cartão (ItemCard), no estilo dos cartões de confirmação. O formato é ensinado no prompt do chat
 * (OfficeChat::SYSTEM, no backend):
 *
 *     Audiência: [Audiência de Conciliação](?activity=ID)    ← tipo e nome do item, com o link
 *     Quando: **Hoje, 17h40**                               ← linhas "Rótulo: valor"
 *     Responsável: !!ninguém definido!!
 *
 * Vários itens do mesmo assunto vêm no mesmo bloco, separados por uma linha em branco. Nos valores e no texto da
 * resposta, os destaques são **azul** (o principal), !!vermelho!! (problema ou pendência) e ++verde++ (resolvido).
 *
 * Aqui ficam as partes sem React: a leitura do bloco, o texto para copiar e o plugin dos destaques no texto.
 */

/** Linguagem dos blocos de item (```orvya). */
export const ITEM_LANGUAGE = 'orvya';

/** Destaques: o principal em azul, problema ou pendência em vermelho, o resolvido em verde. Todos em semibold. */
export const TONE = {
  primary: 'font-semibold text-primary',
  danger: 'font-semibold text-danger',
  success: 'font-semibold text-success',
} as const;

export type ItemRow = { label: string | null; value: string };
export type ItemSection = { kind: string; title: string; rows: ItemRow[] };

/** Primeira linha de cada item: "Tipo: nome". O tipo não leva marcação nem link. */
const HEAD = /^([^:[\]*!+]{1,30}?):\s*(.+)$/u;
/** Linhas seguintes: "Rótulo: valor". Sem rótulo, a linha vira uma observação na largura do cartão. */
const ROW = /^([^:[\]*!+]{1,40}?):\s+(.+)$/u;
/** Marcador de lista que o modelo às vezes põe dentro do bloco. */
const BULLET = /^(?:[-*•]|\d{1,2}[.)])\s+/u;

/** Os itens do bloco, na ordem; linha em branco separa um item do outro. */
export function parseItemBlock(code: string): ItemSection[] {
  const sections: ItemSection[] = [];
  let current: ItemSection | null = null;
  for (const raw of code.split('\n')) {
    const line = raw.trim().replace(BULLET, '');
    if (!line) {
      current = null;
      continue;
    }
    if (!current) {
      const head = HEAD.exec(line);
      current = head
        ? { kind: head[1].trim(), title: head[2].trim(), rows: [] }
        : { kind: '', title: line, rows: [] };
      sections.push(current);
      continue;
    }
    const row = ROW.exec(line);
    current.rows.push(row ? { label: row[1].trim(), value: row[2].trim() } : { label: null, value: line });
  }
  return sections;
}

/**
 * Durante a digitação, a última linha ainda pode estar no meio de um destaque ou de um link: some a marca sem par e fica
 * o texto do link, para o cartão não piscar com "**" ou "[...](" à vista.
 */
export function settleItemBlock(code: string): string {
  const lines = code.split('\n');
  let line = lines[lines.length - 1].replace(/\[([^\]]*)\]\([^)]*$/u, '$1').replace(/\[([^\]]*)\]?$/u, '$1');
  for (const mark of ['**', '!!', '++']) {
    if (line.split(mark).length % 2 === 0) {
      const at = line.lastIndexOf(mark);
      line = line.slice(0, at) + line.slice(at + mark.length);
    }
  }
  lines[lines.length - 1] = line;
  return lines.join('\n');
}

/** !!vermelho!! e ++verde++, com texto colado nas marcas (o "C++" de uma frase não vira destaque). */
const TONE_MARK = /(!!|\+\+)(\S|\S.*?\S)\1/gu;

/** O texto sem as marcas de cor. */
export const stripTones = (text: string) => text.replace(TONE_MARK, '$2');

/** O valor sem marcação: o texto dos links, sem negrito nem marcas de cor. */
export const plainInline = (text: string) =>
  stripTones(text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/gu, '$1').replace(/\*\*(.+?)\*\*/gu, '$1'));

/** O bloco em texto corrido, para copiar a resposta: "Tipo: nome" e as linhas "Rótulo: valor", sem marcação. */
export function itemBlockText(code: string): string {
  return parseItemBlock(code)
    .map((s) =>
      [
        s.kind ? `${s.kind}: ${plainInline(s.title)}` : plainInline(s.title),
        ...s.rows.map((r) => (r.label ? `${r.label}: ${plainInline(r.value)}` : plainInline(r.value))),
      ].join('\n'),
    )
    .join('\n\n');
}

/** Nó do HTML (hast) com só o que o plugin usa. */
type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** Elementos cujo texto fica como veio. */
const VERBATIM = new Set(['code', 'pre', 'kbd', 'samp']);

function splitTones(text: string): HastNode[] {
  const out: HastNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TONE_MARK)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: 'text', value: text.slice(last, at) });
    out.push({
      type: 'element',
      tagName: 'span',
      properties: { className: (m[1] === '!!' ? TONE.danger : TONE.success).split(' ') },
      children: [{ type: 'text', value: m[2] }],
    });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

/**
 * Plugin do Streamdown para os destaques em cor no texto da resposta (fora dos blocos): !!vermelho!! e ++verde++ viram
 * texto em semibold na cor. Roda depois do sanitize, e só cria spans com as classes fixas de TONE.
 */
export function rehypeTones() {
  const visit = (node: HastNode) => {
    if (!node.children || (node.type === 'element' && node.tagName && VERBATIM.has(node.tagName))) return;
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && child.value && /!!|\+\+/u.test(child.value))
        return splitTones(child.value);
      visit(child);
      return [child];
    });
  };
  return (tree: HastNode) => visit(tree);
}
