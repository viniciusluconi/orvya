import { Stack, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { goBack } from '@/lib/navigation';
import { confirmDiscard } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { colors, hairline, size, space } from '@/theme';
import { Button } from './Button';
import { HeaderButton } from './Header';
import { Footer, FOOTER_HEIGHT } from './Screen';
import { Banner } from './States';
import { Text } from './Text';
import { useToast } from './Toast';

/**
 * Resultado de um envio: `true` salvou e a tela fecha; uma função salvou e leva a outro lugar no lugar de fechar;
 * `false` (ou nada) mantém a tela aberta.
 */
export type Submitted = boolean | (() => void);

/**
 * Formulário em folha: "Cancelar" à esquerda, a ação principal fixa no fim, acima do teclado. Sair com alterações
 * pergunta antes; enquanto salva, a tela não fecha; depois de salvar, fecha sem perguntar.
 */
export function FormScreen({
  title,
  submitLabel = 'Salvar',
  onSubmit,
  submitting,
  dirty,
  disabled,
  invalid,
  secondary,
  children,
}: {
  title: string;
  submitLabel?: string;
  onSubmit: () => Promise<Submitted | void> | void;
  submitting?: boolean;
  /** Há alterações ainda não salvas. */
  dirty?: boolean;
  disabled?: boolean;
  /** Rótulos dos campos com erro, para o aviso no topo. */
  invalid?: string[];
  /** Ação ao lado da principal. */
  secondary?: ReactNode;
  children: ReactNode;
}) {
  const release = useUnsavedGuard(!!dirty, !!submitting);
  const scroll = useRef<ComponentRef<typeof KeyboardAwareScrollView>>(null);
  const problems = invalid?.length ?? 0;
  // O aviso dos campos com erro fica no topo: a tela sobe até ele quando a conferência recusa o envio.
  useEffect(() => {
    if (problems) scroll.current?.scrollTo({ y: 0, animated: true });
  }, [problems]);
  const submit = async () => {
    const done = await onSubmit();
    if (!done) return;
    release();
    if (typeof done === 'function') done();
    else goBack();
  };
  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title,
          gestureEnabled: !submitting,
          headerLeft: () => <HeaderButton title="Cancelar" disabled={submitting} onPress={goBack} />,
        }}
      />
      <KeyboardAwareScrollView
        ref={scroll}
        style={styles.fill}
        bottomOffset={FOOTER_HEIGHT + space.xxl}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={styles.content}
      >
        {problems > 0 && (
          <Banner tone="danger" title="Revise os campos indicados">
            {invalid?.join(', ')}
          </Banner>
        )}
        {children}
      </KeyboardAwareScrollView>
      <Footer>
        {secondary}
        <Button
          title={submitLabel}
          size="lg"
          style={styles.fill}
          loading={submitting}
          disabled={disabled}
          haptic
          onPress={() => void submit()}
        />
      </Footer>
    </View>
  );
}

/**
 * Pergunta antes de sair com alterações e segura a saída enquanto um envio está em andamento. Devolve a função que libera
 * a saída, para chamar depois de salvar e antes de navegar.
 */
export function useUnsavedGuard(dirty: boolean, busy = false): () => void {
  const [leaving, setLeaving] = useState(false);
  const disable = usePreventRemove((dirty || busy) && !leaving, ({ repeat }) => {
    if (busy) return;
    void confirmDiscard().then((discard) => {
      if (!discard) return;
      setLeaving(true);
      repeat();
    });
  });
  return useCallback(() => {
    setLeaving(true);
    disable();
  }, [disable]);
}

/** Grupo de campos com título, separado por uma linha. */
export function FormSection({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      {!!title && (
        <View style={styles.sectionHeader}>
          <Text variant="heading" accessibilityRole="header">
            {title}
          </Text>
          {!!description && <Text tone="muted">{description}</Text>}
        </View>
      )}
      {children}
    </View>
  );
}

/**
 * Valores de um formulário com erros por campo. `submit` confere, envia e trata a recusa: erro de campo da API vai para o
 * campo; os demais viram aviso. O formulário só está alterado quando difere dos valores de abertura (ou do último
 * `reset`, para as telas que continuam abertas depois de salvar).
 */
export function useForm<V extends object>(initial: V) {
  const [opened, setOpened] = useState(initial);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const running = useRef(false);
  const toast = useToast();

  const set = useCallback((patch: Partial<V>) => {
    setValues((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next = Object.fromEntries(
        Object.entries(current).filter(([field]) => !(field.split('.')[0] in patch)),
      );
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, []);

  /** Troca os valores e passa a considerá-los salvos. */
  const reset = useCallback((next: V) => {
    setOpened(next);
    setValues(next);
    setErrors({});
  }, []);

  /**
   * Devolve `false` quando não salvou; salvou, devolve `true` ou a navegação que `send` devolver. Toques repetidos durante
   * o envio não repetem a operação.
   */
  const submit = useCallback(
    async (
      validate: () => Record<string, string>,
      send: () => Promise<void | (() => void)>,
    ): Promise<Submitted> => {
      if (running.current) return false;
      const found = validate();
      setErrors(found);
      if (Object.keys(found).length) {
        haptics.error();
        return false;
      }
      running.current = true;
      setSubmitting(true);
      try {
        return (await send()) ?? true;
      } catch (error) {
        const fields = error instanceof ApiError ? error.fieldErrors : {};
        if (Object.keys(fields).length) {
          setErrors(fields);
          haptics.error();
        } else toast.error(error);
        return false;
      } finally {
        running.current = false;
        setSubmitting(false);
      }
    },
    [toast],
  );

  return {
    values,
    set,
    reset,
    errors,
    setErrors,
    submitting,
    submit,
    dirty: JSON.stringify(values) !== JSON.stringify(opened),
  };
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  content: {
    flexGrow: 1,
    gap: space.xl,
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
    paddingBottom: space.xxl,
  },
  section: { gap: space.lg },
  sectionHeader: {
    gap: space.xs,
    paddingBottom: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
});
