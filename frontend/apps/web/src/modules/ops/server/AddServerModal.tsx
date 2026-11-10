import { useEditorGuard } from '@/lib/useEditorGuard';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Button, Field, Modal, TextInput, useToast } from '@orvya/ui';
import { opsServerCreateSchema, type OpsServerCreateInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { OPS, type ServerRow } from '../api';

export function AddServerModal({ onClose, onSaved }: { onClose: () => void; onSaved: (s: ServerRow) => void }) {
  const toast = useToast();
  const f = useForm<OpsServerCreateInput>({ resolver: zodResolver(opsServerCreateSchema), defaultValues: { name: '', hostname: '', agentUrl: 'http://', agentKeyId: '', agentSecret: '' } });
  const test = useMutation({
    mutationFn: (v: OpsServerCreateInput) => api.post<{ ok: boolean; info: { hostname: string; os: string; agentVersion: string } }>(`${OPS}/servers/test`, { agentUrl: v.agentUrl, agentKeyId: v.agentKeyId, agentSecret: v.agentSecret }),
    onMutate: () => toast.loading('Testando conexão com o servidor…'),
    onSuccess: (r, _v, id) => toast.success('Conexão com o servidor validada.', { id, description: `${r.info.hostname} · ${r.info.os} · monitoramento v${r.info.agentVersion}` }),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const save = useMutation({
    mutationFn: (v: OpsServerCreateInput) => api.post<ServerRow>(`${OPS}/servers`, v),
    onMutate: () => toast.loading('Adicionando servidor…'),
    onSuccess: (r, _v, id) => {
      toast.success('Servidor adicionado.', { id });
      editor.commit();
      onSaved(r);
    },
    onError: (e, _v, id) => applyApiErrors(e, f.setError, toast, id),
  });
  const editor = useEditorGuard(f.watch(), save.isPending || test.isPending);
  const requestClose = () => editor.close(onClose);
  const e = f.formState.errors;
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      title="Adicionar servidor"
      width={600}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button variant="outline" loading={test.isPending} onClick={f.handleSubmit((v) => test.mutate(v), onInvalid(toast))}>
            Testar
          </Button>
          <Button loading={save.isPending} type="submit" form={formId}>
            Salvar
          </Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={f.handleSubmit((v) => save.mutate(v), onInvalid(toast))}>
        <Field label="Nome" required error={e.name?.message} htmlFor="srv-name">
          <TextInput id="srv-name" {...f.register('name')} invalid={!!e.name} />
        </Field>
        <Field label="Nome do servidor na rede" required error={e.hostname?.message} htmlFor="srv-host">
          <TextInput id="srv-host" {...f.register('hostname')} invalid={!!e.hostname} />
        </Field>
        <Field label="Endereço do monitoramento" required error={e.agentUrl?.message} hint="Ex.: http://10.0.0.5:7070" htmlFor="srv-url">
          <TextInput id="srv-url" {...f.register('agentUrl')} invalid={!!e.agentUrl} />
        </Field>
        <Field label="Identificador da chave" required error={e.agentKeyId?.message} htmlFor="srv-key">
          <TextInput id="srv-key" {...f.register('agentKeyId')} invalid={!!e.agentKeyId} />
        </Field>
        <Field label="Chave secreta" required error={e.agentSecret?.message} hint="Guardada cifrada. Use o mesmo valor configurado no monitoramento do servidor." htmlFor="srv-secret">
          <TextInput id="srv-secret" type="password" autoComplete="new-password" {...f.register('agentSecret')} invalid={!!e.agentSecret} />
        </Field>
      </form>
    </Modal>
  );
}
