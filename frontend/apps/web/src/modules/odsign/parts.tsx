import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Badge,
  Banner,
  Field,
  FormStack,
  Icon,
  Modal,
  RadioGroup,
  Switch,
  Textarea,
  useToast,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import { date, time } from '@/lib/format';
import type { EnvelopeDeleteResult, EnvelopeDetail, EnvelopeItem, EnvelopeStatus } from './api';
import { ODSIGN_KEY } from './api';
import { STATUS_LABEL, STATUS_TONE, VOID_REASONS } from './labels';

export const inProgress = (status: EnvelopeStatus) => status === 'sent' || status === 'delivered';

/**
 * Em curso ou a corrigir: dá para anular e, para sair do Orvya, precisa ser anulado antes (como o Eliminar do app do
 * ODSign, que vale para rascunho, concluído, recusado, anulado e expirado).
 */
export const voidable = (status: EnvelopeStatus) => inProgress(status) || status === 'correct';

/**
 * Texto de quem está na vez. `me` é o próprio remetente na conta ODSign (o "É necessário assinar" do app de lá): no Orvya,
 * quem vê a lista nem sempre é essa pessoa, então aparece o nome dela, como nos demais.
 */
export function waitingText(e: Pick<EnvelopeItem, 'waitingFor' | 'senderName'>) {
  if (e.waitingFor === 'me') return e.senderName ? `Aguardando ${e.senderName}` : 'Aguardando o remetente';
  return e.waitingFor ? `Aguardando ${e.waitingFor}` : 'Aguardando os destinatários';
}

/**
 * Estado do envelope: em curso, o selo cheio "Pendente" (com o progresso no nome acessível) e quem está na vez; nos
 * demais, o selo do estado no tom do status, sem ícone, cheio só no Concluído (verde), como o app do ODSign.
 */
export function StatusCell({
  e,
}: {
  e: Pick<EnvelopeItem, 'status' | 'statusLabel' | 'progress' | 'waitingFor' | 'senderName'>;
}) {
  if (inProgress(e.status)) {
    return (
      <div className="flex min-w-40 max-w-80 flex-col items-start gap-1.5">
        {/* Em andamento: selo cheio laranja "Pendente", no mesmo formato do "Concluído". */}
        <Badge tone="warning" solid aria-label={`Pendente, ${e.progress}% assinado`}>
          Pendente
        </Badge>
        <span>{waitingText(e)}</span>
      </div>
    );
  }
  const label = e.statusLabel || STATUS_LABEL[e.status] || e.status;
  return (
    // Sem ícone; o concluído vem cheio (fundo verde, texto branco).
    <Badge tone={STATUS_TONE[e.status] ?? 'neutral'} solid={STATUS_TONE[e.status] === 'success'}>
      {label}
    </Badge>
  );
}

/** Data e hora em duas linhas, como a coluna Última alteração do app do ODSign. */
export function DateTimeCell({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-col tabular-nums">
      <span>{date(value)}</span>
      <span className="text-muted-foreground">{time(value)}</span>
    </span>
  );
}

/**
 * Anulação (motivos do app do ODSign ou outro, até 200 caracteres). Não dá para desfazer. Com `remove` ("Anular e
 * excluir"), o envelope em curso é anulado no ODSign e, em seguida, sai do Orvya para os Excluídos.
 */
