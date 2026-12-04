import { useState } from 'react';
import { Button, EmptyState, Field, FormModal, Icon, IconButton, TextInput, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ApiError, api, errorMessage } from '@/lib/api';
import type { SupportLabel } from './types';

/** Cores das etiquetas, como a paleta das etiquetas do Chatwoot (nos tons de status do Orvya). */
export const LABEL_COLORS = ['#006ed5', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#64748b'] as const; // lint-allow-hex: cores das etiquetas, gravadas no banco

interface Row { id: string | null; name: string; color: string }

/**
 * Etiquetas do Atendimento, como as do Chatwoot: nome e cor, para toda a equipe. A lista é salva de uma vez; a etiqueta
 * excluída sai também das conversas.
 */
export function LabelsDrawer({ labels, canEdit, onClose, onSaved }: { labels: SupportLabel[]; canEdit: boolean; onClose: () => void; onSaved: (labels: SupportLabel[]) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() => (labels.length ? labels.map((l) => ({ id: l.id, name: l.name, color: l.color })) : canEdit ? [{ id: null, name: '', color: LABEL_COLORS[0] }] : []));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (i: number, patch: Partial<Row>) => setRows((list) => list.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const counts = new Map(labels.map((l) => [l.id, l.count ?? 0]));

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const body = rows.filter((r) => r.name.trim()).map((r) => ({ id: r.id, name: r.name.trim(), color: r.color }));
      const data = await api.put<{ labels: SupportLabel[] }>('/superadmin/support/labels', { labels: body });
      onSaved(data.labels);
      toast.success('Etiquetas salvas.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal open size="narrow" onClose={onClose} title="Etiquetas" confirmLabel="Salvar" loading={saving} disabled={!canEdit} onConfirm={() => void save()}>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">Marque as conversas para achar depois (filtro <strong>Etiqueta</strong> da lista). Valem para toda a equipe.</p>
        {!rows.length && <EmptyState compact illustration="empty" title="Nenhuma etiqueta" />}
        <ul className="m-0 list-none space-y-3 p-0">
          {rows.map((r, i) => (
            // A lista é editada no lugar e salva inteira: a posição identifica a linha enquanto a gaveta está aberta.
            <li key={r.id ?? `new-${i}`} className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex items-start gap-2">
                <Field label="Nome" htmlFor={`support-label-${i}`} error={errors[`labels.${i}.name`]} className="flex-1">
                  <TextInput id={`support-label-${i}`} value={r.name} maxLength={40} readOnly={!canEdit} autoComplete="off" placeholder="Cobrança" onChange={(e) => set(i, { name: e.target.value })} />
                </Field>
                {canEdit && (
                  <IconButton label={`Excluir a etiqueta ${r.name || i + 1}`} title={r.id && counts.get(r.id) ? `Excluir (sai de ${counts.get(r.id)} conversa(s))` : 'Excluir'} className="mt-6" onClick={() => setRows((list) => list.filter((_, n) => n !== i))}>
                    <Icon name="trash-alt" aria-hidden />
                  </IconButton>
                )}
              </div>
              <div role="radiogroup" aria-label={`Cor da etiqueta ${r.name || i + 1}`} className="flex flex-wrap gap-1.5">
                {LABEL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={r.color === color}
                    aria-label={color}
                    disabled={!canEdit}
                    onClick={() => set(i, { color })}
                    className={cn('size-6 cursor-pointer rounded-full border-2 border-solid border-card ring-1 ring-border transition-shadow aria-checked:ring-2 aria-checked:ring-foreground disabled:cursor-default')}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
        {canEdit && rows.length < 50 && <Button size="sm" variant="outline" className="self-start" onClick={() => setRows((list) => [...list, { id: null, name: '', color: LABEL_COLORS[list.length % LABEL_COLORS.length] }])}><Icon name="plus" aria-hidden />Adicionar etiqueta</Button>}
      </div>
    </FormModal>
  );
}
