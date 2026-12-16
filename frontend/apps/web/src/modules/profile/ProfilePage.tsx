import { Input as FileInput } from '@orvya/ui/shadcn/input';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useDraftGuard } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import type { z } from 'zod';
import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { RemoteUpdateNotice } from '@/components/RemoteUpdateNotice';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Icon,
  Avatar,
  Banner,
  Button,
  Card,
  Checkbox,
  CopyButton,
  Field,
  Modal,
  type IconName,
  PageHeader,
  RadioGroup,
  Select,
  Skeleton,
  Tabs,
  TextInput,
  Tooltip,
  masks,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { cn } from '@orvya/ui/lib/utils';
import {
  emailPrefEnabled,
  profileSchema,
  pushPrefEnabled,
  TIMEZONE_OPTIONS,
  type ProfileInput,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY, useMe, useRefreshMe } from '@/lib/auth';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { useOdsignEnabled } from '@/modules/odsign/api';
import { AppleCalendarIcon, GoogleCalendarIcon, OutlookIcon } from '@/components/CalendarBrandIcons';
import { GoogleLinkCard } from './GoogleLinkCard';
import { AppleLinkCard } from './AppleLinkCard';
import { PasswordModal } from './PasswordModal';
import { PhoneModal } from './PhoneModal';

type TabKey = 'identification' | 'notifications' | 'calendar' | 'security' | 'privacy';
const TABS: { key: TabKey; label: string; icon: ReactNode }[] = [
  { key: 'identification', label: 'Identificação', icon: <Icon name="circle-user" /> },
  { key: 'notifications', label: 'Notificações', icon: <Icon name="bell" /> },
  { key: 'calendar', label: 'Agenda', icon: <Icon name="calendar-alt" /> },
  { key: 'security', label: 'Segurança', icon: <Icon name="lock" /> },
  { key: 'privacy', label: 'Privacidade', icon: <Icon name="shield-check" /> },
];
const PrivacyTab = lazy(() => import('./PrivacyTab'));

