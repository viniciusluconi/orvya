import { forwardRef, useId, type CSSProperties, type HTMLAttributes } from 'react';
import { cn } from './lib/utils';
import { ICON_GRID, ICON_PATHS, ICON_PATHS_FILLED, type IconName } from './icon-paths';
export type { IconName } from './icon-paths';
/**
 * Escala única dos ícones, pelos tokens `--icon-*` (packages/tokens), escolhida pelo papel do ícone:
 * - `xs` 16 px: junto de texto de 12–13 px (badges, legendas, metadados, ordenação de tabela, botões xs);
 * - `sm` 18 px: junto de texto de 14 px (botões com texto, menus, campos, abas, linhas de lista); é o padrão;
 * - `md` 20 px: ícone sozinho (botões só de ícone, menu lateral, cabeçalho), a lupa que identifica os campos de busca e
 *   o status de avisos e toasts;
 * - `lg` 24 px: destaque (blocos de recurso de 40 px, botões icon-lg, menu lateral recuado);
 * - `xl` 32 px e `2xl` 40 px: ilustrações mínimas e estados vazios compactos.
 * O desenho ocupa cerca de 80% da caixa, com o traço fino do estilo Light; abaixo de 16 px ele perde a leitura, por
 * isso não há degrau menor.
 */
export const ICON_SIZES = { xs: 16, sm: 18, md: 20, lg: 24, xl: 32, '2xl': 40 } as const;
export type IconSize = keyof typeof ICON_SIZES;
// Sem `color`: o atributo HTML não pinta o SVG (a cor vem de currentColor, por classe como text-muted-foreground).
export interface AppIconProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'color'> {
  /**
   * Degrau da escala. Sem `size`, o ícone segue o contexto (botões, menus, campos e o menu lateral definem o tamanho dos
   * seus ícones) ou usa `sm`; `100%` preenche um contêiner já dimensionado.
   */
  size?: IconSize | '100%';
  /**
   * Desenho cheio do mesmo ícone (pacote Solid): estado selecionado (estrela, voto) e ícones de status. Sem desenho
   * cheio no catálogo (`ICON_PATHS_FILLED`), o ícone fica no traço Light. Os de `ALWAYS_SOLID` (X, check e reticências) já são cheios.
   */
  filled?: boolean;
  /**
   * Desenho em degradê no lugar de currentColor. `ai`: do roxo ao azul da IA (papéis `--ai-violet` e `--ai-blue`, que
   * mudam com o tema), nos botões e chips de IA.
   */
  gradient?: 'ai';
}

/**
 * Ícones sempre no desenho cheio do pacote Solid, com ou sem `filled` (decisão do dono em 25/11/2026): o X de fechar,
 * limpar e remover, o check (Concluir, seleção) e as reticências verticais do "Mais ações". A lupa das buscas (`search`)
 * usa o desenho da Font Awesome 4.7, já cheio, e não tem desenho cheio à parte.
 */
export const ALWAYS_SOLID: ReadonlySet<IconName> = new Set<IconName>(['times', 'check', 'ellipsis-v']);

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}
/**
 * Ícone do catálogo do app (src/icon-paths.ts) em SVG embutido, sem fonte nem CDN. A caixa segue `size`, o contexto ou
 * utilitários size-*, e o desenho, na grade quadrada de 640, ocupa a caixa em currentColor.
 */
export const SymbolIcon = forwardRef<HTMLSpanElement, AppIconProps & { name: IconName }>(function SymbolIcon(
  { name, size, filled = false, gradient, className, style, ...props }, ref,
) {
  // Um degradê por ícone, com id próprio: não depende de definições globais no documento.
  const gradientId = `icon-gradient-${useId().replace(/[^\w-]/g, '')}`;
  const known = Object.hasOwn(ICON_PATHS, name);
  if (!known) warnOnce(`Ícone não cadastrado: ${name}`);
  const symbol: IconName = known ? name : 'question-circle';
  const solid = filled || ALWAYS_SOLID.has(symbol) ? ICON_PATHS_FILLED[symbol] : undefined;
  const labelled = !!(props['aria-label'] || props['aria-labelledby']);
  return <span
    data-slot="icon"
    {...props}
    ref={ref}
    data-symbol={name}
    data-icon-missing={!known || undefined}
    data-filled={!!solid || undefined}
    role={props.role ?? (labelled ? 'img' : undefined)}
    aria-hidden={props['aria-hidden'] ?? ((!labelled && !props.role) || undefined)}
    className={cn('app-icon', className)}
    style={size ? { '--icon-size': size === '100%' ? size : `var(--icon-${size})`, ...style } as CSSProperties : style}
  >
    <svg viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`} fill={gradient ? `url(#${gradientId})` : 'currentColor'} aria-hidden="true" focusable="false">
      {gradient && (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ai-violet)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ai-blue)' }} />
          </linearGradient>
        </defs>
      )}
      <path d={solid ?? ICON_PATHS[symbol]} />
    </svg>
  </span>;
});
function icon(name: IconName) {
  return forwardRef<HTMLSpanElement, AppIconProps>(function Icon(props, ref) {
    return <SymbolIcon ref={ref} name={name} {...props} />;
  });
}
export type AppIcon = ReturnType<typeof icon>;

