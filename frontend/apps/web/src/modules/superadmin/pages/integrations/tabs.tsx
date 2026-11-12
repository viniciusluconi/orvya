import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, DescriptionList, Disclosure, Field, MaskedInput, TextInput, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { bytes, dateTime } from '@/lib/format';
import { ActionModal, StatusBadge, useSaPerms } from '../../ui';
import { AsaasModal, GoogleModal, SmsModal, SmtpModal, StorageModal, TenantsAccountsModal } from './modals';
import { COPY_STATUS_LABEL, copyActive, IntegrationCard, Seal, testSeal, type IntegrationTest, type Integrations, type StorageView } from './shared';

type Row = [ReactNode, ReactNode];
const code = (value: string | null | undefined) => (value ? <code className="break-all">{value}</code> : '—');
const lastTestLabel = (last: { ok: boolean; at: string; error?: string } | null) => (last ? `${last.ok ? 'Aprovado' : last.error ?? 'Falhou'} — ${dateTime(last.at)}` : '—');

/** Remoção de uma integração: um aviso do início ao fim e atualização do cartão. */
function useRemoval(path: string, loading: string, success: string, onDone: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del(path),
    onMutate: () => toast.loading(loading),
    onSuccess: (_r, _v, id) => {
      toast.success(success, { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      onDone();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
}

export function AsaasTab({ a, test }: { a: Integrations['asaas']; test: IntegrationTest }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [modal, setModal] = useState<'edit' | 'remove' | null>(null);
  const webhook = useMutation({
    mutationFn: () => api.post('/superadmin/integrations/asaas/webhook'),
    onMutate: () => toast.loading('Configurando notificações de pagamento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Notificações de pagamento configuradas.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useRemoval('/superadmin/integrations/asaas', 'Removendo chave Asaas…', 'Chave removida. Novas emissões dependem da reconexão.', () => setModal(null));
  const sim = a.mode === 'SIMULATED';
  const failing = test.result?.ok === false || !!test.error;
  return (
    <>
      <IntegrationCard
        title="Asaas (plataforma)"
        seal={<Seal state={sim ? 'sim' : a.mode === 'DISCONNECTED' ? 'off' : a.status === 'INCOMPLETE' || a.status === 'FAILED' || a.failed24h > 0 || failing ? 'error' : 'verified'} label={sim ? 'Ambiente de testes' : a.mode === 'DISCONNECTED' ? 'Cobrança desconectada' : a.status === 'INCOMPLETE' ? 'Configuração incompleta' : a.status === 'FAILED' || failing ? 'Com falha' : a.failed24h > 0 ? 'Precisa de atenção' : 'Conectado'} />}
        actions={
          <>
            {perms.canBilling && a.source !== 'env' && <Button size="sm" onClick={() => setModal('edit')}>Configurar</Button>}
            {!sim && a.mode !== 'DISCONNECTED' && <Button size="sm" variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar conexão</Button>}
            {!sim && a.mode !== 'DISCONNECTED' && perms.canBilling && (
              <Button size="sm" variant="outline" loading={webhook.isPending} onClick={() => webhook.mutate()}>
                {a.status === 'INCOMPLETE' ? 'Concluir configuração' : 'Atualizar notificações'}
              </Button>
            )}
            {!sim && perms.canBilling && a.source === 'db' && <Button size="sm" variant="link" onClick={() => setModal('remove')}>Remover chave</Button>}
            {perms.canBillingRead && <Link to="/superadmin/billing/webhooks">Ver notificações recebidas</Link>}
          </>
        }
      >
        {a.mode === 'DISCONNECTED' && <Banner tone="warning" title="Cobrança não configurada">Novas emissões estão indisponíveis. Reconecte a integração. O histórico financeiro e os vínculos anteriores estão preservados.</Banner>}
        {a.status === 'INCOMPLETE' && <Banner tone="warning" title="Notificações de pagamento pendentes">{a.webhookError ?? 'A chave está válida, mas falta concluir as notificações automáticas.'}</Banner>}
        <p className="m-0">Cobrança da assinatura Orvya dos escritórios. Os recebimentos dos clientes de cada escritório ficam em Contas dos escritórios.</p>
        {sim && <Banner tone="warning" title="Cobranças em modo de testes">Configure uma chave para emitir cobranças reais. Neste modo, os pagamentos são fictícios.</Banner>}
        <DescriptionList items={[
          ['Ambiente', sim ? 'Testes com pagamentos fictícios' : a.mode === 'DISCONNECTED' ? 'Desconectado' : a.mode === 'SANDBOX' ? 'Testes do Asaas' : 'Produção'],
          ['Chave', a.source === 'env' ? 'Definida no arquivo de configuração do servidor' : a.keyMasked ?? '—'],
        ]} />
        <Disclosure title="Detalhes da conexão e das notificações">
          <DescriptionList items={[
            ['Endereço do provedor', a.baseUrl ?? '—'],
            ['Endereço das notificações', code(a.webhookUrl)],
            ['Código das notificações', a.webhookId ?? '—'],
            ['Token das notificações', a.tokenConfigured ? 'Configurado' : 'Não configurado'],
            ['Última notificação', a.lastEventAt ? dateTime(a.lastEventAt) : '—'],
            ['Notificações com falha (24h)', <span className={a.failed24h ? 'text-destructive' : undefined}>{a.failed24h}</span>],
          ]} />
        </Disclosure>
      </IntegrationCard>
      {modal === 'edit' && <AsaasModal current={a} onClose={() => setModal(null)} />}
      <ActionModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover chave Asaas da plataforma?" risk="danger" confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Novas emissões ficam indisponíveis até a reconexão. Assinaturas, cobranças anteriores e notificações já configuradas são preservadas.</p>
      </ActionModal>
    </>
  );
}

export function AccountsTab({ d }: { d: Integrations }) {
  const [provider, setProvider] = useState<'ASAAS' | 'EFI' | null>(null);
  const asaas = d.asaasTenants;
  const efi = d.efiTenants;
  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <IntegrationCard title="Asaas (escritórios)" seal={<Seal state={asaas.accounts ? (asaas.withError ? 'error' : 'ok') : 'off'} />} actions={<Button size="sm" variant="outline" onClick={() => setProvider('ASAAS')}>Ver lista</Button>}>
          <DescriptionList items={[
            ['Contas credenciadas', asaas.accounts],
            ['Com erro nas notificações', asaas.withError],
            ['Última notificação', asaas.lastEventAt ? dateTime(asaas.lastEventAt) : '—'],
          ]} />
        </IntegrationCard>
        {efi && (
          <IntegrationCard title="Efí Bank (escritórios)" seal={<Seal state={efi.accounts ? (efi.withError ? 'error' : 'ok') : 'off'} />} actions={<Button size="sm" variant="outline" onClick={() => setProvider('EFI')}>Ver lista</Button>}>
            <DescriptionList items={[
              ['Contas credenciadas', efi.accounts],
              ['Com erro na integração', efi.withError],
              ['Última notificação', efi.lastEventAt ? dateTime(efi.lastEventAt) : '—'],
              ['Com certificado (saldo e extrato)', efi.certificates ?? 0],
              ['Certificado vencendo em 30 dias', efi.certificatesExpiring ? <Badge tone="warning">{efi.certificatesExpiring} precisam de renovação</Badge> : 'Nenhum'],
            ]} />
            <p className="muted m-0">Boleto, carnê e link de pagamento e, com certificado, saldo e extrato por PIX. Cada cobrança informa ao banco o endereço de notificação.</p>
          </IntegrationCard>
        )}
      </div>
      {provider && <TenantsAccountsModal provider={provider} onClose={() => setProvider(null)} />}
    </>
  );
}

export function EmailTab({ smtp, test, defaultRecipient }: { smtp: Integrations['smtp']; test: IntegrationTest; defaultRecipient: string }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'test' | null>(null);
  const [to, setTo] = useState(defaultRecipient);
  return (
    <>
      <IntegrationCard
        title="E-mail (SMTP)"
        seal={<Seal state={!smtp.configured ? 'off' : testSeal(test)} />}
        actions={
          <>
            {perms.canWrite && smtp.source !== 'env' && <Button size="sm" onClick={() => setModal('edit')}>Configurar</Button>}
            {perms.canWrite && smtp.configured && <Button size="sm" variant="outline" onClick={() => setModal('test')}>Enviar teste</Button>}
          </>
        }
      >
        {smtp.source === 'env' && <p className="muted m-0">Definido no arquivo de configuração do servidor.</p>}
        {!smtp.configured && <Banner tone="warning">Sem esta configuração não será possível enviar convites e redefinições de senha.</Banner>}
        <DescriptionList items={[
          ['Remetente', smtp.fromEmail ? `${smtp.fromName ?? ''} <${smtp.fromEmail}>` : '—'],
          ['Servidor de envio', smtp.host ? `${smtp.host}:${smtp.port ?? ''}` : '—'],
          ['Segurança', smtp.security ?? '—'],
          ['Usuário', smtp.user ?? '—'],
        ]} />
      </IntegrationCard>
      {modal === 'edit' && <SmtpModal current={smtp} onClose={() => setModal(null)} />}
      <ActionModal open={modal === 'test'} onClose={() => setModal(null)} title="Enviar e-mail de teste" risk="info" confirmLabel="Enviar" loading={test.pending} onConfirm={() => test.run({ to }, { onSuccess: (r) => { if (r.ok) setModal(null); } })} disabled={!to}>
        <Field label="Destinatário" required htmlFor="smtp-to">
          <TextInput id="smtp-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </ActionModal>
    </>
  );
}

export function StorageTab({ storage, test, onCopy, copying }: { storage: StorageView; test: IntegrationTest; onCopy: () => void; copying: boolean }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'remove' | null>(null);
  const remove = useRemoval('/superadmin/integrations/storage', 'Voltando ao MinIO da instalação…', 'Armazenamento de volta ao MinIO da instalação.', () => setModal(null));
  const canEdit = perms.canWrite && perms.canOperations;
  const external = storage.source === 'db';
  const copy = storage.copy;
  return (
    <>
      <IntegrationCard
        title="Armazenamento de arquivos"
        seal={<Seal state={testSeal(test)} />}
        actions={
          <>
            {canEdit && <Button size="sm" onClick={() => setModal('edit')}>{external ? 'Alterar Amazon S3' : 'Conectar Amazon S3'}</Button>}
            {perms.canWrite && <Button size="sm" variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar</Button>}
            {canEdit && external && <Button size="sm" variant="outline" loading={copying} disabled={copyActive(copy)} onClick={onCopy}>Copiar arquivos do MinIO</Button>}
            {canEdit && external && <Button size="sm" variant="link" onClick={() => setModal('remove')}>Voltar ao MinIO</Button>}
          </>
        }
      >
        <DescriptionList items={[
          ['Onde os arquivos ficam', storage.provider === 'S3' ? 'Amazon S3' : 'Servidor da instalação (MinIO)'],
          ['Uso total', bytes(Number(storage.usedBytes))],
          ...(copy ? [['Cópia do MinIO', <><StatusBadge status={copy.status} kind="generic" label={COPY_STATUS_LABEL[copy.status]} /> {copy.copied} copiados, {copy.skipped} já existentes{copy.failed ? <span className="text-destructive">, {copy.failed} com falha</span> : null}{copy.finishedAt ? ` (${dateTime(copy.finishedAt)})` : null}</>] as Row] : []),
        ]} />
        <Disclosure title="Detalhes do armazenamento">
          <div className="stack-sm">
            <DescriptionList items={[
              ['Endereço do serviço', storage.endpoint ?? `Amazon S3 (${storage.region})`],
              ['Região', storage.region],
              ['Bucket', storage.bucket],
              ...(external ? [['Access Key ID', code(storage.accessKeyId)], ['Secret Access Key', storage.secretMasked ?? '—']] as Row[] : []),
            ]} />
            {!!copy?.errors?.length && <pre className="m-0 whitespace-pre-wrap text-sm text-muted-foreground">{copy.errors.slice(0, 5).join('\n')}</pre>}
          </div>
        </Disclosure>
      </IntegrationCard>
      {modal === 'edit' && <StorageModal current={storage} onClose={() => setModal(null)} />}
      <ActionModal open={modal === 'remove'} onClose={() => setModal(null)} title="Voltar ao MinIO da instalação?" risk="danger" confirmLabel="Voltar ao MinIO" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Novos arquivos voltam a ser gravados no MinIO. Os arquivos enviados enquanto o Amazon S3 estava conectado continuam só no bucket {storage.bucket} e deixam de abrir até serem copiados de volta.</p>
      </ActionModal>
    </>
  );
}

export function AgentTab({ agent, test }: { agent: Integrations['opsAgent']; test: IntegrationTest }) {
  return (
    <IntegrationCard
      title="Monitoramento do servidor"
      seal={<Seal state={!agent.configured ? 'off' : testSeal(test)} />}
      actions={<Button size="sm" variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar</Button>}
    >
      <DescriptionList items={[
        ['Endereço', agent.url],
        ['Chave de autenticação', agent.configured ? 'Configurada' : 'Não configurada'],
      ]} />
      {test.result?.ok && !!test.result.info && (
        <Disclosure title="Resposta do teste (detalhes técnicos)">
          <pre className="m-0 whitespace-pre-wrap text-sm">{JSON.stringify(test.result.info, null, 2)}</pre>
        </Disclosure>
      )}
    </IntegrationCard>
  );
}

export function GoogleTab({ google, test }: { google: Integrations['google']; test: IntegrationTest }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'remove' | null>(null);
  const remove = useRemoval('/superadmin/integrations/google', 'Removendo Login com Google…', 'Login com Google desativado e credenciais removidas.', () => setModal(null));
  const seal = google.active ? testSeal(test, google.lastTest ? (google.lastTest.ok ? 'verified' : 'error') : 'ok') : 'off';
  return (
    <>
      <IntegrationCard
        title="Login com Google"
        seal={<Seal label={!google.active && google.clientId ? 'Desativado' : undefined} state={seal} />}
        actions={
          <>
            {perms.canWrite && google.source !== 'env' && <Button size="sm" onClick={() => setModal('edit')}>Configurar</Button>}
            {google.clientId && <Button size="sm" variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar credenciais</Button>}
            {perms.canWrite && google.source === 'db' && <Button size="sm" variant="link" onClick={() => setModal('remove')}>Remover</Button>}
          </>
        }
      >
        {google.source === 'env' && <p className="muted m-0">Definido no arquivo de configuração do servidor.</p>}
        <DescriptionList items={[
          ['Situação', google.active ? 'Ativo na tela de login' : google.clientId ? 'Desativado' : 'Não configurado'],
          ['Último teste', lastTestLabel(google.lastTest)],
        ]} />
        <Disclosure title="Dados técnicos da configuração no Google">
          <DescriptionList items={[
            ['Client ID', code(google.clientId)],
            ['Client Secret', google.secretMasked ?? '—'],
            ['URI de redirecionamento', code(google.redirectUri)],
            ['Origem JavaScript', code(google.javascriptOrigin)],
            ['Escopos', google.scopes.join(', ')],
          ]} />
        </Disclosure>
      </IntegrationCard>
      {modal === 'edit' && <GoogleModal current={google} onClose={() => setModal(null)} />}
      <ActionModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover Login com Google?" risk="danger" confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">O botão "Entrar com Google" deixa de aparecer. As contas Google já conectadas continuam registradas e voltam a funcionar se as credenciais forem configuradas de novo.</p>
      </ActionModal>
    </>
  );
}


const money = (value: number | null | undefined) => (value == null ? null : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

/** SMS+: códigos por SMS do cadastro, do acesso e da recuperação de senha. */
export function SmsTab({ sms, test, defaultPhone }: { sms: Integrations['sms']; test: IntegrationTest; defaultPhone: string }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'remove' | 'test' | null>(null);
  const [phone, setPhone] = useState(defaultPhone);
  const remove = useRemoval('/superadmin/integrations/sms', 'Removendo o SMS+…', 'SMS+ desligado e tokens removidos.', () => setModal(null));
  const seal = sms.active ? testSeal(test, sms.lastTest ? (sms.lastTest.ok ? 'verified' : 'error') : 'ok') : 'off';
  const last = sms.lastTest;
  return (
    <>
      <IntegrationCard
        title="SMS+"
        seal={<Seal label={!sms.active && sms.configured ? 'Desligado' : undefined} state={seal} />}
        actions={
          <>
            {perms.canWrite && <Button size="sm" onClick={() => setModal('edit')}>Configurar</Button>}
            {sms.configured && perms.canWrite && <Button size="sm" variant="outline" loading={test.pending} onClick={() => test.run({})}>Testar conexão</Button>}
            {sms.configured && perms.canWrite && <Button size="sm" variant="outline" onClick={() => setModal('test')}>Enviar SMS de teste</Button>}
            {perms.canWrite && sms.configured && <Button size="sm" variant="link" onClick={() => setModal('remove')}>Remover</Button>}
          </>
        }
      >
        {sms.active && <Banner tone="info">Ligado: o cadastro é confirmado pelo código do SMS, quem ainda não confirmou o celular precisa confirmar no próximo acesso (inclusive convidados) e a recuperação de senha oferece o código por SMS. Superadministradores e o Portal do Cliente não são bloqueados.</Banner>}
        <DescriptionList items={[
          ['Situação', sms.active ? 'Ligado' : sms.configured ? 'Desligado' : 'Não configurado'],
          ['Ambiente', sms.environment === 'SANDBOX' ? 'Homologação (token sbx_)' : sms.environment === 'PRODUCTION' ? 'Produção' : '—'],
          ['Saldo no último teste', last?.ok && last.balance != null ? `${money(last.balance)}${last.smsAvailable != null ? ` (≈ ${last.smsAvailable} SMS)` : ''}` : '—'],
          ['Último teste', lastTestLabel(last)],
          ['Último retorno do webhook', sms.lastWebhookAt ? dateTime(sms.lastWebhookAt) : '—'],
        ]} />
        <Disclosure title="Dados técnicos da configuração no SMS+">
          <DescriptionList items={[
            ['Token da API', sms.tokenMasked ?? '—'],
            ['Token do webhook', sms.webhookTokenMasked ?? '—'],
            ['Endereço do webhook', code(sms.webhookUrl)],
          ]} />
        </Disclosure>
      </IntegrationCard>
      {modal === 'edit' && <SmsModal current={sms} onClose={() => setModal(null)} />}
      <ActionModal open={modal === 'test'} onClose={() => setModal(null)} title="Enviar SMS de teste" confirmLabel="Enviar" loading={test.pending} disabled={phone.replace(/\D/g, '').length < 10} onConfirm={() => { test.run({ phone }); setModal(null); }}>
        <p className="m-0">Consulta o saldo e envia um SMS de teste para o celular informado (é cobrado pelo SMS+ em produção).</p>
        <Field label="Celular" htmlFor="sms-test-phone">
          <MaskedInput id="sms-test-phone" mask="phone" value={phone} onChange={setPhone} placeholder="(00) 00000-0000" />
        </Field>
      </ActionModal>
      <ActionModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover o SMS+?" risk="danger" confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Os códigos deixam de ser enviados por SMS: a confirmação do celular deixa de ser exigida, o cadastro volta a ser confirmado por e-mail e a recuperação de senha passa a usar só o e-mail.</p>
      </ActionModal>
    </>
  );
}
