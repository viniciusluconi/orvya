/** As abas da CLI e a divisão de cada uma em painéis: uma árvore em que cada folha é um terminal. */

/** `row`: lado a lado; `column`: um em cima do outro. */
export type Direction = 'row' | 'column';
export interface Leaf {
  id: number;
}
export interface Split {
  direction: Direction;
  /** A parte de cada item, em fração (somam 1). */
  sizes: number[];
  items: Pane[];
}
export type Pane = Leaf | Split;
export type Side = 'left' | 'right' | 'up' | 'down';

export interface Tab {
  id: number;
  /** O nome que a pessoa deu; sem ele, o programa ou a pasta. */
  name: string | null;
  root: Pane;
  /** O terminal em uso na aba. */
  active: number;
  /** Só o painel em uso à vista. */
  zoomed: boolean;
  /** O que se digita vai para todos os painéis da aba. */
  together: boolean;
}

export const isLeaf = (pane: Pane): pane is Leaf => 'id' in pane;

/** Os terminais de um painel, na ordem da tela. */
export const terminals = (pane: Pane): number[] => (isLeaf(pane) ? [pane.id] : pane.items.flatMap(terminals));

export const newTab = (id: number, terminal: number): Tab => ({
  id,
  name: null,
  root: { id: terminal },
  active: terminal,
  zoomed: false,
  together: false,
});

const replace = <T>(list: T[], at: number, count: number, ...items: T[]): T[] => [
  ...list.slice(0, at),
  ...items,
  ...list.slice(at + count),
];

/** Divide o painel do terminal `at` e põe o terminal `id` depois dele. */
export function split(pane: Pane, at: number, direction: Direction, id: number): Pane {
  if (isLeaf(pane)) return pane.id === at ? { direction, sizes: [0.5, 0.5], items: [pane, { id }] } : pane;
  const index = pane.items.findIndex((item) => isLeaf(item) && item.id === at);
  if (index < 0 || pane.direction !== direction)
    return { ...pane, items: pane.items.map((item) => split(item, at, direction, id)) };
  // No mesmo sentido, o painel novo entra na divisão que já existe, com a metade do espaço do vizinho.
  const half = pane.sizes[index] / 2;
  return {
    ...pane,
    sizes: replace(pane.sizes, index, 1, half, half),
    items: replace<Pane>(pane.items, index + 1, 0, { id }),
  };
}

/** Põe um terminal no lugar de outro. */
export const swap = (pane: Pane, id: number, other: number): Pane =>
  isLeaf(pane)
    ? pane.id === id
      ? { id: other }
      : pane
    : { ...pane, items: pane.items.map((item) => swap(item, id, other)) };

/** Tira o terminal; o espaço dele vai para os vizinhos, e a divisão de um item só some. Null: não sobrou nada. */
export function remove(pane: Pane, id: number): Pane | null {
  if (isLeaf(pane)) return pane.id === id ? null : pane;
  const kept = pane.items
    .map((item, i) => ({ item: remove(item, id), size: pane.sizes[i] }))
    .filter((x): x is { item: Pane; size: number } => x.item !== null);
  if (kept.length < 2) return kept[0]?.item ?? null;
  const total = kept.reduce((sum, x) => sum + x.size, 0);
  return { ...pane, sizes: kept.map((x) => x.size / total), items: kept.map((x) => x.item) };
}

type Box = { id: number; x: number; y: number; w: number; h: number };
function boxes(pane: Pane, x = 0, y = 0, w = 1, h = 1): Box[] {
  if (isLeaf(pane)) return [{ id: pane.id, x, y, w, h }];
  let from = 0;
  return pane.items.flatMap((item, i) => {
    const start = from;
    from += pane.sizes[i];
    return pane.direction === 'row'
      ? boxes(item, x + start * w, y, pane.sizes[i] * w, h)
      : boxes(item, x, y + start * h, w, pane.sizes[i] * h);
  });
}

