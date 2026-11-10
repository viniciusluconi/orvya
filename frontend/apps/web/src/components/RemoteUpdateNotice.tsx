import { TriangleAlertIcon } from '@orvya/ui/icons';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';

export function RemoteUpdateNotice({ visible, onReview }: { visible: boolean; onReview: () => void }) {
  if (!visible) return null;
  return (
    <Alert role="note" variant="warning">
      <TriangleAlertIcon />
      <AlertDescription>
        <p className="m-0">Os dados salvos foram atualizados durante sua edição. Seu rascunho foi preservado. Confira a versão atual antes de salvar.</p>
        <Button variant="link" className="underline" onClick={onReview}>Revisar dados atualizados</Button>
      </AlertDescription>
    </Alert>
  );
}
