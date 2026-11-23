import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, DescriptionList, Field, FormModal, Select, Spinner, Switch, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import type { AssistantEffort, AssistantProvider, AssistantView } from './types';

export const ASSISTANT_KEY = ['sa', 'support', 'assistant'] as const;

const TZ = 'America/Sao_Paulo';
const WHEN = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Dólar com 2 casas (4 abaixo de US$ 1, onde o custo por atendimento costuma ficar). */
export function usd(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2 }).format(value);
}

const percent = (value: number | null) => (value === null ? null : new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 }).format(value));
const count = (n: number) => new Intl.NumberFormat('pt-BR').format(n);

/** Situação do assistente em poucas palavras (a mesma do botão da lista). */
export function assistantState(s: AssistantView['status'] | null | undefined): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  if (!s || !s.enabled) return { label: 'desligado', tone: 'neutral' };
  if (!s.ready) return { label: 'não pronto', tone: 'warning' };
  if (s.paused) return { label: 'pausado até amanhã', tone: 'warning' };
  return { label: 'ligado', tone: 'success' };
}

interface Form { enabled: boolean; provider: AssistantProvider; model: string; effort: AssistantEffort; budget: string; instructions: string }

const toForm = (v: AssistantView): Form => ({
  enabled: v.settings.enabled,
  provider: v.settings.provider ?? 'anthropic',
  model: v.settings.model ?? '',
  effort: v.settings.effort,
  budget: String(v.settings.dailyBudgetUsd).replace('.', ','),
  instructions: v.settings.instructions,
});

/**
 * Assistente de IA do Atendimento: ligar e desligar, modelo, esforço, teto diário de gasto e as orientações da equipe
 * (salvar pede `platform.write`), a situação (o que falta para ficar pronto, teto atingido), os números dos últimos 30
 * dias, os custos estimados e a referência do produto. Ligar pede a confirmação das verificações antes da produção.
 */
