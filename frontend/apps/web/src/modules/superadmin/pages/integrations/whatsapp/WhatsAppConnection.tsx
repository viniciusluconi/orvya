import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Disclosure, Field, FormRow, Icon, PasswordInput, TextInput, useConfirm, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { useSaPerms } from '../../../ui';
import type { WhatsAppConfig, WhatsAppField } from './types';

type Draft = Record<'token' | 'wabaId' | 'phoneNumberId' | 'appId' | 'appSecret' | 'apiVersion', string>;
const SECRETS = new Set<WhatsAppField>(['token', 'appSecret']);

const LABELS: Record<keyof Draft, { label: string; hint: string; placeholder?: string }> = {
  token: { label: 'Token de acesso', hint: 'Token permanente do usuário do sistema, com whatsapp_business_management e whatsapp_business_messaging.' },
  wabaId: { label: 'ID da conta WhatsApp Business', hint: 'WhatsApp Manager › Visão geral da conta.' },
  phoneNumberId: { label: 'ID do número', hint: 'WhatsApp Manager › Telefones › ID do número de telefone (não é o número).' },
  appId: { label: 'ID do app', hint: 'Opcional. App Dashboard › Configurações › Básico.' },
  appSecret: { label: 'Segredo do app', hint: 'Opcional e recomendado: confere a assinatura do webhook, protege as chamadas (appsecret_proof) e permite configurar o webhook por aqui.' },
  apiVersion: { label: 'Versão da Graph API', hint: 'Vazio usa a versão padrão do Orvya.' },
};

/**
 * Conexão do WhatsApp da plataforma (Meta Cloud API): o token do usuário do sistema, os IDs da conta e do número e,
 * opcionais, o ID e o segredo do app. Segredos nunca voltam para a tela: aparecem só mascarados, e o que está no
 * servidor (.env) vale por cima do painel. O token de verificação do webhook é gerado aqui e só sai pelo "Copiar".
 */
