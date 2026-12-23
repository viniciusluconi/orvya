import { createContext, forwardRef, useContext, type CSSProperties, type HTMLAttributes } from 'react';
import { cn } from './lib/utils';
import { ICON_PATHS, type IconName } from './icon-paths';
export type { IconName } from './icon-paths';
/**
 * Escala única dos ícones, pelos tokens `--icon-*` (packages/tokens), escolhida pelo papel do ícone:
 * Escala menor desde 17/12/2026, como os ícones do HubSpot (antes 16/18/20/24 px):
 * - `xs` 12 px: junto de texto de 12–13 px (badges, legendas, metadados, ordenação de tabela, botões xs);
 * - `sm` 16 px: junto de texto de 14 px (botões com texto, menus, campos, abas, linhas de lista); é o padrão;
 * - `md` 16 px: ícone sozinho (botões só de ícone, menu lateral, cabeçalho), a lupa que identifica os campos de busca e
 *   o status de avisos e toasts;
 * - `lg` 20 px: destaque (blocos de recurso de 40 px, botões icon-lg, menu lateral recuado);
 * - `xl` 32 px e `2xl` 40 px: ilustrações mínimas e estados vazios compactos.
 */
export const ICON_SIZES = { xs: 12, sm: 16, md: 16, lg: 20, xl: 32, '2xl': 40 } as const;
export type IconSize = keyof typeof ICON_SIZES;
// Sem `color`: o atributo HTML não pinta o SVG (a cor vem de currentColor, por classe como text-muted-foreground).
export interface AppIconProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'color'> {
  /**
   * Degrau da escala. Sem `size`, o ícone segue o contexto (botões, menus, campos e o menu lateral definem o tamanho dos
   * seus ícones) ou usa `sm`; `100%` preenche um contêiner já dimensionado.
   */
  size?: IconSize | '100%';
}

/**
 * Outro desenho para parte dos ícones, numa área da tela (ex.: o chat do Assistente, no Material Symbols): `paths` traz o
 * `d` de cada nome trocado, preenchido, na moldura `viewBox`; os nomes que faltam seguem o catálogo. Menus e modais
 * abertos de dentro da área também recebem a troca (o portal mantém o contexto do React).
 */
export interface IconSet {
  viewBox: string;
  paths: Partial<Record<IconName, string>>;
}
const IconSetContext = createContext<IconSet | null>(null);
export const IconSetProvider = IconSetContext.Provider;

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}
/**
 * Ícone do catálogo do app (src/icon-paths.ts) em SVG embutido, sem fonte nem CDN. A caixa segue `size`, o contexto ou
 * utilitários size-*, e o SVG preserva as proporções do arquivo original.
 */
export const SymbolIcon = forwardRef<HTMLSpanElement, AppIconProps & { name: IconName }>(function SymbolIcon(
  { name, size, className, style, ...props },
  ref,
) {
  const set = useContext(IconSetContext);
  const known = Object.hasOwn(ICON_PATHS, name);
  if (!known) warnOnce(`Ícone não cadastrado: ${name}`);
  const symbol: IconName = known ? name : 'question-circle';
  const swapped = set?.paths[symbol];
  const entry: { viewBox: string; d: string; stroke?: true } =
    set && swapped ? { viewBox: set.viewBox, d: swapped } : ICON_PATHS[symbol];
  const { viewBox, d } = entry;
  // Lucide: traço de 1,6 (desde 17/12/2026; antes 2), a proporção do traço dos ícones do HubSpot (2,28 na grade de 32),
  // com pontas e junções redondas; marcas (WhatsApp) seguem preenchidas.
  const drawing = entry.stroke
    ? {
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
      }
    : { fill: 'currentColor' };
  const labelled = !!(props['aria-label'] || props['aria-labelledby']);
  return (
    <span
      data-slot="icon"
      {...props}
      ref={ref}
      data-symbol={name}
      data-icon-missing={!known || undefined}
      role={props.role ?? (labelled ? 'img' : undefined)}
      aria-hidden={props['aria-hidden'] ?? ((!labelled && !props.role) || undefined)}
      className={cn('app-icon', className)}
      style={
        size
          ? ({ '--icon-size': size === '100%' ? size : `var(--icon-${size})`, ...style } as CSSProperties)
          : style
      }
    >
      {/* O brilho da marca do Assistente passa da caixa: a cabeça fica no tamanho dos demais ícones. */}
      <svg
        viewBox={viewBox}
        overflow={symbol === 'captain' ? 'visible' : undefined}
        {...drawing}
        aria-hidden="true"
        focusable="false"
      >
        <path d={d} />
      </svg>
    </span>
  );
});
function icon(name: IconName) {
  return forwardRef<HTMLSpanElement, AppIconProps>(function Icon(props, ref) {
    return <SymbolIcon ref={ref} name={name} {...props} />;
  });
}
export type AppIcon = ReturnType<typeof icon>;

