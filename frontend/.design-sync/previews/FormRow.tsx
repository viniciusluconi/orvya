import { FormRow, Field, TextInput, Select } from '@orvya/ui';

export const TwoColumns = () => (
  <FormRow>
    <Field label="Nome" required htmlFor="fr-1">
      <TextInput id="fr-1" defaultValue="Maria Aparecida Souza" />
    </Field>
    <Field label="CPF" htmlFor="fr-2">
      <TextInput id="fr-2" placeholder="000.000.000-00" />
    </Field>
    <Field label="E-mail" htmlFor="fr-3">
      <TextInput id="fr-3" type="email" placeholder="nome@exemplo.com.br" />
    </Field>
    <Field label="Telefone" htmlFor="fr-4">
      <TextInput id="fr-4" placeholder="(11) 90000-0000" />
    </Field>
  </FormRow>
);

export const ThreeColumns = () => (
  <FormRow cols={3}>
    <Field label="CEP" htmlFor="fr-5">
      <TextInput id="fr-5" defaultValue="01310-100" />
    </Field>
    <Field label="Cidade" htmlFor="fr-6">
      <TextInput id="fr-6" defaultValue="São Paulo" />
    </Field>
    <Field label="UF" htmlFor="fr-7">
      <Select
        id="fr-7"
        options={[
          { value: 'SP', label: 'SP' },
          { value: 'RJ', label: 'RJ' },
          { value: 'MG', label: 'MG' },
        ]}
        defaultValue="SP"
      />
    </Field>
  </FormRow>
);
