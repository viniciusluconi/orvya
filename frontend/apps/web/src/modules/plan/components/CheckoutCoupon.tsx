import { useId, useState } from 'react';
import { Button, Field, Icon, TextInput } from '@orvya/ui';
import { couponCode } from '@orvya/shared';

/** Cupom da contratação: quem calcula e recusa é a prévia da API, refeita a cada código aplicado. */
export function CheckoutCoupon({
  applied,
  checking,
  initial,
  error,
  disabled,
  onApply,
  onInvalid,
}: {
  applied: string | null;
  checking: boolean;
  initial: string;
  error: string | null;
  disabled?: boolean;
  onApply: (code: string | null) => void;
  onInvalid: (message: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const apply = () => {
    const parsed = couponCode.safeParse(draft);
    if (parsed.success) onApply(parsed.data);
    else onInvalid(parsed.error.issues[0]?.message ?? 'Cupom inválido.');
  };
  if (applied)
    return (
      <div className="rounded-lg border px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <p className="m-0 flex min-w-0 items-center gap-2">
            <Icon name="check-circle" size="sm" className="text-primary-text" />
            <span className="min-w-0 break-words">Cupom {applied} aplicado</span>
          </p>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              setDraft('');
              onApply(null);
            }}
          >
            Remover
          </Button>
        </div>
        <p className="m-0 mt-1 text-muted-foreground">
          O desconto vale enquanto o plano e o ciclo forem mantidos.
        </p>
      </div>
    );
  return (
    <Field label="Cupom de desconto" htmlFor={id} error={error}>
      <div className="flex items-start gap-2">
        <TextInput
          id={id}
          value={draft}
          maxLength={30}
          autoComplete="off"
          invalid={!!error}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value.toUpperCase())}
          onKeyDown={(event) => {
            // Enter aqui aplica o cupom em vez de enviar a contratação.
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (draft.trim()) apply();
          }}
        />
        <Button variant="outline" loading={checking} disabled={disabled || !draft.trim()} onClick={apply}>
          Aplicar
        </Button>
      </div>
    </Field>
  );
}
