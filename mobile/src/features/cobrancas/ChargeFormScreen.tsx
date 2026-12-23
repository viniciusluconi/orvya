import { randomUUID } from 'expo-crypto';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useRef } from 'react';
import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { MoneyField, TextArea } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { HeaderButton } from '@/components/Header';
import { SelectField } from '@/components/Select';
import { Banner, EmptyState, ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { RecordField } from '@/features/comum/fields';
import { READ_ONLY } from '@/features/comum/readOnly';
import { useContact } from '@/features/contatos/queries';
import type { Account } from '@/features/financeiro/accounts';
import { creationError } from '@/features/financeiro/charges';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { isOffline } from '@/lib/errors';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { AdjustmentsSection } from './AdjustmentsSection';
import { charges } from './api';
import { NoChargeAccount, RestrictedCharges, Waiting } from './ChargeStates';
import {
  acceptsInstallments,
  chargeBody,
  chargeProblemLabels,
  chargeProblems,
  defaultAdjustments,
  installmentOptions,
  type ChargeValues,
} from './form-rules';
import { carnetHref, useChargeAccountInfo, useChargeAccounts, useChargeHref } from './queries';
import { billingTypeOptions } from './rules';
import type { Charge } from './types';

/**
 * `/cobrancas/nova?conta=<conta>`: nova cobrança avulsa. `forma`, `valor`, `parcelas` e `descricao` já vêm preenchidos ao
 * replicar um carnê.
 */
export function ChargeFormScreen() {
  const { conta } = useLocalSearchParams<{ conta?: string }>();
  const perms = usePerms();
  const { query, accounts, main } = useChargeAccounts();
  const account = accounts.find((item) => item.id === conta) ?? main;
  const allowed = perms.can('financial.access');
  if (allowed && !perms.readOnly && account) return <ChargeForm account={account} accounts={accounts} />;
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Adicionar cobrança',
          headerLeft: () => <HeaderButton title="Cancelar" onPress={goBack} />,
        }}
      />
      {!allowed ? (
        <RestrictedCharges />
      ) : perms.readOnly ? (
        <EmptyState illustration="lock" {...READ_ONLY} />
      ) : query.isPending ? (
        <Waiting />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <NoChargeAccount />
      )}
    </>
  );
}

