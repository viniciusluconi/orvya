import {
  COURT_SEARCH_TYPE_LABEL,
  COURT_SEARCH_TYPES,
  INSTANCE_LABEL,
  INSTANCES,
  isValidCnj,
  type Instance,
} from '@orvya/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Field, RadioGroup } from '@/components/Field';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { SelectField, type LookupItem } from '@/components/Select';
import { Banner } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { RecordField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { courtError, instanceName } from '../rules';
import type { MatterInstance } from '../types';
import { CnjField } from './CnjField';
import { withFormFields } from './matterForm';
import { PendingForm } from '@/features/comum/PendingForm';
import { unconfirmed } from './unconfirmed';
import { COURT_TIMEOUT } from './useCourtSearch';

type Kind = MatterInstance['kind'];

/** GET /matters/{id}/instances */
interface Instances {
  root: { instance: Instance | null };
  items: MatterInstance[];
}

interface Values {
  mode: 'AUTO' | 'MANUAL';
  /** De onde sai o desdobramento: `ROOT` é o processo principal. */
  parentId: string;
  instance: Instance;
  court: LookupItem | null;
  searchType: (typeof COURT_SEARCH_TYPES)[number] | null;
  cnjNumber: string;
  monitor: 'no' | 'yes';
}

const TEXTS: Record<Kind, { title: string; name: string }> = {
  APPEAL: { title: 'Adicionar recurso', name: 'recurso' },
  INCIDENT: { title: 'Adicionar desdobramento', name: 'desdobramento' },
};

const LABELS: Record<string, string> = {
  parentId: 'Desdobramento de',
  instance: 'Instância',
  court: 'Tribunal',
  searchType: 'Tipo de pesquisa',
  cnjNumber: 'Número do processo',
};

/** Recurso (`?tipo=APPEAL`) ou desdobramento (`?tipo=INCIDENT`) de um processo judicial. */
export function InstanceFormScreen() {
  const { id, tipo } = useLocalSearchParams<{ id: string; tipo?: string }>();
  const kind: Kind = tipo === 'INCIDENT' ? 'INCIDENT' : 'APPEAL';
  const query = useQuery({
    queryKey: ['matters', id, 'instances'],
    queryFn: ({ signal }) => api.get<Instances>(`/matters/${id}/instances`, undefined, { signal }),
    // O recurso sempre sai do processo principal; só o desdobramento escolhe a origem.
    enabled: kind === 'INCIDENT',
  });
  const { title } = TEXTS[kind];
  if (kind === 'INCIDENT' && !query.data)
    return <PendingForm title={title} submitLabel={title} query={query} />;
  return <InstanceForm matterId={id} kind={kind} instances={query.data} />;
}

function InstanceForm({
  matterId,
  kind,
  instances,
}: {
  matterId: string;
  kind: Kind;
  instances?: Instances;
}) {
  const { plan } = useMe();
  const { refresh: refreshMe } = useAuth();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const form = useForm<Values>({
    mode: 'AUTO',
    parentId: 'ROOT',
    instance: 'SECOND',
    court: null,
    searchType: null,
    cnjNumber: '',
    monitor: 'no',
  });
  const { values, errors, set } = form;
  const { title, name } = TEXTS[kind];
  const auto = values.mode === 'AUTO';
  const monitor = values.monitor === 'yes';
  // Sem os números do escritório, a tela não afirma que as vagas acabaram.
  const full = !!plan && plan.usage.monitoredLawsuits >= plan.limits.monitoredLawsuits;
  const origins = [
    { value: 'ROOT', label: INSTANCE_LABEL[instances?.root.instance ?? 'FIRST'] },
    ...(instances?.items ?? []).map((item) => ({
      value: item.id,
      label: item.court ? `${instanceName(item)} (${item.court.code})` : instanceName(item),
    })),
  ];

  const validate = () => {
    const found: Record<string, string> = {};
    const { cnjNumber, searchType } = values;
    if (!values.court) found.court = 'Obrigatório';
    if (auto && !searchType) found.searchType = 'Obrigatório';
    const typed = auto ? searchType === 'CNJ' : !!cnjNumber;
    if (typed && !isValidCnj(cnjNumber)) found.cnjNumber = 'Número CNJ inválido';
    if (!auto && monitor && !cnjNumber) found.cnjNumber = 'Informe o número CNJ para acompanhar.';
    return found;
  };

  const save = async () => {
    const number = auto && values.searchType === 'ORIGIN' ? '' : values.cnjNumber;
    const accepted = await confirm({
      title: `${title}?`,
      // Não há como editar nem excluir depois: a pessoa confere antes.
      message: `${[INSTANCE_LABEL[values.instance], values.court?.label, number].filter(Boolean).join(' · ')}\n\nDepois de adicionado, o ${name} não pode ser editado nem excluído.`,
      confirmLabel: title,
    });
    if (!accepted) return false;
    const id = toast.loading(auto ? `Buscando no tribunal e adicionando ${name}…` : `Adicionando ${name}…`);
    let saved: { isMonitored: boolean; found?: boolean };
    try {
      saved = await api.post(
        `/matters/${matterId}/instances`,
        {
          kind,
          mode: values.mode,
          monitor,
          parentId: kind === 'INCIDENT' && values.parentId !== 'ROOT' ? values.parentId : null,
          instance: values.instance,
          courtId: values.court?.id,
          searchType: auto ? values.searchType : null,
          cnjNumber: number || null,
        },
        { timeout: COURT_TIMEOUT },
      );
    } catch (error) {
      toast.dismiss(id);
      throw withFormFields(unconfirmed(courtError(error)), []);
    }
    void refresh('matters');
    void refreshMe();
    if (monitor && !saved.isMonitored)
      toast.warning('Cadastro concluído. O acompanhamento ficou desligado porque não há vagas disponíveis.', {
        id,
      });
    else if (saved.found === false)
      toast.warning(
        monitor
          ? 'Processo não localizado no tribunal. Vamos tentar de novo automaticamente.'
          : 'Processo não localizado no tribunal. O cadastro foi salvo.',
        { id },
      );
    else toast.success(kind === 'APPEAL' ? 'Recurso adicionado.' : 'Desdobramento adicionado.', { id });
  };

  return (
    <FormScreen
      title={title}
      submitLabel={title}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={[...new Set(Object.keys(errors).map((field) => LABELS[field] ?? errors[field]))]}
      onSubmit={() => form.submit(validate, save)}
    >
      <Text variant="support" tone="muted">
        Fica vinculado ao processo principal.
      </Text>
      <Segmented
        accessibilityLabel="Modo"
        items={[
          { value: 'AUTO', label: 'Buscar no tribunal' },
          { value: 'MANUAL', label: 'Adicionar manualmente' },
        ]}
        value={values.mode}
        onChange={(mode) => {
          set({ mode });
          form.setErrors({});
        }}
      />
      <FormSection>
        {kind === 'INCIDENT' && (
          <SelectField
            label="Desdobramento de"
            required
            value={values.parentId}
            options={origins}
            onChange={(parentId) => parentId && set({ parentId })}
            error={errors.parentId}
          />
        )}
        <SelectField
          label="Instância"
          required
          value={values.instance}
          options={INSTANCES.filter(
            (item) => item !== 'OTHER' && (kind === 'INCIDENT' || item !== 'FIRST'),
          ).map((value) => ({ value, label: INSTANCE_LABEL[value] }))}
          onChange={(instance) => instance && set({ instance })}
          error={errors.instance}
        />
        <RecordField
          type="court"
          label="Tribunal"
          required
          placeholder="Selecione o tribunal"
          value={values.court}
          onChange={(court) => set({ court })}
          error={errors.court}
        />
        {auto && (
          <SelectField
            label="Tipo de pesquisa"
            required
            placeholder="Selecione o tipo de pesquisa"
            value={values.searchType}
            options={COURT_SEARCH_TYPES.map((value) => ({ value, label: COURT_SEARCH_TYPE_LABEL[value] }))}
            onChange={(searchType) => set({ searchType })}
            error={errors.searchType}
          />
        )}
        {(!auto || values.searchType === 'CNJ') && (
          <CnjField
            label={auto ? 'Número do processo' : 'Número'}
            required={auto}
            placeholder={auto ? '0000000-00.0000.0.00.0000' : 'Digite o número do processo'}
            value={values.cnjNumber}
            onChangeText={(cnjNumber) => set({ cnjNumber })}
            error={errors.cnjNumber}
          />
        )}
        <Field label="Acompanhamento automático">
          <RadioGroup
            value={values.monitor}
            options={[
              { value: 'no', label: 'Somente cadastrar' },
              { value: 'yes', label: 'Acompanhar após cadastrar' },
            ]}
            onChange={(choice) => set({ monitor: choice })}
          />
        </Field>
        {auto &&
          (full ? (
            <Banner tone="warning">
              O escritório atingiu o limite de processos acompanhados. Você ainda pode consultar e cadastrar.
            </Banner>
          ) : (
            <Banner>A consulta não usa vagas. Acompanhar um processo novo usa uma vaga do escritório.</Banner>
          ))}
      </FormSection>
    </FormScreen>
  );
}
