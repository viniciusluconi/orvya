import { useEffect, useRef, useState } from 'react';
import { Popover, Button, Icon, MiniCalendar } from '@orvya/ui';

export const WithCalendar = () => {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('2026-11-18');
  useEffect(() => setOpen(true), []);
  return (
    <div style={{ height: 420 }}>
      <Button
        ref={anchor}
        variant="outline"
        icon={<Icon name="calendar-alt" size={16} />}
        onClick={() => setOpen(true)}
      >
        18/11/2026
      </Button>
      <Popover
        anchor={anchor as React.RefObject<HTMLElement>}
        open={open}
        onClose={() => setOpen(false)}
        align="start"
        label="Escolher data"
      >
        <MiniCalendar value={date} onSelect={(d) => setDate(d ?? '')} />
      </Popover>
    </div>
  );
};

export const Content = () => {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  return (
    <div style={{ height: 260 }}>
      <Button ref={anchor} variant="outline" onClick={() => setOpen(true)}>
        Comentários
      </Button>
      <Popover
        anchor={anchor as React.RefObject<HTMLElement>}
        open={open}
        onClose={() => setOpen(false)}
        align="start"
        role="dialog"
        label="Comentários recentes"
      >
        <div className="w-72 p-4 text-sm">
          <p className="m-0 font-semibold">Ana Lima</p>
          <p className="m-0 mt-1 text-muted-foreground">Contestação revisada, pode protocolar amanhã cedo.</p>
        </div>
      </Popover>
    </div>
  );
};