/** Meu perfil (doc 01 §3.20): Identificação | Notificações | Agenda | Segurança | Privacidade. */
export default function ProfilePage() {
  const { tab = 'identification' } = useParams();
  if (!TABS.some((t) => t.key === tab)) return <Navigate to="/app/profile/identification" replace />;
  return (
    <>
      <PageHeader title="Meu perfil" />
      <Tabs<TabKey>
        value={tab as TabKey}
        items={TABS}
        ariaLabel="Seções do perfil"
        renderLink={(item, props, content) => (
          <Link {...props} to={`/app/profile/${item.key}`}>
            {content}
          </Link>
        )}
      />
      {/* Todas as abas usam toda a largura da página (12/12/2026; antes, no máximo 880 px). */}
      <div className="flex flex-col gap-6 pt-5">
        {tab === 'identification' && <IdentificationTab />}
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'security' && <SecurityTab />}
        {tab === 'privacy' && (
          <Suspense fallback={<Skeleton count={2} />}>
            <PrivacyTab />
          </Suspense>
        )}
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
  const [photoV, setPhotoV] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);
  const photoHintId = useId();
  const { register, handleSubmit, reset, setError, formState } = useForm<
    z.input<typeof profileSchema>,
    unknown,
    ProfileInput
  >({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: me.user.name, nickname: me.user.nickname ?? '' },
  });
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
  const phone = me.user.phone ? masks.phone(me.user.phone) : null;
  const askRemovePhoto = async () => {
    if (
      await confirm({
        title: 'Remover foto',
        message: 'Deseja remover a foto do perfil?',
        confirmLabel: 'Remover',
        danger: true,
      })
    )
      removePhoto.mutate();
  };
  return (
    // Dois cartões lado a lado (12/12/2026), como na Segurança: o perfil (foto e nome, com Salvar no rodapé) e os dados
    // de contato e acesso, cada um numa linha com a ação à direita. No celular, um embaixo do outro.
    <div className="grid gap-6 md:grid-cols-2">
      <form className="min-w-0" onSubmit={handleSubmit((v) => save.mutate(v), onInvalid(toast))}>
        <Card
          title="Perfil"
          icon={<Icon name="circle-user" />}
          wrapperClassName="h-full"
          className="h-full"
          footer={
            <div className="ml-auto flex gap-2">
              <Button
                disabled={save.isPending || !formState.isDirty}
                variant="cancel"
                onClick={() =>
                  profileDraft.close(() => reset({ name: me.user.name, nickname: me.user.nickname ?? '' }))
                }
              >
                Cancelar
              </Button>
              <Button type="submit" loading={save.isPending} disabled={!formState.isDirty}>
                Salvar
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              {/* O avatar também envia a foto (a câmera aparece no hover e no foco); os botões ao lado deixam as ações
                  visíveis sem depender do hover. */}
              <Tooltip content={photoLabel}>
                {/* Atalho só do mouse: fora do teclado e dos leitores de tela, que usam o botão ao lado. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden
                  aria-busy={upload.isPending || undefined}
                  disabled={upload.isPending}
                  onClick={() => fileRef.current?.click()}
                  className="group/photo relative block size-18 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-progress"
                >
                  <Avatar
                    name={me.user.name}
                    src={me.user.hasPhoto ? `/api/v1/me/photo?v=${photoV}` : undefined}
                    decorative
                    tooltip={false}
                    className="size-18"
                    fallbackClassName="text-[26px]"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      'absolute inset-0 flex items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100 motion-reduce:transition-none',
                      upload.isPending && 'opacity-100',
                    )}
                  >
                    {upload.isPending ? <Spinner className="size-5" /> : <Icon name="camera" size="md" />}
                  </span>
                </button>
              </Tooltip>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{me.user.name}</div>
                  <div id={photoHintId} className="text-xs text-muted-foreground">
                    JPG, PNG ou WEBP de até 5 MB.
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-describedby={photoHintId}
                    loading={upload.isPending}
                    onClick={() => fileRef.current?.click()}
                  >
                    {photoLabel}
                  </Button>
                  {me.user.hasPhoto && (
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={removePhoto.isPending}
                      onClick={askRemovePhoto}
                    >
                      Remover
                    </Button>
                  )}
                </div>
              </div>
              <FileInput
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(ev) => {
                  const f = ev.target.files?.[0];
                  if (f && (!f.type.startsWith('image/') || f.size > 5 * 1024 * 1024))
                    toast.error('Escolha uma imagem de até 5 MB.');
                  else if (f) upload.mutate(f);
                  ev.target.value = '';
                }}
              />
            </div>
            <Field label="Nome" required htmlFor="p-name" error={e.name?.message}>
              <TextInput id="p-name" {...register('name')} invalid={!!e.name} />
            </Field>
            <input type="hidden" id="p-nick" {...register('nickname')} />
          </div>
        </Card>
      </form>
      <Card title="Contato e acesso" icon={<Icon name="id-card" />} className="h-full">
        {/* Uma linha por dado: ícone, nome e valor à esquerda e a ação à direita, sempre no mesmo lugar. */}
        <ul className="m-0 flex list-none flex-col p-0">
          <AccessRow
            icon="envelope"
            label="E-mail"
            value={me.user.email}
            hint="Para alterar, procure o suporte."
          />
          <AccessRow
            icon="mobile"
            label="Celular"
            value={phone ?? <span className="text-muted-foreground">Não informado</span>}
            action={
              !me.impersonation && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={phone ? 'Alterar celular' : 'Informar celular'}
                  onClick={() => setPhoneOpen(true)}
                >
                  {phone ? 'Alterar' : 'Informar'}
                </Button>
              )
            }
          />
          <AccessRow
            icon="key"
            label="Senha"
            value={<span aria-label="Senha definida">••••••••</span>}
            action={
              <Button variant="outline" size="sm" aria-label="Alterar senha" onClick={() => setPw(true)}>
                Alterar
              </Button>
            }
          />
        </ul>
      </Card>
      {/* Fora do formulário do perfil: o envio dos modais (portal) não pode subir até o "Salvar" do perfil. */}
      {pw && <PasswordModal onClose={() => setPw(false)} />}
      {phoneOpen && <PhoneModal onClose={() => setPhoneOpen(false)} />}
    </div>
  );
}