function ChargeForm({ account, accounts }: { account: Account; accounts: Account[] }) {
  const template = useLocalSearchParams<{
    forma?: string;
    valor?: string;
    parcelas?: string;
    descricao?: string;
  }>();
  const { contact } = useRecordContext();
  const today = useToday();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const intent = useRef({ name: '', key: '' });
  const form = useForm<ChargeValues>({
    accountId: account.id,
    client: contact ? { id: contact.id, label: contact.label || 'Cliente' } : null,
    billingType: template.forma ?? null,
    value: template.valor ?? null,
    installments: Number(template.parcelas) || 1,
    dueDate: null,
    description: template.descricao ?? '',
    adjustments: null,
  });
  const { values, errors, set } = form;
  const settings = useChargeAccountInfo(values.accountId);
  const info = settings.data;
  const hrefOf = useChargeHref(values.accountId);
  const carnet = values.billingType === 'CARNET';
  const divisible = acceptsInstallments(info, values.billingType);
  const split = values.installments > 1;

  const createClient = async (name: string) => {
    // Repetido depois de uma resposta perdida, o mesmo nome leva a mesma chave, e o servidor devolve o contato já criado.
    if (intent.current.name !== name) intent.current = { name, key: randomUUID() };
    const created = await api.post<{ id: string; name: string }>(
      '/contacts',
      { kind: 'PERSON', name, isClient: true },
      { headers: { 'Idempotency-Key': intent.current.key } },
    );
    void refresh('contacts');
    return { id: created.id, label: created.name };
  };

  const send = async () => {
    const created = await charges.post<Charge>('', chargeBody(values, info)).catch((error: unknown) => {
      // Sem resposta, a cobrança pode ter sido emitida: a lista busca de novo.
      if (isOffline(error)) void refresh('financial');
      throw creationError(error);
    });
    void refresh('financial');
    toast.success(split ? `Parcelamento em ${values.installments}x criado.` : 'Cobrança criada.');
    const href =
      carnet && created.installment ? carnetHref(values.accountId, created.installment) : hrefOf(created);
    return () => router.replace(href);
  };

  return (
    <FormScreen
      title="Adicionar cobrança"
      submitLabel="Adicionar cobrança"
      onSubmit={() => form.submit(() => chargeProblems(values, info), send)}
      submitting={form.submitting}
      dirty={form.dirty}
      // Sem os padrões da conta, a cobrança sairia sem a multa e os juros combinados.
      disabled={!info}
      invalid={chargeProblemLabels(errors)}
    >
      {!info && !!settings.error && (
        <Banner
          tone="danger"
          action={{
            label: 'Tentar novamente',
            loading: settings.isFetching,
            onPress: () => void settings.refetch(),
          }}
        >
          Não foi possível consultar as formas de pagamento desta conta.
        </Banner>
      )}
      {accounts.length > 1 && (
        <SelectField
          label="Conta"
          required
          value={values.accountId}
          error={errors.accountId}
          options={accounts.map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(accountId) => {
            // Cada conta tem as próprias formas de pagamento e os próprios padrões.
            if (accountId && accountId !== values.accountId)
              set({ accountId, billingType: null, installments: 1, adjustments: null });
          }}
        />
      )}
      <RecordField
        type="contact"
        label="Cliente"
        placeholder="Selecione o cliente"
        required
        value={values.client}
        error={errors.contactId}
        onChange={(client) => {
          set({ client });
          form.setErrors((current) => without(current, 'contactId'));
        }}
        onCreate={createClient}
        createLabel={(name) => `Adicionar “${name}” como cliente`}
      />
      {values.client && <MissingDocument contactId={values.client.id} />}
      <MoneyField
        label={split ? 'Valor total' : 'Valor'}
        required
        value={values.value}
        error={errors.value}
        onChangeValue={(value) => set({ value })}
      />
      <SelectField<string>
        label="Forma de pagamento"
        required
        value={values.billingType}
        error={errors.billingType}
        disabled={!info}
        options={billingTypeOptions(info)}
        onChange={(billingType) =>
          set({
            billingType,
            installments: acceptsInstallments(info, billingType) ? values.installments : 1,
          })
        }
      />
      {divisible && (
        <SelectField
          label="Parcelas"
          value={String(values.installments)}
          error={errors.installmentCount}
          disabled={!Number(values.value)}
          hint={Number(values.value) ? undefined : 'Informe o valor para escolher as parcelas.'}
          options={installmentOptions(values.value, carnet)}
          searchable={false}
          onChange={(count) => {
            set({ installments: Number(count ?? 1) });
            form.setErrors((current) => without(current, 'installmentCount'));
          }}
        />
      )}
      <DateField
        label={split ? 'Vencimento da 1ª parcela' : 'Vencimento'}
        required
        shortcuts="due"
        min={today}
        value={values.dueDate}
        error={errors.dueDate}
        onChange={(dueDate) => set({ dueDate })}
      />
      <TextArea
        label="Descrição"
        value={values.description}
        error={errors.description}
        maxLength={500}
        hint={`Impressa no boleto (${values.description.length} de 500 caracteres).`}
        onChangeText={(description) => set({ description })}
      />
      {info && (
        <AdjustmentsSection
          value={values.adjustments ?? defaultAdjustments(info.settings)}
          errors={errors}
          carnet={carnet}
          fixedFine={!!info.capabilities?.fixedFine}
          onChange={(adjustments) => {
            set({ adjustments });
            form.setErrors((current) => without(current, 'interestPct', 'fine', 'discount'));
          }}
        />
      )}
    </FormScreen>
  );
}

const without = (errors: Record<string, string>, ...fields: string[]) =>
  Object.fromEntries(Object.entries(errors).filter(([path]) => !fields.includes(path.split('.')[0])));

/** Sem CPF ou CNPJ a cobrança não sai: o aviso leva ao cadastro e some quando a pessoa volta com ele completo. */
function MissingDocument({ contactId }: { contactId: string }) {
  const contact = useContact(contactId).data;
  if (!contact || contact.documents?.cpf || contact.documents?.cnpj) return null;
  return (
    <Banner
      tone="warning"
      action={{
        label: 'Completar cadastro',
        onPress: () => router.push(`/contatos/${contactId}/editar` as Href),
      }}
    >
      Informe o CPF/CNPJ do cliente para emitir a cobrança.
    </Banner>
  );
}
