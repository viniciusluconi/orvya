import { UFS } from '@orvya/shared';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { MaskField, TextField, type TextInputRef } from '@/components/Field';
import { SelectField } from '@/components/Select';
import { Text } from '@/components/Text';
import { fillEmpty, findByZipCode } from '@/features/comum/cep';
import { FieldPair } from '@/features/processos/formularios/FieldPair';
import { space } from '@/theme';
import { addressLabel } from '../labels';
import { PLACE_TYPES, withCurrent } from './ChannelFields';
import { Repeatable } from './Repeatable';
import { newAddress, rowErrors, type AddressRow, type ContactForm } from './values';

const STATES = UFS.map((uf) => ({ value: uf as string, label: uf as string }));

export function AddressFields({ form }: { form: ContactForm }) {
  const { values, set, errors } = form;
  const { addresses } = values;
  return (
    <Repeatable
      noun="endereço"
      addLabel="Adicionar endereço"
      rows={addresses}
      max={10}
      onAdd={() => set({ addresses: [...addresses, newAddress()] })}
      onRemove={(row) => set({ addresses: addresses.filter((other) => other !== row) })}
    >
      {(row, remove) => (
        <AddressEditor
          address={row}
          errors={rowErrors(errors, values, 'addresses', row)}
          remove={remove}
          onChange={(next) =>
            set({ addresses: addresses.map((other) => (other.key === next.key ? next : other)) })
          }
        />
      )}
    </Repeatable>
  );
}

/** Um endereço já cadastrado aparece resumido, com "Editar"; um novo, ou um com erro, abre com os campos. */
function AddressEditor({
  address,
  errors,
  remove,
  onChange,
}: {
  address: AddressRow;
  errors: Record<string, string>;
  remove: ReactNode;
  onChange: (address: AddressRow) => void;
}) {
  const invalid = Object.keys(errors).length > 0;
  const [open, setOpen] = useState(!address.street);
  if (invalid && !open) setOpen(true);
  const zipCodeInput = useRef<TextInputRef>(null);
  const numberInput = useRef<TextInputRef>(null);
  const change = (patch: Partial<AddressRow>) => onChange({ ...address, ...patch });

  // O endereço chega depois: vale o que está na tela nessa hora, e só o que segue vazio é preenchido.
  const found = useEffectEvent((place: NonNullable<Awaited<ReturnType<typeof findByZipCode>>>) => {
    onChange({ ...fillEmpty(address, place), country: address.country || 'Brasil' });
    // Falta o número: o campo dele é o próximo, se a pessoa ainda não foi para outro.
    if (!address.number && zipCodeInput.current?.isFocused()) numberInput.current?.focus();
  });
  const [saved] = useState(address.zipCode);
  const { zipCode } = address;
  useEffect(() => {
    if (zipCode === saved) return;
    const controller = new AbortController();
    void findByZipCode(zipCode, controller.signal).then((place) => {
      if (place && !controller.signal.aborted) found(place);
    });
    return () => controller.abort();
  }, [zipCode, saved]);

  if (!open)
    return (
      <View style={styles.summary}>
        <Text style={styles.fill}>{addressLabel(address)}</Text>
        <Button title="Editar" variant="link" size="sm" onPress={() => setOpen(true)} />
        {remove}
      </View>
    );
  return (
    <>
      <SelectField
        label="Tipo"
        sheetTitle="Tipo de endereço"
        extra={remove}
        value={address.type}
        onChange={(type) => type && change({ type })}
        options={withCurrent(PLACE_TYPES, address.type)}
      />
      <MaskField
        mask="cep"
        label="CEP"
        required
        inputRef={zipCodeInput}
        value={zipCode}
        onChangeText={(next) => change({ zipCode: next })}
        error={errors.zipCode}
        placeholder="00000-000"
      />
      <TextField
        label="Rua"
        required
        value={address.street}
        onChangeText={(street) => change({ street })}
        error={errors.street}
        autoCapitalize="words"
      />
      <FieldPair>
        <TextField
          label="Número"
          required
          inputRef={numberInput}
          value={address.number}
          onChangeText={(number) => change({ number })}
          error={errors.number}
          keyboardType="numbers-and-punctuation"
        />
        <TextField
          label="Bairro"
          required
          value={address.district}
          onChangeText={(district) => change({ district })}
          error={errors.district}
          autoCapitalize="words"
        />
      </FieldPair>
      <TextField
        label="Complemento"
        value={address.complement}
        onChangeText={(complement) => change({ complement })}
      />
      <FieldPair>
        <TextField
          label="Cidade"
          required
          value={address.city}
          onChangeText={(city) => change({ city })}
          error={errors.city}
          autoCapitalize="words"
        />
        <SelectField
          label="Estado"
          required
          value={address.state || null}
          onChange={(state) => change({ state: state ?? '' })}
          options={STATES}
          placeholder="UF"
          error={errors.state}
        />
      </FieldPair>
      <TextField
        label="País"
        required
        value={address.country}
        onChangeText={(country) => change({ country })}
        error={errors.country}
        autoCapitalize="words"
      />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
