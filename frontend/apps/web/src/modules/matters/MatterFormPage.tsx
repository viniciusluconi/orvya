import { hiddenFieldErrors, mergeMatterEdit, type MatterEditField } from './matterEditing';
export type { MatterEditField } from './matterEditing';
import { FormErrorSummary } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { cn } from '@orvya/ui/lib/utils';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  Card,
  Checkbox,
  DateInput,
  Field,
  FormSection,
  FormStack,
  MaskedInput,
  MoneyInput,
  PageHeader,
  RadioGroup,
  Select,
  PageLoading,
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
  matterPartyPole,
  onlyDigits,
  INSTANCE_LABEL,
  INSTANCES,
  MATTER_TYPE_LABEL,
  MATTER_TYPES,
  matterFieldsSchema,
  matterSchema,
  type MatterLookupResult,
  type MatterPartyPole,
} from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError } from '@/lib/api';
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
  pole: MatterPartyPole;
  isClient: boolean;
  isMainClient?: boolean;
}

/*
 * Linhas do cadastro completo, com as colunas na medida de cada campo a partir de 56rem de largura útil (abaixo disso os
 * campos ficam empilhados): o número do processo com o CNJ e o "Buscar dados" lado a lado, instância, distribuição e
 * valores estreitos; tribunal, juízo, link e os textos (assunto e observações) dividem o resto da largura. Na primeira
 * linha a sobra fica no fim, sem esticar nenhum campo.
 */
const ROW = 'grid grid-cols-1 items-start gap-x-4 gap-y-4';
const ROWS = {
  identification: '@4xl/matter:grid-cols-[max-content_minmax(0,26rem)_9rem_10.5rem]',
  court: '@4xl/matter:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,3fr)]',
  values: '@4xl/matter:grid-cols-[12rem_12rem_minmax(0,1fr)]',
  texts: '@4xl/matter:grid-cols-2',
  owner: '@4xl/matter:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]',
} as const;

/** Moldura do cadastro completo: na página, o cartão compartilhado; na gaveta, só o contêiner das grades. */
function FormFrame({ framed, children }: { framed: boolean; children: ReactNode }) {
  const content = <div className="@container/matter min-w-0">{children}</div>;
  return framed ? <Card>{content}</Card> : content;
}

/** Polos editáveis no cadastro; terceiros só aparecem quando a busca no tribunal os traz. */
const POLES = ['ACTIVE', 'PASSIVE'] as const;
const POLE_LABEL: Record<MatterPartyPole, string> = {
  ACTIVE: 'Polo ativo',
  PASSIVE: 'Polo passivo',
  THIRD: 'Terceiros interessados',
};
const POLE_NAME: Record<MatterPartyPole, string> = {
  ACTIVE: 'polo ativo',
  PASSIVE: 'polo passivo',
  THIRD: 'terceiros',
};

const emptyParty = (
  pole: MatterPartyPole,
  role?: Pick<PartyUI, 'roleId' | 'roleName' | 'roleLabel'>,
): PartyUI => ({
  contactId: null,
  contactName: null,
  roleId: role?.roleId ?? null,
  roleName: role?.roleName ?? null,
  roleLabel: role?.roleLabel ?? '',
  pole,
  isClient: false,
  isMainClient: false,
});
const hasRole = (p: PartyUI) => !!(p.roleId || p.roleName);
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

/** Registros antigos sem polo: a qualificação decide; sem ela, o cliente fica no ativo e os demais no passivo. */
const partyPole = (p: {
  pole?: MatterPartyPole | null;
  roleName?: string | null;
  isClient: boolean;
}): MatterPartyPole => p.pole ?? matterPartyPole(p.roleName) ?? (p.isClient ? 'ACTIVE' : 'PASSIVE');

/** Garante uma linha (vazia) em cada polo editável. */
const withEmptyPoles = (parties: PartyUI[]): PartyUI[] => [
  ...parties,
  ...POLES.filter((pole) => !parties.some((p) => p.pole === pole)).map((pole) => emptyParty(pole)),
];

