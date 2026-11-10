import { mergeMatterEdit, type MatterEditField } from './matterEditing';
export type { MatterEditField } from './matterEditing';
import { FormErrorSummary } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Icon,
  IconButton,
  AddLink,
  Autocomplete,
  Button,
  DateInput,
  Field,
  FormStack,
  MaskedInput,
  MoneyInput,
  PageHeader,
  RadioGroup,
  Select,
  Spinner,
  Textarea,
  TextInput,
  useToast,
  useConfirm,
  type AcOption,
} from '@orvya/ui';
import {
  formatCnj,
  formatMatterCourt,
  formatMatterTitle,
  isValidCnj,
  onlyDigits,
  INSTANCE_LABEL,
  INSTANCES,
  MATTER_TYPE_LABEL,
  MATTER_TYPES,
  matterSchema,
  type MatterLookupResult,
} from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { suggest, useMembers } from '@/lib/lookups';
import { ROLE_PAIRS, type MatterDetail } from './types';

type FormValues = z.input<typeof matterSchema>;
type PartyValue = NonNullable<FormValues['parties']>[number];
interface PartyUI {
  contactId?: string | null;
  contactName?: string | null;
  contactLabel?: string;
  roleId?: string | null;
  roleName?: string | null;
  roleLabel?: string;
  isClient: boolean;
  isMainClient?: boolean;
}

/* Colunas da grade do cadastro; abaixo de 56rem de largura útil os campos ficam empilhados. */
const COL_SPAN = {
  2: '@4xl/matter:col-span-2',
  3: '@4xl/matter:col-span-3',
  4: '@4xl/matter:col-span-4',
  6: '@4xl/matter:col-span-6',
  8: '@4xl/matter:col-span-8',
} as const;

const emptyParty = (isClient: boolean): PartyUI => ({
  contactId: null,
  contactName: null,
  roleId: null,
  roleName: null,
  isClient,
  isMainClient: false,
});
const contactOpt = (p: PartyUI): AcOption | null =>
  p.contactId
    ? { id: p.contactId, label: p.contactLabel ?? '' }
    : p.contactName
      ? { id: `new:${p.contactName}`, label: p.contactName }
      : null;
const roleOpt = (p: PartyUI): AcOption | null =>
  p.roleId
    ? { id: p.roleId, label: p.roleLabel ?? '' }
    : p.roleName
      ? { id: `new:${p.roleName}`, label: p.roleName }
      : null;

function mergeLookupParties(current: PartyUI[], found: MatterLookupResult['parties']): PartyUI[] {
  const result = current.filter(party => party.contactId || party.contactName || party.contactLabel || party.roleId || party.roleName);
  for (const party of found) {
    const name = party.contactName.trim().toLocaleLowerCase('pt-BR');
    const existing = result.find(item => (party.contactId && item.contactId === party.contactId) || (item.contactName || item.contactLabel || '').trim().toLocaleLowerCase('pt-BR') === name);
    if (existing) {
      if (!existing.roleId && !existing.roleName) Object.assign(existing, { roleId: party.roleId, roleName: party.roleId ? null : party.roleName, roleLabel: party.roleName ?? '' });
    } else result.push({
      contactId: party.contactId, contactName: party.contactId ? null : party.contactName, contactLabel: party.contactName,
      roleId: party.roleId, roleName: party.roleId ? null : party.roleName, roleLabel: party.roleName ?? '',
      isClient: party.isClient, isMainClient: false,
    });
  }
  if (!result.some(party => party.isClient)) result.unshift(emptyParty(true));
  else if (!result.some(party => party.isClient && party.isMainClient)) result.find(party => party.isClient)!.isMainClient = true;
  if (!result.some(party => !party.isClient)) result.push(emptyParty(false));
  return result;
}

