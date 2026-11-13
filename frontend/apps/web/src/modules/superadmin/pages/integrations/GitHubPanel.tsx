import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, PasswordInput, Skeleton, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { reviewsPath } from '../../paths';
import type { GitHubConfig } from './types';

/**
 * GitHub: só a conexão (token). O estado do repositório, o commit e o envio ficam em Revisões por IA › Repositório,
 * junto das alterações que as revisões deixam no código; as revisões nunca commitam nem enviam nada.
 */
export function GitHubPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'github'], queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }) });
  const [token, setToken] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); };
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/github', { token }),
    onMutate: () => toast.loading('Salvando o token…'),
    onSuccess: (_r, _v, id) => { toast.success('Token salvo. Teste a conexão para conferir o acesso ao repositório.', { id }); setToken(''); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: () => api.del('/superadmin/integrations/github'),
    onMutate: () => toast.loading('Removendo o token…'),
    onSuccess: (_r, _v, id) => { toast.success('Token removido do painel.', { id }); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  if (!c) return <Skeleton count={4} height={22} />;
  const ro = !perms.canWrite;
  const fromEnv = c.tokenSource === 'env';
  return (
    <Card title="Conexão" action={<Button variant="link" size="sm" asChild><Link to={reviewsPath('repository')}>Repositório (commit e envio)</Link></Button>}>
      <form onSubmit={(event) => { event.preventDefault(); if (!ro && token) save.mutate(); }}>
        <Field label="Token de acesso" htmlFor="gh-token" hint={fromEnv ? 'Definido no servidor (GITHUB_TOKEN).' : c.tokenMasked ? `Atual: ${c.tokenMasked}. Token de granularidade fina com Contents: leitura e escrita no repositório.` : 'Token de granularidade fina com Contents: leitura e escrita no repositório.'}>
          <PasswordInput id="gh-token" autoComplete="off" value={token} disabled={ro || fromEnv} onChange={(e) => setToken(e.target.value)} placeholder={c.tokenMasked ?? 'github_pat_…'} />
        </Field>
        {!ro && !fromEnv && (
          <div className="form-actions">
            {c.tokenMasked && <Button variant="destructive" disabled={remove.isPending} onClick={async () => { if (await confirm({ title: 'Remover o token do GitHub?', message: 'O envio ao GitHub fica indisponível até um novo token ser salvo.', confirmLabel: 'Remover', danger: true })) remove.mutate(); }}>Remover token</Button>}
            <Button type="submit" loading={save.isPending} disabled={!token}>Salvar token</Button>
          </div>
        )}
      </form>
    </Card>
  );
}
