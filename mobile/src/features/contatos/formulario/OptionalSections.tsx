import { UFS } from '@orvya/shared';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { DateField } from '@/components/DateFields';
import { Checkbox, RadioGroup, TextArea, TextField, type TextFieldProps } from '@/components/Field';
import { SelectField } from '@/components/Select';
import { Text } from '@/components/Text';
import { FieldPair } from '@/features/processos/formularios/FieldPair';
import { space } from '@/theme';
import { CollapsibleSection } from './CollapsibleSection';
import { ActivityCode, FormText } from './IdentityFields';
import type { ContactForm, DocumentGroup } from './values';

const STATES = UFS.map((uf) => ({ value: uf as string, label: uf as string }));

function countFilled(...values: unknown[]) {
  const filled = values.filter(Boolean).length;
  return filled ? `${filled} ${filled === 1 ? 'preenchido' : 'preenchidos'}` : undefined;
}

/** Dados complementares, outros documentos, conta bancária e comentários: fechados até a pessoa precisar deles. */
export function OptionalSections({ form }: { form: ContactForm }) {
  const { values, set, errors } = form;
  const person = values.kind === 'PERSON';
  const { ctps, voter, pis, cnh, reservist, passport } = values.documents;
  const { type, ...account } = values.bankAccount;
  const failed = (...prefixes: string[]) =>
    Object.keys(errors).some((path) => prefixes.some((prefix) => path.startsWith(prefix)));
  const setAccount = (patch: Partial<typeof values.bankAccount>) =>
    set({ bankAccount: { ...values.bankAccount, ...patch } });
  return (
    <>
      {person && (
        <CollapsibleSection
          title="Dados complementares"
          invalid={failed('deathDate')}
          summary={countFilled(
            values.fatherName,
            values.motherName,
            values.nationality,
            values.birthplaceCity,
            values.birthplaceCountry,
            values.origin,
            values.company,
            values.profession,
            values.economicActivity,
            values.code,
            values.isDeceased,
          )}
        >
          <AdditionalFields form={form} />
        </CollapsibleSection>
      )}
      {person && (
        <CollapsibleSection
          title="Outros documentos"
          invalid={failed('documents.ctps', 'documents.cnh', 'documents.passport')}
          summary={countFilled(
            pis,
            ...[ctps, voter, cnh, reservist, passport].map((group) => Object.values(group).some(Boolean)),
          )}
        >
          <DocumentFields form={form} />
        </CollapsibleSection>
      )}
      <CollapsibleSection
        title="Conta bancária"
        invalid={failed('bankAccount')}
        summary={countFilled(type, ...Object.values(account))}
      >
        <RadioGroup
          value={type}
          onChange={(next) => setAccount({ type: next })}
          options={[
            { value: 'CHECKING', label: 'Conta corrente' },
            { value: 'SAVINGS', label: 'Conta poupança' },
          ]}
        />
        <TextField
          label="Banco"
          value={account.bank}
          onChangeText={(bank) => setAccount({ bank })}
          placeholder="Código ou nome"
        />
        <FieldPair>
          <TextField
            label="Agência"
            value={account.agency}
            onChangeText={(agency) => setAccount({ agency })}
            keyboardType="numbers-and-punctuation"
          />
          <TextField
            label="Conta"
            value={account.account}
            onChangeText={(number) => setAccount({ account: number })}
            placeholder="Com dígito"
            keyboardType="numbers-and-punctuation"
          />
        </FieldPair>
        <TextField
          label="Chave PIX"
          value={account.pix}
          onChangeText={(pix) => setAccount({ pix })}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </CollapsibleSection>
      <CollapsibleSection
        title="Comentários"
        invalid={failed('comments')}
        summary={values.comments.trim() ? 'Preenchido' : undefined}
      >
        <TextArea
          accessibilityLabel="Comentários"
          value={values.comments}
          onChangeText={(comments) => set({ comments })}
          error={errors.comments}
          maxLength={5000}
        />
      </CollapsibleSection>
    </>
  );
}

function AdditionalFields({ form }: { form: ContactForm }) {
  const { values, set, errors } = form;
  return (
    <>
      <FormText form={form} name="fatherName" label="Nome do pai" autoCapitalize="words" />
      <FormText form={form} name="motherName" label="Nome da mãe" autoCapitalize="words" />
      <FormText form={form} name="nationality" label="Nacionalidade" placeholder="Ex.: brasileira" />
      <FormText form={form} name="birthplaceCity" label="Naturalidade (cidade)" autoCapitalize="words" />
      <FormText form={form} name="birthplaceCountry" label="Naturalidade (país)" autoCapitalize="words" />
      <FormText form={form} name="origin" label="Origem" placeholder="Ex.: indicação, site" />
      <FormText form={form} name="company" label="Empresa" autoCapitalize="words" />
      <FormText form={form} name="profession" label="Profissão" />
      <ActivityCode form={form} />
      <FormText form={form} name="code" label="Código" placeholder="Código interno" autoCorrect={false} />
      <Checkbox
        label="Contato falecido?"
        checked={values.isDeceased}
        onChange={(isDeceased) => set({ isDeceased })}
      />
      {values.isDeceased && (
        <DateField
          weekday={false}
          label="Data do óbito"
          value={values.deathDate}
          onChange={(deathDate) => set({ deathDate })}
          error={errors.deathDate}
          clearable
        />
      )}
    </>
  );
}

