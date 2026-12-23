import { useEditorGuard } from '@/lib/useEditorGuard';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Field, FormRow, FormStack, Modal, TextInput, useToast } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';

/** "Convidar meus colegas — Trabalhe de forma colaborativa" (exibido uma vez após a 1ª atividade). */
export function InviteColleaguesModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState(Array.from({ length: 4 }, () => ({ name: '', email: '' })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const sent = useRef(new Set<number>());
  const lock = useRef(false);
  const editor = useEditorGuard(rows, sending);
  const requestClose = () => editor.close(onClose);
  const send = async () => {
    if (lock.current) return;
    const filled = rows
      .map((r, i) => ({ ...r, i }))
      .filter((r) => !sent.current.has(r.i) && (r.name.trim() || r.email.trim()));
    const errs: Record<string, string> = {};
    for (const r of filled) {
      if (r.name.trim().length < 2) errs[`${r.i}.name`] = 'Informe o nome.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) errs[`${r.i}.email`] = 'E-mail inválido.';
    }
    setErrors(errs);
    if (!filled.length) return toast.error('Informe ao menos um colega.');
    if (Object.keys(errs).length) return toast.error('Revise os campos indicados');
    lock.current = true;
    setSending(true);
    const n = filled.length;
    const label = (done: number) =>
      n === 1 ? 'Enviando convite…' : `Enviando ${n} convites… ${done} de ${n}`;
    const toastId = toast.loading(label(0));
    let ok = 0;
    try {
      for (const [index, r] of filled.entries()) {
        try {
          await api.post('/office/members', {
            name: r.name.trim(),
            email: r.email.trim(),
            profile: 'AUTONOMOUS_LAWYER',
            isAdmin: false,
            canAccessFinancial: false,
            canAccessHonoraries: false,
          });
          sent.current.add(r.i);
          ok++;
        } catch (e) {
          setErrors((x) => ({
            ...x,
            [`${r.i}.email`]:
              e instanceof ApiError ? (e.fieldErrors.email ?? e.message) : 'Não foi possível convidar.',
          }));
        }
        if (index + 1 < n) toast.loading(label(index + 1), { id: toastId });
      }
    } finally {
      lock.current = false;
      setSending(false);
    }
    // Os motivos de cada falha ficam no campo correspondente.
    if (ok === n)
      toast.success(ok === 1 ? 'Convite enviado.' : `${ok} convites enviados com sucesso.`, { id: toastId });
    else if (ok)
      toast.warning(
        `${ok} de ${n} convites enviados. ${n - ok} não ${n - ok === 1 ? 'pôde ser enviado' : 'puderam ser enviados'}.`,
        { id: toastId, description: 'Confira os campos indicados.' },
      );
    else
      toast.error(
        n === 1 ? 'Não foi possível enviar o convite.' : `Não foi possível enviar os ${n} convites.`,
        { id: toastId, description: 'Confira os campos indicados.' },
      );
    if (ok === n) {
      editor.commit();
      onClose();
    }
  };
  return (
    <Modal
      open
      onClose={requestClose}
      size="wide"
      title="Convidar meus colegas"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Agora não
          </Button>
          <Button onClick={send} loading={sending}>
            Enviar convite
          </Button>
        </>
      }
    >
      <p>
        <b>Trabalhe de forma colaborativa.</b> Convide as pessoas do seu escritório para delegar tarefas,
        compartilhar a agenda e acompanhar os processos juntos.
      </p>
      <FormStack>
        {rows.map((r, i) => (
          <FormRow key={i}>
            <Field label={i === 0 ? 'Nome' : undefined} error={errors[`${i}.name`]}>
              <TextInput
                aria-label={`Nome do colega ${i + 1}`}
                placeholder="Nome"
                disabled={sent.current.has(i)}
                value={r.name}
                invalid={!!errors[`${i}.name`]}
                onChange={(e) =>
                  setRows((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))
                }
              />
            </Field>
            <Field label={i === 0 ? 'E-mail' : undefined} error={errors[`${i}.email`]}>
              <TextInput
                aria-label={`E-mail do colega ${i + 1}`}
                type="email"
                placeholder="E-mail"
                disabled={sent.current.has(i)}
                value={r.email}
                invalid={!!errors[`${i}.email`]}
                onChange={(e) =>
                  setRows((x) => x.map((y, j) => (j === i ? { ...y, email: e.target.value } : y)))
                }
              />
            </Field>
          </FormRow>
        ))}
      </FormStack>
      <p className="muted mt-4 text-sm">
        Ajuste as permissões de cada usuário em{' '}
        <Link to="/app/config/access" onClick={requestClose}>
          Configurações
        </Link>
        .
      </p>
    </Modal>
  );
}
