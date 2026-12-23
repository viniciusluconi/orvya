'use client';

/*
 * AI Elements › Tool (registry.ai-sdk.dev/tool.json): uma chamada de ferramenta da IA, recolhível, com a situação, os
 * parâmetros e o resultado.
 */
import { isValidElement, type ComponentProps, type ReactNode } from 'react';
import { Icon } from '@orvya/ui';
import { Badge } from '@orvya/ui/shadcn/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { cn } from '@orvya/ui/lib/utils';
import { CodeBlock } from './code-block';
import type { ToolState } from './types';

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible className={cn('not-prose group mb-4 w-full rounded-md border', className)} {...props} />
);

export type ToolHeaderProps = {
  title?: string;
  /** Nome técnico da ferramenta (`tool-<nome>`), usado quando não há título. */
  type: string;
  state: ToolState;
  className?: string;
};

const STATUS_LABEL: Record<ToolState, string> = {
  'input-streaming': 'Preparando',
  'input-available': 'Em andamento',
  'approval-requested': 'Aguardando aprovação',
  'approval-responded': 'Respondida',
  'output-available': 'Concluída',
  'output-error': 'Erro',
  'output-denied': 'Recusada',
};

const STATUS_ICON: Record<ToolState, ReactNode> = {
  'input-streaming': <Icon name="circle" className="size-[17px]" />,
  'input-available': <Icon name="clock" className="size-[17px] motion-safe:animate-pulse" />,
  'approval-requested': <Icon name="clock" className="size-[17px] text-warning" />,
  'approval-responded': <Icon name="check-circle" className="size-[17px] text-primary-text" />,
  'output-available': <Icon name="check-circle" className="size-[17px] text-success" />,
  'output-error': <Icon name="times-circle" className="size-[17px] text-destructive" />,
  'output-denied': <Icon name="times-circle" className="size-[17px] text-destructive" />,
};

export const getStatusBadge = (status: ToolState) => (
  <Badge className="gap-1.5 rounded-full text-xs" variant="secondary">
    {STATUS_ICON[status]}
    {STATUS_LABEL[status]}
  </Badge>
);

export const ToolHeader = ({ className, title, type, state, ...props }: ToolHeaderProps) => (
  <CollapsibleTrigger
    className={cn('flex w-full items-center justify-between gap-4 p-3', className)}
    {...props}
  >
    <div className="flex min-w-0 items-center gap-2">
      <Icon name="wrench" className="size-[17px] shrink-0 text-muted-foreground" />
      <span className="truncate text-sm font-medium">{title ?? type.split('-').slice(1).join('-')}</span>
      {getStatusBadge(state)}
    </div>
    <Icon
      name="angle-down"
      className="size-[17px] shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
    />
  </CollapsibleTrigger>
);

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent className={cn('text-popover-foreground outline-none', className)} {...props} />
);

export type ToolInputProps = ComponentProps<'div'> & {
  input: unknown;
};

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => (
  <div className={cn('space-y-2 overflow-hidden p-4', className)} {...props}>
    <h4 className="m-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">Parâmetros</h4>
    <div className="rounded-md bg-muted/50">
      <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
    </div>
  </div>
);

export type ToolOutputProps = ComponentProps<'div'> & {
  output: unknown;
  errorText: string | undefined;
};

export const ToolOutput = ({ className, output, errorText, ...props }: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null;
  }

  let Output = <div>{output as ReactNode}</div>;

  if (typeof output === 'object' && !isValidElement(output)) {
    Output = <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />;
  } else if (typeof output === 'string') {
    Output = <CodeBlock code={output} language="json" />;
  }

  return (
    <div className={cn('space-y-2 p-4', className)} {...props}>
      <h4 className="m-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {errorText ? 'Erro' : 'Resultado'}
      </h4>
      <div
        className={cn(
          'overflow-x-auto rounded-md text-xs [&_table]:w-full',
          errorText ? 'bg-destructive/10 text-destructive' : 'bg-muted/50 text-foreground',
        )}
      >
        {errorText && <div>{errorText}</div>}
        {Output}
      </div>
    </div>
  );
};
