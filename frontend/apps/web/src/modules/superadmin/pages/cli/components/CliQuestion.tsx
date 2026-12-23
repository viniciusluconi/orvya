import { useId, useState } from 'react';
import { UiInput, UiTextarea } from '../kit/fields';
import { UiButton } from '../kit/UiButton';
import { UiModal } from '../kit/UiModal';
import { preferences } from '../lib/preferences';
import { observer } from '../lib/reactive';
import { schemeOf } from '../lib/themes';
import type { Question } from '../lib/workspace';
import { useCli } from './context';

/** As perguntas da CLI, uma de cada vez: [Cancelar] e as respostas, com a principal por último. */
export const CliQuestion = observer(function CliQuestion() {
  const { questions, focus, fail } = useCli();
  const formId = useId();
  const asked = questions[0];
  const open = !!asked;
  /** A janela se apaga aos poucos, ainda com a pergunta que foi respondida. */
  const [current, setCurrent] = useState<Question>();
  const [busy, setBusy] = useState(-1);
  const [value, setValue] = useState('');
  /** A recusa do servidor a um campo fica embaixo dele; a das outras perguntas, no aviso rápido. */
  const [problem, setProblem] = useState('');
  if (asked && asked !== current) {
    setCurrent(asked);
    setValue(asked.field?.value ?? '');
    setProblem('');
  }
  const scheme = schemeOf(preferences.scheme);
  const answers = current?.answers ?? [];
  const main = answers.length - 1;

  const close = (canceled = false) => {
    const question = questions.shift();
    if (canceled) question?.canceled?.();
    // Sem outra pergunta nem janela aberta, o teclado volta ao terminal; o que se fez no painel lateral continua nele.
    const terminal = !canceled && question?.terminal;
    setTimeout(() => {
      if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;
      if (terminal || !document.activeElement?.closest('.ods-cli-side')) focus();
    }, 200);
  };
  const cancel = () => {
    if (busy < 0) close(true);
  };
  const answer = async (index: number) => {
    if (!asked || busy >= 0 || (asked.field && !value.trim())) return;
    setBusy(index);
    try {
      await asked.answers[index].run(value.trim());
      setBusy(-1);
      close();
    } catch (e) {
      setBusy(-1);
      if (asked.field && e instanceof Error) setProblem(e.message);
      else fail(e);
    }
  };
  const field = current?.field;
  const typing = {
    value,
    onChange: (text: string) => {
      setValue(text);
      setProblem('');
    },
    label: field?.label,
    help: field?.help,
    error: problem,
    autofocus: true,
    spellCheck: false,
  };
  return (
    <UiModal
      open={open}
      onClose={cancel}
      title={current?.title}
      size="sm"
      dismissible={busy < 0}
      footer={
        <>
          <UiButton variant="ghost" disabled={busy >= 0} onClick={cancel}>
            Cancelar
          </UiButton>
          {answers.map((a, i) => {
            const submits = !!field && i === main;
            return (
              <UiButton
                key={a.label}
                variant={i < main ? 'secondary' : a.danger ? 'danger' : 'primary'}
                type={submits ? 'submit' : 'button'}
                form={submits ? formId : undefined}
                loading={busy === i}
                disabled={busy >= 0 || (!!field && !value.trim())}
                onClick={submits ? undefined : () => void answer(i)}
              >
                {a.label}
              </UiButton>
            );
          })}
        </>
      }
    >
      {current?.body && (
        <div className="ods-modal-text space-y-2">
          {current.body.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      )}
      {current?.quote && (
        <pre
          tabIndex={0}
          role="region"
          aria-label="Texto"
          className="ods-cli-sample ods-cli-quote"
          style={{ background: scheme.background, color: scheme.foreground }}
        >
          {current.quote}
        </pre>
      )}
      {current && field && (
        <form
          id={formId}
          className={current.body || current.quote ? 'mt-6' : undefined}
          onSubmit={(e) => {
            e.preventDefault();
            void answer(main);
          }}
        >
          {field.rows ? (
            <UiTextarea {...typing} rows={field.rows} />
          ) : (
            <UiInput {...typing} maxLength={255} autoComplete="off" />
          )}
        </form>
      )}
    </UiModal>
  );
});
