import { useQueryClient } from '@tanstack/react-query';
import type { MatterPartyPole } from '@orvya/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Checkbox, Field } from '@/components/Field';
import { Icon } from '@/components/Icon';
import type { LookupItem } from '@/components/Select';
import { Text } from '@/components/Text';
import type { Suggestion } from '@/features/comum/lookups';
import { api } from '@/lib/api';
import { colors, hairline, radius, size, space } from '@/theme';
import {
  changeParty,
  fillOppositeRole,
  findOppositeRole,
  mainClientKey,
  newParty,
  POLE_LABEL,
  setClient,
  setMainClient,
  type PartyDraft,
} from './parties';
import { PartySheet } from './PartySheet';
import { useLatest } from './useLatest';

/**
 * Partes por polo: a linha mostra o nome, a qualificação e a marca de cliente, e abre a parte numa folha. O que se muda
 * na folha vale na hora, para fechá-la nunca perder nada. Terceiros só existem quando a busca no tribunal os traz.
 */
export function PartiesField({
  parties,
  errors,
  onChange,
}: {
  parties: PartyDraft[];
  errors: Record<string, string>;
  onChange: (parties: PartyDraft[]) => void;
}) {
  const client = useQueryClient();
  const latest = useLatest(parties);
  const [open, setOpen] = useState<{ key: string; isNew: boolean } | null>(null);
  const mainKey = mainClientKey(parties);
  const clients = parties.filter((party) => party.isClient).length;

  const suggestOpposite = async (role: Suggestion, pole: MatterPartyPole) => {
    // Só uma ajuda: sem resposta, a pessoa escolhe a qualificação.
    const opposite = await findOppositeRole(role).catch(() => null);
    if (opposite) onChange(fillOppositeRole(latest.current, pole, opposite));
  };

  const add = (pole: MatterPartyPole) => {
    const party = newParty(parties, pole);
    onChange([...parties, party]);
    setOpen({ key: party.key, isNew: true });
    const other = parties.find(({ role, pole: side }) => role && side !== pole && side !== 'THIRD');
    if (!party.role && other?.role)
      void suggestOpposite({ id: other.role.id ?? '', label: other.role.name }, other.pole);
  };

  const chooseRole = (party: PartyDraft, item: LookupItem | null) => {
    onChange(changeParty(parties, party.key, { role: item && { id: item.id, name: item.label } }));
    if (item && party.pole !== 'THIRD') void suggestOpposite(item as Suggestion, party.pole);
  };

  const createRole = async (name: string) => {
    const role = await api.post<{ id: string; name: string }>('/stakeholder-roles', { name });
    void client.invalidateQueries({ queryKey: ['lookup', 'suggest', 'stakeholder-role'] });
    return { id: role.id, label: role.name };
  };

  const remove = (key: string) => {
    onChange(parties.filter((party) => party.key !== key));
    setOpen(null);
  };

  const close = () => {
    const party = parties.find((other) => other.key === open?.key);
    // A linha nova que ficou sem nome não chega a existir.
    if (open?.isNew && party && !party.contact) remove(party.key);
    else setOpen(null);
  };

  const poles: MatterPartyPole[] = parties.some((party) => party.pole === 'THIRD')
    ? ['ACTIVE', 'PASSIVE', 'THIRD']
    : ['ACTIVE', 'PASSIVE'];
  return (
    <Field error={errors.parties}>
      <View style={styles.poles}>
        {poles.map((pole) => (
          <View key={pole} style={styles.pole}>
            <Text variant="strong" accessibilityRole="header">
              {POLE_LABEL[pole]}
            </Text>
            <View style={styles.card}>
              {parties
                .filter((party) => party.pole === pole)
                .map((party) => (
                  <PartyRow
                    key={party.key}
                    party={party}
                    main={clients > 1 && party.key === mainKey}
                    last={pole === 'THIRD'}
                    errors={errors}
                    onPress={() => setOpen({ key: party.key, isNew: false })}
                    onClient={(checked) => onChange(setClient(parties, party.key, checked))}
                  />
                ))}
              {pole !== 'THIRD' && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => add(pole)}
                  style={({ pressed }) => [styles.add, pressed && styles.pressed]}
                >
                  <Icon name="plus" size={16} color={colors.primary} />
                  <Text tone="primary">{`Adicionar ao ${POLE_LABEL[pole].toLowerCase()}`}</Text>
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </View>
      <PartySheet
        party={parties.find((party) => party.key === open?.key)}
        isNew={!!open?.isNew}
        errors={errors}
        main={open?.key === mainKey}
        canBeMain={clients > 1}
        onClose={close}
        onContact={(item) =>
          open &&
          onChange(changeParty(parties, open.key, { contact: { id: item.id || null, name: item.label } }))
        }
        onRole={(item) => {
          const party = parties.find((other) => other.key === open?.key);
          if (party) chooseRole(party, item);
        }}
        onCreateRole={createRole}
        onPole={(pole) => open && onChange(changeParty(parties, open.key, { pole }))}
        onClient={(checked) => open && onChange(setClient(parties, open.key, checked))}
        onMain={() => open && onChange(setMainClient(parties, open.key))}
        onRemove={() => open && remove(open.key)}
      />
    </Field>
  );
}

function PartyRow({
  party,
  main,
  last,
  errors,
  onPress,
  onClient,
}: {
  party: PartyDraft;
  /** Cliente principal, quando há mais de um cliente. */
  main: boolean;
  last: boolean;
  errors: Record<string, string>;
  onPress: () => void;
  onClient: (checked: boolean) => void;
}) {
  const name = party.contact?.name ?? 'Nome da parte';
  const problems = [errors[`parties.${party.key}.contact`], errors[`parties.${party.key}.role`]].filter(
    Boolean,
  );
  const { fontScale } = useWindowDimensions();
  // A caixa de marcar ocupa o que sobra: sem uma largura, o texto dela sumiria.
  const width = 104 * Math.min(fontScale, 1.4);
  return (
    <View style={[styles.row, !last && styles.divided]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          name,
          party.role?.name ?? 'sem qualificação',
          ...(main ? ['cliente principal'] : []),
          ...problems,
        ].join(', ')}
        accessibilityHint="Abre a parte"
        onPress={onPress}
        style={({ pressed }) => [styles.party, pressed && styles.pressed]}
      >
        <View style={styles.partyText}>
          <Text variant="input" tone={party.contact ? 'default' : 'muted'} numberOfLines={2}>
            {name}
          </Text>
          {(problems.length === 0 || party.role) && (
            <Text tone="muted" numberOfLines={1}>
              {party.role?.name ?? 'Sem qualificação'}
            </Text>
          )}
          {main && <Badge tone="primary">Cliente principal</Badge>}
          {problems.map((problem) => (
            <Text key={problem} tone="danger">
              {problem}
            </Text>
          ))}
        </View>
        <Icon name="angle-right" size={16} color={colors.subtle} />
      </Pressable>
      <View style={[styles.client, { width }]}>
        <Checkbox
          label="Cliente"
          accessibilityLabel={`${name} é cliente`}
          checked={party.isClient}
          onChange={onClient}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  poles: { gap: space.lg },
  pole: { gap: space.sm },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  party: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch + 12,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingVertical: space.sm + 2,
  },
  partyText: { flex: 1, gap: 2 },
  client: {
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderLeftWidth: hairline,
    borderLeftColor: colors.border,
  },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
  },
  pressed: { backgroundColor: colors.pressed },
});
