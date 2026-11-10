import { BulkTable as Table } from '@/components/BulkTable';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, EmptyState, Field, FileDrop, FormRow, IconButton, Modal, Select, TextInput, useConfirm, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { UFS } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';

import { AddButton } from '@/components/AddButton';
interface Cert {
  id: string;
  label: string;
  oabUf: string | null;
  oabNumber: string | null;
  expiresAt: string | null;
  createdAt: string;
}

/** Admin › Certificado Digital (A1 .pfx/.p12 armazenado cifrado; senha nunca retornada). */
export default function CertificatesTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['office', 'certificates'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Cert[]>('/office/certificates', undefined, { signal }) });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/office/certificates/${id}`),
    onMutate: () => toast.loading('Excluindo certificado…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('O certificado foi excluído.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['office', 'certificates'] });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });
  const rows = q.data ?? [];
  const add = (
    <Button icon={<Icon name="add" size={16} />} onClick={() => setOpen(true)}>
      Adicionar certificado
    </Button>
  );
  return (
    <>
      {!q.isLoading && !q.isError && rows.length === 0 ? (
        <EmptyState
          illustration="documents"
          title="Nenhum certificado digital cadastrado"
          description="Cadastre o certificado digital A1 (.pfx ou .p12) do advogado para integrações com tribunais. O arquivo e a senha são armazenados de forma criptografada."
          action={add}
        />
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'flex-end' }}><AddButton label="Adicionar certificado" onClick={() => setOpen(true)} /></div>
          <Table<Cert>
            onBulkComplete={() => qc.invalidateQueries({ queryKey: ['office', 'certificates'] })}
            bulkActions={[{ label: 'Excluir certificados', danger: true, confirmation: 'Os certificados selecionados deixarão de estar disponíveis para assinatura.', run: row => api.del(`/office/certificates/${row.id}`) }]}
            caption="Certificados digitais"
            rows={rows}
            loading={q.isLoading || q.isPlaceholderData} error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
            rowKey={(r) => r.id}
            columns={[
              { key: 'label', header: 'Nome/Identificador', render: (r) => <span className="row"><Icon name="shield" size={16} /> {r.label}<span className="muted">Armazenado — não verificado</span></span> },
              { key: 'oab', header: 'OAB', width: COLUMN_WIDTH.code, render: (r) => (r.oabNumber ? `${r.oabNumber}${r.oabUf ? `/${r.oabUf}` : ''}` : '—') },
              { key: 'exp', header: 'Validade', width: COLUMN_WIDTH.date, render: (r) => (r.expiresAt ? date(r.expiresAt) : <span className="muted">Não informada</span>) },
              { key: 'created', header: 'Adicionado em', width: COLUMN_WIDTH.date, render: (r) => date(r.createdAt) },
            ]}
            actions={(r) => (
              <IconButton
                label="Excluir certificado"
                variant="ghost"
                onClick={async () => {
                  if (await confirm({ title: 'Excluir certificado', message: `Confirma a exclusão do certificado ${r.label}?`, confirmLabel: 'Excluir', danger: true })) del.mutate(r.id);
                }} size="icon-sm"
              >
                <Icon name="delete" size={16} />
              </IconButton>
            )}
          />
        </>
      )}
      {open && <CertModal onClose={() => setOpen(false)} />}
    </>
  );
}

function CertModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [label, setLabel] = useState('');
  const [password, setPassword] = useState('');
  const [oabUf, setOabUf] = useState('');
  const [oabNumber, setOabNumber] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      if (files[0]) fd.append('file', files[0]);
      fd.append('label', label);
      fd.append('password', password);
      if (oabUf) fd.append('oabUf', oabUf);
      if (oabNumber) fd.append('oabNumber', oabNumber);
      return api.upload('/office/certificates', fd);
    },
    onMutate: () => toast.loading('Enviando certificado…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Certificado armazenado. O arquivo e a senha ainda não foram verificados.', { id });
      qc.invalidateQueries({ queryKey: ['office', 'certificates'] });
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  /** Validação local antes do envio: o aviso "processando" só aparece para dados completos. */
  const submit = () => {
    if (save.isPending) return;
    const issues: Record<string, string> = {};
    if (!files[0]) issues.file = 'Selecione um certificado .pfx ou .p12 de até 1 MB.';
    if (!label.trim()) issues.label = 'Informe o nome do certificado.';
    if (!password) issues.password = 'Informe a senha do certificado.';
    setErrors(issues);
    if (Object.keys(issues).length) return void toast.error('Revise os campos indicados');
    save.mutate();
  };
  const editor = useEditorGuard({ files, label, password, oabUf, oabNumber }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title="Adicionar certificado"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button variant="default" loading={save.isPending} type="submit" form="certificate-form">
            Salvar
          </Button>
        </>
      }
    >
      <form id="certificate-form" className="stack-sm" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <Field label="Arquivo do certificado" required error={errors.file}>
          <FileDrop files={files} onChange={(f) => setFiles(f.slice(-1))} multiple={false} accept=".pfx,.p12" maxSize={1024 * 1024} buttonLabel="Enviar certificado" label="Arraste o arquivo .pfx ou .p12 aqui ou clique para carregar" />
        </Field>
        <Field label="Nome/Identificador" required htmlFor="ce-label" error={errors.label}>
          <TextInput id="ce-label" value={label} onChange={(e) => setLabel(e.target.value)} invalid={!!errors.label} placeholder="Ex.: Certificado Dra. Ana Lima" />
        </Field>
        <Field label="Senha do certificado" required htmlFor="ce-pass" error={errors.password}>
          <TextInput id="ce-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!errors.password} />
        </Field>
        <FormRow>
          <Field label="UF da OAB" htmlFor="ce-uf" error={errors.oabUf}>
            <Select id="ce-uf" value={oabUf} onChange={(e) => setOabUf(e.target.value)} options={UFS.map((u) => ({ value: u, label: u }))} placeholder="Selecione" />
          </Field>
          <Field label="Número da OAB" htmlFor="ce-oab">
            <TextInput id="ce-oab" value={oabNumber} onChange={(e) => setOabNumber(e.target.value)} />
          </Field>
        </FormRow>
      </form>
    </Modal>
  );
}
