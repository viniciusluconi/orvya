'use client';

/*
 * AI Elements › Chain of Thought (registry.ai-sdk.dev/chain-of-thought.json): as etapas do que a IA fez, recolhíveis.
 * No Orvya, o cabeçalho e o conteúdo ficam num Collapsible só (no registro, dois), para o botão apontar para o painel
 * que abre (aria-controls) — e o cabeçalho aceita o ícone de quem usa (a consulta em curso gira).
 */
import { createContext, memo, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import { useControllableState } from '@radix-ui/react-use-controllable-state';
import { Icon } from '@orvya/ui';
import type { AppIcon } from '@orvya/ui/icons';
import { Badge } from '@orvya/ui/shadcn/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { cn } from '@orvya/ui/lib/utils';

type ChainOfThoughtContextValue = {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
};

const ChainOfThoughtContext = createContext<ChainOfThoughtContextValue | null>(null);

const useChainOfThought = () => {
  const context = useContext(ChainOfThoughtContext);
  if (!context) {
    throw new Error('ChainOfThought components must be used within ChainOfThought');
  }
  return context;
};

export type ChainOfThoughtProps = ComponentProps<'div'> & {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export const ChainOfThought = memo(
  ({ className, open, defaultOpen = false, onOpenChange, children, ...props }: ChainOfThoughtProps) => {
    const [isOpen, setIsOpen] = useControllableState({
      prop: open,
      defaultProp: defaultOpen,
      onChange: onOpenChange,
    });

    const chainOfThoughtContext = useMemo(() => ({ isOpen, setIsOpen }), [isOpen, setIsOpen]);

    return (
      <ChainOfThoughtContext.Provider value={chainOfThoughtContext}>
        <Collapsible open={isOpen} onOpenChange={setIsOpen} asChild>
          <div className={cn('not-prose max-w-prose', className)} {...props}>
            {children}
          </div>
        </Collapsible>
      </ChainOfThoughtContext.Provider>
    );
  },
);

export type ChainOfThoughtHeaderProps = ComponentProps<typeof CollapsibleTrigger> & {
  /** Ícone à esquerda do título (o padrão é a lâmpada). */
  icon?: ReactNode;
};

export const ChainOfThoughtHeader = memo(
  ({ className, children, icon, ...props }: ChainOfThoughtHeaderProps) => {
    const { isOpen } = useChainOfThought();

    return (
      <CollapsibleTrigger
        className={cn(
          'flex w-full items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground',
          className,
        )}
        {...props}
      >
        {icon ?? <Icon name="lightbulb" className="size-[17px]" />}
        <span className="min-w-0 flex-1 truncate text-left">{children ?? 'Raciocínio'}</span>
        <Icon
          name="angle-down"
          className={cn(
            'size-[17px] transition-transform motion-reduce:transition-none',
            isOpen ? 'rotate-180' : 'rotate-0',
          )}
        />
      </CollapsibleTrigger>
    );
  },
);

export type ChainOfThoughtStepProps = ComponentProps<'div'> & {
  icon?: AppIcon;
  label: ReactNode;
  description?: ReactNode;
  status?: 'complete' | 'active' | 'pending';
};

export const ChainOfThoughtStep = memo(
  ({
    className,
    icon: StepIcon,
    label,
    description,
    status = 'complete',
    children,
    ...props
  }: ChainOfThoughtStepProps) => {
    const statusStyles = {
      complete: 'text-muted-foreground',
      active: 'text-foreground',
      pending: 'text-muted-foreground/50',
    };

    return (
      <div
        className={cn(
          'flex gap-2 text-sm',
          statusStyles[status],
          'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-2',
          className,
        )}
        {...props}
      >
        <div className="relative mt-0.5">
          {StepIcon ? (
            <StepIcon className="size-[17px]" />
          ) : (
            <span aria-hidden className="flex size-4 items-center justify-center">
              <span className="size-1 rounded-full bg-current" />
            </span>
          )}
          <div className="absolute top-7 bottom-0 left-1/2 -mx-px w-px bg-border" />
        </div>
        <div className="flex-1 space-y-2 overflow-hidden">
          <div>{label}</div>
          {description && <div className="text-xs text-muted-foreground">{description}</div>}
          {children}
        </div>
      </div>
    );
  },
);

export type ChainOfThoughtSearchResultsProps = ComponentProps<'div'>;

export const ChainOfThoughtSearchResults = memo(
  ({ className, ...props }: ChainOfThoughtSearchResultsProps) => (
    <div className={cn('flex flex-wrap items-center gap-2', className)} {...props} />
  ),
);

export type ChainOfThoughtSearchResultProps = ComponentProps<typeof Badge>;

export const ChainOfThoughtSearchResult = memo(
  ({ className, children, ...props }: ChainOfThoughtSearchResultProps) => (
    <Badge className={cn('gap-1 px-2 py-0.5 text-xs font-normal', className)} variant="secondary" {...props}>
      {children}
    </Badge>
  ),
);

export type ChainOfThoughtContentProps = ComponentProps<typeof CollapsibleContent>;

export const ChainOfThoughtContent = memo(({ className, children, ...props }: ChainOfThoughtContentProps) => (
  <CollapsibleContent
    className={cn('mt-2 space-y-3 text-popover-foreground outline-none', className)}
    {...props}
  >
    {children}
  </CollapsibleContent>
));

export type ChainOfThoughtImageProps = ComponentProps<'div'> & {
  caption?: string;
};

export const ChainOfThoughtImage = memo(
  ({ className, children, caption, ...props }: ChainOfThoughtImageProps) => (
    <div className={cn('mt-2 space-y-2', className)} {...props}>
      <div className="relative flex max-h-[22rem] items-center justify-center overflow-hidden rounded-lg bg-muted p-3">
        {children}
      </div>
      {caption && <p className="m-0 text-xs text-muted-foreground">{caption}</p>}
    </div>
  ),
);

ChainOfThought.displayName = 'ChainOfThought';
ChainOfThoughtHeader.displayName = 'ChainOfThoughtHeader';
ChainOfThoughtStep.displayName = 'ChainOfThoughtStep';
ChainOfThoughtSearchResults.displayName = 'ChainOfThoughtSearchResults';
ChainOfThoughtSearchResult.displayName = 'ChainOfThoughtSearchResult';
ChainOfThoughtContent.displayName = 'ChainOfThoughtContent';
ChainOfThoughtImage.displayName = 'ChainOfThoughtImage';
