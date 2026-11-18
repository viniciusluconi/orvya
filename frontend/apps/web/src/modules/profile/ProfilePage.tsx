import { Input as FileInput } from '@orvya/ui/shadcn/input';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useDraftGuard } from '@orvya/ui';
import { copyText } from '@/lib/clipboard';
import { ErrorCard } from '@/components/ErrorCard';
import type { z } from 'zod';
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { RemoteUpdateNotice } from '@/components/RemoteUpdateNotice';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Icon, Avatar, Badge, Banner, Button, Card, Checkbox, Field, FormRow, IconButton, PageHeader, RadioGroup, Select, Skeleton, Tabs, TextInput, Tooltip, masks, useConfirm, useToast,
} from '@orvya/ui';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { cn } from '@orvya/ui/lib/utils';
import { emailPrefEnabled, profileSchema, TIMEZONE_OPTIONS, type ProfileInput } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY, useMe, useRefreshMe } from '@/lib/auth';
import { dateTime, relative } from '@/lib/format';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { runBulkItems } from '@/lib/bulkSelection';
import { useOdsignEnabled } from '@/modules/odsign/api';
import { GoogleLinkCard } from './GoogleLinkCard';
import { PasswordModal } from './PasswordModal';
import { PhoneModal } from './PhoneModal';
import { describeUserAgent } from './ua';
import { WhatsAppConsentCard } from './WhatsAppConsent';

type TabKey = 'identification' | 'notifications' | 'calendar' | 'security' | 'privacy';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'identification', label: 'Identificação' },
  { key: 'notifications', label: 'Notificações' },
  { key: 'calendar', label: 'Agenda' },
  { key: 'security', label: 'Segurança' },
  { key: 'privacy', label: 'Privacidade' },
];
const PrivacyTab = lazy(() => import('./PrivacyTab'));

/** Meu perfil (doc 01 §3.20): Identificação | Notificações | Agenda | Segurança | Privacidade. */
export default function ProfilePage() {
  const { tab = 'identification' } = useParams();
  if (!TABS.some((t) => t.key === tab)) return <Navigate to="/app/profile/identification" replace />;
  return (
    <>
      <PageHeader title="Meu perfil" />
      <Tabs<TabKey> value={tab as TabKey} items={TABS} ariaLabel="Seções do perfil" renderLink={(item, props, content) => <Link {...props} to={`/app/profile/${item.key}`}>{content}</Link>} />
      <div className="flex max-w-[880px] flex-col gap-6 pt-5">
        {tab === 'identification' && <IdentificationTab />}
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'security' && <SecurityTab />}
        {tab === 'privacy' && <Suspense fallback={<Skeleton count={2} />}><PrivacyTab /></Suspense>}
      </div>
    </>
  );
}

