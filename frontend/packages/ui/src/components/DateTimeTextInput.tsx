import type { ComponentProps } from 'react';
import { brToIso, isoToBr, masks } from '../masks';
import { TextInput } from './Form';

/** Um instante local em edição. A data válida sai em ISO; partes incompletas continuam editáveis. */
export function DateTimeTextInput({
  day,
  clock,
  onChange,
  onKeyDown,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'value' | 'onChange'> & {
  day: string | null | undefined;
  clock: string;
  onChange: (day: string | null, clock: string) => void;
}) {
  const date = isoToBr(day) || day || '';
  const text = date && clock ? `${date} ${clock}` : date;
  return (
    <TextInput
      {...props}
      inputMode="numeric"
      placeholder="dd/mm/aaaa hh:mm"
      value={text}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const field = event.currentTarget;
        const pos = field.selectionStart;
        if (pos === null || pos !== field.selectionEnd) return;
        // Apagar junto de um separador também alcança o dígito adjacente.
        if (event.key === 'Backspace' && pos > 1 && /\D/.test(text.charAt(pos - 1)))
          field.setSelectionRange(pos - 2, pos);
        if (event.key === 'Delete' && pos < text.length && /\D/.test(text.charAt(pos)))
          field.setSelectionRange(pos, pos + 2);
      }}
      onChange={(event) => {
        const field = event.currentTarget;
        const beforeCaret = field.value.slice(0, field.selectionStart ?? field.value.length);
        const next = masks.dateTime(field.value);
        if (next !== field.value) {
          const caret = masks.dateTime(beforeCaret).length;
          field.value = next;
          field.setSelectionRange(caret, caret);
        }
        const rawDay = next.slice(0, 10);
        onChange(brToIso(rawDay) ?? (rawDay || null), next.slice(11));
      }}
    />
  );
}
