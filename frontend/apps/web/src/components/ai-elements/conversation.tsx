'use client';

/*
 * AI Elements › Conversation (registry.ai-sdk.dev/conversation.json), no desenho do Orvya: a área da conversa que
 * acompanha o fim enquanto a resposta chega (use-stick-to-bottom) e para de acompanhar quando a pessoa sobe para ler.
 */
import { useCallback, type ComponentProps, type ReactNode } from 'react';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { Icon } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

/** O que a conversa expõe por `contextRef` (ex.: `scrollToBottom` ao enviar uma pergunta). */
export type { StickToBottomContext as ConversationContext } from 'use-stick-to-bottom';

export type ConversationProps = ComponentProps<typeof StickToBottom>;

export const Conversation = ({ className, ...props }: ConversationProps) => (
  <StickToBottom
    className={cn('relative flex-1 overflow-y-hidden', className)}
    initial="smooth"
    resize="smooth"
    role="log"
    {...props}
  />
);

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content>;

export const ConversationContent = ({ className, ...props }: ConversationContentProps) => (
  <StickToBottom.Content className={cn('flex flex-col gap-8 p-4', className)} {...props} />
);

export type ConversationEmptyStateProps = ComponentProps<'div'> & {
  title?: string;
  description?: string;
  icon?: ReactNode;
};

export const ConversationEmptyState = ({
  className,
  title = 'Nenhuma mensagem ainda',
  description = 'Comece a conversa para ver as mensagens aqui.',
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn('flex size-full flex-col items-center justify-center gap-3 p-8 text-center', className)}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="m-0 text-sm font-medium">{title}</h3>
          {description && <p className="m-0 text-sm text-muted-foreground">{description}</p>}
        </div>
      </>
    )}
  </div>
);

export type ConversationScrollButtonProps = ComponentProps<typeof Button>;

/** Sem `children`, só a seta; com eles (ex.: a seta e "Ir para o fim"), o botão mostra o que vier. */
export const ConversationScrollButton = ({
  className,
  children,
  'aria-label': label = 'Ir para o fim da conversa',
  ...props
}: ConversationScrollButtonProps) => {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();

  const handleScrollToBottom = useCallback(() => {
    void scrollToBottom();
  }, [scrollToBottom]);

  return (
    !isAtBottom && (
      <Button
        className={cn('absolute bottom-4 left-[50%] translate-x-[-50%] rounded-full', className)}
        onClick={handleScrollToBottom}
        size="icon-sm"
        type="button"
        variant="outline"
        aria-label={label}
        title={label}
        {...props}
      >
        {children ?? <Icon name="arrow-down" className="size-[17px]" />}
      </Button>
    )
  );
};
