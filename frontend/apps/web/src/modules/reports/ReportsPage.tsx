import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, PageHeader, Spinner, useToast } from '@orvya/ui';
import { BI_TABS, DashboardsPanel, type Tab as BiTab } from '../dashboards/DashboardsPage';
import { ActivitiesAnalysisPanel } from '../dashboards/ActivitiesAnalysisPage';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import type { ChargeMirror } from '../charges/api';
import { MirrorCoverage, MirrorNotice } from '../charges/MirrorNotice';
import { REPORT_TABS, defaults, exportTarget, needsSelection, type Filters, type ReportType } from './config';
import { customFilterCount, filtersEqual } from './filterUtils';
import { ReportFilters } from './ReportFilters';
import { ReportSelector } from './ReportSelector';

export default function ReportsPage() {
  const perms = usePerms();
  const toast = useToast();
  const [params] = useSearchParams();
  const reports = REPORT_TABS.filter(
    (report) =>
      (!('financial' in report) || perms.can('financial.access')) &&
      (report.key !== 'cash-flow' || perms.feature('financial')),
  );
  const analysis = params.get('tab') === 'analysis';
  const bi = params.get('tab') === 'bi';
  const biTab = (
    (BI_TABS as readonly string[]).includes(params.get('view') ?? '') ? params.get('view') : 'overview'
  ) as BiTab;
  const report = reports.find((item) => item.key === params.get('tab')) ?? reports[0];
  const type = report.key;
  const [drafts, setDrafts] = useState<Partial<Record<ReportType, Filters>>>({});
  const [applied, setApplied] = useState<Partial<Record<ReportType, Filters>>>({});
  const [lookupLabels, setLookupLabels] = useState<Record<string, string>>({});
  const [resetVersion, setResetVersion] = useState<Partial<Record<ReportType, number>>>({});
  const [busy, setBusy] = useState(false);
  const exportLock = useRef(false);
  const draft = drafts[type] ?? defaults(type);
  const appliedDraft = applied[type] ?? defaults(type);
  // O relatório individual não usa os filtros da listagem, inclusive o período que ficou oculto.
  const effective = (value: Filters) =>
    type === 'matters' && value.model === 'DETAIL' ? { model: 'DETAIL', matterId: value.matterId } : value;
  const filters = effective(appliedDraft);
  const dirty = !filtersEqual(effective(draft), filters);
  const selection = needsSelection(type, filters);
  const draftSelection = needsSelection(type, draft);
  const period = (
    type === 'matters' ? (draft.model === 'DETAIL' ? {} : (draft.lastMovement ?? {})) : draft
  ) as { from?: string; to?: string };
  const badRange = !!period.from && !!period.to && period.from > period.to;
  const count = useQuery({
    queryKey: ['reports', type, filters],
    queryFn: ({ signal }) =>
      api.get<{ count: number; unit: string; mirror?: ChargeMirror }>(
        `/reports/${type}/count`,
        { filters: JSON.stringify(filters) },
        { signal },
      ),
    enabled: !bi && !analysis && !selection,
    retry: false,
    refetchInterval: ({ state }) => (state.data?.mirror?.problem === 'BUSY' ? 15_000 : false),
  });
  const target = exportTarget(type, filters);
  const disabled =
    busy || dirty || badRange || !!selection || count.isFetching || count.isError || !count.data?.count;
  const customized = customFilterCount(type, effective(draft));
  const pendingMessage =
    draftSelection ||
    (badRange
      ? 'Revise as datas antes de aplicar os filtros.'
      : 'Aplique os filtros para atualizar o resultado.');

  const reset = () => {
    const value = defaults(type);
    setDrafts((old) => ({ ...old, [type]: value }));
    setApplied((old) => ({ ...old, [type]: value }));
    setResetVersion((old) => ({ ...old, [type]: (old[type] ?? 0) + 1 }));
  };
  const generate = async (format: 'pdf' | 'data') => {
    if (disabled || exportLock.current) return;
    exportLock.current = true;
    setBusy(true);
    try {
      if (format === 'pdf')
        await toast.promise(api.openPdf(`/reports/${type}/print`, { filters: JSON.stringify(filters) }), {
          loading: 'Gerando relatório…',
          success: (result) =>
            result.status === 'opened' ? 'Relatório aberto em uma nova aba.' : 'Relatório baixado.',
        });
      else if (target)
        await toast.promise(api.download(target.path, target.query, target.name), {
          loading: 'Exportando dados…',
          success: 'Arquivo de dados baixado.',
        });
    } catch {
      /* O toast apresenta o erro, preservando os filtros para nova tentativa. */
    } finally {
      exportLock.current = false;
      setBusy(false);
    }
  };

  if (bi)
    return (
      <>
        <PageHeader title="Relatórios" />
        <ReportSelector type="bi" reports={reports}>
          <section aria-label="Business Intelligence" className="min-w-0">
            <DashboardsPanel tab={biTab} />
          </section>
        </ReportSelector>
      </>
    );

  if (analysis)
    return (
      <>
        <PageHeader title="Relatórios" />
        <ReportSelector type="analysis" reports={reports}>
          <section aria-label="Análise de atividades" className="min-w-0">
            <ActivitiesAnalysisPanel />
          </section>
        </ReportSelector>
      </>
    );

  return (
    <>
      <PageHeader title="Relatórios" />
      <ReportSelector type={type} reports={reports}>
        <section aria-labelledby="rp-title" className="min-w-0 rounded-lg border border-border bg-card">
          {/* O relatório escolhido já aparece destacado na navegação ao lado: o título fica só para leitores de tela. */}
          <h2 id="rp-title" className="sr-only">
            {report.label}
          </h2>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && !badRange && !draftSelection) setApplied((old) => ({ ...old, [type]: draft }));
            }}
            className="p-4 md:p-5"
          >
            <fieldset disabled={busy} className="m-0 min-w-0 space-y-5 border-0 p-0">
              <legend className="sr-only">Filtros de {report.label}</legend>
              <ReportFilters
                key={`${type}:${resetVersion[type] ?? 0}`}
                type={type}
                value={draft}
                onChange={(value) => setDrafts((old) => ({ ...old, [type]: value }))}
                labels={lookupLabels}
                onLabel={(id, label) => setLookupLabels((old) => ({ ...old, [id]: label }))}
              />
              {badRange && (
                <p role="alert" className="m-0 text-sm text-destructive">
                  A data inicial deve ser anterior ou igual à data final.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <Button
                  type="submit"
                  variant={dirty ? 'default' : 'outline'}
                  disabled={busy || badRange || !!draftSelection || !dirty}
                  // Sem nada alterado, o botão desabilitado explica o motivo na dica (o padrão do Button com `title`);
                  // datas invertidas e seleção pendente já têm o aviso visível na tela, sem dica duplicada.
                  title={
                    !busy && !badRange && !draftSelection && !dirty
                      ? 'Altere um filtro para aplicar.'
                      : undefined
                  }
                  icon={<Icon name="filter" />}
                >
                  Aplicar filtros
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || (!dirty && customized === 0)}
                  title={
                    !busy && !dirty && customized === 0 ? 'Nenhum filtro alterado para restaurar.' : undefined
                  }
                  onClick={reset}
                >
                  Restaurar padrão
                </Button>
              </div>
            </fieldset>
          </form>
          {/* Resultado e arquivos na mesma linha: a quantidade à esquerda, os botões à direita. */}
          <div className="space-y-4 rounded-b-lg border-t border-border bg-muted/30 p-4 md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div role="status" aria-live="polite" aria-atomic="true" className="min-w-0">
                {dirty || selection ? (
                  <div className="flex items-start gap-2 text-sm">
                    <Icon name="info-circle" size="md" className="shrink-0 text-muted-foreground" />
                    <div>
                      <p className="m-0 font-normal">
                        {dirty ? 'Alterações pendentes' : 'Selecione os dados do relatório'}
                      </p>
                      <p id="rp-export-hint" className="mb-0 mt-1 text-muted-foreground">
                        {dirty ? pendingMessage : selection}
                      </p>
                    </div>
                  </div>
                ) : count.isFetching ? (
                  <Spinner label="Consultando quantidade" />
                ) : count.isError ? null : count.data?.count === 0 ? (
                  <p id="rp-export-hint" className="m-0 font-normal">
                    Nenhum registro encontrado
                  </p>
                ) : (
                  <p className="m-0 flex flex-wrap items-baseline gap-x-2">
                    <span className="text-2xl font-semibold tabular-nums">
                      {count.data?.count.toLocaleString('pt-BR') ?? '—'}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {count.data?.unit === 'meses'
                        ? count.data.count === 1
                          ? 'mês no relatório'
                          : 'meses no relatório'
                        : count.data?.count === 1
                          ? 'registro no relatório'
                          : 'registros no relatório'}
                    </span>
                  </p>
                )}
              </div>
              {/* Respiro à direita: com a bolha do chat na posição padrão do canto, os botões de exportação
                  terminam antes da zona da bolha e nunca ficam cobertos por ela. */}
              <div className="me-20 flex flex-wrap gap-2">
                <Button
                  disabled={disabled}
                  loading={busy}
                  aria-describedby={
                    dirty || selection || count.data?.count === 0 ? 'rp-export-hint' : undefined
                  }
                  icon={<Icon name="file-alt" />}
                  onClick={() => void generate('pdf')}
                >
                  Gerar PDF
                </Button>
                {target && (
                  <Button
                    variant="outline"
                    disabled={disabled}
                    icon={<Icon name="download" />}
                    onClick={() => void generate('data')}
                  >
                    {target.name.endsWith('.csv') ? 'Exportar CSV' : 'Exportar planilha'}
                  </Button>
                )}
              </div>
            </div>
            {!dirty && !selection && count.isError && (
              <ErrorCard error={count.error} onRetry={() => count.refetch()} />
            )}
            {!dirty && !selection && (
              <>
                <MirrorNotice mirror={count.data?.mirror} />
                <MirrorCoverage
                  mirror={count.data?.mirror}
                  from={period.from}
                  older="informe a data inicial do período"
                />
              </>
            )}
          </div>
        </section>
      </ReportSelector>
    </>
  );
}
