import { plural } from '@/lib/format';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  isValidCnj,
  lawsuitMonitorCreateSchema,
  MAX_CNJ_PER_SEARCH,
  MAX_COURTS_PER_OAB_SEARCH,
  OAB_SEARCH_MODALITY_ID,
  splitCnjList,
  UFS,
  type SearchModality,
} from '@orvya/shared';
import {
  Banner,
  Button,
  Disclosure,
  Field,
  FormRow,
  FormStack,
  MaskedInput,
  MultiAutocomplete,
  Select,
  Skeleton,
  TextInput,
  Textarea,
  type AcOption,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useFormErrors } from '@/lib/forms';
import { suggest } from '@/lib/lookups';
import { useCreateSearch, useSearchCatalog } from './api';

type CreateSearch = ReturnType<typeof useCreateSearch>;

/** Formulário com a ação principal alinhada à direita, no padrão dos blocos de edição. */
function SearchForm({
  onSubmit,
  create,
  disabled,
  label = 'Buscar processos',
  children,
}: {
  onSubmit: () => void | Promise<unknown>;
  create: CreateSearch;
  disabled?: boolean;
  label?: string;
  children: ReactNode;
}) {
  const flight = useSingleFlight();
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void flight(async () => {
          if (!create.isPending && !disabled) await onSubmit();
        }).catch(() => undefined);
      }}
    >
      <fieldset
        disabled={create.isPending}
        className="contents"
        onDropCapture={(event) => {
          if (create.isPending) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <FormStack>
          {children}
          <div className="flex justify-end">
            <Button type="submit" loading={create.isPending} disabled={disabled}>
              {label}
            </Button>
          </div>
        </FormStack>
      </fieldset>
    </form>
  );
}

/** Situação da forma de busca no catálogo: desligada (recusa pedidos) ou fora do ar (aceita e espera). */
function AvailabilityNotice({ modality }: { modality: SearchModality | undefined }) {
  if (!modality || modality.availability.state !== 'disabled') return null;
  return (
    <Banner tone="warning">
      {modality.availability.message ?? 'Esta forma de busca está desativada no momento.'}
    </Banner>
  );
}

/** Avisos do catálogo: os de atenção em destaque e os informativos recolhidos em "Como esta fonte funciona". */
function ModalityNotices({ modality }: { modality: SearchModality }) {
  const warnings = modality.notices.filter((notice) => notice.tone === 'warning');
  const info = modality.notices.filter((notice) => notice.tone !== 'warning');
  return (
    <>
      {warnings.map((notice) => (
        <Banner key={notice.code} tone="warning">
          {notice.text}
        </Banner>
      ))}
      {info.length > 0 && (
        <Disclosure title="Como esta fonte funciona">
          <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-sm text-muted-foreground">
            {info.map((notice) => (
              <li key={notice.code}>{notice.text}</li>
            ))}
          </ul>
        </Disclosure>
      )}
    </>
  );
}

export function CnjSearchForm() {
  const [text, setText] = useState('');
  const { errors, validate, apiError, clear } = useFormErrors();
  const create = useCreateSearch(apiError, () => editor.commit());
  const editor = useEditorGuard(text, create.isPending);
  const list = useMemo(() => [...new Set(splitCnjList(text))], [text]);
  const invalid = useMemo(() => list.filter((number) => !isValidCnj(number)).length, [list]);
  return (
    <SearchForm
      create={create}
      onSubmit={() => {
        const body = validate(lawsuitMonitorCreateSchema, { mode: 'CNJ', cnjNumbers: list });
        if (body) return create.mutateAsync(body);
      }}
    >
      <Field
        label="Número do processo CNJ"
        required
        htmlFor="cnj-list"
        error={errors.cnjNumbers}
        hint={`Até ${MAX_CNJ_PER_SEARCH} números, um por linha ou separados por vírgula.`}
      >
        <Textarea
          id="cnj-list"
          rows={5}
          value={text}
          invalid={!!errors.cnjNumbers}
          placeholder="0000000-00.0000.0.00.0000, 0000000-00.0000.0.00.0000"
          onChange={(event) => {
            setText(event.target.value);
            clear('cnjNumbers');
          }}
        />
      </Field>
      {list.length > 0 && (
        <p className="m-0 text-sm text-muted-foreground" aria-live="polite">
          {list.length} de {MAX_CNJ_PER_SEARCH} números
          {invalid ? ` · ${plural(invalid, 'inválido', 'inválidos')}` : ''}
        </p>
      )}
    </SearchForm>
  );
}

