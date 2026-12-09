import { useRequestIntent } from '@/lib/useRequestIntent';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Field, FileDrop, Modal, ModalActions, Textarea, Banner, useDraftGuard, useToast } from '@orvya/ui';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { api, errorMessage } from '@/lib/api';
import { UPLOAD_LIMITS, type ActivityType } from '@orvya/shared';
import { TYPE_NOUN, invalidateActivities } from './api';

const MAX_RESULT = 5000;

/** `result` é o resultado ao concluir e o motivo ao cancelar. */
export type CompletionInput = { result: string; files: File[]; requestKey?: string };
type Subject = { id: string; type: ActivityType; title: string };
type Submit = (input: CompletionInput) => Promise<unknown>;
type Ask = (activity: Subject, submit?: Submit, onCanceled?: () => void) => Promise<CompletionInput | null>;
type AskCancellation = (activity: Subject) => Promise<boolean>;
type Mode = 'complete' | 'cancel';
type Outcome = CompletionInput | 'canceled' | null;
type Pending = { activity: Subject; submit?: Submit; direct?: boolean; settle: (outcome: Outcome) => void };

/** Sem o provedor (testes isolados), conclui direto, sem resultado nem documentos. */
const CompletionContext = createContext<Ask>(async (_activity, submit) => {
  const input = { result: '', files: [] };
  await submit?.(input);
  return input;
});
/** Sem o provedor (testes isolados), cancela direto, sem motivo nem documentos. */
const CancellationContext = createContext<AskCancellation>(async (activity) => {
  await cancelActivity(activity.id, { result: '', files: [] });
  return true;
});

/** Pede o resultado (opcional) e documentos antes de concluir; `null` quando o usuário desiste ou cancela a atividade pelo próprio diálogo (`onCanceled`). */
export const useCompletionPrompt = () => useContext(CompletionContext);
/** Pede o motivo (opcional) e documentos, cancela a atividade e devolve `true` se ela foi cancelada. */
export const useCancellationPrompt = () => useContext(CancellationContext);

function closeActivity<T>(id: string, action: Mode, input: CompletionInput) {
  const result = input.result.trim();
  if (!input.files.length) return api.post<T>(`/activities/${id}/${action}`, result ? { result } : {});
  const form = new FormData();
  if (result) form.append('result', result);
  input.files.forEach((file) => form.append('files', file));
  return input.requestKey
    ? api.upload<T>(`/activities/${id}/${action}`, form, { headers: { 'Idempotency-Key': input.requestKey } })
    : api.upload<T>(`/activities/${id}/${action}`, form);
}

/** Conclui a atividade com o que foi informado no diálogo; documentos seguem no mesmo envio. */
export const completeActivity = <T = unknown,>(id: string, input: CompletionInput) =>
  closeActivity<T>(id, 'complete', input);
/** Cancela a atividade com o motivo informado no diálogo; documentos seguem no mesmo envio. */
export const cancelActivity = <T = unknown,>(id: string, input: CompletionInput) =>
  closeActivity<T>(id, 'cancel', input);

