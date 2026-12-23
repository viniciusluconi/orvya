'use client';

/*
 * AI Elements › Message (registry.ai-sdk.dev/message.json), no desenho do Orvya. A resposta em Markdown é a do
 * Streamdown com três cuidados do app: links só para a web, e-mail e páginas do app (as do app pelo roteador), imagens
 * nunca baixadas (um endereço numa resposta levaria dados para fora) e os textos dos controles em português.
 */
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { Streamdown, defaultRehypePlugins, type ExtraProps, type StreamdownTranslations } from 'streamdown';
import { Icon, type IconName } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { ButtonGroup, ButtonGroupText } from '@orvya/ui/shadcn/button-group';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { cn } from '@orvya/ui/lib/utils';
import type { FileUIPart, UIMessageRole } from './types';

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessageRole;
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      'group flex w-full max-w-[95%] flex-col gap-2',
      from === 'user' ? 'is-user ml-auto justify-end' : 'is-assistant',
      className,
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({ children, className, ...props }: MessageContentProps) => (
  <div
    className={cn(
      'flex w-fit max-w-full min-w-0 flex-col gap-2 overflow-hidden text-sm',
      'group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground',
      'group-[.is-assistant]:text-foreground',
      className,
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageActionsProps = ComponentProps<'div'>;

export const MessageActions = ({ className, children, ...props }: MessageActionsProps) => (
  <div className={cn('flex items-center gap-1', className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = 'ghost',
  size = 'icon-sm',
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltip) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            <p className="m-0">{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return button;
};

type MessageBranchContextType = {
  currentBranch: number;
  totalBranches: number;
  goToPrevious: () => void;
  goToNext: () => void;
  branches: ReactElement[];
  setBranches: (branches: ReactElement[]) => void;
};

const MessageBranchContext = createContext<MessageBranchContextType | null>(null);

const useMessageBranch = () => {
  const context = useContext(MessageBranchContext);

  if (!context) {
    throw new Error('MessageBranch components must be used within MessageBranch');
  }

  return context;
};

export type MessageBranchProps = HTMLAttributes<HTMLDivElement> & {
  defaultBranch?: number;
  onBranchChange?: (branchIndex: number) => void;
};

export const MessageBranch = ({
  defaultBranch = 0,
  onBranchChange,
  className,
  ...props
}: MessageBranchProps) => {
  const [currentBranch, setCurrentBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<ReactElement[]>([]);

  const handleBranchChange = (newBranch: number) => {
    setCurrentBranch(newBranch);
    onBranchChange?.(newBranch);
  };

  const goToPrevious = () => {
    const newBranch = currentBranch > 0 ? currentBranch - 1 : branches.length - 1;
    handleBranchChange(newBranch);
  };

  const goToNext = () => {
    const newBranch = currentBranch < branches.length - 1 ? currentBranch + 1 : 0;
    handleBranchChange(newBranch);
  };

  const contextValue: MessageBranchContextType = {
    currentBranch,
    totalBranches: branches.length,
    goToPrevious,
    goToNext,
    branches,
    setBranches,
  };

  return (
    <MessageBranchContext.Provider value={contextValue}>
      <div className={cn('grid w-full gap-2 [&>div]:pb-0', className)} {...props} />
    </MessageBranchContext.Provider>
  );
};

export type MessageBranchContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageBranchContent = ({ children, ...props }: MessageBranchContentProps) => {
  const { currentBranch, setBranches, branches } = useMessageBranch();
  const childrenArray = (Array.isArray(children) ? children : [children]) as ReactElement[];

  // Use useEffect to update branches when they change
  useEffect(() => {
    if (branches.length !== childrenArray.length) {
      setBranches(childrenArray);
    }
  }, [childrenArray, branches, setBranches]);

  return childrenArray.map((branch, index) => (
    <div
      className={cn('grid gap-2 overflow-hidden [&>div]:pb-0', index === currentBranch ? 'block' : 'hidden')}
      key={branch.key}
      {...props}
    >
      {branch}
    </div>
  ));
};

export type MessageBranchSelectorProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessageRole;
};

export const MessageBranchSelector = ({ className, from: _from, ...props }: MessageBranchSelectorProps) => {
  const { totalBranches } = useMessageBranch();

  // Don't render if there's only one branch
  if (totalBranches <= 1) {
    return null;
  }

  return (
    <ButtonGroup
      className={cn(
        '[&>*:not(:first-child)]:rounded-l-control-md [&>*:not(:last-child)]:rounded-r-control-md',
        className,
      )}
      orientation="horizontal"
      {...props}
    />
  );
};

export type MessageBranchPreviousProps = ComponentProps<typeof Button>;

export const MessageBranchPrevious = ({ children, ...props }: MessageBranchPreviousProps) => {
  const { goToPrevious, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Versão anterior"
      disabled={totalBranches <= 1}
      onClick={goToPrevious}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <Icon name="angle-left" className="size-[15px]" />}
    </Button>
  );
};

export type MessageBranchNextProps = ComponentProps<typeof Button>;

export const MessageBranchNext = ({ children, ...props }: MessageBranchNextProps) => {
  const { goToNext, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Próxima versão"
      disabled={totalBranches <= 1}
      onClick={goToNext}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <Icon name="angle-right" className="size-[15px]" />}
    </Button>
  );
};

export type MessageBranchPageProps = HTMLAttributes<HTMLSpanElement>;

export const MessageBranchPage = ({ className, ...props }: MessageBranchPageProps) => {
  const { currentBranch, totalBranches } = useMessageBranch();

  return (
    <ButtonGroupText
      className={cn('border-none bg-transparent text-muted-foreground shadow-none', className)}
      {...props}
    >
      {currentBranch + 1} de {totalBranches}
    </ButtonGroupText>
  );
};

/** Textos dos controles do Streamdown (copiar e baixar tabelas e blocos de código, tela cheia). */
const RESPONSE_TRANSLATIONS: Partial<StreamdownTranslations> = {
  close: 'Fechar',
  copied: 'Copiado',
  copyCode: 'Copiar código',
  copyLink: 'Copiar link',
  copyTable: 'Copiar tabela',
  copyTableAsCsv: 'Copiar como CSV',
  copyTableAsMarkdown: 'Copiar como Markdown',
  copyTableAsTsv: 'Copiar como TSV',
  downloadDiagram: 'Baixar diagrama',
  downloadDiagramAsMmd: 'Baixar como MMD',
  downloadDiagramAsPng: 'Baixar como PNG',
  downloadDiagramAsSvg: 'Baixar como SVG',
  downloadFile: 'Baixar arquivo',
  downloadImage: 'Baixar imagem',
  downloadTable: 'Baixar tabela',
  downloadTableAsCsv: 'Baixar como CSV',
  downloadTableAsMarkdown: 'Baixar como Markdown',
  errorMermaid: 'Não foi possível desenhar o diagrama.',
  exitFullscreen: 'Sair da tela cheia',
  externalLinkWarning: 'O link abre um site fora do Orvya.',
  imageNotAvailable: 'Imagem indisponível',
  mermaidAriaLabel: 'Diagrama',
  mermaidFormatMmd: 'MMD',
  mermaidFormatPng: 'PNG',
  mermaidFormatSvg: 'SVG',
  openExternalLink: 'Abrir link externo?',
  openLink: 'Abrir link',
  resetView: 'Restaurar a visualização',
  tableFormatCsv: 'CSV',
  tableFormatMarkdown: 'Markdown',
  tableFormatTsv: 'TSV',
  viewFullscreen: 'Tela cheia',
  zoomIn: 'Aproximar',
  zoomOut: 'Afastar',
};

/**
 * Destinos aceitos nos links das respostas — os mesmos do Markdown das minutas (modules/captain/chat/markdown.tsx):
 * web, e-mail e páginas do app (/app/...). Qualquer outro (javascript:, data:, caminhos do servidor) vira texto.
 */
export function responseHref(href: string | undefined): string | null {
  const value = href?.trim() ?? '';
  if (/^https?:\/\/\S+$/i.test(value) || /^mailto:\S+$/i.test(value)) return value;
  if (/^\/app(?:\/\S*)?$/.test(value)) return value;
  // Atividade citada pelo Assistente: abre por cima da página atual, como as menções (`mentionHref`).
  if (/^\?activity=[\w-]+$/.test(value)) return value;
  return null;
}

const LINK_CLASS = 'font-medium text-primary-text underline underline-offset-2 [overflow-wrap:anywhere]';

function ResponseLink({ href, children }: ComponentProps<'a'> & ExtraProps) {
  const target = responseHref(href);
  if (!target) return <span>{children}</span>;
  if (target.startsWith('/app') || target.startsWith('?'))
    return (
      <Link to={target} className={LINK_CLASS}>
        {children}
      </Link>
    );
  return (
    <a href={target} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      {children}
    </a>
  );
}

/** Imagem nunca é baixada: fica o texto alternativo, quando há. */
function ResponseImage({ alt }: ComponentProps<'img'> & ExtraProps) {
  return alt ? <span className="text-muted-foreground">[{alt}]</span> : null;
}

const RESPONSE_COMPONENTS = { a: ResponseLink, img: ResponseImage };

/**
 * Plugins do HTML das respostas: os do Streamdown menos o harden (10/12/2026). Sem `defaultOrigin`, ele barrava os links
 * de atividade (`?activity=ID`) e escrevia "[blocked]" ao lado do nome; quem filtra os destinos é o ResponseLink
 * (responseHref), e as imagens nunca são baixadas (ResponseImage). O sanitize continua.
 */
export const RESPONSE_REHYPE = Object.entries(defaultRehypePlugins)
  .filter(([name]) => name !== 'harden')
  .map(([, plugin]) => plugin);

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

export const MessageResponse = memo(
  ({ className, components, translations, ...props }: MessageResponseProps) => (
    <Streamdown
      className={cn('size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0', className)}
      components={components ? { ...RESPONSE_COMPONENTS, ...components } : RESPONSE_COMPONENTS}
      translations={translations ? { ...RESPONSE_TRANSLATIONS, ...translations } : RESPONSE_TRANSLATIONS}
      linkSafety={{ enabled: false }}
      lineNumbers={false}
      rehypePlugins={RESPONSE_REHYPE}
      {...props}
    />
  ),
  // O texto e o cursor de digitação: o resto não muda entre as atualizações da resposta.
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    prevProps.isAnimating === nextProps.isAnimating &&
    prevProps.className === nextProps.className &&
    prevProps.mode === nextProps.mode,
);

MessageResponse.displayName = 'MessageResponse';

export type MessageAttachmentProps = HTMLAttributes<HTMLDivElement> & {
  data: FileUIPart;
  className?: string;
  onRemove?: () => void;
  /** Linha de apoio dos arquivos (ex.: o tamanho), embaixo do nome. */
  meta?: ReactNode;
  /** Ícone dos arquivos que não são imagem (o padrão é o clipe). */
  icon?: IconName;
};

export function MessageAttachment({
  data,
  className,
  onRemove,
  meta,
  icon,
  ...props
}: MessageAttachmentProps) {
  const filename = data.filename || '';
  const mediaType = data.mediaType?.startsWith('image/') && data.url ? 'image' : 'file';
  const isImage = mediaType === 'image';
  const attachmentLabel = filename || (isImage ? 'Imagem' : 'Anexo');

  return (
    <div
      className={cn('group relative overflow-hidden rounded-lg', isImage ? 'size-24' : 'max-w-60', className)}
      title={attachmentLabel}
      {...props}
    >
      {isImage ? (
        <img
          alt={attachmentLabel}
          className="size-full border border-border object-cover"
          height={100}
          src={data.url}
          width={100}
        />
      ) : (
        // Arquivo: o nome à vista (no registro, só o clipe com o nome na dica), porque é o que diz qual peça foi.
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card py-1.5 pr-2.5 pl-2 text-xs">
          <Icon name={icon ?? 'paperclip'} size="sm" className="shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{attachmentLabel}</span>
            {meta && <span className="block text-[11px] text-muted-foreground">{meta}</span>}
          </span>
        </div>
      )}
      {onRemove && (
        <Button
          aria-label={`Tirar ${attachmentLabel}`}
          className="absolute top-1 right-1 size-6 rounded-full bg-background/80 p-0 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 hover:bg-background focus-visible:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          type="button"
          variant="ghost"
        >
          <Icon name="times" className="size-[13px]" />
        </Button>
      )}
    </div>
  );
}

export type MessageAttachmentsProps = ComponentProps<'div'>;

export function MessageAttachments({ children, className, ...props }: MessageAttachmentsProps) {
  if (!children) {
    return null;
  }

  return (
    <div className={cn('ml-auto flex w-fit flex-wrap items-start gap-2', className)} {...props}>
      {children}
    </div>
  );
}

export type MessageToolbarProps = ComponentProps<'div'>;

export const MessageToolbar = ({ className, children, ...props }: MessageToolbarProps) => (
  <div className={cn('mt-4 flex w-full items-center justify-between gap-4', className)} {...props}>
    {children}
  </div>
);
