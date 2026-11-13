import { useState } from 'react';
import { Button, EmptyState, Field, FormModal, Icon, IconButton, TextInput, Textarea, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import type { QuickReply } from './types';

/** Atalho como o servidor grava: sem acento, minúsculo, só letras, números, "-" e "_". */
export const cleanShortcut = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '').slice(0, 30);

/**
 * Respostas rápidas da equipe, como no WhatsApp Business: um atalho e o texto. Na caixa de mensagem, "/" e o atalho
 * trazem o texto; {nome} vira o primeiro nome da pessoa. Valem para toda a equipe e são salvas de uma vez.
 */
export function QuickRepliesDrawer({ replies, canEdit, onClose, onSaved }: { replies: QuickReply[]; canEdit: boolean; onClose: () => void; onSaved: (replies: QuickReply[]) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<QuickReply[]>(() => (replies.length ? replies.map((r) => ({ ...r })) : canEdit ? [{ shortcut: '', text: '' }] : []));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (i: number, patch: Partial<QuickReply>) => setRows((list) => list.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const body = rows.map((r) => ({ shortcut: cleanShortcut(r.shortcut), text: r.text.trim() })).filter((r) => r.shortcut || r.text);
      const data = await api.put<{ replies: QuickReply[] }>('/superadmin/support/quick-replies', { replies: body });
      onSaved(data.replies);
      toast.success('Respostas rápidas salvas.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal open placement="drawer" size="narrow" onClose={onClose} title="Respostas rápidas" confirmLabel="Salvar" loading={saving} disabled={!canEdit} onConfirm={() => void save()}>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">Na caixa de mensagem, digite <strong>/</strong> e o atalho para usar o texto. <strong>{'{nome}'}</strong> vira o primeiro nome da pessoa. Valem para toda a equipe.</p>
        {!rows.length && <EmptyState compact illustration="comments" title="Nenhuma resposta rápida" description={canEdit ? 'Adicione os textos que a equipe mais usa.' : 'Quem responde o Atendimento pode cadastrar os textos que a equipe mais usa.'} />}
        <ul className="m-0 list-none space-y-4 p-0">
          {rows.map((r, i) => (
            // A lista é editada no lugar e salva inteira: a posição identifica a linha enquanto a gaveta está aberta.
            <li key={i} className="space-y-3 rounded-md border border-border p-4">
              <div className="flex items-start gap-2">
                <Field label="Atalho" htmlFor={`support-reply-shortcut-${i}`} error={errors[`replies.${i}.shortcut`]} className="flex-1">
                  <TextInput id={`support-reply-shortcut-${i}`} value={r.shortcut} placeholder="boas-vindas" maxLength={30} readOnly={!canEdit} autoComplete="off"
                    onChange={(e) => set(i, { shortcut: e.target.value })} onBlur={() => set(i, { shortcut: cleanShortcut(r.shortcut) })} />
                </Field>
                {canEdit && <IconButton label={`Excluir a resposta ${r.shortcut ? `/${r.shortcut}` : i + 1}`} title="Excluir" className="mt-6" onClick={() => setRows((list) => list.filter((_, n) => n !== i))}><Icon name="delete" aria-hidden /></IconButton>}
              </div>
              <Field label="Texto" htmlFor={`support-reply-text-${i}`} error={errors[`replies.${i}.text`]}>
                <Textarea id={`support-reply-text-${i}`} value={r.text} rows={3} maxLength={4096} readOnly={!canEdit} placeholder="Olá, {nome}! Como posso ajudar?" onChange={(e) => set(i, { text: e.target.value })} />
              </Field>
            </li>
          ))}
        </ul>
        {canEdit && rows.length < 100 && <Button size="sm" variant="outline" className="self-start" onClick={() => setRows((list) => [...list, { shortcut: '', text: '' }])}><Icon name="add" aria-hidden />Adicionar resposta</Button>}
      </div>
    </FormModal>
  );
}
