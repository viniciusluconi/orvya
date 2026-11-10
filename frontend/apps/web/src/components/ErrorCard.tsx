import { CircleAlertIcon, RefreshCwIcon } from '@orvya/ui/icons';
import { Alert, AlertDescription, AlertTitle } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { ApiError, errorMessage } from '@/lib/api';

/** Adapta erros HTTP à apresentação única de falha recuperável. */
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
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle className="line-clamp-none">{title}</AlertTitle>
      <AlertDescription className="[overflow-wrap:anywhere]">
        <p className="m-0">{errorMessage(error)}</p>
        {error instanceof ApiError && error.requestId && <small className="block text-xs">Referência para o suporte: {error.requestId}</small>}
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
            <RefreshCwIcon />
            Tentar novamente
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
