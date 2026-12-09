import { useEffect, useState } from 'react';
import {
  Autocomplete,
  Field,
  FormStack,
  Modal,
  RadioGroup,
  Textarea,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import { suggest } from '@/lib/lookups';
import { VOID_REASONS } from './labels';

/** Pedido aberto por uma ação em lote: `id` reinicia o formulário a cada abertura; `finish(null)` cancela. */
export interface BulkPrompt<V> {
  id: number;
  count: number;
  finish: (value: V | null) => void;
}

/** Vínculos aplicados a todos os envelopes selecionados; campo ausente mantém o vínculo atual de cada um. */
export type BulkLinkValue = { contactId?: string; matterId?: string };

const envelopes = (n: number) => `${n} ${n === 1 ? 'envelope' : 'envelopes'}`;

/** Um só motivo para anular os envelopes selecionados (os mesmos motivos do app do ODSign ou outro, até 200 caracteres). */
export function BulkVoidModal({ prompt }: { prompt: BulkPrompt<string> | null }) {
  const [choice, setChoice] = useState<string>(VOID_REASONS[0]);
  const [other, setOther] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setChoice(VOID_REASONS[0]);
    setOther('');
    setError('');
  }, [prompt?.id]);
  const reason = choice === 'other' ? other.trim() : choice;
  const cancel = () => prompt?.finish(null);
  return (
    <Modal
      open={!!prompt}
      onClose={cancel}
      title={`Anular ${envelopes(prompt?.count ?? 0)}`}
      smallTitle
      size="medium"
      footer={
        <ModalActions
          onCancel={cancel}
          confirmLabel="Anular"
          onConfirm={() => {
            if (!reason) return setError('Descreva o motivo da anulação.');
            if (reason.length > 200) return setError('Use até 200 caracteres.');
            prompt?.finish(reason);
          }}
          danger
        />
      }
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          Os links de assinatura deixam de funcionar e quem já recebeu o convite é avisado, com o motivo. Não
          dá para desfazer: para enviar de novo, copie o envelope.
        </p>
        <Field label="Motivo da anulação" required error={choice !== 'other' ? undefined : error}>
          <RadioGroup
            name="bulk-void-reason"
            vertical
            value={choice}
            onChange={(v) => {
              setChoice(v);
              setError('');
            }}
            options={[
              ...VOID_REASONS.map((r) => ({ value: r, label: r })),
              { value: 'other', label: 'Outro motivo' },
            ]}
          />
        </Field>
        {choice === 'other' && (
          <Field label="Descreva o motivo" required error={error} counter={{ value: other.length, max: 200 }}>
            <Textarea
              value={other}
              maxLength={200}
              rows={3}
              onChange={(e) => {
                setOther(e.target.value);
                setError('');
              }}
            />
          </Field>
        )}
      </FormStack>
    </Modal>
  );
}

/** Contato e/ou processo para todos os envelopes selecionados; o campo em branco mantém o vínculo atual de cada um. */
export function BulkLinkModal({ prompt }: { prompt: BulkPrompt<BulkLinkValue> | null }) {
  const [contact, setContact] = useState<AcOption | null>(null);
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setContact(null);
    setMatter(null);
    setError('');
  }, [prompt?.id]);
  const cancel = () => prompt?.finish(null);
  return (
    <Modal
      open={!!prompt}
      onClose={cancel}
      title={`Vincular ${envelopes(prompt?.count ?? 0)} no Orvya`}
      smallTitle
      size="medium"
      footer={
        <ModalActions
          onCancel={cancel}
          confirmLabel="Salvar vínculos"
          onConfirm={() => {
            if (!contact && !matter) return setError('Escolha um contato ou um processo.');
            prompt?.finish({
              ...(contact ? { contactId: contact.id } : {}),
              ...(matter ? { matterId: matter.id } : {}),
            });
          }}
        />
      }
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          O campo em branco mantém o vínculo atual de cada envelope.
        </p>
        <Field label="Contato" error={error || undefined}>
          <Autocomplete
            aria-label="Contato"
            value={contact}
            onChange={(v) => {
              setContact(v);
              setError('');
            }}
            load={suggest('contact')}
            placeholder="Buscar contato"
          />
        </Field>
        <Field label="Processo ou caso">
          <Autocomplete
            aria-label="Processo ou caso"
            value={matter}
            onChange={(v) => {
              setMatter(v);
              setError('');
            }}
            load={suggest('matter')}
            placeholder="Buscar processo"
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
