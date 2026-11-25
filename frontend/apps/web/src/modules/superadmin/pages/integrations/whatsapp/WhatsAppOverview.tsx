import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, DescriptionList, EmptyState, Field, FormModal, Icon, IconButton, RadioGroup, Table, TextInput, useToast, type Column } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { useSaPerms } from '../../../ui';
import { HEALTH, NUMBER_STATUS, QUALITY, REVIEW, tierLabel, VERIFICATION, WEBHOOK_MODE_LABEL, type WebhookMode, type WhatsAppNumber, type WhatsAppOverview as Overview } from './types';

const KEY = ['sa', 'integrations', 'whatsapp', 'overview'];

/** Validade do token (debug_token): "permanente", a data em que expira, ou o problema. */
function tokenLabel(o: Overview): string {
  const t = o.token;
  if (!t) return o.appReady ? 'não verificado' : 'informe o ID e o segredo do app para verificar';
  if (t.error) return 'não foi possível verificar';
  if (!t.valid) return 'inválido ou revogado';
  if (t.scopesMissing.length) return `sem a permissão ${t.scopesMissing.join(' e ')}`;
  if (t.expiresAt === 0) return 'permanente';
  return t.expiresAt ? `expira em ${dateTime(new Date(t.expiresAt * 1000).toISOString())}` : 'válido';
}

/** Linhas da conta WhatsApp Business: só o que a Meta informou. */
function accountItems(o: Overview): [ReactNode, ReactNode][] {
  const a = o.account;
  if (!a) return [];
  const items: [ReactNode, ReactNode][] = [['Nome', a.name ?? '—'], ['ID', <span className="text-xs tabular-nums">{a.id}</span>]];
  if (a.businessVerification) items.push(['Verificação da empresa', VERIFICATION[String(a.businessVerification).toUpperCase()] ?? a.businessVerification]);
  if (a.reviewStatus) items.push(['Revisão da conta', REVIEW[a.reviewStatus] ?? a.reviewStatus]);
  if (a.health) items.push(['Saúde', <Badge tone={HEALTH[a.health]?.tone ?? 'neutral'}>{HEALTH[a.health]?.label ?? a.health}</Badge>]);
  if (a.messagingLimit) items.push(['Limite do portfólio', tierLabel(a.messagingLimit)]);
  items.push(['Token', tokenLabel(o)], ['Graph API', o.apiVersion]);
  return items;
}

/** Verificado, mas sem o registro na Cloud API: a Meta não entrega ao Orvya as mensagens enviadas para o número. */
function needsRegistration(n: WhatsAppNumber): boolean {
  return n.needsRegistration ?? (!!n.status && n.status !== 'CONNECTED');
}

/**
 * Visão geral do WhatsApp da plataforma: os primeiros passos, os números da conta (qual envia, situação, qualidade e
 * limite), a conta WhatsApp Business (verificação da empresa, saúde, limite) e o webhook (último evento, falhas e a
 * configuração automática). "Atualizar" lê tudo de novo na Meta.
 */
