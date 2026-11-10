import { collectCursorResults, runBulkItems, runIdBatches } from '@/lib/bulkSelection';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Button,
  EmptyState,
  Field,
  Icon,
  BulkBar,
  Pagination,
  Modal,
  PageHeader,
  SearchField,
  Select,
  Table,
  Textarea,
  useConfirm,
  useToast, COLUMN_WIDTH } from '@orvya/ui';
import { SIGNATURE_ENVELOPE_STATUS_LABELS, SIGNATURE_SEAL_STATUS_LABELS } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { usePerms } from '@/lib/auth';
import { useDebounced } from '@/lib/useDebounced';
import { ErrorCard } from '@/components/ErrorCard';
import type { Envelope } from './types';

import { AddActionButton } from '@/components/AddButton';
type BatchAction = 'CANCEL' | 'DELETE' | 'SEND' | 'RESEND' | 'RETRY_SEAL';
/** Avisos únicos das ações em lote: do envio ao resultado agregado. */
const BATCH_TOAST = 'signatures-batch';
const DOWNLOAD_TOAST = 'signatures-download';
const envelopes = (n: number) => `${n} ${n === 1 ? 'envelope' : 'envelopes'}`;
/** Texto em andamento e resultado (singular, plural) de cada ação em lote. */
const BATCH_TEXT: Record<BatchAction, [(n: number) => string, string, string]> = {
  CANCEL: [(n) => `Cancelando ${envelopes(n)}`, 'cancelado', 'cancelados'],
  DELETE: [(n) => `Excluindo ${envelopes(n)}`, 'excluído', 'excluídos'],
  SEND: [(n) => `Enviando ${envelopes(n)} para assinatura`, 'enviado para assinatura', 'enviados para assinatura'],
  RESEND: [(n) => `Reenviando os convites de ${envelopes(n)}`, 'com convites reenviados', 'com convites reenviados'],
  RETRY_SEAL: [(n) => `Solicitando o selo de ${envelopes(n)}`, 'com selo solicitado', 'com selo solicitado'],
};

