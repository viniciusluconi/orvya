import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { patchMatter } from '../queries';
import type { MatterDetail, MatterType } from '../types';
import {
  checkMatter,
  editBody,
  hasCompleteParties,
  partyErrors,
  valuesOf,
  withFormFields,
  type MatterEditGroup,
} from './matterForm';
import { AccessFields, invalidFields, NotesFields, ProcessFields, ValuesFields } from './MatterFields';
import type { PartyDraft } from './parties';
import { PartiesField } from './PartiesField';
import { PendingForm } from '@/features/comum/PendingForm';
import { useFormBase } from '@/features/comum/useFormBase';

const GROUPS: Record<MatterEditGroup, { title: string; fields: string[] }> = {
  process: {
    title: 'Dados processuais',
    fields: [
      'type',
      'cnjNumber',
      'instance',
      'distributedAt',
      'court',
      'courtDivision',
      'actionType',
      'tribunalUrl',
    ],
  },
  parties: { title: 'Partes e envolvidos', fields: ['parties'] },
  access: { title: 'Responsável e acesso', fields: ['responsible', 'visibility', 'team'] },
  values: { title: 'Valores cadastrais', fields: ['claimValue', 'convictionValue'] },
  notes: { title: 'Assunto e observações', fields: ['subject', 'notes'] },
};

const SUBMIT = 'Salvar alterações';

const titleOf = (group: MatterEditGroup, type?: MatterType) =>
  group === 'notes' && type === 'CASE' ? 'Descrição e observações' : GROUPS[group].title;

/** Edição de um grupo de campos do processo (`?grupo=process|parties|access|values|notes`). */
export function EditMatterScreen() {
  const { id, grupo } = useLocalSearchParams<{ id: string; grupo?: string }>();
  const group = grupo && grupo in GROUPS ? (grupo as MatterEditGroup) : 'process';
  const perms = usePerms();
  const query = useFormBase<MatterDetail>(`/matters/${id}`);
  const matter = query.data;
  const title = `Editar ${titleOf(group, matter?.type).toLowerCase()}`;
  if (!matter || query.isRefetching || query.isError)
    return <PendingForm title={title} submitLabel={SUBMIT} query={query} />;
  if (perms.readOnly || !matter.permissions.canEdit)
    return (
      <PendingForm
        title={title}
        submitLabel={SUBMIT}
        query={query}
        denied="Você não tem permissão para editar este processo."
      />
    );
  return (
    <EditMatterForm
      // Recarregado depois de um conflito, o formulário recomeça com os dados da versão nova.
      key={matter.version}
      matter={matter}
      group={group}
      title={title}
      onReload={() => void query.refetch()}
    />
  );
}

function EditMatterForm({
  matter,
  group,
  title,
  onReload,
}: {
  matter: MatterDetail;
  group: MatterEditGroup;
  title: string;
  onReload: () => void;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const form = useForm(valuesOf(matter));
  const { values, errors, set, setErrors } = form;
  const [tried, setTried] = useState(false);
  // O servidor confere o processo inteiro a cada gravação. Processos importados chegam sem cliente ou sem qualificação, e
  // nenhum outro grupo salvaria: as partes entram junto, para a pessoa completar.
  const [incomplete] = useState(() => group !== 'parties' && !hasCompleteParties(matter));
  const groups: MatterEditGroup[] = incomplete ? ['parties', group] : [group];
  const check = () => checkMatter(editBody(matter, values, groups), values.parties);

  const changeParties = (parties: PartyDraft[]) => {
    set({ parties });
    if (tried) setErrors((current) => ({ ...current, ...partyErrors({ ...values, parties }) }));
  };

  const changeType = async (type: MatterType) => {
    if (type === 'CASE' && matter.type !== 'CASE') {
      const accepted = await confirm({
        title: 'Alterar para extrajudicial?',
        message:
          'Ao salvar, o número CNJ, o link no tribunal, a distribuição e os valores judiciais serão removidos. As partes, atividades e documentos serão mantidos.',
        confirmLabel: 'Alterar tipo',
      });
      if (!accepted) return;
    }
    set({ type });
  };

  const askReload = async () => {
    const reload = await confirm({
      title: 'Este registro foi alterado por outra pessoa.',
      message: 'Recarregue para editar os dados atuais. O que você preencheu aqui será descartado.',
      confirmLabel: 'Recarregar',
      cancelLabel: 'Continuar aqui',
      destructive: true,
    });
    if (reload) onReload();
  };

  const save = async () => {
    try {
      const saved = await api.put<MatterDetail>(`/matters/${matter.id}`, check().body, {
        headers: { 'If-Match': String(matter.version) },
      });
      patchMatter(client, matter.id, saved);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        void refresh('matters');
        void askReload();
        return false;
      }
      throw withFormFields(error, values.parties);
    }
    void refresh('matters');
    toast.success('As alterações foram salvas.');
  };

  const parties = <PartiesField parties={values.parties} errors={errors} onChange={changeParties} />;
  return (
    <FormScreen
      title={title}
      submitLabel={SUBMIT}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={invalidFields(
        errors,
        groups.flatMap((open) => GROUPS[open].fields),
      )}
      onSubmit={() => {
        setTried(true);
        return form.submit(() => check().errors, save);
      }}
    >
      <Text variant="support" tone="muted">
        {matter.title}
      </Text>
      {incomplete && (
        <>
          <Banner tone="warning" title="Complete as partes do processo">
            Informe ao menos um cliente, com a qualificação, para salvar alterações neste processo.
          </Banner>
          <FormSection title="Partes" required>
            {parties}
          </FormSection>
        </>
      )}
      <FormSection title={incomplete ? titleOf(group, matter.type) : undefined}>
        {group === 'process' && (
          <ProcessFields form={form} matter={matter} onChangeType={(type) => void changeType(type)} />
        )}
        {group === 'parties' && parties}
        {group === 'access' && <AccessFields form={form} />}
        {group === 'values' && <ValuesFields form={form} />}
        {group === 'notes' && <NotesFields form={form} />}
      </FormSection>
    </FormScreen>
  );
}
