import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { Card, Details } from '@/components/Card';
import { Field, RadioGroup, TextField } from '@/components/Field';
import { plural } from '@/lib/format';
import { space } from '@/theme';
import type { AssistantAccount, SaveAccount } from './account';

type Members = AssistantAccount['members'];

const MEMBERS: { value: Members; label: string; done: string }[] = [
  { value: 'ALL', label: 'Toda a equipe', done: 'Toda a equipe pode usar o Assistente.' },
  { value: 'ADMINS', label: 'Só administradores', done: 'Só os administradores usam o Assistente.' },
];

/** Quem usa o Assistente e o teto de créditos do mês. */
export function AccessPanel({
  account,
  save,
  readOnly,
}: {
  account: AssistantAccount;
  save: SaveAccount;
  readOnly: boolean;
}) {
  if (readOnly)
    return (
      <Card>
        <Details
          items={[
            {
              label: 'Quem pode usar o Assistente',
              value: MEMBERS.find((option) => option.value === account.members)?.label,
            },
            {
              label: 'Teto de créditos por mês',
              value: account.monthlyCreditLimit
                ? plural(account.monthlyCreditLimit, 'crédito', 'créditos')
                : 'Sem teto',
            },
          ]}
        />
      </Card>
    );

  return (
    <>
      <Card>
        <Field
          label="Quem pode usar o Assistente"
          hint="Mudar estas opções e ver o uso é sempre só para administradores."
        >
          <RadioGroup
            value={account.members}
            onChange={(members) =>
              void save({ members }, MEMBERS.find((option) => option.value === members)!.done)
            }
            options={MEMBERS}
          />
        </Field>
      </Card>
      <Card>
        <LimitField account={account} save={save} />
      </Card>
    </>
  );
}

function LimitField({ account, save }: { account: AssistantAccount; save: SaveAccount }) {
  const saved = String(account.monthlyCreditLimit ?? '');
  /** Texto em edição; `null` acompanha o que está gravado. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const limit = draft ?? saved;

  const submit = async () => {
    if (limit && Number(limit) < 1) {
      setError('Use pelo menos 1 crédito.');
      return;
    }
    setSaving(true);
    if (await save({ monthlyCreditLimit: limit ? Number(limit) : null }, 'Teto salvo.')) setDraft(null);
    setSaving(false);
  };

  return (
    <TextField
      label="Teto de créditos por mês"
      placeholder="Sem teto"
      keyboardType="number-pad"
      maxLength={7}
      value={limit}
      onChangeText={(text) => {
        setDraft(text.replace(/\D/g, ''));
        setError(null);
      }}
      error={error}
      hint="Em branco: valem todos os créditos do mês. Cada pergunta gasta créditos conforme o tamanho do trabalho; acabados os do mês, o Assistente para até o dia 1º."
      trailing={
        <Button
          title="Salvar"
          size="sm"
          variant="neutral"
          loading={saving}
          disabled={limit === saved}
          onPress={() => void submit()}
          style={styles.save}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  save: { marginRight: space.sm - 2 },
});