export default function SignaturesPage() {
  const navigate = useNavigate(),
    perms = usePerms();
  const [params] = useSearchParams();
  const [q, setQ] = useState(''),
    // A Área de trabalho abre a lista já filtrada (?status=IN_PROGRESS etc.).
    [status, setStatus] = useState(() => params.get('status') ?? '');
  const [selected, setSelected] = useState<string[]>([]),
    [cancel, setCancel] = useState(false),
    [reason, setReason] = useState('');
  const toast = useToast(),
    confirm = useConfirm(),
    qc = useQueryClient();
  useEffect(() => setSelected([]), [q, status, params.get('parados')]);
  const batch = useMutation({
    mutationFn: async (action: BatchAction) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      const scope = JSON.stringify([query, status, params.get('parados')]);
      const size = action === 'SEND' || action === 'RESEND' ? 20 : 200;
      const ids = [...selected];
      const result = await runIdBatches(ids, size, (batchIds) => api.post<{ succeeded: number; failed: { id: string; message: string }[] }>('/signatures/batch', { action, ids: batchIds, reason }),
        (done, all) => { if (done < all) toast.loading(`${BATCH_TEXT[action][0](all)}… ${done} de ${all}`, { id: BATCH_TOAST }); });
      return { scope, total: ids.length, succeeded: result.results.reduce((sum, r) => sum + r.succeeded, 0), failed: [...result.failed.map(id => ({ id, message: 'Não foi possível processar este envelope. Tente novamente.' })), ...result.results.flatMap(r => r.failed)] };
    },
    onMutate: (action) => toast.loading(`${BATCH_TEXT[action][0](selected.length)}…`, { id: BATCH_TOAST }),
    onSuccess: (r, action, id) => {
      if (r.scope === JSON.stringify([query, status, params.get('parados')])) setSelected(r.failed.map((item) => item.id));
      setCancel(false);
      qc.invalidateQueries({ queryKey: ['signatures'] });
      const [, one, many] = BATCH_TEXT[action];
      const ok = r.succeeded, failed = r.failed.length;
      if (!failed) toast.success(`${ok} ${ok === 1 ? `envelope ${one}` : `envelopes ${many}`}.`, { id });
      else if (ok) toast.warning(`${ok} de ${r.total} envelopes ${many}. ${failed} não ${failed === 1 ? 'pôde ser alterado' : 'puderam ser alterados'}.`, { id, description: 'Confira a situação e suas permissões. Os que falharam permanecem selecionados.' });
      else toast.error(failed === 1 ? 'O envelope não pôde ser alterado.' : `Nenhum dos ${failed} envelopes pôde ser alterado.`, { id, description: r.failed[0]?.message });
    },
    onError: (e, _a, id) => toast.error(errorMessage(e), { id }),
  });
  const query = useDebounced(q);
  const { query: list, rows, total, pagination } = usePagedQuery({
    queryKey: ['signatures', query, status, params.get('parados')],
    queryFn: (page, signal) =>
      api.get<{ items: Envelope[]; nextCursor: string | null; total: number }>('/signatures', {
        q: query,
        status,
        stalled: params.get('parados') === '1' ? '1' : undefined,
        ...page,
      }, { signal }),
  });
  const allResults = useAllResultsSelection({
    scope: [query, status, params.get('parados')], selected, onChange: setSelected,
    loadAll: (signal) => collectCursorResults((cursor) => api.get<{ items: Envelope[]; nextCursor: string | null }>('/signatures', { q: query, status, stalled: params.get('parados') === '1' ? '1' : undefined, limit: 25, cursor }, { signal }), signal),
  });
  const downloads = useMutation({
    mutationFn: (kind: 'DOCUMENT' | 'REPORT') => runBulkItems([...selected], async id => {
      const envelope = rows.find(row => row.id === id) ?? await api.get<Envelope>(`/signatures/${id}`);
      if (kind === 'REPORT' && !envelope.canManage) throw new ApiError(403, 'FORBIDDEN', 'O comprovante completo é restrito a quem administra o envelope.');
      if (kind === 'REPORT') return void await api.download(`/signatures/${id}/files/REPORT`);
      // Cada documento do envelope tem o seu arquivo.
      for (const { position } of envelope.documents)
        await api.download(`/signatures/${id}/files/${envelope.status === 'COMPLETED' ? 'FINAL' : 'PREPARED'}`, { position });
    }, (done, all) => { if (done < all) toast.loading(`Baixando ${kind === 'REPORT' ? 'comprovantes' : 'documentos'}… ${done} de ${all}`, { id: DOWNLOAD_TOAST }); }),
    onMutate: (kind) => toast.loading(`Baixando ${selected.length} ${kind === 'REPORT' ? (selected.length === 1 ? 'comprovante' : 'comprovantes') : (selected.length === 1 ? 'documento' : 'documentos')}…`, { id: DOWNLOAD_TOAST }),
    onSuccess: (result, _kind, id) => {
      const ok = result.succeeded.length, failed = result.failed.length;
      if (failed) setSelected(result.failed.map(item => item.id));
      if (!failed) toast.success(`${ok} ${ok === 1 ? 'arquivo baixado' : 'arquivos baixados'} com sucesso.`, { id });
      else if (ok) toast.warning(`${ok} de ${ok + failed} arquivos baixados. ${failed} ${failed === 1 ? 'está indisponível' : 'estão indisponíveis'}.`, { id, description: `${errorMessage(result.failed[0].error)} Os que falharam permanecem selecionados.` });
      else toast.error(failed === 1 ? 'O arquivo está indisponível.' : `Nenhum dos ${failed} arquivos está disponível.`, { id, description: errorMessage(result.failed[0].error) });
    },
    onError: (error, _kind, id) => toast.error(errorMessage(error), { id }),
  });
  const add = (
    <Button
      disabled={perms.readOnly}
      icon={<Icon name="signature" />}
      onClick={() => navigate('/app/assinaturas/nova')}
    >
      Adicionar envelope
    </Button>
  );
  return (
    <>
      <PageHeader title="Assinatura digital" actions={<AddActionButton text="Enviar documento" disabled={perms.readOnly} onClick={() => navigate('/app/assinaturas/nova')} />} />
      <div className="stack">
        <SearchField
          inputLabel="Buscar envelopes"
          value={q}
          onChange={(value) => setQ(value)}
          onClear={() => setQ('')}
          filters={
            <Select
              aria-label="Situação dos envelopes"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                { value: '', label: 'Todas as situações' },
                ...Object.entries(SIGNATURE_ENVELOPE_STATUS_LABELS).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
            />
          }
        />
        <BulkBar
          count={selected.length}
          onClear={() => setSelected([])}
          total={total}
          onSelectAll={allResults.selectAll}
          selectingAll={allResults.loading}
          disabled={batch.isPending || downloads.isPending || perms.readOnly}
          actions={[
            { label: 'Enviar para assinatura', icon: <Icon name="signature" size={16} />, onClick: async () => {
              if (await confirm({ title: `Enviar ${selected.length} envelope(s) para assinatura?`, message: 'Confira os documentos e os participantes. Depois do envio, os dados e campos ficam bloqueados. Envelopes sem os requisitos de envio continuarão selecionados.', confirmLabel: 'Enviar' })) batch.mutate('SEND');
            } },
            { label: 'Reenviar convites por e-mail', icon: <Icon name="mail" size={16} />, onClick: async () => {
              if (await confirm({ title: 'Reenviar convites?', message: 'Os convites serão reenviados aos signatários por e-mail que ainda não assinaram e já foram convidados.', confirmLabel: 'Reenviar' })) batch.mutate('RESEND');
            } },
            { label: 'Tentar gerar o selo novamente', icon: <Icon name="refresh" size={16} />, onClick: () => batch.mutate('RETRY_SEAL') },
            { label: 'Baixar documentos', icon: <Icon name="download" size={16} />, onClick: async () => {
              if (await confirm({ title: `Baixar ${selected.length} documento(s)?`, message: 'Os documentos serão baixados individualmente.', confirmLabel: 'Baixar' })) downloads.mutate('DOCUMENT');
            } },
            { label: 'Baixar comprovantes', icon: <Icon name="description" size={16} />, onClick: async () => {
              if (await confirm({ title: 'Baixar comprovantes?', message: 'Somente envelopes concluídos com selo gerado possuem comprovante. Os arquivos serão baixados individualmente.', confirmLabel: 'Baixar' })) downloads.mutate('REPORT');
            } },
            { separator: true },
            { label: 'Cancelar selecionados', icon: <Icon name="block" size={16} />, onClick: () => setCancel(true) },
            { separator: true },
            {
              label: 'Excluir selecionados',
              icon: <Icon name="delete" size={16} />,
              danger: true,
              onClick: async () => {
                if (
                  await confirm({
                    title: 'Excluir envelopes selecionados?',
                    message: 'Envelopes em andamento precisam ser cancelados primeiro.',
                    danger: true,
                    confirmLabel: 'Excluir',
                  })
                )
                  batch.mutate('DELETE');
              },
            },
          ]}
        />
        <Table<Envelope>
          caption="Envelopes de assinatura"
          rows={rows}
          rowKey={(e) => e.id}
          selectable={!perms.readOnly}
          selected={selected}
          onSelectedChange={setSelected}
          selectingAllResults={allResults.loading}
          loading={list.isLoading}
          error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
          onRowClick={(e) => navigate(`/app/assinaturas/${e.id}`)}
          empty={
            <EmptyState
              illustration="signatures"
              title="Envie documentos para assinatura"
              description="Adicione um PDF ou DOCX, escolha os participantes e compartilhe os links para assinar."
              action={add}
            />
          }
          columns={[
            {
              key: 'title',
              header: 'Documento',
              render: (e) => (
                <Button variant="link" onClick={() => navigate(`/app/assinaturas/${e.id}`)} className="text-left whitespace-normal">
                  {e.title}
                  {e.documents.length > 1 && <span className="muted"> + {e.documents.length - 1} {e.documents.length === 2 ? 'documento' : 'documentos'}</span>}
                </Button>
              ),
            },
            {
              key: 'status',
              header: 'Situação', width: COLUMN_WIDTH.status,
              render: (e) => (
                <>
                  {SIGNATURE_ENVELOPE_STATUS_LABELS[e.status]}
                  {e.sealStatus && <div className="muted">{SIGNATURE_SEAL_STATUS_LABELS[e.sealStatus]}</div>}
                </>
              ),
            },
            {
              key: 'signers',
              header: 'Assinaturas', width: COLUMN_WIDTH.number,
              render: (e) =>
                `${e.signers.filter((s) => s.status === 'SIGNED').length} de ${e.signers.length}`,
            },
            { key: 'createdAt', header: 'Criado em', width: COLUMN_WIDTH.date, render: (e) => dateTime(e.createdAt) },
            {
              key: 'expiresAt',
              header: 'Prazo', width: COLUMN_WIDTH.date,
              render: (e) => (e.expiresAt ? dateTime(e.expiresAt) : 'Não enviado'),
            },
          ]}
        />
        <Pagination {...pagination} />
      </div>
      {cancel && (
        <Modal
          open
          title="Cancelar envelopes selecionados"
          onClose={() => setCancel(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setCancel(false)}>
                Voltar
              </Button>
              <Button
                variant="destructive"
                disabled={reason.trim().length < 3}
                loading={batch.isPending}
                onClick={() => batch.mutate('CANCEL')}
              >
                Cancelar envelopes
              </Button>
            </>
          }
        >
          <Field label="Motivo" required>
            <Textarea value={reason} maxLength={500} onChange={(ev) => setReason(ev.target.value)} />
          </Field>
        </Modal>
      )}
    </>
  );
}
