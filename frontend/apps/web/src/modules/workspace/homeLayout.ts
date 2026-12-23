/**
 * Blocos do Início (23/12/2026, pedido do dono): a pessoa escolhe quais aparecem e o lugar de cada um. O servidor guarda a
 * escolha em `preferences.widgetsConfig`, que só aceita valores booleanos e soma as chaves novas às antigas; por isso o lugar
 * e a ordem viram um conjunto fixo de chaves, sempre gravado inteiro.
 */
export const HOME_BLOCKS = ['summary', 'finance', 'activities', 'calendar'] as const;
export type HomeBlock = (typeof HOME_BLOCKS)[number];
export const HOME_ZONES = ['top', 'main', 'side', 'bottom'] as const;
export type HomeZone = (typeof HOME_ZONES)[number];
/** Os blocos de cada lugar, na ordem em que aparecem; o que não está em nenhum fica oculto. */
export type HomeLayout = Record<HomeZone, HomeBlock[]>;

/** Contas criadas a partir daqui começam só com os cards e as atividades; as anteriores, com os quatro blocos (`CLASSIC_LAYOUT`). */
const NEW_USERS_SINCE = Date.UTC(2026, 11, 23, 10);

export const NEW_USER_LAYOUT: HomeLayout = { top: [], main: ['activities'], side: ['summary'], bottom: [] };
/** Contas anteriores: tudo na principal, com o calendário na lateral (23/12/2026, pedido do dono; antes, atividades embaixo). */
export const CLASSIC_LAYOUT: HomeLayout = {
  top: [],
  main: ['summary', 'finance', 'activities'],
  side: ['calendar'],
  bottom: [],
};

/** O id do usuário é um cuid: os 8 caracteres depois do "c" são a data de criação em base 36. */
export function isNewUser(userId: string) {
  return /^c[0-9a-z]{24}$/.test(userId) && parseInt(userId.slice(1, 9), 36) >= NEW_USERS_SINCE;
}

const PAIRS = HOME_BLOCKS.flatMap((a, i) => HOME_BLOCKS.slice(i + 1).map((b) => [a, b] as const));
const zoneKey = (block: HomeBlock, zone: HomeZone) => `home_${block}_${zone}`;
const orderKey = (a: HomeBlock, b: HomeBlock) => `home_${a}_before_${b}`;

export const mapZones = (fn: (zone: HomeZone) => HomeBlock[]): HomeLayout => ({
  top: fn('top'),
  main: fn('main'),
  side: fn('side'),
  bottom: fn('bottom'),
});
export const visibleBlocks = (layout: HomeLayout) => HOME_ZONES.flatMap((zone) => layout[zone]);
export const zoneOf = (layout: HomeLayout, block: HomeBlock) =>
  HOME_ZONES.find((zone) => layout[zone].includes(block)) ?? null;
export const without = (layout: HomeLayout, block: HomeBlock) =>
  mapZones((zone) => layout[zone].filter((item) => item !== block));

export function encodeLayout(layout: HomeLayout): Record<string, boolean> {
  const order = visibleBlocks(layout);
  const config: Record<string, boolean> = {};
  for (const block of HOME_BLOCKS)
    for (const zone of HOME_ZONES) config[zoneKey(block, zone)] = layout[zone].includes(block);
  for (const [a, b] of PAIRS) config[orderKey(a, b)] = order.indexOf(a) <= order.indexOf(b);
  return config;
}

/** A escolha gravada; `null` para quem nunca escolheu. */
function decodeLayout(config: Record<string, boolean> | null | undefined): HomeLayout | null {
  if (!config) return null;
  const before = (a: HomeBlock, b: HomeBlock) =>
    HOME_BLOCKS.indexOf(a) < HOME_BLOCKS.indexOf(b)
      ? config[orderKey(a, b)] !== false
      : config[orderKey(b, a)] === false;
  const placed = new Map<HomeBlock, HomeZone>();
  for (const block of HOME_BLOCKS) {
    const zone = HOME_ZONES.find((item) => config[zoneKey(block, item)] === true);
    if (zone) placed.set(block, zone);
  }
  if (!placed.size) return null;
  return mapZones((zone) =>
    HOME_BLOCKS.filter((block) => placed.get(block) === zone).sort((a, b) => (before(a, b) ? -1 : 1)),
  );
}