// Adaptadores semânticos usados pelas composições e telas existentes.
export const ArrowLeft = icon('arrow-left');
export const ArrowRightIcon = icon('arrow-right');
export const BadgeDollarSign = icon('usd-circle');
export const Banknote = icon('money-bill');
export const Bell = icon('bell');
export const BellIcon = icon('bell');
export const Bold = icon('bold');
export const BookOpen = icon('book-open');
export const BriefcaseIcon = icon('briefcase');
export const Building2 = icon('building');
export const Building2Icon = icon('building');
export const Calculator = icon('calculator');
export const CalculatorIcon = icon('calculator');
export const CalendarDays = icon('calendar-alt');
export const CalendarIcon = icon('calendar');
export const ChartColumn = icon('chart-column');
export const Check = icon('check');
export const CheckIcon = icon('check');
export const ChevronDown = icon('angle-down');
export const ChevronDownIcon = icon('angle-down');
export const ChevronLeftIcon = icon('angle-left');
export const ChevronRight = icon('angle-right');
export const ChevronRightIcon = icon('angle-right');
export const CircleAlert = icon('exclamation-circle');
export const CircleAlertIcon = icon('exclamation-circle');
export const CircleCheck = icon('check-circle');
export const CircleCheckIcon = icon('check-circle');
export const CircleHelp = icon('question-circle');
export const CirclePlay = icon('play-circle');
export const CircleX = icon('times-circle');
export const CloudIcon = icon('cloud');
export const Contact = icon('address-book');
export const CreditCardIcon = icon('credit-card');
export const Download = icon('download');
export const EllipsisIcon = icon('ellipsis-h');
export const ExternalLink = icon('external-link');
export const EyeIcon = icon('eye');
export const EyeOffIcon = icon('eye-slash');
export const FileCheck = icon('file-check');
export const FileText = icon('file-alt');
export const Folder = icon('folder');
export const Funnel = icon('filter');
export const GavelIcon = icon('gavel');
export const Highlighter = icon('highlighter');
export const History = icon('history');
export const HistoryIcon = icon('history');
export const Inbox = icon('inbox');
export const InfoIcon = icon('info-circle');
export const Italic = icon('italic');
export const KeyRound = icon('key');
export const Landmark = icon('landmark');
export const LayersIcon = icon('layer-group');
export const LayoutDashboardIcon = icon('th-large');
export const SupportIcon = icon('info');
// Ordenação das tabelas: sem ordem, crescente e decrescente.
export const SortIcon = icon('sort');
export const SortAscIcon = icon('sort-asc');
export const SortDescIcon = icon('sort-desc');
/** Atendimento do suporte do Orvya (Super Admin › Atendimento). */
export const Link = icon('link');
export const List = icon('list-ul');
export const ListChecks = icon('tasks');
export const ListOrdered = icon('list-ol');
export const LoaderCircle = icon('spinner-third');
export const Lock = icon('lock');
export const LockIcon = icon('lock');
export const LogIn = icon('sign-in');
export const LogOutIcon = icon('sign-out');
export const Mail = icon('envelope');
export const Menu = icon('bars');
export const Merge = icon('code-merge');
export const MessageSquareText = icon('comment-alt-lines');
export const MessagesSquare = icon('comments');
export const Monitor = icon('desktop');
export const Newspaper = icon('newspaper');
export const Palette = icon('palette');
export const Paperclip = icon('paperclip');
export const SquarePen = icon('pen-to-square');
export const PlugIcon = icon('plug');
export const Plus = icon('plus');
export const PlusIcon = icon('plus');
export const ReceiptText = icon('receipt');
export const ReceiptTextIcon = icon('receipt');
export const RefreshCwIcon = icon('sync-alt');
export const Repeat = icon('repeat');
export const Search = icon('search');
export const SearchIcon = icon('search');
/** Lupa dos campos de busca: cabo mais longo e traço mais forte (global.css), desde 17/12/2026. */
export const SearchFieldIcon = icon('search-field');
export const Server = icon('server');
export const Settings = icon('cog');
export const SettingsIcon = icon('cog');
export const ShieldCheck = icon('shield-check');
export const ShieldCheckIcon = icon('shield-check');
export const ShieldIcon = icon('shield');
export const SlidersHorizontalIcon = icon('sliders-h');
export const Sparkles = icon('sparkles');
export const Tag = icon('tag');
export const TerminalIcon = icon('terminal');
export const TextAlignCenter = icon('align-center');
export const TextAlignEnd = icon('align-right');
export const TextAlignJustify = icon('align-justify');
export const TextAlignStart = icon('align-left');
export const Trash2 = icon('trash-alt');
export const TriangleAlertIcon = icon('exclamation-triangle');
export const Underline = icon('underline');
export const UserIcon = icon('user');
export const Users = icon('users');
export const UsersIcon = icon('users');
export const Wallet = icon('wallet');
export const Workflow = icon('sitemap');
export const X = icon('times');
export const XIcon = icon('times');
