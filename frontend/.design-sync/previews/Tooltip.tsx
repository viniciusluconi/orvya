import { useEffect, useRef } from 'react';
import { Tooltip, Button, IconButton, Icon } from '@orvya/ui';

export const OnButton = () => {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector('button')?.focus();
  }, []);
  return (
    <div ref={root} style={{ paddingTop: 72 }}>
      <Tooltip content="Aplica-se aos processos e seus andamentos.">
        <Button variant="outline">Escopo do painel</Button>
      </Tooltip>
    </div>
  );
};

export const OnText = () => {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector('span')?.focus();
  }, []);
  return (
    <div ref={root} className="text-sm" style={{ paddingTop: 72 }}>
      Comentário publicado{' '}
      <Tooltip content="18/11/2026 às 14:32">
        <span className="text-muted-foreground">há 2 horas</span>
      </Tooltip>
    </div>
  );
};

export const ViaTitleProp = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Marcar como importante">
      <Icon name="star" />
    </IconButton>
    <Button variant="outline" disabled title="Disponível apenas para administradores">
      Excluir escritório
    </Button>
  </div>
);
