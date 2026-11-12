import { Popover, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronRight, Circle, Lightbulb, Plus, Trash2, X } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Counter } from './Chips';
import { Button } from '@orvya/ui/shadcn/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@orvya/ui/shadcn/card';
import { Progress } from '@orvya/ui/shadcn/progress';
import { OVERLAY_LAYERS } from './overlays';

/** Balão de ajuda com contorno pulsante ao redor de todo o alvo. */
export function Coachmark({
  target,
  title,
  children,
  onDismiss,
}: {
  target: string;
  title: string;
  children: ReactNode;
  onDismiss: () => void;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [radius, setRadius] = useState('8px');
  const panel = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  const priorFocus = useRef<HTMLElement | null>(null);
  useEffect(() => { priorFocus.current = document.activeElement as HTMLElement; }, []);
  const close = () => {
    const ownedFocus = panel.current?.contains(document.activeElement);
    dismiss.current();
    if (ownedFocus && priorFocus.current?.isConnected) priorFocus.current.focus();
  };
  dismiss.current = onDismiss;
  useLayoutEffect(() => {
    // Só ancora em alvo visível na viewport e sem camada por cima: o balão nunca cobre ações sem referência.
    const update = () => {
      const element = !document.querySelector(OVERLAY_LAYERS) ? document.querySelector(target) : null;
      const bounds = element?.getBoundingClientRect();
      if (element) setRadius(window.getComputedStyle(element).borderRadius || '8px');
      setRect(
        bounds &&
          bounds.width > 0 &&
          bounds.height > 0 &&
          bounds.bottom > 0 &&
          bounds.top < window.innerHeight &&
          bounds.right > 0 &&
          bounds.left < window.innerWidth
          ? bounds
          : null,
      );
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true });
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [target]);
  if (!rect) return null;
  return (
    <>
      <span
        data-slot="coachmark-pulse"
        aria-hidden
        className="pointer-events-none fixed z-50 animate-pulse border-2 border-primary motion-reduce:animate-none"
        style={{ top: rect.top - 5, left: rect.left - 5, width: rect.width + 10, height: rect.height + 10, borderRadius: `calc(${radius} + 5px)` }}
      />
      <Popover open onOpenChange={(open) => { if (!open) close(); }}>
        <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => rect } }} />
        <PopoverContent
          ref={panel}
          aria-label={title}
          align="start"
          sideOffset={14}
          className="pointer-events-none z-50 w-[340px] max-w-[calc(100vw-2rem)] bg-primary-action text-primary-foreground ring-primary/20"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
        <div className="mb-2 flex items-center gap-2 font-normal">
          <Lightbulb aria-hidden className="size-4.5 shrink-0 text-primary-foreground" />
          {title}
        </div>
        <div className="leading-relaxed text-primary-foreground">{children}</div>
        <div className="mt-2 flex justify-end">
          <Button type="button" variant="link" size="sm" className="pointer-events-auto text-primary-foreground hover:text-primary-foreground hover:underline focus-visible:ring-primary-foreground/60" onClick={close}>
            Entendi
          </Button>
        </div>
        </PopoverContent>
      </Popover>
    </>
  );
}

export interface ChecklistStep {
  key: string;
  label: string;
  done: boolean;
  onClick?: () => void;
}

/** Checklist de onboarding por módulo — pílula inferior esquerda + painel (doc 02 §4.14). */
export function ChecklistWidget({
  title,
  icon,
  steps,
  footer,
  onHide,
}: {
  title: string;
  icon?: ReactNode;
  steps: ChecklistStep[];
  footer?: ReactNode;
  onHide?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const update = () => setCovered(!!document.querySelector(OVERLAY_LAYERS));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector(OVERLAY_LAYERS)) { event.stopPropagation(); close(); } };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open]);
  const done = steps.filter((x) => x.done).length;
  const pending = steps.length - done;
  const percent = (done / Math.max(1, steps.length)) * 100;
  return (
    <>
      {open && !covered && (
        <Card
          role="dialog"
          aria-label={title}
          className="fixed bottom-[68px] left-4 z-40 w-[260px] overflow-hidden rounded-[8px]"
        >
          <CardHeader className="">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="">{title}</CardTitle>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Fechar guia" onClick={close}>
                <X className="size-5!" />
              </Button>
            </div>
            <div className="text-xs text-muted-foreground">
              {done} de {steps.length} concluídas
            </div>
            <Progress
              aria-label="Etapas concluídas"
              aria-valuenow={percent}
              value={percent}
              className="mt-1 bg-accent [&>[data-slot=progress-indicator]]:bg-primary-action"
            />
          </CardHeader>
          <CardContent className="">
            <ul className="m-0 list-none p-0">
              {steps.map((st) => {
                const body = (
                  <>
                    {st.done ? (
                      <CheckCircle2 aria-hidden filled className="text-primary-text" />
                    ) : (
                      <Circle aria-hidden className="text-muted-foreground" />
                    )}
                    <span className={cn('flex-1 text-left whitespace-normal', st.done && 'text-primary-text line-through')}>{st.label}</span>
                    {!st.done && st.onClick && <ChevronRight aria-hidden className="text-muted-foreground" />}
                  </>
                );
                return (
                  <li key={st.key}>
                    {st.onClick ? (
                      <Button type="button" variant="ghost" className="w-full justify-start" onClick={st.onClick}>
                        {body}
                      </Button>
                    ) : (
                      <div className="flex items-center gap-2 px-4 py-2 text-sm [&_:is(svg,[data-symbol])]:size-4.5 [&_:is(svg,[data-symbol])]:shrink-0">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </CardContent>
          {(footer || onHide) && (
            <CardFooter className="flex-wrap">
              {footer}
              {onHide && (
                <Button type="button" variant="link" size="sm" className="" onClick={onHide}>
                  Ocultar este guia
                </Button>
              )}
            </CardFooter>
          )}
        </Card>
      )}
      <Button
        ref={trigger}
        hidden={covered}
        type="button"
        className="fixed bottom-4 left-4 z-40 [&[hidden]]:hidden"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        {icon}
        {title}
        {pending > 0 && (
          <Counter value={pending} red className="absolute -top-1.5 -right-1" />
        )}
      </Button>
    </>
  );
}

/** Link "+ Adicionar …" usado em campos repetíveis. */
export function AddLink({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="link" className="" onClick={onClick} disabled={disabled}>
      <Plus aria-hidden />
      {children}
    </Button>
  );
}

/** Linhas repetíveis com lixeira por linha (telefones, e-mails, envolvidos...). */
export function RepeatableRows<T>({
  items,
  onChange,
  render,
  empty,
  addLabel,
  minRows = 0,
}: {
  items: T[];
  onChange: (v: T[]) => void;
  render: (item: T, update: (v: T) => void, index: number) => ReactNode;
  empty: () => T;
  addLabel: string;
  minRows?: number;
}) {
  return (
    <div data-slot="repeatable-rows" className="flex flex-col gap-3">
      {items.map((it, i) => (
        <div key={i} className="flex items-end gap-3">
          <div className="min-w-0 flex-1">{render(it, (v) => onChange(items.map((x, j) => (j === i ? v : x))), i)}</div>
          {items.length > minRows && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Remover linha"
              className=""
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
        </div>
      ))}
      <div>
        <AddLink onClick={() => onChange([...items, empty()])}>{addLabel}</AddLink>
      </div>
    </div>
  );
}
