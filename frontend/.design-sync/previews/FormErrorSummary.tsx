import { FormErrorSummary, Field, TextInput, FormStack } from '@orvya/ui';

export const Default = () => (
  <form className="w-full max-w-md" noValidate>
    <FormErrorSummary errors={{ name: true, email: true }} />
    <FormStack>
      <Field label="Nome" required htmlFor="fes-1" error="Informe o nome.">
        <TextInput id="fes-1" invalid />
      </Field>
      <Field label="E-mail" required htmlFor="fes-2" error="Informe um e-mail válido.">
        <TextInput id="fes-2" invalid defaultValue="maria@" />
      </Field>
      <Field label="Telefone" htmlFor="fes-3">
        <TextInput id="fes-3" defaultValue="(11) 98888-7777" />
      </Field>
    </FormStack>
  </form>
);
