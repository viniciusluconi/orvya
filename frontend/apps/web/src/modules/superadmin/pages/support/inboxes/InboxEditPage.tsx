import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BackLink, Banner, Button, Card, CodeBlock, CopyButton, Field, FormStack, Icon, PageHeader, Select, Skeleton, Switch, Tabs, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { supportInboxesPath } from '../../../paths';
import { useSaPerms } from '../../../ui';
import { CaptainInboxCard } from '../../captain/CaptainInboxCard';
import { WidgetPreview } from './WidgetPreview';
import { FIELD_MODES, REPLY_TIMES, WEEK_DAYS, type FieldMode, type InboxDetail, type InboxSettings, type ReplyTime } from './types';

type Tab = 'settings' | 'appearance' | 'prechat' | 'hours' | 'install' | 'captain';

const TABS: { key: Tab; label: string }[] = [
  { key: 'settings', label: 'Configurações' },
  { key: 'appearance', label: 'Aparência' },
  { key: 'prechat', label: 'Formulário inicial' },
  { key: 'hours', label: 'Horário' },
  { key: 'install', label: 'Instalação' },
  { key: 'captain', label: 'Captain' },
];

const DEFAULTS: InboxSettings = {
  color: '#1f93ff', position: 'right', launcher: 'standard', launcherTitle: 'Fale conosco', welcomeTitle: 'Olá! 👋', // lint-allow-hex: cor padrão do widget (dado, como no Chatwoot)
  welcomeTagline: 'Estamos aqui para ajudar. Pergunte o que quiser.', greetingEnabled: false, greetingMessage: '', replyTime: 'in_a_few_minutes',
  preChat: { enabled: false, message: 'Antes de começar, conte quem é você.', name: 'optional', email: 'required', phone: 'off' },
  csat: true, attachments: true, endConversation: true,
  hours: { enabled: false, timezone: 'America/Sao_Paulo', days: { 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 3: ['09:00', '18:00'], 4: ['09:00', '18:00'], 5: ['09:00', '18:00'] } },
  awayMessage: 'No momento estamos fora do horário de atendimento. Deixe a sua mensagem que respondemos assim que voltarmos.',
  linkOrvyaUsers: false,
};

/**
 * Nova caixa de website e os ajustes de uma caixa (como as telas da caixa do Chatwoot): configurações, aparência com a
 * prévia do widget, formulário inicial, horário de atendimento, instalação (script, domínios permitidos, WebView e a
 * verificação de identidade por HMAC).
 */
export default function InboxEditRoute() {
  const me = useMe();
  const { canWrite, canClients } = useSaPerms();
  if (me.features?.support !== true || !canClients || !canWrite) return <NotFoundPage />;
  return <InboxEditPage />;
}

