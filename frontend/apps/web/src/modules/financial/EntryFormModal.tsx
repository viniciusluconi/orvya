import { FormErrorSummary, ModalActions } from '@orvya/ui';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Banner,
  Button,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  Modal,
  MoneyInput,
  RadioGroup,
  Segmented,
  Select,
  Spinner,
  TextInput,
  useToast,
  type AcOption,
} from '@orvya/ui';
import {
  ENTRY_IN_KIND_LABEL,
  ENTRY_OUT_KIND_LABEL,
  entrySchema,
  entryUpdateSchema,
  transferSchema,
} from '@orvya/shared';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { useFormErrors } from '@/lib/forms';
import {
  categoryOptions,
  useAccounts,
  useCategories,
  useCostCenters,
  type ChargeResult,
  type Entry,
} from './api';
import { ChargeResultModal } from './ChargeResult';
import { EntryAttachments } from './EntryAttachments';
import { linkOption } from '../billing/shared';

const DEFAULT_FOR: Record<string, string> = {
  HONORARY: 'HONORARY',
  ADVANCE: 'ADVANCE_EXPENSE',
  CLIENT_EXPENSE: 'EXPENSE',
};

/** Cobrança que não impede outra emissão (mesma regra do servidor). */
const DEAD_CHARGE = ['CANCELED', 'DELETED', 'REFUNDED'];

/** Lançamento de fatura emite pela fatura, para a cobrança levar o número e a referência dela. */
const chargePath = (e: Entry) => `/financial/${e.billId ? `bills/${e.billId}` : `entries/${e.id}`}/charge`;

const futureHint = (date: string | null) =>
  date && date > todayIso()
    ? 'Esta data está no futuro, mas o valor já entra no saldo de hoje. Confira o dia e o ano.'
    : undefined;

/** O lançamento no formato do envio: a edição manda só o que difere disto. */
const savedValues = (e: Entry) => ({
  kind: e.kind,
  settled: e.settled,
  dueDate: e.dueDate.slice(0, 10),
  settledAt: e.settled ? (e.settledAt?.slice(0, 10) ?? todayIso()) : null,
  counterpartId: e.counterpartId ?? '',
  description: e.description,
  value: e.value,
  documentNumber: e.documentNumber || null,
  categoryId: e.categoryId,
  costCenterId: e.costCenterId,
  accountId: e.accountId,
  matterId: e.matterId,
});

/** Recebido ou pago tem data: sem ela, o servidor manteria a antiga ou usaria o vencimento sem avisar. */
const settledNeedsDate = (
  v: { settled?: boolean; settledAt?: string | null },
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
) => {
  if (v.settled && !v.settledAt)
    ctx.addIssue({ code: 'custom', path: ['settledAt'], message: 'Obrigatório' });
};

/** Lançamentos: Entrada, Saída e Transferência (doc 01 §3.12; crawl parte 10). */
export default function EntryFormModal({ kind, context, onClose }: QuickAddProps) {
  if (kind === 'TRANSFER') return <TransferForm context={context} onClose={onClose} />;
  return (
    <EntryForm direction={kind === 'FINANCIAL_OUT' ? 'OUT' : 'IN'} context={context} onClose={onClose} />
  );
}

