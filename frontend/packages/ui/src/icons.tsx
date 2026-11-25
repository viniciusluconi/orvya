import { forwardRef, useId, type CSSProperties, type HTMLAttributes } from 'react';
import { cn } from './lib/utils';
import { MATERIAL_SYMBOLS, MATERIAL_SYMBOLS_FILLED, type MaterialSymbolName } from './material-symbols';
/** Nome de um símbolo do catálogo do app (Material Symbols Rounded). */
export type SemanticIconName = MaterialSymbolName;
/**
 * Escala única dos ícones, pelos tokens `--icon-*` (packages/tokens), escolhida pelo papel do ícone:
 * - `xs` 16 px: junto de texto de 12–13 px (badges, legendas, metadados, ordenação de tabela, botões xs);
 * - `sm` 18 px: junto de texto de 14 px (botões com texto, menus, campos, abas, linhas de lista); é o padrão;
 * - `md` 20 px: ícone sozinho (botões só de ícone, menu lateral, cabeçalho), a lupa que identifica os campos de busca e
 *   o status de avisos e toasts;
 * - `lg` 24 px: destaque (blocos de recurso de 40 px, botões icon-lg, menu lateral recuado);
 * - `xl` 32 px e `2xl` 40 px: ilustrações mínimas e estados vazios compactos.
 * O catálogo usa o tamanho óptico 24, o padrão do Material, de glifo e traço encorpados; abaixo de 16 px o desenho perde
 * a leitura, por isso não há degrau menor.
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
  /** Variante preenchida (FILL 1) do mesmo símbolo: estado selecionado (estrela, item ativo do menu) e ícones de status. */
  filled?: boolean;
  /**
   * Desenho em degradê no lugar de currentColor. `ai`: do roxo ao azul da IA (papéis `--ai-violet` e `--ai-blue`, que
   * mudam com o tema), nos botões e chips de IA.
   */
  gradient?: 'ai';
}

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}
/**
 * Material Symbols Rounded (FILL 0, peso 200, GRAD 200, tamanho óptico 24; close com peso 400 e search com peso 600, os dois com GRAD 0) em SVG embutido, sem fonte nem CDN. A caixa
 * segue `size`, o contexto ou utilitários size-*, e o desenho, na grade de 960, ocupa a caixa em currentColor.
 */
export const SymbolIcon = forwardRef<HTMLSpanElement, AppIconProps & { name: SemanticIconName }>(function SymbolIcon(
  { name, size, filled = false, gradient, className, style, ...props }, ref,
) {
  // Um degradê por ícone, com id próprio: não depende de definições globais no documento.
  const gradientId = `icon-gradient-${useId().replace(/[^\w-]/g, '')}`;
  const known = Object.hasOwn(MATERIAL_SYMBOLS, name);
  if (!known) warnOnce(`Ícone não cadastrado: ${name}`);
  const symbol: MaterialSymbolName = known ? name : 'help';
  const solid = filled ? MATERIAL_SYMBOLS_FILLED[symbol] : undefined;
  if (filled && !solid) warnOnce(`Ícone sem variante preenchida: ${name}`);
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
    <svg viewBox="0 -960 960 960" fill={gradient ? `url(#${gradientId})` : 'currentColor'} aria-hidden="true" focusable="false">
      {gradient && (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--ai-violet)' }} />
            <stop offset="1" style={{ stopColor: 'var(--ai-blue)' }} />
          </linearGradient>
        </defs>
      )}
      <path d={solid ?? MATERIAL_SYMBOLS[symbol]} />
    </svg>
  </span>;
});
function icon(name: SemanticIconName) {
  return forwardRef<HTMLSpanElement, AppIconProps>(function Icon(props, ref) {
    return <SymbolIcon ref={ref} name={name} {...props} />;
  });
}
export type AppIcon = ReturnType<typeof icon>;

