import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PUBLICATION_STATUS_LABEL, type ActivityType } from '@orvya/shared';
import { AiButton, Badge, Banner, Button, Card, CopyButton, EmptyState, PageHeader, Skeleton, useConfirm, useToast, type BadgeTone } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { AiCreditsHint } from '@/modules/aiAnalysis/AiParts';
import { CaseLawModal } from '@/modules/aiAnalysis/CaseLawModal';
import { DraftModal } from '@/modules/aiAnalysis/DraftModal';
import { PublicationAiCard } from '@/modules/aiAnalysis/PublicationAiPanel';
import { useAiAnalysis, useAiAnalysisEnabled, type PublicationAiResult } from '@/modules/aiAnalysis/api';
import { AssignModal } from './AssignModal';
import { PublicationActivitiesCard, type SuggestionItem } from './PublicationActivitiesCard';
import { matterTitle, PublicationMatterCard } from './PublicationMatterCard';
import { PublicationTextCard } from './PublicationTextCard';
import { publicationText } from './publicationText';
import type { PublicationDetail, PublicationNeighbors, PublicationStatus, SuggestionsResponse } from './types';

type Treatment = 'complete' | 'discard' | 'restore' | 'exclude';

const STATUSES: PublicationStatus[] = ['RECEIVED', 'ASSIGNED', 'REJECTED'];
const isStatus = (value: string | null): value is PublicationStatus => STATUSES.includes(value as PublicationStatus);
const STATUS_TONE: Record<PublicationStatus, BadgeTone> = { RECEIVED: 'info', ASSIGNED: 'success', REJECTED: 'neutral' };
/** Nome da lista de origem, no link de volta e no contador da navegação. */
const TREATED: Record<Exclude<Treatment, 'exclude'>, string> = {
  complete: 'Publicação concluída.',
  discard: 'Publicação dispensada. Ela fica na aba Dispensadas e pode ser restaurada.',
  restore: 'A publicação voltou para Recebidas.',
};
const SOURCE_LABEL: Record<string, string> = { DJEN: 'Captura automática do DJEN', IMPORT: 'Importação manual' };
const dayOf = (s: { dueDate?: string | null; startAt?: string | null }) => s.dueDate ?? s.startAt?.slice(0, 10) ?? '';

/**
 * Página da publicação (aberta pela lista): o texto completo, com os prazos e as datas em destaque; o processo, para
 * vincular sem concluir; as atividades sugeridas pelo texto e pela IA, revisadas no formulário de sempre, e as já
 * criadas; a análise e a redação com IA; e o tratamento (concluir, dispensar, restaurar ou excluir). A navegação para a
 * anterior e a próxima segue a lista de onde ela foi aberta (aba, busca e período na querystring).
 */