/** O painel vizinho no lado pedido: o que encosta nele e divide mais da borda. */
export function neighbor(root: Pane, id: number, side: Side): number | null {
  const all = boxes(root);
  const from = all.find((box) => box.id === id);
  if (!from) return null;
  const across = side === 'left' || side === 'right';
  const near = 1e-6;
  const touching = all
    .filter((box) => {
      if (side === 'left') return Math.abs(box.x + box.w - from.x) < near;
      if (side === 'right') return Math.abs(box.x - from.x - from.w) < near;
      if (side === 'up') return Math.abs(box.y + box.h - from.y) < near;
      return Math.abs(box.y - from.y - from.h) < near;
    })
    .map((box) => ({
      id: box.id,
      shared: across
        ? Math.min(box.y + box.h, from.y + from.h) - Math.max(box.y, from.y)
        : Math.min(box.x + box.w, from.x + from.w) - Math.max(box.x, from.x),
    }))
    .filter((box) => box.shared > near)
    .sort((a, b) => b.shared - a.shared);
  return touching[0]?.id ?? null;
}

/** Move a divisória depois do item `index`, sem deixar nenhum lado menor que `least`. */
export function drag(pane: Split, index: number, part: number, least: number): number[] {
  const both = pane.sizes[index] + pane.sizes[index + 1];
  const first = Math.max(Math.min(least, both / 2), Math.min(part, both - Math.min(least, both / 2)));
  return replace(pane.sizes, index, 2, first, both - first);
}

export interface Layout {
  tabs: Tab[];
  active: number;
  /** O próximo número de terminal: o de um que acabou de fechar ainda pode estar em uso no servidor. */
  next: number;
}

/**
 * As abas como a pessoa as deixou, guardadas no servidor com os terminais. O que veio estragado ou de um terminal que já
 * terminou fica de fora, e o terminal que não está em nenhuma aba ganha a dele.
 */
export function restore(saved: unknown, open: number[]): Layout {
  const left = new Set(open);
  const pane = (value: any): Pane | null => {
    if (typeof value?.id === 'number') return left.delete(value.id) ? { id: value.id } : null;
    if (
      !['row', 'column'].includes(value?.direction) ||
      !Array.isArray(value.items) ||
      !Array.isArray(value.sizes)
    )
      return null;
    const items = value.items
      .map((item: unknown, i: number) => ({ item: pane(item), size: Number(value.sizes[i]) || 0 }))
      .filter((x: { item: Pane | null }) => x.item !== null);
    if (items.length < 2) return items[0]?.item ?? null;
    const total = items.reduce((sum: number, x: { size: number }) => sum + x.size, 0);
    return {
      direction: value.direction,
      sizes: items.map((x: { size: number }) => (total > 0 ? x.size / total : 1 / items.length)),
      items: items.map((x: { item: Pane }) => x.item),
    };
  };
  const tabs: Tab[] = [];
  const free = () => Math.max(0, ...tabs.map((t) => t.id)) + 1;
  for (const tab of Array.isArray((saved as any)?.tabs) ? (saved as any).tabs : []) {
    const root = pane(tab?.root);
    if (!root) continue;
    const inside = terminals(root);
    tabs.push({
      id: Number.isInteger(tab.id) && tab.id > 0 && !tabs.some((t) => t.id === tab.id) ? tab.id : free(),
      name: typeof tab.name === 'string' && tab.name ? tab.name : null,
      root,
      active: inside.includes(tab.active) ? tab.active : inside[0],
      zoomed: tab.zoomed === true && inside.length > 1,
      together: false,
    });
  }
  left.forEach((id) => tabs.push(newTab(free(), id)));
  const active = Number((saved as any)?.active);
  return {
    tabs,
    active: tabs.some((t) => t.id === active) ? active : (tabs[0]?.id ?? 0),
    next: Math.max(1, Math.floor(Number((saved as any)?.next)) || 1, ...open.map((id) => id + 1)),
  };
}
