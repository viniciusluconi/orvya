import { useState } from 'react';
import { Switch } from '@orvya/ui';

export const Default = () => {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Switch checked={on} onChange={setOn} label="Monitorar publicações" />
      <Switch checked={off} onChange={setOff} label="Enviar resumo semanal por e-mail" />
    </div>
  );
};

export const Disabled = () => (
  <div className="flex flex-col gap-3">
    <Switch checked disabled onChange={() => undefined} label="Backup automático (sempre ativo)" />
    <Switch checked={false} disabled onChange={() => undefined} label="Integração indisponível" />
  </div>
);
