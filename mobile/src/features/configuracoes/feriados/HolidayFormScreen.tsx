import { useQueryClient } from '@tanstack/react-query';
import { UFS } from '@orvya/shared';
import { DateField } from '@/components/DateFields';
import { TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { adminOnly } from '../adminOnly';
import { invalidLabels } from '../records';
import { holidayValues, LAST_PLACE_KEY, parseHoliday, SCOPES, type HolidayPlace } from './holidays';

const TITLE = 'Adicionar feriado';
const LABELS = { name: 'Nome', date: 'Data', scope: 'Abrangência', uf: 'Estado', city: 'Cidade' };
const STATES = UFS.map((uf) => ({ value: uf as string, label: uf as string }));

/** Cadastro de um feriado do escritório; os nacionais entram sozinhos. */
function HolidayForm() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const client = useQueryClient();
  const form = useForm(holidayValues(client.getQueryData<HolidayPlace>(LAST_PLACE_KEY)));
  const { values, set, errors } = form;

  const submit = () => {
    const parsed = parseHoliday(values);
    return form.submit(
      () => problemsOf(parsed),
      async () => {
        await api.post('/holidays', parsed.data);
        const { scope, uf, city } = values;
        client.setQueryData<HolidayPlace>(LAST_PLACE_KEY, { scope, uf, city });
        toast.success('Feriado cadastrado.');
        void refresh('holidays');
      },
    );
  };

  return (
    <FormScreen
      title={TITLE}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={invalidLabels(errors, LABELS)}
    >
      <TextField
        label={LABELS.name}
        required
        value={values.name}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        placeholder="Ex.: Aniversário da cidade"
        maxLength={120}
      />
      <DateField
        label={LABELS.date}
        required
        value={values.date}
        onChange={(date) => set({ date })}
        error={errors.date}
      />
      <SelectField
        label={LABELS.scope}
        options={SCOPES}
        value={values.scope}
        onChange={(scope) => scope && set({ scope })}
        error={errors.scope}
      />
      <SelectField
        label={LABELS.uf}
        placeholder="UF"
        options={STATES}
        value={values.uf || null}
        onChange={(uf) => set({ uf: uf ?? '' })}
        clearable
        error={errors.uf}
      />
      <TextField
        label={LABELS.city}
        value={values.city}
        onChangeText={(city) => set({ city })}
        error={errors.city}
        maxLength={120}
        autoCapitalize="words"
      />
    </FormScreen>
  );
}

export const HolidayFormScreen = adminOnly(TITLE, HolidayForm);
