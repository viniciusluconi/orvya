import { useId } from 'react';
import { SIGNUP_SOURCE_LABELS, type SignupSource } from '@orvya/shared';
import { Field, Select, TextInput } from '@orvya/ui';

export interface HowHeardValue {
  source: SignupSource | '';
  other: string;
}

export const EMPTY_HOW_HEARD: HowHeardValue = { source: '', other: '' };

/** Corpo `attribution` do cadastro: sem resposta, não vai (a pergunta é opcional). */
export function howHeardAttribution(value: HowHeardValue): { sources: SignupSource[]; other: string } | undefined {
  if (!value.source) return undefined;
  return { sources: [value.source], other: value.source === 'OTHER' ? value.other.trim() : '' };
}

/**
 * "Como conheceu o Orvya?" (opcional), nas etapas de dados do cadastro: mede o que não deixa rastro técnico (boca a
 * boca, palestra, grupo de WhatsApp). A resposta aparece no Super Admin, na ficha da pessoa e do escritório.
 */
export function HowHeardField({ value, onChange, disabled, error }: { value: HowHeardValue; onChange: (value: HowHeardValue) => void; disabled?: boolean; error?: string }) {
  const id = useId();
  const options = (Object.keys(SIGNUP_SOURCE_LABELS) as SignupSource[]).map((key) => ({ value: key, label: SIGNUP_SOURCE_LABELS[key] }));
  return (
    <>
      <Field htmlFor={`${id}-source`} label="Como conheceu o Orvya?" hint="Opcional.">
        <Select id={`${id}-source`} value={value.source} disabled={disabled} placeholder="Escolha uma opção" options={options}
          onChange={(event) => onChange({ ...value, source: event.target.value as SignupSource | '' })} />
      </Field>
      {value.source === 'OTHER' && (
        <Field htmlFor={`${id}-other`} label="Conte como foi" required error={error}>
          <TextInput id={`${id}-other`} maxLength={300} disabled={disabled} value={value.other} onChange={(event) => onChange({ ...value, other: event.target.value })} />
        </Field>
      )}
    </>
  );
}
