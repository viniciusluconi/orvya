import type { Dispatch, SetStateAction } from 'react';
import { StyleSheet } from 'react-native';
import { DOCUMENT_DESCRIPTION_MAX } from '@orvya/shared';
import { TextArea } from '@/components/Field';
import type { LookupItem } from '@/components/Select';
import { Text } from '@/components/Text';
import { useRecordContext } from '@/features/comum/context';
import { MemberField, RecordField } from '@/features/comum/fields';
import { useMe } from '@/lib/auth';
import type { RecordLink } from './rules';

/** Peças comuns aos formulários de documento: os vínculos, a descrição e a conferência com os esquemas do servidor. */

export interface LinkValues {
  /** Processo ou atendimento. */
  link: RecordLink | null;
  contact: LookupItem | null;
  responsibleId: string | null;
}

/** Vínculos de abertura: o registro de onde a pessoa partiu e ela mesma como responsável. */
export function useLinkDefaults(): LinkValues {
  const me = useMe();
  const { matter, consultation, contact } = useRecordContext();
  return {
    link: matter
      ? { id: matter.id, label: matter.label || 'Processo', kind: 'MATTER' }
      : consultation
        ? { id: consultation.id, label: consultation.label || 'Atendimento', kind: 'CONSULTATION' }
        : null,
    contact: contact ? { id: contact.id, label: contact.label || 'Cliente' } : null,
    responsibleId: me.user.id,
  };
}

interface LinkForm {
  values: LinkValues;
  set: (patch: Partial<LinkValues>) => void;
  errors: Record<string, string>;
  setErrors: Dispatch<SetStateAction<Record<string, string>>>;
  submitting: boolean;
}

/** Processo ou atendimento, pessoa e responsável. */
export function LinkFields({
  form,
  linkPlaceholder = 'Encontre processo ou atendimento',
  contactPlaceholder = 'Digite o nome do cliente',
}: {
  form: LinkForm;
  linkPlaceholder?: string;
  contactPlaceholder?: string;
}) {
  const { values, errors, submitting } = form;
  // O servidor devolve o erro pelo nome dele, que não é o do campo da tela.
  const change = (patch: Partial<LinkValues>, ...fields: string[]) => {
    form.set(patch);
    form.setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !fields.includes(field))),
    );
  };
  return (
    <>
      <RecordField
        label="Processo ou atendimento"
        type="matter-or-consultation"
        value={values.link}
        onChange={(link) => change({ link }, 'matterId', 'consultationId')}
        placeholder={linkPlaceholder}
        error={errors.matterId ?? errors.consultationId}
        disabled={submitting}
      />
      <RecordField
        label="Pessoa"
        type="contact"
        value={values.contact}
        onChange={(contact) => change({ contact }, 'contactId')}
        placeholder={contactPlaceholder}
        error={errors.contactId}
        disabled={submitting}
      />
      <MemberField
        label="Responsável"
        required
        value={values.responsibleId}
        onChange={(responsibleId) => change({ responsibleId }, 'responsibleId')}
        placeholder="Escolha o responsável"
        error={errors.responsibleId}
        disabled={submitting}
      />
    </>
  );
}

/** Descrição, que é o título do documento em toda parte, com o contador do web. */
export function DescriptionField({
  label = 'Descrição',
  value,
  onChange,
  error,
  disabled,
}: {
  label?: string;
  value: string;
  onChange: (text: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <TextArea
      label={label}
      required
      value={value}
      onChangeText={onChange}
      maxLength={DOCUMENT_DESCRIPTION_MAX}
      placeholder="Ex.: Contrato de honorários assinado"
      error={error}
      disabled={disabled}
      extra={
        <Text variant="small" tone="muted" style={styles.counter}>
          {`${value.length}/${DOCUMENT_DESCRIPTION_MAX}`}
        </Text>
      }
    />
  );
}

/** Primeira mensagem de cada campo, na recusa de um esquema do `@orvya/shared`. */
export function problemsOf(result: {
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const { path, message } of result.error?.issues ?? []) problems[path.join('.')] ??= message;
  return problems;
}

const FIELD_LABELS: Record<string, string> = {
  files: 'Arquivos',
  file: 'Arquivo',
  url: 'Link',
  description: 'Descrição',
  templateId: 'Modelo',
  title: 'Título',
  matterId: 'Processo ou atendimento',
  consultationId: 'Processo ou atendimento',
  contactId: 'Pessoa',
  responsibleId: 'Responsável',
};

/** Campos com erro, pelo nome que a pessoa vê, para o aviso no topo. */
export const invalidLabels = (errors: Record<string, string>) => [
  ...new Set(Object.keys(errors).map((field) => FIELD_LABELS[field] ?? 'Dados do documento')),
];

const styles = StyleSheet.create({ counter: { marginLeft: 'auto' } });
