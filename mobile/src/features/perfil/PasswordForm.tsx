import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef } from 'react';
import { changePasswordSchema } from '@orvya/shared';
import { Button } from '@/components/Button';
import { PasswordField, type TextInputRef } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { THIS_DEVICE } from '@/lib/device';
import { recoverPassword } from './recoverPassword';

/**
 * Troca da senha. O servidor encerra os outros acessos e muda o endereço da agenda. Sair não pergunta sobre alterações:
 * são só senhas digitadas, sem nada a perder.
 */
export function PasswordForm() {
  const me = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm({ currentPassword: '', newPassword: '', confirm: '' });
  const next = useRef<TextInputRef>(null);
  const confirmation = useRef<TextInputRef>(null);

  const submit = () =>
    form.submit(
      () => {
        const parsed = changePasswordSchema.safeParse(form.values);
        if (parsed.success) return {};
        return Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]));
      },
      async () => {
        await api.put('/auth/password', form.values);
        void client.resetQueries({ queryKey: ['me', 'ical'] });
        toast.success('Senha alterada. Os outros acessos foram encerrados.', {
          description: `O link da agenda também mudou: se você a usa no Calendário do ${THIS_DEVICE}, adicione de novo.`,
        });
      },
    );

  // O formulário fecha antes: a recuperação abre na pilha de baixo e ficaria escondida atrás dele.
  const forgot = () => {
    router.back();
    void recoverPassword(me.user.email);
  };

  return (
    <FormScreen title="Alterar senha atual" onSubmit={submit} submitting={form.submitting}>
      <PasswordField
        label="Senha atual"
        required
        autoFocus
        value={form.values.currentPassword}
        onChangeText={(currentPassword) => form.set({ currentPassword })}
        error={form.errors.currentPassword}
        extra={
          <Button
            title="Não sei minha senha"
            variant="neutral"
            size="sm"
            disabled={form.submitting}
            onPress={forgot}
          />
        }
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => next.current?.focus()}
        testID="senha-atual"
      />
      <PasswordField
        label="Nova senha"
        required
        inputRef={next}
        value={form.values.newPassword}
        onChangeText={(newPassword) => form.set({ newPassword })}
        error={form.errors.newPassword}
        hint="Mínimo de 6 caracteres."
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => confirmation.current?.focus()}
        testID="nova-senha"
      />
      <PasswordField
        label="Confirmação da nova senha"
        required
        inputRef={confirmation}
        value={form.values.confirm}
        onChangeText={(confirm) => form.set({ confirm })}
        error={form.errors.confirm}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        testID="confirmar-senha"
      />
    </FormScreen>
  );
}
