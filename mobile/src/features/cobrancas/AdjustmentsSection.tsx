import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { decimalToMoneyInput, formatMoneyInput, moneyInputToDecimal } from '@orvya/ui/masks';
import { MoneyField, TextField, type TextFieldProps } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { SelectField } from '@/components/Select';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { colors, hairline, space } from '@/theme';
import {
  adjustmentsSummary,
  DISCOUNT_DAYS,
  hasAdjustmentError,
  type Adjust,
  type Adjustments,
} from './form-rules';

const TYPES = [
  { value: 'PERCENTAGE', label: 'Percentual' },
  { value: 'FIXED', label: 'Valor fixo' },
];

/** Percentual com duas casas, digitado como os valores em reais. */
function PercentField({
  value,
  onChangeValue,
  ...props
}: Omit<TextFieldProps, 'value' | 'onChangeText' | 'prefix' | 'keyboardType'> & {
  value: string | null;
  onChangeValue: (value: string | null) => void;
}) {
  return (
    <TextField
      placeholder="0,00"
      {...props}
      prefix="%"
      keyboardType="number-pad"
      value={decimalToMoneyInput(value)}
      onChangeText={(text) => onChangeValue(moneyInputToDecimal(formatMoneyInput(text)))}
    />
  );
}

/** Tipo e valor da multa ou do desconto. */
function AdjustField({
  label,
  typeLabel,
  value,
  error,
  fixed,
  disabled,
  onChange,
}: {
  label: string;
  typeLabel: string;
  value: Adjust;
  error?: string;
  /** A conta aceita valor em reais. */
  fixed: boolean;
  disabled?: boolean;
  onChange: (patch: Partial<Adjust>) => void;
}) {
  const field = {
    label,
    value: value.value,
    error,
    disabled,
    onChangeValue: (next: string | null) => onChange({ value: next }),
  };
  return (
    <View style={styles.fields}>
      {fixed && !disabled && (
        <Segmented
          accessibilityLabel={typeLabel}
          items={TYPES}
          value={value.type}
          onChange={(type) => onChange({ type, value: null })}
        />
      )}
      {value.type === 'FIXED' ? <MoneyField {...field} /> : <PercentField {...field} />}
    </View>
  );
}

/** "Juros, multa e desconto": começa fechada, com o resumo dos padrões da conta, e se abre quando há erro nela. */
export function AdjustmentsSection({
  value,
  errors,
  carnet,
  fixedFine,
  onChange,
}: {
  value: Adjustments;
  errors: Record<string, string>;
  carnet: boolean;
  fixedFine: boolean;
  onChange: (value: Adjustments) => void;
}) {
  const invalid = hasAdjustmentError(errors);
  const [open, setOpen] = useState(false);
  const [wasInvalid, setWasInvalid] = useState(invalid);
  if (invalid !== wasInvalid) {
    setWasInvalid(invalid);
    if (invalid) setOpen(true);
  }
  const summary = adjustmentsSummary(value, carnet);
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Juros, multa e desconto: ${summary}`}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          haptics.selection();
          setOpen(!open);
        }}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <View style={styles.titles}>
          <Text variant="heading">Juros, multa e desconto</Text>
          <Text tone="muted">{summary.charAt(0).toUpperCase() + summary.slice(1)}</Text>
        </View>
        <Icon name={open ? 'angle-up' : 'angle-down'} size={16} color={colors.muted} />
      </Pressable>
      {open && (
        <>
          <PercentField
            label="Juros ao mês"
            value={value.interest}
            error={errors.interestPct}
            onChangeValue={(interest) => onChange({ ...value, interest })}
          />
          <AdjustField
            label="Multa por atraso"
            typeLabel="Tipo da multa"
            value={value.fine}
            error={errors['fine.value'] ?? errors.fine}
            fixed={fixedFine}
            onChange={(patch) => onChange({ ...value, fine: { ...value.fine, ...patch } })}
          />
          {carnet ? (
            <Text tone="muted">O carnê não aceita desconto para pagamento antecipado.</Text>
          ) : (
            <>
              <AdjustField
                label="Desconto"
                typeLabel="Tipo do desconto"
                value={value.discount}
                error={errors['discount.value'] ?? errors.discount}
                fixed
                onChange={(patch) => onChange({ ...value, discount: { ...value.discount, ...patch } })}
              />
              {!!Number(value.discount.value) && (
                <SelectField
                  label="Prazo do desconto"
                  value={String(value.discount.days)}
                  options={DISCOUNT_DAYS}
                  searchable={false}
                  onChange={(days) =>
                    onChange({ ...value, discount: { ...value.discount, days: Number(days ?? 0) } })
                  }
                />
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: colors.border,
  },
  pressed: { opacity: 0.6 },
  titles: { flex: 1, gap: 2 },
  fields: { gap: space.md },
});
