import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox, Icon, IconButton, Popover, useToast } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { api, errorMessage } from '@/lib/api';
import { invalidateTagged, useTags, type TagEntity, type TagRef } from './api';
import { TagChips, TagDot } from './TagChips';

/**
 * Etiquetas na ficha (contato, processo, atendimento): os chips e o botão que abre a lista do escritório. Cada marcação
 * grava na hora; quem não pode alterar (escritório somente leitura) só vê os chips.
 * `part` separa as duas metades (16/12/2026): os chips ficam sob o título (`chips`) e o botão, só com o ícone, vai para as
 * ações do cabeçalho (`button`). Sem `part`, as duas juntas.
 */
export function TagPicker({
  entity,
  id,
  tags,
  disabled,
  part,
}: {
  entity: TagEntity;
  id: string;
  tags?: TagRef[] | null;
  disabled?: boolean;
  part?: 'chips' | 'button';
}) {
  const perms = usePerms();
  const toast = useToast();
  const qc = useQueryClient();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Seleção otimista só até o registro voltar do servidor: depois vale o que está gravado, inclusive mudanças de outra
  // pessoa (sem isso, a próxima marcação reenviaria a seleção antiga e desfaria a alteração alheia).
  const [local, setLocal] = useState<string[] | null>(null);
  const all = useTags(open);
  const serverIds = (tags ?? []).map((tag) => tag.id);
  const serverKey = serverIds.join(',');
  const current = local ?? serverIds;
  const save = useMutation({
    mutationFn: (tagIds: string[]) => api.put<{ tagIds: string[] }>('/tags/assign', { entity, id, tagIds }),
    onSuccess: (saved) => {
      setLocal(saved.tagIds);
      invalidateTagged(qc, entity);
    },
    onError: (error) => {
      setLocal(null);
      toast.error(errorMessage(error));
    },
  });
  // O registro atualizado chegou do servidor (ou é outro registro): solta a seleção otimista. Enquanto a gravação está
  // em andamento, uma leitura antiga não a substitui.
  const pending = useRef(false);
  pending.current = save.isPending;
  useEffect(() => {
    if (!pending.current) setLocal(null);
  }, [serverKey]);
  useEffect(() => setLocal(null), [entity, id]);
  const readOnly = disabled || perms.readOnly;
  const shown: TagRef[] = local
    ? local
        .map((tagId) => all.data?.find((tag) => tag.id === tagId) ?? tags?.find((tag) => tag.id === tagId))
        .filter((tag): tag is TagRef => !!tag)
    : (tags ?? []);
  if (part === 'chips') return shown.length ? <TagChips tags={shown} /> : null;
  if (part === 'button' && readOnly) return null;
  const label = shown.length ? `Etiquetas (${shown.length})` : 'Etiquetar';
  const picker = !readOnly && (
        <>
          {/* Só o ícone (16/12/2026; antes, "Etiquetar"/"Etiquetas" com texto); o nome fica na dica. */}
          <IconButton
            ref={anchor}
            label={label}
            title={label}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen((value) => !value)}
          >
            <Icon name="tag" />
          </IconButton>
          <Popover
            anchor={anchor}
            open={open}
            onClose={() => setOpen(false)}
            align={part === 'button' ? 'end' : 'start'}
            label="Etiquetas"
            className="w-64 p-3"
          >
            {all.isLoading ? (
              <p className="text-sm text-muted-foreground">Carregando…</p>
            ) : !all.data?.length ? (
              <p className="text-sm text-muted-foreground">Nenhuma etiqueta cadastrada.</p>
            ) : (
              <div
                role="group"
                aria-label="Etiquetas"
                className="flex max-h-64 flex-col gap-2 overflow-y-auto"
              >
                {all.data.map((tag) => (
                  <Checkbox
                    key={tag.id}
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <TagDot color={tag.color} />
                        {tag.name}
                      </span>
                    }
                    checked={current.includes(tag.id)}
                    disabled={save.isPending}
                    onCheckedChange={(checked) => {
                      const next =
                        checked === true ? [...current, tag.id] : current.filter((tagId) => tagId !== tag.id);
                      setLocal(next);
                      save.mutate(next);
                    }}
                  />
                ))}
              </div>
            )}
            {perms.can('admin.access') && (
              <Link
                to="/app/config/tags"
                className="mt-3 block border-t border-border pt-2 text-sm text-primary-text hover:text-primary-text-hover"
              >
                Gerenciar etiquetas
              </Link>
            )}
          </Popover>
        </>
  );
  if (part === 'button') return picker;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <TagChips tags={shown} />
      {picker}
    </div>
  );
}
