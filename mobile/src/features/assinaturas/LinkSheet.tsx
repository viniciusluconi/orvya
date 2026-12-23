import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import type { LookupItem } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { Banner } from '@/components/States';
import { RecordField } from '@/features/comum/fields';
import { space } from '@/theme';
import type { EnvelopeDetail, EnvelopeItem } from './types';

/** Um vínculo ausente fica como está no servidor; `null` desfaz. */
export interface EnvelopeLinks {
  contactId?: string | null;
  matterId?: string | null;
}

/** Contato e processo do envelope no Orvya. */
export function LinkSheet({
  envelope,
  onClose,
  onSave,
}: {
  envelope: (EnvelopeItem & Partial<Pick<EnvelopeDetail, 'signedDocument'>>) | null;
  onClose: () => void;
  /** Resolve `true` quando salvou, e a folha fecha. */
  onSave: (links: EnvelopeLinks) => Promise<boolean>;
}) {
  // O envelope continua na folha enquanto ela desce; cada abertura começa dos vínculos atuais.
  const [shown, setShown] = useState<typeof envelope>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const [contact, setContact] = useState<LookupItem | null>(null);
  const [matter, setMatter] = useState<LookupItem | null>(null);
  const [busy, setBusy] = useState(false);
  if (!!envelope !== wasOpen) {
    setWasOpen(!!envelope);
    if (envelope) {
      setShown(envelope);
      setContact(envelope.contact && { id: envelope.contact.id, label: envelope.contact.name });
      setMatter(envelope.matter && { id: envelope.matter.id, label: envelope.matter.title });
    }
  }
  const restricted = !!shown?.matterRestricted;

  const save = async () => {
    // Só o que a pessoa mudou: a linha da lista pode estar atrasada, e o vínculo que um colega fez, ou o processo que ela não
    // pode ver, continua.
    const links: EnvelopeLinks = {
      ...(contact?.id !== shown?.contact?.id ? { contactId: contact?.id ?? null } : null),
      ...(matter?.id !== shown?.matter?.id ? { matterId: matter?.id ?? null } : null),
    };
    if (!Object.keys(links).length) {
      onClose();
      return;
    }
    setBusy(true);
    const saved = await onSave(links);
    setBusy(false);
    if (saved) onClose();
  };

  return (
    <Sheet
      open={!!envelope}
      onClose={onClose}
      title="Vincular no Orvya"
      locked={busy}
      footer={
        <>
          <Button
            title="Cancelar"
            variant="neutral"
            size="lg"
            style={styles.fill}
            disabled={busy}
            onPress={onClose}
          />
          <Button
            title="Salvar vínculos"
            size="lg"
            style={styles.fill}
            loading={busy}
            onPress={() => void save()}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <RecordField
          label="Contato"
          type="contact"
          value={contact}
          onChange={setContact}
          placeholder="Buscar contato"
          disabled={busy}
        />
        <RecordField
          label="Processo ou caso"
          type="matter"
          value={matter}
          onChange={setMatter}
          placeholder="Buscar processo"
          disabled={busy}
          hint={
            restricted
              ? 'O envelope está vinculado a um processo que você não pode ver; ele continua vinculado.'
              : undefined
          }
        />
        {shown?.signedDocument && (
          <Banner tone="success" title="Documento assinado já guardado">
            {shown.signedDocument.description}
          </Banner>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
});
