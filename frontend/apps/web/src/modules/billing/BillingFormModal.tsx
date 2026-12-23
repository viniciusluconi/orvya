import { FormErrorSummary, ModalActions } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { FormRow } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Banner,
  Button,
  Checkbox,
  DateInput,
  Field,
  FileDrop,
  IconButton,
  Modal,
  MoneyInput,
  Segmented,
  Spinner,
  Textarea,
  TextInput,
  useToast,
  type AcOption,
} from '@orvya/ui';
import {
  expenseCreateSchema,
  expenseUpdateSchema,
  honoraryCreateSchema,
  honoraryUpdateSchema,
  UPLOAD_LIMITS,
} from '@orvya/shared';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { useMembers } from '@/lib/lookups';
import { todayIso } from '@/lib/format';
import {
  LinkFields,
  linkIds,
  linkOption,
  percentText,
  useContextLinks,
  type Expense,
  type Ref,
} from './shared';
import { useFormErrors } from '@/lib/forms';
import { canViewDocument, viewApiFile } from '@/components/document-viewer';

interface EditRow {
  client: Ref | null;
  responsibleId: string;
  matterId: string | null;
  consultationId: string | null;
  matter: Ref | null;
  consultation: Ref | null;
  description: string;
  kind?: string;
  dueDate?: string | null;
  value?: string | null;
  recurringMonthly?: boolean;
  successPct?: string | null;
  alertOnClose?: boolean;
  date?: string;
  attachments?: Expense['attachments'];
}
type HonRow = {
  dueDate: string | null;
  value: string | null;
  description: string;
  recurringMonthly: boolean;
};
type ExpRow = { date: string | null; value: string | null; description: string; files: File[] };

const TITLES: Record<string, [string, string]> = {
  HONORARY: ['Adicionar honorário', 'Editar honorário'],
  HONORARY_SUCCESS: ['Adicionar honorário com % no êxito', 'Editar honorário com % no êxito'],
  EXPENSE: ['Adicionar despesa', 'Editar despesa'],
};
const ENDPOINT: Record<string, string> = {
  HONORARY: '/honoraries',
  HONORARY_SUCCESS: '/honoraries',
  EXPENSE: '/expenses',
};

/** Os dados da despesa foram gravados, mas o envio dos anexos falhou (resultado parcial). */
class AttachmentUploadError extends Error {
  original: unknown;
  constructor(original: unknown) {
    super('Falha no envio dos anexos.');
    this.original = original;
  }
}

const emptyHon = (): HonRow => ({
  dueDate: todayIso(),
  value: null,
  description: '',
  recurringMonthly: false,
});
const emptyExp = (): ExpRow => ({ date: todayIso(), value: null, description: '', files: [] });

