import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Field, PasswordInput, Switch, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { relative } from '@/lib/format';
import { useConnectionTest, useIntegrationToggle } from './shared';
import type { GitHubConfig } from './types';

/**
 * GitHub: só a conexão (token). O estado do repositório, o commit e o envio ficam em Super Admin › Repositório.
 */
export function GitHubPanel({ config: c }: { config: GitHubConfig }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const test = useConnectionTest();
  const toggle = useIntegrationToggle();
  const [token, setToken] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
  };
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/github', { token }),
    onMutate: () => toast.loading('Salvando o token…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Token salvo. Teste a conexão para conferir o acesso ao repositório.', { id });
      setToken('');
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: () => api.del('/superadmin/integrations/github'),
    onMutate: () => toast.loading('Removendo o token…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Token removido do painel.', { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const ro = !perms.canWrite;
  const fromEnv = c.tokenSource === 'env';
  return (
    <Card
      title="Conexão com o GitHub"
      action={
        c.configured && !ro ? (
          <Switch
            checked={c.enabled}
            disabled={toggle.isPending}
            label="Ativa no painel"
            onChange={(enabled) => toggle.mutate({ key: 'github', enabled })}
          />
        ) : (
          <Badge>{!c.configured ? 'Não configurada' : c.enabled ? 'Ligada' : 'Desligada'}</Badge>
        )
      }
    >
      {c.lastTest && (
        <p className="mb-3 text-sm">
          Último teste {relative(c.lastTest.at)} · {c.lastTest.ok ? 'aprovado' : c.lastTest.error || 'falhou'}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ro && token) save.mutate();
        }}
      >
        <Field
          label="Token de acesso"
          htmlFor="gh-token"
          hint={
            fromEnv
              ? 'Definido no servidor (GITHUB_TOKEN).'
              : c.tokenMasked
                ? `Atual: ${c.tokenMasked}. Token de granularidade fina com Contents: leitura e escrita no repositório.`
                : 'Token de granularidade fina com Contents: leitura e escrita no repositório.'
          }
        >
          <PasswordInput
            id="gh-token"
            autoComplete="off"
            value={token}
            disabled={ro || fromEnv}
            onChange={(e) => setToken(e.target.value)}
            placeholder={c.tokenMasked ?? 'github_pat_…'}
          />
        </Field>
        {!ro && (
          <div className="form-actions">
            {!fromEnv && c.tokenMasked && (
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Remover o token do GitHub?',
                      message: 'O envio ao GitHub fica indisponível até um novo token ser salvo.',
                      confirmLabel: 'Remover',
                      danger: true,
                    })
                  )
                    remove.mutate();
                }}
              >
                Remover token
              </Button>
            )}
            {c.configured && (
              <Button variant="outline" loading={test.isPending} onClick={() => test.mutate('github')}>
                Testar conexão
              </Button>
            )}
            {!fromEnv && (
              <Button type="submit" loading={save.isPending} disabled={!token}>
                Salvar token
              </Button>
            )}
          </div>
        )}
      </form>
    </Card>
  );
}
