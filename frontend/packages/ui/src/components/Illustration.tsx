import {
  BadgeDollarSign,
  Banknote,
  Bell,
  Calculator,
  ChartColumn,
  CircleAlert,
  CircleCheck,
  CirclePlay,
  Contact,
  Download,
  FileText,
  Folder,
  Funnel,
  History,
  Inbox,
  Landmark,
  ListChecks,
  Lock,
  MessageSquareText,
  MessagesSquare,
  Monitor,
  Newspaper,
  Paperclip,
  ReceiptText,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  Wallet,
  Workflow,
  CalendarDays,
  CircleHelp,
  ICON_SIZES,
  type AppIcon,
  type IconSize,
} from '@orvya/ui/icons';
import { IllustrationArt, type IllustrationName } from './illustrations';
import {
  LOGO_PATHS,
  LOGO_RATIO,
  LOGO_VIEWBOX,
  SUPERADMIN_RATIO,
  SUPERADMIN_SEAL_PATH,
  SUPERADMIN_STACKED_LOGO_X,
  SUPERADMIN_STACKED_RATIO,
  SUPERADMIN_STACKED_SEAL_PATH,
  SUPERADMIN_STACKED_VIEWBOX,
  SUPERADMIN_VIEWBOX,
  SYMBOL_PATHS,
  SYMBOL_VIEWBOX,
} from './logoPaths';

export { IllustrationArt, ILLUSTRATIONS, type IllustrationName } from './illustrations';

/** Ícone da ilustração nos tamanhos pequenos (até 40 px), em que a cena não se lê. */
const symbols: Record<IllustrationName, AppIcon> = {
  empty: Inbox,
  inbox: Inbox,
  tasks: ListChecks,
  'alerts-ok': CircleCheck,
  matters: Folder,
  contacts: Contact,
  calendar: CalendarDays,
  documents: FileText,
  finance: Wallet,
  money: Banknote,
  charges: ReceiptText,
  invoice: ReceiptText,
  consultations: MessagesSquare,
  comments: MessageSquareText,
  notifications: Bell,
  publications: Newspaper,
  search: Search,
  filter: Funnel,
  'not-found': CircleHelp,
  error: CircleAlert,
  workflow: Workflow,
  chart: ChartColumn,
  appeals: Landmark,
  bank: Landmark,
  values: BadgeDollarSign,
  calculations: Calculator,
  attach: Paperclip,
  history: History,
  suggestion: Sparkles,
  lock: Lock,
  server: Server,
  integrations: Workflow,
  team: Users,
  devices: Monitor,
  settings: Settings,
  portal: ShieldCheck,
  plans: Sparkles,
  coupon: Tag,
  export: Download,
  support: CircleHelp,
  videos: CirclePlay,
};

/** Maior degrau da escala de ícones que cabe em `size` (a partir de 16 px, o menor legível). */
function iconStep(size: number): IconSize {
  const steps = Object.entries(ICON_SIZES) as [IconSize, number][];
  return steps.reduce<IconSize>((best, [step, px]) => (px <= size ? step : best), 'xs');
}

/**
 * Ilustração do lugar (estados vazios, suporte, avisos): cena própria em SVG, igual para todas as pessoas, nas cores da
 * paleta e do tema. Altura `size` e largura 1,5 × `size`; até 40 px vira o ícone correspondente, no maior degrau da
 * escala de ícones que cabe na altura.
 */
export function Illustration({ name, size = 160 }: { name: IllustrationName; size?: number }) {
  if (size > 40) return <IllustrationArt name={name} width={Math.round(size * 1.5)} height={size} />;
  const Glyph = symbols[name] ?? symbols.empty;
  return <Glyph aria-hidden className="text-primary dark:text-primary-text" size={iconStep(size)} />;
}

/**
 * Largura do logotipo nos cabeçalhos do site, da central de ajuda, do portal e das telas de acesso (o Super Admin usa o
 * próprio logo): 130 px, com a altura proporcional (≈ 38 px; o `Logo` calcula pela proporção e nunca estica). Nos
 * cabeçalhos ele desce 4 px (`HEADER_LOGO_OFFSET`) para alinhar com os itens da barra. O mínimo da marca é 96 px no
 * horizontal e 16 px no símbolo. No aplicativo, o logotipo é menor (`SIDEBAR_LOGO_WIDTH` e `COMPACT_HEADER_LOGO_WIDTH`).
 */
export const HEADER_LOGO_WIDTH = 130;
/**
 * Logotipo no topo do menu lateral expandido do aplicativo: 112 px (≈ 33 px de altura), um pouco menor que nos
 * cabeçalhos, para não pesar sobre os itens do menu (pedido do responsável em 17/11/2026).
 */