/** Formulário de honorário, honorário com % no êxito e despesa (doc 01 §3.13). */
export default function BillingFormModal({ kind, context, onClose }: QuickAddProps) {
  const toast = useToast();
  const qc = useQueryClient();
  const editId = context.editId;
  const defaults = useContextLinks(context);
  const [link, setLink] = useState<AcOption | null>(defaults.link);
  const [client, setClient] = useState<AcOption | null>(defaults.client);
  const [responsible, setResponsible] = useState<AcOption | null>(defaults.responsible);
  const [hon, setHon] = useState<HonRow[]>([emptyHon()]);
  const [addCount, setAddCount] = useState('1');
  const [success, setSuccess] = useState<{ successPct: string; alertOnClose: boolean; description: string }>({
    successPct: '',
    alertOnClose: false,
    description: '',
  });
  const [expKind, setExpKind] = useState<'CLIENT_EXPENSE' | 'ADVANCE'>('CLIENT_EXPENSE');
  const [exp, setExp] = useState<ExpRow[]>([emptyExp()]);
  const [existingAttachments, setExistingAttachments] = useState<Expense['attachments']>([]);
  const [savedExpenseSignature, setSavedExpenseSignature] = useState('');
  const [savedExpense, setSavedExpense] = useState<unknown>(null);
  const [attachmentPending, setAttachmentPending] = useState(false);
  const { errors, validate, apiError, clear } = useFormErrors();

  const existing = useQuery({
    queryKey: ['billing', 'edit', kind, editId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<EditRow>(`${ENDPOINT[kind]}/${editId}`, undefined, { signal }),
    enabled: !!editId,
  });

  useEffect(() => {
    const r = existing.data;
    if (!r || editor.dirty) return;
    editor.hydrate();
    setLink(linkOption(r));
    setClient(r.client ? { id: r.client.id, label: r.client.name ?? '' } : null);
    setResponsible({ id: r.responsibleId, label: '' });
    if (kind === 'HONORARY')
      setHon([
        {
          dueDate: r.dueDate?.slice(0, 10) ?? null,
          value: r.value ?? null,
          description: r.description,
          recurringMonthly: !!r.recurringMonthly,
        },
      ]);
    if (kind === 'HONORARY_SUCCESS')
      setSuccess({
        successPct: r.successPct ? percentText(r.successPct) : '',
        alertOnClose: !!r.alertOnClose,
        description: r.description,
      });
    if (kind === 'EXPENSE') {
      setExpKind(r.kind as 'CLIENT_EXPENSE' | 'ADVANCE');
      setExp([
        { date: r.date?.slice(0, 10) ?? null, value: r.value ?? null, description: r.description, files: [] },
      ]);
      setExistingAttachments(r.attachments ?? []);
    }
  }, [existing.data, kind]);

  // Nome do responsável ao editar (o registro guarda só o id).
  const { members } = useMembers();
  useEffect(() => {
    if (responsible && !responsible.label) {
      const m = members.find((x) => x.userId === responsible.id);
      if (m) setResponsible({ id: m.userId, label: m.name });
    }
  }, [members, responsible]);

  const common = () => ({
    ...linkIds(link),
    clientId: client?.id ?? '',
    responsibleId: responsible?.id ?? '',
  });

  // O que o cadastro exige, a edição não apaga. O honorário antigo que já estava sem vínculo continua editável.
  const hadLink = !!(existing.data?.matterId || existing.data?.consultationId);
  const honoraryEditSchema = honoraryUpdateSchema.superRefine((v, ctx) => {
    const missing = {
      matterId: hadLink && !v.matterId && !v.consultationId,
      dueDate: kind === 'HONORARY' && !v.dueDate,
      successPct: kind === 'HONORARY_SUCCESS' && !v.successPct,
    };
    for (const [field, empty] of Object.entries(missing))
      if (empty) ctx.addIssue({ code: 'custom', path: [field], message: 'Obrigatório' });
  });

  /** Valida o formulário do tipo atual; `null` quando há erros (o toast de validação já foi exibido). */
  const validBody = (): unknown => {
    if (kind === 'HONORARY') {
      if (editId) {
        const r = hon[0];
        return validate(honoraryEditSchema, {
          dueDate: r.dueDate,
          value: r.value ?? '',
          description: r.description,
          ...common(),
        });
      }
      return validate(honoraryCreateSchema, {
        kind: 'FIXED',
        items: hon.map((r) => ({ ...r, dueDate: r.dueDate ?? '', value: r.value ?? '' })),
        ...common(),
      });
    }
    if (kind === 'HONORARY_SUCCESS') {
      const raw = {
        successPct: success.successPct ? Number(success.successPct.replace(',', '.')) : undefined,
        alertOnClose: success.alertOnClose,
        description: success.description,
        ...common(),
      };
      return editId
        ? validate(honoraryEditSchema, raw)
        : validate(honoraryCreateSchema, { kind: 'SUCCESS_PERCENTAGE', ...raw });
    }
    if (kind === 'EXPENSE') {
      if (editId) {
        const r = exp[0];
        return validate(expenseUpdateSchema, {
          kind: expKind,
          date: r.date ?? '',
          value: r.value ?? '',
          description: r.description,
          ...common(),
        });
      }
      return validate(expenseCreateSchema, {
        kind: expKind,
        items: exp.map((r) => ({ date: r.date ?? '', value: r.value ?? '', description: r.description })),
        ...common(),
      });
    }
    return null;
  };
  const subject = kind === 'EXPENSE' ? (expKind === 'ADVANCE' ? 'adiantamento' : 'despesa') : 'honorário';

  const save = useMutation({
    mutationFn: async (body: unknown): Promise<unknown> => {
      if (kind === 'HONORARY' || kind === 'HONORARY_SUCCESS')
        return editId ? api.put(`/honoraries/${editId}`, body) : api.post('/honoraries', body);
      if (kind === 'EXPENSE') {
        if (editId) {
          const r = exp[0];
          const saved =
            savedExpense && savedExpenseSignature === JSON.stringify(body)
              ? savedExpense
              : await api.put(`/expenses/${editId}`, body);
          setSavedExpense(saved);
          setSavedExpenseSignature(JSON.stringify(body));
          if (r.files.length) {
            const fd = new FormData();
            r.files.forEach((f) => fd.append('files', f));
            try {
              await api.upload(`/expenses/${editId}/attachments`, fd);
              setAttachmentPending(false);
            } catch (error) {
              setAttachmentPending(true);
              throw new AttachmentUploadError(error);
            }
          }
          return saved;
        }
        const files = exp.flatMap((r, i) => r.files.map((f) => [i, f] as const));
        if (!files.length) return api.post('/expenses', body);
        const fd = new FormData();
        fd.append('data', JSON.stringify(body));
        files.forEach(([i, f]) => fd.append(`files.${i}`, f));
        return api.upload('/expenses', fd);
      }
    },
    onMutate: () => toast.loading(`Salvando ${subject}…`),
    onSuccess: (res, _v, id) => {
      const label =
        kind === 'EXPENSE'
          ? expKind === 'ADVANCE'
            ? 'O adiantamento foi salvo.'
            : 'A despesa foi salva.'
          : 'O honorário foi salvo.';
      toast.success(label, { id });
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['financial'] });
      qc.invalidateQueries({ queryKey: ['matters'] });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      context.onSaved?.(res);
      editor.commit();
      onClose();
    },
    // Dados salvos e anexos recusados: resultado parcial (o aviso do formulário orienta a nova tentativa).
    onError: (e, _v, id) =>
      e instanceof AttachmentUploadError
        ? toast.warning('Os dados da despesa foram salvos, mas o envio dos anexos falhou.', {
            id,
            description: errorMessage(e.original),
          })
        : apiError(e, id),
  });
  const submit = () => {
    const body = validBody();
    if (body !== null) save.mutate(body);
  };

  const editor = useEditorGuard(
    { link, client, responsible, hon, success, expKind, exp, existingAttachments },
    save.isPending,
  );
  const requestClose = () => editor.close(onClose);

  const removeAttachment = (index: number, id?: string) => {
    if (!editId) return;
    const query = id ? `?id=${encodeURIComponent(id)}` : '';
    toast
      .promise(api.del<Expense>(`/expenses/${editId}/attachments/${index}${query}`), {
        loading: 'Removendo anexo…',
        success: 'Anexo removido.',
      })
      .then((r) => setExistingAttachments(r?.attachments ?? []))
      .catch(() => undefined);
  };
  const downloadAttachment = (index: number, name: string) =>
    toast
      .promise(api.download(`/expenses/${editId}/attachments/${index}`, undefined, name), {
        loading: 'Baixando anexo…',
        success: 'Anexo baixado.',
      })
      .catch(() => undefined);
  // PDF, Word e imagens abrem no visualizador em tela cheia (17/12/2026); o botão "Baixar" da linha baixa.
  const openAttachment = (index: number, name: string) =>
    canViewDocument(name)
      ? viewApiFile(`/expenses/${editId}/attachments/${index}`, {
          name,
          // Word (.docx): botão Editar no visualizador (desde 17/12/2026).
          edit:
            editId && /\.docx$/i.test(name) ? { type: 'expenseAttachment', id: editId, index } : undefined,
          onSaved: () => void qc.invalidateQueries({ queryKey: ['billing'] }),
        })
      : downloadAttachment(index, name);

  const rowErr = (i: number, k: string) => errors[`items.${i}.${k}`] ?? (editId ? errors[k] : undefined);
  const title = TITLES[kind]?.[editId ? 1 : 0] ?? 'Contratos';
  const accent = kind === 'EXPENSE' ? 'var(--muted-foreground)' : 'var(--primary)';

  const addRows = <T,>(rows: T[], set: (v: T[]) => void, make: () => T) => {
    const n = Math.max(1, Math.min(20, Number(addCount) || 1));
    set([...rows, ...Array.from({ length: n }, make)]);
  };
  const addControl = (onAdd: () => void) =>
    !editId && (
      <div className="row">
        <Button variant="link" size="sm" icon={<Icon name="plus" />} onClick={onAdd}>
          Adicionar linhas
        </Button>
        <TextInput
          aria-label="Quantidade de linhas"
          value={addCount}
          onChange={(e) => setAddCount(e.target.value.replace(/\D/g, '').slice(0, 2))}
          style={{ width: 56 }}
        />
        <span className="muted">{(Number(addCount) || 1) === 1 ? 'linha' : 'linhas'}</span>
      </div>
    );

  return (
    <Modal
      open
      onClose={requestClose}
      title={title}
      accent={accent}
      size={kind === 'HONORARY_SUCCESS' ? undefined : 'xwide'}
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
          disabled={!!editId && !existing.data}
        />
      }
    >
      <FormErrorSummary errors={errors} />
      {attachmentPending && (
        <Banner tone="warning">
          Os dados da despesa foram salvos, mas o envio dos anexos falhou. Salvar tenta enviar os anexos de
          novo.
        </Banner>
      )}
      {editId && existing.isError ? (
        <ErrorCard error={existing.error} onRetry={() => existing.refetch()} />
      ) : editId && existing.isLoading ? (
        <Spinner />
      ) : (
        <div className="stack-sm">
          {/* Ordem de preenchimento: tipo da despesa, a quem se refere (processo, cliente, responsável) e os valores. */}
          {kind === 'EXPENSE' && (
            <Segmented
              value={expKind}
              onChange={setExpKind}
              ariaLabel="Tipo de despesa"
              options={[
                { value: 'CLIENT_EXPENSE', label: 'Despesa' },
                { value: 'ADVANCE', label: 'Adiantamento' },
              ]}
            />
          )}
          <div className="grid-2">
            <LinkFields
              link={link}
              onLink={setLink}
              client={client}
              onClient={setClient}
              responsible={responsible}
              onResponsible={setResponsible}
              errors={errors}
              linkRequired={kind === 'HONORARY' || kind === 'HONORARY_SUCCESS'}
            />
          </div>
          {kind === 'HONORARY' && (
            <>
              {hon.map((r, i) => (
                <FormRow
                  key={i}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '150px 150px minmax(0, 1fr) auto auto',
                    gap: 'var(--space-3)',
                    alignItems: 'end',
                  }}
                >
                  <Field label="Vencimento" required error={rowErr(i, 'dueDate')}>
                    <DateInput
                      value={r.dueDate}
                      onChange={(v) => setHon(hon.map((x, j) => (j === i ? { ...x, dueDate: v } : x)))}
                      invalid={!!rowErr(i, 'dueDate')}
                      aria-label={`Vencimento linha ${i + 1}`}
                    />
                  </Field>
                  <Field label="Valor" required error={rowErr(i, 'value')}>
                    <MoneyInput
                      value={r.value}
                      onChange={(v) => setHon(hon.map((x, j) => (j === i ? { ...x, value: v } : x)))}
                      invalid={!!rowErr(i, 'value')}
                      aria-label={`Valor linha ${i + 1}`}
                    />
                  </Field>
                  <Field label="Descrição" required error={rowErr(i, 'description')}>
                    <TextInput
                      value={r.description}
                      onChange={(e) =>
                        setHon(hon.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))
                      }
                      placeholder="Ex.: Honorários iniciais"
                      invalid={!!rowErr(i, 'description')}
                      aria-label={`Descrição linha ${i + 1}`}
                    />
                  </Field>
                  {!editId ? (
                    <Checkbox
                      label="Repetir mensalmente"
                      checked={r.recurringMonthly}
                      onCheckedChange={(checked) =>
                        setHon(
                          hon.map((x, j) => (j === i ? { ...x, recurringMonthly: checked === true } : x)),
                        )
                      }
                      style={{ marginBottom: 'var(--space-2)' }}
                    />
                  ) : (
                    <span />
                  )}
                  {hon.length > 1 ? (
                    <IconButton
                      label="Remover linha"
                      variant="ghost"
                      onClick={() => setHon(hon.filter((_, j) => j !== i))}
                      size="icon-sm"
                    >
                      <Icon name="trash-alt" />
                    </IconButton>
                  ) : (
                    <span />
                  )}
                </FormRow>
              ))}
              {errors.items && (
                <span className="money-out" role="alert">
                  {errors.items}
                </span>
              )}
              {addControl(() => addRows(hon, setHon, emptyHon))}
              {hon.some((r) => r.recurringMonthly) && (
                <p className="muted" style={{ margin: 0 }}>
                  Linhas com "Repetir mensalmente" geram 12 parcelas mensais.
                </p>
              )}
            </>
          )}

          {kind === 'HONORARY_SUCCESS' && (
            <>
              <FormRow
                style={{
                  display: 'grid',
                  gridTemplateColumns: '180px minmax(0, 1fr)',
                  gap: 'var(--space-3)',
                  alignItems: 'end',
                }}
              >
                <Field label="% de honorário" required error={errors.successPct} htmlFor="bf-pct">
                  <TextInput
                    id="bf-pct"
                    inputMode="decimal"
                    value={success.successPct}
                    onChange={(e) => (
                      clear('successPct'),
                      setSuccess({ ...success, successPct: e.target.value.replace(/[^\d,.]/g, '') })
                    )}
                    placeholder="Ex.: 20"
                    invalid={!!errors.successPct}
                  />
                </Field>
                <Checkbox
                  label="Alertar ao encerrar o processo"
                  checked={success.alertOnClose}
                  onCheckedChange={(checked) => setSuccess({ ...success, alertOnClose: checked === true })}
                  style={{ marginBottom: 'var(--space-2)' }}
                />
              </FormRow>
              <Field label="Descrição" required error={errors.description} htmlFor="bf-desc">
                <Textarea
                  id="bf-desc"
                  rows={3}
                  value={success.description}
                  onChange={(e) => setSuccess({ ...success, description: e.target.value })}
                  placeholder="Ex.: 20% do proveito econômico obtido"
                  invalid={!!errors.description}
                />
              </Field>
            </>
          )}

          {kind === 'EXPENSE' && (
            <>
              {exp.map((r, i) => (
                <div
                  key={i}
                  style={{ border: '1px solid var(--border)', padding: 'var(--space-4)' }}
                  className="stack-sm"
                >
                  <FormRow
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '150px 150px minmax(0, 1fr) auto',
                      gap: 'var(--space-3)',
                      alignItems: 'end',
                    }}
                  >
                    <Field label="Data" required error={rowErr(i, 'date')}>
                      <DateInput
                        value={r.date}
                        onChange={(v) => setExp(exp.map((x, j) => (j === i ? { ...x, date: v } : x)))}
                        invalid={!!rowErr(i, 'date')}
                        aria-label={`Data linha ${i + 1}`}
                      />
                    </Field>
                    <Field label="Valor" required error={rowErr(i, 'value')}>
                      <MoneyInput
                        value={r.value}
                        onChange={(v) => setExp(exp.map((x, j) => (j === i ? { ...x, value: v } : x)))}
                        invalid={!!rowErr(i, 'value')}
                        aria-label={`Valor linha ${i + 1}`}
                      />
                    </Field>
                    <Field label="Descrição" required error={rowErr(i, 'description')}>
                      <TextInput
                        value={r.description}
                        onChange={(e) =>
                          setExp(exp.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))
                        }
                        placeholder={
                          expKind === 'ADVANCE' ? 'Ex.: Adiantamento para custas' : 'Ex.: Custas iniciais'
                        }
                        invalid={!!rowErr(i, 'description')}
                        aria-label={`Descrição linha ${i + 1}`}
                      />
                    </Field>
                    {exp.length > 1 ? (
                      <IconButton
                        label="Remover linha"
                        variant="ghost"
                        onClick={() => setExp(exp.filter((_, j) => j !== i))}
                        size="icon-sm"
                      >
                        <Icon name="trash-alt" />
                      </IconButton>
                    ) : (
                      <span />
                    )}
                  </FormRow>
                  {i === 0 && existingAttachments.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: 'var(--space-5)' }}>
                      {existingAttachments.map((a) => (
                        <li key={a.index} className="row">
                          <Icon name="paperclip" size="xs" />
                          {/* No celular o nome longo do anexo quebra em linhas em vez de passar da largura do modal. */}
                          <Button
                            variant="link"
                            size="sm"
                            className="max-md:h-auto max-md:min-w-0 max-md:text-left max-md:whitespace-normal max-md:[overflow-wrap:anywhere]"
                            onClick={() => void openAttachment(a.index, a.name)}
                          >
                            {a.name}
                          </Button>
                          <IconButton
                            label={`Baixar ${a.name}`}
                            variant="ghost"
                            onClick={() => void downloadAttachment(a.index, a.name)}
                            size="icon-sm"
                          >
                            <Icon name="download" />
                          </IconButton>
                          <IconButton
                            label={`Remover ${a.name}`}
                            variant="ghost"
                            onClick={() => removeAttachment(a.index, a.id)}
                            size="icon-sm"
                          >
                            <Icon name="trash-alt" />
                          </IconButton>
                        </li>
                      ))}
                    </ul>
                  )}
                  <FileDrop
                    files={r.files}
                    onChange={(f) => setExp(exp.map((x, j) => (j === i ? { ...x, files: f } : x)))}
                    {...UPLOAD_LIMITS}
                    label="Carregar documento (comprovante)"
                  />
                </div>
              ))}
              {addControl(() => addRows(exp, setExp, emptyExp))}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
