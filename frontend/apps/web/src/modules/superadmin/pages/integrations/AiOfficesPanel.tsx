import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, DescriptionList, Field, Select, Skeleton, TextInput, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import type { AiAnalysisAdminView, AiAnalysisTask, AiProvider } from './types';

const KEY = ['sa', 'integrations', 'ai-offices'] as const;
type Tasks = Record<AiAnalysisTask, { model: string; effort: string }>;

/** Dólares com centavos (quatro casas abaixo de US$ 1, para o custo de uma análise). */
function usd(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2 }).format(value);
}

/** Número digitado com vírgula ou ponto; vazio ou inválido vira null. */
const num = (v: string) => {
  const n = Number(v.replace(',', '.').trim());
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};

/** Liberação da chave `aiAnalysisOpenAi` em Funcionalidades, em palavras. */
const OPENAI_FEATURE: Record<AiAnalysisAdminView['status']['openai']['feature'], string> = {
  all: 'Liberados para todos os escritórios',
  some: 'Liberados para alguns escritórios',
  none: 'Não liberados (Funcionalidades › Modelos da OpenAI na análise com IA)',
  missing: 'Chave da funcionalidade ausente (rode as migrações)',
};

/**
 * IA dos escritórios: provedor, modelo e esforço de cada tarefa (os modelos da OpenAI só atendem os escritórios com a
 * funcionalidade `aiAnalysisOpenAi` e a integração OpenAI pronta; fora disso, o Claude Opus 5.5), tetos diários de gasto (Orvya e cada escritório), limites dos
 * documentos e o uso dos últimos 30 dias. Liga e desliga pelo interruptor da página; a liberação por escritório fica em
 * Funcionalidades (chave `aiAnalysis`) e, no escritório, com um administrador.
 */
