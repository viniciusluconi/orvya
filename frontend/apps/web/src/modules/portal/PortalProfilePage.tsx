import { useSingleFlight } from '@/lib/useSingleFlight';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { RemoteUpdateNotice } from '@/components/RemoteUpdateNotice';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CONTACT_EMAIL_TYPE_LABEL, CONTACT_PHONE_TYPE_LABEL, UFS } from '@orvya/shared';
import {
  Button,
  Card,
  Field,
  FormRow,
  MaskedInput,
  PageHeader,
  RepeatableRows,
  Select,
  Skeleton,
  TextInput,
  useToast,
} from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { applyApiErrors } from '@/lib/forms';
import { useMe } from '@/lib/auth';

interface Phone {
  type: string;
  number: string;
  operator?: string | null;
}
interface Email {
  type: string;
  address: string;
}
interface Address {
  type: string;
  zipCode: string;
  street: string;
  number: string;
  district: string;
  complement?: string | null;
  city: string;
  state: string;
  country: string;
}
interface Profile {
  id: string;
  name: string;
  phones: Phone[];
  emails: Email[];
  addresses: Address[];
}

const phoneTypes = Object.entries(CONTACT_PHONE_TYPE_LABEL).map(([value, label]) => ({ value, label }));
const emailTypes = Object.entries(CONTACT_EMAIL_TYPE_LABEL).map(([value, label]) => ({ value, label }));