// Adaptadores semânticos usados pelas composições e telas existentes.
export const Archive = icon('archive');
export const ArrowDown = icon('arrow-down');
export const ArrowDownIcon = icon('arrow-down');
export const ArrowDownUp = icon('sort-alt');
export const ArrowLeft = icon('arrow-left');
export const ArrowLeftRight = icon('exchange');
export const ArrowRight = icon('arrow-right');
export const ArrowRightIcon = icon('arrow-right');
export const ArrowUp = icon('arrow-up');
export const ArrowUpDown = icon('sort');
export const ArrowUpDownIcon = icon('sort');
export const ArrowUpIcon = icon('arrow-up');
export const BadgeAlert = icon('exclamation');
export const BadgeDollarSign = icon('usd-circle');
export const Ban = icon('ban');
export const Banknote = icon('money-bill');
export const Bell = icon('bell');
export const BellIcon = icon('bell');
export const BellOff = icon('bell-slash');
export const Bold = icon('bold');
export const BookOpen = icon('book-open');
export const Braces = icon('brackets-curly');
export const BriefcaseBusiness = icon('briefcase');
export const BriefcaseIcon = icon('briefcase');
export const Building2 = icon('building');
export const Building2Icon = icon('building');
export const Calculator = icon('calculator');
export const CalculatorIcon = icon('calculator');
export const Calendar = icon('calendar');
export const CalendarCheck = icon('calendar-check');
export const CalendarDays = icon('calendar-alt');
export const CalendarDaysIcon = icon('calendar-alt');
export const CalendarIcon = icon('calendar');
export const Camera = icon('camera');
export const ChartColumn = icon('chart-bar');
export const ChartColumnIcon = icon('chart-bar');
export const ChartLine = icon('chart-line');
export const ChartLineIcon = icon('chart-line');
export const Check = icon('check');
export const CheckCircle2 = icon('check-circle');
export const CheckIcon = icon('check');
export const ChevronDown = icon('angle-down');
export const ChevronDownIcon = icon('angle-down');
export const ChevronLeft = icon('angle-left');
export const ChevronLeftIcon = icon('angle-left');
export const ChevronRight = icon('angle-right');
export const ChevronRightIcon = icon('angle-right');
export const ChevronUp = icon('angle-up');
export const Circle = icon('circle');
export const CircleAlert = icon('exclamation-circle');
export const CircleAlertIcon = icon('exclamation-circle');
export const CircleCheck = icon('check-circle');
export const CircleCheckIcon = icon('check-circle');
export const CircleHelp = icon('question-circle');
export const CircleHelpIcon = icon('question-circle');
export const CirclePlay = icon('play-circle');
export const CircleStop = icon('stop-circle');
export const CircleX = icon('times-circle');
export const ClipboardPaste = icon('paste');
export const Clock = icon('clock');
export const CloudDownload = icon('cloud-download');
export const CloudDownloadIcon = icon('cloud-download');
export const Contact = icon('address-book');
export const ContainerIcon = icon('box');
export const Copy = icon('copy');
export const Cpu = icon('microchip');
export const CreditCard = icon('credit-card');
export const CreditCardIcon = icon('credit-card');
export const DatabaseIcon = icon('database');
export const DollarSign = icon('dollar-sign');
export const DollarSignIcon = icon('dollar-sign');
export const Download = icon('download');
export const Download2Icon = icon('download');
export const Ellipsis = icon('ellipsis-h');
export const EllipsisIcon = icon('ellipsis-h');
export const EllipsisVertical = icon('ellipsis-v');
export const Eraser = icon('remove-format');
export const ExternalLink = icon('external-link');
export const ExternalLinkIcon = icon('external-link');
export const Eye = icon('eye');
export const EyeIcon = icon('eye');
export const EyeOff = icon('eye-slash');
export const EyeOffIcon = icon('eye-slash');
export const FilePen = icon('file-edit');
export const FileCheck = icon('file-check');
export const FileText = icon('file-alt');
export const FileTextIcon = icon('file-alt');
export const DocsIcon = icon('file-alt');
export const FileUp = icon('file-upload');
export const Flag = icon('flag');
export const FlagIcon = icon('flag');
export const Folder = icon('folder');
export const FolderIcon = icon('folder');
export const FolderOpen = icon('folder-open');
export const Funnel = icon('filter');
export const FunnelX = icon('ph-funnel-x');
export const Gauge = icon('tachometer-alt');
export const GaugeIcon = icon('tachometer-alt');
export const Gavel = icon('gavel');
export const GavelIcon = icon('gavel');
export const Globe = icon('globe');
export const GlobeIcon = icon('globe');
export const GripVertical = icon('grip-vertical');
export const HardDrive = icon('hdd');
export const HeartPulse = icon('monitor-heart-rate');
export const HeartPulseIcon = icon('monitor-heart-rate');
export const Highlighter = icon('highlighter');
export const History = icon('history');
export const HistoryIcon = icon('history');
export const Inbox = icon('inbox');
export const Info = icon('info-circle');
export const InfoIcon = icon('info-circle');
export const Italic = icon('italic');
export const KeyRound = icon('key');
export const KeyRoundIcon = icon('key');
export const Landmark = icon('landmark');
export const Languages = icon('language');
export const Layers = icon('layer-group');
export const LayersIcon = icon('layer-group');
export const LayoutDashboard = icon('th-large');
export const LayoutDashboardIcon = icon('th-large');
export const LayoutTemplate = icon('th');
export const LifeBuoy = icon('life-ring');
export const LifeBuoyIcon = icon('life-ring');
/** Atendimento do suporte do Orvya (Super Admin › Atendimento). */
export const SupportAgentIcon = icon('user-headset');
export const Lightbulb = icon('lightbulb');
export const Link = icon('link');
export const List = icon('list-ul');
export const ListChecks = icon('tasks');
export const ListOrdered = icon('list-ol');
export const ListPlus = icon('ph-list-plus');
export const LoaderCircle = icon('spinner-third');
export const Lock = icon('lock');
export const LockIcon = icon('lock');
export const LogIn = icon('sign-in');
export const LogOut = icon('sign-out');
export const LogOutIcon = icon('sign-out');
export const Mail = icon('envelope');
export const MailOpen = icon('envelope-open');
export const Maximize = icon('expand');
export const MemoryStick = icon('memory');
export const Menu = icon('bars');
export const Merge = icon('code-merge');
export const MessageSquare = icon('comment-alt');
export const MessageSquareIcon = icon('comment-alt');
export const MessageSquareText = icon('comment-alt-lines');
export const MessageSquareTextIcon = icon('comment-alt-lines');
export const MessagesSquare = icon('comments');
export const Minimize = icon('compress');
export const Monitor = icon('desktop');
export const Network = icon('network-wired');
export const Newspaper = icon('newspaper');
export const OctagonXIcon = icon('times-octagon');
export const Package = icon('box');
export const Palette = icon('palette');
export const Paperclip = icon('paperclip');
export const PaperclipIcon = icon('paperclip');
export const Pause = icon('pause');
export const Pencil = icon('pencil');
export const Play = icon('play');
export const PlugIcon = icon('plug');
export const Plus = icon('plus');
export const PlusIcon = icon('plus');
export const Power = icon('power-off');
export const PowerOff = icon('ph-plugs');
export const Printer = icon('print');
export const QrCode = icon('qrcode');
export const ReceiptText = icon('receipt');
export const ReceiptTextIcon = icon('receipt');
export const RefreshCw = icon('sync-alt');
export const RefreshCwIcon = icon('sync-alt');
export const Repeat = icon('repeat');
export const Rocket = icon('rocket-launch');
export const RotateCcw = icon('undo-alt');
export const Rss = icon('rss');
export const Search = icon('search');
export const SearchIcon = icon('search');
export const SearchXIcon = icon('search-minus');
export const Send = icon('paper-plane');
export const Server = icon('server');
export const ServerIcon = icon('server');
export const Settings = icon('cog');
export const SettingsIcon = icon('cog');
export const Share2 = icon('share-alt');
export const Shield = icon('shield');
export const ShieldCheck = icon('shield-check');
export const ShieldCheckIcon = icon('shield-check');
export const ShieldIcon = icon('shield');
export const SlidersHorizontal = icon('sliders-h');
export const SlidersHorizontalIcon = icon('sliders-h');
export const Sparkles = icon('sparkles');
export const SparklesIcon = icon('sparkles');
export const Square = icon('square');
export const SquareCheck = icon('check-square');
export const SquareMinus = icon('minus-square');
export const SquareTerminal = icon('terminal');
export const Star = icon('star');
export const Table2 = icon('table');
export const Tag = icon('tag');
export const TagIcon = icon('tag');
export const TerminalIcon = icon('terminal');
export const TextAlignCenter = icon('align-center');
export const TextAlignEnd = icon('align-right');
export const TextAlignJustify = icon('align-justify');
export const TextAlignStart = icon('align-left');
export const Timer = icon('stopwatch');
export const TimerIcon = icon('stopwatch');
export const Trash2 = icon('trash-alt');
export const TrendingUp = icon('ph-trend-up');
export const TriangleAlert = icon('exclamation-triangle');
export const TriangleAlertIcon = icon('exclamation-triangle');
export const Underline = icon('underline');
export const Undo2 = icon('undo');
export const Upload = icon('upload');
export const User = icon('user');
export const UserCheck = icon('user-check');
export const UserIcon = icon('user');
export const UserPlus = icon('user-plus');
export const UserX = icon('user-slash');
export const Users = icon('users');
export const UsersIcon = icon('users');
export const Wallet = icon('wallet');
export const Webhook = icon('ph-webhooks-logo');
export const Workflow = icon('sitemap');
export const WorkflowIcon = icon('sitemap');
export const Wrench = icon('wrench');
export const WrenchIcon = icon('wrench');
export const X = icon('times');
export const XIcon = icon('times');
export const PanelLeftIcon = icon('outdent');
