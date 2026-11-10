import {
  BadgeDollarSign, Banknote, ChartColumn, CircleCheck, Contact, Folder, FileText, History, Inbox, Landmark, ListChecks, Lock, MessagesSquare,
  Newspaper, Paperclip, Search, Server, Sparkles, SquareKanban, Wallet, Workflow, CalendarDays, type AppIcon,
} from '@orvya/ui/icons';
import { createContext, useContext, type ReactNode } from 'react';
import { LOGO_PATHS, LOGO_RATIO, LOGO_VIEWBOX } from './logoPaths';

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
  signatures: FileText,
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

/** Logotipo oficial Orvya, na cor primária da marca; `inverted` usa a versão branca para fundos escuros. */
/** Largura do logotipo nos cabeçalhos (igual em todas as páginas). */
export const HEADER_LOGO_WIDTH = 120;

export function Logo({ height: heightProp, width: widthProp, inverted }: { height?: number; width?: number; inverted?: boolean }) {
  const height = widthProp ? Math.round(widthProp / LOGO_RATIO * 10) / 10 : heightProp ?? 28;
  const width = widthProp ?? Math.round(height * LOGO_RATIO);
  return (
    <svg
      viewBox={LOGO_VIEWBOX}
      role="img"
      aria-label="Orvya"
      height={height}
      width={width}
      fill="currentColor"
      style={{ display: 'block', maxWidth: '100%', height: 'auto', color: inverted ? 'var(--identity-primary-foreground)' : 'var(--identity-brand)' }}
    >
      {LOGO_PATHS.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
