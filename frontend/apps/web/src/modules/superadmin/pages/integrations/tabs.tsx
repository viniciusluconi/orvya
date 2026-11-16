import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, Field, FormModal, MaskedInput, TextInput, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { bytes, dateTime } from '@/lib/format';
import { StatusBadge, useSaPerms } from '../../ui';
import { billingPath } from '../../paths';
import { AsaasModal, GoogleModal, OdsignModal, SmsModal, SmtpModal, StorageModal, TenantsAccountsModal } from './modals';
import { COPY_STATUS_LABEL, copyActive, type IntegrationTest, type Integrations, type StorageView } from './shared';

type Row = [ReactNode, ReactNode];
const code = (value: string | null | undefined) => (value ? <code className="text-xs break-all">{value}</code> : '—');
const lastTestLabel = (last: { ok: boolean; at: string; error?: string } | null) => (last ? <span className={last.ok ? undefined : 'text-destructive'}>{last.ok ? 'Aprovado' : last.error ?? 'Falhou'} · {dateTime(last.at)}</span> : 'Nunca testado');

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
  return (
    <>
      <Card
        title="Configuração"
        rows={[
          ['Ambiente', sim ? 'Testes com pagamentos fictícios' : a.mode === 'DISCONNECTED' ? 'Desconectado' : a.mode === 'SANDBOX' ? 'Testes do Asaas' : 'Produção'],
          ['Chave', a.source === 'env' ? 'Definida no servidor (ASAAS_API_KEY)' : a.keyMasked ?? '—'],
          ['Endereço do provedor', a.baseUrl ?? '—'],
          ['Endereço das notificações', code(a.webhookUrl)],
          ['Código das notificações', a.webhookId ?? '—'],
          ['Token das notificações', a.tokenConfigured ? 'Configurado' : 'Não configurado'],
          ['Última notificação', a.lastEventAt ? dateTime(a.lastEventAt) : '—'],
          ['Notificações com falha (24h)', <span key="f" className={a.failed24h ? 'text-destructive' : undefined}>{a.failed24h}</span>],
        ]}
        footer={
          <>
            {perms.canBilling && a.source !== 'env' && <Button onClick={() => setModal('edit')}>Configurar</Button>}
            {!sim && a.mode !== 'DISCONNECTED' && <Button variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar conexão</Button>}
            {!sim && a.mode !== 'DISCONNECTED' && perms.canBilling && (
              <Button variant="outline" loading={webhook.isPending} onClick={() => webhook.mutate()}>
                {a.status === 'INCOMPLETE' ? 'Concluir configuração' : 'Atualizar notificações'}
              </Button>
            )}
            {perms.canBillingRead && <Button variant="outline" asChild><Link to={billingPath('reconciliation', { section: 'webhooks' })} className="no-underline">Ver notificações recebidas</Link></Button>}
            {!sim && perms.canBilling && a.source === 'db' && <Button variant="destructive" onClick={() => setModal('remove')}>Remover chave</Button>}
          </>
        }
      >
        {a.mode === 'DISCONNECTED' && <Banner tone="warning" title="Cobrança não configurada">Novas emissões estão indisponíveis até a reconexão. O histórico financeiro e os vínculos anteriores estão preservados.</Banner>}
        {a.status === 'INCOMPLETE' && <Banner tone="warning" title="Notificações de pagamento pendentes">{a.webhookError ?? 'A chave está válida, mas falta concluir as notificações automáticas.'}</Banner>}
        {sim && <Banner tone="warning" title="Cobranças em modo de testes">Configure uma chave para emitir cobranças reais. Neste modo, os pagamentos são fictícios.</Banner>}
      </Card>
      {modal === 'edit' && <AsaasModal current={a} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover chave Asaas da plataforma?" danger confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Novas emissões ficam indisponíveis até a reconexão. Assinaturas, cobranças anteriores e notificações já configuradas são preservadas.</p>
      </FormModal>
    </>
  );
}

