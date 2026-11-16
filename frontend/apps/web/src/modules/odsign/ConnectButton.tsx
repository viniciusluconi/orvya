import type { ComponentProps } from 'react';
import { Button } from '@orvya/ui';
import { OdsignSymbol } from './OdsignSymbol';
import type { ConnectMode } from './useOdsignConnect';

/**
 * "Conectar com ODSign", no estilo do botão Entrar com o Google: fundo claro com borda, o símbolo oficial do ODSign à
 * esquerda e o texto, sempre igual (também nos avisos e nas configurações: sobre o azul do botão principal, o símbolo
 * no ultramar da marca sumiria). Abre a janela do ODSign (useOdsignConnect).
 */
export function OdsignConnectButton({ onClick, busy, disabled, label = 'Conectar com ODSign', size = 'lg' }: { onClick: () => void; busy?: boolean; disabled?: boolean; label?: string; size?: ComponentProps<typeof Button>['size'] }) {
  return (
    <Button variant="outline" size={size} className="gap-2 bg-background" icon={<OdsignSymbol className={size === 'sm' ? 'size-4.5' : 'size-5'} />} loading={busy} disabled={disabled} onClick={onClick}>
      {label}
    </Button>
  );
}

/**
 * O botão com o "Não tem conta no ODSign? Criar conta" e o que será compartilhado. Sem o aplicativo configurado no
 * Super Admin, o botão fica desabilitado com o aviso.
 */
export function OdsignConnectCta({ start, busy, available }: { start: (mode: ConnectMode) => void; busy: boolean; available: boolean }) {
  return (
    <div className="flex max-w-md flex-col items-center gap-3 text-center">
      <OdsignConnectButton onClick={() => start('connect')} busy={busy} disabled={!available} />
      <p className="m-0 text-sm text-muted-foreground">
        Não tem conta no ODSign?{' '}
        <button type="button" className="font-medium text-primary underline-offset-4 hover:underline disabled:opacity-50" disabled={busy || !available} onClick={() => start('signup')}>
          Criar conta
        </button>
      </p>
      <p className="m-0 text-xs text-muted-foreground">
        Você entra na sua conta ODSign e autoriza o Orvya a ver a conta, o plano e os envelopes, a enviar envelopes e a baixar os documentos assinados em seu nome. Dá para desconectar quando quiser.
      </p>
      {!available && <p className="m-0 text-xs text-warning-soft-foreground">A conexão com o ODSign ainda não está disponível. Fale com o suporte do Orvya.</p>}
    </div>
  );
}
