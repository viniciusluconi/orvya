import type { IconName } from './Icon';

/**
 * Símbolo do sistema de cada ícone usado nos menus: ali o iPhone desenha o ícone, na cor e no tamanho dele. Todos existem
 * desde o iOS 17. Um ícone sem símbolo não entra num menu. O do Assistente é o desenho do próprio app, sem os brilhos, em
 * assets/menus.
 */
export const SYMBOLS = {
  archive: 'archivebox',
  assistant: 'Assistente',
  ban: 'nosign',
  bell: 'bell',
  'bell-slash': 'bell.slash',
  briefcase: 'briefcase',
  'calendar-alt': 'calendar',
  camera: 'camera',
  check: 'checkmark',
  'check-circle': 'checkmark.circle',
  'check-square': 'checkmark.square',
  'clipboard-list': 'checklist',
  clock: 'clock',
  clone: 'plus.square.on.square',
  'code-merge': 'arrow.triangle.branch',
  comments: 'bubble.left.and.bubble.right',
  copy: 'doc.on.doc',
  'dollar-sign': 'brazilianrealsign.circle',
  download: 'square.and.arrow.down',
  edit: 'square.and.pencil',
  'ellipsis-h': 'ellipsis',
  envelope: 'envelope',
  'envelope-open': 'envelope.open',
  exchange: 'arrow.left.arrow.right',
  exclamation: 'exclamationmark.circle',
  'external-link': 'arrow.up.right.square',
  eye: 'eye',
  'eye-slash': 'eye.slash',
  'file-alt': 'doc.text',
  'file-check': 'checkmark.seal',
  'file-image': 'photo.on.rectangle',
  filter: 'line.3.horizontal.decrease',
  folder: 'folder',
  'folder-open': 'folder',
  /** O sistema não tem um martelo de juiz: vale o prédio do tribunal. */
  gavel: 'building.columns',
  history: 'clock.arrow.circlepath',
  info: 'info.circle',
  landmark: 'building.columns',
  'layer-group': 'square.3.layers.3d',
  link: 'link',
  'message-dots': 'message',
  'money-bill': 'banknote',
  'paper-plane': 'paperplane',
  paperclip: 'paperclip',
  phone: 'phone',
  pin: 'pin',
  plus: 'plus',
  receipt: 'doc.plaintext',
  repeat: 'arrow.triangle.2.circlepath',
  search: 'magnifyingglass',
  'share-alt': 'square.and.arrow.up',
  signature: 'signature',
  star: 'star',
  stopwatch: 'timer',
  'sync-alt': 'arrow.clockwise',
  tag: 'tag',
  tasks: 'checklist',
  times: 'xmark',
  'times-circle': 'xmark.circle',
  'trash-alt': 'trash',
  undo: 'arrow.uturn.backward',
  user: 'person',
  'user-check': 'person.crop.circle.badge.checkmark',
  'user-clock': 'person.crop.circle.badge.clock',
  'user-slash': 'person.slash',
  'user-sound': 'hand.raised',
  users: 'person.2',
} as const satisfies Partial<Record<IconName, string>>;

export type MenuIcon = keyof typeof SYMBOLS;

export interface MenuAction {
  label: string;
  onPress: () => void;
  icon?: MenuIcon;
  /** Explicação curta, embaixo do nome. */
  description?: string;
  destructive?: boolean;
  /** Começa outro grupo, com a linha do sistema em cima. A que destrói já vem separada das demais. */
  divided?: boolean;
  /** Numa escolha: `true` na opção em vigor, com a marca do sistema. */
  selected?: boolean;
  /** Não aparece no menu. */
  hidden?: boolean;
  disabled?: boolean;
}

export interface MenuContent {
  actions: MenuAction[];
  /** Linha pequena no alto do menu, quando os itens sozinhos não dizem do que se trata. */
  title?: string;
}

export const visibleActions = ({ actions }: MenuContent) => actions.filter((action) => !action.hidden);

/** Os grupos do menu, que o sistema separa com uma linha. */
export function menuGroups(actions: MenuAction[]): MenuAction[][] {
  const groups: MenuAction[][] = [];
  actions.forEach((action, index) => {
    const before = actions[index - 1];
    if (!before || action.divided || (action.destructive && !before.destructive)) groups.push([action]);
    else groups.at(-1)?.push(action);
  });
  return groups;
}

/** As ações de um menu para o VoiceOver, que as oferece na própria linha, sem precisar segurar o dedo. */
export const spokenActions = (menu?: MenuContent) =>
  menu
    ? visibleActions(menu)
        .filter((action) => !action.disabled)
        .map(({ label }) => ({ name: label, label }))
    : [];
