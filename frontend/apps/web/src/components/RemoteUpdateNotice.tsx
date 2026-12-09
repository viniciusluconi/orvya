import { Banner, Button } from '@orvya/ui';

/** Aviso de que os dados salvos mudaram durante a edição (o rascunho fica preservado), com o atalho para revisá-los. */
export function RemoteUpdateNotice({ visible, onReview }: { visible: boolean; onReview: () => void }) {
  if (!visible) return null;
  return (
    <Banner
      tone="warning"
      action={
        <Button variant="link" className="underline" onClick={onReview}>
          Revisar dados atualizados
        </Button>
      }
    >
      Os dados salvos foram atualizados durante sua edição. Seu rascunho foi preservado. Confira a versão
      atual antes de salvar.
    </Banner>
  );
}
