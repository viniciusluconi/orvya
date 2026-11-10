import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  Field,
  Icon,
  Modal,
  PageHeader,
  Spinner,
  Table,
  Textarea,
  TextInput,
  useConfirm,
  useToast, COLUMN_WIDTH } from '@orvya/ui';
import {
  SIGNATURE_ENVELOPE_STATUS_LABELS,
  SIGNATURE_SIGNER_STATUS_LABELS,
  SIGNATURE_SEAL_STATUS_LABELS,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '@/components/ErrorCard';
import type { Envelope, Signer } from './types';

/** Texto em andamento e de conclusão de cada ação do envelope. */
const actionText = (kind: string): [string, string] =>
  kind === 'send' ? ['Enviando envelope para assinatura…', 'Envelope enviado para assinatura.']
  : kind === 'cancel' ? ['Cancelando envelope…', 'Envelope cancelado.']
  : kind === 'retry' ? ['Solicitando a geração do selo…', 'Geração do selo solicitada.']
  : kind.endsWith('/resend') ? ['Reenviando convite…', 'Convite reenviado.']
  : ['Atualizando envelope…', 'Envelope atualizado.'];

export default function EnvelopePage() {
  const { id } = useParams(),
    navigate = useNavigate(),
    toast = useToast(),
    qc = useQueryClient(),
    perms = usePerms(),
    confirm = useConfirm();
  const [cancel, setCancel] = useState(false),
    [reason, setReason] = useState(''),
    [share, setShare] = useState<{ link: string; shareText: string; signerName: string } | null>(null);
  const q = useQuery({
    queryKey: ['signatures', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Envelope>(`/signatures/${id}`, undefined, { signal }),
    refetchInterval: (query) => (query.state.data?.sealStatus === 'PENDING' ? 5000 : false),
  });
  const action = useMutation({
    mutationFn: ({ kind, body }: { kind: string; body?: unknown }) =>
      api.post(`/signatures/${id}/${kind}`, body),
    onMutate: ({ kind }) => toast.loading(actionText(kind)[0]),
    onSuccess: (_r, { kind }, toastId) => {
      qc.invalidateQueries({ queryKey: ['signatures'] });
      setCancel(false);
      toast.success(actionText(kind)[1], { id: toastId });
    },
    onError: (err, _v, toastId) => toast.error(errorMessage(err), { id: toastId }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/signatures/${id}`),
    onMutate: () => toast.loading('Excluindo envelope…'),
    onSuccess: (_r, _v, toastId) => {
      qc.invalidateQueries({ queryKey: ['signatures'] });
      toast.success('Envelope excluído.', { id: toastId });
      navigate('/app/assinaturas');
    },
    onError: (err, _v, toastId) => toast.error(errorMessage(err), { id: toastId }),
  });
  const link = useMutation({
    mutationFn: (signer: Signer) =>
      api.post<{ link: string; shareText: string }>(`/signatures/${id}/signers/${signer.id}/link`),
    onMutate: () => toast.loading('Gerando o link de assinatura…'),
    // O link aparece no modal: o aviso só acompanha a busca.
    onSuccess: (result, signer, toastId) => { toast.dismiss(toastId); setShare({ ...result, signerName: signer.name }); },
    onError: (err, _v, toastId) => toast.error(errorMessage(err), { id: toastId }),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  if (!e) return null;
  const manage = e.canManage && !perms.readOnly;
  const several = e.documents.length > 1;
  const download = (kind: 'FINAL' | 'REPORT', position = 0) =>
    toast.promise(api.download(`/signatures/${id}/files/${kind}`, kind === 'FINAL' ? { position } : undefined), {
      loading: kind === 'FINAL' ? 'Baixando o PDF assinado…' : 'Baixando o relatório…',
      success: kind === 'FINAL' ? 'PDF assinado baixado.' : 'Relatório baixado.',
    }).catch(() => undefined);
  return (
    <>
      <PageHeader
        title={e.title}
        actions={
          <Button variant="outline" onClick={() => navigate('/app/assinaturas')}>
            Voltar aos envelopes
          </Button>
        }
      />
      <div className="stack">
        <Card title={SIGNATURE_ENVELOPE_STATUS_LABELS[e.status]}>
          <div className="stack">
            {e.message && <p>{e.message}</p>}
            <p>
              {e.sequential ? 'Assinatura em ordem de grupos' : 'Todos podem assinar ao mesmo tempo'}
              {e.expiresAt
                ? ` · Prazo: ${dateTime(e.expiresAt)}`
                : ` · Prazo após envio: ${e.expiresInDays} dias`}
            </p>
            <div className="row">
              <Button
                variant="outline"
                icon={<Icon name="description" />}
                onClick={() =>
                  toast.promise(api.openPdf(`/signatures/${id}/pdf`), {
                    loading: 'Abrindo documento…',
                    success: (r) => (r.status === 'opened' ? 'Documento aberto em uma nova aba.' : 'Documento baixado.'),
                  }).catch(() => undefined)
                }
              >
                Ler documento
              </Button>
              {manage && e.status === 'DRAFT' && (
                <>
                  <Button variant="outline" onClick={() => navigate(`/app/assinaturas/${id}/editar`)}>
                    Editar dados e signatários
                  </Button>
                  <Button
                    loading={action.isPending}
                    icon={<Icon name="send" />}
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Enviar para assinatura?',
                          message:
                            'Confira o documento e os participantes. Depois do envio, o conteúdo fica fixo.',
                          confirmLabel: 'Enviar envelope',
                        })
                      )
                        action.mutate({ kind: 'send' }, { onSuccess: () => navigate(`/app/assinaturas/${id}/enviado`) });
                    }}
                  >
                    Enviar para assinatura
                  </Button>
                </>
              )}
              {manage && e.status === 'IN_PROGRESS' && (
                <Button variant="outline" onClick={() => setCancel(true)}>
                  Cancelar envelope
                </Button>
              )}
              {manage && e.status !== 'IN_PROGRESS' && (
                <Button
                  variant="link"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Excluir envelope?',
                        message:
                          e.status === 'DRAFT'
                            ? 'O rascunho será excluído.'
                            : 'O envelope sairá da lista. A via assinada e sua verificação serão preservadas.',
                        confirmLabel: 'Excluir',
                      })
                    )
                      remove.mutate();
                  }} className="text-left whitespace-normal"
                >
                  Excluir envelope
                </Button>
              )}
            </div>
            {e.cancelReason && <Banner>Cancelado: {e.cancelReason}</Banner>}
            {e.refusedReason && <Banner tone="warning">Recusa: {e.refusedReason}</Banner>}
          </div>
        </Card>
        {e.sealStatus && (
          <Card title={SIGNATURE_SEAL_STATUS_LABELS[e.sealStatus]}>
            <div className="stack">
              {e.sealInfo?.isTest && (
                <Banner tone="warning" title="Certificado de teste">
                  Este selo é destinado ao ambiente de desenvolvimento.
                </Banner>
              )}
              {e.lastError && <Banner tone="danger">{e.lastError}</Banner>}
              <div className="row">
                {e.sealStatus === 'READY' && (
                  <>
                    {!several && (
                      <Button onClick={() => download('FINAL')} icon={<Icon name="download" />}>
                        Baixar PDF assinado
                      </Button>
                    )}
                    {e.canManage && (
                      <Button variant="outline" onClick={() => download('REPORT')}>
                        Baixar relatório
                      </Button>
                    )}
                    {!several && <Link to={`/verificar?code=${e.publicCode}`}>Verificar documento</Link>}
                  </>
                )}
                {manage && e.sealStatus === 'FAILED' && (
                  <Button loading={action.isPending} onClick={() => action.mutate({ kind: 'retry' })}>
                    Tentar gerar o selo novamente
                  </Button>
                )}
              </div>
            </div>
          </Card>
        )}
        {several && (
          <Card title="Documentos">
            <ol className="m-0 flex list-none flex-col divide-y divide-border p-0">
              {e.documents.map((d) => (
                <li key={d.position} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm [overflow-wrap:anywhere]">{d.title}</span>
                    <span className="muted text-xs">{d.pages} {d.pages === 1 ? 'página' : 'páginas'}</span>
                  </span>
                  {e.sealStatus === 'READY' && (
                    <>
                      <Button variant="outline" size="sm" icon={<Icon name="download" />} onClick={() => download('FINAL', d.position)}>
                        Baixar PDF assinado
                      </Button>
                      <Link to={`/verificar?code=${d.publicCode}`}>Verificar</Link>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        )}
        <Card title="Signatários">
          <Table<Signer>
            caption="Participantes do envelope"
            rows={e.signers}
            rowKey={(s) => s.id}
            columns={[
              {
                key: 'name',
                header: 'Nome',
                render: (s) => (
                  <>
                    {s.name}
                    {s.email && <div className="muted">{s.email}</div>}
                  </>
                ),
              },
              { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (s) => SIGNATURE_SIGNER_STATUS_LABELS[s.status] },
              {
                key: 'signedAt',
                header: 'Assinou em', width: COLUMN_WIDTH.date,
                render: (s) => (s.signedAt ? dateTime(s.signedAt) : '—'),
              },
              { key: 'group', header: 'Grupo', width: COLUMN_WIDTH.short, render: (s) => (e.sequential ? s.group : 'Todos') },
              {
                key: 'actions',
                header: 'Ações', width: COLUMN_WIDTH.short,
                render: (s) =>
                  manage && e.status === 'IN_PROGRESS' && ['INVITED', 'VIEWED'].includes(s.status) ? (
                    <div className="row">
                      {s.delivery === 'LINK' && (
                        <Button variant="link" loading={link.isPending && link.variables?.id === s.id} disabled={link.isPending} aria-label={`Compartilhar link de ${s.name}`} onClick={() => link.mutate(s)} className="text-left whitespace-normal">
                          Compartilhar link
                        </Button>
                      )}
                      {s.delivery === 'EMAIL' && (
                        <Button
                          variant="link"
                          disabled={action.isPending}
                          aria-label={`Reenviar convite para ${s.name}`}
                          onClick={() => action.mutate({ kind: `signers/${s.id}/resend` })} className="text-left whitespace-normal"
                        >
                          Reenviar convite
                        </Button>
                      )}
                    </div>
                  ) : null,
              },
            ]}
          />
        </Card>
        <Card title="Trilha de evidências">
          {e.chainIntact === false && (
            <Banner tone="danger">A trilha apresenta uma divergência de integridade.</Banner>
          )}
          {e.chainIntact && <p className="muted">Os registros encadeados por SHA-256 conferem.</p>}
          {e.evidences?.map((event) => (
            <p key={event.id}>
              {dateTime(event.occurredAt)} · {event.text}
            </p>
          ))}
          {e.artifacts.map((a) => (
            <p key={`${a.kind}-${a.position}`} className="text-xs [overflow-wrap:anywhere]">
              {a.kind}{several && ['ORIGINAL', 'PREPARED', 'FINAL'].includes(a.kind) ? ` ${a.position + 1}` : ''} · SHA-256: {a.sha256}
            </p>
          ))}
        </Card>
      </div>
      {cancel && (
        <Modal
          open
          title="Cancelar envelope"
          onClose={() => setCancel(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setCancel(false)}>
                Voltar
              </Button>
              <Button
                variant="destructive"
                loading={action.isPending}
                disabled={reason.trim().length < 3}
                onClick={() => action.mutate({ kind: 'cancel', body: { reason } })}
              >
                Cancelar envelope
              </Button>
            </>
          }
        >
          <Field label="Motivo" required>
            <Textarea value={reason} maxLength={500} onChange={(ev) => setReason(ev.target.value)} />
          </Field>
        </Modal>
      )}
      {share && (
        <Modal
          open
          title={`Compartilhar link de ${share.signerName}`}
          onClose={() => setShare(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => copyText(share.link, toast)}>
                Copiar link
              </Button>
              <Button onClick={() => copyText(share.shareText, toast)}>Copiar convite</Button>
            </>
          }
        >
          <div className="stack">
            <Field label={`Link de ${share.signerName}`}>
              <TextInput readOnly value={share.link} onFocus={(ev) => ev.target.select()} />
            </Field>
            <Textarea aria-label="Mensagem de convite" readOnly value={share.shareText} rows={4} />
          </div>
        </Modal>
      )}
    </>
  );
}
