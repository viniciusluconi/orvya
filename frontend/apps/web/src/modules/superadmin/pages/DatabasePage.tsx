import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, Checkbox, Disclosure, EmptyState, Field, FormRow, Icon, PageHeader, Select, Skeleton, Textarea, TextInput, useToast, type ToastId } from '@orvya/ui';
import { Badge } from '@orvya/ui';
import { DATABASE_ENGINE_LABEL, databaseConnectionSchema, hasPlatformPermission, type DatabaseConnectionInput, type DatabaseConnectionView, type DatabaseOverview, type DatabaseTestResult, type DatabaseTransferInput } from '@orvya/shared';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { ActionModal, ErrorCard, useOperationToast, useTestAction, type OperationTracking } from '../ui';

import { AddButton } from '@/components/AddButton';
const base = '/superadmin/database';
const newConnection: DatabaseConnectionInput = { name: '', engine: 'RDS_POSTGRES', host: '', port: 5432, database: '', sslMode: 'verify-full', appUser: 'orvya_app', adminUser: 'orvya_admin', ownerUser: '' };

export default function DatabasePage() {
  const me = useMe();
  const canWrite = hasPlatformPermission(me.user.platformRole, 'platform.ops.write', me.user);
  const qc = useQueryClient(); const toast = useToast();
  const [editor, setEditor] = useState<DatabaseConnectionView | 'new' | null>(null);
  const [transfer, setTransfer] = useState<DatabaseConnectionView | null>(null);
  const [remove, setRemove] = useState<DatabaseConnectionView | null>(null);
  const [credentials, setCredentials] = useState<DatabaseConnectionView | null>(null);
  const [result, setResult] = useState<{ name: string; test: DatabaseTestResult } | null>(null);
  const q = useQuery({ queryKey: ['sa', 'database'], queryFn: ({ signal }) => api.get<DatabaseOverview>(base, undefined, { signal }), refetchInterval: 3000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'database'] });
  // O detalhe das verificações fica no modal de resultado; o desfecho do teste vem no aviso.
  const test = useTestAction<DatabaseTestResult, DatabaseConnectionView>((c) => `${base}/connections/${c.id}/test`, {
    body: () => undefined,
    outcome: (r) => (r.checks.every((x) => x.ok) ? { tone: 'success', message: 'Teste concluído. Todas as verificações passaram.' } : { tone: 'warning', message: 'Teste concluído com pendências. Revise os itens indicados.' }),
    onDone: (r, c) => { setResult({ name: c.name, test: r }); void refresh(); },
  });
  const deletion = useMutation({ mutationFn: () => api.del(`${base}/connections/${remove!.id}`), onMutate: () => toast.loading('Excluindo cadastro…'), onSuccess: (_r, _v, id) => { setRemove(null); toast.success('Cadastro removido. O banco na AWS foi preservado.', { id }); void refresh(); }, onError: (e, _v, id) => toast.error(errorMessage(e), { id }) });
  // A transferência roda em segundo plano: o aviso do envio acompanha a operação até o desfecho.
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const recover = useMutation({
    mutationFn: () => api.post(`${base}/operations/${q.data!.operation!.id}/recover`),
    onMutate: () => toast.loading('Recuperando operação interrompida…'),
    onSuccess: (_r, _v, id) => {
      if (tracking) { toast.dismiss(tracking.toastId); setTracking(null); }
      toast.success('Operação interrompida. A origem foi mantida.', { id }); void refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const d = q.data;
  const busy = !!d?.operation && !['DONE', 'FAILED'].includes(d.operation.status);
  const op = d?.operation;
  useOperationToast(tracking, op && op.id === tracking?.key ? op : undefined, {
    describe: (current) => (current.status === 'DONE' ? { tone: 'success', message: 'Troca de banco concluída.' } : current.status === 'FAILED' ? { tone: 'error', message: 'A transferência não foi concluída. A origem foi mantida; confira os detalhes nesta página.' } : { running: `${operationLabel[current.status]}…` }),
    whenLeaving: 'Transferência em andamento. Acompanhe o progresso na página Banco de dados.',
    onSettled: () => setTracking(null),
  });
  const onTransferStarted = (operationId: string | undefined, id: ToastId) => {
    setTransfer(null);
    if (operationId) { setTracking({ key: operationId, toastId: id }); toast.loading('Operação agendada. Aguardando o início…', { id }); }
    else toast.info('Operação agendada. Acompanhe o progresso nesta página.', { id });
    void refresh();
  };
  return <>
    <PageHeader title="Banco de dados" subtitle="Gerencie as conexões, confira a segurança e transfira a instalação para um banco compatível." actions={canWrite && <AddButton label="Adicionar conexão" disabled={busy} onClick={() => setEditor('new')} />} />
    {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} /> : !d ? <Skeleton count={6} /> : <div className="stack">
      <Card title="Banco em uso" action={<Badge tone="success">Em uso nesta instalação</Badge>}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Info label="Nome" value={d.current.name} /><Info label="Tipo de banco" value={DATABASE_ENGINE_LABEL[d.current.engine]} />
          <Info label="Servidor" value={`${d.current.host}:${d.current.port}`} /><Info label="Banco" value={d.current.database} />
        </div>
        <p className="mt-4 mb-0 text-sm text-muted-foreground">Este banco guarda os dados de todos os escritórios. Uma troca afeta a instalação inteira.</p>
      </Card>
      {d.operation && <Card title="Última transferência" action={<Badge tone={d.operation.status === 'FAILED' ? 'danger' : busy ? 'info' : 'success'}>{operationLabel[d.operation.status]}</Badge>}>
        <p className="m-0">{d.operation.message}</p><p className="m-0 text-sm text-muted-foreground">Destino: {d.operation.targetName} · Início: {dateTime(d.operation.startedAt)}</p>
        {canWrite && busy && <div className="mt-3"><Button variant="outline" loading={recover.isPending} onClick={() => recover.mutate()}>Recuperar operação interrompida</Button></div>}
      </Card>}
      {!d.capabilities.canTransfer && <Banner title="Migração e troca ainda não disponíveis" tone="info">{d.capabilities.reason} Você pode cadastrar e testar conexões enquanto isso.</Banner>}
      <Card title="Como funciona a troca">
        <ol className="m-0 grid gap-4 pl-5 text-sm md:grid-cols-3 md:gap-8">
          <li><strong>Cadastre o destino.</strong><br />Informe o servidor, o nome do banco e as credenciais de acesso.</li>
          <li><strong>Teste a conexão.</strong><br />Confira acesso, proteção dos dados e compatibilidade com a instalação.</li>
          <li><strong>Transfira com segurança.</strong><br />Copie para um destino vazio ou valide uma cópia existente. A aplicação pausa durante a troca.</li>
        </ol>
        <p className="mt-4 mb-0 text-sm text-muted-foreground">Compatíveis: RDS PostgreSQL, Aurora PostgreSQL e PostgreSQL com a mesma estrutura e regras de segurança. MySQL, MariaDB, SQL Server e Oracle exigem adaptações e não podem ser ativados nesta instalação.</p>
      </Card>
      <section aria-labelledby="database-connections-title" className="stack-sm">
        <h2 id="database-connections-title" className="m-0 text-lg font-semibold">Conexões cadastradas</h2>
        {!d.connections.length ? <EmptyState title="Nenhuma conexão cadastrada" description="Cadastre o banco que deseja testar ou usar como destino. O banco em uso continua funcionando." /> : d.connections.map(c => <Card key={c.id} title={c.name} action={<Badge tone={c.active ? 'success' : 'info'}>{c.active ? 'Em uso' : 'Disponível para teste'}</Badge>}>
          <p className="mt-0 text-sm text-muted-foreground break-words">{DATABASE_ENGINE_LABEL[c.engine]} · {c.host}:{c.port} · {c.database}</p>
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <Info label="Acesso da aplicação" value={c.hasAppPassword ? 'Senha cadastrada' : 'Senha não cadastrada'} />
            <Info label="Acesso administrativo" value={c.hasAdminPassword ? 'Senha cadastrada' : 'Senha não cadastrada'} />
            <Info label="Último teste" value={c.lastTest ? `${c.lastTest.checks.every(x => x.ok) ? 'Verificações concluídas' : 'Precisa de atenção'} · ${dateTime(c.lastTest.testedAt)}` : 'Ainda não testada'} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {c.lastTest && <Button variant="outline" onClick={() => setResult({ name: c.name, test: c.lastTest! })}>Ver resultado do teste</Button>}
            {canWrite && <>
              <Button variant="outline" disabled={busy || test.pending} loading={test.pending && test.variables?.id === c.id} onClick={() => test.run(c)}>Testar conexão</Button>
              <Button variant="outline" disabled={busy} onClick={() => setEditor(c)}>Editar conexão e credenciais</Button>
              <Button disabled={busy || !d.capabilities.canTransfer} onClick={() => setTransfer(c)}>{c.active ? 'Aplicar conexão salva' : 'Migrar ou usar este banco'}</Button>
              {!c.active && <Button variant="ghost" disabled={busy} onClick={() => setCredentials(c)}>Remover credenciais</Button>}
              {!c.active && <Button variant="ghost" disabled={busy} onClick={() => setRemove(c)}>Excluir cadastro</Button>}
            </>}
          </div>
        </Card>)}
      </section>
      <p className="m-0 text-sm text-muted-foreground">As senhas ficam criptografadas e não são exibidas. Alterações e testes são registrados na auditoria. Excluir um cadastro ou suas credenciais não exclui o banco nem altera senhas na AWS.</p>
    </div>}
    {editor && <ConnectionEditor connection={editor === 'new' ? null : editor} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void refresh(); }} />}
    {transfer && d && <TransferDialog connection={transfer} canCopy={d.capabilities.canCopy} onClose={() => setTransfer(null)} onStarted={onTransferStarted} />}
    {credentials && <CredentialsDialog connection={credentials} onClose={() => setCredentials(null)} onSaved={() => { setCredentials(null); void refresh(); }} />}
    <ActionModal open={!!remove} onClose={() => setRemove(null)} title="Excluir cadastro da conexão?" risk="danger" confirmLabel="Excluir cadastro" loading={deletion.isPending} onConfirm={() => deletion.mutate()}>
      <p>O cadastro de <strong>{remove?.name}</strong> será removido desta instalação. A instância e os dados na AWS serão preservados.</p>
    </ActionModal>
    {result && <ActionModal open onClose={() => setResult(null)} title={`Teste de conexão: ${result.name}`} confirmLabel="Concluir" onConfirm={() => setResult(null)}>
      <p className="m-0">{result.test.ready ? 'Conexão e estrutura verificadas. Os dados ainda serão comparados antes de uma troca.' : result.test.empty && result.test.checks.every(c => c.ok) ? 'Conexão verificada. O banco está vazio e pode receber uma cópia dos dados.' : 'Revise os itens abaixo antes de continuar.'}</p>
      <ul className="m-0 space-y-3 pl-0 list-none">{result.test.checks.map((check, i) => <li key={`${check.key}-${i}`} className="flex items-start gap-2"><Icon name={check.ok ? 'check_circle' : 'error'} aria-label={check.ok ? 'Verificado' : 'Precisa de atenção'} className={check.ok ? 'text-[var(--color-emerald-600)]' : 'text-destructive'} /><div><strong>{check.label}</strong><p className="m-0 text-sm text-muted-foreground">{check.message}</p></div></li>)}</ul>
    </ActionModal>}
  </>;
}

