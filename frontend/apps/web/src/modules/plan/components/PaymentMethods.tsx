import { useId, type ReactNode } from 'react';
import { Icon } from '@orvya/ui';
import { RadioGroup, RadioGroupItem } from '@orvya/ui/shadcn/radio-group';
import { Label } from '@orvya/ui/shadcn/label';
import type { BillingType } from '@orvya/shared';
import { cn } from '@orvya/ui/lib/utils';
import { BoletoGlyph, PixLogo } from './PaymentBrands';

const METHODS: { value: BillingType; label: string; icon: ReactNode; hint: string }[] = [
  { value: 'CREDIT_CARD', label: 'Cartão de crédito', icon: <Icon name="credit_card" size="md" />, hint: 'Aprovação imediata' },
  { value: 'PIX', label: 'Pix', icon: <PixLogo />, hint: 'Confirmação em segundos' },
  { value: 'BOLETO', label: 'Boleto', icon: <BoletoGlyph />, hint: 'Até 3 dias úteis' },
];

/**
 * Cartão, Pix ou boleto em blocos lado a lado (empilhados no celular). Todas as formas são pagas dentro do Orvya;
 * `options` restringe as formas oferecidas (por exemplo, às que a fatura aceita).
 */
export function PaymentMethods({
  value,
  onChange,
  disabled,
  options,
}: {
  value: BillingType;
  onChange: (value: BillingType) => void;
  disabled?: boolean;
  options?: readonly BillingType[];
}) {
  const id = useId();
  const methods = METHODS.filter((method) => !options || options.includes(method.value));
  return (
    <RadioGroup
      aria-label="Forma de pagamento"
      value={value}
      onValueChange={(v) => onChange(v as BillingType)}
      disabled={disabled}
      className={cn('grid gap-3', methods.length === 3 ? 'sm:grid-cols-3' : methods.length === 2 && 'sm:grid-cols-2')}
    >
      {methods.map((method) => {
        const selected = value === method.value;
        return (
          <Label
            key={method.value}
            htmlFor={`${id}-${method.value}`}
            className={cn(
              'flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-card p-3.5 font-normal transition-colors motion-reduce:transition-none hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-ring',
              selected && 'border-primary bg-primary/5 ring-1 ring-primary hover:bg-primary/5',
              disabled && 'cursor-default opacity-60',
            )}
          >
            <RadioGroupItem
              id={`${id}-${method.value}`}
              value={method.value}
              className="mt-0.5"
              aria-labelledby={`${id}-${method.value}-label`}
              aria-describedby={`${id}-${method.value}-hint`}
            />
            <span className="min-w-0 flex-1">
              <span
                id={`${id}-${method.value}-label`}
                className="flex items-start gap-2 text-sm font-semibold leading-5 text-foreground"
              >
                <span className="flex h-5 shrink-0 items-center">{method.icon}</span>
                {method.label}
              </span>
              <span
                id={`${id}-${method.value}-hint`}
                className={cn('mt-1 block text-xs leading-4', selected ? 'text-ink-neutral/75' : 'text-muted-foreground')}
              >
                {method.hint}
              </span>
            </span>
          </Label>
        );
      })}
    </RadioGroup>
  );
}
