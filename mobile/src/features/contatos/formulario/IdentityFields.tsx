import { CONTACT_TREATMENT_LABEL, MARITAL_STATUS_LABEL } from '@orvya/shared';
import { Button } from '@/components/Button';
import { DateField } from '@/components/DateFields';
import { Checkbox, MaskField, TextField, type TextFieldProps } from '@/components/Field';
import { SelectField } from '@/components/Select';
import { FieldPair } from '@/features/processos/formularios/FieldPair';
import { GENDER_LABEL } from '../labels';
import { DuplicateWarning, type Duplicates } from './Duplicates';
import type { ContactForm, TextName } from './values';

export const optionsOf = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/** Campo de texto ligado ao formulário. */
export function FormText({
  form,
  name,
  ...props
}: { form: ContactForm; name: TextName; label: string } & Partial<TextFieldProps>) {
  return (
    <TextField
      value={form.values[name]}
      onChangeText={(value) => form.set({ [name]: value })}
      error={form.errors[name]}
      {...props}
    />
  );
}

export type DocumentKind = 'CPF' | 'CNPJ';

interface IdentityProps {
  form: ContactForm;
  duplicates: Duplicates;
}

function DocumentField({
  form,
  kind,
  onSwap,
}: {
  form: ContactForm;
  kind: DocumentKind;
  /** Troca para o outro documento. Sem isso, só este vale. */
  onSwap?: (kind: DocumentKind) => void;
}) {
  const { documents } = form.values;
  const field = kind === 'CPF' ? 'cpf' : 'cnpj';
  const other = kind === 'CPF' ? 'CNPJ' : 'CPF';
  return (
    <MaskField
      mask={field}
      label={kind}
      value={documents[field]}
      onChangeText={(value) => form.set({ documents: { ...documents, [field]: value } })}
      error={form.errors[`documents.${field}`]}
      placeholder={kind === 'CPF' ? '000.000.000-00' : '00.000.000/0000-00'}
      extra={
        onSwap && <Button title={`Usar ${other}`} variant="link" size="sm" onPress={() => onSwap(other)} />
      }
    />
  );
}

function ProfileField({ form }: { form: ContactForm }) {
  return (
    <SelectField
      label="Perfil"
      value={form.values.isClient ? 'CLIENT' : 'CONTACT'}
      onChange={(profile) => form.set({ isClient: profile === 'CLIENT' })}
      options={[
        { value: 'CONTACT', label: 'Contato' },
        { value: 'CLIENT', label: 'Cliente' },
      ]}
    />
  );
}

export function PersonIdentity({
  form,
  duplicates,
  document,
  onSwapDocument,
}: IdentityProps & { document: DocumentKind; onSwapDocument: (kind: DocumentKind) => void }) {
  const { values, set, errors } = form;
  const { rg } = values.documents;
  const setRg = (patch: Partial<typeof rg>) =>
    set({ documents: { ...values.documents, rg: { ...rg, ...patch } } });
  return (
    <>
      <FormText
        form={form}
        name="name"
        label="Nome"
        required
        placeholder="Digite o nome do contato"
        autoCapitalize="words"
        maxLength={200}
        testID="nome"
      />
      <FormText form={form} name="nickname" label="Apelido" autoCapitalize="words" />
      <ProfileField form={form} />
      <DocumentField form={form} kind={document} onSwap={onSwapDocument} />
      <DuplicateWarning duplicates={duplicates} by="document" />
      <TextField
        label="RG"
        value={rg.number}
        onChangeText={(number) => setRg({ number })}
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
      />
      <FieldPair>
        <TextField
          label="Órgão emissor"
          value={rg.issuer}
          onChangeText={(issuer) => setRg({ issuer })}
          placeholder="Ex.: SSP/SP"
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <DateField
          weekday={false}
          label="Emissão do RG"
          value={rg.issuedAt || null}
          onChange={(issuedAt) => setRg({ issuedAt: issuedAt ?? '' })}
          error={errors['documents.rg.issuedAt']}
          clearable
        />
      </FieldPair>
      <DateField
        weekday={false}
        label="Nascimento"
        value={values.birthDate}
        onChange={(birthDate) => set({ birthDate })}
        error={errors.birthDate}
        clearable
      />
      <SelectField
        label="Tratamento"
        value={values.treatment}
        onChange={(treatment) => set({ treatment })}
        options={optionsOf(CONTACT_TREATMENT_LABEL)}
        clearable
      />
      <SelectField
        label="Gênero"
        value={values.gender}
        onChange={(gender) => set({ gender })}
        options={optionsOf(GENDER_LABEL)}
        clearable
      />
      <SelectField
        label="Estado civil"
        value={values.maritalStatus}
        onChange={(maritalStatus) => set({ maritalStatus })}
        options={optionsOf(MARITAL_STATUS_LABEL)}
        clearable
      />
    </>
  );
}

export function CompanyIdentity({
  form,
  duplicates,
  withCpf,
}: IdentityProps & {
  /** Cadastro antigo de pessoa jurídica com CPF gravado: ele aparece, para poder ser corrigido. */
  withCpf: boolean;
}) {
  const { values, set } = form;
  return (
    <>
      <FormText
        form={form}
        name="name"
        label="Empresa"
        required
        placeholder="Digite o nome da empresa"
        autoCapitalize="words"
        maxLength={200}
        testID="nome"
      />
      <FormText form={form} name="nickname" label="Nome fantasia" autoCapitalize="words" />
      <ProfileField form={form} />
      <DocumentField form={form} kind="CNPJ" />
      {withCpf && <DocumentField form={form} kind="CPF" />}
      <DuplicateWarning duplicates={duplicates} by="document" />
      <TextField
        label="Inscrição estadual"
        value={values.documents.stateRegistration}
        onChangeText={(stateRegistration) => set({ documents: { ...values.documents, stateRegistration } })}
        placeholder="Ou ISENTO"
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <ActivityCode form={form} />
      <FormText form={form} name="code" label="Código" placeholder="Código interno" autoCorrect={false} />
      <FormText form={form} name="origin" label="Origem" placeholder="Ex.: indicação, site" />
      <Checkbox
        label="Optante pelo Simples Nacional"
        checked={values.simplesNacional}
        onChange={(simplesNacional) => set({ simplesNacional })}
      />
    </>
  );
}

export const ActivityCode = ({ form }: { form: ContactForm }) => (
  <FormText
    form={form}
    name="economicActivity"
    label="Atividade econômica"
    placeholder="Código CNAE"
    keyboardType="numbers-and-punctuation"
    autoCorrect={false}
  />
);