export function OabSearchForm() {
  const [oab, setOab] = useState('');
  const [uf, setUf] = useState('');
  const [courts, setCourts] = useState<AcOption[]>([]);
  const { errors, validate, apiError, clear } = useFormErrors();
  const create = useCreateSearch(apiError, () => editor.commit());
  const editor = useEditorGuard({ oab, uf, courts }, create.isPending);
  const catalog = useSearchCatalog();
  const modality = catalog.data?.items.find((item) => item.id === OAB_SEARCH_MODALITY_ID);
  return (
    <SearchForm
      create={create}
      disabled={modality ? !modality.available : false}
      onSubmit={() => {
        const body = validate(lawsuitMonitorCreateSchema, {
          mode: 'OAB_BATCH',
          oabNumber: oab,
          oabUf: uf,
          courtIds: courts.map((court) => court.id),
        });
        if (body) return create.mutateAsync(body);
      }}
    >
      <AvailabilityNotice modality={modality} />
      <FormRow>
        {/* O exemplo do campo (123456 ou 123456A) já mostra a letra da inscrição suplementar. */}
        <Field label="Inscrição OAB" required htmlFor="oab-number" error={errors.oabNumber}>
          <TextInput
            id="oab-number"
            value={oab}
            maxLength={12}
            autoComplete="off"
            invalid={!!errors.oabNumber}
            placeholder="123456 ou 123456A"
            onChange={(event) => {
              setOab(event.target.value.toUpperCase());
              clear('oabNumber');
            }}
          />
        </Field>
        <Field label="Seccional (UF)" required htmlFor="oab-uf" error={errors.oabUf}>
          <Select
            id="oab-uf"
            value={uf}
            invalid={!!errors.oabUf}
            placeholder="Selecione"
            options={UFS.map((value) => ({ value, label: value }))}
            onChange={(event) => {
              setUf(event.target.value);
              clear('oabUf');
            }}
          />
        </Field>
      </FormRow>
      {/* Sem tribunais escolhidos, vale o "Todos os tribunais" do campo; com mais de um, cada tribunal vira uma busca. */}
      <Field
        label="Tribunais"
        error={errors.courtIds}
        hint={courts.length > 1 ? `Uma busca por tribunal (até ${MAX_COURTS_PER_OAB_SEARCH}).` : undefined}
      >
        <MultiAutocomplete
          values={courts}
          invalid={!!errors.courtIds}
          load={suggest('court')}
          placeholder="Todos os tribunais"
          onChange={(values) => {
            setCourts(values);
            clear('courtIds');
          }}
        />
      </Field>
    </SearchForm>
  );
}

/** Confere no cliente o que dispensa o servidor: obrigatórios e o número CNJ (as demais regras vêm da API). */
function modalityErrors(modality: SearchModality, parameters: Record<string, string>) {
  const errors: Record<string, string> = {};
  for (const field of modality.fields) {
    const value = parameters[field.name]?.trim() ?? '';
    if (!value && field.required && !(field.type === 'select' && field.default))
      errors[`parameters.${field.name}`] = 'Obrigatório';
    else if (value && field.type === 'cnj' && !isValidCnj(value))
      errors[`parameters.${field.name}`] = 'Número CNJ inválido';
  }
  return errors;
}

const initialParameters = (modality: SearchModality | undefined) =>
  Object.fromEntries(
    (modality?.fields ?? []).flatMap((field) =>
      field.type === 'select' && field.default ? [[field.name, field.default]] : [],
    ),
  );

