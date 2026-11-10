import { prepareAcquisition } from '../../../../packages/ui/acquisition/browser.mjs';
import { useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CircleAlertIcon } from '@orvya/ui/icons';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { FieldSeparator } from '@orvya/ui/shadcn/field';
import { cn } from '@orvya/ui/lib/utils';
import type { UserGender } from '@orvya/shared';
import './GoogleSignIn.css';

/** Mensagens dos códigos `?erroGoogle=` devolvidos por `/auth/google/callback`. */
const GOOGLE_ERRORS: Record<string, string> = {
  'genero-obrigatorio': 'Selecione masculino ou feminino antes de aceitar o convite.',
  indisponivel: 'O login com Google não está disponível no momento.',
  cancelado: 'O login com Google foi cancelado.',
  'sessao-expirada': 'A tentativa de login com Google expirou. Tente novamente.',
  'email-nao-verificado': 'O e-mail da sua conta Google não está verificado.',
  'vinculo-necessario': 'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte o Google em Meu perfil › Segurança.',
  'sem-conta': 'Não há conta Orvya ligada a esta conta Google. Peça um convite ao administrador do seu escritório.',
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
  return code ? (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{googleErrorMessage(code)}</AlertDescription>
    </Alert>
  ) : null;
}

/** Logotipo "G" do Google (cores oficiais), exigido pelas diretrizes de marca do botão. */
export function GoogleLogo({ size = 18 }: { size?: number }) {
  return <img src="/google.svg" width={size} height={size} alt="" aria-hidden="true" />;
}

/**
 * "Fazer login com o Google": navegação de página inteira para `/api/v1/auth/google/start`, que grava o
 * estado do fluxo (state, nonce e PKCE) e redireciona ao Google.
 */
export function GoogleButton({ purpose = 'LOGIN', label = 'Fazer login com o Google', next, remember, invite, gender, disabled, className }: { purpose?: 'LOGIN' | 'SIGNUP' | 'INVITE'; label?: string; next?: string | null; remember?: boolean; invite?: string; gender?: UserGender; disabled?: boolean; className?: string }) {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const q = new URLSearchParams({ purpose });
  if (next) q.set('next', next);
  if (remember) q.set('remember', '1');
  if (invite) q.set('invite', invite);
  if (gender) q.set('gender', gender);
  const content = busy ? 'Redirecionando…' : label;
  const linkProps = {
    href: disabled ? undefined : `/api/v1/auth/google/start?${q}`,
    'aria-disabled': busy || disabled || undefined,
    onClick: async (event: MouseEvent<HTMLAnchorElement>) => {
      if (lock.current || disabled) { event.preventDefault(); return; }
      lock.current = true;
      event.preventDefault();
      setBusy(true);
      await prepareAcquisition();
      window.location.assign(`/api/v1/auth/google/start?${q}`);
    },
  };
  if (purpose === 'INVITE') {
    return (
      <Button variant="outline" className={cn('w-full aria-disabled:pointer-events-none aria-disabled:opacity-50', className)} asChild>
        <a {...linkProps}><GoogleLogo />{content}</a>
      </Button>
    );
  }
  return (
    <a {...linkProps} className={cn('gsi-material-button w-full', className)}>
      <span className="gsi-material-button-state" aria-hidden="true" />
      <span className="gsi-material-button-content-wrapper">
        <span className="gsi-material-button-icon" aria-hidden="true"><GoogleLogo size={18} /></span>
        <span className="gsi-material-button-contents">{content}</span>
      </span>
    </a>
  );
}

export function OrDivider() {
  return (
    <FieldSeparator className="my-0">ou</FieldSeparator>
  );
}
