import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Button, Card, DescriptionList, Field, PageHeader, PasswordInput, useToast } from '@orvya/ui';
import { PLATFORM_ROLE_LABEL } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { AccessRow } from '@/modules/profile/AccessRow';

export default function ProfilePage() {
  const me = useMe();
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.put('/auth/password', { currentPassword: cur, newPassword: next }),
    onMutate: () => toast.loading('Alterando senha…'),
    onSuccess: (_r, _v, id) => {
      toast.success(
        'Senha alterada. As outras sessões foram encerradas e o link da agenda mudou: atualize a assinatura nos seus calendários.',
        { id },
      );
      setCur('');
      setNext('');
      setConfirm('');
      setErrs({});
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrs(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const submit = () => {
    if (next.length < 6) return setErrs({ newPassword: 'A senha deve ter pelo menos 6 caracteres.' });
    if (next !== confirm) return setErrs({ confirm: 'As senhas não conferem.' });
    m.mutate();
  };
  return (
    <div className="page-form max-w-2xl">
      <PageHeader title="Meu perfil" />
      <div className="stack">
        <Card title="Dados">
          <DescriptionList
            items={[
              ['Nome', me.user.name],
              ['E-mail', me.user.email],
              ['Acesso ao painel', PLATFORM_ROLE_LABEL[me.user.platformRole]],
            ]}
          />
        </Card>
        {/* Conta criada só com o Google ou só com a Apple: não há senha atual para informar na troca. */}
        {me.user.hasPassword === false ? (
          <Card title="Senha">
            <ul className="m-0 flex list-none flex-col p-0">
              <AccessRow
                icon="key"
                label="Senha"
                value={<span className="text-muted-foreground">Não definida</span>}
                hint={`Você entra com ${[me.user.google && 'o Google', me.user.apple && 'a Apple'].filter(Boolean).join(' e ')}. O código para criar a senha vai por e-mail.`}
                action={
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/forgot-password" state={{ email: me.user.email }} aria-label="Definir senha">
                      Definir
                    </Link>
                  </Button>
                }
              />
            </ul>
          </Card>
        ) : (
          <Card title="Alterar senha">
            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <Field label="Senha atual" required error={errs.currentPassword} htmlFor="pf-cur">
                <PasswordInput
                  id="pf-cur"
                  autoComplete="current-password"
                  value={cur}
                  onChange={(e) => setCur(e.target.value)}
                  invalid={!!errs.currentPassword}
                />
              </Field>
              <Field
                label="Nova senha"
                required
                error={errs.newPassword}
                hint="Mínimo de 6 caracteres."
                htmlFor="pf-new"
              >
                <PasswordInput
                  id="pf-new"
                  autoComplete="new-password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  invalid={!!errs.newPassword}
                />
              </Field>
              <Field label="Confirmar nova senha" required error={errs.confirm} htmlFor="pf-conf">
                <PasswordInput
                  id="pf-conf"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  invalid={!!errs.confirm}
                />
              </Field>
              <div className="form-actions">
                <Button
                  variant="outline"
                  disabled={m.isPending}
                  onClick={() => {
                    setCur('');
                    setNext('');
                    setConfirm('');
                    setErrs({});
                  }}
                >
                  Cancelar
                </Button>
                <Button type="submit" loading={m.isPending} disabled={!cur || !next}>
                  Alterar senha
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
