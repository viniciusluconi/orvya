import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Spinner } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { appleSignIn, loadAppleId, type AppleWebStart } from '@/lib/appleId';
import { cn } from '@orvya/ui/lib/utils';
import { useAccessPreview } from '@/pages/access/accessPreview';

/** Logotipo da Apple, exigido pelas diretrizes do botão "Continuar com a Apple". */
export function AppleLogo({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

/** Botão preto no padrão da Apple, na mesma altura e largura máxima do botão do Google. */
export function AppleButtonBase({
  label = 'Continuar com a Apple',
  busy,
  disabled,
  onClick,
  className,
  tile,
  tileText = 'Apple',
}: {
  label?: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  /** Botão com o logo e "Apple", na fileira "ou continuar com" das telas de acesso (17/12/2026). */
  tile?: boolean;
  /** Texto do botão em bloco ("Apple" na fileira do login; "Continuar com a Apple" no cadastro). */
  tileText?: string;
}) {
  if (tile)
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        aria-label={label}
        title={busy ? 'Aguardando a Apple…' : label}
        className={cn('access-social-tile access-social-tile--apple', className)}
      >
        <AppleLogo size={18} />
        <span>{tileText}</span>
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        'relative inline-flex h-10 w-full max-w-[400px] items-center justify-center self-center rounded-[4px] bg-black px-10 text-sm font-medium text-white transition-colors hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50',
        className,
      )}
      style={{ fontFamily: "'Inter', var(--identity-font-family), sans-serif" }}
    >
      <AppleLogo size={20} className="absolute left-3 top-1/2 -translate-y-1/2" />
      <span>{busy ? 'Aguardando a Apple…' : label}</span>
    </button>
  );
}

/** Nonce de uso único para o popup; renovado antes de expirar (10 minutos na API) e depois de cada tentativa. */
export function useAppleWebStart(enabled = true) {
  const sdk = useQuery({
    queryKey: ['apple', 'sdk'],
    queryFn: loadAppleId,
    staleTime: Infinity,
    retry: false,
    enabled,
  });
  const start = useQuery({
    queryKey: ['apple', 'web', 'start'],
    queryFn: () => api.post<AppleWebStart>('/auth/apple/web/start', {}),
    staleTime: 8 * 60_000,
    gcTime: 0,
    retry: false,
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: 8 * 60_000,
  });
  return { sdk, start, ready: !!sdk.data && !!start.data, error: sdk.error || start.error };
}

/**
 * Entrar com a Apple na tela de login: só contas já ligadas ao ID Apple (em Meu perfil › Identificação, no web ou no
 * iPhone). O identity token vai para a API, que abre a sessão com os mesmos cookies do login com senha.
 */
export function AppleSignInButton({
  remember = false,
  onSignedIn,
  tile,
}: {
  remember?: boolean;
  /** Quadrado só com o logo (fileira "ou continuar com"). */
  tile?: boolean;
  /** Destino sugerido pela API (escritório, Portal ou painel); a tela aplica o `next` por cima. */
  onSignedIn: (redirectTo: string) => void;
}) {
  const refresh = useRefreshMe();
  const { sdk, start, ready, error: loadError } = useAppleWebStart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const click = async () => {
    if (lock.current || !sdk.data || !start.data) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let consumed = false;
    try {
      // Sem `await` antes do popup: o Safari só abre a janela dentro do clique.
      const response = await appleSignIn(sdk.data, start.data);
      if (!response) return;
      consumed = true;
      const result = await api.post<{ redirectTo: string }>('/auth/apple/web/token', {
        identityToken: response.authorization.id_token,
        remember,
      });
      await refresh();
      onSignedIn(result.redirectTo);
    } catch (cause) {
      setError(
        cause instanceof ApiError || cause instanceof Error
          ? cause.message
          : 'Não foi possível entrar com a Apple. Tente novamente.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
      // O nonce foi consumido (ou pode ter sido): a próxima tentativa recebe outro.
      if (consumed) void start.refetch();
    }
  };

  return (
    <div className={tile ? 'contents' : 'flex w-full flex-col gap-2'}>
      {ready || tile ? (
        <AppleButtonBase tile={tile} busy={busy} disabled={!ready} onClick={() => void click()} />
      ) : (
        !loadError && <Spinner compact label="Carregando Apple…" />
      )}
      {loadError ? (
        <Banner tone="danger">
          Não foi possível carregar o login com a Apple. Atualize a página e tente de novo.
        </Banner>
      ) : (
        error && <Banner tone="danger">{error}</Banner>
      )}
    </div>
  );
}

/**
 * "Cadastrar com a Apple": pede nome e e-mail. Conta já ligada ao ID Apple entra direto; sem conta, a API guarda a
 * identidade e a tela segue para `/signup?apple=1` (nome, carteira e celular, sem senha nem código).
 */
export function AppleSignupButton({
  onDone,
  tile,
  tileText,
}: {
  onDone: (redirectTo: string) => void;
  tile?: boolean;
  tileText?: string;
}) {
  const refresh = useRefreshMe();
  const preview = useAccessPreview();
  const { sdk, start, ready, error: loadError } = useAppleWebStart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const click = async () => {
    // Prévia do cadastro no Super Admin: segue para a tela da Apple sem abrir o ID Apple.
    if (preview) return preview.go('apple-identity');
    if (lock.current || !sdk.data || !start.data) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let consumed = false;
    try {
      const response = await appleSignIn(sdk.data, start.data, 'name email');
      if (!response) return;
      consumed = true;
      // A Apple só manda o nome na primeira autorização.
      const name = [response.user?.name?.firstName, response.user?.name?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim();
      const result = await api.post<{ redirectTo: string }>('/auth/apple/web/signup/start', {
        identityToken: response.authorization.id_token,
        ...(name ? { name } : {}),
      });
      if (!result.redirectTo.startsWith('/signup')) await refresh();
      onDone(result.redirectTo);
    } catch (cause) {
      setError(
        cause instanceof ApiError || cause instanceof Error
          ? cause.message
          : 'Não foi possível continuar com a Apple. Tente novamente.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
      if (consumed) void start.refetch();
    }
  };

  return (
    <div className={tile ? 'contents' : 'flex w-full flex-col gap-2'}>
      {ready || tile ? (
        <AppleButtonBase
          tile={tile}
          tileText={tileText}
          label="Cadastrar com a Apple"
          busy={busy}
          disabled={!ready}
          onClick={() => void click()}
        />
      ) : (
        !loadError && <Spinner compact label="Carregando Apple…" />
      )}
      {loadError ? (
        <Banner tone="danger">
          Não foi possível carregar o cadastro com a Apple. Atualize a página e tente de novo.
        </Banner>
      ) : (
        error && <Banner tone="danger">{error}</Banner>
      )}
    </div>
  );
}
