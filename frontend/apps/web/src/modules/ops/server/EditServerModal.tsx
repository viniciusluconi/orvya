import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Field, Switch, TextInput, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { ActionModal } from '@/modules/superadmin/ui';
import { OPS, type ServerRow } from '../api';

/** Edita nome e endereço; a conexão do servidor principal vem da configuração da instalação. */
export function EditServerModal({ server, onClose }: { server: ServerRow; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [v, setV] = useState({ name: server.name, hostname: server.hostname, agentUrl: server.agentUrl, agentKeyId: server.agentKeyId, agentSecret: '', isActive: server.isActive });
  const set = (patch: Partial<typeof v>) => setV((current) => ({ ...current, ...patch }));
  const agentChanged = v.agentUrl !== server.agentUrl || v.agentKeyId !== server.agentKeyId || !!v.agentSecret;
  const save = useMutation({
    mutationFn: () => api.patch(`${OPS}/servers/${server.id}`, {
      name: v.name.trim(),
      hostname: v.hostname.trim(),
      ...(server.isPrimary ? {} : { isActive: v.isActive }),
      ...(!server.isPrimary && agentChanged ? { agentUrl: v.agentUrl.trim(), agentKeyId: v.agentKeyId.trim(), ...(v.agentSecret ? { agentSecret: v.agentSecret } : {}) } : {}),
    }),
    onMutate: () => toast.loading(agentChanged ? 'Testando a conexão e salvando o servidor…' : 'Salvando servidor…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Servidor atualizado.', { id });
      void qc.invalidateQueries({ queryKey: ['ops', 'servers'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <ActionModal open onClose={onClose} title={`Editar ${server.name}`} confirmLabel="Salvar" loading={save.isPending} disabled={!v.name.trim() || !v.hostname.trim()} onConfirm={() => save.mutate()} width={600}>
      <Field label="Nome" required htmlFor="srv-edit-name"><TextInput id="srv-edit-name" value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="Nome do servidor na rede" required htmlFor="srv-edit-host"><TextInput id="srv-edit-host" value={v.hostname} onChange={(e) => set({ hostname: e.target.value })} /></Field>
      {server.isPrimary ? (
        <p className="muted m-0">A conexão do servidor principal faz parte da configuração da instalação e não é alterada aqui.</p>
      ) : (
        <>
          <Field label="Endereço do monitoramento" required hint="Ex.: http://10.0.0.5:7070" htmlFor="srv-edit-url"><TextInput id="srv-edit-url" value={v.agentUrl} onChange={(e) => set({ agentUrl: e.target.value })} /></Field>
          <Field label="Identificador da chave" required htmlFor="srv-edit-key"><TextInput id="srv-edit-key" value={v.agentKeyId} onChange={(e) => set({ agentKeyId: e.target.value })} /></Field>
          <Field label="Chave secreta" hint="Em branco, mantém a atual." htmlFor="srv-edit-secret"><TextInput id="srv-edit-secret" type="password" autoComplete="new-password" value={v.agentSecret} onChange={(e) => set({ agentSecret: e.target.value })} /></Field>
          <Switch label="Servidor ativo" checked={v.isActive} onChange={(isActive) => set({ isActive })} />
        </>
      )}
    </ActionModal>
  );
}
