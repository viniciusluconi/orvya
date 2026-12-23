import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { adminOnly } from '../adminOnly';
import { FormQuery } from '../FormQuery';
import { byId, invalidLabels } from '../records';
import { useFormRemoval } from '../useFormRemoval';
import { TagColorField } from './TagColorField';
import { parseTag, tagsQuery, tagValues, type Tag } from './tags';
import { useTagRemoval } from './useTagRemoval';

const NEW_TITLE = 'Nova etiqueta';
const EDIT_TITLE = 'Editar etiqueta';
const LABELS = { name: 'Nome', color: 'Cor' };

function NewTag() {
  return <TagForm />;
}

function TagEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tag = useQuery({ ...tagsQuery, select: byId<Tag>(id) });
  return (
    <FormQuery title={EDIT_TITLE} query={tag}>
      {(data) => <TagForm tag={data} />}
    </FormQuery>
  );
}

function TagForm({ tag }: { tag?: Tag }) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const form = useForm(tagValues(tag));
  const { values, set, errors } = form;
  const { busy, remove } = useTagRemoval();
  const removal = useFormRemoval(async () => !!tag && remove(tag));

  const submit = () => {
    const parsed = parseTag(values);
    return form.submit(
      () => problemsOf(parsed),
      async () => {
        if (tag) await api.put(`/tags/${tag.id}`, parsed.data);
        else await api.post('/tags', parsed.data);
        toast.success(tag ? 'Etiqueta atualizada.' : 'Etiqueta cadastrada.');
        void refresh('tags');
      },
    );
  };

  return (
    <FormScreen
      title={tag ? EDIT_TITLE : NEW_TITLE}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty && !removal.removed}
      disabled={busy || removal.removed}
      invalid={invalidLabels(errors, LABELS)}
    >
      <TextField
        label={LABELS.name}
        required
        value={values.name}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        hint="Ex.: VIP, Indicação, Inadimplente."
        maxLength={40}
        autoFocus={!tag}
      />
      <TagColorField
        label={LABELS.color}
        value={values.color}
        onChange={(color) => set({ color })}
        error={errors.color}
      />
      {tag && (
        <Button
          title="Excluir etiqueta"
          icon="trash-alt"
          variant="dangerSoft"
          block
          loading={busy}
          disabled={form.submitting || removal.removed}
          onPress={removal.start}
        />
      )}
    </FormScreen>
  );
}

export const NewTagScreen = adminOnly(NEW_TITLE, NewTag);
export const TagFormScreen = adminOnly(EDIT_TITLE, TagEditor);
