import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Spinner } from '@orvya/ui';
import { useSignOut } from '@/lib/auth';
import { safeReturnUrl } from '@/lib/siteLinks';
import { AccessCard, AccessPage } from '@/pages/access/AccessFrame';

let leaving = false;

/**
 * `/sair?volta=<endereço do site>`: o "Sair" do menu do avatar no domínio do site chega aqui, no host do app (onde está
 * a sessão), encerra a sessão pelo mesmo fluxo do app e volta para a página do site. Só aceita voltar para o domínio
 * do site ou para um caminho local.
 */
export default function SignOutPage() {
  const signOut = useSignOut();
  const [params] = useSearchParams();
  const target = safeReturnUrl(params.get('volta'));
  useEffect(() => {
    if (leaving) return;
    leaving = true;
    void (async () => {
      try {
        await signOut();
      } catch {
        /* Sem sessão (ou já encerrada): segue para o destino. */
      }
      window.location.replace(target);
    })();
  }, [signOut, target]);
  return (
    <AccessPage brand="static">
      <AccessCard>
        <Spinner label="Saindo do Orvya…" />
      </AccessCard>
    </AccessPage>
  );
}
