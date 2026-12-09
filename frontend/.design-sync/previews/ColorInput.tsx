import { ColorInput, Field } from '@orvya/ui';

export const Default = () => (
  <div className="w-48">
    <Field label="Cor da etiqueta" htmlFor="color-1">
      <ColorInput id="color-1" defaultValue="#007EBD" />
    </Field>
  </div>
);

// Exemplos nas cores de status da identidade (vermelho, âmbar e verde); a cor é escolhida pela pessoa no campo.
export const Palette = () => (
  <div className="flex gap-4">
    <div className="w-28">
      <Field label="Urgente" htmlFor="color-2">
        <ColorInput id="color-2" defaultValue="#BA3630" />
      </Field>
    </div>
    <div className="w-28">
      <Field label="Em andamento" htmlFor="color-3">
        <ColorInput id="color-3" defaultValue="#A24E00" />
      </Field>
    </div>
    <div className="w-28">
      <Field label="Concluído" htmlFor="color-4">
        <ColorInput id="color-4" defaultValue="#067D4D" />
      </Field>
    </div>
  </div>
);
