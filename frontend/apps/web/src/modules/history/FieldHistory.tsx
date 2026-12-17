import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  Modal,
  Select,
  Skeleton,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { historyKey, SOURCE_LABEL, useFieldHistory, type HistoryEntity, type HistoryItem } from './api';

/** Chaves da consulta da ficha, para recarregar o valor restaurado. */
const RECORD_KEYS: Record<HistoryEntity, string> = {
  CONTACT: 'contacts',
  MATTER: 'matters',
  CONSULTATION: 'consultations',
  ENTRY: 'financial',
};

function Value({ text }: { text: string | null }) {
  return text ? (
    <span className="break-words text-foreground">{text}</span>
  ) : (
    <span className="text-muted-foreground">(vazio)</span>
  );
}

/**
 * Histórico de cada campo da ficha: quem mudou, quando, o valor anterior e o novo, e por onde (pessoa, Assistente,
 * monitoramento, importação ou sistema). "Restaurar" volta o valor anterior e também fica no histórico.
 */
export function FieldHistory({ entity, id }: { entity: HistoryEntity; id: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const qc = useQueryClient();
  const q = useFieldHistory(entity, id);
  const [field, setField] = useState('');
  const restore = useMutation({
    mutationFn: (item: HistoryItem) =>
      api.post<HistoryItem[]>(`/history/${entity}/${encodeURIComponent(id)}/restore`, {
        auditId: item.auditId,
        field: item.field,
      }),
    onMutate: () => toast.loading('Restaurando valor…'),
    onSuccess: (_r, item, toastId) => {
      void qc.invalidateQueries({ queryKey: historyKey(entity, id) });
      void qc.invalidateQueries({ queryKey: [RECORD_KEYS[entity]] });
      toast.success(`${item.label} restaurado.`, { id: toastId });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  if (q.isLoading) return <Skeleton height={56} count={4} />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data ?? [];
  const fields = [...new Map(items.filter((i) => i.field).map((i) => [i.field!, i.label])).entries()];
  const shown = field ? items.filter((item) => item.field === field) : items;
  const ask = async (item: HistoryItem) => {
    const ok = await confirm({
      title: `Restaurar ${item.label.toLowerCase()}?`,
      message: `O campo volta a "${item.beforeText ?? '(vazio)'}". A restauração também fica no histórico.`,
      confirmLabel: 'Restaurar',
    });
    if (ok) restore.mutate(item);
  };
  return (
    <div className="flex flex-col gap-4">
      {fields.length > 1 && (
        <div className="w-64 max-w-full">
          <Field label="Campo" htmlFor={`history-field-${entity}`}>
            <Select
              id={`history-field-${entity}`}
              value={field}
              onChange={(e) => setField(e.target.value)}
              options={[
                { value: '', label: 'Todos os campos' },
                ...fields.map(([value, label]) => ({ value, label })),
              ]}
            />
          </Field>
        </div>
      )}
      {!shown.length ? (
        <EmptyState compact title="Nenhuma alteração registrada." />
      ) : (
        <ol className="m-0 flex list-none flex-col divide-y divide-border p-0" aria-label="Alterações">
          {shown.map((item) => (
            <li
              key={`${item.auditId}-${item.field ?? 'create'}`}
              className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-medium">{item.label}</strong>
                  {item.restored && <Badge tone="info">Restaurado</Badge>}
                </div>
                {item.kind === 'CHANGE' && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <Value text={item.beforeText} />
                    <Icon name="arrow-right" size="sm" className="text-muted-foreground" aria-label="para" />
                    <Value text={item.afterText} />
                  </div>
                )}
                <span className="text-sm text-muted-foreground">
                  {dateTime(item.at)} · {item.actorName ?? SOURCE_LABEL[item.source]}
                  {item.source !== 'PERSON' && item.actorName ? ` · ${SOURCE_LABEL[item.source]}` : ''}
                </span>
              </div>
              {item.restorable && !perms.readOnly && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon name="undo" />}
                  disabled={restore.isPending}
                  aria-label={`Restaurar ${item.label}: voltar a ${item.beforeText ?? 'vazio'}`}
                  onClick={() => void ask(item)}
                >
                  Restaurar
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** O histórico num modal, aberto pelo menu da ficha. */
export function FieldHistoryModal({
  entity,
  id,
  onClose,
}: {
  entity: HistoryEntity;
  id: string;
  onClose: () => void;
}) {
  return (
    <Modal open onClose={onClose} title="Histórico de alterações">
      <FieldHistory entity={entity} id={id} />
    </Modal>
  );
}