const operationLabel = { QUEUED: 'Operação agendada', DRAINING: 'Preparando a manutenção', COPYING: 'Copiando os dados', VALIDATING: 'Conferindo a cópia', SWITCHING: 'Ativando a nova conexão', DONE: 'Troca concluída', FAILED: 'Operação não concluída' };
function Info({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><span className="block text-xs text-muted-foreground">{label}</span><span className="block break-words">{value}</span></div>; }

function ConnectionEditor({ connection, onClose, onSaved }: { connection: DatabaseConnectionView | null; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<DatabaseConnectionInput>(() => connection ? { name: connection.name, engine: connection.engine, host: connection.host, port: connection.port, database: connection.database, sslMode: connection.sslMode, appUser: connection.appUser, adminUser: connection.adminUser, ownerUser: connection.ownerUser || '' } : { ...newConnection });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const toast = useToast();
  const m = useMutation({
    mutationFn: (value: DatabaseConnectionInput) => connection ? api.patch(`${base}/connections/${connection.id}`, value) : api.post(`${base}/connections`, value),
    onMutate: () => toast.loading('Salvando conexão…'),
    onSuccess: (_r, _v, id) => { toast.success('Conexão salva. Teste o acesso antes de continuar.', { id }); onSaved(); },
    onError: (e, _v, id) => { if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors); toast.error(errorMessage(e), { id }); },
  });
  const set = <K extends keyof DatabaseConnectionInput>(key: K, value: DatabaseConnectionInput[K]) => setV(old => ({ ...old, [key]: value }));
  const field = (key: keyof DatabaseConnectionInput, label: string, hint?: string, type = 'text') => <Field label={label} hint={hint} htmlFor={`db-${key}`} error={errors[key]}><TextInput id={`db-${key}`} type={type} value={String(v[key] ?? '')} disabled={connection?.active && ['host', 'port', 'database'].includes(key)} autoComplete={type === 'password' ? 'new-password' : 'off'} onChange={e => set(key, e.target.value as never)} /></Field>;
  const submit = () => {
    const parsed = databaseConnectionSchema.safeParse(v);
    if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map(i => [i.path.join('.'), i.message]))); return; }
    setErrors({}); m.mutate(parsed.data);
  };
  return <ActionModal open title={connection ? `Editar conexão: ${connection.name}` : 'Adicionar conexão de banco de dados'} onClose={onClose} confirmLabel="Salvar conexão" loading={m.isPending} onConfirm={submit} width={760}>
    {connection?.active && <Banner tone="info">As alterações ficam no cadastro. A conexão em uso mantém suas credenciais até uma nova ativação.</Banner>}
    <FormRow cols={2}>
      {field('name', 'Nome para identificar a conexão', 'Ex.: Produção — São Paulo')}
      <Field label="Tipo de banco" htmlFor="db-engine"><Select id="db-engine" value={v.engine} options={Object.entries(DATABASE_ENGINE_LABEL).map(([value, label]) => ({ value, label }))} onChange={e => set('engine', e.target.value as DatabaseConnectionInput['engine'])} /></Field>
      {field('host', 'Endereço do servidor', 'Copie o endpoint de escrita exibido no console do RDS.')}
      {field('database', 'Nome do banco', 'O banco já deve existir no servidor informado.')}
    </FormRow>
    <fieldset className="m-0 space-y-3 rounded-lg border border-border p-4"><legend className="px-1 font-semibold">Credenciais de acesso</legend>
      <p className="m-0 text-sm text-muted-foreground">Use acessos separados para proteger os dados de cada escritório. {connection ? 'Deixe a senha em branco para manter a atual. Ao mudar servidor, banco ou usuário, informe a senha novamente.' : 'Você pode salvar o cadastro e preencher as senhas depois.'}</p>
      <FormRow cols={2}>{field('appUser', 'Usuário da aplicação')}{field('appPassword', 'Senha da aplicação', connection?.hasAppPassword ? 'Senha já cadastrada.' : 'Necessária para testar e usar esta conexão.', 'password')}{field('adminUser', 'Usuário administrativo')}{field('adminPassword', 'Senha administrativa', connection?.hasAdminPassword ? 'Senha já cadastrada.' : 'Necessária para testar e usar esta conexão.', 'password')}</FormRow>
    </fieldset>
    <Disclosure keepMounted title="Configurações de segurança e manutenção"><div className="stack-sm rounded-lg border border-border p-4">
      <FormRow cols={2}>{field('port', 'Porta do banco')}<Field label="Proteção da conexão" htmlFor="db-ssl" error={errors.sslMode}><Select id="db-ssl" value={v.sslMode} onChange={e => set('sslMode', e.target.value as DatabaseConnectionInput['sslMode'])} options={[{ value: 'verify-full', label: 'TLS com verificação de certificado (recomendado)' }, { value: 'require', label: 'TLS obrigatório' }, ...(v.engine === 'POSTGRES' ? [{ value: 'disable', label: 'Sem TLS (apenas rede local controlada)' }] : [])]} /></Field></FormRow>
      <Field label="Certificado de segurança (arquivo PEM)" htmlFor="db-ca" error={errors.caCertificate} hint={connection?.hasCaCertificate ? 'Um certificado já está cadastrado. Deixe sem alteração para mantê-lo.' : 'Use o pacote de certificados oficial do RDS quando a autoridade não estiver no servidor da aplicação.'}><Textarea id="db-ca" rows={4} value={v.caCertificate ?? ''} onChange={e => set('caCertificate', e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" /></Field>
      <p className="m-0 text-sm text-muted-foreground">O acesso de manutenção é opcional e permite restaurar os dados em um destino vazio. Esse usuário precisa criar a estrutura e conceder acesso aos usuários da aplicação e administrativo, que já devem existir no destino.</p>
      <FormRow cols={2}>{field('ownerUser', 'Usuário de manutenção (opcional)')}{field('ownerPassword', 'Senha de manutenção', connection?.hasOwnerPassword ? 'Senha já cadastrada.' : undefined, 'password')}</FormRow>
    </div></Disclosure>
  </ActionModal>;
}

function TransferDialog({ connection: c, canCopy, onClose, onStarted }: { connection: DatabaseConnectionView; canCopy: boolean; onClose: () => void; onStarted: (operationId: string | undefined, toastId: ToastId) => void }) {
  const [mode, setMode] = useState<DatabaseTransferInput['mode']>(canCopy && !c.active ? 'COPY_AND_SWITCH' : 'SWITCH');
  const [confirmName, setConfirmName] = useState(''); const [backup, setBackup] = useState(false);
  const toast = useToast();
  // O agendamento não conclui a troca: a página acompanha a operação no mesmo aviso.
  const m = useMutation({
    mutationFn: () => api.post<{ id?: string } | null>(`${base}/connections/${c.id}/transfer`, { mode, confirmName, backupConfirmed: backup }),
    onMutate: () => toast.loading('Agendando transferência…'),
    onSuccess: (r, _v, id) => onStarted(r?.id, id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return <ActionModal open title={`Transferir instalação para ${c.name}?`} onClose={onClose} risk="warning" confirmLabel="Iniciar transferência" disabled={!backup || confirmName !== c.name || (mode === 'COPY_AND_SWITCH' && !c.hasOwnerPassword)} loading={m.isPending} onConfirm={() => m.mutate()} width={660}>
    <Banner tone="warning">A instalação inteira ficará temporariamente indisponível. A origem será preservada. A nova conexão só será liberada após a comparação dos dados e a reconexão dos serviços. As outras pessoas precisarão entrar novamente após a mudança de banco.</Banner>
    <Field label="Como preparar o destino?" htmlFor="db-transfer-mode"><Select id="db-transfer-mode" value={mode} onChange={e => setMode(e.target.value as DatabaseTransferInput['mode'])} options={[{ value: 'COPY_AND_SWITCH', label: 'Copiar os dados atuais e ativar (destino vazio)', disabled: !canCopy || c.active }, { value: 'SWITCH', label: c.active ? 'Validar e aplicar as credenciais cadastradas' : 'Validar e ativar uma cópia já preparada' }]} /></Field>
    {!canCopy && <p className="m-0 text-sm text-muted-foreground">A cópia automática requer ferramentas PostgreSQL e a credencial de manutenção da origem. Uma cópia já preparada pode ser validada e ativada.</p>}
    {mode === 'COPY_AND_SWITCH' && !c.hasOwnerPassword && <Banner tone="warning">Cadastre o usuário e a senha de manutenção do destino antes de continuar.</Banner>}
    <Checkbox label="Tenho um backup recente e posso interromper o uso da instalação durante a transferência." checked={backup} onCheckedChange={v => setBackup(v === true)} />
    <Field label={`Digite ${c.name} para confirmar o destino`} htmlFor="db-confirm-name"><TextInput id="db-confirm-name" autoComplete="off" value={confirmName} onChange={e => setConfirmName(e.target.value)} /></Field>
  </ActionModal>;
}

function CredentialsDialog({ connection: c, onClose, onSaved }: { connection: DatabaseConnectionView; onClose: () => void; onSaved: () => void }) {
  const [roles, setRoles] = useState<('app' | 'admin' | 'owner')[]>([]); const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.del(`${base}/connections/${c.id}/credentials`, { credentials: roles }),
    onMutate: () => toast.loading('Removendo credenciais…'),
    onSuccess: (_r, _v, id) => { toast.success('Credenciais removidas do cadastro.', { id }); onSaved(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return <ActionModal open title={`Remover credenciais de ${c.name}?`} onClose={onClose} risk="danger" confirmLabel="Remover credenciais selecionadas" disabled={!roles.length} loading={m.isPending} onConfirm={() => m.mutate()}>
    <p className="m-0">Escolha quais senhas remover do cadastro. A conta e a senha no servidor do banco não serão alteradas.</p>
    {([{ role: 'app', label: 'Senha da aplicação', saved: c.hasAppPassword }, { role: 'admin', label: 'Senha administrativa', saved: c.hasAdminPassword }, { role: 'owner', label: 'Senha de manutenção', saved: c.hasOwnerPassword }] as const).filter(r => r.saved).map(r => <Checkbox key={r.role} label={r.label} checked={roles.includes(r.role)} onCheckedChange={checked => setRoles(v => checked ? [...v, r.role] : v.filter(x => x !== r.role))} />)}
    {!c.hasAppPassword && !c.hasAdminPassword && !c.hasOwnerPassword && <p>Nenhuma senha cadastrada.</p>}
  </ActionModal>;
}
