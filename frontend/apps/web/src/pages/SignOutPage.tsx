import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageLoading } from '@orvya/ui';
import { useSignOut } from '@/lib/auth';
import { safeReturnUrl } from '@/lib/siteLinks';
import { PublicLayout } from '@/layouts/PublicLayout';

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
      try { await signOut(); } catch { /* Sem sessão (ou já encerrada): segue para o destino. */ }
      window.location.replace(target);
    })();
  }, [signOut, target]);
  return <PublicLayout><PageLoading label="Saindo do Orvya…" /></PublicLayout>;
}
