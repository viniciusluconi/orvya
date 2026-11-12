import { useMatterSectionScroll } from './useMatterSectionScroll';
import { MonitorIcon } from './components';
import { Badge, Tabs, Skeleton } from '@orvya/ui';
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
  IconButton,
  Autocomplete,
  Button,
  Dropdown,
  EmptyState,
  Field,
  Modal,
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
import type { MatterDetail, Overview } from './types';

import { AddActionButton, AddButton } from '@/components/AddButton';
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
const MatterFinancialTab = lazy(() =>
  import('./MatterFinancialTab').then((m) => ({ default: m.MatterFinancialTab })),
);

/** Endereços antigos das abas: abrem a página do processo já na seção correspondente. */
const SECTIONS = [
  { key: 'data', label: 'Visão geral' },
  { key: 'events', label: 'Andamentos' },
  { key: 'activities', label: 'Atividades' },
  { key: 'documents', label: 'Documentos' },
  { key: 'financial', label: 'Financeiro' },
];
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
  'Esta operação irá excluir o processo, prazos e audiências vinculados e todas informações relacionadas. Os participantes das atividades do Orvya serão notificados sobre a exclusão. Contatos e atendimentos serão mantidos, documentos e processos apensados a este processo serão desvinculados. Ao fazer esta operação ela não poderá ser desfeita. Confirma a operação?';