function mergeLookupParties(current: PartyUI[], found: MatterLookupResult['parties']): PartyUI[] {
  const result = current.filter(
    (party) => party.contactId || party.contactName || party.contactLabel || hasRole(party),
  );
  for (const party of found) {
    const name = party.contactName.trim().toLocaleLowerCase('pt-BR');
    const existing = result.find(
      (item) =>
        (party.contactId && item.contactId === party.contactId) ||
        (item.contactName || item.contactLabel || '').trim().toLocaleLowerCase('pt-BR') === name,
    );
    const pole = partyPole({ pole: party.pole, roleName: party.roleName, isClient: party.isClient });
    if (existing) {
      if (!hasRole(existing))
        Object.assign(existing, {
          roleId: party.roleId,
          roleName: party.roleId ? null : party.roleName,
          roleLabel: party.roleName ?? '',
          pole,
        });
    } else
      result.push({
        contactId: party.contactId,
        contactName: party.contactId ? null : party.contactName,
        contactLabel: party.contactName,
        roleId: party.roleId,
        roleName: party.roleId ? null : party.roleName,
        roleLabel: party.roleName ?? '',
        pole,
        isClient: party.isClient,
        isMainClient: false,
      });
  }
  return withEmptyPoles(result);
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

/**
 * O mesmo formulário atende ao cadastro e à edição dentro do detalhe do processo. O cadastro começa pelo tipo e pelo
 * número (a busca no tribunal preenche os demais campos); as partes entram por polo, clientes ou não, e o responsável
 * é um usuário ou uma equipe.
 */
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
  // Cadastro aberto pela página da publicação sem processo: o número dela já vem preenchido e, ao salvar, a tela volta
  // para a publicação, que o salvamento vinculou pelo número. Só endereços do próprio app.
  const cnjParam = !editing && !fromConsultation ? onlyDigits(sp.get('cnj') ?? '') : '';
  const returnTo = !editing && /^\/app\/[\w-]/.test(sp.get('returnTo') ?? '') ? sp.get('returnTo') : null;
  const [type, setType] = useState<'LAWSUIT' | 'CASE'>(
    (sp.get('type') as 'LAWSUIT' | 'CASE') === 'CASE' ? 'CASE' : 'LAWSUIT',
  );
  const [version, setVersion] = useState<number | null>(null);
  const [court, setCourt] = useState<AcOption | null>(null);
  const [team, setTeam] = useState<AcOption | null>(null);
  const [responsible, setResponsible] = useState<AcOption | null>({
    id: me.user.id,
    label: me.user.name,
    kind: 'USER',
  });
  const [ready, setReady] = useState(!editing && !fromConsultation && !sp.get('clientId'));
  // Falha ao trazer o atendimento ou o contato de origem: sem o aviso, o cadastro abria vazio e salvava sem o vínculo.
  const [prefillError, setPrefillError] = useState<unknown>(null);
  const [prefillAttempt, setPrefillAttempt] = useState(0);
  const editable = field ? [field] : fields;
  const show = (key: MatterEditField) => !editable || editable.includes(key);
  // O acesso que a gaveta não mostra vai como está gravado: não é conferido aqui (a equipe pode ter sido excluída).
  const hidden = show('visibility') ? {} : { visibility: 'PUBLIC' as const };
  const partiesUntouched = field ? field !== 'parties' : !!fields && !fields.includes('parties');

  const form = useForm<FormValues>({
    resolver: (values, context, options) =>
      zodResolver(partiesUntouched ? matterFieldsSchema : matterSchema)(
        values.type === 'CASE'
          ? {
              ...values,
              ...hidden,
              cnjNumber: null,
              tribunalUrl: null,
              claimValue: null,
              convictionValue: null,
              distributedAt: null,
            }
          : { ...values, ...hidden },
        context,
        options,
      ),
    defaultValues: {
      type,
      title: '',
      parties: [emptyParty('ACTIVE'), emptyParty('PASSIVE')],
      instance: 'FIRST',
      responsibleId: me.user.id,
      responsibleTeamId: null,
      visibility: 'PUBLIC',
      cnjNumber: isValidCnj(cnjParam) ? formatCnj(cnjParam) : '',
    },
  });
  const { control, register, handleSubmit, setValue, watch, reset, setError, formState } = form;
  const parties = useFieldArray({ control, name: 'parties' });
  const errors = formState.errors as Record<string, any>;
  const visibility = watch('visibility');
  const values = watch();
  const lookup = useMutation({
    mutationFn: (body: { cnjNumber: string; courtId?: string | null }) =>
      api.post<MatterLookupResult>('/matters/lookup', body),
  });
  const lookupRequest = useRef(0);
  useEffect(() => {
    lookupRequest.current++;
    return () => {
      lookupRequest.current++;
    };
  }, [id, type, values.cnjNumber]);
  const editor = useEditorGuard(
    { values, type, court, team, responsible },
    formState.isSubmitting || lookup.isPending,
    ready,
  );

  const existing = useQuery({
    queryKey: ['matters', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<MatterDetail>(`/matters/${id}`, undefined, { signal }),
    enabled: editing && !initialMatter,
  });
  const source = initialMatter ?? existing.data;

  useEffect(() => onSubmittingChange?.(formState.isSubmitting), [formState.isSubmitting, onSubmittingChange]);

  useEffect(() => {
    const m = source;
    if (!m || editor.dirty) return;
    editor.hydrate();
    setType(m.type);
    setVersion(m.version);
    setCourt(m.court ? { id: m.court.id, label: m.court.code } : null);
    setTeam(m.team ? { id: m.team.id, label: m.team.name } : null);
    setResponsible(
      m.responsibleTeam
        ? { id: m.responsibleTeam.id, label: m.responsibleTeam.name, sublabel: 'Equipe', kind: 'TEAM' }
        : m.responsibleId
          ? { id: m.responsibleId, label: m.responsibleName ?? 'Responsável', kind: 'USER' }
          : null,
    );
    const ps: PartyUI[] = m.parties.map((p) => ({
      contactId: p.contactId,
      contactLabel: p.contactName,
      roleId: p.roleId,
      roleLabel: p.roleName ?? '',
      pole: partyPole(p),
      isClient: p.isClient,
      isMainClient: p.isMainClient,
    }));
    reset({
      type: m.type,
      title: m.title,
      parties: withEmptyPoles(ps) as FormValues['parties'],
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
      responsibleTeamId: m.responsibleTeamId,
      visibility: m.visibility,
      teamId: m.teamId,
      ...(typeof m.judicialSecrecy === 'boolean' ? { judicialSecrecy: m.judicialSecrecy } : {}),
    });
    setReady(true);
  }, [source, reset]);

  // Pré-preenchimento: ?clientId (do contato) ou ?fromConsultation (Transformar em processo). O cliente entra no polo
  // ativo; se for o outro polo, a linha pode ser movida.
  useEffect(() => {
    if (editing) return;
    let alive = true;
    setPrefillError(null);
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
          setValue('responsibleTeamId', null);
          setResponsible({
            id: pre.responsibleId,
            label: pre.responsibleId === me.user.id ? me.user.name : '',
            kind: 'USER',
          });
          setValue('notes', pre.notes ?? '');
          setValue('fromConsultationId', fromConsultation);
          setValue(
            'parties',
            withEmptyPoles(
              pre.clients.map((c, i) => ({
                contactId: c.id,
                contactLabel: c.name,
                roleId: null,
                pole: 'ACTIVE',
                isClient: true,
                isMainClient: i === 0,
              })),
            ) as FormValues['parties'],
          );
        } else if (sp.get('clientId')) {
          const c = await api.get<{ id: string; name: string }>(`/contacts/${sp.get('clientId')}`);
          if (alive)
            setValue(
              'parties',
              withEmptyPoles([
                {
                  contactId: c.id,
                  contactLabel: c.name,
                  roleId: null,
                  pole: 'ACTIVE',
                  isClient: true,
                  isMainClient: true,
                },
              ]) as FormValues['parties'],
            );
        }
        if (alive) setReady(true);
      } catch (error) {
        if (alive) setPrefillError(error);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, fromConsultation, prefillAttempt]);

  useEffect(() => setValue('type', type), [type, setValue]);

  const partyList = (values.parties ?? []) as PartyUI[];
  const generatedTitle = formatMatterTitle(
    partyList.map((p) => ({
      name: p.contactName ?? p.contactLabel,
      roleName: p.roleName ?? p.roleLabel,
      pole: p.pole,
    })),
  );
  const indexed = parties.fields.map((f, i) => ({ i, p: partyList[i] ?? (f as unknown as PartyUI) }));
  const byPole = (pole: MatterPartyPole) => indexed.filter((x) => x.p.pole === pole);
  const thirdParties = byPole('THIRD');

  const updateParty = (i: number, patch: Partial<PartyUI>) => {
    const cur = (form.getValues(`parties.${i}`) as PartyUI) ?? emptyParty('PASSIVE');
    setValue(`parties.${i}`, { ...cur, ...patch } as PartyValue, {
      shouldDirty: true,
      shouldValidate: formState.isSubmitted,
    });
  };

  /** Qualificação escolhida: as linhas do polo oposto ainda sem qualificação recebem a oposta (Autor → Réu). */
  const onRole = async (i: number, role: AcOption | null) => {
    updateParty(
      i,
      role
        ? role.id.startsWith('new:')
          ? { roleId: null, roleName: role.label, roleLabel: role.label }
          : { roleId: role.id, roleName: null, roleLabel: role.label }
        : { roleId: null, roleName: null, roleLabel: '' },
    );
    const pole = (form.getValues(`parties.${i}`) as PartyUI).pole;
    if (!role || role.id.startsWith('new:') || pole === 'THIRD') return;
    const opposite = await findOpposite(role).catch(() => null);
    if (!opposite) return;
    (form.getValues('parties') as PartyUI[]).forEach((p, idx) => {
      if (p.pole !== pole && p.pole !== 'THIRD' && !hasRole(p))
        updateParty(idx, { roleId: opposite.id, roleLabel: opposite.label });
    });
  };

  /** Nova linha no polo, já com a qualificação usada nele (vários autores, vários réus). */
  const addParty = (pole: MatterPartyPole) => {
    const model = (form.getValues('parties') as PartyUI[]).find((p) => p.pole === pole && hasRole(p));
    parties.append(emptyParty(pole, model) as PartyValue);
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
    if (
      lookup.isPending ||
      perms.readOnly ||
      !perms.feature('lawsuitSearch') ||
      type !== 'LAWSUIT' ||
      editable
    )
      return;
    const before = structuredClone(form.getValues());
    const cnjNumber = onlyDigits(before.cnjNumber ?? '');
    if (!isValidCnj(cnjNumber)) {
      setError(
        'cnjNumber',
        { message: 'Informe um número CNJ válido para buscar os dados.' },
        { shouldFocus: true },
      );
      return;
    }
    form.clearErrors('cnjNumber');
    const request = ++lookupRequest.current;
    const toastId = toast.loading('Buscando dados do processo…');
    try {
      const result = await lookup.mutateAsync({ cnjNumber, courtId: before.courtId });
      if (request !== lookupRequest.current) return toast.dismiss(toastId);
      const fields = [
        'instance',
        'courtDivision',
        'actionType',
        'subject',
        'claimValue',
        'distributedAt',
      ] as const;
      for (const key of fields) {
        const value = result[key];
        if (value !== null && value !== '' && form.getValues(key) === before[key])
          setValue(key, value, { shouldDirty: true });
      }
      if (result.court && form.getValues('courtId') === before.courtId) {
        setCourt({ id: result.court.id, label: result.court.code });
        setValue('courtId', result.court.id, { shouldDirty: true });
      }
      if (result.courtDivision && form.getValues('courtDivision') === result.courtDivision) {
        setValue('courtBranch', null, { shouldDirty: true });
        setValue('courtForum', null, { shouldDirty: true });
      }
      if (
        result.parties.length &&
        JSON.stringify(form.getValues('parties')) === JSON.stringify(before.parties)
      )
        parties.replace(mergeLookupParties(before.parties as PartyUI[], result.parties) as PartyValue[]);
      toast.success('Os dados encontrados foram preenchidos. Revise os campos antes de salvar.', {
        id: toastId,
      });
    } catch (error) {
      if (request === lookupRequest.current) applyApiErrors(error, setError, toast, toastId);
      else toast.dismiss(toastId);
    }
  };

  const invalid = (found: Record<string, { message?: string } | undefined>) => {
    const messages = Object.fromEntries(Object.entries(found).map(([key, error]) => [key, error?.message]));
    const elsewhere = editable ? hiddenFieldErrors(messages, editable) : null;
    if (elsewhere) toast.error(elsewhere);
    else onInvalid(toast)();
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
      else if (returnTo) {
        qc.invalidateQueries({ queryKey: ['publications'] });
        navigate(returnTo, { replace: true });
      } else navigate(`/app/matters/${saved.id}${editing ? '' : '?isNew=true'}`, { replace: true });
    } catch (e) {
      if (initialMatter && e instanceof ApiError && e.code === 'VERSION_CONFLICT')
        qc.invalidateQueries({ queryKey: ['matters', id] });
      const elsewhere =
        editable && e instanceof ApiError && e.code === 'VALIDATION_ERROR'
          ? hiddenFieldErrors(e.fieldErrors, editable)
          : null;
      if (elsewhere) toast.error(elsewhere, { id: toastId });
      else applyApiErrors(e, setError, toast, toastId);
    }
  }, invalid);

  if (!initialMatter && existing.isError)
    return (
      <ErrorCard
        title="Não foi possível carregar o processo."
        error={existing.error}
        onRetry={existing.refetch}
      />
    );
  if (prefillError)
    return (
      <ErrorCard
        title={
          fromConsultation
            ? 'Não foi possível carregar o atendimento.'
            : 'Não foi possível carregar o contato.'
        }
        error={prefillError}
        onRetry={() => setPrefillAttempt((n) => n + 1)}
      />
    );
  if ((editing && !initialMatter && existing.isLoading) || !ready)
    return inline ? <Spinner /> : <PageLoading />;
  const isCase = type === 'CASE';
  const title = editing ? 'Editar processo' : 'Adicionar processo';
  const partyErr = (i: number, k: string) => fieldError(errors, `parties.${i}.${k}`);
  // Responsável vindo só com o id (atendimento convertido): o nome sai da lista de membros.
  const responsibleValue =
    responsible && !responsible.label
      ? { ...responsible, label: members.find((m) => m.userId === responsible.id)?.name ?? 'Responsável' }
      : responsible;

  const renderParty = ({ i, p }: { i: number; p: PartyUI }, n: number, removable: boolean) => {
    const where = `${n} do ${POLE_NAME[p.pole]}`;
    const target: MatterPartyPole = p.pole === 'ACTIVE' ? 'PASSIVE' : 'ACTIVE';
    return (
      <div
        key={parties.fields[i].id}
        className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_auto_auto] items-start gap-2 max-sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] max-sm:[&>:nth-child(2)]:col-span-4 max-sm:[&>:nth-child(2)]:row-start-2"
      >
        <Field error={partyErr(i, 'contactId')}>
          <Autocomplete
            aria-label={`Parte ${where}`}
            placeholder="Nome da parte"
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
        </Field>
        <Field error={partyErr(i, 'roleId')}>
          <Autocomplete
            aria-label={`Qualificação da parte ${where}`}
            placeholder="Qualificação"
            value={roleOpt(p)}
            invalid={!!partyErr(i, 'roleId')}
            creatable
            onCreate={createRole}
            load={suggest('stakeholder-role')}
            onChange={(o) => onRole(i, o)}
          />
        </Field>
        <div className="flex h-9.5 items-center">
          <Checkbox
            label="Cliente"
            aria-label={`Parte ${where} é cliente`}
            checked={p.isClient}
            onCheckedChange={(checked) =>
              updateParty(i, {
                isClient: checked === true,
                isMainClient: checked === true ? p.isMainClient : false,
              })
            }
          />
        </div>
        <IconButton
          label={`Mover para o ${POLE_NAME[target]}`}
          onClick={() => updateParty(i, { pole: target })}
        >
          <Icon name="exchange" />
        </IconButton>
        {removable ? (
          <IconButton label={`Remover parte ${where}`} onClick={() => parties.remove(i)}>
            <Icon name="trash-alt" />
          </IconButton>
        ) : (
          <span className="size-9.5" aria-hidden />
        )}
      </div>
    );
  };

  const poleGroup = (pole: MatterPartyPole) => {
    const rows = byPole(pole);
    return (
      <section key={pole} aria-label={POLE_LABEL[pole]} className="flex min-w-0 flex-col gap-2">
        <h3 className="m-0 text-sm text-foreground">{POLE_LABEL[pole]}</h3>
        {rows.map((x, n) => renderParty(x, n + 1, pole === 'THIRD' || rows.length > 1))}
        {pole !== 'THIRD' && (
          <div>
            <AddLink onClick={() => addParty(pole)}>Adicionar ao {POLE_NAME[pole]}</AddLink>
          </div>
        )}
      </section>
    );
  };

  // Campos do cadastro, cada um só quando entra: os judiciais ficam fora do extrajudicial e, na edição de alguns campos,
  // só os pedidos aparecem.
  const lawsuit = !isCase;
  const typeField = show('type') && (
    <Field label="Tipo de processo" required error={fieldError(errors, 'type')}>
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
  );
  const cnjField = lawsuit && show('cnjNumber') && (
    <Field label="Número do processo" error={fieldError(errors, 'cnjNumber')} htmlFor="m-cnj">
      {/* O número CNJ precisa de ~240 px: em telas estreitas o "Buscar dados" desce para a linha de baixo. */}
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-[min(100%,15rem)] flex-1">
          <Controller
            control={control}
            name="cnjNumber"
            render={({ field }) => (
              <MaskedInput
                id="m-cnj"
                mask="cnj"
                placeholder="0000000-00.0000.0.00.0000"
                invalid={!!errors.cnjNumber}
                value={field.value ?? ''}
                onChange={field.onChange}
              />
            )}
          />
        </div>
        {!editable && perms.feature('lawsuitSearch') && (
          <Button
            variant="link"
            className="gap-1.5 px-2 text-sm font-normal normal-case"
            loading={lookup.isPending}
            disabled={perms.readOnly || !values.cnjNumber?.trim()}
            onClick={lookupByNumber}
          >
            {/* Dentro de um span: o CSS global esconde os ícones soltos dos botões com texto, e este fica visível. */}
            {!lookup.isPending && (
              <span className="inline-flex -translate-y-0.5 self-center">
                <Icon name="sparkles" size="md" />
              </span>
            )}
            {lookup.isPending ? 'Buscando…' : 'Buscar dados'}
          </Button>
        )}
      </div>
    </Field>
  );
  const instanceField = lawsuit && show('instance') && (
    <Field label="Instância" htmlFor="m-inst">
      <Select
        id="m-inst"
        options={INSTANCES.map((i) => ({ value: i, label: INSTANCE_LABEL[i] }))}
        {...register('instance')}
      />
    </Field>
  );
  const distributedField = lawsuit && show('distributedAt') && (
    <Field label="Distribuído em" error={fieldError(errors, 'distributedAt')}>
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
  );
  const courtField = lawsuit && show('courtId') && (
    <Field label="Tribunal" error={fieldError(errors, 'courtId')}>
      <Autocomplete
        aria-label="Tribunal"
        placeholder="Selecione o tribunal"
        value={court}
        load={suggest('court')}
        onChange={(o) => {
          setCourt(o);
          setValue('courtId', o?.id ?? null);
        }}
      />
    </Field>
  );
  const divisionField = lawsuit && show('courtDivision') && (
    <Field label="Juízo" htmlFor="m-court">
      <TextInput
        id="m-court"
        placeholder="Ex.: 5ª Vara Cível de Cascavel/PR"
        {...register('courtDivision')}
      />
    </Field>
  );
  const actionField = lawsuit && show('actionType') && (
    <Field label="Classe">
      <Controller
        control={control}
        name="actionType"
        render={({ field }) => (
          <Autocomplete
            aria-label="Classe"
            placeholder="Classe processual"
            creatable
            value={field.value ? { id: field.value, label: field.value } : null}
            load={suggest('action-type')}
            onChange={(o) => field.onChange(o?.label ?? null)}
          />
        )}
      />
    </Field>
  );
  const claimField = lawsuit && show('claimValue') && (
    <Field label="Valor da causa" error={fieldError(errors, 'claimValue')}>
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
  );
  const convictionField = lawsuit && show('convictionValue') && (
    <Field label="Valor da condenação" error={fieldError(errors, 'convictionValue')}>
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
  );
  const urlField = lawsuit && show('tribunalUrl') && (
    <Field label="Link no tribunal" error={fieldError(errors, 'tribunalUrl')} htmlFor="m-url">
      <TextInput
        id="m-url"
        placeholder="https://"
        invalid={!!errors.tribunalUrl}
        {...register('tribunalUrl')}
      />
    </Field>
  );
  // Polos lado a lado só com ~500 px para cada um (nome, qualificação, cliente e ações sem cortar); abaixo, empilhados.
  const poles = (stacked: boolean) => (
    <div
      className={stacked ? 'flex flex-col gap-5' : 'grid grid-cols-1 gap-x-6 gap-y-5 @5xl/matter:grid-cols-2'}
    >
      {POLES.map(poleGroup)}
      {thirdParties.length > 0 && poleGroup('THIRD')}
    </div>
  );
  const subjectField = show('subject') && (
    <Field label={isCase ? 'Descrição' : 'Assunto'} htmlFor="m-subject">
      <Textarea
        id="m-subject"
        rows={2}
        placeholder={isCase ? 'Descreva o processo extrajudicial' : 'Descreva o assunto do processo'}
        {...register('subject')}
      />
    </Field>
  );
  const notesField = show('notes') && (
    <Field label="Observações" htmlFor="m-notes">
      <Textarea id="m-notes" rows={2} {...register('notes')} />
    </Field>
  );
  const responsibleField = show('responsibleId') && (
    <Field label="Responsável" required error={fieldError(errors, 'responsibleId')} htmlFor="m-resp">
      <Autocomplete
        id="m-resp"
        aria-label="Responsável"
        invalid={!!errors.responsibleId}
        value={responsibleValue}
        load={suggest('responsible')}
        placeholder="Usuário ou equipe"
        onChange={(option) => {
          setResponsible(option);
          const options = { shouldDirty: true, shouldValidate: formState.isSubmitted };
          // Responsável: usuário OU equipe (as sugestões de equipe vêm com `kind: 'TEAM'`).
          setValue('responsibleId', option && option.kind !== 'TEAM' ? option.id : null, options);
          setValue('responsibleTeamId', option?.kind === 'TEAM' ? option.id : null, options);
        }}
      />
    </Field>
  );
  const visibilityField = show('visibility') && (
    <Field label="Acesso" error={fieldError(errors, 'teamId')}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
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
          <div className="w-full max-w-xs min-w-0">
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
      </div>
    </Field>
  );

  // Segredo de justiça: junto do acesso, que é onde se decide quem vê o processo.
  const secrecyField = show('visibility') && (
    <Field>
      <Controller
        control={control}
        name="judicialSecrecy"
        render={({ field }) => (
          <Checkbox
            label="Processo em segredo de justiça"
            name={field.name}
            ref={field.ref}
            checked={!!field.value}
            onCheckedChange={(checked) => field.onChange(checked === true)}
            onBlur={field.onBlur}
          />
        )}
      />
    </Field>
  );

  return (
    <>
      {!inline && <PageHeader title={title} />}
      <form
        id={formId ?? (inline ? 'matter-inline-form' : undefined)}
        aria-label={inline ? 'Editar dados do processo' : undefined}
        className={inline ? undefined : 'w-full'}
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
        <fieldset disabled={formState.isSubmitting} className="m-0 min-w-0 border-0 p-0">
          {editable ? (
            // Edição de alguns campos (gaveta do detalhe): empilhados, na ordem do cadastro.
            <FormStack>
              {typeField}
              {cnjField}
              {instanceField}
              {distributedField}
              {courtField}
              {divisionField}
              {actionField}
              {claimField}
              {convictionField}
              {urlField}
              {show('parties') && (
                <Field label="Partes" required error={fieldError(errors, 'parties')}>
                  {poles(true)}
                </Field>
              )}
              {subjectField}
              {notesField}
              {responsibleField}
              {visibilityField}
              {secrecyField}
            </FormStack>
          ) : (
            // Cadastro completo, na ordem dos cards do detalhe: dados do processo, partes (obrigatórias), assunto e
            // observações, e por fim responsável e acesso. Na página, as seções ficam num cartão; as grades medem a
            // largura útil dele (`@container/matter`), já descontado o respiro interno.
            <FormFrame framed={!inline}>
              <FormStack className="gap-8">
                <FormSection title="Dados do processo">
                  <div className={cn(ROW, ROWS.identification)}>
                    {typeField}
                    {cnjField}
                    {instanceField}
                    {distributedField}
                  </div>
                  {lawsuit && (
                    <div className={cn(ROW, ROWS.court)}>
                      {courtField}
                      {divisionField}
                      {actionField}
                    </div>
                  )}
                  {lawsuit && (
                    <div className={cn(ROW, ROWS.values)}>
                      {claimField}
                      {convictionField}
                      {urlField}
                    </div>
                  )}
                </FormSection>
                <FormSection title="Partes" required>
                  <Field error={fieldError(errors, 'parties')}>{poles(false)}</Field>
                </FormSection>
                <FormSection title={isCase ? 'Descrição e observações' : 'Assunto e observações'}>
                  <div className={cn(ROW, ROWS.texts)}>
                    {subjectField}
                    {notesField}
                  </div>
                </FormSection>
                <FormSection title="Responsável e acesso">
                  <div className={cn(ROW, ROWS.owner)}>
                    {responsibleField}
                    {visibilityField}
                  </div>
                  {secrecyField}
                </FormSection>
              </FormStack>
            </FormFrame>
          )}
        </fieldset>
        {!hideActions && (
          <div className="form-actions">
            <Button
              variant="cancel"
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