/** A página da pessoa: a escolha gravada ou o padrão da conta, sem o Financeiro para quem não tem acesso a ele. */
export function resolveLayout(
  config: Record<string, boolean> | null | undefined,
  userId: string,
  canFinance: boolean,
): HomeLayout {
  const fallback = isNewUser(userId) ? NEW_USER_LAYOUT : CLASSIC_LAYOUT;
  const layout = decodeLayout(config) ?? fallback;
  if (canFinance) return layout;
  const allowed = without(layout, 'finance');
  return visibleBlocks(allowed).length ? allowed : NEW_USER_LAYOUT;
}

/**
 * Oculta um bloco. Sem o calendário na lateral, os cards ficam no lugar dele, um por linha, e o restante segue ao lado, na
 * página inteira. O último bloco visível não sai.
 */
export function hideBlock(layout: HomeLayout, block: HomeBlock): HomeLayout {
  const next = without(layout, block);
  const left = visibleBlocks(next);
  if (!left.length) return layout;
  if (block === 'calendar' && layout.side.includes('calendar') && !next.side.length)
    if (left.includes('summary') && left.length > 1)
      return { top: [], main: left.filter((item) => item !== 'summary'), side: ['summary'], bottom: [] };
  return next;
}

/** Mostra um bloco no lugar mais natural para a página do momento; depois, a pessoa o arrasta para onde quiser. */
export function showBlock(layout: HomeLayout, block: HomeBlock): HomeLayout {
  const visible = visibleBlocks(layout);
  if (visible.includes(block)) return layout;
  if (block === 'calendar') {
    if (layout.side.length !== 1 || layout.side[0] !== 'summary')
      return { ...layout, side: [...layout.side, 'calendar'] };
    // O caminho de volta do `hideBlock`: os cards voltam ao começo da página.
    return { ...layout, main: ['summary', ...layout.main], side: ['calendar'] };
  }
  if (block === 'summary')
    return layout.side.length
      ? { ...layout, main: ['summary', ...layout.main] }
      : { ...layout, side: ['summary'] };
  if (block === 'finance') {
    const at = layout.main.indexOf('summary') + 1;
    return { ...layout, main: [...layout.main.slice(0, at), 'finance', ...layout.main.slice(at)] };
  }
  return { ...layout, main: [...layout.main, 'activities'] };
}

/** Leva o bloco para a posição `index` do lugar (no fim, sem ela). */
export function placeBlock(layout: HomeLayout, block: HomeBlock, zone: HomeZone, index?: number): HomeLayout {
  const next = without(layout, block);
  const items = [...next[zone]];
  items.splice(index ?? items.length, 0, block);
  return { ...next, [zone]: items };
}

const BELOW: Partial<Record<HomeZone, HomeZone>> = { top: 'main', main: 'bottom', side: 'bottom' };
const ABOVE: Partial<Record<HomeZone, HomeZone>> = { main: 'top', side: 'top', bottom: 'main' };

/** Move o bloco pelas setas do teclado: na ordem do lugar e, na ponta, para o lugar vizinho. */
export function moveBlock(layout: HomeLayout, block: HomeBlock, key: string): HomeLayout {
  const zone = zoneOf(layout, block);
  if (!zone) return layout;
  const index = layout[zone].indexOf(block);
  if (key === 'ArrowDown') {
    if (index < layout[zone].length - 1) return placeBlock(layout, block, zone, index + 1);
    const next = BELOW[zone];
    return next ? placeBlock(layout, block, next, 0) : layout;
  }
  if (key === 'ArrowUp') {
    if (index > 0) return placeBlock(layout, block, zone, index - 1);
    const next = ABOVE[zone];
    return next ? placeBlock(layout, block, next) : layout;
  }
  if (key === 'ArrowRight' && zone === 'main') return placeBlock(layout, block, 'side');
  if (key === 'ArrowLeft' && zone === 'side') return placeBlock(layout, block, 'main');
  return layout;
}
