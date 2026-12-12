import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Field, Modal, PasswordInput, useToast, ModalActions } from '@orvya/ui';
import { GoogleLogo, googleErrorMessage } from '@/components/GoogleSignIn';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { dateTime } from '@/lib/format';

/**
 * Meu perfil › Segurança: conectar/desconectar a conta Google usada no "Entrar com Google". `embedded`: dentro do painel
 * de Configurações › Integrações, que já tem o título e mostra a situação no menu; o cartão fica só com a conta e a ação.
 */
export function GoogleLinkCard({ embedded = false, className }: { embedded?: boolean; className?: string }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefreshMe();
  const [params, setParams] = useSearchParams();
  const [modal, setModal] = useState<'link' | 'unlink' | null>(null);
  const pub = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ googleLoginEnabled?: boolean }>('/public/settings', undefined, { signal }),
    retry: false,
  });
  const linked = me.user.google;

  // Desfecho da conexão feita no Google (retorno por redirecionamento): aviso único e limpeza da URL.
  useEffect(() => {
    const connected = params.get('google') === 'conectada';
    const error = params.get('erroGoogle');
    if (!connected && !error) return;
    if (connected)
      toast.success('Conta Google conectada. As outras sessões foram encerradas.', {
        id: 'google-link-result',
      });
    else if (error) toast.error(googleErrorMessage(error), { id: 'google-link-result' });
    setParams(
      (p) => {
        p.delete('google');
        p.delete('erroGoogle');
        return p;
      },
      { replace: true },
    );
  }, [params, setParams, toast]);

  if (!linked && !pub.data?.googleLoginEnabled) return null;
  return (
    <Card
      className={className}
      {...(embedded
        ? {}
        : {
            title: 'Conta Google',
            icon: <GoogleLogo />,
            meta: 'Entre no Orvya com um clique.',
            action: linked ? <Badge tone="success">Conectada</Badge> : undefined,
          })}
    >
      <div className="stack-sm">
        {linked ? (
          <>
            {/* O logo fica no título (12/12/2026); embutido em Integrações, que não tem o título, ele segue ao lado do e-mail. */}
            <div className="row">
              {embedded && <GoogleLogo />}
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {linked.email ?? 'Conta Google'}
                {linked.linkedAt && (
                  <span className="muted"> · conectada em {dateTime(linked.linkedAt)}</span>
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
            <Button variant="outline" icon={<GoogleLogo size={16} />} onClick={() => setModal('link')}>
              Conectar conta Google
            </Button>
          </div>
        )}
      </div>
      {modal && (
        <ConfirmPasswordModal mode={modal} onClose={() => setModal(null)} onUnlinked={() => void refresh()} />
      )}
    </Card>
  );
}

function ConfirmPasswordModal({
  mode,
  onClose,
  onUnlinked,
}: {
  mode: 'link' | 'unlink';
  onClose: () => void;
  onUnlinked: () => void;
}) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () =>
      mode === 'link'
        ? api.post<{ url: string }>('/auth/google/link', { password })
        : api.del('/auth/google/link', { password }).then(() => null),
    onMutate: () => toast.loading(mode === 'link' ? 'Confirmando senha…' : 'Desconectando conta Google…'),
    onSuccess: (r, _v, id) => {
      if (r && 'url' in r) {
        // A conexão só termina no Google: o desfecho é avisado no retorno.
        toast.info('Abrindo o Google para concluir a conexão…', { id });
        window.location.assign(r.url);
      } else {
        toast.success('Conta Google desconectada.', { id });
        onUnlinked();
        onClose();
      }
    },
    onError: (e, _v, id) => {
      const fe =
        e instanceof ApiError ? e.details?.fieldErrors?.find((f) => f.path === 'password') : undefined;
      if (fe) setFieldError(fe.message);
      toast.error(fe ? fe.message : errorMessage(e), { id });
    },
  });
  const submit = () => {
    setFieldError(null);
    if (!password) return setFieldError('Informe sua senha atual.');
    m.mutate();
  };
  const formId = useId();
  return (
    <Modal
      open
      onClose={onClose}
      title={mode === 'link' ? 'Conectar conta Google' : 'Desconectar conta Google'}
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel={mode === 'link' ? 'Continuar no Google' : 'Desconectar'}
          form={formId}
          loading={m.isPending || (m.isSuccess && mode === 'link')}
          danger={(mode === 'link' ? 'default' : 'destructive') === 'destructive'}
        />
      }
    >
      <form
        id={formId}
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p style={{ margin: 0 }}>
          {mode === 'link'
            ? 'Confirme sua senha e escolha a conta Google. As outras sessões serão encerradas.'
            : 'Confirme sua senha. Depois, o login será só por e-mail e senha.'}
        </p>
        <Field label="Senha atual" required htmlFor="g-pw" error={fieldError}>
          <PasswordInput
            id="g-pw"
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