/** Portal: Meu perfil — o cliente mantém telefones, e-mails e endereços do seu cadastro no escritório. */
export default function PortalProfilePage() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['portal', 'profile'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Profile>('/portal/profile', undefined, { signal }),
  });
  const [phones, setPhones] = useState<Phone[]>([]);
  const [emails, setEmails] = useState<Email[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!q.data || editor.dirty) return;
    editor.hydrate();
    setPhones(q.data.phones ?? []);
    setEmails(q.data.emails ?? []);
    setAddresses(q.data.addresses ?? []);
  }, [q.data]);

  const flight = useSingleFlight();
  const save = useMutation({
    mutationFn: () => api.put<Profile>('/portal/profile', { phones, emails, addresses }),
    onMutate: () => toast.loading('Salvando seus dados…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      setErrors({});
      toast.success('Seus dados foram atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['portal', 'profile'] });
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      applyApiErrors(e, null, toast, id);
    },
  });
  const editor = useEditorGuard({ phones, emails, addresses }, save.isPending, true, q.data);
  if (q.isError && !q.data) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading) return <Skeleton count={4} height={48} />;
  const err = (p: string) => errors[p];

  return (
    <>
      <PageHeader
        title="Meu perfil"
        subtitle={`${q.data?.name ?? me.user.name} · acesso com ${me.user.email}`}
      />
      <RemoteUpdateNotice
        visible={editor.remoteChanged}
        onReview={() =>
          void editor.close(() => {
            editor.hydrate();
            setPhones(q.data?.phones ?? []);
            setEmails(q.data?.emails ?? []);
            setAddresses(q.data?.addresses ?? []);
            setErrors({});
          })
        }
      />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void flight(() => save.mutateAsync()).catch(() => undefined);
        }}
      >
        <fieldset
          disabled={save.isPending}
          className="contents"
          onDropCapture={(event) => {
            if (save.isPending) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          <Card title="Telefones">
            <RepeatableRows
              items={phones}
              onChange={setPhones}
              empty={() => ({ type: 'MOBILE_PERSONAL', number: '' })}
              addLabel="Adicionar telefone"
              render={(p, up, i) => (
                <FormRow>
                  <Field label="Tipo">
                    <Select
                      options={phoneTypes}
                      value={p.type}
                      onChange={(e) => up({ ...p, type: e.target.value })}
                    />
                  </Field>
                  <Field label="Número" required error={err(`phones.${i}.number`)}>
                    <MaskedInput
                      mask="phone"
                      value={p.number}
                      onChange={(v) => up({ ...p, number: v })}
                      invalid={!!err(`phones.${i}.number`)}
                    />
                  </Field>
                </FormRow>
              )}
            />
          </Card>
          <Card title="E-mails">
            <RepeatableRows
              items={emails}
              onChange={setEmails}
              empty={() => ({ type: 'PERSONAL', address: '' })}
              addLabel="Adicionar e-mail"
              render={(m, up, i) => (
                <FormRow>
                  <Field label="Tipo">
                    <Select
                      options={emailTypes}
                      value={m.type}
                      onChange={(e) => up({ ...m, type: e.target.value })}
                    />
                  </Field>
                  <Field label="E-mail" required error={err(`emails.${i}.address`)}>
                    <TextInput
                      type="email"
                      value={m.address}
                      onChange={(e) => up({ ...m, address: e.target.value })}
                      invalid={!!err(`emails.${i}.address`)}
                    />
                  </Field>
                </FormRow>
              )}
            />
          </Card>
          <Card
            title="Endereços"
            footer={
              <>
                <Button
                  variant="cancel"
                  disabled={save.isPending}
                  onClick={() =>
                    editor.close(() => {
                      editor.hydrate();
                      setPhones(q.data?.phones ?? []);
                      setEmails(q.data?.emails ?? []);
                      setAddresses(q.data?.addresses ?? []);
                      setErrors({});
                    })
                  }
                >
                  Cancelar
                </Button>
                <Button type="submit" loading={save.isPending}>
                  Salvar
                </Button>
              </>
            }
          >
            <RepeatableRows
              items={addresses}
              onChange={setAddresses}
              empty={() => ({
                type: 'PERSONAL',
                zipCode: '',
                street: '',
                number: '',
                district: '',
                complement: '',
                city: '',
                state: '',
                country: 'Brasil',
              })}
              addLabel="Adicionar endereço"
              render={(a, up, i) => (
                <div className="stack-sm">
                  <FormRow cols={3}>
                    <Field label="CEP" required error={err(`addresses.${i}.zipCode`)}>
                      <MaskedInput
                        mask="cep"
                        value={a.zipCode}
                        onChange={(v) => up({ ...a, zipCode: v })}
                        invalid={!!err(`addresses.${i}.zipCode`)}
                      />
                    </Field>
                    <Field label="Rua" required error={err(`addresses.${i}.street`)}>
                      <TextInput
                        value={a.street}
                        onChange={(e) => up({ ...a, street: e.target.value })}
                        invalid={!!err(`addresses.${i}.street`)}
                      />
                    </Field>
                    <Field label="Número" required error={err(`addresses.${i}.number`)}>
                      <TextInput
                        value={a.number}
                        onChange={(e) => up({ ...a, number: e.target.value })}
                        invalid={!!err(`addresses.${i}.number`)}
                      />
                    </Field>
                    <Field label="Bairro" required error={err(`addresses.${i}.district`)}>
                      <TextInput
                        value={a.district}
                        onChange={(e) => up({ ...a, district: e.target.value })}
                        invalid={!!err(`addresses.${i}.district`)}
                      />
                    </Field>
                    <Field label="Complemento">
                      <TextInput
                        value={a.complement ?? ''}
                        onChange={(e) => up({ ...a, complement: e.target.value })}
                      />
                    </Field>
                    <Field label="Cidade" required error={err(`addresses.${i}.city`)}>
                      <TextInput
                        value={a.city}
                        onChange={(e) => up({ ...a, city: e.target.value })}
                        invalid={!!err(`addresses.${i}.city`)}
                      />
                    </Field>
                    <Field label="Estado" required error={err(`addresses.${i}.state`)}>
                      <Select
                        options={[
                          { value: '', label: 'Selecione' },
                          ...UFS.map((u) => ({ value: u, label: u })),
                        ]}
                        value={a.state}
                        onChange={(e) => up({ ...a, state: e.target.value })}
                        invalid={!!err(`addresses.${i}.state`)}
                      />
                    </Field>
                    <Field label="País" required error={err(`addresses.${i}.country`)}>
                      <TextInput
                        value={a.country}
                        onChange={(e) => up({ ...a, country: e.target.value })}
                        invalid={!!err(`addresses.${i}.country`)}
                      />
                    </Field>
                  </FormRow>
                </div>
              )}
            />
          </Card>
        </fieldset>
      </form>
    </>
  );
}
