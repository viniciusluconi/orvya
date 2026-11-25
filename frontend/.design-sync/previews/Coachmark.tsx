import { useEffect, useRef, useState } from 'react';
import { Coachmark, Button, Icon } from '@orvya/ui';

// Card harness note: preview cards render inside a transformed wrapper, which becomes the containing
// block for Coachmark's `position: fixed` pulse ring (measured in viewport coords) and shifts it by the
// wrapper's offset. The effect below undoes only that harness offset so the card matches the app.
function useUnshiftFixedPulse(root: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const fix = () => {
      const pulse = document.querySelector<HTMLElement>('[data-slot="coachmark-pulse"]');
      if (!pulse) return;
      let cb: HTMLElement | null = pulse.parentElement;
      while (cb && getComputedStyle(cb).transform === 'none') cb = cb.parentElement;
      const r = cb?.getBoundingClientRect();
      pulse.style.translate = r ? `${-r.left}px ${-r.top}px` : '';
    };
    fix();
    const mo = new MutationObserver(fix);
    mo.observe(root.current ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
    return () => mo.disconnect();
  }, [root]);
}

export const Default = () => {
  const [open, setOpen] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  useUnshiftFixedPulse(root);
  return (
    <div ref={root} style={{ height: 320, paddingTop: 24 }}>
      <Button id="coach-target" icon={<Icon name="plus" size={16} />}>Novo processo</Button>
      {open && (
        <Coachmark target="#coach-target" title="Cadastre seu primeiro processo" onDismiss={() => setOpen(false)}>
          Informe o número CNJ e o Orvya busca as movimentações automaticamente no tribunal.
        </Coachmark>
      )}
    </div>
  );
};