export const SIDEBAR_LOGO_WIDTH = 112;
/**
 * Logotipo no cabeçalho do aplicativo quando o menu está recuado ou em gaveta no tablet:
 * 96 px (≈ 28 px de altura), o mínimo da marca no horizontal, ao lado da pesquisa.
 */
export const COMPACT_HEADER_LOGO_WIDTH = 96;
/** Deslocamento do logotipo nos cabeçalhos: 4 px para baixo. */
export const HEADER_LOGO_OFFSET = 'translate-y-[4px]';

/**
 * Versões aprovadas (Identidade visual › Versões): `theme` usa o azul primário nos dois temas; `white` para fundos escuros e o Azul Orvya; `sky` (Céu) sobre Marinho quando a marca precisa aparecer em
 * cor; `navy` (Marinho) é a monocromática. Não distorça, gire, aplique sombras ou outras cores.
 */
export type LogoTone = 'theme' | 'white' | 'sky' | 'navy';
const LOGO_FILL: Record<LogoTone, string> = {
  theme: 'var(--logo, var(--identity-brand))',
  white: 'var(--identity-primary-foreground)',
  sky: 'var(--identity-sky)',
  navy: 'var(--identity-navy)',
};

/** Medidas a partir da largura (que manda) ou da altura, mantendo a proporção do arquivo oficial. */
function logoSize(
  ratio: number,
  width: number | undefined,
  height: number | undefined,
  fallbackHeight: number,
) {
  const h = width ? Math.round((width / ratio) * 10) / 10 : (height ?? fallbackHeight);
  return { width: width ?? Math.round(h * ratio), height: h };
}

/** Logotipo oficial Orvya; `inverted` é o atalho da versão branca para fundos escuros. */
export function Logo({
  height,
  width,
  inverted,
  tone,
}: {
  height?: number;
  width?: number;
  inverted?: boolean;
  tone?: LogoTone;
}) {
  const size = logoSize(LOGO_RATIO, width, height, 28);
  return (
    <svg
      viewBox={LOGO_VIEWBOX}
      role="img"
      aria-label="Orvya"
      {...size}
      style={{
        display: 'block',
        maxWidth: '100%',
        height: 'auto',
        fill: LOGO_FILL[tone ?? (inverted ? 'white' : 'theme')],
      }}
    >
      {LOGO_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Símbolo Orvya (avatar, favicon e ícone do aplicativo), nas mesmas versões do logotipo. */
export function LogoSymbol({
  size = 24,
  tone = 'theme',
  label,
}: {
  size?: number;
  tone?: LogoTone;
  label?: string;
}) {
  return (
    <svg
      viewBox={SYMBOL_VIEWBOX}
      width={size}
      height={size}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ display: 'block', flexShrink: 0, fill: LOGO_FILL[tone] }}
    >
      {SYMBOL_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/**
 * Logo do Painel SuperAdmin (logo original + selo SUPERADMIN), que diferencia o painel interno do produto usado pelo
 * escritório. Barra superior clara: horizontal em cor (`theme`); barra lateral escura:
 * empilhada em azul primário com selo em Céu. Mínimos: horizontal com 32 px de altura e
 * empilhada com 120 px de largura.
 */
export function SuperAdminLogo({
  height,
  width,
  stacked,
  tone = 'theme',
}: {
  height?: number;
  width?: number;
  stacked?: boolean;
  tone?: 'theme' | 'negative' | 'white' | 'navy';
}) {
  const size = logoSize(
    stacked ? SUPERADMIN_STACKED_RATIO : SUPERADMIN_RATIO,
    width,
    height,
    stacked ? 63 : 32,
  );
  const [logo, seal] = {
    theme: [LOGO_FILL.theme, 'var(--logo-seal, var(--identity-brand))'],
    negative: [LOGO_FILL.white, LOGO_FILL.sky],
    white: [LOGO_FILL.white, LOGO_FILL.white],
    navy: [LOGO_FILL.navy, LOGO_FILL.navy],
  }[tone];
  return (
    <svg
      viewBox={stacked ? SUPERADMIN_STACKED_VIEWBOX : SUPERADMIN_VIEWBOX}
      role="img"
      aria-label="Orvya SuperAdmin"
      {...size}
      style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
    >
      <g style={{ fill: logo }} transform={stacked ? `translate(${SUPERADMIN_STACKED_LOGO_X} 0)` : undefined}>
        {LOGO_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <path
        style={{ fill: seal }}
        fillRule="evenodd"
        d={stacked ? SUPERADMIN_STACKED_SEAL_PATH : SUPERADMIN_SEAL_PATH}
      />
    </svg>
  );
}
