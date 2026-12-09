import { useEffect, useRef } from 'react';
import { Dropdown, Button, Icon } from '@orvya/ui';

const ITEMS = [
  { label: 'Editar' },
  { label: 'Duplicar' },
  { label: 'Editar quadro', disabled: true },
  { separator: true },
  { label: 'Excluir', danger: true },
];

export const Closed = () => (
  <Dropdown
    trigger={(p) => (
      <Button variant="outline" iconRight={<Icon name="angle-down" size={14} />} {...p}>
        Ações
      </Button>
    )}
    items={ITEMS}
  />
);

export const Open = () => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.click();
  }, []);
  return (
    <div ref={ref} style={{ height: 260 }}>
      <Dropdown
        trigger={(p) => (
          <Button variant="outline" iconRight={<Icon name="angle-down" size={14} />} {...p}>
            Ações
          </Button>
        )}
        items={ITEMS}
      />
    </div>
  );
};