// Adaptadores semânticos usados pelas composições e telas existentes.
export const Archive = icon('archive');
export const ArrowDown = icon('arrow_downward');
export const ArrowDownIcon = icon('arrow_downward');
export const ArrowDownUp = icon('swap_vert');
export const ArrowLeft = icon('arrow_back');
export const ArrowLeftRight = icon('swap_horiz');
export const ArrowRight = icon('arrow_forward');
export const ArrowRightIcon = icon('arrow_forward');
export const ArrowUp = icon('arrow_upward');
export const ArrowUpDown = icon('unfold_more');
export const ArrowUpDownIcon = icon('unfold_more');
export const ArrowUpIcon = icon('arrow_upward');
export const BadgeAlert = icon('priority_high');
export const BadgeDollarSign = icon('paid');
export const Ban = icon('block');
export const Banknote = icon('payments');
export const Bell = icon('notifications');
export const BellIcon = icon('notifications');
export const BellOff = icon('notifications_off');
export const Bold = icon('format_bold');
export const BookOpen = icon('menu_book');
export const Braces = icon('data_object');
export const BriefcaseBusiness = icon('work');
export const BriefcaseIcon = icon('work');
export const Building2 = icon('apartment');
export const Building2Icon = icon('apartment');
export const Calculator = icon('calculate');
export const CalculatorIcon = icon('calculate');
export const Calendar = icon('calendar_today');
export const CalendarCheck = icon('event_available');
export const CalendarDays = icon('calendar_month');
export const CalendarDaysIcon = icon('calendar_month');
export const CalendarIcon = icon('calendar_today');
export const Camera = icon('photo_camera');
export const ChartColumn = icon('bar_chart');
export const ChartColumnIcon = icon('bar_chart');
export const ChartLine = icon('show_chart');
export const ChartLineIcon = icon('show_chart');
export const Check = icon('check');
export const CheckCircle2 = icon('check_circle');
export const CheckIcon = icon('check');
export const ChevronDown = icon('keyboard_arrow_down');
export const ChevronDownIcon = icon('keyboard_arrow_down');
export const ChevronLeft = icon('chevron_left');
export const ChevronLeftIcon = icon('chevron_left');
export const ChevronRight = icon('chevron_right');
export const ChevronRightIcon = icon('chevron_right');
export const ChevronUp = icon('keyboard_arrow_up');
export const Circle = icon('radio_button_unchecked');
export const CircleAlert = icon('error');
export const CircleAlertIcon = icon('error');
export const CircleCheck = icon('check_circle');
export const CircleCheckIcon = icon('check_circle');
export const CircleHelp = icon('help');
export const CircleHelpIcon = icon('help');
export const CirclePlay = icon('play_circle');
export const CircleStop = icon('stop_circle');
export const CircleX = icon('cancel');
export const ClipboardPaste = icon('content_paste');
export const Clock = icon('schedule');
export const CloudDownload = icon('cloud_download');
export const CloudDownloadIcon = icon('cloud_download');
export const Contact = icon('contacts');
export const ContainerIcon = icon('inventory_2');
export const Copy = icon('content_copy');
export const Cpu = icon('memory');
export const CreditCard = icon('credit_card');
export const CreditCardIcon = icon('credit_card');
export const DatabaseIcon = icon('storage');
export const DollarSign = icon('attach_money');
export const DollarSignIcon = icon('attach_money');
export const Download = icon('download');
export const Download2Icon = icon('download');
export const Ellipsis = icon('more_horiz');
export const EllipsisIcon = icon('more_horiz');
export const EllipsisVertical = icon('more_vert');
export const Eraser = icon('format_clear');
export const ExternalLink = icon('open_in_new');
export const ExternalLinkIcon = icon('open_in_new');
export const Eye = icon('visibility');
export const EyeIcon = icon('visibility');
export const EyeOff = icon('visibility_off');
export const EyeOffIcon = icon('visibility_off');
export const FilePen = icon('edit_note');
export const FileCheck = icon('fact_check');
export const FileText = icon('description');
export const FileTextIcon = icon('description');
export const DocsIcon = icon('description');
export const FileUp = icon('upload_file');
export const Flag = icon('flag');
export const FlagIcon = icon('flag');
export const Folder = icon('folder');
export const FolderIcon = icon('folder');
export const FolderOpen = icon('folder_open');
export const Funnel = icon('filter_alt');
export const FunnelX = icon('filter_alt_off');
export const Gauge = icon('speed');
export const GaugeIcon = icon('speed');
export const Gavel = icon('gavel');
export const GavelIcon = icon('gavel');
export const Globe = icon('travel_explore');
export const GlobeIcon = icon('travel_explore');
export const GripVertical = icon('drag_indicator');
export const HardDrive = icon('storage');
export const HeartPulse = icon('monitor_heart');
export const HeartPulseIcon = icon('monitor_heart');
export const Highlighter = icon('border_color');
export const History = icon('history');
export const HistoryIcon = icon('history');
export const Inbox = icon('inbox');
export const Info = icon('info');
export const InfoIcon = icon('info');
export const Italic = icon('format_italic');
export const KeyRound = icon('key');
export const KeyRoundIcon = icon('key');
export const Landmark = icon('account_balance');
export const Languages = icon('translate');
export const Layers = icon('layers');
export const LayersIcon = icon('layers');
export const LayoutDashboard = icon('space_dashboard');
export const LayoutDashboardIcon = icon('space_dashboard');
export const LayoutTemplate = icon('dashboard_customize');
export const LifeBuoy = icon('support');
export const LifeBuoyIcon = icon('support');
/** Atendimento do suporte do Orvya (Super Admin › Atendimento). */
export const SupportAgentIcon = icon('support_agent');
export const Lightbulb = icon('lightbulb');
export const Link = icon('link');
export const List = icon('format_list_bulleted');
export const ListChecks = icon('checklist');
export const ListOrdered = icon('format_list_numbered');
export const ListPlus = icon('add_task');
export const LoaderCircle = icon('progress_activity');
export const Lock = icon('lock');
export const LockIcon = icon('lock');
export const LogIn = icon('login');
export const LogOut = icon('logout');
export const LogOutIcon = icon('logout');
export const Mail = icon('mail');
export const MailOpen = icon('drafts');
export const Maximize = icon('fullscreen');
export const MemoryStick = icon('memory');
export const Menu = icon('menu');
export const Merge = icon('merge');
export const MessageSquare = icon('chat_bubble');
export const MessageSquareIcon = icon('chat_bubble');
export const MessageSquareText = icon('comment');
export const MessageSquareTextIcon = icon('comment');
export const MessagesSquare = icon('forum');
export const Minimize = icon('fullscreen_exit');
export const Monitor = icon('desktop_windows');
export const Network = icon('lan');
export const Newspaper = icon('newspaper');
export const OctagonXIcon = icon('dangerous');
export const Package = icon('inventory_2');
export const Palette = icon('palette');
export const Paperclip = icon('attach_file');
export const PaperclipIcon = icon('attach_file');
export const Pause = icon('pause');
export const Pencil = icon('edit');
export const Play = icon('play_arrow');
export const PlugIcon = icon('power');
export const Plus = icon('add');
export const PlusIcon = icon('add');
export const Power = icon('power_settings_new');
export const PowerOff = icon('power_off');
export const Printer = icon('print');
export const QrCode = icon('qr_code');
export const ReceiptText = icon('receipt_long');
export const ReceiptTextIcon = icon('receipt_long');
export const RefreshCw = icon('refresh');
export const RefreshCwIcon = icon('refresh');
export const Repeat = icon('repeat');
export const Rocket = icon('rocket_launch');
export const RotateCcw = icon('restart_alt');
export const Rss = icon('rss_feed');
export const Search = icon('search');
export const SearchIcon = icon('search');
export const SearchXIcon = icon('search_off');
export const Send = icon('send');
export const Server = icon('dns');
export const ServerIcon = icon('dns');
export const Settings = icon('settings');
export const SettingsIcon = icon('settings');
export const Share2 = icon('share');
export const Shield = icon('shield');
export const ShieldCheck = icon('verified_user');
export const ShieldCheckIcon = icon('verified_user');
export const ShieldIcon = icon('shield');
export const SlidersHorizontal = icon('tune');
export const SlidersHorizontalIcon = icon('tune');
export const Sparkles = icon('stars');
export const SparklesIcon = icon('stars');
export const Square = icon('check_box_outline_blank');
export const SquareCheck = icon('check_box');
export const SquareMinus = icon('indeterminate_check_box');
export const SquareKanban = icon('view_kanban');
export const SquareKanbanIcon = icon('view_kanban');
export const SquareTerminal = icon('terminal');
export const Star = icon('star');
export const Table2 = icon('table_view');
export const Tag = icon('label');
export const TagIcon = icon('label');
export const TerminalIcon = icon('terminal');
export const TextAlignCenter = icon('format_align_center');
export const TextAlignEnd = icon('format_align_right');
export const TextAlignJustify = icon('format_align_justify');
export const TextAlignStart = icon('format_align_left');
export const Timer = icon('timer');
export const TimerIcon = icon('timer');
export const Trash2 = icon('delete');
export const TrendingUp = icon('trending_up');
export const TriangleAlert = icon('warning');
export const TriangleAlertIcon = icon('warning');
export const Underline = icon('format_underlined');
export const Undo2 = icon('undo');
export const Upload = icon('upload');
export const User = icon('person');
export const UserCheck = icon('how_to_reg');
export const UserIcon = icon('person');
export const UserPlus = icon('person_add');
export const UserX = icon('person_off');
export const Users = icon('group');
export const UsersIcon = icon('group');
export const Wallet = icon('account_balance_wallet');
export const Webhook = icon('webhook');
export const Workflow = icon('account_tree');
export const WorkflowIcon = icon('account_tree');
export const Wrench = icon('build');
export const WrenchIcon = icon('build');
export const X = icon('close');
export const XIcon = icon('close');
export const PanelLeftIcon = icon('menu_open');
