import { Select, Field } from '@orvya/ui';

const PRIORITY = [
  { value: 'low', label: 'Baixa' },
  { value: 'mid', label: 'Média' },
  { value: 'high', label: 'Alta' },
];

export const Default = () => (
  <div className="w-72">
    <Field label="Prioridade" htmlFor="sel-1">
      <Select id="sel-1" options={PRIORITY} defaultValue="mid" />
    </Field>
  </div>
);

export const Placeholder = () => (
  <div className="w-72">
    <Field label="Área do direito" htmlFor="sel-2">
      <Select
        id="sel-2"
        placeholder="Selecione a área"
        defaultValue=""
        options={[
          { value: 'civel', label: 'Cível' },
          { value: 'trabalhista', label: 'Trabalhista' },
          { value: 'familia', label: 'Família', disabled: true },
        ]}
      />
    </Field>
  </div>
);

export const States = () => (
  <div className="flex w-72 flex-col gap-4">
    <Field label="Responsável" htmlFor="sel-3" required error="Escolha um responsável.">
      <Select
        id="sel-3"
        invalid
        placeholder="Selecione"
        defaultValue=""
        options={[
          { value: 'ana', label: 'Ana Lima' },
          { value: 'joao', label: 'João Pereira' },
        ]}
      />
    </Field>
    <Field label="Fase" htmlFor="sel-4">
      <Select
        id="sel-4"
        disabled
        options={[{ value: 'inicial', label: 'Petição inicial' }]}
        defaultValue="inicial"
      />
    </Field>
  </div>
);
