import type { ReactNode } from 'react';
import { Icon, RadioGroup } from '@orvya/ui';
import type { BillingType } from '@orvya/shared';
import { BoletoGlyph, PixLogo } from './PaymentBrands';

const METHODS: { value: BillingType; label: string; icon: ReactNode; description: string }[] = [
  {
    value: 'CREDIT_CARD',
    label: 'Cartão de crédito',
    icon: <Icon name="credit-card" size="md" />,
    description: 'Aprovação imediata',
  },
  { value: 'PIX', label: 'Pix', icon: <PixLogo />, description: 'Confirmação em segundos' },
  { value: 'BOLETO', label: 'Boleto', icon: <BoletoGlyph />, description: 'Até 3 dias úteis' },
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
  const methods = METHODS.filter((method) => !options || options.includes(method.value));
  return (
    <RadioGroup
      variant="cards"
      ariaLabel="Forma de pagamento"
      value={value}
      onChange={onChange}
      disabled={disabled}
      options={methods}
    />
  );
}
