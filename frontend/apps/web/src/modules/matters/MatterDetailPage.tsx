import { useMatterSectionScroll } from './useMatterSectionScroll';
import { FieldHistoryModal } from '@/modules/history/FieldHistory';
import { MonitorIcon } from './components';
import { Badge, Tabs, Skeleton, ModalActions, type IconName, type TabSection } from '@orvya/ui';
import { TagPicker } from '../tags/TagPicker';
import { Link } from 'react-router-dom';
import { ErrorCard } from '@/components/ErrorCard';
import type { MatterEditSession } from './MatterEditDrawer';
import type { MatterEditGroup } from './matterEditing';
import { MatterOverview } from './MatterOverview';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  RowMenu,
  Autocomplete,
  Button,
  CopyButton,
  Dropdown,
  EmptyState,
  Field,
  IconButton,
  Modal,
  PageHeader,
  Select,
  useConfirm,
  useToast,
  type AcOption,
  type MenuItem,
} from '@orvya/ui';
import { ACTIVITY_TYPE_LABEL, INSTANCE_LABEL, INSTANCES } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms, useRefreshMe } from '@/lib/auth';
import { useQuickAdd, type QuickAddContext, type QuickAddKind } from '@/app/quickAdd';
import { useAmbientQuickAdd } from '@/app/quickAddContext';
import { FollowButton } from '@/modules/comments/FollowButton';
import type { MatterDetail, Overview } from './types';

const MatterEditDrawer = lazy(() =>
  import('./MatterEditDrawer').then((m) => ({ default: m.MatterEditDrawer })),
);
const MatterActivitiesTab = lazy(() =>
  import('./MatterActivitiesTab').then((m) => ({ default: m.MatterActivitiesTab })),
);
const MatterEvents = lazy(() => import('./MatterHistoryTab').then((m) => ({ default: m.MatterEvents })));
const MatterDocumentsTab = lazy(() =>
  import('./MatterDocumentsTab').then((m) => ({ default: m.MatterDocumentsTab })),
);
const MessagesTab = lazy(() =>
  import('@/modules/messages/MessagesTab').then((m) => ({ default: m.MessagesTab })),
);
const CommentsPanel = lazy(() =>
  import('@/modules/comments/CommentsPanel').then((m) => ({ default: m.CommentsPanel })),
);
const MatterFinancialTab = lazy(() =>
  import('./MatterFinancialTab').then((m) => ({ default: m.MatterFinancialTab })),
);

// Ícones das abas (12/12/2026): Documentos e Financeiro iguais aos do menu principal (APP_NAV_ICONS).
const SECTIONS: { key: string; label: string; icon: IconName }[] = [
  { key: 'data', label: 'Visão geral', icon: 'th-large' },
  { key: 'events', label: 'Andamentos', icon: 'history' },
  { key: 'activities', label: 'Atividades', icon: 'tasks' },
  // Publicações vinculadas: saíram dos Andamentos (17/12/2026) e ficam na mesma listagem, numa aba própria, com o ícone do menu.
  { key: 'publications', label: 'Publicações', icon: 'bullhorn' },
  { key: 'documents', label: 'Documentos', icon: 'file-alt' },
  { key: 'financial', label: 'Financeiro', icon: 'dollar-sign' },
  { key: 'messages', label: 'Mensagens', icon: 'comments' },
  { key: 'comments', label: 'Comentários', icon: 'comments' },
];
/** Endereços antigos das abas: abrem a página do processo já na seção correspondente. */
const LEGACY_SECTIONS: Record<string, string> = { history: 'events', summary: 'data' };

/** Itens ocultos podem deixar separadores sobrando (no início, no fim ou em sequência). */
function tidyMenu(items: MenuItem[]) {
  const visible = items.filter((item) => !item.hidden);
  return visible.filter(
    (item, index) =>
      !item.separator || (index > 0 && index < visible.length - 1 && !visible[index - 1].separator),
  );
}

export const DELETE_MATTER_MESSAGE =
  'O processo vai para a lixeira, onde fica por 30 dias, com partes, andamentos, prazos, audiências, honorários a faturar e despesas sem fatura. Os participantes das atividades serão avisados. Contatos, atendimentos, tarefas, eventos, documentos e processos apensados são mantidos, sem o vínculo. Restaurar pela lixeira refaz os vínculos; o monitoramento precisa ser ligado de novo.';

