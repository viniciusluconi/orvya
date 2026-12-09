import { FormStack, FormRow, Field, TextInput, Textarea, Select, Checkbox } from '@orvya/ui';

export const NewTask = () => (
  <div className="max-w-2xl">
    <FormStack>
      <Field label="Título" required htmlFor="fs-1" counter={{ value: 30, max: 116 }}>
        <TextInput id="fs-1" defaultValue="Protocolar contestação no TJSP" />
      </Field>
      <FormRow>
        <Field label="Responsável" htmlFor="fs-2">
          <Select
            id="fs-2"
            options={[
              { value: 'ana', label: 'Ana Lima' },
              { value: 'joao', label: 'João Pereira' },
            ]}
            defaultValue="ana"
          />
        </Field>
        <Field label="Prazo" htmlFor="fs-3">
          <TextInput id="fs-3" defaultValue="18/11/2026" />
        </Field>
      </FormRow>
      <Field label="Descrição" htmlFor="fs-4">
        <Textarea id="fs-4" placeholder="Detalhes da tarefa" />
      </Field>
      <Checkbox label="Avisar a equipe quando concluir" defaultChecked />
    </FormStack>
  </div>
);