export default function PublicationDetailPage() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const aiEnabled = useAiAnalysisEnabled();
  const canAccess = perms.can('publications.access');
  const fromList = (location.state as { fromList?: boolean } | null)?.fromList === true;
  // "Analisar com IA" da lista: pede a análise desta publicação ao chegar (o id evita pedir de novo nas vizinhas, que
  // herdam o mesmo state na navegação anterior/próxima).
  const runAiFor = (location.state as { runAi?: string } | null)?.runAi;

  const detail = useQuery({
    queryKey: ['publications', 'detail', id],
    queryFn: ({ signal }) => api.get<PublicationDetail>(`/publications/${id}`, undefined, { signal }),
    enabled: canAccess && !!id,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
  const p = detail.data;

  // Lista de origem: a da querystring ou, aberta por outro caminho (aviso, processo), a aba da própria publicação, que
  // fica gravada no endereço para continuar valendo depois de tratá-la.
  const status = isStatus(sp.get('status')) ? (sp.get('status') as PublicationStatus) : null;
  const term = sp.get('q') ?? '';
  const period = sp.get('period') ?? 'all';
  useEffect(() => {
    if (!status && p) setSp((previous) => { const next = new URLSearchParams(previous); next.set('status', p.status); return next; }, { replace: true, state: location.state });
  }, [status, p, setSp, location.state]);
  const listStatus = status ?? p?.status ?? 'RECEIVED';
  const listContext = useMemo(() => {
    const context = new URLSearchParams({ status: listStatus });
    if (term) context.set('q', term);
    if (period !== 'all') context.set('period', period);
    return context.toString();
  }, [listStatus, term, period]);
  const listUrl = `/app/publications?${listContext}`;
  const neighbors = useQuery({
    queryKey: ['publications', 'neighbors', id, listStatus, term, period],
    queryFn: ({ signal }) => api.get<PublicationNeighbors>(`/publications/${id}/neighbors`, { status: listStatus, q: term, period }, { signal }),
    enabled: canAccess && !!p && !!status,
    retry: false,
  });

  const suggestionsQuery = useQuery({
    queryKey: ['publications', 'suggestions', id],
    queryFn: ({ signal }) => api.get<SuggestionsResponse>(`/publications/${id}/suggestions`, undefined, { signal }),
    enabled: canAccess && p?.status === 'RECEIVED',
    retry: false,
    staleTime: Infinity,
  });
  const ai = useAiAnalysis<PublicationAiResult>('PUBLICATION', id, aiEnabled && canAccess && !!p);
  const aiResult = ai.data?.analysis?.status === 'DONE' ? ai.data.analysis.result : null;
  // As da IA primeiro; as das regras que repetem o mesmo tipo e dia ficam de fora, como no formulário.
  const suggestions = useMemo<SuggestionItem[]>(() => {
    const fromAi: SuggestionItem[] = (aiResult?.suggestions ?? []).map((s) => ({ ...s, source: 'AI' as const }));
    const rules = (suggestionsQuery.data?.suggestions ?? []).filter((s) => !fromAi.some((x) => x.type === s.type && dayOf(x) === dayOf(s)));
    return [...fromAi, ...rules];
  }, [aiResult, suggestionsQuery.data]);

  const [treated, setTreated] = useState<Exclude<Treatment, 'exclude'> | null>(null);
  const [assign, setAssign] = useState<{ ai?: SuggestionItem[] } | null>(null);
  const [aiTool, setAiTool] = useState<'draft' | 'caseLaw' | null>(null);
  // "Analisar com IA" do cabeçalho, pelo id (a próxima publicação, na mesma tela, não herda o pedido).
  const [aiRequestedFor, setAiRequestedFor] = useState<string | null>(null);
  useEffect(() => {
    setTreated(null);
    setAssign(null);
    setAiTool(null);
  }, [id]);
  // A atividade aberta por cima da página pode ter sido concluída ou cancelada: ao fechar, a lista dela se atualiza.
  const openActivity = sp.get('activity');
  const lastActivity = useRef(openActivity);
  useEffect(() => {
    if (lastActivity.current && !openActivity) void qc.invalidateQueries({ queryKey: ['publications', 'detail', id] });
    lastActivity.current = openActivity;
  }, [openActivity, id, qc]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['publications'] });
  const go = (target: string | null | undefined) => {
    if (target) navigate({ pathname: `/app/publications/${target}`, search: `?${listContext}` }, { replace: true, state: location.state });
  };
  const backToList = (event?: MouseEvent) => {
    // Vinda da lista: volta para ela como estava (página, rolagem); senão, abre a lista com os mesmos filtros.
    if (fromList && window.history.length > 1) {
      event?.preventDefault();
      navigate(-1);
    } else if (!event) navigate(listUrl);
  };

  const act = useMutation({
    mutationFn: (action: Treatment) => api.post<unknown>(`/publications/${id}/${action}`),
    onMutate: (action) => toast.loading({ complete: 'Concluindo publicação…', discard: 'Dispensando publicação…', restore: 'Restaurando publicação…', exclude: 'Excluindo publicação do aplicativo…' }[action]),
    onSuccess: (_data, action, toastId) => {
      if (action === 'exclude') {
        toast.success('A publicação foi excluída do aplicativo.', { id: toastId });
        const next = neighbors.data?.nextId ?? neighbors.data?.previousId;
        qc.removeQueries({ queryKey: ['publications', 'detail', id] });
        void refresh();
        if (next) go(next);
        else navigate(listUrl, { replace: true });
        return;
      }
      toast.success({ complete: 'A publicação foi concluída.', discard: 'A publicação foi dispensada.', restore: 'A publicação voltou para Recebidas.' }[action], { id: toastId });
      setTreated(action);
      void refresh();
    },
    onError: (e, _action, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  if (!canAccess)
    return (
      <>
        <PageHeader title="Publicação" />
        <EmptyState illustration="lock" title="Você não tem acesso às publicações" description="Seu perfil não permite ver publicações. Fale com o administrador do escritório." />
      </>
    );
  if (detail.isLoading)
    return (
      <div className="space-y-5" aria-label="Carregando publicação">
        <Skeleton height={28} width={220} />
        <Skeleton height={64} />
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)]">
          <Skeleton height={360} />
          <Skeleton height={240} count={2} />
        </div>
      </div>
    );
  if (!p) {
    if (detail.error instanceof ApiError && [403, 404].includes(detail.error.status))
      return (
        <EmptyState
          illustration="not-found"
          title="Publicação não encontrada"
          description="Ela pode ter sido excluída do aplicativo ou você não tem acesso a ela."
          action={<Button onClick={() => navigate(listUrl)}>Voltar para publicações</Button>}
        />
      );
    return <ErrorCard title="Não foi possível carregar a publicação." error={detail.error} onRetry={() => detail.refetch()} />;
  }

  const content = publicationText(p.content);
  const processNumber = p.cnjFormatted || p.cnjNumber;
  const readOnly = perms.readOnly;
  const busy = act.isPending;
  const nav = neighbors.data;
  const pending = suggestions.filter((s) => s.type === 'DEADLINE' || s.type === 'HEARING');

  const complete = async () => {
    // O texto indica prazo ou audiência e nada foi criado: conclui só depois de confirmar, para o prazo não passar.
    if (pending.length && p.activities.length === 0 && p.activitiesCount === 0) {
      const first = pending[0];
      const ok = await confirm({
        title: 'Concluir sem criar atividades?',
        message: `O texto indica ${pending.length === 1 ? (first.type === 'DEADLINE' ? `um prazo (${first.dueDate ? `vence em ${date(first.dueDate)}` : first.title})` : 'uma audiência') : `${pending.length} prazos ou audiências`}. Concluir agora não cria nenhuma atividade na agenda.`,
        confirmLabel: 'Concluir sem atividades',
        cancelLabel: 'Voltar',
      });
      if (!ok) return;
    }
    act.mutate('complete');
  };
  const discard = async () => {
    if (await confirm({ title: 'Dispensar publicação?', message: 'Ela ficará na aba Dispensadas e poderá ser restaurada.', confirmLabel: 'Dispensar' })) act.mutate('discard');
  };
  const exclude = async () => {
    if (
      await confirm({
        title: 'Esta publicação não é do escritório?',
        message: 'Use quando ela chegou por engano (homônimo ou outro advogado). A publicação será excluída do aplicativo e não voltará nas próximas capturas. Esta ação não pode ser desfeita.',
        confirmLabel: 'Excluir do aplicativo',
        danger: true,
      })
    )
      act.mutate('exclude');
  };
  const addActivity = (type: Extract<ActivityType, 'DEADLINE' | 'HEARING' | 'TASK' | 'EVENT'>) =>
    quickAdd(type, {
      matterId: p.matter?.id,
      matterLabel: p.matter?.label,
      publicationId: p.id,
      description: `Criada a partir da publicação de ${date(p.publishedAt)}${p.journal ? ` (${p.journal})` : ''}.`,
      onSaved: () => void refresh(),
    });
  const draftInitial = {
    type: 'MANIFESTACAO',
    instructions: `Responder à publicação de ${date(p.publishedAt)}${p.journal ? ` (${p.journal})` : ''}, que está entre as publicações do processo.${aiResult?.action ? ` Providência indicada na análise: ${aiResult.action}` : ''}`,
  };

  // Secundário, ao lado de Dispensar/Restaurar; a confirmação (`exclude`) avisa que exclui do aplicativo.
  const notOurs = <Button variant="outline" onClick={exclude} loading={busy && act.variables === 'exclude'} disabled={busy}>Não é do escritório</Button>;
  // Sem análise, o bloco da IA não aparece: o pedido fica no cabeçalho ("Analisar com IA", o mesmo da lista) e, ao pedir,
  // o bloco surge com o carregamento da IA. Com análise (ou pedida), o bloco fica e o botão sai.
  const aiRequested = aiRequestedFor === p.id || runAiFor === p.id;
  const showAiCard = aiEnabled && (!!ai.data?.analysis || aiRequested);
  const aiBlocked = ai.data?.blockedReason ?? null;
  const aiAction = aiEnabled && ai.isSuccess && !showAiCard && !readOnly && (
    <AiButton disabled={!!aiBlocked} title={aiBlocked ?? undefined} onClick={() => setAiRequestedFor(p.id)}>Analisar com IA</AiButton>
  );
  const treatmentActions = readOnly ? null : p.status === 'RECEIVED' ? (
    <>
      {notOurs}
      <Button variant="outline" onClick={discard} disabled={busy}>Dispensar</Button>
      <Button onClick={complete} loading={busy && act.variables === 'complete'} disabled={busy}>
        Concluir
      </Button>
    </>
  ) : p.status === 'REJECTED' ? (
    <>
      {notOurs}
      <Button variant="outline" onClick={() => act.mutate('restore')} loading={busy && act.variables === 'restore'} disabled={busy}>Restaurar</Button>
    </>
  ) : p.matter ? (
    <Button asChild variant="outline">
      <Link to={`/app/matters/${p.matter.id}?tab=events`}>Ver no processo</Link>
    </Button>
  ) : null;
  const actions = aiAction || treatmentActions ? <>{aiAction}{treatmentActions}</> : null;

  const detailsRows: [string, ReactNode][] = [
    [p.source === 'DJEN' ? 'Disponibilizada em' : 'Data da publicação', date(p.publishedAt)],
    ['Diário', p.journal],
    ['Número do processo', processNumber && <span className="inline-flex items-center gap-1.5 tabular-nums">{processNumber}<CopyButton iconOnly text={processNumber} label="Copiar número do processo" message="Número do processo copiado." /></span>],
    ['Origem', SOURCE_LABEL[p.source] ?? p.source],
    ...(p.search ? [['Pesquisa', [p.search.name, p.search.oabNumber && `OAB/${p.search.oabUf ?? ''} ${p.search.oabNumber}`].filter(Boolean).join(' · ')] as [string, ReactNode]] : []),
    ['Recebida em', dateTime(p.createdAt)],
    ...(p.treatedByName && p.treatedAt && p.status !== 'RECEIVED' ? [[p.status === 'ASSIGNED' ? 'Concluída por' : 'Dispensada por', `${p.treatedByName} em ${dateTime(p.treatedAt)}`] as [string, ReactNode]] : []),
  ];

  return (
    <>
      <PageHeader
        title={`Publicação de ${date(p.publishedAt)}`}
        badges={p.status !== 'RECEIVED' && <Badge tone={STATUS_TONE[p.status]}>{PUBLICATION_STATUS_LABEL[p.status]}</Badge>}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {p.journal && <span>{p.journal}</span>}
            {processNumber && (
              <span className="inline-flex items-center gap-1 pointer-coarse:gap-3">
                {/* Vinculada: o título completo do processo, em um só link; sem vínculo, o número. */}
                {p.matter ? (
                  <Link className="text-primary-text tabular-nums hover:underline" to={`/app/matters/${p.matter.id}`}>{matterTitle(p.matter, processNumber)}</Link>
                ) : <span className="tabular-nums">{processNumber}</span>}
                <CopyButton iconOnly text={processNumber} label="Copiar número do processo" message="Número do processo copiado." />
              </span>
            )}
            {p.matter && !processNumber && <Link className="text-primary-text hover:underline" to={`/app/matters/${p.matter.id}`}>{matterTitle(p.matter)}</Link>}
          </span>
        }
        actions={actions}
      />
      {treated && (
        <Banner
          tone="success"
          className="mb-5"
          title={TREATED[treated]}
          action={
            nav?.nextId ? (
              <Button size="sm" onClick={() => go(nav.nextId)}>Ir para a próxima</Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => backToList()}>Voltar para a lista</Button>
            )
          }
        />
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)]">
        <div className="min-w-0 space-y-5">
          {showAiCard && (
            <PublicationAiCard
              publicationId={p.id}
              autoRun={aiRequested}
              canAssign={p.status === 'RECEIVED' && !readOnly && !busy}
              onAssign={(r) => setAssign({ ai: r.suggestions.map((s) => ({ ...s, source: 'AI' as const })) })}
            />
          )}
          <PublicationTextCard text={content} query={term} details={detailsRows} />
        </div>
        <div className="min-w-0 space-y-5">
          <PublicationMatterCard
            publication={p}
            readOnly={readOnly}
            returnTo={`/app/publications/${p.id}?${listContext}`}
            onLinked={(updated) => {
              qc.setQueryData(['publications', 'detail', id], updated);
              void qc.invalidateQueries({ queryKey: ['publications', 'neighbors', id] });
            }}
          />
          <PublicationActivitiesCard
            publication={p}
            suggestions={suggestions}
            loadingSuggestions={suggestionsQuery.isLoading}
            readOnly={readOnly}
            canCreate={perms.canCreateActivity}
            onReview={() => setAssign({ ai: aiResult ? suggestions.filter((s) => s.source === 'AI') : undefined })}
            onAdd={addActivity}
          />
          {aiEnabled && (
            <Card title="Redação e pesquisa com IA">
              {p.matter ? (
                <div className="stack-sm">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={readOnly} onClick={() => setAiTool('draft')}>Minuta de resposta</Button>
                    <Button size="sm" variant="outline" disabled={readOnly} onClick={() => setAiTool('caseLaw')}>Pesquisar jurisprudência</Button>
                  </div>
                  <p className="m-0 text-xs text-muted-foreground">A minuta parte do processo, com esta publicação entre as dele.</p>
                  <AiCreditsHint kinds={['DRAFT', 'CASE_LAW']} />
                </div>
              ) : (
                <p className="m-0 text-sm text-muted-foreground">Vincule a publicação a um processo para redigir a minuta de resposta e pesquisar jurisprudência com IA.</p>
              )}
            </Card>
          )}
        </div>
      </div>
      {assign && (
        <AssignModal
          publication={p}
          aiSuggestions={assign.ai}
          title="Criar atividades e concluir"
          onClose={() => setAssign(null)}
          onDone={() => {
            setAssign(null);
            setTreated('complete');
            void refresh();
          }}
        />
      )}
      {aiTool === 'draft' && p.matter && <DraftModal matterId={p.matter.id} initial={draftInitial} onClose={() => setAiTool(null)} />}
      {aiTool === 'caseLaw' && p.matter && <CaseLawModal matterId={p.matter.id} onClose={() => setAiTool(null)} />}
    </>
  );
}
