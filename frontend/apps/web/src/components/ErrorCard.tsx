import { ErrorState } from '@orvya/ui';
import { ApiError, errorMessage } from '@/lib/api';

/**
 * Adapta erros HTTP ao estado de falha único do design system (`ErrorState`): a mensagem amigável do erro e, quando a
 * API informa, a referência para o suporte.
 */
export function ErrorCard({
  error,
  onRetry,
  title = 'Não foi possível carregar os dados.',
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <ErrorState
      title={title}
      description={errorMessage(error)}
      reference={error instanceof ApiError ? error.requestId : undefined}
      onRetry={onRetry}
    />
  );
}
