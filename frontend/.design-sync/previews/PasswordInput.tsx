import { PasswordInput, Field } from '@orvya/ui';

export const Default = () => (
  <div className="w-80">
    <Field label="Senha" htmlFor="pw-1" hint="Mínimo de 8 caracteres, com letras e números.">
      <PasswordInput id="pw-1" autoComplete="new-password" placeholder="Crie uma senha" />
    </Field>
  </div>
);

export const Filled = () => (
  <div className="w-80">
    <Field label="Senha atual" htmlFor="pw-2">
      <PasswordInput id="pw-2" autoComplete="current-password" defaultValue="segredo-123" />
    </Field>
  </div>
);

export const Invalid = () => (
  <div className="w-80">
    <Field label="Confirmar senha" htmlFor="pw-3" required error="As senhas não coincidem.">
      <PasswordInput id="pw-3" invalid defaultValue="segredo" />
    </Field>
  </div>
);
