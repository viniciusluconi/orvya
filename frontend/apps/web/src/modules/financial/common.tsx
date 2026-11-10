import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { Icon, Button, DateInput, Field, IconButton, Modal, RadioGroup, Select } from '@orvya/ui';
import { todayIso } from '@/lib/format';
import { useAccounts } from './api';
import { EntryAttachments } from './EntryAttachments';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Filtros financeiros usam o mesmo fundo dos botões de filtro do aplicativo. */
export const financialFilterBar = 'page-toolbar';

export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}`;
export const shiftMonth = (ym: string, n: number) => {
  const total = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};
export const monthBounds = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
};

export function MonthNav({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex items-center gap-1 text-sm font-normal [&_strong]:min-w-40 [&_strong]:text-center [&_strong]:[font-weight:inherit]">
      <IconButton label="Mês anterior" onClick={() => onChange(shiftMonth(value, -1))}><Icon name="chevron_left" size={18} /></IconButton>
      <strong aria-live="polite">{monthLabel(value)}</strong>
      <IconButton label="Próximo mês" onClick={() => onChange(shiftMonth(value, 1))}><Icon name="chevron_right" size={18} /></IconButton>
    </div>
  );
}

/** Diálogo de baixa (data + conta). */
export function SettleDialog({ title, defaultAccountId, entryId, onConfirm, onClose, loading, confirmLabel = 'Confirmar' }: { title: string; defaultAccountId?: string | null; entryId?: string; onConfirm: (v: { date: string; accountId: string | null }) => void | Promise<unknown>; onClose: () => void; loading?: boolean; confirmLabel?: string }) {
  const accounts = useAccounts();
  const run = useSingleFlight();
  const [date, setDate] = useState<string | null>(todayIso());
  const [accountId, setAccountId] = useState(defaultAccountId ?? '');
  const [uploading, setUploading] = useState(false);
  const pending = !!loading || uploading;
  const editor = useEditorGuard({ date, accountId }, pending);
  const requestClose = () => editor.close(onClose);
  const confirm = async () => {
    if (!date || pending) return;
    await onConfirm({ date, accountId: accountId || null });
  };
  return (
    <Modal
      open
      onClose={requestClose}
      title={title}
      width={480}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={requestClose}>Cancelar</Button>
          <Button variant="default" disabled={!date} loading={pending} onClick={() => void run(confirm).catch(() => undefined)}>{confirmLabel}</Button>
        </>
      }
    >
      <fieldset disabled={pending} className="stack-sm m-0 min-w-0 border-0 p-0">
        <Field label="Data" required error={date ? undefined : 'Obrigatório'}>
          <DateInput value={date} onChange={setDate} aria-label="Data" />
        </Field>
        <Field label="Conta" htmlFor="settle-acc">
          <Select id="settle-acc" value={accountId} onChange={(e) => setAccountId(e.target.value)} placeholder="Manter a conta do lançamento" options={(accounts.data ?? []).filter((a) => a.isActive).map((a) => ({ value: a.id, label: a.name }))} />
        </Field>
        {entryId && (
          <Field label="Anexos do lançamento">
            <EntryAttachments entryId={entryId} disabled={!!loading} onPendingChange={setUploading} />
          </Field>
        )}
      </fieldset>
    </Modal>
  );
}

/** Exclusão de lançamento recorrente: somente este ou este e os seguintes. */
export function DeleteScopeDialog({ onConfirm, onClose, loading }: { onConfirm: (scope: 'this' | 'following') => void; onClose: () => void; loading?: boolean }) {
  const [scope, setScope] = useState<'this' | 'following'>('this');
  return (
    <Modal
      open
      onClose={onClose}
      title="Excluir lançamento recorrente"
      width={480}
      accent="var(--destructive)"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button variant="destructive" loading={loading} onClick={() => onConfirm(scope)}>Excluir</Button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>Este lançamento faz parte de uma série mensal. O que deseja excluir?</p>
      <RadioGroup vertical value={scope} onChange={setScope} options={[{ value: 'this', label: 'Somente este lançamento' }, { value: 'following', label: 'Este e os próximos em aberto (encerra a série)' }]} />
    </Modal>
  );
}
