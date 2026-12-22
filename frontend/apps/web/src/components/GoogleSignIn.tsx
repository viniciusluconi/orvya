import { useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Banner } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import './GoogleSignIn.css';
import { currentOrigin } from '@/lib/origin';
import { useAccessPreview } from '@/pages/access/accessPreview';

/** Mensagens dos códigos `?erroGoogle=` devolvidos por `/auth/google/callback`. */
const GOOGLE_ERRORS: Record<string, string> = {
  indisponivel: 'O login com Google não está disponível no momento.',
  cancelado: 'O login com Google foi cancelado.',
  'sessao-expirada': 'A tentativa de login com Google expirou. Tente novamente.',
  'email-nao-verificado': 'O e-mail da sua conta Google não está verificado.',
  'vinculo-necessario':
    'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte o Google em Meu perfil › Identificação.',
  'sem-conta':
    'Não há conta Orvya ligada a esta conta Google. Peça um convite ao administrador do seu escritório.',
  'sem-acesso': 'Seu acesso está desativado. Procure o administrador do escritório.',
  desativado: 'Sua conta está desativada. Procure o administrador do escritório.',
  'convite-invalido': 'Convite inválido ou expirado. Peça um novo convite ao administrador.',
  'convite-email': 'Use a conta Google do e-mail que recebeu o convite.',
  'conta-ligada': 'Esta conta Google já está ligada a outro usuário do Orvya.',
  'cadastro-desativado': 'O cadastro de novos escritórios está desativado.',
  limite: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
  manutencao: 'A plataforma está em manutenção. Tente novamente em instantes.',
  falhou: 'Não foi possível entrar com o Google. Tente novamente.',
};

export const googleErrorMessage = (code: string) => GOOGLE_ERRORS[code] ?? GOOGLE_ERRORS.falhou;

/** Faixa de erro do retorno do Google (`?erroGoogle=<código>`). */
export function GoogleErrorBanner() {
  const [params] = useSearchParams();
  const code = params.get('erroGoogle');
  return code ? <Banner tone="danger">{googleErrorMessage(code)}</Banner> : null;
}

/** Logotipo "G" do Google (cores oficiais), exigido pelas diretrizes de marca do botão. */
export function GoogleLogo({ size = 18 }: { size?: number }) {
  return <img src="/google.svg" width={size} height={size} alt="" aria-hidden="true" />;
}

/**
 * "Fazer login com o Google": navegação de página inteira para `/api/v1/auth/google/start`, que grava o
 * estado do fluxo (state, nonce e PKCE) e redireciona ao Google.
 */
export function GoogleButton({
  purpose = 'LOGIN',
  label = 'Fazer login com o Google',
  next,
  remember,
  invite,
  disabled,
  className,
  tile,
  tileText = 'Google',
  onStart,
}: {
  purpose?: 'LOGIN' | 'SIGNUP' | 'INVITE';
  label?: string;
  next?: string | null;
  remember?: boolean;
  invite?: string;
  disabled?: boolean;
  className?: string;
  /** Botão com o logo e "Google", na fileira "ou continuar com" das telas de acesso (17/12/2026). */
  tile?: boolean;
  /** Texto do botão em bloco ("Google" na fileira do login; "Continuar com o Google" no cadastro). */
  tileText?: string;
  /** Chamado antes de sair para o Google (ex.: guardar o "usado da última vez"). */
  onStart?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const preview = useAccessPreview();
  const q = new URLSearchParams({ purpose });
  if (next) q.set('next', next);
  if (remember) q.set('remember', '1');
  if (invite) q.set('invite', invite);
  // Origem do acesso: o servidor a guarda antes de ir ao Google, para o cadastro que voltar de lá.
  if (purpose !== 'INVITE')
    for (const [key, value] of Object.entries(currentOrigin())) if (value && !q.has(key)) q.set(key, value);
  const content = busy ? 'Redirecionando…' : label;
  const linkProps = {
    href: disabled ? undefined : `/api/v1/auth/google/start?${q}`,
    'aria-disabled': busy || disabled || undefined,
    onClick: async (event: MouseEvent<HTMLAnchorElement>) => {
      // Prévia do cadastro no Super Admin: segue para a tela do Google sem sair da página.
      if (preview) {
        event.preventDefault();
        preview.go('google-identity');
        return;
      }
      if (lock.current || disabled) {
        event.preventDefault();
        return;
      }
      lock.current = true;
      event.preventDefault();
      setBusy(true);
      onStart?.();
      window.location.assign(`/api/v1/auth/google/start?${q}`);
    },
  };
  if (tile)
    return (
      <a
        {...linkProps}
        aria-label={label}
        aria-busy={busy || undefined}
        title={label}
        className={cn('access-social-tile access-social-tile--google', className)}
      >
        <span className="access-social-tile-badge" aria-hidden>
          <GoogleLogo size={14} />
        </span>
        <span>{tileText}</span>
      </a>
    );
  // Todos os propósitos usam o mesmo botão no padrão do Google (GoogleSignIn.css).
  return (
    <a {...linkProps} className={cn('gsi-material-button w-full', className)}>
      <span className="gsi-material-button-state" aria-hidden="true" />
      <span className="gsi-material-button-content-wrapper">
        <span className="gsi-material-button-icon" aria-hidden="true">
          <GoogleLogo size={18} />
        </span>
        <span className="gsi-material-button-contents">{content}</span>
      </span>
    </a>
  );
}
