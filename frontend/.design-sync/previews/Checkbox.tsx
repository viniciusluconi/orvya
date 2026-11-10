import { Checkbox } from '@orvya/ui';

export const Default = () => (
  <div className="flex flex-col gap-3">
    <Checkbox label="Dia inteiro" defaultChecked />
    <Checkbox label="Notificar o cliente por e-mail" />
    <Checkbox label="Marcar todos os processos" indeterminate />
  </div>
);

export const Large = () => (
  <div className="flex flex-col gap-3">
    <Checkbox size="lg" label="Aceito os termos de uso" defaultChecked />
    <Checkbox size="lg" label="Receber novidades do Orvya" />
  </div>
);

export const Disabled = () => (
  <div className="flex flex-col gap-3">
    <Checkbox label="Sincronizado com o tribunal" defaultChecked disabled />
    <Checkbox label="Indisponível no seu plano" disabled />
  </div>
);
