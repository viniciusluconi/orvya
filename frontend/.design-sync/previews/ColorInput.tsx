import { ColorInput, Field } from '@orvya/ui';

export const Default = () => (
  <div className="w-48">
    <Field label="Cor da etiqueta" htmlFor="color-1">
      <ColorInput id="color-1" defaultValue="#007EBD" />
    </Field>
  </div>
);

export const Palette = () => (
  <div className="flex gap-4">
    <div className="w-28"><Field label="Urgente" htmlFor="color-2"><ColorInput id="color-2" defaultValue="#D92D20" /></Field></div>
    <div className="w-28"><Field label="Em andamento" htmlFor="color-3"><ColorInput id="color-3" defaultValue="#F79009" /></Field></div>
    <div className="w-28"><Field label="Concluído" htmlFor="color-4"><ColorInput id="color-4" defaultValue="#02883C" /></Field></div>
  </div>
);
