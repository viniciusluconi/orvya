/**
 * Registros do Orvya dentro de uma resposta. Cada processo, atividade, pessoa ou documento de que ela dá detalhes vem num
 * bloco de código com a linguagem `orvya`, que a tela mostra como cartão:
 *
 *     Audiência: [Audiência de Conciliação](?activity=ID)    tipo e nome, com o link
 *     Quando: **Hoje, 17h40**                               linhas "Rótulo: valor"
 *     Responsável: !!ninguém definido!!
 *
 * Uma linha em branco separa um registro do outro. Nos valores e no texto da resposta, **isto** é o principal, !!isto!! é
 * problema ou pendência e ++isto++ está resolvido.
 */
export const ITEM_LANGUAGE = 'orvya';

export interface ItemRow {
  /** Sem rótulo, a linha é uma observação na largura toda. */
  label: string | null;
  value: string;
}

export interface Item {
  kind: string;
  title: string;
  rows: ItemRow[];
}

/** "Tipo: nome". O tipo não leva marcação nem link. */
const HEAD = /^([^:[\]*!+]{1,30}?):\s*(.+)$/u;
const ROW = /^([^:[\]*!+]{1,40}?):\s+(.+)$/u;
/** Marcador de lista que às vezes vem dentro do bloco. */
const BULLET = /^(?:[-*•]|\d{1,2}[.)])\s+/u;

export function parseItems(code: string): Item[] {
  const items: Item[] = [];
  let current: Item | null = null;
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
      items.push(current);
      continue;
    }
    const row = ROW.exec(line);
    current.rows.push(row ? { label: row[1].trim(), value: row[2].trim() } : { label: null, value: line });
  }
  return items;
}

const MARKS = ['**', '!!', '++'];

/** Bloco pela metade: some a marca ainda sem par e fica só o nome do link, para nada piscar enquanto o texto chega. */
export function settleItems(code: string): string {
  const lines = code.split('\n');
  let line = lines[lines.length - 1].replace(/\[([^\]]*)\]\([^)]*$/u, '$1').replace(/\[([^\]]*)\]?$/u, '$1');
  for (const mark of MARKS) {
    if (line.split(mark).length % 2 === 1) continue;
    const at = line.lastIndexOf(mark);
    line = line.slice(0, at) + line.slice(at + mark.length);
  }
  lines[lines.length - 1] = line;
  return lines.join('\n');
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** O tipo some quando o nome já começa por ele ("Audiência de Conciliação"). */
export const showsKind = (kind: string, title: string) => !!kind && !fold(title).startsWith(fold(kind));

const KINDS = [
  [/^(audiencia|sessao|pericia|julgamento)/, 'gavel'],
  [/^prazo/, 'stopwatch'],
  [/^tarefa/, 'clipboard-list'],
  [/^(evento|reuniao|compromisso|atendimento|atividade|agenda)/, 'calendar-alt'],
  [/^(processo|caso|acao|recurso|execucao|inventario)/, 'folder'],
  [/^(contato|cliente|pessoa|empresa|parte|advogad)/, 'user'],
  [/^(assinatura|envelope)/, 'signature'],
  [/^(publicacao|intimacao|citacao|diario)/, 'bullhorn'],
  [/^calculo/, 'calculator'],
  [/^(cobranca|fatura|boleto|parcela)/, 'hand-holding-usd'],
  [/^(lancamento|financeiro|pagamento|receita|despesa|honorario)/, 'dollar-sign'],
] as const;

/** Ícone do tipo de registro, os mesmos do menu do app. */
export function itemIcon(kind: string) {
  const name = fold(kind);
  return KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? 'file-alt';
}