function EntryForm({
  direction: initialDirection,
  context,
  onClose,
}: {
  direction: 'IN' | 'OUT';
  context: QuickAddProps['context'];
  onClose: () => void;
}) {
  const run = useSingleFlight();
  const toast = useToast();
  const qc = useQueryClient();
  const editId = context.editId;
  const accounts = useAccounts();
  const categories = useCategories();
  const centers = useCostCenters();
  const [direction, setDirection] = useState(initialDirection);
  const [settled, setSettled] = useState(false);
  const [dueDate, setDueDate] = useState<string | null>(context.date ?? todayIso());
  const [settledAt, setSettledAt] = useState<string | null>(todayIso());
  const [entryKind, setEntryKind] = useState('STANDALONE');
  const [counterpart, setCounterpart] = useState<AcOption | null>(
    context.contactId ? { id: context.contactId, label: context.contactLabel ?? '' } : null,
  );
  const [description, setDescription] = useState('');
  const [value, setValue] = useState<string | null>(null);
  const [documentNumber, setDocumentNumber] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [matter, setMatter] = useState<AcOption | null>(
    context.matterId ? { id: context.matterId, label: context.matterLabel ?? '' } : null,
  );
  const [recurring, setRecurring] = useState(false);
  const [scope, setScope] = useState<'this' | 'following'>('this');
  const [attachmentsPending, setAttachmentsPending] = useState(false);
  const [persisted, setPersisted] = useState<Entry | null>(null);
  const [chargeError, setChargeError] = useState<unknown>(null);
  const [chargeBusy, setChargeBusy] = useState(false);
  const [charge, setCharge] = useState<ChargeResult | null>(null);
  const { errors, setErrors, validate, apiError, clear } = useFormErrors();

  // O que estava salvo quando o formulário foi preenchido.
  const loaded = useRef<Entry | null>(null);

  const existing = useQuery({
    queryKey: ['financial', 'entry', editId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Entry & { chargeDetached?: boolean }>(`/financial/entries/${editId}`, undefined, { signal }),
    enabled: !!editId,
  });
  useEffect(() => {
    const e = existing.data;
    if (!e || editor.dirty) return;
    editor.hydrate();
    loaded.current = e;
    setDirection(e.direction);
    setSettled(e.settled);
    setDueDate(e.dueDate.slice(0, 10));
    setSettledAt(e.settledAt?.slice(0, 10) ?? todayIso());
    setEntryKind(e.kind);
    setCounterpart(e.counterpart ? { id: e.counterpart.id, label: e.counterpart.name } : null);
    setDescription(e.description);
    setValue(e.value);
    setDocumentNumber(e.documentNumber ?? '');
    setCategoryId(e.categoryId);
    setCostCenterId(e.costCenterId ?? '');
    setAccountId(e.accountId);
    setMatter(linkOption(e));
  }, [existing.data]);

  // Padrões: conta padrão e categoria padrão do tipo.
  const defaultAccountId =
    (accounts.data?.find((a) => a.isDefault && a.isActive) ?? accounts.data?.find((a) => a.isActive))?.id ??
    '';
  useEffect(() => {
    if (!accountId && defaultAccountId && !editId) setAccountId(defaultAccountId);
  }, [defaultAccountId, accountId, editId]);
  const defaultCategoryId = useMemo(() => {
    const flat = (categories.data?.items ?? []).flatMap((c) => [c, ...(c.children ?? [])]);
    const df = DEFAULT_FOR[entryKind];
    return (df && flat.find((x) => x.defaultFor === df)?.id) || '';
  }, [categories.data, entryKind]);
  useEffect(() => {
    if (!editId && defaultCategoryId) setCategoryId(defaultCategoryId);
  }, [defaultCategoryId, entryKind, editId]);

  const account = accounts.data?.find((a) => a.id === accountId);
  const isIn = direction === 'IN';
  const kinds = isIn ? ENTRY_IN_KIND_LABEL : ENTRY_OUT_KIND_LABEL;
  const fromBill = !!existing.data?.billId;
  const canCharge =
    isIn &&
    !settled &&
    !existing.data?.isTransfer &&
    (!existing.data?.chargeExternalId || DEAD_CHARGE.includes(existing.data.chargeStatus ?? ''));

  const payload = () => ({
    direction,
    kind: entryKind,
    settled,
    dueDate: dueDate ?? '',
    settledAt: settled ? settledAt : null,
    counterpartId: counterpart?.id ?? '',
    description,
    value: value ?? '',
    documentNumber: documentNumber || null,
    categoryId,
    costCenterId: costCenterId || null,
    accountId,
    matterId: matter?.id ?? null,
    recurringMonthly: recurring,
  });

  const save = useMutation({
    mutationFn: async ({ body }: { body: unknown; withCharge: boolean }) => {
      return editId
        ? api.put<Entry>(`/financial/entries/${editId}`, body)
        : api.post<Entry>('/financial/entries', body);
    },
    onMutate: () => toast.loading('Salvando lançamento…'),
    onSuccess: async (entry, { withCharge }, id) => {
      qc.invalidateQueries({ queryKey: ['financial'] });
      context.onSaved?.(entry);
      if (!withCharge) {
        toast.success(
          editId
            ? 'O lançamento foi alterado.'
            : recurring
              ? 'Os lançamentos mensais foram criados.'
              : 'O lançamento foi salvo.',
          { id },
        );
        editor.commit();
        onClose();
        return;
      }
      setPersisted(entry);
      editor.commit();
      toast.loading('Lançamento salvo. Emitindo boleto…', { id });
      try {
        const c = await api.post<ChargeResult>(chargePath(entry), {
          billingType: 'UNDEFINED',
        });
        qc.invalidateQueries({ queryKey: ['financial'] });
        toast.success('Lançamento salvo e cobrança emitida.', { id });
        setCharge(c);
      } catch (e) {
        toast.warning('Lançamento salvo, mas o boleto não foi emitido.', {
          id,
          description: e instanceof ApiError ? e.message : errorMessage(e),
        });
        setChargeError(e);
      }
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const validBody = () => {
    if (!editId || !loaded.current) return validate(entrySchema.superRefine(settledNeedsDate), payload());
    // Só o que a pessoa mudou: o resto pode ter sido alterado por outra pessoa enquanto o formulário estava aberto.
    const saved = savedValues(loaded.current);
    const now = payload();
    const keys = (Object.keys(saved) as (keyof typeof saved)[]).filter((key) => now[key] !== saved[key]);
    if (scope === 'following' && keys.length === 0) {
      setErrors({
        scope:
          'Os próximos só recebem o que for mudado nesta edição. Para levar a eles uma alteração já salva aqui, abra o próximo lançamento da série, faça a mesma alteração e escolha “Este e os próximos em aberto”.',
      });
      toast.error('Nenhum campo foi alterado.');
      return null;
    }
    if (keys.includes('settledAt') && !keys.includes('settled')) keys.push('settled');
    const changed = Object.fromEntries(keys.map((key) => [key, now[key]]));
    return validate(entryUpdateSchema.superRefine(settledNeedsDate), { ...changed, scope });
  };
  const submit = async (withCharge: boolean) => {
    if (attachmentsPending) return;
    const body = validBody();
    if (body) await save.mutateAsync({ body, withCharge }).catch(() => undefined);
  };
  const retryCharge = async (entry: Entry) => {
    if (chargeBusy) return;
    setChargeBusy(true);
    const id = toast.loading('Emitindo boleto…');
    try {
      const result = await api.post<ChargeResult>(chargePath(entry), {
        billingType: 'UNDEFINED',
      });
      qc.invalidateQueries({ queryKey: ['financial'] });
      toast.success('Cobrança emitida.', { id });
      setCharge(result);
      setChargeError(null);
    } catch (error) {
      toast.error(errorMessage(error), { id });
      setChargeError(error);
    } finally {
      setChargeBusy(false);
    }
  };

  const editor = useEditorGuard(
    {
      direction,
      settled,
      dueDate,
      settledAt,
      entryKind,
      counterpart,
      description,
      value,
      documentNumber,
      categoryId: !editId && categoryId === defaultCategoryId ? '' : categoryId,
      costCenterId,
      // Conta e categoria preenchidas sozinhas não são alteração da pessoa.
      accountId: !editId && accountId === defaultAccountId ? '' : accountId,
      matter,
      recurring,
      scope,
    },
    save.isPending || chargeBusy || attachmentsPending,
  );
  const requestClose = () => editor.close(onClose);
  if (persisted && chargeError)
    return (
      <Modal
        open
        title="Lançamento salvo; cobrança pendente"
        onClose={onClose}
        footer={
          <ModalActions
            onCancel={onClose}
            cancelLabel="Fechar"
            confirmLabel="Tentar emitir cobrança"
            loading={chargeBusy}
            onConfirm={() => void retryCharge(persisted)}
          />
        }
      >
        <FormErrorSummary errors={errors} />
        <p>
          O lançamento {persisted.description} foi salvo. Tentar de novo emite só a cobrança, sem duplicar o
          lançamento.
        </p>
        <ErrorCard error={chargeError} />
        <Link to="/app/financial/entries">Abrir lançamentos financeiros</Link>
      </Modal>
    );
  if (charge) return <ChargeResultModal result={charge} onClose={onClose} />;

  const title = editId
    ? isIn
      ? 'Editar entrada'
      : 'Editar saída'
    : isIn
      ? 'Adicionar entrada'
      : 'Adicionar saída';
  return (
    <Modal
      open
      onClose={requestClose}
      title={title}
      size="wide"
      accent={isIn ? 'var(--primary)' : 'var(--destructive)'}
      footer={
        <>
          <Button variant="cancel" onClick={requestClose}>
            Cancelar
          </Button>
          {canCharge && (
            <Button
              variant="outline"
              onClick={() => run(() => submit(true))}
              loading={save.isPending}
              disabled={!account?.chargeEnabled || attachmentsPending || (!!editId && !existing.data)}
              title={account?.chargeEnabled ? undefined : 'Credencie esta conta para emitir boletos'}
            >
              Salvar e emitir boleto
            </Button>
          )}
          <Button
            variant="default"
            onClick={() => run(() => submit(false))}
            disabled={attachmentsPending || (!!editId && !existing.data)}
            loading={save.isPending}
          >
            Salvar
          </Button>
        </>
      }
    >
      <FormErrorSummary errors={errors} />
      {editId && existing.isError ? (
        <ErrorCard error={existing.error} onRetry={() => existing.refetch()} />
      ) : editId && existing.isPending ? (
        <Spinner />
      ) : (
        <fieldset disabled={save.isPending} className="stack-sm m-0 min-w-0 border-0 p-0">
          {existing.data?.isTransfer && (
            <Banner tone="warning">
              Lançamentos de transferência não podem ser editados. Exclua a transferência e crie outra.
            </Banner>
          )}
          {fromBill && (
            <Banner tone="gray">
              Lançamento gerado pela fatura nº {existing.data?.bill?.number}. Valor e contato seguem a fatura.
              {existing.data?.settled
                ? ' Para voltar a deixá-lo em aberto, use “Desfazer baixa”.'
                : ' Marcá-lo como recebido também paga a fatura.'}
            </Banner>
          )}
          {existing.data?.chargeDetached && (
            <Banner tone="warning">
              A conta deste lançamento não usa mais o provedor que emitiu a cobrança. O cliente ainda pode
              pagar o boleto ou Pix antigo: cancele-o no site do provedor antes de dar a baixa, alterar o
              valor ou excluir.
            </Banner>
          )}
          <Segmented
            value={settled ? 'Y' : 'N'}
            onChange={(v) => setSettled(v === 'Y')}
            ariaLabel="Situação"
            options={
              isIn
                ? [
                    { value: 'N', label: 'A receber' },
                    { value: 'Y', label: 'Recebida' },
                  ]
                : [
                    { value: 'N', label: 'A pagar' },
                    { value: 'Y', label: 'Paga' },
                  ]
            }
          />
          <FormRow>
            <Field label={isIn ? 'A receber em' : 'Vencimento'} required error={errors.dueDate}>
              <DateInput
                value={dueDate}
                onChange={(v) => (clear('dueDate'), setDueDate(v))}
                invalid={!!errors.dueDate}
                aria-label={isIn ? 'A receber em' : 'Vencimento'}
              />
            </Field>
            {settled && (
              <Field
                label={isIn ? 'Recebida em' : 'Paga em'}
                required
                error={errors.settledAt}
                hint={futureHint(settledAt)}
              >
                <DateInput
                  value={settledAt}
                  onChange={(v) => (clear('settledAt'), setSettledAt(v))}
                  invalid={!!errors.settledAt}
                  aria-label={isIn ? 'Recebida em' : 'Paga em'}
                />
              </Field>
            )}
          </FormRow>
          <Field label="Tipo" required error={errors.kind}>
            <RadioGroup
              value={entryKind}
              onChange={setEntryKind}
              options={Object.entries(kinds).map(([v, label]) => ({ value: v, label }))}
              disabled={fromBill}
            />
          </Field>
          <Field
            label={isIn ? 'Recebida de' : 'Paga para'}
            required
            error={errors.counterpartId}
            htmlFor="en-cp"
          >
            <Autocomplete
              id="en-cp"
              value={counterpart}
              onChange={(v) => (clear('counterpartId'), setCounterpart(v))}
              load={suggest('contact')}
              placeholder="Cliente, fornecedor, parceiro, etc."
              invalid={!!errors.counterpartId}
              disabled={fromBill}
            />
          </Field>
          <Field label="Descrição" required error={errors.description} htmlFor="en-desc">
            <TextInput
              id="en-desc"
              value={description}
              onChange={(e) => (clear('description'), setDescription(e.target.value))}
              placeholder={isIn ? 'Ex.: Honorários de outubro' : 'Ex.: Aluguel do escritório'}
              invalid={!!errors.description}
            />
          </Field>
          <FormRow>
            <Field label="Valor" required error={errors.value} htmlFor="en-value">
              <MoneyInput
                id="en-value"
                value={value}
                onChange={(v) => (clear('value'), setValue(v))}
                invalid={!!errors.value}
                disabled={fromBill}
              />
            </Field>
            <Field label="Número do documento" htmlFor="en-doc">
              <TextInput
                id="en-doc"
                value={documentNumber}
                onChange={(e) => setDocumentNumber(e.target.value)}
                placeholder="NF, recibo ou comprovante"
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Categoria" required error={errors.categoryId} htmlFor="en-cat">
              <Select
                id="en-cat"
                value={categoryId}
                onChange={(e) => (clear('categoryId'), setCategoryId(e.target.value))}
                placeholder="Selecione"
                options={categoryOptions(categories.data?.items, categoryId)}
                invalid={!!errors.categoryId}
              />
            </Field>
            <Field label="Centro de custo" htmlFor="en-cc">
              <Select
                id="en-cc"
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                placeholder="Nenhum"
                options={(centers.data ?? [])
                  .filter((c) => c.status === 'ACTIVE' || c.id === costCenterId)
                  .map((c) => ({ value: c.id, label: c.name }))}
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Conta" required error={errors.accountId} htmlFor="en-acc">
              <Select
                id="en-acc"
                value={accountId}
                onChange={(e) => (clear('accountId'), setAccountId(e.target.value))}
                placeholder="Selecione"
                options={(accounts.data ?? [])
                  .filter((a) => a.isActive || a.id === accountId)
                  .map((a) => ({ value: a.id, label: a.name }))}
                invalid={!!errors.accountId}
              />
            </Field>
            <Field label="Processo" htmlFor="en-matter">
              <Autocomplete
                id="en-matter"
                value={matter}
                onChange={setMatter}
                load={suggest('matter')}
                placeholder="Opcional"
              />
            </Field>
          </FormRow>
          {!editId && (
            <Checkbox
              label="Repetir lançamento mensalmente"
              checked={recurring}
              onCheckedChange={(checked) => setRecurring(checked === true)}
            />
          )}
          {recurring && (
            <p className="muted" style={{ margin: 0 }}>
              Serão criadas 12 ocorrências mensais; as próximas são geradas automaticamente.
            </p>
          )}
          {editId && existing.data?.recurrenceGroupId && existing.data.recurringMonthly && (
            <Field label="Aplicar alteração a" error={errors.scope}>
              <RadioGroup
                value={scope}
                onChange={(v) => {
                  setScope(v);
                  clear('scope');
                }}
                options={[
                  { value: 'this', label: 'Somente este lançamento' },
                  { value: 'following', label: 'Este e os próximos em aberto' },
                ]}
              />
            </Field>
          )}
          {editId && (
            <Field label="Anexos do lançamento">
              <EntryAttachments
                entryId={editId}
                disabled={save.isPending}
                onPendingChange={setAttachmentsPending}
              />
            </Field>
          )}
        </fieldset>
      )}
    </Modal>
  );
}

function TransferForm({ context, onClose }: { context: QuickAddProps['context']; onClose: () => void }) {
  const run = useSingleFlight();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe();
  const { members } = useMembers();
  const active = members.filter((m) => m.status === 'ACTIVE');
  const accounts = useAccounts();
  const empty = () => ({
    fromAccountId: '',
    toAccountId: '',
    date: todayIso() as string | null,
    value: null as string | null,
    documentNumber: '',
    description: '',
    responsibleId: me.user.id,
  });
  const [f, setF] = useState(empty);
  const { errors, validate, apiError, clear } = useFormErrors();
  const set = (patch: Partial<ReturnType<typeof empty>>) => {
    setF({ ...f, ...patch });
    Object.keys(patch).forEach(clear);
  };
  const save = useMutation({
    mutationFn: ({ body }: { body: unknown; another: boolean }) => api.post('/financial/transfers', body),
    onMutate: () => toast.loading('Registrando transferência…'),
    onSuccess: (res, { another }, id) => {
      toast.success('A transferência foi registrada.', { id });
      qc.invalidateQueries({ queryKey: ['financial'] });
      context.onSaved?.(res);
      editor.commit();
      if (another) {
        editor.hydrate();
        setF({ ...empty(), fromAccountId: f.fromAccountId, toAccountId: f.toAccountId });
      } else onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const submit = async (another: boolean) => {
    const body = validate(transferSchema, {
      ...f,
      date: f.date ?? '',
      value: f.value ?? '',
      documentNumber: f.documentNumber || null,
    });
    if (body) await save.mutateAsync({ body, another }).catch(() => undefined);
  };
  const editor = useEditorGuard(f, save.isPending);
  const requestClose = () => editor.close(onClose);
  const accOpts = (accounts.data ?? [])
    .filter((a) => a.isActive)
    .map((a) => ({ value: a.id, label: a.name }));
  return (
    <Modal
      open
      onClose={requestClose}
      title="Adicionar transferência"
      accent="var(--primary)"
      footer={
        <>
          <Button variant="cancel" onClick={requestClose}>
            Cancelar
          </Button>
          <Button
            variant="outline"
            onClick={() => run(() => submit(true))}
            loading={save.isPending && save.variables?.another === true}
          >
            Salvar e adicionar outra
          </Button>
          <Button
            variant="default"
            onClick={() => run(() => submit(false))}
            loading={save.isPending && save.variables?.another === false}
          >
            Confirmar
          </Button>
        </>
      }
    >
      <FormErrorSummary errors={errors} />
      <div className="stack-sm">
        <FormRow>
          <Field label="Conta de origem" required error={errors.fromAccountId} htmlFor="tr-from">
            <Select
              id="tr-from"
              value={f.fromAccountId}
              onChange={(e) => set({ fromAccountId: e.target.value })}
              placeholder="Selecione"
              options={accOpts}
              invalid={!!errors.fromAccountId}
            />
          </Field>
          <Field label="Conta de destino" required error={errors.toAccountId} htmlFor="tr-to">
            <Select
              id="tr-to"
              value={f.toAccountId}
              onChange={(e) => set({ toAccountId: e.target.value })}
              placeholder="Selecione"
              options={accOpts}
              invalid={!!errors.toAccountId}
            />
          </Field>
        </FormRow>
        <FormRow>
          <Field label="Data" required error={errors.date} hint={futureHint(f.date)}>
            <DateInput
              value={f.date}
              onChange={(v) => set({ date: v })}
              invalid={!!errors.date}
              aria-label="Data"
            />
          </Field>
          <Field label="Valor" required error={errors.value} htmlFor="tr-value">
            <MoneyInput
              id="tr-value"
              value={f.value}
              onChange={(v) => set({ value: v })}
              invalid={!!errors.value}
            />
          </Field>
        </FormRow>
        <Field label="Descrição" required error={errors.description} htmlFor="tr-desc">
          <TextInput
            id="tr-desc"
            value={f.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="Ex.: Reforço de caixa"
            invalid={!!errors.description}
          />
        </Field>
        <FormRow>
          <Field label="Número do documento" htmlFor="tr-doc">
            <TextInput
              id="tr-doc"
              value={f.documentNumber}
              onChange={(e) => set({ documentNumber: e.target.value })}
            />
          </Field>
          <Field label="Responsável" required error={errors.responsibleId} htmlFor="tr-resp">
            <Select
              id="tr-resp"
              value={f.responsibleId}
              onChange={(e) => set({ responsibleId: e.target.value })}
              options={
                active.length
                  ? active.map((m) => ({ value: m.userId, label: m.name }))
                  : [{ value: me.user.id, label: me.user.name }]
              }
              invalid={!!errors.responsibleId}
            />
          </Field>
        </FormRow>
      </div>
    </Modal>
  );
}
