import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Modal, useDraftGuard } from '@orvya/ui';

/**
 * Gaveta lateral do painel (criação, edição e detalhes rápidos). Usa o diálogo do design system: foco preso na
 * gaveta, Esc e clique fora fecham, o foco volta ao botão de origem e a página não rola por trás.
 */
export function Drawer({ open, onClose, title, description, wide, children, footer, headerActions }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: string;
  wide?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  headerActions?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      placement="drawer"
      width={wide ? 'var(--size-sa-drawer-w-wide)' : 'var(--size-sa-drawer-w)'}
      footer={footer}
      headerActions={headerActions}
    >
      {children}
    </Modal>
  );
}

/**
 * Gaveta com formulário: "Cancelar" e o botão principal no rodapé enviam/fecham o formulário do corpo. Pede
 * confirmação antes de descartar o que foi digitado e não fecha enquanto salva.
 */
export function DrawerForm({ open, onClose, title, description, wide, children, submitLabel = 'Salvar', onSubmit, saving, disabled, danger, footerStart }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: string;
  wide?: boolean;
  children: ReactNode;
  submitLabel?: string;
  onSubmit: () => void;
  saving?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** Ação secundária à esquerda do rodapé (ex.: excluir). */
  footerStart?: ReactNode;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const baseline = useRef('');
  const [dirty, setDirty] = useState(false);
  const signature = () => JSON.stringify(Array.from(form.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea') ?? [])
    .map((field) => [field.name || field.id, field.type, field.value, 'checked' in field ? field.checked : undefined]));
  // A linha de base é tirada depois que o formulário monta (e a cada abertura).
  useLayoutEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => { baseline.current = signature(); setDirty(false); });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const guard = useDraftGuard(open && dirty, !!saving);
  const changed = () => queueMicrotask(() => setDirty(signature() !== baseline.current));
  const requestClose = () => { if (!saving) void guard.close(onClose); };
  return (
    <Modal
      open={open}
      onClose={requestClose}
      title={title}
      description={description}
      placement="drawer"
      width={wide ? 'var(--size-sa-drawer-w-wide)' : 'var(--size-sa-drawer-w)'}
      footer={
        <>
          {footerStart && <div className="mr-auto">{footerStart}</div>}
          <Button variant="ghost" onClick={requestClose} disabled={saving}>Cancelar</Button>
          <Button type="submit" form={formId} variant={danger ? 'destructive' : 'default'} loading={saving} disabled={disabled}>{submitLabel}</Button>
        </>
      }
    >
      <form
        id={formId}
        ref={form}
        noValidate
        className="space-y-4"
        onChangeCapture={changed}
        onInputCapture={changed}
        onSubmit={(event) => {
          event.preventDefault();
          if (saving || disabled) return;
          guard.commit();
          onSubmit();
        }}
      >
        {children}
      </form>
    </Modal>
  );
}
