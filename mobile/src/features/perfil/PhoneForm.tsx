import { mobilePhoneSchema } from '@orvya/shared';
import { masks } from '@orvya/ui/masks';
import { MaskField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';

/** Celular da conta, sem código de confirmação. O servidor não aceita apagar o número, só trocar. */
export function PhoneForm() {
  const me = useMe();
  const { refresh } = useAuth();
  const toast = useToast();
  const current = me.user.phone ? masks.phone(me.user.phone) : '';
  const form = useForm({ phone: current });

  const submit = () =>
    form.submit(
      (): Record<string, string> => {
        const parsed = mobilePhoneSchema.safeParse(form.values.phone);
        return parsed.success ? {} : { phone: parsed.error.issues[0].message };
      },
      async () => {
        await api.put('/auth/phone', { phone: mobilePhoneSchema.parse(form.values.phone) });
        await refresh();
        toast.success('Celular salvo.');
      },
    );

  return (
    <FormScreen
      title={current ? 'Alterar celular' : 'Informar celular'}
      submitLabel="Salvar celular"
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty}
    >
      {!!current && (
        <Text>
          Celular atual: <Text variant="strong">{current}</Text>
        </Text>
      )}
      <MaskField
        mask="phone"
        label={current ? 'Novo celular' : 'Celular'}
        required
        autoFocus
        value={form.values.phone}
        onChangeText={(phone) => form.set({ phone })}
        error={form.errors.phone}
        hint="Com DDD."
        autoComplete="tel-national"
        textContentType="telephoneNumber"
        testID="celular"
      />
    </FormScreen>
  );
}
