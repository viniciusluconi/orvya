import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { UFS } from '@orvya/shared';
import { Checkbox, Field, MaskField, TextField, type TextFieldProps } from '@/components/Field';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { fillEmpty, findByZipCode, type ZipCodePlace } from '@/features/comum/cep';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { problemsOf } from '@/lib/validation';
import { adminOnly } from '../adminOnly';
import { FormQuery } from '../FormQuery';
import { invalidLabels } from '../records';
import {
  OFFICE_LABELS,
  officeQuery,
  officeValues,
  parseOffice,
  type AddressField,
  type Office,
} from './office';

const TITLE = 'Editar dados do escritório';
const STATES = UFS.map((uf) => ({ value: uf as string, label: uf as string }));

/** O PUT troca todos os dados: o formulário parte sempre do que está gravado agora, e nunca do que ficou na tela. */
function OfficeEditor() {
  const office = useQuery({ ...officeQuery, queryKey: ['office', 'edit'], staleTime: 0, gcTime: 0 });
  return (
    <FormQuery title={TITLE} query={office}>
      {(data) => <OfficeForm office={data} />}
    </FormQuery>
  );
}

function OfficeForm({ office }: { office: Office }) {
  const toast = useToast();
  const client = useQueryClient();
  const { refresh } = useAuth();
  const form = useForm(officeValues(office));
  const { values, set, errors } = form;

  const setAddress = (patch: Partial<Record<AddressField, string>>) => {
    const address = { ...values.address, ...patch };
    set({ address });
    // Só o erro da parte que mudou sai; as outras continuam apontadas.
    form.setErrors(
      Object.fromEntries(
        Object.entries(errors).filter(([path]) => {
          const field = path.replace('address.', '') as AddressField;
          return address[field] === values.address[field];
        }),
      ),
    );
  };
  useZipCodeLookup(values.address.zipCode, office.address?.zipCode ?? '', (place) =>
    setAddress(fillEmpty(values.address, place)),
  );

  const submit = () => {
    const parsed = parseOffice(values);
    return form.submit(
      () => problemsOf(parsed),
      async () => {
        client.setQueryData(officeQuery.queryKey, await api.put<Office>('/office', parsed.data));
        toast.success('Dados do escritório atualizados.');
        // O nome do escritório aparece fora daqui (aba Mais, troca de escritório).
        void refresh();
      },
    );
  };

  const text = (
    field: 'name' | 'oabNumber' | 'ccm' | 'email' | 'website' | 'practiceAreas',
    props?: Partial<TextFieldProps>,
  ) => (
    <TextField
      label={OFFICE_LABELS[field]}
      value={values[field]}
      onChangeText={(value) => set({ [field]: value })}
      error={errors[field]}
      {...props}
    />
  );
  const part = (field: AddressField, props?: Partial<TextFieldProps>) => (
    <TextField
      label={OFFICE_LABELS[`address.${field}`]}
      value={values.address[field]}
      onChangeText={(value) => setAddress({ [field]: value })}
      error={errors[`address.${field}`]}
      {...props}
    />
  );

  return (
    <FormScreen
      title={TITLE}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={invalidLabels(errors, OFFICE_LABELS)}
    >
      <FormSection>
        {text('name', { required: true, autoCapitalize: 'words' })}
        <MaskField
          mask="cpfCnpj"
          label={OFFICE_LABELS.document}
          value={values.document}
          onChangeText={(document) => set({ document })}
          error={errors.document}
        />
        {text('oabNumber', { placeholder: 'Ex.: SP 123.456' })}
        {text('ccm')}
        <MaskField
          mask="phone"
          label={OFFICE_LABELS.phone}
          value={values.phone}
          onChangeText={(phone) => set({ phone })}
          error={errors.phone}
        />
        {text('email', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false })}
        {text('website', { keyboardType: 'url', autoCapitalize: 'none', autoCorrect: false })}
        {text('practiceAreas', { placeholder: 'Cível, Trabalhista', autoCapitalize: 'words' })}
      </FormSection>
      <FormSection>
        <Field label="Prazos no fim do ano">
          <Checkbox
            label="Suspender de 20/12 a 20/01 (CPC, art. 220)"
            checked={values.deadlineRecessSuspension}
            onChange={(deadlineRecessSuspension) => set({ deadlineRecessSuspension })}
          />
        </Field>
        <TextField
          label={OFFICE_LABELS.consultationWaitDays}
          hint="Dias sem retorno do cliente até avisar o responsável. Nada é enviado ao cliente."
          keyboardType="number-pad"
          maxLength={2}
          value={values.consultationWaitDays}
          onChangeText={(days) => set({ consultationWaitDays: days.replace(/\D/g, '') })}
          error={errors.consultationWaitDays}
        />
      </FormSection>
      <FormSection title="Endereço">
        <MaskField
          mask="cep"
          label={OFFICE_LABELS['address.zipCode']}
          value={values.address.zipCode}
          onChangeText={(zipCode) => setAddress({ zipCode })}
          error={errors['address.zipCode']}
        />
        {part('street', { autoCapitalize: 'words' })}
        {part('number', { keyboardType: 'numbers-and-punctuation' })}
        {part('district', { autoCapitalize: 'words' })}
        {part('complement')}
        {part('city', { autoCapitalize: 'words' })}
        <SelectField
          label={OFFICE_LABELS['address.state']}
          placeholder="UF"
          options={STATES}
          value={values.address.state || null}
          onChange={(state) => setAddress({ state: state ?? '' })}
          clearable
          error={errors['address.state']}
        />
        {part('country', { autoCapitalize: 'words' })}
      </FormSection>
    </FormScreen>
  );
}

/** Completa o endereço quando a pessoa termina de digitar um CEP novo. */
function useZipCodeLookup(zipCode: string, saved: string, onFound: (place: ZipCodePlace) => void) {
  const found = useEffectEvent(onFound);
  useEffect(() => {
    if (zipCode === saved) return;
    const controller = new AbortController();
    void findByZipCode(zipCode, controller.signal).then((place) => {
      if (place && !controller.signal.aborted) found(place);
    });
    return () => controller.abort();
  }, [zipCode, saved]);
}

export const OfficeFormScreen = adminOnly(TITLE, OfficeEditor);