/** Diálogo único de conclusão e cancelamento, usado em toda a aplicação (lista, modal e subatividades). */
export function CompletionPromptProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  const [mode, setMode] = useState<Mode>('complete');
  const [result, setResult] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const intent = useRequestIntent();
  const flight = useSingleFlight();
  const guard = useDraftGuard(!!pending && (!!result || files.length > 0), saving);
  const current = useRef(pending);
  current.current = pending;
  const open = useCallback((next: Pending, initial: Mode) => {
    if (current.current) {
      next.settle(null);
      return;
    }
    setMode(initial);
    setResult('');
    setFiles([]);
    intent.commit();
    setError('');
    current.current = next;
    setPending(next);
  }, []);
  const ask = useCallback<Ask>(
    (activity, submit, onCanceled) =>
      new Promise((resolve) =>
        open(
          {
            activity,
            submit,
            settle: (outcome) => {
              if (outcome === 'canceled') {
                onCanceled?.();
                resolve(null);
              } else resolve(outcome);
            },
          },
          'complete',
        ),
      ),
    [open],
  );
  const askCancellation = useCallback<AskCancellation>(
    (activity) =>
      new Promise((resolve) =>
        open(
          {
            activity,
            direct: true,
            settle: (outcome) => resolve(outcome === 'canceled'),
          },
          'cancel',
        ),
      ),
    [open],
  );
  const finish = (value: Outcome) => {
    guard.commit();
    pending?.settle(value);
    setPending(null);
  };
  const noun = pending ? TYPE_NOUN[pending.activity.type] : null;
  const canceling = mode === 'cancel';
  const requestKey = () => intent.headers({ activity: pending!.activity.id, files })['Idempotency-Key'];
  const dismiss = () => void guard.close(() => finish(null));
  const confirm = () =>
    void flight(async () => {
      setSaving(true);
      setError('');
      try {
        if (canceling) {
          await cancelActivity(pending!.activity.id, { result, files, requestKey: requestKey() });
          invalidateActivities(qc);
          toast.success('Atividade cancelada.');
          finish('canceled');
        } else {
          const input: CompletionInput = {
            result,
            files,
            ...(pending!.submit ? { requestKey: requestKey() } : {}),
          };
          await pending!.submit?.(input);
          finish(input);
        }
      } catch (error) {
        setError(errorMessage(error));
      } finally {
        setSaving(false);
      }
    });
  return (
    <CompletionContext.Provider value={ask}>
      <CancellationContext.Provider value={askCancellation}>
        {children}
        {pending && noun && (
          <Modal
            open
            onClose={() => {
              if (!saving) dismiss();
            }}
            title={`${canceling ? 'Cancelar' : 'Concluir'} ${noun.noun}`}
            description={<span className="activity-title">{pending.activity.title}</span>}
            size="narrow"
            footer={
              canceling ? (
                // Só a ação do diálogo e o "Cancelar" (27/11/2026): cancelar a atividade tem o próprio diálogo, aberto pelo
                // "Cancelar …" da atividade.
                <ModalActions
                  danger
                  cancelDisabled={saving}
                  onCancel={dismiss}
                  confirmLabel={`Cancelar ${noun.noun}`}
                  loading={saving}
                  disabled={result.length > MAX_RESULT}
                  onConfirm={confirm}
                />
              ) : (
                <ModalActions
                  cancelDisabled={saving}
                  onCancel={dismiss}
                  confirmLabel="Concluir"
                  loading={saving}
                  disabled={result.length > MAX_RESULT}
                  onConfirm={confirm}
                />
              )
            }
          >
            <fieldset
              disabled={saving}
              className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
              aria-busy={saving}
            >
              {error && (
                <Banner tone="danger">
                  {error} {canceling ? 'O motivo' : 'O resultado'} e os documentos foram mantidos. Se a
                  conexão caiu, confira a atividade antes de tentar de novo.
                </Banner>
              )}
              <Field
                label={canceling ? 'Motivo' : 'Resultado'}
                hint="Opcional."
                counter={{ value: result.length, max: MAX_RESULT }}
                error={
                  result.length > MAX_RESULT
                    ? `Use até ${MAX_RESULT.toLocaleString('pt-BR')} caracteres.`
                    : undefined
                }
              >
                <Textarea
                  rows={4}
                  value={result}
                  onChange={(event) => setResult(event.target.value)}
                  placeholder={
                    canceling ? 'Descreva o motivo do cancelamento' : 'Descreva o resultado da atividade'
                  }
                />
              </Field>
              <FileDrop
                files={files}
                onChange={(next) => {
                  if (!saving) setFiles(next);
                }}
                {...UPLOAD_LIMITS}
                label="Arraste os documentos aqui ou clique para escolher no computador"
              />
            </fieldset>
          </Modal>
        )}
      </CancellationContext.Provider>
    </CompletionContext.Provider>
  );
}
