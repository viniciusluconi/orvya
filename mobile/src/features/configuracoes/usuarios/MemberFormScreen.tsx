import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { ACCESS_PROFILE_LABEL, ACCESS_PROFILES } from '@orvya/shared';
import { Avatar } from '@/components/Avatar';
import { Checkbox, Field, RadioGroup, TextField, type TextInputRef } from '@/components/Field';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { space } from '@/theme';
import { adminForm } from '../adminOnly';
import { FormQuery } from '../FormQuery';
import { invalidLabels, useEditedRecord } from '../records';
import { memberValues, parseMember, seatError, type OfficeMember } from './members';
import { ProfilePanel } from './ProfilePanel';

const INVITE_TITLE = 'Adicionar usuário';
const EDIT_TITLE = 'Editar usuário';
const PROFILES = ACCESS_PROFILES.map((value) => ({ value, label: ACCESS_PROFILE_LABEL[value] }));
const LABELS = {
  name: 'Nome',
  email: 'Email',
  profile: 'Perfil de acesso',
  isAdmin: 'Administrador do escritório',
};

function InviteForm() {
  return <MemberForm />;
}

function MemberEditor() {
  const member = useEditedRecord<OfficeMember>('/office/members');
  return (
    <FormQuery title={EDIT_TITLE} query={member}>
      {(data) => <MemberForm member={data} />}
    </FormQuery>
  );
}

/** Quem tira a própria administração não a devolve a si mesmo. */
const confirmLeaving = () =>
  confirm({
    title: 'Deixar de ser administrador?',
    message:
      'Você perderá o acesso às configurações do escritório. Só outro administrador poderá devolver esse acesso.',
    confirmLabel: 'Deixar de ser administrador',
    destructive: true,
  });

/** Convite de um usuário novo ou, com `member`, o perfil e os acessos de quem já está no escritório. */
function MemberForm({ member }: { member?: OfficeMember }) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const auth = useAuth();
  const form = useForm(memberValues(member));
  const { values, set, errors } = form;
  const email = useRef<TextInputRef>(null);

  const submit = async () => {
    const parsed = parseMember(values, member);
    if (member?.isMe && parsed.data?.isAdmin === false && !(await confirmLeaving())) return false;
    return form.submit(
      () => problemsOf(parsed),
      async () => {
        if (member && !Object.keys(parsed.data ?? {}).length) return;
        try {
          if (member) await api.patch(`/office/members/${member.id}`, parsed.data);
          else await api.post('/office/members', parsed.data);
        } catch (error) {
          throw seatError(error);
        }
        toast.success(member ? 'Usuário atualizado.' : `Convite enviado para ${values.email.trim()}.`);
        void refresh('office', 'lookups');
        // Mudou o próprio acesso: as telas passam a valer com ele.
        if (member?.isMe) void auth.refresh();
      },
    );
  };

  return (
    <FormScreen
      title={member ? EDIT_TITLE : INVITE_TITLE}
      submitLabel={member ? 'Salvar' : 'Enviar convite'}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={invalidLabels(errors, LABELS)}
    >
      {member ? (
        <View style={styles.person}>
          <Avatar name={member.name} size={40} tone="soft" />
          <View style={styles.personText}>
            <Text variant="strong">{member.name}</Text>
            {member.email !== member.name && <Text tone="muted">{member.email}</Text>}
            <Text variant="support" tone="muted">
              O próprio usuário altera o nome no perfil.
            </Text>
          </View>
        </View>
      ) : (
        <FormSection>
          <TextField
            label={LABELS.name}
            required
            value={values.name}
            onChangeText={(name) => set({ name })}
            error={errors.name}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => email.current?.focus()}
          />
          <TextField
            label={LABELS.email}
            required
            inputRef={email}
            value={values.email}
            onChangeText={(value) => set({ email: value })}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </FormSection>
      )}
      <Field label={LABELS.profile} required error={errors.profile}>
        <RadioGroup value={values.profile} onChange={(profile) => set({ profile })} options={PROFILES} />
      </Field>
      <ProfilePanel profile={values.profile} />
      <View style={styles.access}>
        {values.profile !== 'COLLABORATOR' && (
          <Checkbox
            checked={values.isAdmin}
            onChange={(isAdmin) => set({ isAdmin })}
            label="Administrador do escritório"
            description="Pode configurar o Orvya, criar usuários e editar perfis de acesso."
          />
        )}
        {!!errors.isAdmin && (
          <Text tone="danger" accessibilityLiveRegion="polite">
            {errors.isAdmin}
          </Text>
        )}
        <Checkbox
          checked={values.canAccessFinancial}
          onChange={(canAccessFinancial) => set({ canAccessFinancial })}
          label="Acesso ao módulo financeiro"
          description="Lançamentos, faturas, fluxo de caixa, contas e centros de custo."
        />
        <Checkbox
          checked={values.canAccessHonoraries}
          onChange={(canAccessHonoraries) => set({ canAccessHonoraries })}
          label="Acesso aos honorários fora do módulo financeiro"
          description="Honorários nos contatos e na aba Honorários do Financeiro."
        />
      </View>
      {!member && <Text tone="muted">O convite chega por e-mail e vale por 7 dias.</Text>}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', gap: space.md },
  personText: { flex: 1, gap: 2 },
  access: { gap: space.lg },
});

export const InviteScreen = adminForm(INVITE_TITLE, InviteForm);
export const MemberFormScreen = adminForm(EDIT_TITLE, MemberEditor);
