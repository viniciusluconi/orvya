import { isValidCnj, onlyDigits } from '@orvya/shared';
import type { ComponentProps } from 'react';
import { MaskField } from '@/components/Field';

/** Número do processo. Com os vinte algarismos e o dígito errado, o erro aparece na hora, sem esperar o envio. */
export function CnjField({ error, ...field }: Omit<ComponentProps<typeof MaskField>, 'mask'>) {
  const mistyped = onlyDigits(field.value).length === 20 && !isValidCnj(field.value);
  return <MaskField {...field} mask="cnj" error={error ?? (mistyped ? 'Número CNJ inválido' : undefined)} />;
}