export function VoidModal({
  envelope,
  remove = false,
  onClose,
  onVoided,
  onDeleted,
}: {
  envelope: Pick<EnvelopeItem, 'id' | 'subject'> | null;
  remove?: boolean;
  onClose: () => void;
  onVoided?: (e: EnvelopeDetail) => void;
  onDeleted?: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [choice, setChoice] = useState<string>(VOID_REASONS[0]);
  const [other, setOther] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setChoice(VOID_REASONS[0]);
    setOther('');
    setError('');
  }, [envelope?.id]);
  const reason = choice === 'other' ? other.trim() : choice;
  const mutation = useMutation({
    mutationFn: async (): Promise<{ detail?: EnvelopeDetail; removed?: EnvelopeDeleteResult }> => {
      if (!remove)
        return {
          detail: await api.post<EnvelopeDetail>(`/odsign/envelopes/${envelope!.id}/void`, { reason }),
        };
      return {
        removed: await api.del<EnvelopeDeleteResult>(`/odsign/envelopes/${envelope!.id}`, { reason }),
      };
    },
    onSuccess: ({ detail, removed }) => {
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      if (removed) {
        // Sem "Desfazer": a anulação não volta atrás; o envelope anulado pode voltar para a lista pelos Excluídos.
        toast.success(
          removed.voided ? 'Envelope anulado e excluído do Orvya.' : 'Envelope excluído do Orvya.',
          {
            description:
              removed.notice ??
              'Os destinatários já avisados recebem a notificação com o motivo. O envelope fica nos Excluídos.',
          },
        );
        onDeleted?.();
      } else {
        toast.success('Envelope anulado. Os destinatários já avisados recebem a notificação com o motivo.');
        if (detail) onVoided?.(detail);
      }
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Modal
      open={!!envelope}
      onClose={onClose}
      title={remove ? 'Anular e excluir envelope' : 'Anular envelope'}
      smallTitle
      size="medium"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel={remove ? 'Anular e excluir' : 'Anular'}
          onConfirm={() => {
            if (!reason) return setError('Descreva o motivo da anulação.');
            if (reason.length > 200) return setError('Use até 200 caracteres.');
            mutation.mutate();
          }}
          loading={mutation.isPending}
          danger
        />
      }
    >
      <FormStack>
        {remove ? (
          <p className="m-0 text-sm text-muted-foreground">
            “{envelope?.subject}” está em curso: para sair do Orvya, ele é anulado antes no ODSign. Os links
            de assinatura deixam de funcionar e quem já recebeu o convite é avisado, com o motivo. A anulação
            não pode ser desfeita; o envelope vai para os Excluídos.
          </p>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">
            “{envelope?.subject}” passa a Anulado e todos os links de assinatura deixam de funcionar. A
            anulação não pode ser desfeita: para enviar de novo, copie o envelope.
          </p>
        )}
        <Field label="Motivo da anulação" required error={choice !== 'other' ? undefined : error}>
          <RadioGroup
            name="void-reason"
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

/** Vínculos do envelope no Orvya: contato, processo e o arquivamento automático do PDF assinado. */
export function LinkModal({
  envelope,
  onClose,
  onSaved,
}: {
  envelope: EnvelopeDetail | null;
  onClose: () => void;
  onSaved?: (e: EnvelopeDetail) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [contact, setContact] = useState<AcOption | null>(null);
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [autoArchive, setAutoArchive] = useState(true);
  useEffect(() => {
    if (!envelope) return;
    setContact(envelope.contact ? { id: envelope.contact.id, label: envelope.contact.name } : null);
    setMatter(envelope.matter ? { id: envelope.matter.id, label: envelope.matter.title } : null);
    setAutoArchive(envelope.autoArchive);
  }, [envelope]);
  const mutation = useMutation({
    mutationFn: () =>
      api.patch<EnvelopeDetail>(`/odsign/envelopes/${envelope!.id}`, {
        contactId: contact?.id ?? null,
        matterId: envelope!.matterRestricted && !matter ? undefined : (matter?.id ?? null),
        autoArchive,
      }),
    onSuccess: (data) => {
      toast.success('Vínculos do envelope atualizados.');
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      onSaved?.(data);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Modal
      open={!!envelope}
      onClose={onClose}
      title="Vincular no Orvya"
      smallTitle
      size="medium"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Salvar vínculos"
          onConfirm={() => mutation.mutate()}
          loading={mutation.isPending}
        />
      }
    >
      <FormStack>
        <Field label="Contato">
          <Autocomplete
            aria-label="Contato"
            value={contact}
            onChange={setContact}
            load={suggest('contact')}
            placeholder="Buscar contato"
          />
        </Field>
        <Field
          label="Processo ou caso"
          hint={
            envelope?.matterRestricted
              ? 'O envelope está vinculado a um processo que você não pode ver; ele continua vinculado.'
              : undefined
          }
        >
          <Autocomplete
            aria-label="Processo ou caso"
            value={matter}
            onChange={setMatter}
            load={suggest('matter')}
            placeholder="Buscar processo"
          />
        </Field>
        <Switch
          checked={autoArchive}
          onChange={setAutoArchive}
          label="Ao concluir, guardar o documento assinado no contato ou no processo"
        />
        {envelope?.signedDocument && (
          <Banner tone="success" title="Documento assinado já guardado">
            {envelope.signedDocument.description}
          </Banner>
        )}
      </FormStack>
    </Modal>
  );
}

/**
 * Link para uma página do ODSign numa nova aba. Só para o que dispensa a conta de lá (a verificação da autenticidade) ou
 * para quem administra a conta (o plano): nem todos que usam o Orvya entram no app do ODSign, então os envelopes não
 * levam para ele.
 */
export function OdsignAppLink({ url, children }: { url: string; children: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-primary-text hover:underline"
    >
      {children}
      <Icon name="external-link" size="xs" aria-hidden />
    </a>
  );
}
