import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Field, Textarea, useDraftGuard, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { invalidateActivities, type ActivityDetail } from './api';

const blockClass =
  'min-w-0 rounded-md bg-muted px-4 py-3 text-sm font-normal [overflow-wrap:anywhere] whitespace-pre-wrap';

export interface ActivityNotes {
  value: string;
  setValue: (value: string) => void;
  /** Texto diferente do salvo: o rodapé troca "Concluir" por "Salvar". */
  dirty: boolean;
  saving: boolean;
  save: () => Promise<void> | undefined;
}

/**
 * Observações da página flutuante em edição (desde 27/11/2026): o campo fica sempre aberto, como no formulário, e o
 * texto alterado é salvo pelo "Salvar" do rodapé (ou Ctrl+Enter). Fechar com alteração pede confirmação.
 */
export function useActivityNotes(
  a: Pick<ActivityDetail, 'id' | 'version' | 'description'> | undefined,
): ActivityNotes {
  const qc = useQueryClient();
  const toast = useToast();
  const flight = useSingleFlight();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const current = a?.description ?? '';
  const dirty = draft !== null && draft.trim() !== current.trim();
  const guard = useDraftGuard(dirty && !saving);

  const save = () => {
    if (!a || !dirty || draft === null) return undefined;
    const next = draft.trim();
    return flight(async () => {
      setSaving(true);
      const toastId = toast.loading('Salvando observações…');
      try {
        const updated = await api.put<ActivityDetail>(
          `/activities/${a.id}?scope=this`,
          { description: next || null },
          { 'If-Match': String(a.version) },
        );
        qc.setQueryData(['activity', a.id], updated);
        invalidateActivities(qc);
        guard.commit();
        setDraft(null);
        toast.success('Atividade atualizada.', { id: toastId });
      } catch (e) {
        toast.error(errorMessage(e), { id: toastId });
      } finally {
        setSaving(false);
      }
    });
  };

  return { value: draft ?? current, setValue: setDraft, dirty, saving, save };
}

/**
 * Campo "Observações" igual ao do formulário de edição; sem permissão, só o texto (quando houver). `signature`: quem
 * alterou por último e quando, "(Nome às dd/mm/aaaa hh:mm)", como no resultado.
 */
export function ActivityDescriptionEditor({
  notes,
  canEdit,
  signature,
}: {
  notes: ActivityNotes;
  canEdit: boolean;
  signature?: string;
}) {
  if (!canEdit)
    return notes.value ? (
      <div className={blockClass}>
        <span className="mb-1 block font-medium text-foreground">Observações</span>
        {notes.value}
        {signature && <span className="text-xs text-muted-foreground"> {signature}</span>}
      </div>
    ) : null;
  const showSignature = !!signature && !!notes.value && !notes.dirty;
  return (
    <Field label="Observações" htmlFor="activity-notes">
      {/* O quadro é a moldura do campo: o texto e, no fim, quem alterou e quando, como no Resultado. */}
      <div
        data-field-frame=""
        className="flex flex-col rounded-control-md border border-input bg-background px-2.5 py-2 text-sm"
      >
        <Textarea
          id="activity-notes"
          placeholder="Digite as observações"
          maxLength={10000}
          value={notes.value}
          readOnly={notes.saving}
          // Com a assinatura, o campo acompanha o texto: ela fica logo abaixo da última linha, sem espaço em branco.
          className={cn(
            'rounded-none border-0 bg-transparent p-0 focus-visible:ring-0',
            showSignature ? 'min-h-0' : 'min-h-16',
          )}
          onChange={(e) => notes.setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void notes.save();
            }
          }}
        />
        {showSignature && <span className="text-xs text-muted-foreground">{signature}</span>}
      </div>
    </Field>
  );
}