function DocumentFields({ form }: { form: ContactForm }) {
  const { documents } = form.values;
  const setGroup = <G extends DocumentGroup>(group: G, patch: Partial<(typeof documents)[G]>) =>
    form.set({ documents: { ...documents, [group]: { ...documents[group], ...patch } } });
  const { ctps, voter, cnh, reservist, passport } = documents;
  return (
    <>
      <Group title="CTPS">
        <NumberField
          document="CTPS"
          value={ctps.number}
          onChangeText={(number) => setGroup('ctps', { number })}
        />
        <FieldPair>
          <TextField
            label="Série"
            value={ctps.series}
            onChangeText={(series) => setGroup('ctps', { series })}
            keyboardType="numbers-and-punctuation"
          />
          <SelectField
            label="UF"
            value={ctps.uf || null}
            onChange={(uf) => setGroup('ctps', { uf: uf ?? '' })}
            options={STATES}
            placeholder="UF"
            clearable
          />
        </FieldPair>
        <DateField
          weekday={false}
          label="Emissão"
          accessibilityLabel="Emissão da CTPS"
          value={ctps.issuedAt || null}
          onChange={(issuedAt) => setGroup('ctps', { issuedAt: issuedAt ?? '' })}
          error={form.errors['documents.ctps.issuedAt']}
          clearable
        />
      </Group>
      <Group title="Título de eleitor">
        <NumberField
          document="Título de eleitor"
          value={voter.number}
          onChangeText={(number) => setGroup('voter', { number })}
        />
        <FieldPair>
          <TextField
            label="Zona"
            value={voter.zone}
            onChangeText={(zone) => setGroup('voter', { zone })}
            keyboardType="numbers-and-punctuation"
          />
          <TextField
            label="Seção"
            value={voter.section}
            onChangeText={(section) => setGroup('voter', { section })}
            keyboardType="numbers-and-punctuation"
          />
        </FieldPair>
      </Group>
      <Group title="PIS">
        <NumberField
          document="PIS"
          value={documents.pis}
          onChangeText={(pis) => form.set({ documents: { ...documents, pis } })}
        />
      </Group>
      <Group title="CNH">
        <NumberField
          document="CNH"
          value={cnh.number}
          onChangeText={(number) => setGroup('cnh', { number })}
        />
        <FieldPair>
          <TextField
            label="Categoria"
            value={cnh.category}
            onChangeText={(category) => setGroup('cnh', { category })}
            placeholder="Ex.: AB"
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <DateField
            weekday={false}
            label="Vencimento"
            accessibilityLabel="Vencimento da CNH"
            value={cnh.expiresAt || null}
            onChange={(expiresAt) => setGroup('cnh', { expiresAt: expiresAt ?? '' })}
            error={form.errors['documents.cnh.expiresAt']}
            clearable
          />
        </FieldPair>
      </Group>
      <Group title="Certidão de reservista">
        <NumberField
          document="Certidão de reservista"
          value={reservist.number}
          onChangeText={(number) => setGroup('reservist', { number })}
        />
        <FieldPair>
          <TextField
            label="Espécie"
            value={reservist.kind}
            onChangeText={(kind) => setGroup('reservist', { kind })}
          />
          <TextField
            label="Categoria"
            value={reservist.category}
            onChangeText={(category) => setGroup('reservist', { category })}
          />
        </FieldPair>
      </Group>
      <Group title="Passaporte">
        <NumberField
          document="Passaporte"
          value={passport.number}
          onChangeText={(number) => setGroup('passport', { number })}
          autoCapitalize="characters"
        />
        <FieldPair>
          <TextField
            label="Tipo"
            value={passport.type}
            onChangeText={(type) => setGroup('passport', { type })}
          />
          <TextField
            label="País emissor"
            value={passport.issuer}
            onChangeText={(issuer) => setGroup('passport', { issuer })}
            autoCapitalize="words"
          />
        </FieldPair>
        <FieldPair>
          <TextField
            label="Autoridade"
            value={passport.authority}
            onChangeText={(authority) => setGroup('passport', { authority })}
          />
          <DateField
            weekday={false}
            label="Vencimento"
            accessibilityLabel="Vencimento do passaporte"
            value={passport.expiresAt || null}
            onChange={(expiresAt) => setGroup('passport', { expiresAt: expiresAt ?? '' })}
            error={form.errors['documents.passport.expiresAt']}
            clearable
          />
        </FieldPair>
      </Group>
    </>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={styles.group}>
    <Text tone="muted" accessibilityRole="header">
      {title}
    </Text>
    {children}
  </View>
);

/** "Número" de um documento. O rótulo se repete em todos: a leitura em voz alta diz de qual é. */
const NumberField = ({
  document,
  ...props
}: { document: string } & Pick<TextFieldProps, 'value' | 'onChangeText' | 'autoCapitalize'>) => (
  <TextField
    label="Número"
    accessibilityLabel={`Número, ${document}`}
    keyboardType="numbers-and-punctuation"
    autoCorrect={false}
    {...props}
  />
);

const styles = StyleSheet.create({ group: { gap: space.lg } });
