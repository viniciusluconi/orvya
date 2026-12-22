import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { confirm } from '@/lib/dialogs';
import {
  editableToHtml,
  hasFormat,
  htmlToEditable,
  isEmptyHtml,
  sameEditable,
  updateEditable,
  type EditableText,
} from '@/lib/html';
import { colors, fonts, typography } from '@/theme';
import { Button } from './Button';
import { Field, FieldFrame, type FieldProps } from './Field';
import { RichTextView } from './RichText';
import { Text } from './Text';

export interface RichTextFieldProps extends Pick<
  FieldProps,
  'label' | 'required' | 'error' | 'hint' | 'style'
> {
  /** HTML, como veio do servidor ou do último `onChange`. */
  value: string;
  /** HTML pronto para enviar; vazio quando não há texto. Só é chamado quando a pessoa altera o texto. */
  onChange: (html: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Altura mínima da área de texto; por padrão, a do editor do web. */
  minHeight?: number;
}

interface Draft {
  /** HTML de onde o texto saiu: volta idêntico enquanto o texto for o mesmo. */
  source: string;
  initial: EditableText & { lossy: boolean };
  current: EditableText;
  /** Último HTML entregue em `onChange`. */
  emitted: string;
  /** A pessoa aceitou perder a formatação especial. */
  simple: boolean;
}

function draftOf(source: string): Draft {
  const initial = htmlToEditable(source);
  return { source, initial, current: initial, emitted: source, simple: false };
}

/**
 * Texto longo que o servidor guarda em HTML. No celular ele é escrito como texto simples, com listas por marcador
 * ("- " e "1. "); as regras de ida e volta estão em `@/lib/html`. Quando o que veio do web tem formatação que o texto
 * simples perderia, o campo mostra o conteúdo pronto e só abre a edição depois de um aviso. Abrir o campo, ou desfazer o
 * que se digitou, nunca altera o valor.
 */
export function RichTextField({
  label,
  required,
  error,
  hint,
  style,
  value,
  onChange,
  placeholder = 'Digite seu texto aqui',
  disabled,
  minHeight = 144,
}: RichTextFieldProps) {
  const [draft, setDraft] = useState(() => draftOf(value));
  const [seen, setSeen] = useState(value);
  const [focused, setFocused] = useState(false);
  // O valor pode mudar por fora (registro carregado, formulário reaberto).
  if (value !== seen) {
    setSeen(value);
    if (value !== draft.emitted) setDraft(draftOf(value));
  }

  const locked = draft.initial.lossy && !draft.simple && !!draft.initial.text.trim();

  if (disabled || locked)
    return (
      <Field
        label={label}
        required={required}
        error={error}
        hint={disabled ? hint : 'Este texto tem formatação que só dá para editar no computador.'}
        style={style}
      >
        <FieldFrame invalid={!!error} disabled={disabled} style={styles.frame}>
          <View style={[styles.content, { minHeight: disabled ? undefined : minHeight }]}>
            {isEmptyHtml(value) ? (
              <Text variant="input" tone="muted">
                {placeholder}
              </Text>
            ) : (
              <RichTextView html={value} />
            )}
          </View>
        </FieldFrame>
        {!disabled && (
          <Button
            title="Editar como texto simples"
            icon="edit"
            variant="neutral"
            style={styles.action}
            onPress={async () => {
              const accepted = await confirm({
                title: 'Editar como texto simples?',
                message:
                  'Ao alterar o texto, a formatação especial (cores, títulos, alinhamento, links e tabelas) será perdida. Os parágrafos, as listas e o negrito continuam.',
                confirmLabel: 'Editar',
                destructive: true,
              });
              if (accepted) setDraft((current) => ({ ...current, simple: true }));
            }}
          />
        )}
      </Field>
    );

  return (
    <Field
      label={label}
      required={required}
      error={error}
      hint={
        hint ??
        (hasFormat(draft.current)
          ? 'O negrito, o itálico e o sublinhado do texto são mantidos.'
          : 'Para fazer uma lista, comece a linha com "- " ou "1. ".')
      }
      style={style}
    >
      <FieldFrame focused={focused} invalid={!!error} style={styles.frame}>
        <TextInput
          accessibilityLabel={label}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          maxFontSizeMultiplier={1.4}
          multiline
          textAlignVertical="top"
          // Só depois do aviso: a pessoa acabou de pedir para editar.
          autoFocus={draft.simple}
          value={draft.current.text}
          onChangeText={(text) => {
            const current = updateEditable(draft.current, text);
            const html = sameEditable(current, draft.initial) ? draft.source : editableToHtml(current);
            setDraft({ ...draft, current, emitted: html });
            onChange(html);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { minHeight, maxHeight: Math.max(minHeight, 280) }]}
        />
      </FieldFrame>
    </Field>
  );
}

const styles = StyleSheet.create({
  frame: { alignItems: 'flex-start' },
  content: { flex: 1, minWidth: 0, padding: 10 },
  action: { alignSelf: 'flex-start' },
  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    fontSize: typography.input.fontSize,
    lineHeight: typography.input.lineHeight,
    color: colors.text,
  },
});
