import { documentLinkSchema } from '@orvya/shared';
import { IconButton } from '@/components/Button';
import { TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { unconfirmed } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { DescriptionField, invalidLabels, LinkFields, useLinkDefaults } from './form';
import { linkIds } from './rules';

/** Endereço de uma página ou pasta da internet guardado como documento. */
export function LinkForm() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const form = useForm({ url: '', description: '', ...useLinkDefaults() });
  const { values, errors, submitting } = form;
  const body = {
    url: values.url,
    description: values.description,
    ...linkIds(values.link),
    contactId: values.contact?.id ?? null,
    responsibleId: values.responsibleId,
  };
  return (
    <FormScreen
      title="Adicionar link"
      submitting={submitting}
      dirty={form.dirty}
      invalid={invalidLabels(errors)}
      onSubmit={() =>
        form.submit(
          () => problemsOf(documentLinkSchema.safeParse(body)),
          async () => {
            await api.post('/documents/link', documentLinkSchema.parse(body)).catch((error) => {
              throw unconfirmed(error);
            });
            void refresh('documents');
            toast.success('O link foi adicionado.');
          },
        )
      }
    >
      <UrlField
        value={values.url}
        onChange={(url) => form.set({ url })}
        error={errors.url}
        disabled={submitting}
      />
      <DescriptionField
        value={values.description}
        onChange={(description) => form.set({ description })}
        error={errors.description}
        disabled={submitting}
      />
      <LinkFields form={form} />
    </FormScreen>
  );
}

export function UrlField({
  value,
  onChange,
  error,
  disabled,
  onOpen,
}: {
  value: string;
  onChange: (url: string) => void;
  error?: string;
  disabled?: boolean;
  /** Abre o endereço já guardado. */
  onOpen?: () => void;
}) {
  return (
    <TextField
      label="Link"
      required
      value={value}
      onChangeText={onChange}
      placeholder="https://"
      keyboardType="url"
      textContentType="URL"
      autoCapitalize="none"
      autoCorrect={false}
      error={error}
      disabled={disabled}
      trailing={
        onOpen && <IconButton icon="external-link" variant="plain" label="Abrir link" onPress={onOpen} />
      }
    />
  );
}
