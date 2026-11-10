import { ProgressBar } from '@orvya/ui';

export const Tones = () => (
  <div className="flex w-full max-w-md flex-col gap-4">
    <ProgressBar showLabel showValue label="Armazenamento usado" value={65} />
    <ProgressBar showLabel showValue label="Prazos cumpridos no mês" value={92} tone="success" />
    <ProgressBar showLabel showValue label="Processos monitorados" value={82} tone="warning" />
    <ProgressBar showLabel showValue label="Usuários do plano" value={100} tone="danger" />
  </div>
);

export const BarOnly = () => (
  <div className="w-full max-w-md">
    <ProgressBar label="Progresso do checklist" value={40} tone="success" />
  </div>
);
