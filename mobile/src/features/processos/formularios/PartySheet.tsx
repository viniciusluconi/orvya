import type { MatterPartyPole } from '@orvya/shared';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Checkbox, Field } from '@/components/Field';
import { LookupField, type LookupItem } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { Segmented } from '@/components/Tabs';
import { suggest } from '@/features/comum/lookups';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { POLE_LABEL, type PartyDraft } from './parties';

/** Uma parte do processo. Cada escolha já vale no formulário: "Concluir" só fecha. */
export function PartySheet({
  party,
  isNew,
  errors,
  main,
  canBeMain,
  onClose,
  onContact,
  onRole,
  onCreateRole,
  onPole,
  onClient,
  onMain,
  onRemove,
}: {
  /** Sem ela, a folha está fechada. */
  party: PartyDraft | undefined;
  isNew: boolean;
  errors: Record<string, string>;
  main: boolean;
  /** Há mais de um cliente: dá para escolher o principal. */
  canBeMain: boolean;
  onClose: () => void;
  onContact: (contact: LookupItem) => void;
  onRole: (role: LookupItem | null) => void;
  onCreateRole: (name: string) => Promise<LookupItem>;
  onPole: (pole: MatterPartyPole) => void;
  onClient: (isClient: boolean) => void;
  onMain: () => void;
  onRemove: () => void;
}) {
  // A folha continua desenhada enquanto desce: vale a última parte aberta.
  const [last, setLast] = useState(party);
  if (party && party !== last) setLast(party);
  // Parte em que "Concluir" foi tocado sem o nome.
  const [unnamed, setUnnamed] = useState<string | null>(null);
  const shown = party ?? last;
  if (!shown) return null;
  const { contact, role, pole, isClient } = shown;
  const missing = isClient ? 'Informe o cliente' : 'Informe o nome do envolvido';
  // Uma parte que acabou de abrir não aparece com erro: só depois de "Concluir" sem o nome.
  const contactError = isNew
    ? unnamed === shown.key && !contact
      ? missing
      : undefined
    : errors[`parties.${shown.key}.contact`];
  const poles = (['ACTIVE', 'PASSIVE'] as const).map((value) => ({ value, label: POLE_LABEL[value] }));
  return (
    <Sheet
      open={!!party}
      onClose={onClose}
      title={isNew ? `Adicionar ao ${POLE_LABEL[pole].toLowerCase()}` : 'Editar parte'}
      footer={
        <>
          {!isNew && (
            <Button
              title="Remover"
              accessibilityLabel="Remover parte"
              variant="dangerSoft"
              size="lg"
              style={styles.action}
              onPress={onRemove}
            />
          )}
          <Button
            title="Concluir"
            size="lg"
            style={styles.action}
            onPress={() => {
              if (contact) return onClose();
              haptics.error();
              setUnnamed(shown.key);
            }}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <LookupField
          {...suggest('contact')}
          label="Nome"
          required
          sheetTitle="Nome da parte"
          placeholder="Nome da parte"
          clearable={false}
          value={contact && { id: contact.id ?? '', label: contact.name }}
          onChange={(item) => item && onContact(item)}
          // Sem identificador: a pessoa nova é cadastrada junto com o processo.
          onCreate={async (name) => ({ id: '', label: name })}
          leading={(item) => <Avatar name={item.label} size={32} tone="soft" />}
          hint={contact && !contact.id ? 'Contato novo: será cadastrado ao salvar.' : undefined}
          error={contactError}
        />
        <LookupField
          {...suggest('stakeholder-role')}
          label="Qualificação"
          required={isClient}
          placeholder="Qualificação"
          value={role && { id: role.id ?? '', label: role.name }}
          onChange={onRole}
          onCreate={onCreateRole}
          error={isNew ? undefined : errors[`parties.${shown.key}.role`]}
        />
        <Field label="Polo">
          <Segmented<MatterPartyPole>
            accessibilityLabel="Polo"
            items={pole === 'THIRD' ? [...poles, { value: 'THIRD', label: 'Terceiros' }] : poles}
            value={pole}
            onChange={onPole}
          />
        </Field>
        <Checkbox label="Cliente" checked={isClient} onChange={onClient} />
        {isClient && canBeMain && (
          <Checkbox
            label="Cliente principal"
            checked={main}
            // Sempre há um principal: ele muda ao marcar outro cliente.
            disabled={main}
            onChange={onMain}
          />
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg, paddingHorizontal: space.lg, paddingBottom: space.md },
  action: { flex: 1 },
});