export function AssistantDrawer({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const view = useQuery({ queryKey: ASSISTANT_KEY, queryFn: ({ signal }) => api.get<AssistantView>('/superadmin/support/assistant', undefined, { signal }) });
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (view.data) setForm((f) => f ?? toForm(view.data));
  }, [view.data]);

  const v = view.data;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));
  // Sem a lista de provedores (servidor antigo), só a Anthropic, com os modelos de antes.
  const providers = v?.providers ?? (v ? [{ id: 'anthropic' as const, label: 'Anthropic', integration: 'anthropic', defaultModel: v.integrationModel, models: v.models }] : []);
  const provider = providers.find((p) => p.id === (form?.provider ?? 'anthropic')) ?? providers[0];
  const models = provider?.models ?? [];
  const defaultModel = provider?.defaultModel ?? '';
  const modelId = form?.model || defaultModel;
  const efforts = v ? v.efforts.filter((e) => models.find((m) => m.id === modelId)?.efforts.includes(e.id) ?? true) : [];
  const withEffort = (f: Form, model: string): Form => {
    const allowed = models.find((m) => m.id === (model || defaultModel))?.efforts ?? [];
    return { ...f, model, effort: allowed.includes(f.effort) ? f.effort : (v?.defaults.effort ?? 'medium') };
  };

  const save = async () => {
    if (!form || !v) return;
    const budget = Number(form.budget.replace(',', '.'));
    if (form.budget.trim() === '' || !Number.isFinite(budget)) {
      setErrors({ dailyBudgetUsd: 'Informe o teto em dólares.' });
      return;
    }
    if (form.enabled && !v.settings.enabled) {
      const ok = await confirm({
        title: 'Ligar o assistente de IA?',
        message: `Ele passa a responder as conversas do atendimento automático pela chave de API da ${provider?.label ?? 'Anthropic'}. Antes de ligar em produção: rode a avaliação (php artisan orvya:assistant-eval) e confira o custo, revise as páginas da referência do produto e publique a Política de Privacidade atualizada.`,
        confirmLabel: 'Ligar o assistente',
      });
      if (!ok) return;
    }
    setSaving(true);
    setErrors({});
    try {
      const data = await api.put<AssistantView>('/superadmin/support/assistant', {
        enabled: form.enabled, ...(v.providers ? { provider: form.provider } : {}), model: form.model || null, effort: form.effort, dailyBudgetUsd: budget, instructions: form.instructions.trim() || null,
      });
      queryClient.setQueryData(ASSISTANT_KEY, data);
      void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] });
      toast.success(data.settings.enabled ? (data.status.active ? 'Assistente de IA ligado.' : 'Ajustes salvos. O assistente ainda não responde: confira a situação.') : 'Assistente de IA desligado: as novas mensagens ficam aguardando a equipe.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const status = v?.status;
  const state = assistantState(status);
  const s = v?.stats;
  const ref = v?.reference;

  return (
    <FormModal open placement="drawer" size="medium" onClose={onClose} title="Assistente de IA" confirmLabel="Salvar" loading={saving} disabled={!canEdit || !form} onConfirm={() => void save()}>
      {view.isLoading && <Spinner />}
      {view.isError && <ErrorCard title="Não foi possível carregar o assistente." error={view.error} onRetry={() => void view.refetch()} />}
      {v && form && status && s && ref && (
        <div className="flex flex-col gap-6">
          {status.enabled && status.issues.length > 0 && (
            <Banner tone="warning" title="O assistente ainda não responde">
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5">{status.issues.map((i) => <li key={i}>{i}</li>)}</ul>
            </Banner>
          )}
          {status.paused && (
            <Banner tone="warning" title="Teto do dia atingido">
              O gasto estimado de hoje ({usd(status.spentToday)}) chegou ao teto de {usd(status.dailyBudgetUsd)}. Até o fim do dia (horário de Brasília), as novas mensagens ficam aguardando a equipe, que é avisada.
            </Banner>
          )}

          <section aria-labelledby="assistant-settings" className="flex flex-col gap-4">
            <h3 id="assistant-settings" className="m-0 text-sm font-normal">Ajustes</h3>
            <Switch checked={form.enabled} disabled={!canEdit} onChange={(on) => set('enabled', on)} label="Responder as conversas do atendimento automático com o assistente de IA" />
            {providers.length > 1 && (
              <Field label="Provedor de IA" htmlFor="assistant-provider" error={errors.provider} hint="Sempre pela chave de API da integração: as assinaturas (Claude Code e Codex CLI) não atendem outras pessoas.">
                <Select
                  id="assistant-provider"
                  value={form.provider}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const next = e.target.value as AssistantProvider;
                    const target = providers.find((p) => p.id === next);
                    const allowed = target?.models.find((m) => m.id === target.defaultModel)?.efforts ?? [];
                    setForm((f) => (f ? { ...f, provider: next, model: '', effort: allowed.includes(f.effort) ? f.effort : v.defaults.effort } : f));
                  }}
                  options={providers.map((p) => ({ value: p.id, label: `${p.label} (chave de API em Integrações › ${p.label})` }))}
                />
              </Field>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Modelo" htmlFor="assistant-model" error={errors.model} hint={`Pela chave de API de Integrações › ${provider?.label ?? 'Anthropic'}, nunca pela assinatura (${provider?.id === 'openai' ? 'Codex CLI' : 'Claude Code'}).`}>
                <Select
                  id="assistant-model"
                  value={form.model}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const next = e.target.value;
                    setForm((f) => (f ? withEffort(f, next) : f));
                  }}
                  options={[{ value: '', label: `${provider?.id === 'openai' ? 'O recomendado' : 'O da integração'}: ${(models.find((m) => m.id === defaultModel)?.label ?? defaultModel).replace(/\s*\(.*\)$/, '')}` }, ...models.map((m) => ({ value: m.id, label: m.label }))]}
                />
              </Field>
              <Field label="Esforço" htmlFor="assistant-effort" error={errors.effort} hint="Médio é o recomendado para o atendimento.">
                <Select id="assistant-effort" value={form.effort} disabled={!canEdit} onChange={(e) => set('effort', e.target.value as AssistantEffort)} options={efforts.map((e) => ({ value: e.id, label: e.label }))} />
              </Field>
            </div>
            <Field label="Teto diário de gasto (US$)" htmlFor="assistant-budget" error={errors.dailyBudgetUsd} hint={`Passou do teto, a IA para até o dia seguinte e as novas mensagens ficam aguardando a equipe. Padrão: ${usd(v.defaults.dailyBudgetUsd)}.`}>
              <TextInput id="assistant-budget" value={form.budget} inputMode="decimal" readOnly={!canEdit} autoComplete="off" className="max-w-40" onChange={(e) => set('budget', e.target.value)} />
            </Field>
            <Field label="Orientações da equipe" htmlFor="assistant-instructions" error={errors.instructions} hint={`Entram nas instruções do assistente: avisos, feriados, campanhas de uso. Até ${count(v.maxInstructions)} caracteres.`}>
              <Textarea id="assistant-instructions" value={form.instructions} rows={4} maxLength={v.maxInstructions} readOnly={!canEdit} onChange={(e) => set('instructions', e.target.value)} />
            </Field>
          </section>

          <section aria-labelledby="assistant-status" className="flex flex-col gap-3">
            <h3 id="assistant-status" className="m-0 text-sm font-normal">Situação</h3>
            <DescriptionList inline items={[
              ['Assistente', state.label.charAt(0).toUpperCase() + state.label.slice(1)],
              ...(status.providerLabel ? [['Provedor', `${status.providerLabel} (chave de API)`] as [string, string]] : []),
              ['Modelo em uso', `${status.modelLabel} · esforço ${v.efforts.find((e) => e.id === status.effort)?.label.replace(/\s*\(.*\)$/, '').toLowerCase() ?? status.effort}`],
              ['Gasto hoje', `${usd(status.spentToday)} de ${usd(status.dailyBudgetUsd)}`],
            ]} />
          </section>

          <section aria-labelledby="assistant-numbers" className="flex flex-col gap-3">
            <h3 id="assistant-numbers" className="m-0 text-sm font-normal">Últimos {s.days} dias</h3>
            <DescriptionList inline items={[
              ['Atendimentos encerrados', count(s.closed)],
              ['Resolvidos sem a equipe', count(s.resolvedWithoutTeam)],
              ['Resolução confirmada', `${count(s.resolutionConfirmed)} (a pessoa disse que resolveu ou deu nota)`],
              ['Resolução presumida', `${count(s.resolutionPresumed)} (parou de responder)`],
              ['Voltaram em até 24 h', count(s.reopened)],
              ['Nota média', s.ratingAverage === null ? null : `${s.ratingAverage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} de 5 · ${count(s.ratings)} ${s.ratings === 1 ? 'nota' : 'notas'}, ${count(s.ratingsHigh)} com 4 ou 5`],
              ['Gasto estimado', usd(s.cost)],
              ['Por atendimento encerrado', usd(s.costPerClosed)],
              ['Por atendimento resolvido sem a equipe', usd(s.costPerResolved)],
              ['Cache lido', s.cacheReadShare === null ? null : `${percent(s.cacheReadShare)} da entrada`],
              ['Chamadas ao modelo', `${count(s.calls)} · ${count(s.discarded)} descartadas (a equipe assumiu) · ${count(s.errors)} com erro`],
            ]} />
          </section>

          <section aria-labelledby="assistant-reference" className="flex flex-col gap-3">
            <h3 id="assistant-reference" className="m-0 text-sm font-normal">Referência do produto</h3>
            <DescriptionList inline items={[
              ['Páginas', `${count(ref.pages)} de ${count(ref.areas)} áreas`],
              ['Gerada em', ref.generatedAt ? WHEN.format(new Date(ref.generatedAt)) : 'ainda não gerada'],
              ['Nas instruções', ref.mode === 'inline' ? `inteira${ref.tokens ? ` (${count(ref.tokens)} tokens)` : ''}` : ref.mode === 'map' ? `o mapa, e a IA lê a página${ref.tokens ? ` (${count(ref.tokens)} tokens no total)` : ''}` : 'nada ainda'],
            ]} />
            <p className="m-0 text-xs text-muted-foreground">
              Gerada do código do Orvya com php artisan orvya:assistant-reference (e todo dia, para as áreas que mudaram, pelo executor de revisões). As páginas ficam no repositório: revise antes de ligar. Custos estimados pela tabela de preços da Anthropic conferida em {DAY.format(new Date(`${v.pricesCheckedAt}T00:00:00Z`))}{v.openaiPricesCheckedAt ? ` e pela da OpenAI conferida em ${DAY.format(new Date(`${v.openaiPricesCheckedAt}T00:00:00Z`))}` : ''}.
            </p>
          </section>
        </div>
      )}
    </FormModal>
  );
}
