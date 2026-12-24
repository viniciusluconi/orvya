import { useState, type Ref } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { Field, FieldFrame, type TextInputRef } from '@/components/Field';
import { colors, space, typography } from '@/theme';

export const CODE_LENGTH = 6;

/** Código de seis números que chega por e-mail. É texto, para não perder zeros à esquerda. */
export function CodeField({
  value,
  onChange,
  error,
  hint,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (code: string) => void;
  error?: string;
  hint?: string;
  disabled?: boolean;
  inputRef?: Ref<TextInputRef>;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Field label="Código recebido" required error={error} hint={hint}>
      <FieldFrame focused={focused} invalid={!!error} disabled={disabled}>
        <TextInput
          ref={inputRef}
          testID="codigo"
          accessibilityLabel="Código recebido"
          autoFocus
          editable={!disabled}
          value={value}
          // Colado do e-mail, o código pode vir com espaços ou traços.
          onChangeText={(text) => onChange(text.replace(/\D/g, '').slice(0, CODE_LENGTH))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          selectionColor={colors.primary}
          maxFontSizeMultiplier={1.4}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, !!error && { color: colors.danger }]}
        />
      </FieldFrame>
    </Field>
  );
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: space.md,
    textAlign: 'center',
    fontWeight: typography.title.fontWeight,
    fontSize: typography.title.fontSize,
    letterSpacing: 8,
    color: colors.text,
  },
});
