import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Textarea, useDraftGuard, useToast } from '@orvya/ui';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { invalidateActivities, type ActivityDetail } from './api';

const blockClass = 'min-w-0 rounded-md bg-muted px-4 py-3 text-sm font-normal [overflow-wrap:anywhere] whitespace-pre-wrap';
/** Mesmo título do bloco de Resultado. */
const blockLabel = <span className="mb-1 block font-semibold text-foreground">Observações</span>;
const autoSized = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content');

/**
 * Observações da página flutuante: clicar no bloco abre a edição no próprio lugar.
 * Salva ao sair do campo ou com Ctrl+Enter; Esc descarta.
 */
export function ActivityDescriptionEditor({ activity: a, canEdit }: { activity: Pick<ActivityDetail, 'id' | 'version' | 'description'>; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const flight = useSingleFlight();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const current = a.description ?? '';
  // Ao sair do campo a gravação começa antes do clique (Fechar, trocar de aba), que então não pede confirmação.
  const guard = useDraftGuard(editing && !saving && draft.trim() !== current.trim());

  const cancel = useRef(() => {});
  cancel.current = () => { setDraft(current); setEditing(false); };

  // O Radix fecha o diálogo pelo Escape capturado no document: interceptar antes, na window, só para este campo.
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.target !== ref.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editing]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!editing || autoSized || !el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [editing, draft]);

  const start = () => {
    if (!canEdit || window.getSelection()?.toString()) return;
    setDraft(current);
    setEditing(true);
  };

  const save = () => {
    const next = draft.trim();
    if (next === current.trim()) { setEditing(false); return; }
    return persist(next);
  };

  const persist = (next: string) => flight(async () => {
    setSaving(true);
    const toastId = toast.loading('Salvando observações…');
    try {
      const updated = await api.put<ActivityDetail>(`/activities/${a.id}?scope=this`, { description: next || null }, { 'If-Match': String(a.version) });
      qc.setQueryData(['activity', a.id], updated);
      invalidateActivities(qc);
      guard.commit();
      setEditing(false);
      toast.success('Atividade atualizada.', { id: toastId });
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      setSaving(false);
    }
  });

  if (editing)
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Textarea
          ref={ref}
          aria-label="Observações"
          maxLength={10000}
          value={draft}
          readOnly={saving}
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(); }
          }}
          className="min-h-24 bg-background"
        />
        <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
          {saving ? <><Spinner aria-hidden className="size-3.5" />Salvando…</> : 'Ctrl+Enter para salvar · Esc para cancelar'}
        </p>
      </div>
    );

  if (!canEdit) return current ? <div className={blockClass}>{blockLabel}{current}</div> : null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={current ? 'Editar observações' : 'Adicionar observações'}
      title="Clique para editar"
      onClick={start}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); start(); } }}
      className={cn(blockClass, 'cursor-text transition-colors hover:bg-muted/80 focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none', !current && 'text-muted-foreground')}
    >
      {blockLabel}
      {current || 'Clique para adicionar observações'}
    </div>
  );
}
