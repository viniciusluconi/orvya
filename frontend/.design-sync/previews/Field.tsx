import { Field, TextInput, Textarea, Select } from '@orvya/ui';

export const Default = () => (
  <div className="w-full max-w-md">
    <Field
      label="Título do processo"
      htmlFor="f-title"
      hint="Use o nome pelo qual a equipe reconhece o caso."
    >
      <TextInput id="f-title" placeholder="Ex.: Ação de cobrança – Mercado Bom Preço" />
    </Field>
  </div>
);

export const RequiredWithCounter = () => (
  <div className="w-full max-w-md">
    <Field label="Título" required htmlFor="f-counter" counter={{ value: 32, max: 116 }}>
      <TextInput id="f-counter" defaultValue="Revisar contrato de honorários" />
    </Field>
  </div>
);

export const WithError = () => (
  <div className="w-full max-w-md">
    <Field label="E-mail do cliente" required htmlFor="f-error" error="Informe um e-mail válido.">
      <TextInput id="f-error" invalid defaultValue="maria.souza@" />
    </Field>
  </div>
);

export const WrappingControls = () => (
  <div className="flex w-full max-w-md flex-col gap-4">
    <Field label="Prioridade" htmlFor="f-priority">
      <Select
        id="f-priority"
        options={[
          { value: 'low', label: 'Baixa' },
          { value: 'mid', label: 'Média' },
          { value: 'high', label: 'Alta' },
        ]}
        defaultValue="mid"
      />
    </Field>
    <Field label="Observações" htmlFor="f-notes">
      <Textarea id="f-notes" placeholder="Anotações internas sobre o atendimento" />
    </Field>
  </div>
);