/** Linha de Contato e acesso: ícone, rótulo e valor (com observação opcional) à esquerda; a ação à direita. */
function AccessRow({
  icon,
  label,
  value,
  hint,
  action,
}: {
  icon: IconName;
  label: string;
  value: ReactNode;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon name={icon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-sm text-foreground [overflow-wrap:anywhere]">{value}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      {action}
    </li>
  );
}

// ---------------- Notificações ----------------
type Prefs = Record<string, any>;
interface Pref {
  key: string;
  label: string;
  /** Ícone do bloco (12/12/2026). */
  icon: IconName;
  hint?: string;
  options: { value: string; label: string }[];
  read: (p: Prefs) => string;
  write: (v: string) => Prefs;
  extra?: (p: Prefs, set: (patch: Prefs) => void) => ReactNode;
  /** Chaves do push no app do iPhone (coluna Celular). Sem elas, o aviso não vai ao celular (os e-mails diários). */
  push?: string[];
}
const BOTH = { value: 'EMAIL_AND_ALERTS', label: 'Receber por email e na área de notificações' };
const ALERTS = { value: 'ALERTS_ONLY', label: 'Receber apenas na área de notificações' };
const NONE = { value: 'NONE', label: 'Não receber nem por email nem na área de notificações' };
const RECEIVE = { value: 'ON', label: 'Receber na área de notificações' };
const NOT_RECEIVE = { value: 'OFF', label: 'Não receber' };
const channel = (keys: string[], withNone = false): Pick<Pref, 'options' | 'read' | 'write' | 'push'> => ({
  push: keys,
  options: withNone ? [BOTH, ALERTS, NONE] : [BOTH, ALERTS],
  read: (p) =>
    keys.every((k) => emailPrefEnabled(p.email, k))
      ? 'EMAIL_AND_ALERTS'
      : withNone && keys.every((k) => p.inApp?.[k] === false)
        ? 'NONE'
        : 'ALERTS_ONLY',
  write: (v) => ({
    email: Object.fromEntries(keys.map((k) => [k, v === 'EMAIL_AND_ALERTS'])),
    inApp: Object.fromEntries(keys.map((k) => [k, v !== 'NONE'])),
  }),
});
const toggle = (key: string, onLabel = RECEIVE.label): Pick<Pref, 'options' | 'read' | 'write' | 'push'> => ({
  push: [key],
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
    icon: 'monitor-cloud',
    label: 'Andamentos',
    hint: 'Novos andamentos dos processos monitorados.',
    ...channel(['movements']),
    extra: (p, set) => (
      <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
        <span className="text-sm text-muted-foreground">Além dos meus processos, incluir:</span>
        <Checkbox
          label="Processos que sou envolvido"
          checked={!!p.movementsScope?.involved}
          onCheckedChange={(checked) => set({ movementsScope: { involved: checked === true } })}
        />
        <Checkbox
          label="Todos os processos públicos do escritório"
          checked={!!p.movementsScope?.allPublic}
          onCheckedChange={(checked) => set({ movementsScope: { allPublic: checked === true } })}
        />
      </div>
    ),
  },
  {
    key: 'events',
    icon: 'calendar-alt',
    label: 'Eventos da agenda',
    hint: 'Eventos, audiências e prazos dos quais você participa.',
    ...channel(['events', 'hearings', 'deadlines']),
  },
  {
    key: 'publications',
    icon: 'bullhorn',
    label: 'Publicações',
    hint: 'Novas publicações e intimações dos diários.',
    ...channel(['publications'], true),
  },
  {
    key: 'financial',
    icon: 'dollar-sign',
    label: 'Financeiro',
    hint: 'Faturas vencidas e honorários de êxito a cobrar quando o processo é encerrado.',
    ...toggle('financial'),
  },
  {
    key: 'billPaid',
    icon: 'receipt',
    label: 'Pagamentos de boletos',
    ...toggle('billPaid', 'Receber notificações quando boletos emitidos forem pagos'),
  },
  // Vem ligada: só na área de notificações (e no celular), um aviso por evento.
  {
    key: 'clientViewed',
    icon: 'eye',
    label: 'Cliente visualizou',
    hint: 'Boleto ou fatura aberta, envelope do ODSign visualizado e documento baixado no Portal do Cliente.',
    ...toggle('clientViewed'),
  },
  // Vem ligada: todos recebem os envelopes do escritório, inclusive os enviados por outra pessoa ou direto no ODSign.
  {
    key: 'odsign',
    icon: 'odsign',
    label: 'Assinatura digital (ODSign)',
    hint: 'Envelopes concluídos, recusados, anulados ou expirados, de todo o escritório.',
    ...toggle('odsign'),
  },
  {
    key: 'dailyDigest',
    icon: 'sun',
    label: 'Compromissos do dia (agenda)',
    hint: 'Resumo diário, às 7h, dos compromissos em aberto do dia.',
    ...daily('dailyDigest'),
  },
  {
    key: 'dailyReport',
    icon: 'moon',
    label: 'Relatório do dia (agenda)',
    hint: 'Resumo diário, às 19h, das atividades do dia cumpridas, não cumpridas e pendentes.',
    ...daily('dailyReport'),
  },
  {
    key: 'overdueTasks',
    icon: 'clock',
    label: 'Tarefas atrasadas',
    hint: 'Resumo diário, às 7h, das atividades em aberto que já venceram.',
    ...channel(['overdueTasks']),
  },
  {
    key: 'tasks',
    icon: 'user-check',
    label: 'Tarefas delegadas',
    hint: 'Quando alguém delegar uma tarefa para você.',
    ...channel(['tasks']),
  },
  {
    key: 'comments',
    icon: 'comments',
    label: 'Comentários e menções',
    hint: 'Quando alguém mencionar você ou comentar em processo ou atendimento seu ou que você segue.',
    ...channel(['comments'], true),
  },
  {
    key: 'consultationWaiting',
    icon: 'user-clock',
    label: 'Atendimento aguardando o cliente',
    hint: 'Atendimento seu sem retorno do cliente depois do prazo do escritório.',
    ...toggle('consultationWaiting'),
  },
  // Campanhas do Orvya pelo Hostinger Reach: vem ligada; desligar descadastra o contato no Reach na sincronização seguinte.
  {
    key: 'news',
    icon: 'lightbulb',
    label: 'Novidades e dicas do Orvya',
    hint: 'E-mails ocasionais sobre recursos novos, dicas de uso e conteúdos para escritórios. Dá para sair a qualquer momento pelo link do próprio e-mail.',
    options: [{ value: 'ON', label: 'Receber por email' }, NOT_RECEIVE],
    read: (p) => (emailPrefEnabled(p.email, 'news') ? 'ON' : 'OFF'),
    write: (v) => ({ email: { news: v === 'ON' } }),
  },
];

// O push só sai do aviso gravado na área de notificações: desligada ali, a opção do celular fica indisponível.
const pushOff = (p: Prefs, keys: string[]) => keys.every((k) => p.inApp?.[k] === false);
const pushOn = (p: Prefs, keys: string[]) =>
  !pushOff(p, keys) && keys.every((k) => pushPrefEnabled(p.push, k));

const deepMerge = (a: Prefs, b: Prefs): Prefs => {
  const out: Prefs = { ...a };
  for (const [k, v] of Object.entries(b))
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object'
        ? deepMerge(a[k], v)
        : v;
  return out;
};

interface PreferencesDto {
  timezone: string;
  notificationPrefs: Prefs;
  widgetsConfig: Record<string, boolean>;
}

/** Aviso quando os e-mails do Orvya para o endereço da conta estão voltando (endereço bloqueado por devolução). */
function EmailBounceNotice() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me', 'email-status'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ blocked: boolean; reason?: string; detail?: string | null; since?: string }>(
        '/me/email-status',
        undefined,
        { signal },
      ),
  });
  const release = useMutation({
    mutationFn: () => api.post('/me/email-status/release'),
    onMutate: () => toast.loading('Liberando o seu e-mail…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Pronto. Os próximos e-mails do Orvya voltam a ser enviados.', { id });
      void qc.invalidateQueries({ queryKey: ['me', 'email-status'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!q.data?.blocked) return null;
  return (
    <Banner tone="danger" title="Os e-mails do Orvya para o seu endereço estão voltando">
      <p className="m-0">
        O servidor do seu e-mail recusou as últimas mensagens
        {q.data.reason === 'SOFT_BOUNCE' ? ' (caixa cheia ou indisponível)' : ''}, e os avisos por e-mail
        foram pausados. Confira o endereço em Identificação ou libere o espaço da caixa e tente de novo.
      </p>
      <Button
        className="mt-3"
        size="sm"
        variant="outline"
        loading={release.isPending}
        onClick={() => release.mutate()}
      >
        Já corrigi, voltar a enviar
      </Button>
    </Banner>
  );
}

function NotificationsTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const odsignEnabled = useOdsignEnabled();
  const prefs = PREFS.filter((p) => p.key !== 'odsign' || odsignEnabled);
  const q = useQuery({
    queryKey: ['me', 'preferences'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PreferencesDto>('/me/preferences', undefined, { signal }),
  });
  const [draft, setDraft] = useState<Prefs | null>(null);
  useEffect(() => {
    if (q.data && !editor.dirty) {
      editor.hydrate();
      setDraft(q.data.notificationPrefs ?? {});
    }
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
  const discard = () =>
    editor.close(() => {
      editor.hydrate();
      setDraft(q.data?.notificationPrefs ?? {});
    });
  return (
    // Um bloco por aviso (12/12/2026), como nas outras abas: ícone e nome no título, o "Celular" (push no app do
    // iPhone) à direita na mesma linha e as opções de recebimento no corpo. Salvar e Cancelar valem para todos.
    <>
      <EmailBounceNotice />
      <RemoteUpdateNotice visible={editor.remoteChanged} onReview={() => void discard()} />
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {prefs.map((p) => (
          <Card
            key={p.key}
            title={p.label}
            icon={<Icon name={p.icon} />}
            meta={p.hint}
            className="h-full"
            action={
              p.push && (
                <Tooltip content="Receber também no app do celular">
                  <span>
                    <Checkbox
                      aria-label={`${p.label}: receber no celular`}
                      label="Celular"
                      checked={pushOn(draft, p.push)}
                      disabled={pushOff(draft, p.push)}
                      onCheckedChange={(checked) =>
                        set({ push: Object.fromEntries(p.push!.map((k) => [k, checked === true])) })
                      }
                    />
                  </span>
                </Tooltip>
              )
            }
          >
            <RadioGroup
              vertical
              ariaLabel={p.label}
              name={`pref-${p.key}`}
              value={p.read(draft)}
              onChange={(v) => set(p.write(v))}
              options={p.options}
            />
            {p.extra?.(draft, set)}
          </Card>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button disabled={save.isPending || !editor.dirty} variant="cancel" onClick={() => void discard()}>
          Cancelar
        </Button>
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Salvar
        </Button>
      </div>
    </>
  );
}

// ---------------- Agenda ----------------
/** Fuso horário e feed iCal da agenda: no Meu perfil e em Configurações › Integrações. */
export function CalendarTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ['me', 'preferences'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PreferencesDto>('/me/preferences', undefined, { signal }),
  });
  const ical = useQuery({
    queryKey: ['me', 'ical'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ url: string; webcalUrl: string }>('/me/ical-url', undefined, { signal }),
  });
  const [tz, setTz] = useState('');
  useEffect(() => {
    if (prefs.data && !editor.dirty) {
      editor.hydrate();
      setTz(prefs.data.timezone);
    }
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
  const editor = useEditorGuard(tz, saveTz.isPending, true, prefs.data?.timezone);
  if (prefs.isError) return <ErrorCard error={prefs.error} onRetry={() => prefs.refetch()} />;
  const tzOptions =
    TIMEZONE_OPTIONS.some((o) => o.value === tz) || !tz
      ? TIMEZONE_OPTIONS
      : [...TIMEZONE_OPTIONS, { value: tz, label: tz }];
  return (
    <>
      <Card title="Fuso horário">
        <RemoteUpdateNotice
          visible={editor.remoteChanged}
          onReview={() =>
            void editor.close(() => {
              editor.hydrate();
              setTz(prefs.data?.timezone ?? '');
            })
          }
        />
        <div className="row" style={{ alignItems: 'flex-end' }}>
          {/* No celular o seletor ocupa a linha toda e os botões descem; lado a lado, sobrava pouco para o nome do fuso.
              O título do cartão já nomeia o campo: o rótulo fica só para os leitores de tela. */}
          <div className="spacer max-sm:basis-full">
            <Select
              id="tz"
              aria-label="Fuso horário"
              value={tz}
              onChange={(e) => setTz(e.target.value)}
              options={tzOptions}
            />
          </div>
          <Button
            variant="cancel"
            disabled={saveTz.isPending}
            onClick={() =>
              editor.close(() => {
                editor.hydrate();
                setTz(prefs.data?.timezone ?? '');
              })
            }
          >
            Cancelar
          </Button>
          <Button
            loading={saveTz.isPending}
            disabled={!tz || tz === prefs.data?.timezone}
            onClick={() => saveTz.mutate()}
          >
            Salvar
          </Button>
        </div>
      </Card>
      {/* Três blocos do mesmo tamanho, um por calendário (12/12/2026), lado a lado a partir de 1024 px; abaixo disso, um
          embaixo do outro. O "Passo a passo" de cada um fica na linha do título, à direita, e abre num modal. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          title="Google Agenda"
          icon={<GoogleCalendarIcon />}
          meta="Somente leitura."
          // Passo a passo na linha do título, à direita (12/12/2026; o "Gerar novo link" saiu a pedido do dono).
          action={
            <StepsModalButton
              calendar="Google Agenda"
              icon={<GoogleCalendarIcon />}
              note="O Google atualiza a agenda periodicamente: os compromissos podem levar algumas horas para aparecer."
              steps={[
                {
                  title: 'Copie o link',
                  text: (
                    <>
                      No bloco Google Agenda, clique em <strong>Copiar</strong>.
                    </>
                  ),
                },
                {
                  title: 'Abra o Google Agenda',
                  text: (
                    <>
                      No computador, acesse <strong>calendar.google.com</strong>.
                    </>
                  ),
                },
                {
                  title: 'Adicione pelo URL',
                  text: (
                    <>
                      No menu lateral, ao lado de <strong>Outras agendas</strong>, clique em{' '}
                      <strong>+</strong> e escolha <strong>Do URL</strong>.
                    </>
                  ),
                },
                {
                  title: 'Cole e confirme',
                  text: (
                    <>
                      Cole o link e clique em <strong>Adicionar agenda</strong>.
                    </>
                  ),
                },
              ]}
            />
          }
          className="h-full"
        >
          {ical.isError ? (
            <ErrorCard error={ical.error} onRetry={() => ical.refetch()} />
          ) : ical.isLoading ? (
            <Skeleton height={40} />
          ) : (
            <div className="stack-sm">
              <div className="flex items-center gap-2 max-md:flex-col max-md:items-stretch [&>:first-child]:flex-1">
                <TextInput
                  value={ical.data?.url ?? ''}
                  readOnly
                  aria-label="Link do feed iCal"
                  onFocus={(e) => e.target.select()}
                />
                <CopyButton
                  variant="default"
                  disabled={!ical.data?.url}
                  text={ical.data?.url}
                  message="Link copiado."
                />
              </div>
            </div>
          )}
        </Card>
        <Card
          title="Apple Calendar"
          icon={<AppleCalendarIcon />}
          meta="No Mac, no iPhone e no iPad."
          action={
            <StepsModalButton
              calendar="Apple Calendar"
              icon={<AppleCalendarIcon />}
              note="O Calendário atualiza a assinatura periodicamente."
              steps={[
                {
                  title: 'Abra no Calendário',
                  text: (
                    <>
                      No Mac, no iPhone ou no iPad, clique em <strong>Adicionar ao Apple Calendar</strong>.
                    </>
                  ),
                },
                {
                  title: 'Confirme a assinatura',
                  text: (
                    <>
                      O Calendário pergunta se você quer assinar a agenda: clique em <strong>Assinar</strong>.
                    </>
                  ),
                },
                { title: 'Pronto', text: 'A agenda do Orvya passa a aparecer na lista de calendários.' },
              ]}
            />
          }
          className="h-full"
        >
          <div>
            <Button
              variant="outline"
              disabled={!ical.data}
              onClick={() => (window.location.href = ical.data!.webcalUrl)}
            >
              Adicionar ao Apple Calendar
            </Button>
          </div>
        </Card>
        <Card
          title="Outlook"
          icon={<OutlookIcon />}
          meta="No Outlook na web."
          className="h-full"
          action={
            <StepsModalButton
              calendar="Outlook"
              icon={<OutlookIcon />}
              note="A Microsoft atualiza a agenda periodicamente: os compromissos podem levar algumas horas para aparecer."
              steps={[
                {
                  title: 'Abra o Outlook',
                  text: (
                    <>
                      Clique em <strong>Adicionar ao Outlook</strong>: o Outlook na web abre em outra aba, já
                      com o link da sua agenda.
                    </>
                  ),
                },
                { title: 'Entre na sua conta', text: 'Se for pedido, entre com a sua conta da Microsoft.' },
                { title: 'Confirme', text: 'Confirme a inclusão da agenda.' },
              ]}
            />
          }
        >
          <div>
            <Button
              variant="outline"
              disabled={!ical.data}
              onClick={() =>
                window.open(
                  `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(ical.data!.url)}&name=${encodeURIComponent('Agenda Orvya')}`,
                  '_blank',
                  'noopener',
                )
              }
            >
              Adicionar ao Outlook
            </Button>
          </div>
        </Card>
      </div>
      <Banner tone="gray">Não compartilhe este link: quem o tiver vê seus compromissos.</Banner>
    </>
  );
}

/**
 * "Passo a passo" de um calendário (12/12/2026): o botão, na linha do título do bloco, abre os passos num modal, numerados
 * em círculos ligados por uma linha, cada um com um título curto e a explicação; o aviso final fica num quadro neutro.
 */
function StepsModalButton({
  calendar,
  icon,
  steps,
  note,
}: {
  calendar: string;
  icon: ReactNode;
  steps: { title: string; text: ReactNode }[];
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="link" size="sm" onClick={() => setOpen(true)}>
        Passo a passo
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="narrow"
        title={
          <span className="flex items-center gap-2 [&>svg]:size-5">
            {icon}
            {calendar}
          </span>
        }
        description={`Como ver a agenda do Orvya no ${calendar}.`}
        footer={<Button onClick={() => setOpen(false)}>Entendi</Button>}
      >
        <div className="flex flex-col gap-5">
          <ol className="m-0 flex list-none flex-col p-0">
            {steps.map((step, index) => (
              <li key={step.title} className="relative flex gap-3 pb-5 last:pb-0">
                {/* Linha que liga um passo ao seguinte, do centro do círculo até o próximo. */}
                {index < steps.length - 1 && (
                  <span
                    aria-hidden
                    className="absolute top-8 bottom-0 left-3.5 w-px -translate-x-1/2 bg-border"
                  />
                )}
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary tabular-nums"
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="text-sm font-medium text-foreground">
                    <span className="sr-only">Passo {index + 1}: </span>
                    {step.title}
                  </div>
                  <div className="text-sm text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
                    {step.text}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          {note && <Banner tone="gray">{note}</Banner>}
        </div>
      </Modal>
    </>
  );
}

// ---------------- Segurança ----------------
// Sem o bloco "Sessões ativas" desde 12/12/2026, a pedido do dono.
function SecurityTab() {
  const [pw, setPw] = useState(false);
  return (
    // Dois blocos por linha (12/12/2026), com a mesma altura na linha; no celular, um embaixo do outro.
    <div className="grid gap-6 md:grid-cols-2">
      <Card
        title="Senha"
        icon={<Icon name="key" />}
        meta="Ao alterar a senha, as demais sessões são encerradas."
        className="h-full"
      >
        <Button variant="outline" onClick={() => setPw(true)}>
          Alterar senha atual
        </Button>
      </Card>
      <GoogleLinkCard className="h-full" />
      <AppleLinkCard className="h-full" />
      {pw && <PasswordModal onClose={() => setPw(false)} />}
    </div>
  );
}