export function WhatsAppConnection({ config }: { config: WhatsAppConfig }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const initial = (): Draft => ({
    token: '',
    appSecret: '',
    wabaId: config.fields.wabaId.value ?? '',
    phoneNumberId: config.fields.phoneNumberId.value ?? '',
    appId: config.fields.appId.value ?? '',
    apiVersion: config.fields.apiVersion.source === 'default' ? '' : (config.fields.apiVersion.value ?? ''),
  });
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(initial()), [config]);
  const ro = !perms.canWrite;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });

  const changed = (Object.keys(draft) as (keyof Draft)[]).filter((k) => draft[k].trim() !== '' && (SECRETS.has(k) || draft[k].trim() !== (initial()[k] ?? '')));
  const save = useMutation({
    mutationFn: () => api.put<WhatsAppConfig>('/superadmin/integrations/whatsapp', Object.fromEntries(changed.map((k) => [k, draft[k].trim()]))),
    onMutate: () => { setErrors({}); return toast.loading('Salvando a conexão…'); },
    onSuccess: (data, _v, id) => {
      qc.setQueryData(['sa', 'integrations', 'whatsapp'], data);
      toast.success(data.configured ? 'Conexão salva. Teste a conexão para conferir a conta e o número.' : 'Salvo. Complete o token, a conta e o número para conectar.', { id });
      refresh();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del<WhatsAppConfig>('/superadmin/integrations/whatsapp'),
    onMutate: () => toast.loading('Removendo as credenciais…'),
    onSuccess: (data, _v, id) => { qc.setQueryData(['sa', 'integrations', 'whatsapp'], data); toast.success('Credenciais removidas do painel.', { id }); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const copyVerify = useMutation({
    mutationFn: () => api.post<{ verifyToken: string }>('/superadmin/integrations/whatsapp/verify-token'),
    onSuccess: (r) => void copyText(r.verifyToken, toast, 'Token de verificação copiado. Cole no campo "Verificar token" da Meta.'),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const fromPanel = Object.values(config.fields).some((f) => f.source === 'db');
  const input = (k: keyof Draft) => {
    const f = config.fields[k];
    const env = f.source === 'env';
    const meta = LABELS[k];
    const hint = env ? `Definido no servidor (${f.env}).` : SECRETS.has(k) && f.masked ? `Atual: ${f.masked}. ${meta.hint}` : meta.hint;
    const common = { id: `wa-${k}`, value: draft[k], autoComplete: 'off', disabled: ro || env, onChange: (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value })) };
    return (
      <Field key={k} label={meta.label} htmlFor={`wa-${k}`} hint={hint} error={errors[k]}>
        {SECRETS.has(k)
          ? <PasswordInput {...common} placeholder={env ? 'Definido no servidor' : (f.masked ?? '')} />
          : <TextInput {...common} inputMode={k === 'apiVersion' ? undefined : 'numeric'} placeholder={k === 'apiVersion' ? config.defaultVersion : env ? (f.value ?? '') : ''} />}
      </Field>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <Card title="Credenciais da Meta">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!ro && changed.length) save.mutate(); }}>
          {input('token')}
          <FormRow>{input('wabaId')}{input('phoneNumberId')}</FormRow>
          <FormRow>{input('appId')}{input('appSecret')}</FormRow>
          <FormRow>{input('apiVersion')}</FormRow>
          {!ro && (
            <div className="form-actions">
              {fromPanel && (
                <Button variant="destructive" disabled={remove.isPending} onClick={async () => {
                  if (await confirm({ title: 'Remover as credenciais do WhatsApp?', message: 'O Atendimento para de enviar e receber pelo WhatsApp até novas credenciais serem salvas. As conversas ficam.', confirmLabel: 'Remover', danger: true })) remove.mutate();
                }}>Remover credenciais</Button>
              )}
              <Button type="submit" loading={save.isPending} disabled={!changed.length}>Salvar</Button>
            </div>
          )}
        </form>
      </Card>

      <Card title="Webhook">
        <div className="flex flex-col gap-4">
          <Field label="URL de retorno (callback)" htmlFor="wa-webhook-url" hint="Cole em App Dashboard › WhatsApp › Configuração, ou use Visão geral › Configurar webhook.">
            <div className="flex gap-2">
              <TextInput id="wa-webhook-url" value={config.webhookUrl} readOnly className="font-mono text-xs" />
              <Button variant="outline" onClick={() => void copyText(config.webhookUrl, toast, 'Endereço copiado.')}><Icon name="content_copy" aria-hidden />Copiar</Button>
            </div>
          </Field>
          <Field label="Token de verificação" htmlFor="wa-verify" hint={config.fields.verifyToken.source === 'env' ? `Definido no servidor (${config.fields.verifyToken.env}).` : 'Gerado pelo Orvya ao salvar as credenciais. Não aparece na tela: copie e cole na Meta.'}>
            <div className="flex gap-2">
              <TextInput id="wa-verify" value={config.fields.verifyToken.masked ?? 'Salve as credenciais para gerar'} readOnly className="font-mono text-xs" />
              {perms.canWrite && <Button variant="outline" loading={copyVerify.isPending} disabled={!config.fields.verifyToken.masked} onClick={() => copyVerify.mutate()}><Icon name="content_copy" aria-hidden />Copiar</Button>}
            </div>
          </Field>
        </div>
      </Card>

      <Disclosure title="Passo a passo na Meta">
        <ol className="m-0 list-decimal space-y-2 pl-5 text-sm">
          <li>Em <strong>business.facebook.com</strong> › Configurações do negócio › Usuários do sistema, crie um usuário do sistema (administrador), dê a ele o app e a conta WhatsApp Business com controle total e gere um <strong>token sem validade</strong> com as permissões whatsapp_business_management e whatsapp_business_messaging.</li>
          <li>No <strong>WhatsApp Manager</strong> › Telefones, copie o ID do número e o ID da conta WhatsApp Business. O número precisa estar registrado na Cloud API (Visão geral › Registrar).</li>
          <li>No <strong>App Dashboard</strong> (developers.facebook.com) › Configurações › Básico, copie o ID e o segredo do app.</li>
          <li>Salve aqui e use <strong>Testar conexão</strong>. Depois, em Visão geral, configure o webhook: os eventos chegam em {config.webhookUrl}.</li>
          <li>Em Modelos, crie os modelos de utilidade que a equipe usa para começar uma conversa ou retomar depois de 24 h, e aguarde a aprovação da Meta.</li>
        </ol>
      </Disclosure>
    </div>
  );
}
