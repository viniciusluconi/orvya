import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { kanbanBoardSchema } from '@orvya/shared';
import { Icon, Button, Checkbox, Field, FormStack, IconButton, Modal, TextInput, useToast, ModalActions } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import type { KanbanBoard } from '@/modules/activities/api';

interface Col {
  id?: string;
  name: string;
  position: string;
  done: boolean;
}

const DEFAULT_COLS: Col[] = [
  { name: 'A Fazer', position: '1', done: false },
  { name: 'Fazendo', position: '2', done: false },
  { name: 'Concluído', position: '3', done: true },
];

/** Novo/editar quadro kanban (nome ≤ 30; colunas com posição e nome ≤ 25). */
export function BoardModal({ board, onClose, onSaved }: { board?: KanbanBoard; onClose: () => void; onSaved: (b: KanbanBoard) => void }) {
  const toast = useToast();
  const isAdmin = usePerms().can('admin.access');
  const [name, setName] = useState(board?.name ?? '');
  const [cols, setCols] = useState<Col[]>(board ? board.columns.map((c) => ({ id: c.id, name: c.name, position: String(c.position), done: c.mapsToStatus === 'DONE' })) : DEFAULT_COLS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const editor = useEditorGuard({ name, cols }, saving);
  const requestClose = () => editor.close(onClose);
  const flight = useSingleFlight();

  const save = () => flight(async () => {
    const payload = { name, columns: cols.map((c) => ({ id: c.id, name: c.name, position: c.position === '' ? undefined : Number(c.position), mapsToStatus: c.done ? 'DONE' : null })) };
    const parsed = kanbanBoardSchema.safeParse(payload);
    const errs: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) errs[i.path.join('.')] = i.message;
    const seen = new Map<string, number>();
    cols.forEach((c, i) => {
      if (seen.has(c.position)) errs[`columns.${i}.position`] = 'Posição repetida';
      seen.set(c.position, i);
    });
    if (!cols.length) errs.columns = 'Adicione ao menos uma coluna';
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error('Revise os campos indicados');
    setSaving(true);
    const toastId = toast.loading(board ? 'Salvando quadro…' : 'Criando quadro…');
    try {
      const b = board ? await api.put<KanbanBoard>(`/kanban/boards/${board.id}`, payload) : await api.post<KanbanBoard>('/kanban/boards', payload);
      toast.success(board ? 'O quadro foi atualizado.' : 'O quadro foi criado.', { id: toastId });
      editor.commit();
      onSaved(b);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
        setErrors(e.fieldErrors);
        toast.error(e.message, { id: toastId });
      } else toast.error(errorMessage(e), { id: toastId });
    } finally {
      setSaving(false);
    }
  });

  return (
    <Modal
      open
      onClose={requestClose}
      title={board ? "Editar quadro CRM" : "Novo quadro CRM"}
      footer={<ModalActions onCancel={requestClose} confirmLabel="Salvar" onConfirm={save} loading={saving} />}
    >
      <FormStack>
        <Field label="Nome do quadro CRM" required error={errors.name} counter={{ value: name.length, max: 30 }} htmlFor="kb-name">
          <TextInput id="kb-name" maxLength={30} value={name} invalid={!!errors.name} placeholder="Digite o nome do quadro" onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <h3 className="m-0 mb-3 font-heading text-base font-normal">Colunas</h3>
          {errors.columns && <p className="money-out" role="alert">{errors.columns}</p>}
          <div className="mb-3 flex flex-col gap-3">
            {cols.map((c, i) => (
              // No celular a coluna da posição cabe o rótulo "Posição*"; a caixa "Conclui a atividade" fica sob o nome e a
              // lixeira sob a posição, em vez de espremer o rótulo da caixa na primeira coluna. Os rótulos ficam só na
              // primeira linha, como o cabeçalho de uma tabela; cada campo mantém o nome acessível com o número da coluna.
              // Alinhados pela base: a caixa, da altura do campo, fica na linha dos campos também sob os rótulos.
              <div key={c.id ?? `n${i}`} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-end gap-3 md:grid-cols-[96px_minmax(0,1fr)_auto_auto]">
                <Field label={i === 0 ? 'Posição' : undefined} required error={errors[`columns.${i}.position`]} className="min-w-0">
                  <TextInput type="number" min={1} max={99} value={c.position} invalid={!!errors[`columns.${i}.position`]} aria-label={`Posição da coluna ${i + 1}`} onChange={(e) => setCols((x) => x.map((y, j) => (j === i ? { ...y, position: e.target.value } : y)))} />
                </Field>
                <Field label={i === 0 ? 'Nome da coluna' : undefined} required error={errors[`columns.${i}.name`]} className="min-w-0">
                  <TextInput maxLength={25} value={c.name} invalid={!!errors[`columns.${i}.name`]} placeholder="Nova coluna" aria-label={`Nome da coluna ${i + 1}`} onChange={(e) => setCols((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
                </Field>
                <Checkbox className="h-(--control-h-md) max-md:col-start-2" label="Conclui a atividade" checked={c.done} onCheckedChange={(checked) => setCols((x) => x.map((y, j) => (j === i ? { ...y, done: (checked === true) } : y)))} />
                {(isAdmin || !c.id) && (
                  <IconButton className="max-md:col-start-1 max-md:row-start-2" label={`Remover coluna ${i + 1}`} variant="ghost" onClick={() => setCols((x) => x.filter((_, j) => j !== i))} size="icon-sm">
                    <Icon name="delete" />
                  </IconButton>
                )}
              </div>
            ))}
          </div>
          <Button variant="link" size="sm" icon={<Icon name="add" />} onClick={() => setCols((x) => [...x, { name: '', position: String(Math.max(0, ...x.map((y) => Number(y.position) || 0)) + 1), done: false }])} disabled={cols.length >= 20}>
            Nova coluna
          </Button>
        </div>
      </FormStack>
    </Modal>
  );
}