export function AiOfficesPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<AiAnalysisAdminView>('/superadmin/ai-analysis', undefined, { signal }) });
  const [tasks, setTasks] = useState<Tasks | null>(null);
  const [budget, setBudget] = useState('');
  const [officeBudget, setOfficeBudget] = useState('');
  const [pages, setPages] = useState('');
  const [mb, setMb] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const v = q.data;
  useEffect(() => {
    if (!v) return;
    setTasks(v.settings.tasks);
    setBudget(String(v.settings.dailyBudgetUsd).replace('.', ','));
    setOfficeBudget(String(v.settings.officeDailyBudgetUsd).replace('.', ','));
    setPages(String(v.settings.maxDocumentPages));
    setMb(String(v.settings.maxDocumentMb));
    setErrors({});
  }, [v]);
  const save = useMutation({
    mutationFn: () => api.put<AiAnalysisAdminView>('/superadmin/ai-analysis', {
      tasks,
      dailyBudgetUsd: num(budget),
      officeDailyBudgetUsd: num(officeBudget),
      maxDocumentPages: num(pages),
      maxDocumentMb: num(mb),
    }),
    onMutate: () => toast.loading('Salvando a IA dos escritórios…'),
    onSuccess: (data, _v, id) => {
      qc.setQueryData(KEY, data);
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations', 'overview'] });
      toast.success('Ajustes salvos.', { id });
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!v || !tasks) return <Skeleton count={6} height={22} />;
  const ro = !perms.canWrite;
  const s = v.status;
  const providerOf = (model: string): AiProvider => v.models.find((m) => m.id === model)?.provider ?? 'anthropic';
  const setTask = (task: AiAnalysisTask, patch: Partial<{ model: string; effort: string }>) =>
    setTasks((t) => {
      if (!t) return t;
      const next = { ...t[task], ...patch };
      const model = v.models.find((m) => m.id === next.model);
      // Esforço que o novo modelo não aceita: o primeiro aceito.
      if (model && !model.efforts.includes(next.effort)) next.effort = model.efforts[0] ?? next.effort;
      return { ...t, [task]: next };
    });
  // Trocar o provedor escolhe o modelo padrão dele; o esforço se ajusta ao modelo novo.
  const setProvider = (task: AiAnalysisTask, provider: AiProvider) => {
    const p = v.providers.find((x) => x.id === provider);
    if (p && providerOf(tasks[task].model) !== provider) setTask(task, { model: p.defaultModel });
  };

  return (
    <div className="space-y-6">
      {s.issues.length > 0 && (
        <Banner tone="warning" title="A análise ainda não atende os escritórios">
          {s.issues.join(' ')}
        </Banner>
      )}
      {s.warnings.length > 0 && (
        <Banner tone="info" title="Tarefas da OpenAI usando o Claude">
          {s.warnings.join(' ')}
        </Banner>
      )}
      {s.paused && (
        <Banner tone="warning" title="Teto do dia atingido">
          Os pedidos novos ficam recusados até amanhã (fuso de Brasília), ou até o teto subir.
        </Banner>
      )}
      {v.integrationMode === 'claude_code' && (
        <Banner tone="info" title="A análise usa a chave de API">
          Cobrada por uso, mesmo com a Anthropic no modo Claude Code para as revisões.
        </Banner>
      )}
      <Card title="Situação" flush>
        <DescriptionList
          inline
          divided
          items={[
            ['Situação', s.active ? 'Atendendo os escritórios liberados' : s.enabled ? (s.paused ? 'Pausada pelo teto do dia' : 'Ligada, aguardando a chave da Anthropic') : 'Desligada'],
            ['Gasto hoje', `${usd(s.spentToday) ?? 'US$ 0,00'} de ${usd(s.dailyBudgetUsd) ?? 'US$ 0,00'}`],
            ['Modelos da OpenAI', `${OPENAI_FEATURE[s.openai.feature]}; integração ${s.openai.usable ? 'pronta' : 'desligada ou sem chave de API'}`],
            ['Liberação', 'Por escritório em Funcionalidades (Análise com IA); no escritório, um administrador liga em Configurações › Escritório.'],
          ]}
        />
      </Card>
      <Card title="Provedor, modelo e esforço por tarefa">
        <div className="stack">
          {v.tasks.map((t) => {
            const current = tasks[t.key];
            const model = v.models.find((m) => m.id === current.model);
            const provider = providerOf(current.model);
            return (
              <div key={t.key} className="grid gap-3 border-b border-border pb-4 last:border-b-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,16rem)_minmax(0,12rem)]">
                <div>
                  <div className="text-sm font-normal">{t.label}</div>
                  <p className="m-0 text-sm text-muted-foreground">{t.description}</p>
                </div>
                <Field label="Provedor" htmlFor={`ai-provider-${t.key}`}>
                  <Select id={`ai-provider-${t.key}`} disabled={ro} value={provider} options={v.providers.map((p) => ({ value: p.id, label: p.label }))} onChange={(e) => setProvider(t.key, e.target.value as AiProvider)} />
                </Field>
                <Field label="Modelo" htmlFor={`ai-model-${t.key}`} error={errors[`tasks.${t.key}.model`]}>
                  <Select id={`ai-model-${t.key}`} disabled={ro} value={current.model} options={v.models.filter((m) => m.provider === provider).map((m) => ({ value: m.id, label: m.label }))} onChange={(e) => setTask(t.key, { model: e.target.value })} />
                </Field>
                <Field label="Esforço" htmlFor={`ai-effort-${t.key}`} error={errors[`tasks.${t.key}.effort`]}>
                  <Select id={`ai-effort-${t.key}`} disabled={ro} value={current.effort} options={v.efforts.filter((e) => !model || model.efforts.includes(e.id)).map((e) => ({ value: e.id, label: e.label }))} onChange={(e) => setTask(t.key, { effort: e.target.value })} />
                </Field>
              </div>
            );
          })}
        </div>
      </Card>
      <Card title="Tetos e limites">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Teto diário de gasto do Orvya (US$)" htmlFor="ai-budget" error={errors.dailyBudgetUsd} hint="Soma de todos os escritórios. Passou dele, os pedidos novos ficam para o dia seguinte.">
            <TextInput id="ai-budget" inputMode="decimal" disabled={ro} value={budget} onChange={(e) => setBudget(e.target.value)} />
          </Field>
          <Field label="Teto diário por escritório (US$)" htmlFor="ai-office-budget" error={errors.officeDailyBudgetUsd} hint="Protege o gasto de um escritório só.">
            <TextInput id="ai-office-budget" inputMode="decimal" disabled={ro} value={officeBudget} onChange={(e) => setOfficeBudget(e.target.value)} />
          </Field>
          <Field label="Páginas por documento" htmlFor="ai-pages" error={errors.maxDocumentPages} hint={`Até ${v.limits.maxPages}. PDF maior é recusado antes da leitura.`}>
            <TextInput id="ai-pages" inputMode="numeric" disabled={ro} value={pages} onChange={(e) => setPages(e.target.value)} />
          </Field>
          <Field label="Tamanho por documento (MB)" htmlFor="ai-mb" error={errors.maxDocumentMb} hint={`Até ${v.limits.maxMb} MB.`}>
            <TextInput id="ai-mb" inputMode="numeric" disabled={ro} value={mb} onChange={(e) => setMb(e.target.value)} />
          </Field>
        </div>
        {!ro && (
          <div className="mt-4">
            <Button loading={save.isPending} onClick={() => save.mutate()}>Salvar ajustes</Button>
          </div>
        )}
      </Card>
      <Card title={`Últimos ${v.stats.days} dias`}>
        <div className="stack">
          <DescriptionList
            inline
            divided
            items={[
              ['Análises', v.stats.count.toLocaleString('pt-BR')],
              ['Falhas', v.stats.failed.toLocaleString('pt-BR')],
              ['Custo estimado', usd(v.stats.cost) ?? 'US$ 0,00'],
              ['Por análise', usd(v.stats.costPerAnalysis) ?? '—'],
            ]}
          />
          <ul className="m-0 list-none space-y-1 p-0 text-sm">
            {v.stats.tasks.map((t) => (
              <li key={t.kind}>
                <span className="font-normal">{t.label}</span>: {t.count.toLocaleString('pt-BR')} análise(s), {usd(t.cost) ?? 'US$ 0,00'}, {t.failed} falha(s), {t.up} útil(eis) e {t.down} não útil(eis)
              </li>
            ))}
          </ul>
          {v.stats.offices.length > 0 && (
            <div className="stack-sm">
              <strong className="text-sm">Escritórios que mais usaram</strong>
              <ul className="m-0 list-none space-y-1 p-0 text-sm">
                {v.stats.offices.map((o) => (
                  <li key={o.tenantId}>{o.name}: {o.count.toLocaleString('pt-BR')} análise(s), {usd(o.cost) ?? 'US$ 0,00'}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="m-0 text-xs text-muted-foreground">Custo estimado pelos tokens e pela tabela de preços conferida em {v.stats.pricesCheckedAt.split('-').reverse().join('/')}.</p>
        </div>
      </Card>
    </div>
  );
}