// ---------------- Identificação ----------------
function IdentificationTab() {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const refreshMe = useRefreshMe();
  const [pw, setPw] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  // A troca do celular depende do SMS+ ligado (o código chega por SMS).
  const sms = useQuery({ queryKey: ['public', 'settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ smsVerificationEnabled?: boolean }>('/public/settings', undefined, { signal }), retry: false });
  const phoneVerified = !!(me.user.phone && me.user.phoneVerifiedAt);
  const [photoV, setPhotoV] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);
  const photoHintId = useId();
  const { register, handleSubmit, reset, setError, formState } = useForm<z.input<typeof profileSchema>, unknown, ProfileInput>({ resolver: zodResolver(profileSchema), defaultValues: { name: me.user.name, nickname: me.user.nickname ?? '' } });
  const save = useMutation({
    mutationFn: (v: ProfileInput) => api.put('/me/profile', v),
    onMutate: () => toast.loading('Salvando perfil…'),
    onSuccess: (_data, values, id) => {
      profileDraft.commit();
      reset(values);
      toast.success('Perfil atualizado.', { id });
      refreshMe();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const upload = useMutation({
    mutationFn: (f: File) => {
      const fd = new FormData();
      fd.append('file', f);
      return api.upload('/me/photo', fd);
    },
    onMutate: () => toast.loading('Enviando foto…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Foto atualizada.', { id });
      setPhotoV(Date.now());
      refreshMe();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const removePhoto = useMutation({
    mutationFn: () => api.del('/me/photo'),
    onMutate: () => toast.loading('Removendo foto…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Foto removida.', { id });
      refreshMe();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const profileDraft = useDraftGuard(formState.isDirty, save.isPending);
  // Só reage a mudança real do perfil: ao abrir, os valores já vieram em `defaultValues` e o reset apagaria o que foi digitado.
  const synced = useRef(`${me.user.name}|${me.user.nickname}`);
  useEffect(() => {
    const current = `${me.user.name}|${me.user.nickname}`;
    if (current === synced.current) return;
    synced.current = current;
    if (!formState.isDirty) reset({ name: me.user.name, nickname: me.user.nickname ?? '' });
  }, [me.user.name, me.user.nickname, reset]);
  const e = formState.errors;
  const photoLabel = me.user.hasPhoto ? 'Alterar foto' : 'Enviar foto';
  return (
    <>
    <form className="stack" onSubmit={handleSubmit((v) => save.mutate(v), onInvalid(toast))}>
      <Card title="Foto do perfil">
        <div className="flex flex-wrap items-center gap-5">
          {/* O avatar é o próprio botão de envio: a câmera aparece no hover (e no foco); o "x" no canto remove a foto. */}
          <div className="relative size-[90px] shrink-0">
            <Tooltip content={photoLabel}>
              <button
                type="button"
                aria-label={photoLabel}
                aria-describedby={photoHintId}
                aria-busy={upload.isPending || undefined}
                disabled={upload.isPending}
                onClick={() => fileRef.current?.click()}
                className="group/photo relative block size-full rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-progress"
              >
                <Avatar name={me.user.name} src={me.user.hasPhoto ? `/api/v1/me/photo?v=${photoV}` : undefined} decorative tooltip={false} className="size-[90px]" fallbackClassName="text-[34px]" />
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-0 flex items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100 motion-reduce:transition-none',
                    upload.isPending && 'opacity-100',
                  )}
                >
                  {upload.isPending ? <Spinner role={undefined} aria-label={undefined} className="size-6" /> : <Icon name="photo_camera" size="lg" />}
                </span>
              </button>
            </Tooltip>
            {me.user.hasPhoto && (
              <IconButton
                label="Remover foto"
                variant="default"
                icon={<Icon name="close" />}
                loading={removePhoto.isPending}
                className="absolute right-0 bottom-0 size-7 rounded-full bg-black text-white ring-2 ring-card hover:bg-black/85 active:bg-black/85 dark:bg-white dark:text-black dark:hover:bg-white/85 dark:active:bg-white/85 [&_:is(svg,[data-symbol])]:size-4"
                onClick={async () => {
                  if (await confirm({ title: 'Remover foto', message: 'Deseja remover a foto do perfil?', confirmLabel: 'Remover', danger: true })) removePhoto.mutate();
                }}
              />
            )}
          </div>
          <FileInput
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              if (f && (!f.type.startsWith('image/') || f.size > 5 * 1024 * 1024)) toast.error('Escolha uma imagem de até 5 MB.'); else if (f) upload.mutate(f);
              ev.target.value = '';
            }}
          />
          <span id={photoHintId} className="muted">JPG, PNG ou WEBP de até 5 MB.</span>
        </div>
      </Card>
      <Card title="Informações pessoais" footer={<>
        <Button disabled={save.isPending} variant="outline" onClick={() => profileDraft.close(() => reset({ name: me.user.name, nickname: me.user.nickname ?? '' }))}>
          Cancelar
        </Button>
        <Button type="submit" loading={save.isPending}>
          Salvar
        </Button>
      </>}>
        <FormRow>
          <Field label="Nome" required htmlFor="p-name" error={e.name?.message}>
            <TextInput id="p-name" {...register('name')} invalid={!!e.name} />
          </Field>
          <input type="hidden" id="p-nick" {...register('nickname')} />
        </FormRow>
      </Card>
      <Card title="Conta">
        <FormRow>
          <Field label="Email" htmlFor="p-email" hint="Para alterar o e-mail de acesso, procure o suporte do Orvya.">
            <TextInput id="p-email" value={me.user.email} readOnly disabled />
          </Field>
          <Field label="Senha">
            <div>
              <Button variant="link" onClick={() => setPw(true)}>
                Alterar senha atual
              </Button>
            </div>
          </Field>
        </FormRow>
        <FormRow>
          <Field label="Celular" hint={sms.data?.smsVerificationEnabled ? 'Recebe por SMS os códigos de acesso e de recuperação de senha.' : 'A confirmação e a troca do celular ficam disponíveis quando o envio de SMS estiver ativo.'}>
            <div className="flex flex-wrap items-center gap-2">
              <span>{me.user.phone ? masks.phone(me.user.phone) : 'Não informado'}</span>
              {me.user.phone && <Badge tone={phoneVerified ? 'success' : 'warning'}>{phoneVerified ? 'Confirmado' : 'Não confirmado'}</Badge>}
              {sms.data?.smsVerificationEnabled && !me.impersonation && (
                <Button variant="link" onClick={() => setPhoneOpen(true)}>
                  {phoneVerified ? 'Alterar celular' : 'Confirmar celular'}
                </Button>
              )}
            </div>
          </Field>
        </FormRow>
      </Card>

      {pw && <PasswordModal onClose={() => setPw(false)} />}
    </form>
    {/* Fora do formulário do perfil: o envio do modal (portal) não pode subir até o "Salvar" do perfil. */}
    {phoneOpen && <PhoneModal onClose={() => setPhoneOpen(false)} />}
    </>
  );
}

// ---------------- Notificações ----------------
type Prefs = Record<string, any>;
interface Pref {
  key: string;
  label: string;
  hint?: string;
  options: { value: string; label: string }[];
  read: (p: Prefs) => string;
  write: (v: string) => Prefs;
  extra?: (p: Prefs, set: (patch: Prefs) => void) => ReactNode;
}
const BOTH = { value: 'EMAIL_AND_ALERTS', label: 'Receber por email e na área de notificações' };
const ALERTS = { value: 'ALERTS_ONLY', label: 'Receber apenas na área de notificações' };
const NONE = { value: 'NONE', label: 'Não receber nem por email nem na área de notificações' };
const RECEIVE = { value: 'ON', label: 'Receber na área de notificações' };
const NOT_RECEIVE = { value: 'OFF', label: 'Não receber' };
const channel = (keys: string[], withNone = false): Pick<Pref, 'options' | 'read' | 'write'> => ({
  options: withNone ? [BOTH, ALERTS, NONE] : [BOTH, ALERTS],
  read: (p) => (keys.every((k) => emailPrefEnabled(p.email, k)) ? 'EMAIL_AND_ALERTS' : withNone && keys.every((k) => p.inApp?.[k] === false) ? 'NONE' : 'ALERTS_ONLY'),
  write: (v) => ({
    email: Object.fromEntries(keys.map((k) => [k, v === 'EMAIL_AND_ALERTS'])),
    inApp: Object.fromEntries(keys.map((k) => [k, v !== 'NONE'])),
  }),
});
const toggle = (key: string, onLabel = RECEIVE.label): Pick<Pref, 'options' | 'read' | 'write'> => ({
  options: [{ value: 'ON', label: onLabel }, NOT_RECEIVE],
  read: (p) => (p.inApp?.[key] === false ? 'OFF' : 'ON'),
  write: (v) => ({ inApp: { [key]: v === 'ON' } }),
});
// E-mails diários da agenda: só por e-mail, com a frequência escolhida (dias úteis por padrão, como no backend).
const daily = (key: string): Pick<Pref, 'options' | 'read' | 'write'> => ({
  options: [
    { value: 'EVERY_DAY', label: 'Receber por email todos os dias' },
    { value: 'BUSINESS_DAYS', label: 'Receber por email apenas em dias úteis' },
    { value: 'NONE', label: 'Não receber' },
  ],
  read: (p) => p[key] ?? 'BUSINESS_DAYS',
  write: (v) => ({ [key]: v }),
});
const PREFS: Pref[] = [
  {
    key: 'movements',
    label: 'Notificações › Andamentos',
    hint: 'Novos andamentos dos processos monitorados.',
    ...channel(['movements']),
    extra: (p, set) => (
      <div className="stack-sm" style={{ marginTop: 'var(--space-3)' }}>
        <span className="muted">Além dos meus processos, incluir as notificações de:</span>
        <Checkbox label="Processos que sou envolvido" checked={!!p.movementsScope?.involved} onCheckedChange={(checked) => set({ movementsScope: { involved: (checked === true) } })} />
        <Checkbox label="Todos os processos públicos do escritório" checked={!!p.movementsScope?.allPublic} onCheckedChange={(checked) => set({ movementsScope: { allPublic: (checked === true) } })} />
      </div>
    ),
  },
  { key: 'events', label: 'Eventos da agenda', hint: 'Eventos, audiências e prazos dos quais você participa.', ...channel(['events', 'hearings', 'deadlines']) },
  { key: 'publications', label: 'Publicações', ...channel(['publications'], true) },
  { key: 'financial', label: 'Financeiro', hint: 'Faturas vencidas e honorários de êxito a cobrar quando o processo é encerrado.', ...toggle('financial') },
  { key: 'billPaid', label: 'Pagamentos de boletos', ...toggle('billPaid', 'Receber notificações quando boletos emitidos forem pagos') },
  // Vem ligada: todos recebem os envelopes do escritório, inclusive os enviados por outra pessoa ou direto no ODSign.
  { key: 'odsign', label: 'Assinaturas eletrônicas (ODSign)', hint: 'Envelopes concluídos, recusados, anulados ou expirados, de todo o escritório.', ...toggle('odsign') },
  { key: 'dailyDigest', label: 'Compromissos do dia (agenda)', hint: 'Resumo diário, às 7h, dos compromissos em aberto do dia, com os detalhes e as observações de cada um.', ...daily('dailyDigest') },
  { key: 'dailyReport', label: 'Relatório do dia (agenda)', hint: 'Resumo diário, às 19h, das atividades do dia cumpridas, não cumpridas e pendentes.', ...daily('dailyReport') },
  { key: 'overdueTasks', label: 'Tarefas atrasadas', hint: 'Resumo diário, às 7h, das atividades em aberto que já venceram.', ...channel(['overdueTasks']) },
  { key: 'tasks', label: 'Tarefas delegadas', hint: 'Quando alguém delegar uma tarefa para você.', ...channel(['tasks']) },
  { key: 'comments', label: 'Comentários nas atividades', hint: 'Novos comentários nas atividades em que você é responsável, autor ou envolvido, e menções a você.', ...toggle('comments') },
];

const deepMerge = (a: Prefs, b: Prefs): Prefs => {
  const out: Prefs = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? deepMerge(a[k], v) : v;
  return out;
};

interface PreferencesDto {
  timezone: string;
  notificationPrefs: Prefs;
  widgetsConfig: Record<string, boolean>;
}

function NotificationsTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const odsignEnabled = useOdsignEnabled();
  const prefs = PREFS.filter((p) => p.key !== 'odsign' || odsignEnabled);
  const q = useQuery({ queryKey: ['me', 'preferences'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PreferencesDto>('/me/preferences', undefined, { signal }) });
  const [draft, setDraft] = useState<Prefs | null>(null);
  useEffect(() => {
    if (q.data && !editor.dirty) { editor.hydrate(); setDraft(q.data.notificationPrefs ?? {}); }
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<PreferencesDto>('/me/preferences', { notificationPrefs: draft }),
    onMutate: () => toast.loading('Salvando preferências de notificação…'),
    onSuccess: (d, _v, id) => {
      qc.setQueryData(['me', 'preferences'], d);
      qc.invalidateQueries({ queryKey: ME_KEY });
      editor.commit();
      toast.success('Preferências de notificação salvas.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard(draft, save.isPending, true, q.data?.notificationPrefs);
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (!draft) return <Skeleton count={6} height={40} />;
  const set = (patch: Prefs) => setDraft((d) => deepMerge(d ?? {}, patch));
  return (
    <>
      <Card footer={<>
        <Button disabled={save.isPending} variant="outline" onClick={() => editor.close(() => { editor.hydrate(); setDraft(q.data?.notificationPrefs ?? {}); })}>
          Cancelar
        </Button>
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Salvar
        </Button>
      </>}>
        <RemoteUpdateNotice visible={editor.remoteChanged} onReview={() => void editor.close(() => { editor.hydrate(); setDraft(q.data?.notificationPrefs ?? {}); })} />
        <div className="flex flex-col">
          {prefs.map((p) => (
            <div key={p.key} className="grid grid-cols-[260px_minmax(0,1fr)] gap-5 border-b border-border py-4 last:border-b-0 max-md:grid-cols-1 max-md:gap-2">
              <div className="font-normal">
                {p.label}
                {p.hint && <div className="mt-0.5 text-sm font-normal text-muted-foreground">{p.hint}</div>}
              </div>
              <div>
                <RadioGroup vertical ariaLabel={p.label} name={`pref-${p.key}`} value={p.read(draft)} onChange={(v) => set(p.write(v))} options={p.options} />
                {p.extra?.(draft, set)}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <WhatsAppConsentCard />
    </>
  );
}

// ---------------- Agenda ----------------
/** Fuso horário e feed iCal da agenda: no Meu perfil e em Configurações › Integrações. */
export function CalendarTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ['me', 'preferences'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PreferencesDto>('/me/preferences', undefined, { signal }) });
  const ical = useQuery({ queryKey: ['me', 'ical'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ url: string; webcalUrl: string }>('/me/ical-url', undefined, { signal }) });
  const [tz, setTz] = useState('');
  const [steps, setSteps] = useState(false);
  useEffect(() => {
    if (prefs.data && !editor.dirty) { editor.hydrate(); setTz(prefs.data.timezone); }
  }, [prefs.data]);
  const saveTz = useMutation({
    mutationFn: () => api.put<PreferencesDto>('/me/preferences', { timezone: tz }),
    onMutate: () => toast.loading('Salvando fuso horário…'),
    onSuccess: (d, _v, id) => {
      qc.setQueryData(['me', 'preferences'], d);
      qc.invalidateQueries({ queryKey: ME_KEY });
      editor.commit();
      toast.success('Fuso horário atualizado.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const rotate = useMutation({
    mutationFn: () => api.post<{ url: string; webcalUrl: string }>('/me/ical-url/rotate'),
    onMutate: () => toast.loading('Gerando novo link…'),
    onSuccess: (d, _v, id) => {
      qc.setQueryData(['me', 'ical'], d);
      toast.success('Novo link gerado. Atualize a assinatura nos seus calendários.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard(tz, saveTz.isPending, true, prefs.data?.timezone);
  const copy = () => { if (ical.data?.url) return copyText(ical.data.url, toast, 'Link copiado.'); };
  if (prefs.isError) return <ErrorCard error={prefs.error} onRetry={() => prefs.refetch()} />;
  const tzOptions = TIMEZONE_OPTIONS.some((o) => o.value === tz) || !tz ? TIMEZONE_OPTIONS : [...TIMEZONE_OPTIONS, { value: tz, label: tz }];
  return (
    <>
      <Card title="Fuso horário" meta="O fuso horário influencia os compromissos da agenda.">
        <RemoteUpdateNotice visible={editor.remoteChanged} onReview={() => void editor.close(() => { editor.hydrate(); setTz(prefs.data?.timezone ?? ''); })} />
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Fuso horário" htmlFor="tz" className="spacer">
            <Select id="tz" value={tz} onChange={(e) => setTz(e.target.value)} options={tzOptions} />
          </Field>
          <Button variant="outline" disabled={saveTz.isPending} onClick={() => editor.close(() => { editor.hydrate(); setTz(prefs.data?.timezone ?? ''); })}>Cancelar</Button>
          <Button loading={saveTz.isPending} disabled={!tz || tz === prefs.data?.timezone} onClick={() => saveTz.mutate()}>
            Salvar
          </Button>
        </div>
      </Card>
      <Card title="Orvya com Google Calendar" meta="Assine sua agenda do Orvya no Google Calendar. Os calendários externos são somente leitura.">
        {ical.isError ? <ErrorCard error={ical.error} onRetry={() => ical.refetch()} /> : ical.isLoading ? (
          <Skeleton height={40} />
        ) : (
          <div className="stack-sm">
            <div className="flex items-center gap-2 max-md:flex-col max-md:items-stretch [&>:first-child]:flex-1">
              <TextInput value={ical.data?.url ?? ''} readOnly aria-label="Link do feed iCal" onFocus={(e) => e.target.select()} />
              <Button icon={<Icon name="content_copy" />} disabled={!ical.data?.url} onClick={copy}>
                Copiar
              </Button>
            </div>
            <div className="row">
              <Button variant="link" size="sm" onClick={() => setSteps((v) => !v)} aria-expanded={steps}>
                {steps ? 'Ocultar passo a passo' : 'Exibir passo a passo'}
              </Button>
              <span className="spacer" />
              <Button
                variant="link"
                size="sm"
                icon={<Icon name="refresh" />}
                loading={rotate.isPending}
                onClick={async () => {
                  if (await confirm({ title: 'Gerar novo link', message: 'O link atual deixará de funcionar e será necessário assinar novamente nos seus calendários.', confirmLabel: 'Gerar novo link' })) rotate.mutate();
                }}
              >
                Gerar novo link
              </Button>
            </div>
            {steps && (
              <ol className="m-0 flex flex-col gap-1 pl-6 text-sm">
                <li>Clique em <strong>Copiar</strong> para copiar o link da sua agenda.</li>
                <li>Abra o Google Calendar no computador (calendar.google.com).</li>
                <li>No menu lateral, ao lado de <strong>Outras agendas</strong>, clique em <strong>+</strong> e escolha <strong>Do URL</strong>.</li>
                <li>Cole o link copiado e clique em <strong>Adicionar agenda</strong>.</li>
                <li>A atualização é feita pelo Google periodicamente (pode levar algumas horas).</li>
              </ol>
            )}
          </div>
        )}
      </Card>
      <Card title="Orvya com Apple Calendar ou Outlook" meta="Clique para assinar diretamente no aplicativo de calendário do seu dispositivo.">
        <div className="row">
          <Button variant="outline" disabled={!ical.data} onClick={() => (window.location.href = ical.data!.webcalUrl)}>
            Apple Calendar
          </Button>
          <Button variant="outline" disabled={!ical.data} onClick={() => window.open(`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(ical.data!.url)}&name=${encodeURIComponent('Agenda Orvya')}`, '_blank', 'noopener')}>
            Outlook
          </Button>
        </div>
      </Card>
      <Banner tone="gray">Não compartilhe este link: qualquer pessoa com ele pode visualizar seus compromissos. Se necessário, gere um novo link.</Banner>
    </>
  );
}

// ---------------- Segurança ----------------
interface SessionRow {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

function SecurityTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [pw, setPw] = useState(false);
  const q = useQuery({ queryKey: ['auth', 'sessions'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<SessionRow[]>('/auth/sessions', undefined, { signal }) });
  const revoke = useMutation({
    mutationFn: (ids: string[]) => runBulkItems(ids, (id) => api.del(`/auth/sessions/${id}`)),
    onMutate: (ids) => toast.loading(ids.length > 1 ? 'Encerrando as outras sessões…' : 'Encerrando sessão…'),
    onSuccess: ({ succeeded, failed }, ids, id) => {
      const reason = failed.length ? errorMessage(failed[0].error) : undefined;
      if (!failed.length) toast.success(ids.length > 1 ? 'As outras sessões foram encerradas.' : 'Sessão encerrada.', { id });
      else if (succeeded.length) toast.warning(`${succeeded.length} de ${succeeded.length + failed.length} sessões encerradas; ${failed.length} ${failed.length === 1 ? 'continua ativa' : 'continuam ativas'}.`, { id, description: reason });
      else toast.error(reason ?? 'Não foi possível encerrar as sessões.', { id });
      qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const others = (q.data ?? []).filter((x) => !x.current);
  return (
    <>
      <Card title="Senha" meta="Ao alterar a senha, as demais sessões são encerradas.">
        <Button variant="outline" onClick={() => setPw(true)}>
          Alterar senha atual
        </Button>
      </Card>
      <GoogleLinkCard />
      <Card
        title="Sessões ativas"
        meta="Dispositivos conectados à sua conta."
        action={
          others.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              icon={<Icon name="logout" />}
              onClick={async () => {
                if (await confirm({ title: 'Encerrar outras sessões', message: `Encerrar ${others.length} sessão(ões) em outros dispositivos?`, confirmLabel: 'Encerrar', danger: true })) revoke.mutate(others.map((x) => x.id));
              }}
            >
              Encerrar outras sessões
            </Button>
          )
        }
      >
        {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
          <Skeleton count={2} height={40} />
        ) : (
          <div className="flex flex-col">
            {(q.data ?? []).map((x) => (
              <div key={x.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
                <div className="row">
                  <Icon name="desktop_windows" size="md" className="text-muted-foreground" />
                  <div>
                    <div>
                      {describeUserAgent(x.userAgent)} {x.current && <Badge tone="success">Sessão atual</Badge>}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {x.ip ?? 'IP desconhecido'} · último acesso {relative(x.lastSeenAt)} · iniciada em {dateTime(x.createdAt)}
                    </div>
                  </div>
                </div>
                {!x.current && (
                  <Button variant="link" size="sm" onClick={() => revoke.mutate([x.id])}>
                    Encerrar
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      {pw && <PasswordModal onClose={() => setPw(false)} />}
    </>
  );
}