function InboxEditPage() {
  const { id = 'new' } = useParams();
  const creating = id === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'settings') as Tab;
  const detail = useQuery({
    queryKey: ['sa', 'support', 'inbox', id],
    queryFn: ({ signal }) => api.get<{ inbox: InboxDetail }>(`/superadmin/support/inboxes/${id}`, undefined, { signal }),
    enabled: !creating,
  });
  const inbox = detail.data?.inbox;
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<InboxSettings>(DEFAULTS);
  const [domains, setDomains] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!inbox) return;
    setName(inbox.name);
    setSettings(inbox.settings ?? DEFAULTS);
    setDomains((inbox.allowedDomains ?? []).join('\n'));
  }, [inbox]);

  const set = <K extends keyof InboxSettings>(key: K, value: InboxSettings[K]) => setSettings((s) => ({ ...s, [key]: value }));
  const setPre = (key: keyof InboxSettings['preChat'], value: string | boolean) => setSettings((s) => ({ ...s, preChat: { ...s.preChat, [key]: value } }));
  const domainList = () => domains.split(/[\n,]+/).map((d) => d.trim()).filter(Boolean);
  const saved = (data: { inbox: InboxDetail }) => {
    queryClient.setQueryData(['sa', 'support', 'inbox', data.inbox.id], data);
    void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'inboxes'] });
    void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] });
  };

  const save = async (patch?: Partial<InboxDetail>) => {
    setSaving(true);
    try {
      if (creating) {
        const data = await api.post<{ inbox: InboxDetail }>('/superadmin/support/inboxes', { name, allowedDomains: domainList(), settings });
        saved(data);
        toast.success('Caixa criada. Instale o widget no site ou app com o script abaixo.');
        navigate(supportInboxesPath(data.inbox.id, 'install'), { replace: true });
      } else {
        const data = await api.put<{ inbox: InboxDetail }>(`/superadmin/support/inboxes/${id}`, patch ?? { name, allowedDomains: domainList(), settings });
        saved(data);
        toast.success('Ajustes salvos.');
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const rotate = async () => {
    const ok = await confirm({ title: 'Gerar outro segredo?', message: 'Os sites e apps que assinam com o segredo atual deixam de ter a identidade confirmada até usarem o novo.', confirmLabel: 'Gerar outro segredo', danger: true });
    if (!ok) return;
    try {
      saved(await api.post<{ inbox: InboxDetail }>(`/superadmin/support/inboxes/${id}/hmac`));
      toast.success('Segredo trocado.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const remove = async () => {
    const ok = await confirm({ title: `Excluir a caixa "${inbox?.name}"?`, message: 'O widget para de funcionar nos sites e apps, e as conversas desta caixa, com as mensagens e os arquivos, são apagadas. Os contatos ficam.', confirmLabel: 'Excluir a caixa', danger: true });
    if (!ok) return;
    try {
      const r = await api.del<{ deletedConversations: number }>(`/superadmin/support/inboxes/${id}`);
      void queryClient.invalidateQueries({ queryKey: ['sa', 'support'] });
      toast.success(`Caixa excluída com ${r.deletedConversations.toLocaleString('pt-BR')} conversa(s).`);
      navigate(supportInboxesPath(), { replace: true });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (!creating && detail.isLoading) return <Skeleton height={44} count={6} />;
  if (!creating && detail.isError) return <ErrorCard title="Não foi possível carregar a caixa de entrada." error={detail.error} onRetry={() => void detail.refetch()} />;
  if (inbox && inbox.channel !== 'WEBSITE') return <NotFoundPage />;

  const form = (
    <>
      {(creating || tab === 'settings') && (
        <Card title="Configurações">
          <FormStack>
            <Field label="Nome da caixa" htmlFor="inbox-name" hint="Aparece no topo do widget e na lista do Atendimento." required>
              <TextInput id="inbox-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </Field>
            {!creating && <Switch checked={!!inbox?.enabled} onChange={(v) => void save({ enabled: v })} label="Caixa ligada (desligada, o widget some dos sites e apps e a equipe não responde por ela)" />}
            <Field label="Título de boas-vindas" htmlFor="inbox-welcome"><TextInput id="inbox-welcome" value={settings.welcomeTitle} maxLength={80} onChange={(e) => set('welcomeTitle', e.target.value)} /></Field>
            <Field label="Frase de boas-vindas" htmlFor="inbox-tagline"><Textarea id="inbox-tagline" rows={2} value={settings.welcomeTagline} maxLength={300} onChange={(e) => set('welcomeTagline', e.target.value)} /></Field>
            <Switch checked={settings.greetingEnabled} onChange={(v) => set('greetingEnabled', v)} label="Mensagem de saudação (entra na conversa antes da primeira mensagem do visitante)" />
            {settings.greetingEnabled && <Field label="Saudação" htmlFor="inbox-greeting"><Textarea id="inbox-greeting" rows={3} value={settings.greetingMessage} maxLength={1000} onChange={(e) => set('greetingMessage', e.target.value)} /></Field>}
            <Field label="Tempo de resposta" htmlFor="inbox-reply"><Select id="inbox-reply" value={settings.replyTime} options={REPLY_TIMES} onChange={(e) => set('replyTime', e.target.value as ReplyTime)} /></Field>
            <Switch checked={settings.attachments} onChange={(v) => set('attachments', v)} label="O visitante pode enviar arquivos" />
            <Switch checked={settings.endConversation} onChange={(v) => set('endConversation', v)} label="O visitante pode encerrar a conversa" />
            <Switch checked={settings.csat} onChange={(v) => set('csat', v)} label="Pedir a nota do atendimento (1 a 5) ao encerrar" />
          </FormStack>
        </Card>
      )}
      {!creating && tab === 'captain' && inbox && <CaptainInboxCard inboxId={inbox.id} assistantId={inbox.captainAssistantId} onSaved={() => void detail.refetch()} />}
      {(creating || tab === 'appearance') && (
        <Card title="Aparência">
          <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
            <FormStack>
              <Field label="Cor do widget" htmlFor="inbox-color">
                <span className="flex items-center gap-2">
                  <input id="inbox-color" type="color" value={settings.color} onChange={(e) => set('color', e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-border bg-card" />
                  <TextInput aria-label="Cor em hexadecimal" value={settings.color} maxLength={7} onChange={(e) => set('color', e.target.value)} />
                </span>
              </Field>
              <Field label="Posição" htmlFor="inbox-position"><Select id="inbox-position" value={settings.position} options={[{ value: 'right', label: 'Canto direito' }, { value: 'left', label: 'Canto esquerdo' }]} onChange={(e) => set('position', e.target.value as 'left' | 'right')} /></Field>
              <Field label="Botão" htmlFor="inbox-launcher"><Select id="inbox-launcher" value={settings.launcher} options={[{ value: 'standard', label: 'Redondo' }, { value: 'expanded_bubble', label: 'Com texto' }]} onChange={(e) => set('launcher', e.target.value as 'standard' | 'expanded_bubble')} /></Field>
              {settings.launcher === 'expanded_bubble' && <Field label="Texto do botão" htmlFor="inbox-launcher-title"><TextInput id="inbox-launcher-title" value={settings.launcherTitle} maxLength={40} onChange={(e) => set('launcherTitle', e.target.value)} /></Field>}
            </FormStack>
            <WidgetPreview name={name || 'Nova caixa'} settings={settings} />
          </div>
        </Card>
      )}
      {(creating || tab === 'prechat') && (
        <Card title="Formulário inicial">
          <FormStack>
            <Switch checked={settings.preChat.enabled} onChange={(v) => setPre('enabled', v)} label="Pedir os dados antes da primeira mensagem" />
            {settings.preChat.enabled && (
              <>
                <Field label="Mensagem do formulário" htmlFor="inbox-pre-message"><Textarea id="inbox-pre-message" rows={2} value={settings.preChat.message} maxLength={300} onChange={(e) => setPre('message', e.target.value)} /></Field>
                {(['name', 'email', 'phone'] as const).map((f) => (
                  <Field key={f} label={f === 'name' ? 'Nome' : f === 'email' ? 'E-mail' : 'Celular'} htmlFor={`inbox-pre-${f}`}>
                    <Select id={`inbox-pre-${f}`} value={settings.preChat[f]} options={FIELD_MODES} onChange={(e) => setPre(f, e.target.value as FieldMode)} />
                  </Field>
                ))}
              </>
            )}
          </FormStack>
        </Card>
      )}
      {(creating || tab === 'hours') && (
        <Card title="Horário de atendimento">
          <FormStack>
            <Switch checked={settings.hours.enabled} onChange={(v) => set('hours', { ...settings.hours, enabled: v })} label="Usar horário de atendimento (fora dele, o widget mostra a mensagem de ausência)" />
            {settings.hours.enabled && (
              <>
                {WEEK_DAYS.map((d) => {
                  const range = settings.hours.days[d.key];
                  const update = (next?: [string, string]) => {
                    const days = { ...settings.hours.days };
                    if (next) days[d.key] = next;
                    else delete days[d.key];
                    set('hours', { ...settings.hours, days });
                  };
                  return (
                    <div key={d.key} className="flex flex-wrap items-center gap-3">
                      <span className="w-28"><Switch checked={!!range} onChange={(v) => update(v ? ['09:00', '18:00'] : undefined)} label={d.label} /></span>
                      {range && (
                        <span className="flex items-center gap-2 text-sm">
                          <TextInput aria-label={`${d.label}: abre`} type="time" value={range[0]} onChange={(e) => update([e.target.value, range[1]])} />
                          até
                          <TextInput aria-label={`${d.label}: fecha`} type="time" value={range[1]} onChange={(e) => update([range[0], e.target.value])} />
                        </span>
                      )}
                    </div>
                  );
                })}
                <Field label="Fuso horário" htmlFor="inbox-tz"><TextInput id="inbox-tz" value={settings.hours.timezone} onChange={(e) => set('hours', { ...settings.hours, timezone: e.target.value })} /></Field>
              </>
            )}
            <Field label="Mensagem de ausência" htmlFor="inbox-away" hint="Respondida automaticamente fora do horário, no máximo uma vez a cada 12 horas por conversa."><Textarea id="inbox-away" rows={3} value={settings.awayMessage} maxLength={1000} onChange={(e) => set('awayMessage', e.target.value)} /></Field>
          </FormStack>
        </Card>
      )}
      {(creating || tab === 'install') && (
        <Card title="Instalação e segurança">
          <FormStack>
            {inbox?.script && (
              <Field label="Script do widget" hint="Cole antes de </body> em cada site. Um mesmo script serve para vários sites e apps.">
                <div className="flex flex-col gap-2">
                  <CodeBlock wrap label="Script do widget">{inbox.script}</CodeBlock>
                  <CopyButton text={inbox.script} label="Copiar o script" message="Script copiado." />
                </div>
              </Field>
            )}
            <Field label="Domínios permitidos" htmlFor="inbox-domains" hint="Um por linha (https://orvya.net, *.orvya.net). Vazio: o widget funciona em qualquer site.">
              <Textarea id="inbox-domains" rows={3} value={domains} onChange={(e) => setDomains(e.target.value)} />
            </Field>
            {!creating && (
              <>
                <Switch checked={!!inbox?.allowMobileWebview} onChange={(v) => void save({ allowMobileWebview: v })} label="Aceitar o widget em WebView de app (iOS e Android)" />
                <Field label="Segredo da verificação de identidade (HMAC)" hint="O seu servidor calcula HMAC-SHA256(identificador, segredo) e manda em identifierHash no setUser.">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-muted px-2 py-1 text-xs break-all">{inbox?.hmacSecret}</code>
                    <CopyButton text={inbox?.hmacSecret} iconOnly label="Copiar o segredo" message="Segredo copiado." />
                    <Button size="sm" variant="outline" onClick={() => void rotate()}>Gerar outro</Button>
                  </div>
                </Field>
                <Switch checked={!!inbox?.hmacMandatory} onChange={(v) => void save({ hmacMandatory: v })} label="Exigir a verificação de identidade (recusa setUser sem o HMAC certo)" />
                <Switch checked={settings.linkOrvyaUsers} onChange={(v) => set('linkOrvyaUsers', v)} label="O identificador é o usuário do Orvya (caixa do app.orvya.net): liga a conversa ao cadastro" />
              </>
            )}
          </FormStack>
        </Card>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={creating ? 'Nova caixa de website' : inbox?.name}
        subtitle={creating ? 'Um widget de chat para os seus sites e apps, com as conversas no Atendimento.' : 'Caixa de website (widget)'}
        back={<BackLink to={supportInboxesPath()} label="Caixas de entrada" />}
        actions={!creating && <Button variant="outline" icon={<Icon name="trash-alt" />} onClick={() => void remove()}>Excluir</Button>}
      />
      {!creating && <Tabs items={TABS} value={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} ariaLabel="Ajustes da caixa" className="mb-4" />}
      {!creating && inbox && !inbox.enabled && <Banner tone="warning" className="mb-4">Caixa desligada: o widget não aparece nos sites e apps.</Banner>}
      <div className="flex flex-col gap-4">
        {form}
        <div className="flex justify-end">
          <Button loading={saving} disabled={!name.trim()} onClick={() => void save()}>{creating ? 'Criar caixa' : 'Salvar'}</Button>
        </div>
      </div>
    </>
  );
}
