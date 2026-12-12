import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Field, Modal, ModalActions, PasswordInput, useToast } from '@orvya/ui';
import { AppleLogo, useAppleWebStart } from '@/components/AppleSignInButton';
import { api, ApiError, errorMessage } from '@/lib/api';
import { appleSignIn } from '@/lib/appleId';
import { useMe, useRefreshMe } from '@/lib/auth';
import { dateTime } from '@/lib/format';

/**
 * Meu perfil › Segurança: conectar/desconectar o ID Apple usado no "Continuar com a Apple" (web e iPhone). Como no
 * Google, exige a senha atual e encerra as outras sessões. Aparece quando o login da Apple no web está ligado ou quando
 * a conta já tem um ID Apple (ligado pelo iPhone), para poder desconectar.
 */
export function AppleLinkCard({ className }: { className?: string }) {
  const me = useMe();
  const refresh = useRefreshMe();
  const [modal, setModal] = useState<'link' | 'unlink' | null>(null);
  const pub = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ appleLoginEnabled?: boolean }>('/public/settings', undefined, { signal }),
    retry: false,
  });
  const linked = me.user.apple;
  const enabled = !!pub.data?.appleLoginEnabled;

  if (!linked && !enabled) return null;
  return (
    <Card
      className={className}
      title="ID Apple"
      icon={<AppleLogo />}
      meta="Entre no Orvya com a Apple, no navegador e no iPhone."
      action={linked ? <Badge tone="success">Conectado</Badge> : undefined}
    >
      <div className="stack-sm">
        {linked ? (
          <>
            {/* O logo fica no título (12/12/2026). */}
            <div className="row">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {linked.email ?? 'ID Apple'}
                {linked.linkedAt && (
                  <span className="muted"> · conectado em {dateTime(linked.linkedAt)}</span>
                )}
              </span>
            </div>
            <div>
              <Button variant="outline" onClick={() => setModal('unlink')}>
                Desconectar
              </Button>
            </div>
          </>
        ) : (
          <div>
            <Button variant="outline" icon={<AppleLogo size={16} />} onClick={() => setModal('link')}>
              Conectar ID Apple
            </Button>
          </div>
        )}
      </div>
      {modal === 'link' && <LinkModal onClose={() => setModal(null)} onDone={() => void refresh()} />}
      {modal === 'unlink' && <UnlinkModal onClose={() => setModal(null)} onDone={() => void refresh()} />}
    </Card>
  );
}

const passwordError = (e: unknown) =>
  e instanceof ApiError ? e.details?.fieldErrors?.find((f) => f.path === 'password')?.message : undefined;

/** Senha atual e, no mesmo clique, o popup da Apple (o Safari só abre a janela dentro do clique). */
function LinkModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { sdk, start, ready, error: loadError } = useAppleWebStart();
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  const submit = async () => {
    setFieldError(null);
    if (!password) return setFieldError('Informe sua senha atual.');
    if (busy || !sdk.data || !start.data) return;
    setBusy(true);
    let consumed = false;
    try {
      const response = await appleSignIn(sdk.data, start.data);
      if (!response) return;
      consumed = true;
      const id = toast.loading('Conectando ID Apple…');
      try {
        await api.post('/auth/apple/link', {
          identityToken: response.authorization.id_token,
          authorizationCode: response.authorization.code,
          password,
        });
        toast.success('ID Apple conectado. As outras sessões foram encerradas.', { id });
        onDone();
        onClose();
      } catch (e) {
        const fe = passwordError(e);
        if (fe) setFieldError(fe);
        toast.error(fe ?? errorMessage(e), { id });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
      if (consumed) void start.refetch();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Conectar ID Apple"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Continuar com a Apple"
          form={formId}
          loading={busy || (!ready && !loadError)}
        />
      }
    >
      <form
        id={formId}
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p style={{ margin: 0 }}>
          Confirme sua senha e entre com seu ID Apple. As outras sessões serão encerradas.
        </p>
        {loadError && (
          <p className="text-sm text-destructive" style={{ margin: 0 }}>
            Não foi possível carregar a Apple. Feche e tente de novo.
          </p>
        )}
        <Field label="Senha atual" required htmlFor="apple-pw" error={fieldError}>
          <PasswordInput
            id="apple-pw"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            invalid={!!fieldError}
          />
        </Field>
      </form>
    </Modal>
  );
}

function UnlinkModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  const submit = async () => {
    setFieldError(null);
    if (!password) return setFieldError('Informe sua senha atual.');
    setBusy(true);
    const id = toast.loading('Desconectando ID Apple…');
    try {
      await api.del('/auth/apple/link', { password });
      toast.success('ID Apple desconectado.', { id });
      onDone();
      onClose();
    } catch (e) {
      const fe = passwordError(e);
      if (fe) setFieldError(fe);
      toast.error(fe ?? errorMessage(e), { id });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Desconectar ID Apple"
      footer={
        <ModalActions onCancel={onClose} confirmLabel="Desconectar" form={formId} loading={busy} danger />
      }
    >
      <form
        id={formId}
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p style={{ margin: 0 }}>
          Confirme sua senha. Depois, não será mais possível entrar com a Apple, nem no iPhone.
        </p>
        <Field label="Senha atual" required htmlFor="apple-pw-off" error={fieldError}>
          <PasswordInput
            id="apple-pw-off"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            invalid={!!fieldError}
          />
        </Field>
      </form>
    </Modal>
  );
}