export function WhatsAppOverview({ overview: o, onTab }: { overview: Overview; onTab: (tab: 'connection' | 'templates') => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [mode, setMode] = useState<WebhookMode>('waba');
  const [registering, setRegistering] = useState<WhatsAppNumber | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | undefined>();
  const done = (data: Overview) => { qc.setQueryData(KEY, data); void qc.invalidateQueries({ queryKey: ['sa', 'integrations', 'overview'] }); };
  const refresh = useMutation({
    mutationFn: () => api.post<Overview>('/superadmin/integrations/whatsapp/refresh'),
    onMutate: () => toast.loading('Lendo a conta, os números e os modelos na Meta…'),
    onSuccess: (data, _v, id) => { done(data); toast.success('Conta, números e modelos atualizados.', { id }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const webhook = useMutation({
    mutationFn: (body: { mode: WebhookMode }) => api.post<Overview>('/superadmin/integrations/whatsapp/webhook', body),
    onMutate: () => toast.loading('Configurando o webhook na Meta…'),
    onSuccess: (data, _v, id) => { done(data); toast.success('Webhook configurado. O próximo evento da Meta confirma a entrega.', { id }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const use = useMutation({
    mutationFn: (n: WhatsAppNumber) => api.post<Overview>(`/superadmin/integrations/whatsapp/numbers/${n.id}/use`),
    onSuccess: (data) => { done(data); toast.success('Número escolhido: o Atendimento envia por ele.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const register = useMutation({
    mutationFn: (n: WhatsAppNumber) => api.post<Overview>(`/superadmin/integrations/whatsapp/numbers/${n.id}/register`, { pin }),
    onMutate: () => setPinError(undefined),
    onSuccess: (data, n) => {
      done(data);
      setRegistering(null);
      setPin('');
      // A Meta pode levar alguns minutos para mostrar o número como Conectado.
      const now = data.numbers.find((x) => x.id === n.id);
      toast.success(now && !needsRegistration(now) ? 'Número registrado na Cloud API: as mensagens enviadas para ele chegam ao Atendimento.' : 'Registro enviado à Meta. A situação do número pode levar alguns minutos para mudar: use Atualizar.');
    },
    onError: (e) => { if (e instanceof ApiError && e.fieldErrors.pin) setPinError(e.fieldErrors.pin); else toast.error(errorMessage(e)); },
  });
  const openRegister = (n: WhatsAppNumber) => { setPin(''); setPinError(undefined); setRegistering(n); };
  const ro = !perms.canWrite;
  const inUse = o.numbers.find((n) => n.inUse) ?? null;
  const unregistered = inUse && needsRegistration(inUse) ? inUse : null;

  const steps: { title: string; text: string; done: boolean; action?: { label: string; run: () => void; loading?: boolean } }[] = [
    { title: 'Conectar a conta da Meta', text: 'Token do usuário do sistema, conta WhatsApp Business e o número que envia.', done: o.steps.credentials && o.steps.tested, action: { label: 'Abrir a conexão', run: () => onTab('connection') } },
    {
      title: 'Registrar o número na Cloud API',
      text: unregistered ? 'O número foi verificado, mas não está registrado: até registrar, a Meta não entrega ao Orvya as mensagens enviadas para ele e o Atendimento não consegue responder.' : 'O número escolhido precisa estar registrado e com a situação Conectado.',
      done: o.steps.connected,
      action: unregistered && !ro ? { label: 'Registrar o número', run: () => openRegister(unregistered) } : undefined,
    },
    { title: 'Receber os eventos (webhook)', text: 'Mensagens recebidas, entrega, leitura e aprovação dos modelos chegam na hora.', done: o.steps.webhook, action: ro ? undefined : { label: 'Configurar webhook', run: () => webhook.mutate({ mode }), loading: webhook.isPending } },
    { title: 'Ter um modelo de utilidade aprovado', text: 'É com ele que a equipe começa uma conversa ou retoma depois de 24 h.', done: o.steps.templates, action: { label: 'Abrir os modelos', run: () => onTab('templates') } },
  ];

  const columns: Column<WhatsAppNumber>[] = [
    {
      key: 'number', header: 'Número',
      render: (n) => (
        <span className="block">
          <span className="block tabular-nums">{n.displayPhoneNumber || n.id}</span>
          <span className="block text-xs text-muted-foreground">{n.verifiedName || '—'}{n.accountMode === 'SANDBOX' ? ' · teste' : ''}</span>
        </span>
      ),
    },
    {
      key: 'status', header: 'Situação',
      render: (n) => {
        const note = needsRegistration(n) ? 'Falta registrar na Cloud API' : n.healthStatus === 'LIMITED' ? 'Envio limitado pela Meta' : null;
        return <span><Badge tone={NUMBER_STATUS[n.status ?? '']?.tone ?? 'neutral'}>{NUMBER_STATUS[n.status ?? '']?.label ?? n.status ?? '—'}</Badge>{note && <span className="mt-1 block text-xs text-warning-soft-foreground">{note}</span>}</span>;
      },
    },
    { key: 'quality', header: 'Qualidade', hideBelow: 'md', render: (n) => <Badge tone={QUALITY[n.qualityRating ?? 'UNKNOWN']?.tone ?? 'neutral'}>{QUALITY[n.qualityRating ?? 'UNKNOWN']?.label ?? n.qualityRating}</Badge> },
    { key: 'limit', header: 'Limite de envio', hideBelow: 'lg', render: (n) => <span className="text-xs whitespace-nowrap text-muted-foreground">{tierLabel(n.messagingLimit)}</span> },
    {
      key: 'use', header: <span className="sr-only">Uso</span>, label: 'Uso', align: 'right',
      render: (n) => {
        // O número que envia também pode estar sem o registro: é o caso mais comum logo depois de conectar.
        const registerButton = !ro && needsRegistration(n) && <Button size="sm" variant="outline" onClick={() => openRegister(n)}>Registrar</Button>;
        if (n.inUse) return <span className="inline-flex flex-wrap items-center justify-end gap-2"><Badge tone="primary">Envia as mensagens</Badge>{registerButton}</span>;
        if (ro) return null;
        return registerButton || <Button size="sm" variant="ghost" loading={use.isPending && use.variables?.id === n.id} onClick={() => use.mutate(n)}>Usar este</Button>;
      },
    },
  ];
  const a = o.account;

  return (
    <div className="flex flex-col gap-6">
      {o.snapshot.error && (
        <Banner tone="danger" title="A Meta não respondeu como esperado" action={!ro && <Button size="sm" loading={refresh.isPending} onClick={() => refresh.mutate()}>Tentar novamente</Button>}>{o.snapshot.error}</Banner>
      )}
      {o.verificationPending && (
        <Banner tone="warning" title={`Verificação da empresa na Meta: ${(VERIFICATION[String(a?.businessVerification ?? '').toUpperCase()] ?? String(a?.businessVerification ?? '')).toLowerCase()}`}>
          Enquanto a verificação não é concluída, a conta fala com até {tierLabel(a?.messagingLimit ?? 'TIER_250')} e a Meta pode limitar os modelos. Conclua em Gerenciador de Negócios › Central de segurança.
        </Banner>
      )}

      {steps.some((s) => !s.done) && (
        <Card title="Primeiros passos">
          <ol className="m-0 list-none divide-y divide-border p-0">
            {steps.map((s, i) => (
              <li key={s.title} className="flex flex-wrap items-center gap-4 py-3 first:pt-0 last:pb-0">
                {s.done
                  ? <Icon name="check_circle" size="md" filled className="text-success" aria-label="Concluído" />
                  : <Icon name="radio_button_unchecked" size="md" className="text-muted-foreground" aria-label="Pendente" />}
                <span className="min-w-48 flex-1">
                  <span className="block text-sm font-normal">{i + 1}. {s.title}</span>
                  <span className="block text-xs text-muted-foreground">{s.text}</span>
                </span>
                {!s.done && s.action && <Button size="sm" variant="outline" loading={s.action.loading} disabled={!o.configured && i > 0} onClick={s.action.run}>{s.action.label}</Button>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card
          title="Números da conta"
          flush
          wrapperClassName="xl:col-span-2"
          action={(
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              {o.snapshot.fetchedAt && <span title={dateTime(o.snapshot.fetchedAt)}>atualizado {relative(o.snapshot.fetchedAt)}{o.snapshot.stale ? ' · há mudanças na Meta' : ''}</span>}
              {!ro && <IconButton label="Atualizar a conta, os números e os modelos" disabled={!o.configured || refresh.isPending} onClick={() => refresh.mutate()}><Icon name="refresh" aria-hidden /></IconButton>}
            </span>
          )}
        >
          <Table
            columns={columns}
            rows={o.numbers}
            rowKey={(n) => n.id}
            empty={<EmptyState compact illustration="integrations" title={o.configured ? 'Nenhum número lido ainda' : 'Conta da Meta não conectada'} description={o.configured ? 'Use Atualizar para ler os números da conta.' : 'Conecte a conta da Meta para ver os números.'} />}
          />
          {o.configured && o.numbers.length > 0 && !inUse && <p className="m-0 flex items-center gap-2 border-t border-border px-5 py-3 text-xs text-destructive"><Icon name="error" size="xs" filled aria-hidden />O ID do número salvo não está nesta conta: escolha um número acima.</p>}
        </Card>

        <div className="flex flex-col gap-6">
          <Card title="Conta WhatsApp Business" flush>
            {a ? <DescriptionList inline divided items={accountItems(o)} /> : <p className="m-0 px-5 py-4 text-sm text-muted-foreground">{o.configured ? 'Use Atualizar para ler a conta.' : 'Sem conexão.'}</p>}
          </Card>

          <Card title="Webhook">
            <div className="flex flex-col gap-4">
              <p className="m-0 flex items-start gap-2 text-sm">
                <Icon name={o.webhook.lastAt ? 'check_circle' : 'error'} size="sm" filled className={o.webhook.lastAt ? 'text-success' : 'text-warning-soft-foreground'} aria-hidden />
                <span>
                  {o.webhook.lastAt ? `Último evento ${relative(o.webhook.lastAt)}.` : 'Nenhum evento recebido ainda.'}
                  {o.webhook.subscribed === false && <span className="block text-xs text-warning-soft-foreground">O app não está inscrito na conta WhatsApp Business.</span>}
                  {(o.webhook.wabaOverride || o.webhook.phoneOverride) && !o.webhook.pointsHere && <span className="block text-xs text-warning-soft-foreground">Há um desvio do webhook para outro endereço.</span>}
                </span>
              </p>
              <p className="m-0 text-xs text-muted-foreground">Eventos: {o.webhook.fields.join(', ')}.</p>
              {!ro && (
                <>
                  <Field label="Onde configurar">
                    <RadioGroup<WebhookMode> vertical value={mode} onChange={setMode} options={o.webhook.modes.map((m) => ({ value: m, label: WEBHOOK_MODE_LABEL[m].label, disabled: m === 'app' && !o.appReady }))} />
                  </Field>
                  <p className="m-0 text-xs text-muted-foreground">{WEBHOOK_MODE_LABEL[mode].description}</p>
                  <Button className="w-full" loading={webhook.isPending} disabled={!o.configured} onClick={() => webhook.mutate({ mode })}><Icon name="webhook" aria-hidden />Configurar webhook</Button>
                </>
              )}
              {o.webhook.failures.length > 0 && (
                <div>
                  <p className="m-0 mb-1 text-xs font-normal text-muted-foreground">Falhas recentes ao processar eventos</p>
                  <ul className="m-0 list-none space-y-1 p-0 text-xs [overflow-wrap:anywhere]">
                    {o.webhook.failures.map((f) => <li key={`${f.at}-${f.wamid ?? f.field ?? ''}`}><span className="text-muted-foreground">{relative(f.at)} · {f.field ?? 'evento'}:</span> {f.error}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      <FormModal
        open={!!registering}
        onClose={() => setRegistering(null)}
        title={`Registrar ${registering?.displayPhoneNumber ?? 'o número'}`}
        confirmLabel="Registrar"
        loading={register.isPending}
        disabled={!/^\d{6}$/.test(pin)}
        onConfirm={() => { if (registering) register.mutate(registering); }}
      >
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-muted-foreground">Registra o número na Cloud API da Meta. Só depois disso as mensagens enviadas para ele chegam ao Atendimento e as respostas da equipe saem por ele.</p>
          <Field label="PIN" htmlFor="wa-pin" error={pinError} hint="PIN de 6 dígitos da confirmação em duas etapas do número. Se ainda não houver, este passa a ser o PIN: anote-o, porque o Orvya não o guarda. A Meta aceita 10 tentativas a cada 72 h.">
            <TextInput id="wa-pin" value={pin} inputMode="numeric" maxLength={6} autoComplete="off" onChange={(e) => setPin(e.target.value.replace(/\D+/g, ''))} />
          </Field>
        </div>
      </FormModal>
    </div>
  );
}
