import {
  BadgeDollarSign, Banknote, ChartColumn, CircleCheck, Contact, Folder, FileText, History, Inbox, Landmark, ListChecks, Lock, MessagesSquare,
  Newspaper, Paperclip, Search, Server, Sparkles, SquareKanban, Wallet, Workflow, CalendarDays, type AppIcon,
} from '@orvya/ui/icons';
import { createContext, useContext, type ReactNode } from 'react';
import {
  LOGO_PATHS, LOGO_RATIO, LOGO_VIEWBOX, SUPERADMIN_RATIO, SUPERADMIN_SEAL_PATH, SUPERADMIN_STACKED_LOGO_X, SUPERADMIN_STACKED_RATIO,
  SUPERADMIN_STACKED_SEAL_PATH, SUPERADMIN_STACKED_VIEWBOX, SUPERADMIN_VIEWBOX, SYMBOL_PATHS, SYMBOL_VIEWBOX,
} from './logoPaths';

const symbols: Record<string, AppIcon> = {
  empty: Inbox,
  tasks: ListChecks,
  matters: Folder,
  contacts: Contact,
  calendar: CalendarDays,
  documents: FileText,
  finance: Wallet,
  consultations: MessagesSquare,
  publications: Newspaper,
  'alerts-ok': CircleCheck,
  search: Search,
  kanban: SquareKanban,
  workflow: Workflow,
  chart: ChartColumn,
  money: Banknote,
  appeals: Landmark,
  values: BadgeDollarSign,
  attach: Paperclip,
  history: History,
  suggestion: Sparkles,
  lock: Lock,
  server: Server,
  integrations: Workflow,
  team: Contact,
};

export type IllustrationName = keyof typeof symbols;
export type IllustrationAssets = Partial<Record<IllustrationName, string>>;
const IllustrationContext = createContext<IllustrationAssets | null>(null);

/** O aplicativo escolhe as imagens do usuário sem acoplar o kit UI à autenticação. */
export function IllustrationProvider({ assets, children }: { assets: IllustrationAssets | null; children: ReactNode }) {
  return <IllustrationContext.Provider value={assets}>{children}</IllustrationContext.Provider>;
}

/** Imagens decorativas nos estados vazios; indicadores pequenos preservam os ícones da interface. */
export function Illustration({ name, size = 160 }: { name: IllustrationName; size?: number }) {
  const assets = useContext(IllustrationContext);
  const src = assets?.[name] ?? assets?.empty;
  if (src && size > 40) return (
    <img src={src} alt="" aria-hidden="true" loading="lazy" decoding="async"
      width={Math.round(size * 1.5)} height={size}
      className="max-w-full object-contain" style={{ width: size * 1.5, height: size }} />
  );
  const Glyph = symbols[name] ?? symbols.empty;
  return <Glyph aria-hidden size={Math.min(size, 32)} />;
}

/**
 * Largura do logotipo nos cabeçalhos (igual em todas as páginas), como na aplicação de produto da identidade visual.
 * O mínimo da marca é 96 px no horizontal e 16 px no símbolo.
 */
export const HEADER_LOGO_WIDTH = 104;

/**
 * Versões aprovadas (Identidade visual › Versões): `theme` é o Azul Orvya sobre fundos claros e o negativo (branco) no
 * tema escuro; `white` para fundos escuros e o Azul Orvya; `sky` (Céu) sobre Marinho quando a marca precisa aparecer em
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
function logoSize(ratio: number, width: number | undefined, height: number | undefined, fallbackHeight: number) {
  const h = width ? Math.round(width / ratio * 10) / 10 : height ?? fallbackHeight;
  return { width: width ?? Math.round(h * ratio), height: h };
}

/** Logotipo oficial Orvya; `inverted` é o atalho da versão branca para fundos escuros. */
export function Logo({ height, width, inverted, tone }: { height?: number; width?: number; inverted?: boolean; tone?: LogoTone }) {
  const size = logoSize(LOGO_RATIO, width, height, 28);
  return (
    <svg viewBox={LOGO_VIEWBOX} role="img" aria-label="Orvya" {...size} style={{ display: 'block', maxWidth: '100%', height: 'auto', fill: LOGO_FILL[tone ?? (inverted ? 'white' : 'theme')] }}>
      {LOGO_PATHS.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

/** Símbolo Orvya (avatar, favicon e ícone do aplicativo), nas mesmas versões do logotipo. */
export function LogoSymbol({ size = 24, tone = 'theme', label }: { size?: number; tone?: LogoTone; label?: string }) {
  return (
    <svg viewBox={SYMBOL_VIEWBOX} width={size} height={size} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ display: 'block', flexShrink: 0, fill: LOGO_FILL[tone] }}>
      {SYMBOL_PATHS.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

/**
 * Logo do Painel SuperAdmin (logo original + selo SUPERADMIN), que diferencia o painel interno do produto usado pelo
 * escritório. Barra superior clara: horizontal em cor (`theme`, negativo no tema escuro); barra lateral escura:
 * empilhada negativa (`stacked tone="negative"`, logo branco e selo em Céu). Mínimos: horizontal com 32 px de altura e
 * empilhada com 120 px de largura.
 */
export function SuperAdminLogo({ height, width, stacked, tone = 'theme' }: { height?: number; width?: number; stacked?: boolean; tone?: 'theme' | 'negative' | 'white' | 'navy' }) {
  const size = logoSize(stacked ? SUPERADMIN_STACKED_RATIO : SUPERADMIN_RATIO, width, height, stacked ? 63 : 32);
  const [logo, seal] = {
    theme: [LOGO_FILL.theme, 'var(--logo-seal, var(--identity-brand))'],
    negative: [LOGO_FILL.white, LOGO_FILL.sky],
    white: [LOGO_FILL.white, LOGO_FILL.white],
    navy: [LOGO_FILL.navy, LOGO_FILL.navy],
  }[tone];
  return (
    <svg viewBox={stacked ? SUPERADMIN_STACKED_VIEWBOX : SUPERADMIN_VIEWBOX} role="img" aria-label="Orvya SuperAdmin" {...size} style={{ display: 'block', maxWidth: '100%', height: 'auto' }}>
      <g style={{ fill: logo }} transform={stacked ? `translate(${SUPERADMIN_STACKED_LOGO_X} 0)` : undefined}>
        {LOGO_PATHS.map((d) => <path key={d} d={d} />)}
      </g>
      <path style={{ fill: seal }} fillRule="evenodd" d={stacked ? SUPERADMIN_STACKED_SEAL_PATH : SUPERADMIN_SEAL_PATH} />
    </svg>
  );
}