export function AccountsTab({ d }: { d: Integrations }) {
  const [provider, setProvider] = useState<'ASAAS' | 'EFI' | null>(null);
  const asaas = d.asaasTenants;
  const efi = d.efiTenants;
  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card
          title="Asaas (escritórios)"
          rows={[
            ['Contas credenciadas', asaas.accounts],
            ['Com erro nas notificações', <span key="e" className={asaas.withError ? 'text-destructive' : undefined}>{asaas.withError}</span>],
            ['Última notificação', asaas.lastEventAt ? dateTime(asaas.lastEventAt) : '—'],
          ]}
          footer={<Button variant="outline" onClick={() => setProvider('ASAAS')}>Ver contas</Button>}
        />
        {efi && (
          <Card
            title="Efí Bank (escritórios)"
            rows={[
              ['Contas credenciadas', efi.accounts],
              ['Com erro na integração', <span key="e" className={efi.withError ? 'text-destructive' : undefined}>{efi.withError}</span>],
              ['Última notificação', efi.lastEventAt ? dateTime(efi.lastEventAt) : '—'],
              ['Com certificado (saldo e extrato)', efi.certificates ?? 0],
              ['Certificado vencendo em 30 dias', efi.certificatesExpiring ? <Badge key="c" tone="warning">{efi.certificatesExpiring} precisam de renovação</Badge> : 'Nenhum'],
            ]}
            footer={<Button variant="outline" onClick={() => setProvider('EFI')}>Ver contas</Button>}
          />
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
      <Card
        title="Configuração"
        rows={[
          ['Remetente', smtp.fromEmail ? `${smtp.fromName ?? ''} <${smtp.fromEmail}>`.trim() : '—'],
          ['Servidor de envio', smtp.host ? `${smtp.host}:${smtp.port ?? ''}` : '—'],
          ['Segurança', smtp.security ?? '—'],
          ['Usuário', smtp.user ?? '—'],
          ['Senha', smtp.passwordSet ? 'Configurada' : 'Não configurada'],
          ['Origem', smtp.source === 'env' ? 'Servidor (SMTP_HOST)' : smtp.configured ? 'Painel' : '—'],
        ]}
        footer={
          <>
            {perms.canWrite && smtp.source !== 'env' && <Button onClick={() => setModal('edit')}>Configurar</Button>}
            {perms.canWrite && smtp.configured && <Button variant="outline" onClick={() => setModal('test')}>Enviar teste</Button>}
          </>
        }
      >
        {!smtp.configured && <Banner tone="warning" title="E-mail não configurado">Convites e redefinições de senha não podem ser enviados até a configuração.</Banner>}
      </Card>
      {modal === 'edit' && <SmtpModal current={smtp} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'test'} onClose={() => setModal(null)} title="Enviar e-mail de teste" confirmLabel="Enviar" loading={test.pending} onConfirm={() => test.run({ to }, { onSuccess: (r) => { if (r.ok) setModal(null); } })} disabled={!to}>
        <Field label="Destinatário" required htmlFor="smtp-to">
          <TextInput id="smtp-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </FormModal>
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
      <Card
        title="Configuração"
        rows={[
          ['Onde os arquivos ficam', storage.provider === 'S3' ? 'Amazon S3' : 'Servidor da instalação (MinIO)'],
          ['Uso total', bytes(Number(storage.usedBytes))],
          ['Endereço do serviço', storage.endpoint ?? `Amazon S3 (${storage.region})`],
          ['Região', storage.region],
          ['Bucket', storage.bucket],
          ...(external ? [['Access Key ID', code(storage.accessKeyId)], ['Secret Access Key', storage.secretMasked ?? '—']] as Row[] : []),
          ...(copy ? [['Cópia do MinIO', <span key="c" className="inline-flex flex-wrap items-center justify-end gap-2"><StatusBadge status={copy.status} kind="generic" label={COPY_STATUS_LABEL[copy.status]} /><span>{copy.copied} copiados, {copy.skipped} já existentes{copy.failed ? <span className="text-destructive">, {copy.failed} com falha</span> : null}{copy.finishedAt ? ` · ${dateTime(copy.finishedAt)}` : null}</span></span>] as Row] : []),
        ]}
        footer={
          <>
            {canEdit && <Button onClick={() => setModal('edit')}>{external ? 'Alterar Amazon S3' : 'Conectar Amazon S3'}</Button>}
            {perms.canWrite && <Button variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar</Button>}
            {canEdit && external && <Button variant="outline" loading={copying} disabled={copyActive(copy)} onClick={onCopy}>Copiar arquivos do MinIO</Button>}
            {canEdit && external && <Button variant="destructive" onClick={() => setModal('remove')}>Voltar ao MinIO</Button>}
          </>
        }
      >
        {!!copy?.errors?.length && <Banner tone="danger" title="Arquivos que não foram copiados"><pre className="m-0 whitespace-pre-wrap text-xs">{copy.errors.slice(0, 5).join('\n')}</pre></Banner>}
      </Card>
      {modal === 'edit' && <StorageModal current={storage} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'remove'} onClose={() => setModal(null)} title="Voltar ao MinIO da instalação?" danger confirmLabel="Voltar ao MinIO" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Novos arquivos voltam a ser gravados no MinIO. Os arquivos enviados enquanto o Amazon S3 estava conectado continuam só no bucket {storage.bucket} e deixam de abrir até serem copiados de volta.</p>
      </FormModal>
    </>
  );
}

export function GoogleTab({ google, test }: { google: Integrations['google']; test: IntegrationTest }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'remove' | null>(null);
  const remove = useRemoval('/superadmin/integrations/google', 'Removendo Login com Google…', 'Login com Google desativado e credenciais removidas.', () => setModal(null));
  return (
    <>
      <Card
        title="Configuração"
        rows={[
          ['Situação', google.active ? 'Ativo na tela de login' : google.clientId ? 'Desativado' : 'Não configurado'],
          ['Último teste', lastTestLabel(google.lastTest)],
          ['Origem', google.source === 'env' ? 'Servidor (GOOGLE_CLIENT_ID)' : google.clientId ? 'Painel' : '—'],
          ['Client ID', code(google.clientId)],
          ['Client Secret', google.secretMasked ?? '—'],
          ['URI de redirecionamento', code(google.redirectUri)],
          ['Origem JavaScript', code(google.javascriptOrigin)],
          ['Escopos', google.scopes.join(', ')],
        ]}
        footer={
          <>
            {perms.canWrite && google.source !== 'env' && <Button onClick={() => setModal('edit')}>Configurar</Button>}
            {google.clientId && <Button variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar credenciais</Button>}
            {perms.canWrite && google.source === 'db' && <Button variant="destructive" onClick={() => setModal('remove')}>Remover</Button>}
          </>
        }
      />
      {modal === 'edit' && <GoogleModal current={google} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover Login com Google?" danger confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">O botão "Entrar com Google" deixa de aparecer. As contas Google já conectadas continuam registradas e voltam a funcionar se as credenciais forem configuradas de novo.</p>
      </FormModal>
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
  const last = sms.lastTest;
  return (
    <>
      <Card
        title="Configuração"
        rows={[
          ['Situação', sms.active ? 'Ligado' : sms.configured ? 'Desligado' : 'Não configurado'],
          ['Ambiente', sms.environment === 'SANDBOX' ? 'Homologação (token sbx_)' : sms.environment === 'PRODUCTION' ? 'Produção' : '—'],
          ['Saldo no último teste', last?.ok && last.balance != null ? `${money(last.balance)}${last.smsAvailable != null ? ` (≈ ${last.smsAvailable} SMS)` : ''}` : '—'],
          ['Último teste', lastTestLabel(last)],
          ['Último retorno do webhook', sms.lastWebhookAt ? dateTime(sms.lastWebhookAt) : '—'],
          ['Token da API', sms.tokenMasked ?? '—'],
          ['Token do webhook', sms.webhookTokenMasked ?? '—'],
          ['Endereço do webhook', code(sms.webhookUrl)],
        ]}
        footer={
          <>
            {perms.canWrite && <Button onClick={() => setModal('edit')}>Configurar</Button>}
            {sms.configured && perms.canWrite && <Button variant="outline" loading={test.pending} onClick={() => test.run({})}>Testar conexão</Button>}
            {sms.configured && perms.canWrite && <Button variant="outline" onClick={() => setModal('test')}>Enviar SMS de teste</Button>}
            {perms.canWrite && sms.configured && <Button variant="destructive" onClick={() => setModal('remove')}>Remover</Button>}
          </>
        }
      />
      {modal === 'edit' && <SmsModal current={sms} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'test'} onClose={() => setModal(null)} title="Enviar SMS de teste" confirmLabel="Enviar" loading={test.pending} disabled={phone.replace(/\D/g, '').length < 10} onConfirm={() => { test.run({ phone }); setModal(null); }}>
        <p className="m-0">Consulta o saldo e envia um SMS de teste para o celular informado (é cobrado pelo SMS+ em produção).</p>
        <Field label="Celular" htmlFor="sms-test-phone">
          <MaskedInput id="sms-test-phone" mask="phone" value={phone} onChange={setPhone} placeholder="(00) 00000-0000" />
        </Field>
      </FormModal>
      <FormModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover o SMS+?" danger confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">Os códigos deixam de ser enviados por SMS: a confirmação do celular deixa de ser exigida, o cadastro volta a ser confirmado por e-mail e a recuperação de senha passa a usar só o e-mail.</p>
      </FormModal>
    </>
  );
}

/** Aplicativo Orvya no ODSign ("Conectar com ODSign" dos escritórios): credenciais, endereços e a situação dos eventos. */
export function OdsignTab({ odsign, test }: { odsign: Integrations['odsign']; test: IntegrationTest }) {
  const perms = useSaPerms();
  const [modal, setModal] = useState<'edit' | 'remove' | null>(null);
  const remove = useRemoval('/superadmin/integrations/odsign', 'Removendo o aplicativo do ODSign…', 'Credenciais do ODSign removidas: o botão Conectar com ODSign fica indisponível.', () => setModal(null));
  return (
    <>
      <Card
        title="Configuração"
        rows={[
          ['Situação', odsign.active ? 'Ativo: os escritórios conectam pelo botão Conectar com ODSign' : odsign.clientId ? 'Desativado' : 'Não configurado'],
          ['Último teste', lastTestLabel(odsign.lastTest)],
          ['Origem', odsign.source === 'env' ? 'Servidor (ODSIGN_OAUTH_CLIENT_ID)' : odsign.clientId ? 'Painel' : '—'],
          ['Client ID', code(odsign.clientId)],
          ['Client Secret', odsign.secretMasked ?? '—'],
          ['Segredo dos eventos', odsign.eventsSecretMasked ?? 'Não configurado: os eventos em tempo real são recusados'],
          ['Endereço de retorno', code(odsign.redirectUri)],
          ['URL dos eventos', code(odsign.eventsUrl)],
          ['Escopos', odsign.scopes.join(', ')],
        ]}
        footer={
          <>
            {perms.canWrite && odsign.source !== 'env' && <Button onClick={() => setModal('edit')}>Configurar</Button>}
            {odsign.clientId && <Button variant="outline" loading={test.pending} onClick={() => test.run(undefined)}>Testar credenciais</Button>}
            {perms.canWrite && odsign.source === 'db' && <Button variant="destructive" onClick={() => setModal('remove')}>Remover</Button>}
          </>
        }
      />
      <Card
        title="Escritórios e eventos"
        rows={[
          ['Escritórios conectados', String(odsign.connections.active)],
          ['Para reconectar', String(odsign.connections.reconnect)],
          ['Último evento recebido', odsign.events.lastReceivedAt ? dateTime(odsign.events.lastReceivedAt) : 'Nenhum ainda'],
          ['Eventos com falha (24 h)', String(odsign.events.failed24h)],
        ]}
      />
      {modal === 'edit' && <OdsignModal current={odsign} onClose={() => setModal(null)} />}
      <FormModal open={modal === 'remove'} onClose={() => setModal(null)} title="Remover o aplicativo do ODSign?" danger confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate()}>
        <p className="m-0">O botão Conectar com ODSign fica indisponível e as conexões dos escritórios param de renovar até as credenciais voltarem. Os envelopes espelhados continuam no Orvya.</p>
      </FormModal>
    </>
  );
}

