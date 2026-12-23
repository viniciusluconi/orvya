import { profileSchema } from '@orvya/shared';
import { TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { useRefreshAreas } from '@/lib/refresh';

/** Nome da pessoa, como aparece para a equipe. */
export function NameForm() {
  const me = useMe();
  const { refresh } = useAuth();
  const refreshAreas = useRefreshAreas();
  const toast = useToast();
  const form = useForm({ name: me.user.name });
  // O apelido saiu da tela, mas segue no envio: sem ele, o servidor o apagaria.
  const profile = { name: form.values.name, nickname: me.user.nickname };

  const submit = () =>
    form.submit(
      (): Record<string, string> => {
        const parsed = profileSchema.safeParse(profile);
        return parsed.success ? {} : { name: parsed.error.issues[0].message };
      },
      async () => {
        await api.put('/me/profile', { ...profile, name: profile.name.trim() });
        await refresh();
        void refreshAreas('lookups');
        toast.success('Perfil atualizado.');
      },
    );

  return (
    <FormScreen title="Alterar nome" onSubmit={submit} submitting={form.submitting} dirty={form.dirty}>
      <TextField
        label="Nome"
        required
        autoFocus
        value={form.values.name}
        onChangeText={(name) => form.set({ name })}
        error={form.errors.name}
        hint="É como a equipe vê você nos processos, atividades e comentários."
        maxLength={120}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
        testID="nome"
      />
    </FormScreen>
  );
}
