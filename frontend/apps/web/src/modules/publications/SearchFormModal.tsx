import { useEditorGuard } from '@/lib/useEditorGuard';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import type { z } from 'zod';
import { publicationSearchSchema, PUBLICATION_SCOPE_LABEL, UFS } from '@orvya/shared';
import {
  Checkbox,
  Field,
  FormRow,
  MaskedInput,
  Modal,
  RadioGroup,
  Segmented,
  Select,
  TextInput,
  useToast,
  ModalActions,
} from '@orvya/ui';
import { api } from '@/lib/api';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { useMembers } from '@/lib/lookups';
import type { PublicationSearch } from './types';

type Values = z.input<typeof publicationSearchSchema>;
type Output = z.output<typeof publicationSearchSchema>;

/** Adicionar/editar pesquisa em diários oficiais (doc 01 §3.11 / crawl parte 6). */
export function SearchFormModal({
  initial,
  onClose,
  onSaved,
}: {
  initial?: PublicationSearch | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const { members, isSuccess: membersLoaded } = useMembers();
  const active = members.filter((m) => m.status === 'ACTIVE');
  const { control, register, handleSubmit, watch, setError, formState } = useForm<Values>({
    resolver: zodResolver(publicationSearchSchema) as unknown as Resolver<Values>,
    defaultValues: initial
      ? {
          personKind: initial.personKind,
          name: initial.name,
          homonymRisk: initial.homonymRisk,
          oabNumber: initial.oabNumber ?? '',
          oabUf: (initial.oabUf ?? '') as Values['oabUf'],
          cpf: initial.cpf ?? '',
          scope: initial.scope,
          states: initial.states as Values['states'],
          recipientIds: initial.recipientIds,
          isActive: initial.isActive,
        }
      : {
          personKind: 'PF',
          name: '',
          homonymRisk: undefined as unknown as boolean,
          oabNumber: '',
          oabUf: '',
          cpf: '',
          scope: 'ALL',
          states: [],
          recipientIds: [],
          isActive: true,
        },
  });
  const errors = formState.errors as Record<string, any>;
  const personKind = watch('personKind');
  const scope = watch('scope');
  const save = useMutation({
    mutationFn: (v: Output) => {
      // Quem saiu do escritório não aparece entre as opções (não há como desmarcar) e seria recusado pelo servidor:
      // deixa de receber ao salvar. Sem a lista de membros carregada, vai como está e o servidor confere.
      const activeIds = new Set(active.map((m) => m.userId));
      const body = membersLoaded
        ? { ...v, recipientIds: v.recipientIds.filter((id) => activeIds.has(id)) }
        : v;
      return initial
        ? api.put(`/publication-searches/${initial.id}`, body)
        : api.post('/publication-searches', body);
    },
    onMutate: () => toast.loading('Salvando pesquisa…'),
    onSuccess: (_r, _v, id) => {
      toast.success(
        initial
          ? 'Pesquisa atualizada.'
          : 'Pesquisa cadastrada. Você começará a receber publicações em até 48h.',
        { id },
      );
      editor.commit();
      onSaved();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });

  const editor = useEditorGuard(watch(), save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={initial ? 'Editar pesquisa em diários oficiais' : 'Adicionar pesquisa em diários oficiais'}
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          form="publication-search-form"
          loading={save.isPending}
        />
      }
    >
      <form
        id="publication-search-form"
        className="stack-sm"
        onSubmit={handleSubmit((v) => {
          if (!save.isPending) save.mutate(v as unknown as Output);
        }, onInvalid(toast))}
      >
        <Controller
          control={control}
          name="personKind"
          render={({ field }) => (
            <Segmented
              value={field.value ?? 'PF'}
              onChange={field.onChange}
              ariaLabel="Tipo de pessoa"
              options={[
                { value: 'PF', label: 'Pessoa física' },
                { value: 'PJ', label: 'Pessoa jurídica' },
              ]}
            />
          )}
        />
        <Field label="Nome para pesquisar" required error={fieldError(errors, 'name')} htmlFor="ps-name">
          <TextInput id="ps-name" {...register('name')} invalid={!!errors.name} placeholder="Nome completo" />
        </Field>
        <Field label="O nome tem homônimos?" required error={fieldError(errors, 'homonymRisk')}>
          <Controller
            control={control}
            name="homonymRisk"
            render={({ field }) => (
              <RadioGroup
                value={field.value === undefined ? null : field.value ? 'Y' : 'N'}
                onChange={(v) => field.onChange(v === 'Y')}
                options={[
                  { value: 'Y', label: 'Sim' },
                  { value: 'N', label: 'Não' },
                ]}
              />
            )}
          />
        </Field>
        {/* OAB e CPF na mesma linha: são os dados que separam o nome dos homônimos. */}
        <FormRow cols={personKind === 'PF' ? 3 : 2}>
          <Field
            label="OAB (número)"
            required={personKind === 'PF'}
            error={fieldError(errors, 'oabNumber')}
            htmlFor="ps-oab"
          >
            <TextInput
              id="ps-oab"
              inputMode="numeric"
              placeholder="Só números"
              {...register('oabNumber')}
              invalid={!!errors.oabNumber}
            />
          </Field>
          <Field
            label="UF da OAB"
            required={personKind === 'PF'}
            error={fieldError(errors, 'oabUf')}
            htmlFor="ps-uf"
          >
            <Select
              id="ps-uf"
              placeholder="Selecione"
              options={[{ value: '', label: 'Selecione' }, ...UFS.map((u) => ({ value: u, label: u }))]}
              {...register('oabUf')}
              invalid={!!errors.oabUf}
            />
          </Field>
          {personKind === 'PF' && (
            <Field label="CPF" error={fieldError(errors, 'cpf')} htmlFor="ps-cpf">
              <Controller
                control={control}
                name="cpf"
                render={({ field }) => (
                  <MaskedInput
                    id="ps-cpf"
                    mask="cpf"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    invalid={!!errors.cpf}
                    placeholder="000.000.000-00"
                  />
                )}
              />
            </Field>
          )}
        </FormRow>
        <Field label="Abrangência da busca" required hint="Inclui sempre os tribunais superiores.">
          <Controller
            control={control}
            name="scope"
            render={({ field }) => (
              <RadioGroup
                value={field.value ?? 'ALL'}
                onChange={field.onChange}
                options={(['ALL', 'ONE_STATE', 'MANY_STATES'] as const).map((k) => ({
                  value: k,
                  label: PUBLICATION_SCOPE_LABEL[k],
                }))}
              />
            )}
          />
        </Field>
        {scope !== 'ALL' && (
          <Field
            label={scope === 'ONE_STATE' ? 'Estado' : 'Estados'}
            required
            error={fieldError(errors, 'states')}
          >
            <Controller
              control={control}
              name="states"
              render={({ field }) => (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1">
                  {UFS.map((u) => {
                    const list = (field.value ?? []) as string[];
                    return (
                      <Checkbox
                        key={u}
                        label={u}
                        checked={list.includes(u)}
                        onCheckedChange={(checked) =>
                          field.onChange(
                            scope === 'ONE_STATE'
                              ? checked === true
                                ? [u]
                                : []
                              : checked === true
                                ? [...list, u]
                                : list.filter((x) => x !== u),
                          )
                        }
                      />
                    );
                  })}
                </div>
              )}
            />
          </Field>
        )}
        <Field label="Quem recebe" required error={fieldError(errors, 'recipientIds')}>
          <Controller
            control={control}
            name="recipientIds"
            render={({ field }) => (
              <div className="flex flex-wrap gap-1">
                {active.map((m) => {
                  const list = (field.value ?? []) as string[];
                  return (
                    <Checkbox
                      key={m.userId}
                      label={m.name}
                      checked={list.includes(m.userId)}
                      onCheckedChange={(checked) =>
                        field.onChange(
                          checked === true ? [...list, m.userId] : list.filter((x) => x !== m.userId),
                        )
                      }
                    />
                  );
                })}
              </div>
            )}
          />
        </Field>
      </form>
    </Modal>
  );
}
