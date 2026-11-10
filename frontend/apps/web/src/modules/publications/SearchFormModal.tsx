import { useEditorGuard } from '@/lib/useEditorGuard';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import type { z } from 'zod';
import { publicationSearchSchema, PUBLICATION_SCOPE_LABEL, SUBPOENA_COURTS, UFS } from '@orvya/shared';
import { Banner, Button, Checkbox, Field, FormRow, MaskedInput, Modal, RadioGroup, Segmented, Select, TextInput, useToast } from '@orvya/ui';
import { api } from '@/lib/api';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { useMembers } from '@/lib/lookups';
import type { PublicationSearch } from './types';

type Values = z.input<typeof publicationSearchSchema>;
type Output = z.output<typeof publicationSearchSchema>;

/** Adicionar/editar pesquisa em diários oficiais ou acesso para intimações eletrônicas (doc 01 §3.11 / crawl parte 6). */
export function SearchFormModal({ kind, initial, onClose, onSaved }: { kind: 'DIARIO' | 'INTIMACAO'; initial?: PublicationSearch | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { members } = useMembers();
  const active = members.filter((m) => m.status === 'ACTIVE');
  const { control, register, handleSubmit, watch, setError, formState } = useForm<Values>({
    resolver: zodResolver(publicationSearchSchema) as unknown as Resolver<Values>,
    defaultValues: initial
      ? {
          kind: initial.kind, personKind: initial.personKind, name: initial.name, homonymRisk: initial.homonymRisk, oabNumber: initial.oabNumber ?? '', oabUf: (initial.oabUf ?? '') as Values['oabUf'],
          cpf: initial.cpf ?? '', scope: initial.scope, states: initial.states as Values['states'], courtCodes: initial.courtCodes, recipientIds: initial.recipientIds, isActive: initial.isActive,
        }
      : { kind, personKind: 'PF', name: '', homonymRisk: undefined as unknown as boolean, oabNumber: '', oabUf: '', cpf: '', scope: 'ALL', states: [], courtCodes: [], recipientIds: [], isActive: true },
  });
  const errors = formState.errors as Record<string, any>;
  const personKind = watch('personKind');
  const scope = watch('scope');
  const save = useMutation({
    mutationFn: (v: Output) => (initial ? api.put(`/publication-searches/${initial.id}`, v) : api.post('/publication-searches', v)),
    onMutate: () => toast.loading(kind === 'DIARIO' ? 'Salvando pesquisa…' : 'Salvando acesso para intimações…'),
    onSuccess: (_r, _v, id) => {
      toast.success(initial ? 'Pesquisa atualizada.' : kind === 'DIARIO' ? 'Pesquisa cadastrada. Você começará a receber publicações em até 48h.' : 'Acesso para intimações cadastrado.', { id });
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
      title={kind === 'DIARIO' ? (initial ? 'Editar pesquisa em diários oficiais' : 'Adicionar pesquisa em diários oficiais') : initial ? 'Editar acesso para intimações eletrônicas' : 'Adicionar acesso para intimações eletrônicas'}
      width={720}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} type="submit" form="publication-search-form">
            Salvar
          </Button>
        </>
      }
    >
      <form id="publication-search-form" className="stack-sm" onSubmit={handleSubmit((v) => { if (!save.isPending) save.mutate(v as unknown as Output); }, onInvalid(toast))}>
        <Controller
          control={control}
          name="personKind"
          render={({ field }) => (
            <Segmented value={field.value ?? 'PF'} onChange={field.onChange} ariaLabel="Tipo de pessoa" options={[{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }]} />
          )}
        />
        <Field label={kind === 'DIARIO' ? 'Nome para pesquisar' : 'Nome de pesquisa'} required error={fieldError(errors, 'name')} htmlFor="ps-name" hint="Informe o nome completo que você quer acompanhar.">
          <TextInput id="ps-name" {...register('name')} invalid={!!errors.name} placeholder="Nome completo" />
        </Field>
        <Field label="Autodeclaração de homônimos" required error={fieldError(errors, 'homonymRisk')}>
          <Controller
            control={control}
            name="homonymRisk"
            render={({ field }) => (
              <RadioGroup
                vertical
                value={field.value === undefined ? null : field.value ? 'Y' : 'N'}
                onChange={(v) => field.onChange(v === 'Y')}
                options={[
                  { value: 'Y', label: 'Sim, meu nome é passível de ter homônimos' },
                  { value: 'N', label: 'Não, meu nome não é passível de ter homônimos' },
                ]}
              />
            )}
          />
        </Field>
        <FormRow>
          <Field label="OAB (número)" required={kind === 'DIARIO' && personKind === 'PF'} error={fieldError(errors, 'oabNumber')} htmlFor="ps-oab">
            <TextInput id="ps-oab" inputMode="numeric" placeholder="Digite apenas números" {...register('oabNumber')} invalid={!!errors.oabNumber} />
          </Field>
          <Field label="UF da OAB" required={kind === 'DIARIO' && personKind === 'PF'} error={fieldError(errors, 'oabUf')} htmlFor="ps-uf">
            <Select id="ps-uf" placeholder="Selecione" options={[{ value: '', label: 'Selecione' }, ...UFS.map((u) => ({ value: u, label: u }))]} {...register('oabUf')} invalid={!!errors.oabUf} />
          </Field>
        </FormRow>
        {personKind === 'PF' && (
          <Field label="CPF" error={fieldError(errors, 'cpf')} htmlFor="ps-cpf">
            <Controller control={control} name="cpf" render={({ field }) => <MaskedInput id="ps-cpf" mask="cpf" value={field.value ?? ''} onChange={field.onChange} invalid={!!errors.cpf} placeholder="000.000.000-00" />} />
          </Field>
        )}
        {kind === 'DIARIO' ? (
          <>
            <Field label="Abrangência da busca" required hint="Todas as opções incluem os tribunais superiores.">
              <Controller
                control={control}
                name="scope"
                render={({ field }) => <RadioGroup value={field.value ?? 'ALL'} onChange={field.onChange} options={(['ALL', 'ONE_STATE', 'MANY_STATES'] as const).map((k) => ({ value: k, label: PUBLICATION_SCOPE_LABEL[k] }))} />}
              />
            </Field>
            {scope !== 'ALL' && (
              <Field label={scope === 'ONE_STATE' ? 'Estado' : 'Estados'} required error={fieldError(errors, 'states')}>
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
                            onCheckedChange={(checked) => field.onChange(scope === 'ONE_STATE' ? ((checked === true) ? [u] : []) : (checked === true) ? [...list, u] : list.filter((x) => x !== u))}
                          />
                        );
                      })}
                    </div>
                  )}
                />
              </Field>
            )}
          </>
        ) : (
          <>
            <Field label="Tribunais" required error={fieldError(errors, 'courtCodes')}>
              <Controller
                control={control}
                name="courtCodes"
                render={({ field }) => (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1">
                    {SUBPOENA_COURTS.map((c) => {
                      const list = (field.value ?? []) as string[];
                      return <Checkbox key={c} label={c} checked={list.includes(c)} onCheckedChange={(checked) => field.onChange((checked === true) ? [...list, c] : list.filter((x) => x !== c))} />;
                    })}
                  </div>
                )}
              />
            </Field>
            <Banner tone="gray">As credenciais do portal de cada tribunal dependem do provedor de intimações contratado e serão solicitadas quando a integração estiver disponível.</Banner>
          </>
        )}
        <Field label="Quem recebe" required error={fieldError(errors, 'recipientIds')}>
          <Controller
            control={control}
            name="recipientIds"
            render={({ field }) => (
              <div className="flex flex-wrap gap-1">
                {active.map((m) => {
                  const list = (field.value ?? []) as string[];
                  return <Checkbox key={m.userId} label={m.name} checked={list.includes(m.userId)} onCheckedChange={(checked) => field.onChange((checked === true) ? [...list, m.userId] : list.filter((x) => x !== m.userId))} />;
                })}
              </div>
            )}
          />
        </Field>
        {kind === 'DIARIO' && <Banner tone="gray">OBS: Você começará a receber suas publicações 48h após salvar as configurações de sua pesquisa.</Banner>}
      </form>
    </Modal>
  );
}