export function SourceSearchForm() {
  const catalog = useSearchCatalog();
  const [group, setGroup] = useState('');
  const [modalityId, setModalityId] = useState('');
  const [parameters, setParameters] = useState<Record<string, string>>({});
  const { errors, setErrors, validate, apiError, clear } = useFormErrors();
  const create = useCreateSearch(apiError, () => editor.commit());
  // A OAB tem tipo próprio: aqui ficam só as fontes consultadas pelo número (tribunais, JUS.BR e STF).
  const saved = useRef<Record<string, Record<string, string>>>({});
  const editor = useEditorGuard({ group, modalityId, parameters, saved: saved.current }, create.isPending);
  const modalities = useMemo(
    () => (catalog.data?.items ?? []).filter((item) => item.source !== 'OAB'),
    [catalog.data],
  );
  const groups = useMemo(() => {
    const byGroup = new Map<string, SearchModality[]>();
    for (const item of modalities) byGroup.set(item.group, [...(byGroup.get(item.group) ?? []), item]);
    return [...byGroup.entries()].map(([value, items]) => {
      const label =
        value === 'NACIONAL'
          ? `Fontes nacionais — ${[...new Set(items.flatMap((item) => item.systems))].join(', ')}`
          : items[0].groupLabel;
      const off = items.every((item) => !item.available);
      return { value, items, label: off ? `${label} (desativado)` : label, disabled: off };
    });
  }, [modalities]);
  const options = groups.find((item) => item.value === group)?.items ?? [];
  const selected = options.find((item) => item.id === modalityId);
  const chooseModality = (id: string) => {
    if (modalityId) saved.current[modalityId] = parameters;
    setModalityId(id);
    setParameters(
      saved.current[id] ??
        initialParameters(
          options.find((item) => item.id === id) ??
            groups.flatMap((item) => item.items).find((item) => item.id === id),
        ),
    );
    setErrors({});
  };

  if (catalog.isError)
    return (
      <ErrorCard
        error={catalog.error}
        title="Não foi possível carregar as fontes de busca."
        onRetry={() => catalog.refetch()}
      />
    );
  if (catalog.isLoading) return <Skeleton count={3} />;
  return (
    <SearchForm
      create={create}
      disabled={!!selected && !selected.available}
      onSubmit={() => {
        if (!group) return setErrors({ group: 'Selecione o tribunal ou a fonte' });
        if (!selected) return setErrors({ modalityId: 'Selecione a instância e o sistema' });
        const local = modalityErrors(selected, parameters);
        if (Object.keys(local).length) return setErrors(local);
        const body = validate(lawsuitMonitorCreateSchema, { mode: 'MODALITY', modalityId, parameters });
        if (body) return create.mutateAsync(body);
      }}
    >
      <FormRow>
        <Field label="Tribunal ou fonte" required htmlFor="search-group" error={errors.group}>
          <Select
            id="search-group"
            value={group}
            invalid={!!errors.group}
            placeholder="Selecione"
            options={groups.map(({ value, label, disabled }) => ({ value, label, disabled }))}
            onChange={(event) => {
              const next = groups.find((item) => item.value === event.target.value);
              const available = next?.items.filter((item) => item.available) ?? [];
              setGroup(event.target.value);
              chooseModality(available.length === 1 ? available[0].id : '');
            }}
          />
        </Field>
        <Field label="Instância e sistema" required htmlFor="search-modality" error={errors.modalityId}>
          <Select
            id="search-modality"
            value={modalityId}
            disabled={!group}
            invalid={!!errors.modalityId}
            placeholder={group ? 'Selecione' : 'Escolha antes o tribunal ou a fonte'}
            options={options.map((item) => ({
              value: item.id,
              label: item.available ? item.label : `${item.label} (desativada)`,
              disabled: !item.available,
            }))}
            onChange={(event) => chooseModality(event.target.value)}
          />
        </Field>
      </FormRow>
      {selected && (
        <>
          <AvailabilityNotice modality={selected} />
          <ModalityNotices modality={selected} />
          <FormRow>
            {selected.fields.map((field) => {
              const id = `modality-${field.name}`;
              const error = errors[`parameters.${field.name}`];
              const set = (value: string) => {
                setParameters((current) => ({ ...current, [field.name]: value }));
                clear(`parameters.${field.name}`);
              };
              return (
                <Field
                  key={field.name}
                  label={field.label}
                  required={field.required}
                  hint={field.hint}
                  error={error}
                  htmlFor={id}
                >
                  {field.type === 'select' ? (
                    <Select
                      id={id}
                      value={parameters[field.name] ?? ''}
                      invalid={!!error}
                      placeholder={field.default ? undefined : 'Selecione'}
                      options={field.options}
                      onChange={(event) => set(event.target.value)}
                    />
                  ) : field.type === 'cnj' ? (
                    <MaskedInput
                      id={id}
                      mask="cnj"
                      value={parameters[field.name] ?? ''}
                      invalid={!!error}
                      placeholder="0000000-00.0000.0.00.0000"
                      onChange={set}
                    />
                  ) : (
                    <TextInput
                      id={id}
                      value={parameters[field.name] ?? ''}
                      invalid={!!error}
                      inputMode={field.inputMode}
                      maxLength={field.maxLength + 4}
                      placeholder={field.placeholder}
                      onChange={(event) =>
                        set(field.uppercase ? event.target.value.toUpperCase() : event.target.value)
                      }
                    />
                  )}
                </Field>
              );
            })}
          </FormRow>
        </>
      )}
    </SearchForm>
  );
}