/** Encontra a qualificação oposta (Autor → Réu) pelo id do par ou pela tabela de pares. */
async function findOpposite(role: AcOption): Promise<AcOption | null> {
  const name = ROLE_PAIRS.find(([a, b]) => a === role.label || b === role.label);
  const target = name ? (name[0] === role.label ? name[1] : name[0]) : null;
  const pool = await api.get<AcOption[]>('/suggest', {
    type: 'stakeholder-role',
    q: target ?? '',
    limit: 50,
  });
  const byId = role.oppositeId ? pool.find((r) => r.id === role.oppositeId) : undefined;
  return byId ?? (target ? (pool.find((r) => r.label === target) ?? null) : null);
}

interface MatterFormProps {
  initialMatter?: MatterDetail;
  inline?: boolean;
  field?: MatterEditField;
  fields?: readonly MatterEditField[];
  hideActions?: boolean;
  formId?: string;
  onSaved?: (matter: MatterDetail) => void;
  onCancel?: () => void;
  onSubmittingChange?: (busy: boolean) => void;
}

/** O mesmo formulário atende ao cadastro e à edição dentro do detalhe do processo. */
export default function MatterFormPage({
  initialMatter,
  inline,
  field,
  fields,
  hideActions,
  formId,
  onSaved,
  onCancel,
  onSubmittingChange,
}: MatterFormProps = {}) {
  const { id: routeId } = useParams();
  const id = initialMatter?.id ?? routeId;
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const me = useMe();
  const perms = usePerms();
  const { members } = useMembers();
  const editing = !!id;
  const fromConsultation = sp.get('fromConsultation');
  const [type, setType] = useState<'LAWSUIT' | 'CASE'>(
    (sp.get('type') as 'LAWSUIT' | 'CASE') === 'CASE' ? 'CASE' : 'LAWSUIT',
  );
  const [version, setVersion] = useState<number | null>(null);
  const [court, setCourt] = useState<AcOption | null>(null);
  const [team, setTeam] = useState<AcOption | null>(null);
  const [ready, setReady] = useState(!editing && !fromConsultation && !sp.get('clientId'));

  const form = useForm<FormValues>({
    resolver: (values, context, options) =>
      zodResolver(matterSchema)(
        values.type === 'CASE'
          ? {
              ...values,
              cnjNumber: null,
              tribunalUrl: null,
              claimValue: null,
              convictionValue: null,
              distributedAt: null,
            }
          : values,
        context,
        options,
      ),
    defaultValues: {
      type,
      title: '',
      parties: [emptyParty(true), emptyParty(false)],
      instance: 'FIRST',
      responsibleId: me.user.id,
      visibility: 'PUBLIC',
      cnjNumber: '',
    },
  });
  const { control, register, handleSubmit, setValue, watch, reset, setError, formState } = form;
  const parties = useFieldArray({ control, name: 'parties' });
  const errors = formState.errors as Record<string, any>;
  const visibility = watch('visibility');
  const values = watch();
  const lookup = useMutation({ mutationFn: (body: { cnjNumber: string; courtId?: string | null }) => api.post<MatterLookupResult>('/matters/lookup', body) });
  const lookupRequest = useRef(0);
  useEffect(() => { lookupRequest.current++; return () => { lookupRequest.current++; }; }, [id, type, values.cnjNumber]);
  const editor = useEditorGuard({ values, type, court, team }, formState.isSubmitting || lookup.isPending, ready);

  const existing = useQuery({
    queryKey: ['matters', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<MatterDetail>(`/matters/${id}`, undefined, { signal }),
    enabled: editing && !initialMatter,
  });
  const source = initialMatter ?? existing.data;
  const editable = field ? [field] : fields;
  const show = (key: MatterEditField) => !editable || editable.includes(key);

  useEffect(() => onSubmittingChange?.(formState.isSubmitting), [formState.isSubmitting, onSubmittingChange]);

  useEffect(() => {
    const m = source;
    if (!m || editor.dirty) return;
    editor.hydrate();
    setType(m.type);
    setVersion(m.version);
    setCourt(m.court ? { id: m.court.id, label: `${m.court.code} — ${m.court.name}` } : null);
    setTeam(m.team ? { id: m.team.id, label: m.team.name } : null);
    const ps: PartyUI[] = m.parties.map((p) => ({
      contactId: p.contactId,
      contactLabel: p.contactName,
      roleId: p.roleId,
      roleLabel: p.roleName ?? '',
      isClient: p.isClient,
      isMainClient: p.isMainClient,
    }));
    if (!ps.some((p) => !p.isClient)) ps.push(emptyParty(false));
    reset({
      type: m.type,
      title: m.title,
      parties: ps as FormValues['parties'],
      instance: (m.instance ?? 'FIRST') as FormValues['instance'],
      cnjNumber: m.cnjNumber ? formatCnj(m.cnjNumber) : '',
      courtId: m.courtId,
      courtDivision: formatMatterCourt(m),
      courtBranch: null,
      courtForum: null,
      actionType: m.actionType,
      tribunalUrl: m.tribunalUrl,
      subject: m.subject,
      notes: m.notes,
      claimValue: m.claimValue,
      convictionValue: m.convictionValue,
      distributedAt: m.distributedAt ? m.distributedAt.slice(0, 10) : null,
      responsibleId: m.responsibleId,
      visibility: m.visibility,
      teamId: m.teamId,
    });
    setReady(true);
  }, [source, reset]);

  // Pré-preenchimento: ?clientId (do contato) ou ?fromConsultation (Transformar em processo).
  useEffect(() => {
    if (editing) return;
    let alive = true;
    (async () => {
      try {
        if (fromConsultation) {
          const pre = await api.post<{
            title: string;
            clients: { id: string; name: string }[];
            responsibleId: string;
            notes: string | null;
          }>(`/consultations/${fromConsultation}/convert`, { type });
          if (!alive) return;
          setValue('title', pre.title);
          setValue('responsibleId', pre.responsibleId);
          setValue('notes', pre.notes ?? '');
          setValue('fromConsultationId', fromConsultation);
          setValue('parties', [
            ...pre.clients.map((c, i) => ({
              contactId: c.id,
              contactLabel: c.name,
              roleId: null,
              isClient: true,
              isMainClient: i === 0,
            })),
            emptyParty(false),
          ] as FormValues['parties']);
        } else if (sp.get('clientId')) {
          const c = await api
            .get<{ id: string; name: string }>(`/contacts/${sp.get('clientId')}`)
            .catch(() => null);
          if (alive && c)
            setValue('parties', [
              { contactId: c.id, contactLabel: c.name, roleId: null, isClient: true, isMainClient: true },
              emptyParty(false),
            ] as FormValues['parties']);
        }
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, fromConsultation]);

  useEffect(() => setValue('type', type), [type, setValue]);

  const partyList = (values.parties ?? []) as PartyUI[];
  const generatedTitle = formatMatterTitle(
    partyList.map((p) => ({ name: p.contactName ?? p.contactLabel, roleName: p.roleName ?? p.roleLabel })),
  );
  const indexed = parties.fields.map((f, i) => ({ f, i, p: partyList[i] ?? (f as unknown as PartyUI) }));
  const clients = indexed.filter((x) => x.p.isClient);
  const others = indexed.filter((x) => !x.p.isClient);

  const updateParty = (i: number, patch: Partial<PartyUI>) => {
    const cur = (form.getValues(`parties.${i}`) as PartyUI) ?? emptyParty(false);
    setValue(`parties.${i}`, { ...cur, ...patch } as PartyValue, { shouldValidate: formState.isSubmitted });
  };

  const onClientRole = async (i: number, role: AcOption | null) => {
    updateParty(
      i,
      role
        ? role.id.startsWith('new:')
          ? { roleId: null, roleName: role.label, roleLabel: role.label }
          : { roleId: role.id, roleName: null, roleLabel: role.label }
        : { roleId: null, roleName: null, roleLabel: '' },
    );
    if (!role || role.id.startsWith('new:')) return;
    const opposite = await findOpposite(role).catch(() => null);
    if (!opposite) return;
    // Regra: a qualificação do cliente define a qualificação oposta dos demais envolvidos ainda sem qualificação.
    (form.getValues('parties') as PartyUI[]).forEach((p, idx) => {
      if (!p.isClient && !p.roleId && !p.roleName)
        updateParty(idx, { roleId: opposite.id, roleLabel: opposite.label });
    });
  };

  const createRole = async (name: string): Promise<AcOption | null> => {
    try {
      const r = await api.post<{ id: string; name: string }>('/stakeholder-roles', { name });
      return { id: r.id, label: r.name };
    } catch (e) {
      applyApiErrors(e, null, toast);
      return null;
    }
  };

  const lookupByNumber = async () => {
    if (lookup.isPending || perms.readOnly || !perms.feature('lawsuitSearch') || type !== 'LAWSUIT' || editable) return;
    const before = structuredClone(form.getValues());
    const cnjNumber = onlyDigits(before.cnjNumber ?? '');
    if (!isValidCnj(cnjNumber)) {
      setError('cnjNumber', { message: 'Informe um número CNJ válido para buscar os dados.' }, { shouldFocus: true });
      return;
    }
    form.clearErrors('cnjNumber');
    const request = ++lookupRequest.current;
    const toastId = toast.loading('Buscando dados do processo…');
    try {
      const result = await lookup.mutateAsync({ cnjNumber, courtId: before.courtId });
      if (request !== lookupRequest.current) return toast.dismiss(toastId);
      const fields = ['instance', 'courtDivision', 'actionType', 'subject', 'claimValue', 'distributedAt'] as const;
      for (const key of fields) {
        const value = result[key];
        if (value !== null && value !== '' && form.getValues(key) === before[key])
          setValue(key, value, { shouldDirty: true });
      }
      if (result.court && form.getValues('courtId') === before.courtId) {
        setCourt({ id: result.court.id, label: `${result.court.code} — ${result.court.name}` });
        setValue('courtId', result.court.id, { shouldDirty: true });
      }
      if (result.courtDivision && form.getValues('courtDivision') === result.courtDivision) {
        setValue('courtBranch', null, { shouldDirty: true });
        setValue('courtForum', null, { shouldDirty: true });
      }
      if (result.parties.length && JSON.stringify(form.getValues('parties')) === JSON.stringify(before.parties))
        parties.replace(mergeLookupParties(before.parties as PartyUI[], result.parties) as PartyValue[]);
      toast.success('Os dados encontrados foram preenchidos. Revise os campos antes de salvar.', { id: toastId });
    } catch (error) {
      if (request === lookupRequest.current) applyApiErrors(error, setError, toast, toastId);
      else toast.dismiss(toastId);
    }
  };

  const onSubmit = handleSubmit(async (v) => {
    if (lookup.isPending) return;
    const parsed = v as unknown as z.output<typeof matterSchema>;
    let body = {
      ...parsed,
      type,
      title: generatedTitle,
    };
    if (editable && initialMatter) body = mergeMatterEdit(initialMatter, parsed, editable, generatedTitle);
    const toastId = toast.loading(editing ? 'Salvando alterações do processo…' : 'Adicionando processo…');
    try {
      const saved = editing
        ? await api.put<MatterDetail>(
            `/matters/${id}`,
            body,
            version !== null ? { 'If-Match': String(version) } : undefined,
          )
        : await api.post<MatterDetail>('/matters', body);
      qc.invalidateQueries({ queryKey: ['matters'] });
      if (fromConsultation) qc.invalidateQueries({ queryKey: ['consultations'] });
      toast.success(editing ? 'As alterações foram salvas.' : 'O processo foi adicionado.', { id: toastId });
      editor.commit();
      if (onSaved) onSaved(saved);
      else navigate(`/app/matters/${saved.id}${editing ? '' : '?isNew=true'}`, { replace: true });
    } catch (e) {
      if (initialMatter && e instanceof ApiError && e.code === 'VERSION_CONFLICT')
        qc.invalidateQueries({ queryKey: ['matters', id] });
      applyApiErrors(e, setError, toast, toastId);
    }
  }, onInvalid(toast));

  if (!initialMatter && existing.isError) return <p role="alert">{errorMessage(existing.error)}</p>;
  if ((editing && !initialMatter && existing.isLoading) || !ready) return <Spinner />;
  const isCase = type === 'CASE';
  const title = editing ? 'Editar processo' : 'Adicionar processo';
  const memberOptions = members
    .filter((member) => member.status === 'ACTIVE' || member.userId === source?.responsibleId)
    .map((member) => ({ value: member.userId, label: member.name, disabled: member.status !== 'ACTIVE' }));
  if (source?.responsibleId && !memberOptions.some((option) => option.value === source.responsibleId)) {
    memberOptions.push({
      value: source.responsibleId,
      label: source.responsibleName ?? 'Responsável atual',
      disabled: true,
    });
  }
  const partyErr = (i: number, k: string) => fieldError(errors, `parties.${i}.${k}`);
  // No cadastro completo os campos ocupam uma grade de 12 colunas; na edição de um campo, ficam empilhados.
  const span = (n: keyof typeof COL_SPAN) => (editable ? undefined : COL_SPAN[n]);

  const renderParty = ({ i, p }: { i: number; p: PartyUI }, removable: boolean) => (
    <div
      key={parties.fields[i].id}
      className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_36px] items-start gap-4 max-md:grid-cols-[1fr_36px] max-md:[&>:nth-child(2)]:col-[1]"
    >
      <Field error={partyErr(i, 'contactId')}>
        <Autocomplete
          aria-label={p.isClient ? 'Cliente' : 'Nome do envolvido'}
          placeholder={p.isClient ? 'Digite o nome do cliente' : 'Digite o nome do envolvido'}
          value={contactOpt(p)}
          invalid={!!partyErr(i, 'contactId')}
          creatable
          load={suggest('contact')}
          onChange={(o) =>
            updateParty(
              i,
              o
                ? o.id.startsWith('new:')
                  ? { contactId: null, contactName: o.label, contactLabel: o.label }
                  : { contactId: o.id, contactName: null, contactLabel: o.label }
                : { contactId: null, contactName: null, contactLabel: '' },
            )
          }
        />
        {p.isClient && p.isMainClient && clients.length > 1 && (
          <span className="text-sm text-muted-foreground">Cliente principal</span>
        )}
      </Field>
      <Field error={partyErr(i, 'roleId')}>
        <Autocomplete
          aria-label="Qualificação"
          placeholder="Qualificação"
          value={roleOpt(p)}
          invalid={!!partyErr(i, 'roleId')}
          creatable
          onCreate={createRole}
          load={suggest('stakeholder-role')}
          onChange={(o) =>
            p.isClient
              ? onClientRole(i, o)
              : updateParty(
                  i,
                  o
                    ? { roleId: o.id, roleName: null, roleLabel: o.label }
                    : { roleId: null, roleName: null, roleLabel: '' },
                )
          }
        />
      </Field>
      {removable ? (
        <IconButton
          label="Remover linha"
          variant="ghost"
          className="mt-0.5"
          onClick={() => parties.remove(i)}
          size="icon-sm"
        >
          <Icon name="delete" size={16} color="var(--primary-text)" />
        </IconButton>
      ) : (
        <span />
      )}
    </div>
  );

  return (
    <>
      {!inline && <PageHeader title={title} />}
      <form
        id={formId ?? (inline ? 'matter-inline-form' : undefined)}
        aria-label={inline ? 'Editar dados do processo' : undefined}
        className={inline ? undefined : '@container/matter w-full'}
        onSubmit={onSubmit}
        noValidate
        onKeyDown={
          inline
            ? (event) => {
                if (event.defaultPrevented) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!formState.isSubmitting && onCancel) void editor.close(onCancel);
                }
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  event.currentTarget.requestSubmit();
                }
              }
            : undefined
        }
      >
        <FormErrorSummary errors={formState.errors} />
        <fieldset
          disabled={formState.isSubmitting}
          className={inline ? 'm-0 min-w-0 border-0 p-0' : undefined}
          style={!inline ? { border: 0, padding: 0, margin: 0, minWidth: 0 } : undefined}
        >
          <FormStack
            className={editable ? undefined : 'grid grid-cols-1 gap-x-6 gap-y-5 @4xl/matter:grid-cols-12'}
          >
            {show('type') && (
              <Field label="Tipo de processo" required error={fieldError(errors, 'type')} className={span(4)}>
                <RadioGroup
                  value={type}
                  options={MATTER_TYPES.map((value) => ({ value, label: MATTER_TYPE_LABEL[value] }))}
                  onChange={async (value) => {
                    if (
                      editing &&
                      value === 'CASE' &&
                      type !== 'CASE' &&
                      !(await confirm({
                        title: 'Alterar para extrajudicial?',
                        message:
                          'Ao salvar, o número CNJ, o link no tribunal, a distribuição e os valores judiciais serão removidos. As partes, atividades e documentos serão mantidos.',
                        confirmLabel: 'Alterar tipo',
                      }))
                    )
                      return;
                    setType(value as 'LAWSUIT' | 'CASE');
                  }}
                />
              </Field>
            )}

            {show('parties') && (
              <>
                <Field label="Clientes" required error={fieldError(errors, 'parties')} className={span(6)}>
                  <div className="flex flex-col gap-3">
                    {clients.map((x) => renderParty(x, clients.length > 1))}
                    <div>
                      <AddLink onClick={() => parties.append(emptyParty(true) as PartyValue)}>
                        Adicionar cliente
                      </AddLink>
                    </div>
                  </div>
                </Field>

                <Field label="Outros envolvidos" className={span(6)}>
                  <div className="flex flex-col gap-3">
                    {others.map((x) => renderParty(x, true))}
                    <div>
                      <AddLink onClick={() => parties.append(emptyParty(false) as PartyValue)}>
                        Adicionar envolvido
                      </AddLink>
                    </div>
                  </div>
                </Field>
              </>
            )}

            {!isCase && (
              <>
                {show('instance') && (
                  <Field label="Instância" htmlFor="m-inst" className={span(2)}>
                    <Select
                      id="m-inst"
                      options={INSTANCES.map((i) => ({ value: i, label: INSTANCE_LABEL[i] }))}
                      {...register('instance')}
                    />
                  </Field>
                )}
                {show('cnjNumber') && (
                  <Field
                    label="Número"
                    error={fieldError(errors, 'cnjNumber')}
                    htmlFor="m-cnj"
                    className={span(4)}
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <Controller
                          control={control}
                          name="cnjNumber"
                          render={({ field }) => (
                            <MaskedInput
                              id="m-cnj"
                              mask="cnj"
                              placeholder="Digite o número do processo"
                              invalid={!!errors.cnjNumber}
                              value={field.value ?? ''}
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </div>
                      {!editable && perms.feature('lawsuitSearch') && (
                        <IconButton label={lookup.isPending ? 'Buscando dados...' : 'Buscar dados'} variant="outline" size="icon" loading={lookup.isPending} disabled={perms.readOnly || !values.cnjNumber?.trim()} onClick={lookupByNumber}>
                          {/* https://www.svgrepo.com/show/345174/stars.svg */}
                          <svg viewBox="0 0 16 16" fill="currentColor" className="size-5 text-primary-text" aria-hidden="true" focusable="false">
                            <path d="M7.657 6.247c.11-.33.576-.33.686 0l.645 1.937a2.89 2.89 0 0 0 1.829 1.828l1.936.645c.33.11.33.576 0 .686l-1.937.645a2.89 2.89 0 0 0-1.828 1.829l-.645 1.936a.361.361 0 0 1-.686 0l-.645-1.937a2.89 2.89 0 0 0-1.828-1.828l-1.937-.645a.361.361 0 0 1 0-.686l1.937-.645a2.89 2.89 0 0 0 1.828-1.828l.645-1.937zM3.794 1.148a.217.217 0 0 1 .412 0l.387 1.162c.173.518.579.924 1.097 1.097l1.162.387a.217.217 0 0 1 0 .412l-1.162.387A1.734 1.734 0 0 0 4.593 5.69l-.387 1.162a.217.217 0 0 1-.412 0L3.407 5.69A1.734 1.734 0 0 0 2.31 4.593l-1.162-.387a.217.217 0 0 1 0-.412l1.162-.387A1.734 1.734 0 0 0 3.407 2.31l.387-1.162zM10.863.099a.145.145 0 0 1 .274 0l.258.774c.115.346.386.617.732.732l.774.258a.145.145 0 0 1 0 .274l-.774.258a1.156 1.156 0 0 0-.732.732l-.258.774a.145.145 0 0 1-.274 0l-.258-.774a1.156 1.156 0 0 0-.732-.732L9.1 2.137a.145.145 0 0 1 0-.274l.774-.258c.346-.115.617-.386.732-.732L10.863.1z" />
                          </svg>
                        </IconButton>
                      )}
                    </div>
                  </Field>
                )}
                {show('courtId') && (
                  <Field label="Tribunal" error={fieldError(errors, 'courtId')} className={span(6)}>
                    <Autocomplete
                      aria-label="Tribunal"
                      placeholder="Selecione um tribunal..."
                      value={court}
                      load={suggest('court')}
                      onChange={(o) => {
                        setCourt(o);
                        setValue('courtId', o?.id ?? null);
                      }}
                    />
                  </Field>
                )}
                {show('courtDivision') && (
                  <Field label="Juízo" htmlFor="m-court" className={span(6)}>
                    <TextInput id="m-court" placeholder="Digite o juízo" {...register('courtDivision')} />
                  </Field>
                )}
                {show('actionType') && (
                  <Field label="Ação" className={span(6)}>
                    <Controller
                      control={control}
                      name="actionType"
                      render={({ field }) => (
                        <Autocomplete
                          aria-label="Ação"
                          placeholder="Digite o tipo de ação"
                          creatable
                          value={field.value ? { id: field.value, label: field.value } : null}
                          load={suggest('action-type')}
                          onChange={(o) => field.onChange(o?.label ?? null)}
                        />
                      )}
                    />
                  </Field>
                )}
                {show('tribunalUrl') && (
                  <Field
                    label="Link no tribunal"
                    error={fieldError(errors, 'tribunalUrl')}
                    htmlFor="m-url"
                    className={span(6)}
                  >
                    <TextInput
                      id="m-url"
                      placeholder="https://"
                      invalid={!!errors.tribunalUrl}
                      {...register('tribunalUrl')}
                    />
                  </Field>
                )}
                {show('claimValue') && (
                  <Field label="Valor da causa" error={fieldError(errors, 'claimValue')} className={span(2)}>
                    <Controller
                      control={control}
                      name="claimValue"
                      render={({ field }) => (
                        <MoneyInput
                          aria-label="Valor da causa"
                          value={field.value as string | null}
                          onChange={field.onChange}
                        />
                      )}
                    />
                  </Field>
                )}
                {show('distributedAt') && (
                  <Field
                    label="Distribuído em"
                    error={fieldError(errors, 'distributedAt')}
                    className={span(2)}
                  >
                    <Controller
                      control={control}
                      name="distributedAt"
                      render={({ field }) => (
                        <DateInput
                          aria-label="Distribuído em"
                          value={field.value as string | null}
                          onChange={field.onChange}
                        />
                      )}
                    />
                  </Field>
                )}
                {show('convictionValue') && (
                  <Field
                    label="Valor da condenação"
                    error={fieldError(errors, 'convictionValue')}
                    className={span(2)}
                  >
                    <Controller
                      control={control}
                      name="convictionValue"
                      render={({ field }) => (
                        <MoneyInput
                          aria-label="Valor da condenação"
                          value={field.value as string | null}
                          onChange={field.onChange}
                        />
                      )}
                    />
                  </Field>
                )}
                {show('subject') && (
                  <Field label="Objeto" htmlFor="m-subject" className={span(6)}>
                    <Textarea
                      id="m-subject"
                      rows={3}
                      placeholder="Descreva o objeto da ação"
                      {...register('subject')}
                    />
                  </Field>
                )}
              </>
            )}

            {isCase && show('subject') && (
              <Field label="Descrição" htmlFor="m-desc" className={span(6)}>
                <Textarea
                  id="m-desc"
                  rows={4}
                  placeholder="Descreva o processo extrajudicial"
                  {...register('subject')}
                />
              </Field>
            )}

            {show('notes') && (
              <Field label="Observações" htmlFor="m-notes" className={span(6)}>
                <Textarea id="m-notes" rows={isCase ? 4 : 3} {...register('notes')} />
              </Field>
            )}

            {show('responsibleId') && (
              <Field
                label="Responsável"
                required
                error={fieldError(errors, 'responsibleId')}
                htmlFor="m-resp"
                className={span(4)}
              >
                {memberOptions.length > 8 ? (
                  <Autocomplete
                    id="m-resp"
                    aria-label="Responsável"
                    invalid={!!errors.responsibleId}
                    value={
                      values.responsibleId
                        ? {
                            id: values.responsibleId,
                            label:
                              memberOptions.find((m) => m.value === values.responsibleId)?.label ??
                              source?.responsibleName ??
                              'Responsável',
                          }
                        : null
                    }
                    onChange={(option) =>
                      setValue('responsibleId', option?.id ?? '', {
                        shouldDirty: true,
                        shouldValidate: formState.isSubmitted,
                      })
                    }
                    load={async (q) =>
                      memberOptions
                        .filter(
                          (m) =>
                            !m.disabled &&
                            m.label.toLocaleLowerCase('pt-BR').includes(q.toLocaleLowerCase('pt-BR')),
                        )
                        .map((m) => ({ id: m.value, label: m.label }))
                    }
                    placeholder="Pesquisar responsável"
                  />
                ) : (
                  <Select
                    id="m-resp"
                    invalid={!!errors.responsibleId}
                    placeholder="Selecione"
                    options={memberOptions}
                    {...register('responsibleId')}
                  />
                )}
              </Field>
            )}

            {show('visibility') && (
              <Field label="Acesso" error={fieldError(errors, 'teamId')} className={span(8)}>
                <Controller
                  control={control}
                  name="visibility"
                  render={({ field }) => (
                    <RadioGroup
                      value={field.value}
                      onChange={field.onChange}
                      options={[
                        { value: 'PUBLIC', label: 'Todos do escritório' },
                        { value: 'PRIVATE', label: 'Acesso privado' },
                        { value: 'TEAM', label: 'Equipe selecionada' },
                      ]}
                    />
                  )}
                />
                {visibility === 'TEAM' && (
                  <div style={{ marginTop: 'var(--space-3)' }}>
                    <Autocomplete
                      aria-label="Equipe"
                      placeholder="Selecione a equipe"
                      invalid={!!errors.teamId}
                      value={team}
                      load={suggest('team')}
                      onChange={(o) => {
                        setTeam(o);
                        setValue('teamId', o?.id ?? null);
                      }}
                    />
                  </div>
                )}
              </Field>
            )}
          </FormStack>
        </fieldset>
        {!hideActions && (
          <div className="form-actions">
            <Button
              variant={inline ? 'outline' : 'link'}
              disabled={formState.isSubmitting}
              onClick={() => editor.close(() => (onCancel ? onCancel() : navigate(-1)))}
            >
              Cancelar
            </Button>
            <Button type="submit" loading={formState.isSubmitting} disabled={lookup.isPending}>
              Salvar
            </Button>
          </div>
        )}
      </form>
    </>
  );
}
