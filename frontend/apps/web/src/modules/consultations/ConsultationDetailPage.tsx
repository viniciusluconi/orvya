import { useRecordSelection } from '@/components/BulkTable';
import { FieldHistoryModal } from '@/modules/history/FieldHistory';
import { Checkbox } from '@orvya/ui';
import { TagPicker } from '../tags/TagPicker';
import { WaitingBadge } from './WaitingBadge';
import { WAITING_ON_LABEL } from './types';
import { ErrorCard } from '@/components/ErrorCard';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  IconButton,
  Badge,
  Button,
  Card,
  Dropdown,
  EmptyState,
  RowMenu,
  Illustration,
  PageHeader,
  RichTextEditor,
  RichTextView,
  PageLoading,
  useConfirm,
  useToast,
  type MenuItem,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useQuickAdd, type QuickAddKind } from '@/app/quickAdd';
import type { ConsultationDetail, ConsultationNote } from './types';
import { CommentsPanel } from '@/modules/comments/CommentsPanel';
import { FollowButton } from '@/modules/comments/FollowButton';
import {
  cardIcon,
  timeline,
  timelineActions,
  timelineBody,
  timelineDate,
  timelineItem,
  timelineMeta,
} from '@/modules/matters/styles';

/** Detalhe do atendimento: linha do tempo de registros, encerrar, transformar em processo, imprimir. */
export default function ConsultationDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const [note, setNote] = useState('');
  const [noteErr, setNoteErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; html: string; version?: string } | null>(null);
  const noteGuard = useEditorGuard(note, busy);
  const editGuard = useEditorGuard(editing, busy, !!editing);
  const flight = useSingleFlight();
  const q = useQuery({
    queryKey: ['consultations', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ConsultationDetail>(`/consultations/${id}`, undefined, { signal }),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });

  const selection = useRecordSelection({
    rows: q.data?.notes ?? [],
    rowKey: (row) => row.id,
    scope: id,
    onComplete: () => qc.invalidateQueries({ queryKey: ['consultations'] }),
    actions: perms.readOnly
      ? []
      : [
          {
            label: 'Excluir registros',
            one: 'Excluir registro',
            danger: true,
            concurrency: 1,
            when: (row) => row.permissions.canDelete && (q.data?.notes.length ?? 0) > 1,
            confirmation:
              'Os registros selecionados serão excluídos. O atendimento precisa manter ao menos um registro; o último será preservado.',
            run: (row) => api.del(`/consultations/${id}/notes/${row.id}`),
          },
        ],
  });
  if (q.isLoading) return <PageLoading />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data)
    return (
      <EmptyState
        illustration="not-found"
        title="Atendimento não encontrado"
        description="Ele pode ter sido excluído."
        action={<Button onClick={() => navigate('/app/consultations')}>Voltar para atendimentos</Button>}
      />
    );
  const c = q.data;
  const set = (d: ConsultationDetail) => {
    qc.setQueryData(['consultations', id], d);
    qc.invalidateQueries({ queryKey: ['consultations'], exact: false, refetchType: 'none' });
  };
  const act = (
    fn: () => Promise<ConsultationDetail | void>,
    ok: string,
    loading: string,
    onConflict?: () => Promise<void>,
  ) =>
    flight(async () => {
      setBusy(true);
      const toastId = toast.loading(loading);
      try {
        const r = await fn();
        if (r) set(r);
        toast.success(ok, { id: toastId });
        return true;
      } catch (e) {
        toast.error(errorMessage(e), { id: toastId });
        if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') await onConflict?.();
        return false;
      } finally {
        setBusy(false);
      }
    });

  const addNote = async () => {
    if (!note.replace(/<[^>]+>/g, '').trim()) {
      setNoteErr(true);
      return toast.error('Revise os campos indicados');
    }
    if (
      await act(
        () => api.post<ConsultationDetail>(`/consultations/${id}/notes`, { contentHtml: note }),
        'Registro adicionado.',
        'Adicionando registro…',
      )
    ) {
      noteGuard.commit();
      noteGuard.hydrate();
      setNote('');
      setNoteErr(false);
    }
  };

  /** O registro aberto mudou no servidor: quem edita escolhe entre a versão atual e o que digitou. */
  const reloadNote = async (noteId: string) => {
    const reload = await confirm({
      title: 'Registro alterado por outra pessoa',
      message:
        'Alguém salvou este registro enquanto você editava. Carregar a versão atual descarta o que você digitou aqui.',
      confirmLabel: 'Carregar a versão atual',
      cancelLabel: 'Continuar editando',
    });
    if (!reload) return;
    // Direto na API: a falha da consulta trocaria a tela inteira pelo cartão de erro e levaria junto o texto digitado.
    let fresh: ConsultationDetail;
    try {
      fresh = await api.get<ConsultationDetail>(`/consultations/${id}`);
    } catch (e) {
      toast.error(errorMessage(e));
      return;
    }
    set(fresh);
    const row = fresh.notes.find((n) => n.id === noteId);
    editGuard.hydrate();
    setEditing(row ? { id: row.id, html: row.contentHtml, version: row.version } : null);
  };

  const removeNote = async (n: ConsultationNote) => {
    if (
      await confirm({
        title: 'Excluir registro?',
        message: 'Esta ação não poderá ser desfeita.',
        confirmLabel: 'Excluir',
        danger: true,
      })
    )
      await act(
        () => api.del<ConsultationDetail>(`/consultations/${id}/notes/${n.id}`),
        'Registro excluído.',
        'Excluindo registro…',
      );
  };

  const remove = async () => {
    if (
      !(await confirm({
        title: 'Excluir atendimento?',
        message: `O atendimento "${c.subject}" e os registros dele vão para a lixeira, onde ficam por 30 dias.`,
        confirmLabel: 'Excluir',
        danger: true,
      }))
    )
      return;
    const toastId = toast.loading('Excluindo atendimento…');
    try {
      await api.del(`/consultations/${id}`);
      qc.invalidateQueries({ queryKey: ['consultations'] });
      toast.success('O atendimento foi excluído.', { id: toastId });
      navigate('/app/consultations');
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };

  const ctx = {
    consultationId: c.id,
    consultationLabel: c.subject,
    matterId: c.matter?.id,
    matterLabel: c.matter?.title,
    contactId: c.clients[0]?.id,
    contactLabel: c.clients[0]?.name,
    onSaved: () => qc.invalidateQueries({ queryKey: ['consultations', id] }),
  };
  const add = (k: QuickAddKind) => quickAdd(k, ctx);
  const menu: MenuItem[] = [
    {
      label: 'Editar',
      onClick: () => quickAdd('CONSULTATION', { ...ctx, editId: c.id }),
      hidden: !c.permissions.canEdit,
    },
    { label: 'Histórico de alterações', onClick: () => setHistoryOpen(true) },
    {
      label: c.status === 'ACTIVE' ? 'Encerrar' : 'Reabrir',
      onClick: () =>
        act(
          () =>
            api.post<ConsultationDetail>(
              `/consultations/${id}/${c.status === 'ACTIVE' ? 'close' : 'reopen'}`,
            ),
          c.status === 'ACTIVE' ? 'O atendimento foi encerrado.' : 'O atendimento foi reaberto.',
          c.status === 'ACTIVE' ? 'Encerrando atendimento…' : 'Reabrindo atendimento…',
        ),
      hidden: !c.permissions.canEdit,
    },
    {
      label: 'Transformar em processo',
      onClick: async () => {
        if (
          await confirm({
            title: 'Criar processo a partir do atendimento',
            message: `Os clientes e o vínculo com “${c.subject}” vão para o cadastro do processo; os registros ficam neste atendimento.`,
            confirmLabel: 'Revisar novo processo',
          })
        )
          navigate(`/app/matters/new?type=LAWSUIT&fromConsultation=${c.id}`);
      },
      hidden: !!c.matter || perms.readOnly,
    },
    { separator: true, hidden: !c.permissions.canDelete },
    { label: 'Excluir', danger: true, onClick: remove, hidden: !c.permissions.canDelete },
  ];
  const plus: MenuItem[] = [
    { label: 'Tarefa', onClick: () => add('TASK') },
    { label: 'Evento', onClick: () => add('EVENT') },
    { label: 'Prazo', onClick: () => add('DEADLINE'), hidden: !perms.canCreateActivity('DEADLINE') },
    { separator: true },
    { label: 'Documento', onClick: () => add('DOCUMENT_FILE') },
    { separator: true, hidden: !perms.can('honoraries.access') },
    { label: 'Honorário', onClick: () => add('HONORARY'), hidden: !perms.can('honoraries.access') },
  ];

  return (
    <>
      <PageHeader
        title={c.subject}
        badges={
          <>
            <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
              {c.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
            </Badge>
            <WaitingBadge waitingOn={c.status === 'ACTIVE' ? c.waitingOn : null} since={c.waitingSince} />
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Atendimento</span>
            <span>
              {c.clients.length > 1 ? 'Clientes' : 'Cliente'}:{' '}
              {c.clients.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ', '}
                  <Link to={`/app/contacts/${x.id}`}>{x.name}</Link>
                </span>
              ))}
            </span>
            {c.matter && (
              <span>
                Processo: <Link to={`/app/matters/${c.matter.id}`}>{c.matter.title}</Link>
              </span>
            )}
            <span>Responsável: {c.responsibleName ?? '—'}</span>
            {c.status === 'ACTIVE' && !perms.readOnly && (
              <Dropdown
                trigger={(p) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Icon name="user-clock" />}
                    iconRight={<Icon name="angle-down" />}
                    {...p}
                  >
                    {c.waitingOn ? WAITING_ON_LABEL[c.waitingOn] : 'De quem é a vez'}
                  </Button>
                )}
                items={(
                  [
                    ['CLIENT', WAITING_ON_LABEL.CLIENT],
                    ['OFFICE', WAITING_ON_LABEL.OFFICE],
                    [null, 'Sem espera'],
                  ] as const
                ).map(([value, label]) => ({
                  label,
                  disabled: (c.waitingOn ?? null) === value || busy,
                  onClick: () =>
                    act(
                      () => api.put<ConsultationDetail>(`/consultations/${id}/waiting`, { waitingOn: value }),
                      value ? `Marcado como “${label}”.` : 'Espera retirada.',
                      'Salvando…',
                    ),
                }))}
              />
            )}
            <TagPicker part="chips" entity="CONSULTATION" id={c.id} tags={c.tags} />
          </span>
        }
        actions={
          <>
            <Dropdown
              align="end"
              // As ações do cabeçalho são botões só de ícone, no mesmo desenho do "Mais ações"; o Adicionar vem
              // primeiro e mantém o azul, por ser a ação principal da página.
              trigger={(p) => (
                <IconButton variant="default" label="Adicionar ao atendimento" {...p}>
                  <Icon name="plus" />
                </IconButton>
              )}
              items={plus}
            />
            <FollowButton entity="CONSULTATION" id={c.id} />
            <TagPicker part="button" entity="CONSULTATION" id={c.id} tags={c.tags} />
            <RowMenu label="Mais ações" items={menu} />
          </>
        }
      />
      {historyOpen && (
        <FieldHistoryModal entity="CONSULTATION" id={c.id} onClose={() => setHistoryOpen(false)} />
      )}

      <Card
        title="Registros do atendimento"
        icon={
          <span className={cardIcon}>
            <Illustration name="consultations" size={28} />
          </span>
        }
      >
        {!perms.readOnly && (
          <div className="stack-sm" style={{ marginBottom: 'var(--space-5)' }}>
            <RichTextEditor
              value={note}
              onChange={(v) => {
                setNote(v);
                if (noteErr) setNoteErr(false);
              }}
              invalid={noteErr}
              ariaLabel="Novo registro"
              placeholder="Registre a conversa ou reunião com o cliente"
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button loading={busy} onClick={addNote}>
                Adicionar registro
              </Button>
            </div>
          </div>
        )}
        {!perms.readOnly && (
          <>
            {selection.bar}
            <div className="mb-3">{selection.pageCheckbox}</div>
          </>
        )}
        <div className={timeline}>
          {c.notes.map((n) => {
            const [d, t] = dateTime(n.occurredAt).replace(',', '').split(' ');
            return (
              <div
                key={n.id}
                className={timelineItem}
                {...(perms.readOnly ? undefined : selection.rowProps(n))}
              >
                <div className={timelineDate}>
                  {!perms.readOnly && (
                    <Checkbox
                      aria-label={`Selecionar registro de ${dateTime(n.occurredAt)}`}
                      checked={selection.selected.includes(n.id)}
                      disabled={selection.busy || !n.permissions.canDelete || c.notes.length <= 1}
                      onCheckedChange={(checked) => selection.toggle(n, checked === true)}
                    />
                  )}
                  <strong>{d}</strong>
                  <span>{t}</span>
                </div>
                <div className={timelineBody}>
                  {editing?.id === n.id ? (
                    <div className="stack-sm">
                      <RichTextEditor
                        value={editing.html}
                        onChange={(v) => setEditing({ ...editing, html: v })}
                        ariaLabel="Editar registro"
                      />
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <Button
                          variant="link"
                          size="sm"
                          disabled={busy}
                          onClick={() => void editGuard.close(() => setEditing(null))}
                        >
                          Cancelar
                        </Button>
                        <Button
                          size="sm"
                          loading={busy}
                          onClick={async () => {
                            if (
                              await act(
                                () =>
                                  api.put<ConsultationDetail>(
                                    `/consultations/${id}/notes/${n.id}`,
                                    { contentHtml: editing.html },
                                    editing.version ? { 'If-Match': editing.version } : undefined,
                                  ),
                                'Registro atualizado.',
                                'Salvando registro…',
                                () => reloadNote(n.id),
                              )
                            ) {
                              editGuard.commit();
                              setEditing(null);
                            }
                          }}
                        >
                          Salvar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <RichTextView html={n.contentHtml} />
                  )}
                  <div className={timelineMeta}>{n.authorName ? `Por ${n.authorName}` : ''}</div>
                </div>
                <div className={timelineActions}>
                  {n.permissions.canEdit && editing?.id !== n.id && (
                    <IconButton
                      label="Editar registro"
                      variant="ghost"
                      disabled={busy || perms.readOnly}
                      onClick={() =>
                        void editGuard.close(() => {
                          editGuard.hydrate();
                          setEditing({ id: n.id, html: n.contentHtml, version: n.version });
                        })
                      }
                      size="icon-sm"
                    >
                      <Icon name="edit" />
                    </IconButton>
                  )}
                  {n.permissions.canDelete && c.notes.length > 1 && (
                    <IconButton
                      label="Excluir registro"
                      variant="ghost"
                      disabled={busy || perms.readOnly}
                      onClick={() => removeNote(n)}
                      size="icon-sm"
                    >
                      <Icon name="trash-alt" />
                    </IconButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
      {/* Âncora dos avisos de comentário (/app/consultations/:id#comentarios). */}
      <div id="comentarios" className="mt-5">
        <Card
          title="Comentários da equipe"
          icon={
            <span className={cardIcon}>
              <Icon name="comments" />
            </span>
          }
        >
          <CommentsPanel entity="CONSULTATION" id={c.id} />
        </Card>
      </div>
    </>
  );
}
