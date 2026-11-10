import { useId } from 'react';
import { Icon,type IconName } from '@orvya/ui';
import { RadioGroup, RadioGroupItem } from '@orvya/ui/shadcn/radio-group';
import { Label } from '@orvya/ui/shadcn/label';
import { BILLING_TYPE_LABEL, type BillingType } from '@orvya/shared';
import { cn } from '@orvya/ui/lib/utils';

const METHODS = [
  { value: 'PIX', icon: 'qr_code', description: 'QR Code na própria tela. Confirmação em poucos segundos.', badge: 'Recomendado' },
  { value: 'BOLETO', icon: 'receipt_long', description: 'Linha digitável e PDF aqui mesmo. Compensação em até 3 dias úteis.' },
  { value: 'CREDIT_CARD', icon: 'credit_card', description: 'Cartão digitado na página segura do Asaas. O Orvya não armazena o cartão.' },
] as const satisfies readonly { value: BillingType; icon: IconName; description: string; badge?: string }[];

/** PIX, boleto ou cartão: a forma escolhida vale para todas as faturas do plano, sem captura local de cartão. */
export function PaymentMethods({
  value,
  onChange,
  disabled,
}: {
  value: BillingType;
  onChange: (value: BillingType) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label="Forma de pagamento"
      value={value}
      onValueChange={(v) => onChange(v as BillingType)}
      disabled={disabled}
      className="grid gap-3"
    >
      {METHODS.map((method) => (
        <Label
          key={method.value}
          htmlFor={`${id}-${method.value}`}
          className={cn(
            'flex cursor-pointer items-start gap-3 rounded-lg border p-4 font-normal transition-colors motion-reduce:transition-none hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-ring',
            value === method.value && 'border-primary bg-primary/5',
            disabled && 'cursor-default opacity-60',
          )}
        >
          <RadioGroupItem
            id={`${id}-${method.value}`}
            value={method.value}
            className="mt-0.5"
            aria-labelledby={`${id}-${method.value}-label`}
            aria-describedby={`${id}-${method.value}-description`}
          />
          <span className="min-w-0 flex-1">
            <span id={`${id}-${method.value}-label`} className="flex items-center gap-2 font-semibold">
              <Icon name={method.icon} size={18} />
              {BILLING_TYPE_LABEL[method.value]}
              {'badge' in method && (
                <span className="ml-auto rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-normal text-primary-text">
                  {method.badge}
                </span>
              )}
            </span>
            <span
              id={`${id}-${method.value}-description`}
              className={cn(
                'mt-1 block text-xs leading-5',
                value === method.value ? 'text-foreground/75' : 'text-muted-foreground',
              )}
            >
              {method.description}
            </span>
          </span>
        </Label>
      ))}
    </RadioGroup>
  );
}