/** Detalhe do processo (doc 01 §3.8, screenshots 21–23). */
/** Publica o contexto deste processo enquanto a página está aberta, para o "Adicionar" do cabeçalho herdar o vínculo. */
function PublishQuickAddContext({ ctx }: { ctx: QuickAddContext }) {
  const { publish } = useAmbientQuickAdd();
  useEffect(() => {
    publish(ctx);
    return () => publish(null);
  }, [publish, ctx.matterId, ctx.matterLabel, ctx.contactId, ctx.contactLabel]);
  return null;
}

export default function MatterDetailPage() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const refreshMe = useRefreshMe();
  const rawTab = sp.get('tab');
  const tab = LEGACY_SECTIONS[rawTab ?? ''] ?? (SECTIONS.some((s) => s.key === rawTab) ? rawTab! : 'data');
  const navigateTab = (section: string, updates: Record<string, string> = {}) =>
    setSp((previous) => {
      const next = new URLSearchParams(previous);
      next.set('tab', section);
      for (const [key, value] of Object.entries(updates)) next.set(key, value);
      return next;
    });
  const [attachMode, setAttachMode] = useState<null | 'child' | 'parent'>(null);
  const [attachTarget, setAttachTarget] = useState<AcOption | null>(null);
  const [instOpen, setInstOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [newInst, setNewInst] = useState('FIRST');
  const [editSession, setEditSession] = useState<MatterEditSession | null>(null);
  const editTrigger = useRef<HTMLElement | null>(null);
  const moreActions = useRef<HTMLButtonElement | null>(null);

  const ov = useQuery({
    queryKey: ['matters', id, 'overview'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Overview>(`/matters/${id}/overview`, undefined, { signal }),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['matters'] });
  useMatterSectionScroll(id, tab, !!ov.data);

  useEffect(() => {
    setEditSession(null);
  }, [id]);
  useEffect(() => {
    if (editSession || !editTrigger.current) return;
    const trigger = editTrigger.current;
    let frame = 0;
    const restore = () => {
      if (
        document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')
      )
        return;
      frame = requestAnimationFrame(() => {
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
        editTrigger.current = null;
      });
      observer.disconnect();
    };
    const observer = new MutationObserver(restore);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-state'],
    });
    restore();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [editSession]);
  useEffect(() => {
    if (sp.get('edit') !== '1' || !ov.data) return;
    if (ov.data.matter.permissions.canEdit && !perms.readOnly)
      setEditSession({ matter: ov.data.matter, group: 'process' });
    const next = new URLSearchParams(sp);
    next.delete('edit');
    setSp(next, { replace: true });
  }, [sp, ov.data, setSp, perms.readOnly]);

  if (ov.isLoading)
    return (
      <div className="space-y-5" aria-label="Carregando processo">
        <Skeleton height={100} />
        <Skeleton height={36} />
        <Skeleton height={240} count={2} />
      </div>
    );
  if (!ov.data) {
    if (ov.error instanceof ApiError && [403, 404].includes(ov.error.status))
      return (
        <EmptyState
          illustration="not-found"
          title="Processo não encontrado"
          description="Ele pode ter sido excluído ou você não tem acesso a ele."
          action={<Button onClick={() => navigate('/app/matters')}>Voltar para processos</Button>}
        />
      );
    return <ErrorCard error={ov.error} onRetry={() => ov.refetch()} />;
  }

  const data = ov.data;
  const m = data.matter;
  const isCase = m.type === 'CASE';
  const mainClient = m.parties.find((p) => p.isMainClient) ?? m.parties.find((p) => p.isClient);
  const beginEdit = (group: MatterEditGroup = 'process') => {
    if (!m.permissions.canEdit || perms.readOnly) return;
    editTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditSession({ matter: m, group });
  };
  const saved = (matter: MatterDetail) => {
    qc.setQueryData(['matters', id], matter);
    qc.setQueryData<Overview>(['matters', id, 'overview'], (current) =>
      current ? { ...current, matter } : current,
    );
    setEditSession(null);
    refresh();
  };
  // Itens do menu + já vêm vinculados ao processo e ao cliente principal (doc 07 F-09).
  const ctx: QuickAddContext = {
    matterId: m.id,
    matterLabel: m.title,
    contactId: mainClient?.contactId,
    contactLabel: mainClient?.contactName,
    onSaved: () => refresh(),
  };
  const add = (kind: QuickAddKind, extra?: QuickAddContext) => quickAdd(kind, { ...ctx, ...extra });

  // Com `loading`, um único aviso acompanha a operação até o resultado; sem ele (ações instantâneas), só o erro aparece.
  const act = async (fn: () => Promise<unknown>, ok?: string, loading?: string) => {
    const toastId = loading ? toast.loading(loading) : undefined;
    try {
      await fn();
      if (ok) toast.success(ok, { id: toastId });
      else if (toastId !== undefined) toast.dismiss(toastId);
      refresh();
      return true;
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
      return false;
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Excluir ${m.title}?`,
      message: `${m.cnjFormatted ? `CNJ ${m.cnjFormatted}. ` : ''}${DELETE_MATTER_MESSAGE}`,
      warning:
        'Processo com lançamento no Financeiro, ou com honorário ou despesa já faturados, não pode ser excluído.',
      confirmLabel: 'Excluir processo',
      danger: true,
    });
    if (!ok) return;
    const toastId = toast.loading('Excluindo processo…');
    try {
      await api.del(`/matters/${m.id}`);
      qc.removeQueries({ queryKey: ['matters', id] });
      qc.invalidateQueries({ queryKey: ['matters'] });
      toast.success('O processo foi excluído', { id: toastId });
      navigate('/app/workspace');
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };

  const linkCourt = async () => {
    const ok = await confirm({
      title: 'Vincular ao tribunal',
      message:
        'Os andamentos deste processo passam a ser buscados automaticamente. O monitoramento usa uma vaga por CNJ distinto.',
      confirmLabel: 'Vincular',
    });
    if (ok) {
      const toastId = toast.loading('Vinculando processo ao tribunal…');
      try {
        const result = await api.post<MatterDetail>(`/matters/${m.id}/monitor`);
        if (result.monitorStatus === 'SUSPENDED')
          toast.warning('O monitoramento está suspenso pela cota e será retomado quando houver vaga.', {
            id: toastId,
          });
        else if (result.monitorStatus === 'FAILED') {
          toast.warning(
            'Processo não localizado no tribunal. O vínculo foi registrado com falha de conexão.',
            { id: toastId },
          );
        } else
          toast.success('Monitoramento ativado. A primeira coleta ocorrerá em segundo plano.', {
            id: toastId,
          });
        refresh();
      } catch (e) {
        toast.error(errorMessage(e), { id: toastId });
      }
      await refreshMe();
    }
  };

  const unlinkCourt = async () => {
    if (
      await confirm({
        title: `Desvincular “${m.title}” do tribunal?`,
        message:
          'O acompanhamento automático deste processo e de suas instâncias será interrompido. Os andamentos já importados e as atividades cadastradas serão preservados.',
        confirmLabel: 'Desvincular do tribunal',
      })
    ) {
      await act(
        () => api.del(`/matters/${m.id}/monitor`),
        'Acompanhamento automático interrompido.',
        'Desvinculando processo do tribunal…',
      );
      await refreshMe();
    }
  };
  const changeStatus = async () => {
    const closing = m.status === 'ACTIVE';
    const monitored = m.isMonitored || m.instances.some((instance) => instance.isMonitored);
    if (
      closing &&
      !(await confirm({
        title: `Encerrar “${m.title}”?`,
        message: `O processo será marcado como encerrado. As atividades abertas, incluindo prazos e audiências, continuam pendentes. Honorários com alerta de êxito serão sinalizados aos responsáveis.${
          monitored
            ? ' O monitoramento no tribunal será desligado e não volta sozinho se o processo for ativado de novo.'
            : ''
        }`,
        confirmLabel: 'Encerrar processo',
      }))
    )
      return;
    await act(
      () => api.post(`/matters/${m.id}/${closing ? 'close' : 'reopen'}`),
      closing
        ? 'O processo foi encerrado.'
        : m.type === 'LAWSUIT' && m.cnjNumber && perms.feature('lawsuitSearch')
          ? 'O processo foi ativado. O monitoramento segue desligado: para voltar a buscar andamentos, use “Vincular ao tribunal”.'
          : 'O processo foi ativado.',
      closing ? 'Encerrando processo…' : 'Ativando processo…',
    );
  };

  // Mais ações agrupadas por assunto: organização, o próprio processo, tribunal e apensos.
  const menu: MenuItem[] = tidyMenu([
    {
      label: m.isImportant ? 'Desmarcar como importante' : 'Marcar como importante',
      onClick: () => act(() => api.patch(`/matters/${m.id}/important`, { important: !m.isImportant })),
      hidden: !m.permissions.canEdit || perms.readOnly,
    },
    { separator: true, hidden: !m.permissions.canEdit || perms.readOnly },
    {
      label: 'Editar',
      onClick: () => beginEdit('process'),
      hidden: !m.permissions.canEdit || perms.readOnly || !!editSession,
    },
    { label: 'Histórico de alterações', onClick: () => setHistoryOpen(true) },
    {
      label: m.status === 'ACTIVE' ? 'Encerrar' : 'Ativar',
      onClick: changeStatus,
      hidden: !m.permissions.canEdit || perms.readOnly,
    },
    { separator: true },
    {
      label: m.isMonitored ? 'Tentar vincular novamente' : 'Vincular ao tribunal',
      onClick: linkCourt,
      hidden:
        isCase || !m.permissions.canEdit || perms.readOnly || (m.isMonitored && m.monitorStatus !== 'FAILED'),
    },
    {
      label: 'Desvincular do tribunal',
      onClick: unlinkCourt,
      hidden:
        isCase ||
        !m.permissions.canEdit ||
        perms.readOnly ||
        (!m.isMonitored && !m.instances.some((instance) => instance.isMonitored)),
    },
    {
      label: 'Alterar instância atual',
      onClick: () => {
        setNewInst(m.instance ?? 'FIRST');
        setInstOpen(true);
      },
      hidden: isCase || !m.permissions.canEdit || perms.readOnly,
    },
    { separator: true },
    {
      label: 'Apensar outro processo a este',
      onClick: () => {
        setAttachTarget(null);
        setAttachMode('child');
      },
      hidden: !m.permissions.canEdit || perms.readOnly,
    },
    {
      label: 'Apensar este processo a outro',
      onClick: () => {
        setAttachTarget(null);
        setAttachMode('parent');
      },
      hidden: !m.permissions.canEdit || perms.readOnly || !!m.parentMatter,
    },
    {
      label: 'Desapensar este processo',
      onClick: () =>
        act(() => api.del(`/matters/${m.id}/attach`), 'Processo desapensado.', 'Desapensando processo…'),
      hidden: !m.permissions.canEdit || perms.readOnly || !m.parentMatter,
    },
    { separator: true, hidden: !m.permissions.canDelete || perms.readOnly },
    { label: 'Excluir', danger: true, onClick: remove, hidden: !m.permissions.canDelete || perms.readOnly },
  ]);

  // Prazos e audiências primeiro: são o que mais se lança a partir de um processo.
  const agenda = (['DEADLINE', 'HEARING', 'TASK', 'EVENT'] as const).filter((t) =>
    perms.canCreateActivity(t),
  );
  const canChange = m.permissions.canEdit && !perms.readOnly;
  const plus: MenuItem[] = tidyMenu([
    ...agenda.map((t) => ({ label: ACTIVITY_TYPE_LABEL[t], onClick: () => add(t) })),
    { separator: true },
    { label: 'Atendimento', onClick: () => add('CONSULTATION') },
    { separator: true },
    { label: 'Documento', onClick: () => add('DOCUMENT_FILE') },
    { separator: true, hidden: isCase || !canChange },
    { label: 'Recurso', onClick: () => add('APPEAL'), hidden: isCase || !canChange },
    { label: 'Desdobramento', onClick: () => add('INCIDENT'), hidden: isCase || !canChange },
  ]);
  const counts: Record<string, number> = {
    events: data.movements.total,
    publications: data.publications?.total ?? 0,
    activities: data.nextActivities.open + data.nextActivities.done + data.nextActivities.canceled,
    documents: data.documents.total,
  };
  const count = (key: string) => (counts[key] ? counts[key].toLocaleString('pt-BR') : null);
  // Seções do Financeiro no menu da aba (abre com o ponteiro sobre ela, mesmo com a aba fechada); as mesmas da aba.
  const financialSectionList = [
    { key: 'registered', label: 'Valores cadastrais', icon: <Icon name="file-alt" />, hidden: m.type !== 'LAWSUIT' },
    { key: 'values', label: 'Valores do processo', icon: <Icon name="chart-line" /> },
    {
      key: 'records',
      label: 'Lançamentos do escritório',
      icon: <Icon name="receipt" />,
      hidden: !perms.can('honoraries.access'),
    },
  ];
  const financialVisible = financialSectionList.filter((item) => !item.hidden);
  const financialOpen =
    tab === 'financial'
      ? (financialVisible.find((item) => item.key === sp.get('financialSection'))?.key ?? financialVisible[0]?.key)
      : null;
  const financialSections: TabSection[] = financialSectionList.map((item) => {
    const next = new URLSearchParams(sp);
    next.set('tab', 'financial');
    next.set('financialSection', item.key);
    return { ...item, to: `?${next}`, active: financialOpen === item.key };
  });

  return (
    <>
      <PublishQuickAddContext ctx={ctx} />
      {/* O cabeçalho único das páginas; a referência mede quando ele sai da tela (ações na barra das seções). */}
      <div>
        <PageHeader
          className="mb-4"
          title={m.title}
          badges={
            <>
              <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {m.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
              </Badge>
              {m.isImportant && <Badge tone="danger">Importante</Badge>}
            </>
          }
          subtitle={
            <>
              {/* Identificação na ordem da capa dos tribunais: número, tribunal, classe (ação) e ficha. */}
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {m.cnjFormatted && (
                  // No toque, os ícones (cópia com 12 px, link com 16 px) ganham área de clique invisível e se afastam para não se sobrepor.
                  <span className="inline-flex items-center gap-1 pointer-coarse:gap-3">
                    <span className="tabular-nums">{m.cnjFormatted}</span>
                    <CopyButton
                      iconOnly
                      icon="copy"
                      text={m.cnjFormatted}
                      label="Copiar número CNJ"
                      message="Número CNJ copiado."
                    />
                    {m.tribunalUrl && (
                      <a
                        href={m.tribunalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Abrir no tribunal (nova aba)"
                        title="Abrir no tribunal"
                        className="relative inline-flex size-4 items-center justify-center text-muted-foreground hover:text-foreground pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5"
                      >
                        <Icon name="external-link" size="xs" />
                      </a>
                    )}
                  </span>
                )}
                {m.court && <span>{m.court.code}</span>}
                {!isCase && <MonitorIcon monitored={m.isMonitored} status={m.monitorStatus} />}
                {m.actionType && <span>{m.actionType}</span>}
                <span>Ficha {m.recordNumber}</span>
              </span>
              <span className="mt-1 flex">
                <TagPicker part="chips" entity="MATTER" id={m.id} tags={m.tags} />
              </span>
            </>
          }
          actions={
            <>
              {/* As ações do cabeçalho são botões só de ícone, no mesmo desenho do "Mais ações"; o Adicionar vem
                  primeiro e mantém o azul, por ser a ação principal da página. */}
              {!perms.readOnly && (
                <Dropdown
                  align="end"
                  trigger={(p) => (
                    <IconButton variant="default" label="Adicionar ao processo" {...p}>
                      <Icon name="plus" />
                    </IconButton>
                  )}
                  items={plus}
                />
              )}
              <FollowButton entity="MATTER" id={m.id} />
              <TagPicker part="button" entity="MATTER" id={m.id} tags={m.tags} />
              {!perms.readOnly && (
                <IconButton label="Gerar documento" onClick={() => add('DOCUMENT_STANDARD')}>
                  <Icon name="file-edit" />
                </IconButton>
              )}
              <RowMenu label="Mais ações" items={menu} triggerRef={moreActions} />
            </>
          }
        />
        {historyOpen && <FieldHistoryModal entity="MATTER" id={m.id} onClose={() => setHistoryOpen(false)} />}
      </div>
      <div className="mb-5 min-w-0 bg-background py-2">
        <div className="md:hidden">
          <Select
            aria-label="Área do processo"
            value={tab}
            onChange={(e) => navigateTab(e.target.value)}
            options={SECTIONS.map((section) => ({
              value: section.key,
              label: count(section.key) ? `${section.label} (${count(section.key)})` : section.label,
            }))}
          />
        </div>
        <div className="hidden min-w-0 items-stretch md:flex">
          <div className="min-w-0 flex-1">
            <Tabs
              ariaLabel="Seções do processo"
              // O contador das abas é o mesmo do design system: visual, com o nome da aba só no rótulo.
              items={SECTIONS.map((section) => ({
                key: section.key,
                label: section.label,
                icon: <Icon name={section.icon} />,
                count: counts[section.key] || undefined,
                sectionMenu: section.key === 'financial' ? financialSections : undefined,
              }))}
              value={tab}
              renderLink={(item, props, content) => {
                const next = new URLSearchParams(sp);
                next.set('tab', item.key);
                return (
                  <Link to={`?${next}`} {...props}>
                    {content}
                  </Link>
                );
              }}
            />
          </div>
        </div>
      </div>
      {ov.isError && (
        <div className="mb-4">
          <ErrorCard error={ov.error} onRetry={() => ov.refetch()} />
        </div>
      )}
      <Suspense fallback={<Skeleton count={3} height={80} />}>
        <div key={m.id} className="min-w-0">
          <h2 className="sr-only">{SECTIONS.find((section) => section.key === tab)?.label}</h2>
          {tab === 'events' && (
            <MatterEvents
              matter={m}
              onCreateActivity={(movement, kind) => add(kind, { movementId: movement.id })}
              onChanged={refresh}
            />
          )}
          {tab === 'activities' && <MatterActivitiesTab matterId={m.id} />}
          {tab === 'publications' && (
            <MatterEvents
              matter={m}
              kind="publications"
              onCreateActivity={(movement, kind) => add(kind, { movementId: movement.id })}
              onChanged={refresh}
            />
          )}
          {tab === 'documents' && <MatterDocumentsTab matterId={m.id} onAdd={add} canAdd={!perms.readOnly} />}
          {tab === 'financial' && <MatterFinancialTab data={data} onEdit={beginEdit} onAdd={add} />}
          {tab === 'messages' && (
            <MessagesTab
              matterId={m.id}
              // Clientes primeiro: são os destinatários de quase todas as mensagens do processo.
              contacts={[...m.parties]
                .sort(
                  (a, b) =>
                    Number(b.isMainClient) - Number(a.isMainClient) ||
                    Number(b.isClient) - Number(a.isClient),
                )
                .filter((p, i, all) => all.findIndex((x) => x.contactId === p.contactId) === i)
                .map((p) => ({ id: p.contactId, name: p.contactName }))}
            />
          )}
          {tab === 'comments' && <CommentsPanel entity="MATTER" id={m.id} />}
          {tab === 'data' && (
            <MatterOverview data={data} onEdit={beginEdit} onAdd={add} onNavigate={navigateTab} />
          )}
        </div>
      </Suspense>
      <Suspense fallback={null}>
        {editSession && (
          <MatterEditDrawer session={editSession} onClose={() => setEditSession(null)} onSaved={saved} />
        )}
      </Suspense>

      <Modal
        open={!!attachMode}
        onClose={() => setAttachMode(null)}
        title={attachMode === 'child' ? 'Apensar outro processo a este' : 'Apensar este processo a outro'}
        smallTitle
        footer={
          <ModalActions
            onCancel={() => setAttachMode(null)}
            confirmLabel="Apensar"
            onConfirm={async () => {
              if (!attachTarget) return;
              const ok = await act(
                () =>
                  attachMode === 'child'
                    ? api.post(`/matters/${m.id}/attach`, { childId: attachTarget.id })
                    : api.post(`/matters/${m.id}/attach-to`, { parentId: attachTarget.id }),
                'Apenso registrado.',
                'Registrando apenso…',
              );
              if (ok) setAttachMode(null);
            }}
            disabled={!attachTarget}
          />
        }
      >
        <Field label={attachMode === 'child' ? 'Processo a ser apensado' : 'Processo principal'} required>
          <Autocomplete
            aria-label="Processo"
            placeholder="Digite o título ou número do processo"
            value={attachTarget}
            onChange={setAttachTarget}
            load={async (q) =>
              (await api.get<AcOption[]>('/suggest', { type: 'matter', q, limit: 10 })).filter(
                (o) => o.id !== m.id,
              )
            }
          />
        </Field>
      </Modal>

      <Modal
        open={instOpen}
        onClose={() => setInstOpen(false)}
        title="Alterar instância atual"
        smallTitle
        size="medium"
        footer={
          <ModalActions
            onCancel={() => setInstOpen(false)}
            confirmLabel="Salvar"
            onConfirm={async () => {
              if (
                await act(
                  () => api.patch(`/matters/${m.id}/current-instance`, { instance: newInst }),
                  'Instância atual alterada.',
                  'Alterando instância atual…',
                )
              )
                setInstOpen(false);
            }}
          />
        }
      >
        <Field label="Instância" required htmlFor="cur-inst">
          <Select
            id="cur-inst"
            value={newInst}
            onChange={(e) => setNewInst(e.target.value)}
            options={INSTANCES.map((i) => ({ value: i, label: INSTANCE_LABEL[i] }))}
          />
        </Field>
      </Modal>
    </>
  );
}
