import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, PasswordInput, RadioGroup, Select, Skeleton, useConfirm, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCard, KeyValues } from '../../kit';
import { executorTaskText } from './executor';
import type { AnthropicConfig } from './types';

/**
 * Anthropic para as revisões por IA do Super Admin: modo (API ou Claude Code com o token da assinatura), modelo e
 * esforço. Só combinações aceitas pelo modelo aparecem; o teste confere o modelo e o esforço na própria API.
 */
export function AnthropicPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'anthropic'], queryFn: ({ signal }) => api.get<AnthropicConfig>('/superadmin/integrations/anthropic', undefined, { signal }) });
  const [mode, setMode] = useState<'api' | 'claude_code'>('api');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [oauthToken, setOauthToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const c = q.data;
  useEffect(() => {
    if (!c) return;
    setMode(c.mode); setModel(c.model); setEffort(c.effort); setApiKey(''); setOauthToken(''); setErrors({});
  }, [c]);
  const selectedModel = c?.models.find((m) => m.id === model);
  const efforts = (c?.efforts ?? []).filter((e) => !selectedModel || selectedModel.efforts.includes(e.id));
  // Esforço que o novo modelo não aceita: o alto (mínimo das revisões) quando o modelo aceita, senão o primeiro aceito.
  useEffect(() => { if (selectedModel && effort && !selectedModel.efforts.includes(effort)) setEffort(selectedModel.efforts.includes('high') ? 'high' : selectedModel.efforts[0] ?? ''); }, [selectedModel, effort]);
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/anthropic', { mode, model, effort, ...(apiKey ? { apiKey } : {}), ...(oauthToken ? { oauthToken } : {}) }),
    onMutate: () => toast.loading('Salvando a configuração da Anthropic…'),
    onSuccess: (_r, _v, id) => { toast.success('Configuração salva. Teste a conexão para confirmar o modelo e o esforço.', { id }); setErrors({}); void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); },
    onError: (e, _v, id) => { if (e instanceof ApiError) setErrors(e.fieldErrors); toast.error(errorMessage(e), { id }); },
  });
  const remove = useMutation({
    mutationFn: () => api.del('/superadmin/integrations/anthropic'),
    onMutate: () => toast.loading('Removendo credenciais…'),
    onSuccess: (_r, _v, id) => { toast.success('Credenciais removidas do painel.', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!c) return <Skeleton count={6} height={22} />;
  const ro = !perms.canWrite;
  const keySource = c.apiKeySource === 'env';
  const tokenSource = c.oauthTokenSource === 'env';
  return (
    <div className="space-y-6">
      {mode === 'claude_code' && !c.executor.claudeCli && (
        <Banner tone="warning" title="Claude Code indisponível no executor">
          {c.executor.available ? 'O executor de revisões está ativo, mas não encontrou a linha de comando do Claude Code.' : 'O executor de revisões não está em execução. Suba o serviço reviewer (perfil review do Docker Compose).'}
        </Banner>
      )}
      <AdminCard title="Credenciais e modelo">
        <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (!ro) save.mutate(); }}>
          <Field label="Modo de acesso" required>
            <RadioGroup vertical value={mode} disabled={ro} onChange={(value) => setMode(value as 'api' | 'claude_code')} options={c.modes.map((m) => ({ value: m.id, label: `${m.label} — ${m.description}` }))} />
          </Field>
          {mode === 'api' ? (
            <Field label="Chave da API" htmlFor="ai-key" error={errors.apiKey} hint={keySource ? 'Definida no servidor (ANTHROPIC_API_KEY); para trocar, altere o servidor.' : c.apiKeyMasked ? `Atual: ${c.apiKeyMasked}. Deixe em branco para manter.` : 'Gere em console.anthropic.com › API keys.'}>
              <PasswordInput id="ai-key" autoComplete="off" value={apiKey} disabled={ro || keySource} onChange={(e) => setApiKey(e.target.value)} placeholder={c.apiKeyMasked ?? 'sk-ant-…'} />
            </Field>
          ) : (
            <Field label="Token da assinatura (Claude Code)" htmlFor="ai-token" error={errors.oauthToken} hint={tokenSource ? 'Definido no servidor (CLAUDE_CODE_OAUTH_TOKEN).' : c.oauthTokenMasked ? `Atual: ${c.oauthTokenMasked}. Deixe em branco para manter.` : 'Gere com o comando claude setup-token numa máquina com a sua assinatura. Use só para as revisões do próprio Super Admin.'}>
              <PasswordInput id="ai-token" autoComplete="off" value={oauthToken} disabled={ro || tokenSource} onChange={(e) => setOauthToken(e.target.value)} placeholder={c.oauthTokenMasked ?? 'sk-ant-oat…'} />
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Modelo" required error={errors.model}>
              <Select aria-label="Modelo" disabled={ro} value={model} onChange={(e) => setModel(e.target.value)} options={c.models.map((m) => ({ value: m.id, label: m.label }))} />
            </Field>
            <Field label="Esforço" required error={errors.effort} hint="As revisões usam no mínimo o esforço alto. Textos da versão e commits pela IA usam no máximo o alto, para responder em poucos minutos.">
              <Select aria-label="Esforço" disabled={ro} value={effort} onChange={(e) => setEffort(e.target.value)} options={efforts.map((e) => ({ value: e.id, label: e.label }))} />
            </Field>
          </div>
          {!ro && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button type="submit" loading={save.isPending}>Salvar</Button>
              {(c.apiKeyMasked || c.oauthTokenMasked) && !keySource && !tokenSource && (
                <Button variant="ghost" disabled={remove.isPending} onClick={async () => { if (await confirm({ title: 'Remover as credenciais da Anthropic?', message: 'As revisões por IA ficam indisponíveis até uma nova chave ou token ser salvo.', confirmLabel: 'Remover', danger: true })) remove.mutate(); }}>Remover credenciais</Button>
              )}
            </div>
          )}
          <p className="m-0 text-xs text-muted-foreground">Segredos ficam cifrados e aparecem mascarados. Nenhuma credencial é enviada ao navegador.</p>
        </form>
      </AdminCard>
      <AdminCard title="Execução" flush>
        <KeyValues divided items={[
          ['Executor de revisões', !c.executor.available ? 'Fora do ar' : c.executor.task ? `Ativo · ${executorTaskText(c.executor.task)}` : `Ativo${c.executor.checkedAt ? ` · visto ${dateTime(c.executor.checkedAt)}` : ''}`],
          ['Claude Code no executor', c.executor.claudeCli ?? 'Não instalado'],
          ['Último teste', c.lastTest ? `${c.lastTest.ok ? 'Aprovado' : 'Falhou'} · ${dateTime(c.lastTest.at)}${c.lastTest.detail ? ` · ${c.lastTest.detail}` : ''}` : 'Nunca testada'],
          ...(c.lastTest && !c.lastTest.ok && c.lastTest.error ? [['Mensagem', c.lastTest.error] as [string, string]] : []),
        ]} />
      </AdminCard>
    </div>
  );
}