/** Detalhe do processo (doc 01 §3.8, screenshots 21–23). */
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
  const [newInst, setNewInst] = useState('FIRST');
  const [editSession, setEditSession] = useState<MatterEditSession | null>(null);
  const editTrigger = useRef<HTMLElement | null>(null);
  const moreActions = useRef<HTMLButtonElement | null>(null);

  const headerRef = useRef<HTMLDivElement | null>(null);
  const sectionBar = useRef<HTMLDivElement | null>(null);
  const [headerHidden, setHeaderHidden] = useState(false);

  const ov = useQuery({
    queryKey: ['matters', id, 'overview'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Overview>(`/matters/${id}/overview`, undefined, { signal }),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['matters'] });
  useMatterSectionScroll(id, tab, !!ov.data);

  // Quando o cabeçalho some sob a barra das abas, ela passa a mostrar o processo e o botão Adicionar.
  const loaded = !!ov.data;
  useEffect(() => {
    const node = headerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const top =
      (parseFloat(getComputedStyle(node).getPropertyValue('--shell-header-h')) || 0) +
      (sectionBar.current?.offsetHeight ?? 0);
    const observer = new IntersectionObserver(([entry]) => setHeaderHidden(!entry.isIntersecting), {
      rootMargin: `-${Math.round(top)}px 0px 0px 0px`,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [id, loaded]);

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
  const ctx = {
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
      message: `${m.cnjNumber ? `CNJ ${m.cnjNumber}. ` : ''}${DELETE_MATTER_MESSAGE}`,
      warning: 'Não é possível excluir processos com lançamentos financeiros vinculados.',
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
      message: 'O Orvya passará a buscar automaticamente os andamentos deste processo. O mesmo número CNJ compartilha uma vaga no escritório; números diferentes precisam de outra vaga.',
      confirmLabel: 'Vincular',
    });
    if (ok) {
      const toastId = toast.loading('Vinculando processo ao tribunal…');
      try {
        const result = await api.post<MatterDetail>(`/matters/${m.id}/monitor`);
        if (result.monitorStatus === 'SUSPENDED') toast.warning('O monitoramento está suspenso pela cota e será retomado quando houver vaga.', { id: toastId });
        else if (result.monitorStatus === 'FAILED') {
          toast.warning('Processo não localizado no tribunal. O vínculo foi registrado com falha de conexão.', { id: toastId });
        } else toast.success('Monitoramento ativado. A primeira coleta ocorrerá em segundo plano.', { id: toastId });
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
      await act(() => api.del(`/matters/${m.id}/monitor`), 'Acompanhamento automático interrompido.', 'Desvinculando processo do tribunal…');
      await refreshMe();
    }
  };
  const changeStatus = async () => {
    const closing = m.status === 'ACTIVE';
    if (
      closing &&
      !(await confirm({
        title: `Encerrar “${m.title}”?`,
        message:
          'O processo será marcado como encerrado. As atividades abertas, incluindo prazos e audiências, continuam pendentes. Honorários com alerta de êxito serão sinalizados aos responsáveis.',
        confirmLabel: 'Encerrar processo',
      }))
    )
      return;
    await act(
      () => api.post(`/matters/${m.id}/${closing ? 'close' : 'reopen'}`),
      closing ? 'O processo foi encerrado.' : 'O processo foi ativado.',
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
    {
      label: m.status === 'ACTIVE' ? 'Encerrar' : 'Ativar',
      onClick: changeStatus,
      hidden: !m.permissions.canEdit || perms.readOnly,
    },
    { separator: true },
    {
      label: m.isMonitored ? 'Tentar vincular novamente' : 'Vincular ao tribunal',
      onClick: linkCourt,
      hidden: isCase || !m.permissions.canEdit || perms.readOnly || (m.isMonitored && m.monitorStatus !== 'FAILED'),
    },
    {
      label: 'Desvincular do tribunal',
      onClick: unlinkCourt,
      hidden: isCase || !m.permissions.canEdit || perms.readOnly || (!m.isMonitored && !m.instances.some(instance => instance.isMonitored)),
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
      onClick: () => act(() => api.del(`/matters/${m.id}/attach`), 'Processo desapensado.', 'Desapensando processo…'),
      hidden: !m.permissions.canEdit || perms.readOnly || !m.parentMatter,
    },
    { separator: true, hidden: !m.permissions.canDelete || perms.readOnly },
    { label: 'Excluir', danger: true, onClick: remove, hidden: !m.permissions.canDelete || perms.readOnly },
  ]);

  // Prazos e audiências primeiro: são o que mais se lança a partir de um processo.
  const agenda = (['DEADLINE', 'HEARING', 'TASK', 'EVENT'] as const).filter((t) => perms.canCreateActivity(t));
  const canChange = m.permissions.canEdit && !perms.readOnly;
  const plus: MenuItem[] = tidyMenu([
    { group: 'Agenda', hidden: !agenda.length },
    ...agenda.map((t) => ({ label: ACTIVITY_TYPE_LABEL[t], onClick: () => add(t) })),
    { separator: true },
    { group: 'Registros' },
    { label: 'Atendimento', onClick: () => add('CONSULTATION') },
    { separator: true },
    { group: 'Documentos' },
    { label: 'Documento', onClick: () => add('DOCUMENT_FILE') },
    { label: 'Link', onClick: () => add('DOCUMENT_LINK') },
    { separator: true, hidden: isCase || !canChange },
    { group: 'Processo', hidden: isCase || !canChange },
    { label: 'Recurso', onClick: () => add('APPEAL'), hidden: isCase || !canChange },
    { label: 'Desdobramento', onClick: () => add('INCIDENT'), hidden: isCase || !canChange },
  ]);
  const counts: Record<string, number> = {
    events: data.movements.total,
    activities: data.nextActivities.open,
    documents: data.documents.total,
  };
  const count = (key: string) => (counts[key] ? counts[key].toLocaleString('pt-BR') : null);

  return (
    <>
      <div ref={headerRef} className="mb-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          {/* Base de 20rem: no celular as ações descem para a linha de baixo em vez de espremer o título. */}
          <div className="min-w-0 flex-[1_1_20rem]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="m-0 font-heading text-xl font-semibold leading-snug [overflow-wrap:anywhere]">{m.title}</h1>
              <Badge tone={m.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {m.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
              </Badge>
              {m.isImportant && <Badge tone="danger">Importante</Badge>}
            </div>
            {/* Identificação na ordem da capa dos tribunais: número, tribunal, classe (ação) e ficha. */}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {m.cnjFormatted && (
                <span className="inline-flex items-center gap-1">
                  <span className="tabular-nums">{m.cnjFormatted}</span>
                  <IconButton
                    label="Copiar número CNJ"
                    className="size-4! p-0 [&_[data-symbol]]:size-4!"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(m.cnjFormatted!)
                        .then(() => toast.success('Número CNJ copiado.'))
                        .catch(() => toast.error('Não foi possível copiar o número.'));
                    }}
                  >
                    <Icon name="content_copy" />
                  </IconButton>
                  {m.tribunalUrl && (
                    <a
                      href={m.tribunalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Abrir no tribunal (nova aba)"
                      title="Abrir no tribunal"
                      className="inline-flex size-4 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      <Icon name="open_in_new" size="xs" />
                    </a>
                  )}
                </span>
              )}
              {m.court && <span>{m.court.code}</span>}
              {!isCase && <MonitorIcon monitored={m.isMonitored} status={m.monitorStatus} />}
              {m.actionType && <span>{m.actionType}</span>}
              <span>Ficha {m.recordNumber}</span>
            </div>
          </div>
          <div className="flex max-w-full flex-wrap gap-2">
            {!perms.readOnly && (
              <Button variant="outline" icon={<Icon name="edit_document" />} onClick={() => add('DOCUMENT_STANDARD')}>
                Gerar documento
              </Button>
            )}
            {!perms.readOnly && (
              <Dropdown
                align="end"
                trigger={(p) => (
                  <AddActionButton text="Adicionar" label="Adicionar ao processo" {...p} />
                )}
                items={plus}
              />
            )}
            <Dropdown
              align="end"
              trigger={(p) => (
                <IconButton
                  label="Mais ações"
                  variant="outline"
                  {...p}
                  ref={(el: HTMLButtonElement | null) => {
                    p.ref.current = el;
                    moreActions.current = el;
                  }}
                >
                  <Icon name="more_vert" />
                </IconButton>
              )}
              items={menu}
            />
          </div>
        </div>
        {mainClient && (
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div className="flex min-w-0 gap-1.5">
              <dt className="text-muted-foreground">Cliente:</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                <Link to={`/app/contacts/${mainClient.contactId}`}>{mainClient.contactName}</Link>
              </dd>
            </div>
          </dl>
        )}
      </div>
      <div ref={sectionBar} className="sticky top-[var(--shell-header-h)] z-10 mb-5 min-w-0 bg-background py-2">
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
              items={SECTIONS}
              value={tab}
              renderLink={(item, props) => {
                const next = new URLSearchParams(sp);
                next.set('tab', item.key);
                return (
                  <Link to={`?${next}`} {...props}>
                    {item.label}
                    {/* O total é visual: o nome da aba continua só o rótulo para leitores de tela e testes. */}
                    {count(item.key) && (
                      <span
                        aria-hidden
                        className="ml-1.5 rounded-full bg-muted px-1.5 py-px text-xs font-normal tabular-nums text-muted-foreground"
                      >
                        {count(item.key)}
                      </span>
                    )}
                  </Link>
                );
              }}
            />
          </div>
          {headerHidden && (
            <div className="flex shrink-0 items-center gap-3 border-b border-border pl-4 animate-in fade-in-0 duration-200">
              <span className="hidden max-w-[32ch] truncate text-sm text-muted-foreground xl:inline" title={m.title}>
                {m.cnjFormatted ?? m.title}
              </span>
              {!perms.readOnly && (
                <Dropdown
                  align="end"
                  trigger={(p) => (
                    <AddButton label="Adicionar ao processo" size="icon-sm" {...p} />
                  )}
                  items={plus}
                />
              )}
            </div>
          )}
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
              onAdd={() => add('MOVEMENT')}
              onCreateActivity={(movement, kind) => add(kind, { movementId: movement.id })}
              onChanged={refresh}
            />
          )}
          {tab === 'activities' && <MatterActivitiesTab matterId={m.id} onAdd={add} />}
          {tab === 'documents' && <MatterDocumentsTab matterId={m.id} onAdd={add} canAdd={!perms.readOnly} />}
          {tab === 'financial' && <MatterFinancialTab data={data} onEdit={beginEdit} onAdd={add} />}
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
        width={640}
        footer={
          <>
            <Button variant="outline" onClick={() => setAttachMode(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!attachTarget}
              onClick={async () => {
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
            >
              Apensar
            </Button>
          </>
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
        width={560}
        footer={
          <>
            <Button variant="outline" onClick={() => setInstOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={async () => {
                if (
                  await act(
                    () => api.patch(`/matters/${m.id}/current-instance`, { instance: newInst }),
                    'Instância atual alterada.',
                    'Alterando instância atual…',
                  )
                )
                  setInstOpen(false);
              }}
            >
              Salvar
            </Button>
          </>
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
