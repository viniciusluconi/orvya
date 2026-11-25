import { useEditorGuard } from '@/lib/useEditorGuard';
import { RemoteUpdateNotice } from '@/components/RemoteUpdateNotice';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Banner, Button, Card, EmptyState, Field, FormRow, IconButton, MoneyInput, PageHeader, Select, Skeleton, Switch, Tabs, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { billingPath } from '../../paths';
import { NoticesPanel } from './NoticesPanel';
import { PublicNewsPanel } from './PublicNewsPanel';
import { VpsPanel } from '../system/VpsPanel';

interface SettingItem {
  value: Record<string, unknown> | null;
  source: 'env' | 'db' | 'default';
  updatedAt: string | null;
  updatedBy: string | null;
}
type FieldType = 'text' | 'number' | 'money' | 'bool' | 'list' | 'lines' | 'textarea' | 'plan' | 'videos';
interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  hint?: string;
  placeholder?: string;
  /** Campo novo: só aparece quando o servidor já devolve a chave (o painel é publicado antes da API nova). */
  whenServerHas?: boolean;
}
interface Section {
  key: string;
  title: string;
  description?: string;
  fields: FieldDef[];
}

const SECTIONS: Section[] = [
  {
    key: 'app.general',
    title: 'Contato da plataforma',
    fields: [
      { name: 'supportEmail', label: 'E-mail de contato da plataforma', type: 'text', hint: 'Cadastrado no Asaas para receber os alertas das notificações de pagamento. O atendimento aos usuários é feito por e-mail (suporte@orvya.net).' },
    ],
  },
  {
    key: 'signup',
    title: 'Cadastro e teste grátis',
    description: 'O teste grátis usa um plano comercial. Planos e condições legados são preservados; o término não cria cobrança automática.',
    fields: [
      { name: 'enabled', label: 'Cadastro público de escritórios habilitado', type: 'bool' },
      { name: 'trialEnabled', label: 'Oferecer teste grátis no cadastro público', type: 'bool' },
      { name: 'trialDays', label: 'Duração do teste grátis (dias)', type: 'number' },
      { name: 'trialPlanCode', label: 'Plano comercial oferecido durante o teste', type: 'plan' },
      { name: 'trialFallbackPlanCode', label: 'Ao terminar o teste', type: 'plan', hint: 'Vazio: solicitar contratação e manter consulta aos dados. Alternativa: oferta gratuita permanente, se existir no catálogo.' },
    ],
  },
  {
    key: 'support.links',
    title: 'Central de ajuda',
    description: 'Vídeos de apoio exibidos na Central de ajuda do aplicativo.',
    fields: [
      { name: 'videos', label: 'Vídeos', type: 'videos' },
    ],
  },
  {
    key: 'billing.general',
    title: 'Cobrança',
    fields: [
      { name: 'firstDueDays', label: 'Dias até o 1º vencimento', type: 'number' },
      { name: 'minProrationValue', label: 'Valor mínimo da cobrança proporcional', type: 'money' },
      { name: 'fine', label: 'Multa por atraso (%)', type: 'number' },
      { name: 'interest', label: 'Juros ao mês (%)', type: 'number' },
      { name: 'sendInvoiceEmails', label: 'Enviar e-mails próprios de fatura', type: 'bool' },
      { name: 'asaasNotifyPayer', label: 'Notificações do provedor de pagamentos ao pagador', type: 'bool' },
    ],
  },
  { key: 'billing.reconcile', title: 'Conferência com o provedor', fields: [{ name: 'autoFix', label: 'Corrigir divergências automaticamente', type: 'bool' }] },
  {
    key: 'billing.webhookIps',
    title: 'Origem das notificações de pagamento',
    description: 'Opcional. Com uma lista preenchida, só as notificações vindas destes endereços são aceitas.',
    fields: [
      { name: 'asaas', label: 'Endereços IP do Asaas (um por linha; em branco aceita todos)', type: 'lines', hint: 'Aceita um endereço ou uma faixa, como 203.0.113.0/24.' },
      { name: 'efi', label: 'Endereços IP da Efí (um por linha; em branco aceita todos)', type: 'lines', hint: 'Aceita um endereço ou uma faixa, como 203.0.113.0/24.' },
    ],
  },
  {
    key: 'security',
    title: 'Segurança',
    fields: [
      { name: 'impersonationMaxMinutes', label: 'Duração máxima do acesso de atendimento (minutos, 15–240)', type: 'number' },
      { name: 'loginIpMax', label: 'Tentativas de login permitidas por endereço de rede', type: 'number' },
      { name: 'loginIpWindowMinutes', label: 'Período considerado nas tentativas de login (minutos)', type: 'number' },
      { name: 'superadminIpAllowlist', label: 'Endereços IP autorizados a abrir este painel (um por linha; em branco libera todos)', type: 'lines', hint: 'Seu endereço atual precisa estar na lista ao salvar.' },
    ],
  },
  {
    key: 'retention',
    title: 'Por quanto tempo guardar os dados',
    fields: [
      { name: 'auditDays', label: 'Histórico de alterações (dias, 180–3650)', type: 'number' },
      { name: 'webhookDays', label: 'Notificações de pagamento (dias)', type: 'number' },
      { name: 'exportDays', label: 'Exportações (dias)', type: 'number' },
      { name: 'supportDays', label: 'Conversas do Atendimento, com os arquivos (dias depois da última mensagem, 30–3650)', type: 'number', whenServerHas: true },
    ],
  },
  {
    key: 'public.tools',
    title: 'Ferramentas públicas do site',
    description: 'Ligue só depois de publicar a Política de Privacidade que descreve a busca pela OAB. Com ela desligada, o site mostra "Disponível em breve".',
    fields: [
      { name: 'oabPreviewEnabled', label: 'Busca "Veja seus processos pela OAB" ligada', type: 'bool' },
      { name: 'oabPreviewDailyCap', label: 'Buscas novas por dia (fora do cache de 24 h)', type: 'number' },
    ],
  },
  {
    key: 'maintenance',
    title: 'Manutenção',
    description: 'Durante a manutenção, todos os usuários veem a mensagem abaixo no aplicativo. Com o bloqueio, só administradores da plataforma conseguem entrar.',
    fields: [
      { name: 'enabled', label: 'Modo manutenção', type: 'bool' },
      { name: 'message', label: 'Mensagem exibida aos usuários', type: 'textarea' },
      { name: 'blockNonAdminLogin', label: 'Impedir a entrada de quem não é administrador da plataforma', type: 'bool' },
    ],
  },
];

/**
 * Abas: geral (contato, cadastro e teste grátis), comunicação (avisos, faixas e Central de ajuda), segurança (e retenção),
 * manutenção e servidor. As regras de cobrança ficam em Cobranças › Regras.
 */
const SETTING_TABS = [
  { key: 'general', label: 'Geral', sections: ['app.general', 'signup'] },
  { key: 'communication', label: 'Comunicação', sections: ['support.links', 'public.tools'] },
  { key: 'security', label: 'Segurança', sections: ['security', 'retention'] },
  { key: 'maintenance', label: 'Manutenção', sections: ['maintenance'] },
  { key: 'server', label: 'Servidor', sections: [] as string[] },
];
/** Endereços antigos das abas (`?tab=identity`, `signup`, `support`) continuam abrindo a aba equivalente. */
const LEGACY_TABS: Record<string, string> = { identity: 'general', signup: 'general', support: 'communication' };

function toForm(f: FieldDef, v: unknown): unknown {
  if (f.type === 'list') return Array.isArray(v) ? v.join(', ') : '';
  if (f.type === 'lines') return Array.isArray(v) ? v.join('\n') : '';
  if (f.type === 'bool') return !!v;
  if (f.type === 'videos') return Array.isArray(v) ? v : [];
  return v === null || v === undefined ? '' : String(v);
}
function fromForm(f: FieldDef, v: unknown): unknown {
  if (f.type === 'list') return String(v ?? '').split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
  if (f.type === 'lines') return String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (f.type === 'number') return v === '' ? null : Number(String(v).replace(',', '.'));
  if (f.type === 'money') return v === '' || v === null ? null : Number(v);
  if (f.type === 'plan' || f.type === 'text' || f.type === 'textarea') return v === '' ? null : v;
  return v;
}

function SettingCard({ section, item, plans }: { section: Section; item?: SettingItem; plans: { value: string; label: string; free?: boolean }[] }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const env = item?.source === 'env';
  const served = item?.value ?? {};
  const fields = section.fields.filter((f) => !f.whenServerHas || f.name in served);
  const init = () => Object.fromEntries(fields.map((f) => [f.name, toForm(f, item?.value?.[f.name])]));
  const [state, setState] = useState<Record<string, unknown>>(init);
  useEffect(() => { if (!editor.dirty) { editor.hydrate(); setState(init()); } }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMutation({
    mutationFn: () => {
      const value: Record<string, unknown> = { ...(item?.value ?? {}) };
      for (const f of fields) value[f.name] = fromForm(f, state[f.name]);
      return api.put(`/superadmin/settings/${encodeURIComponent(section.key)}`, { value });
    },
    onMutate: () => toast.loading('Salvando configuração…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Configuração salva.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'settings'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const disabled = (section.key.startsWith('billing.') ? !perms.canBilling : !perms.canWrite) || env;
  const set = (k: string, v: unknown) => setState((s) => ({ ...s, [k]: v }));
  const editor = useEditorGuard(state, m.isPending, true, item?.value);
  const startingMaintenance = section.key === 'maintenance' && !!state.enabled && !item?.value?.enabled;
  const save = async () => {
    if (startingMaintenance && !(await confirm({ title: 'Ativar o modo manutenção?', message: `Todos os usuários verão o aviso no aplicativo.${state.blockNonAdminLogin ? ' Quem não é administrador da plataforma não conseguirá entrar.' : ''}`, confirmLabel: 'Ativar manutenção' }))) return;
    m.mutate();
  };
  return (
    <Card
      id={`setting-${section.key}`}
      title={<>{section.title}{editor.dirty && <span className="muted small"> · Alterações não salvas</span>}</>}
      meta={
        <span>
          {section.description ? `${section.description} ` : ''}
          {env ? 'Definido no arquivo de configuração do servidor.' : item?.updatedAt ? `Atualizado em ${dateTime(item.updatedAt)}.` : item?.source === 'default' ? 'Valores padrão.' : ''}
        </span>
      }
    >
      <RemoteUpdateNotice visible={editor.remoteChanged} onReview={() => void editor.close(() => { editor.hydrate(); setState(init()); })} />
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <FormRow>
          {fields.map((f) => {
            const id = `${section.key}-${f.name}`;
            const { hint } = f;
            if (f.type === 'bool')
              return (
                <div key={f.name} className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-3">
                  <Switch checked={!!state[f.name]} onChange={(v) => set(f.name, v)} disabled={disabled} label={f.label} />
                  <Badge tone={state[f.name] ? (section.key === 'maintenance' ? 'caution' : 'success') : 'danger'}>{state[f.name] ? 'Ativado' : 'Desativado'}</Badge>
                </div>
              );
            if (f.type === 'videos') {
              const vids = (state[f.name] as { title: string; url: string }[]) ?? [];
              return (
                <Field key={f.name} label={f.label}>
                  <div className="stack-sm">
                    {vids.map((v, i) => (
                      <div key={i} className="row flex-nowrap max-sm:flex-wrap">
                        <TextInput aria-label="Título do vídeo" className="max-sm:basis-full" placeholder="Título" value={v.title} disabled={disabled} onChange={(e) => set(f.name, vids.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                        <TextInput aria-label="URL do vídeo" className="max-sm:flex-1" placeholder="https://" value={v.url} disabled={disabled} onChange={(e) => set(f.name, vids.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                        {!disabled && (
                          <IconButton label="Remover vídeo" onClick={() => set(f.name, vids.filter((_, j) => j !== i))}>
                            <Icon name="delete" />
                          </IconButton>
                        )}
                      </div>
                    ))}
                    {!disabled && (
                      <div>
                        <Button variant="link" size="sm" icon={<Icon name="add" />} onClick={() => set(f.name, [...vids, { title: '', url: '' }])}>
                          Adicionar vídeo
                        </Button>
                      </div>
                    )}
                  </div>
                </Field>
              );
            }
            return (
              <Field key={f.name} label={f.label} hint={hint} htmlFor={id}>
                {f.type === 'plan' ? (
                  <Select id={id} value={String(state[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} disabled={disabled || (f.name === 'trialFallbackPlanCode' && !perms.canBilling)} placeholder={f.name === 'trialFallbackPlanCode' ? 'Solicitar contratação e manter consulta aos dados' : 'Selecione'} options={f.name === 'trialFallbackPlanCode' ? plans.filter(p => p.free) : plans} />
                ) : f.type === 'money' ? (
                  <MoneyInput id={id} value={String(state[f.name] ?? '') || null} onChange={(v) => set(f.name, v ?? '')} disabled={disabled} />
                ) : f.type === 'textarea' || f.type === 'lines' ? (
                  <Textarea id={id} rows={3} value={String(state[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} disabled={disabled} placeholder={f.placeholder} />
                ) : (
                  <TextInput
                    id={id}
                    type="text"
                    inputMode={f.type === 'number' ? 'decimal' : undefined}
                    value={String(state[f.name] ?? '')}
                    onChange={(e) => set(f.name, e.target.value)}
                    disabled={disabled}
                    placeholder={f.placeholder}
                  />
                )}
              </Field>
            );
          })}
        </FormRow>
        {perms.canWrite && !env && (
          <div className="form-actions">
            <Button variant="outline" disabled={m.isPending} onClick={() => void editor.close(() => { editor.hydrate(); setState(init()); })}>Cancelar</Button>
            <Button type="submit" loading={m.isPending}>
              Salvar
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

export default function SettingsPage() {
  const perms = useSaPerms();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hash } = useLocation();
  const legacySection = hash.replace('#setting-', '');
  const requested = searchParams.get('tab') ?? '';
  const wanted = LEGACY_TABS[requested] ?? requested;
  const q = useQuery({ queryKey: ['sa', 'settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Record<string, SettingItem>>('/superadmin/settings', undefined, { signal }) });
  const plansQ = useQuery({ queryKey: ['sa', 'options', 'plans'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ code: string; name: string; isActive: boolean; prices?: { cycle: string; value: string }[] }[]>('/superadmin/options/plans', undefined, { signal }) });
  const plans = (plansQ.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.code, label: p.name, free: p.prices?.some(price => price.cycle === 'MONTHLY' && Number(price.value) === 0) }));
  if ((requested === 'billing' || legacySection.startsWith('billing.')) && perms.canBillingRead) return <Navigate to={billingPath('rules')} replace />;
  const available = SETTING_TABS.filter(group => group.key === 'server' ? perms.canOperations : (group.key === 'communication' && perms.canPlatform) || group.sections.some(key => !!q.data?.[key]));
  const tab = available.find(t => t.key === wanted)?.key ?? available.find(t => t.sections.includes(legacySection))?.key ?? available[0]?.key ?? 'general';
  return (
    <>
      <PageHeader title="Configurações" subtitle={<>Contato, cadastro, comunicação, segurança, manutenção e servidor da plataforma.{perms.canBillingRead && <> As regras de cobrança ficam em <Link to={billingPath('rules')}>Cobranças › Regras</Link>.</>}</>} />
      {q.data && !available.length && <EmptyState illustration="lock" title="Seu acesso não inclui configurações" description="Peça a um administrador com acesso à área de Plataforma ou de Operação." />}
      {plansQ.isError && <div className="mb-4"><Banner tone="warning">Não foi possível carregar os planos. Os campos de plano ficam sem opções até a página ser atualizada.</Banner></div>}
      {available.length > 0 && <Tabs ariaLabel="Seções de configuração" className="mb-5" items={available} value={tab} onChange={key => setSearchParams(previous => {
        const next = new URLSearchParams(previous);
        next.set('tab', key);
        return next;
      }, { replace: true })} />}
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Skeleton count={10} height={24} />
      ) : (
        <div>
          {available.map(group => (
            <div key={group.key} hidden={tab !== group.key} role="region" aria-label={group.label}>
              <div className="stack">
                {tab === 'communication' && group.key === 'communication' && perms.canPlatform && <PublicNewsPanel />}
                {group.key === 'communication' && perms.canPlatform && <NoticesPanel />}
                {group.key === 'server' && perms.canOperations && tab === 'server' && <VpsPanel />}
                {SECTIONS.filter(section => group.sections.includes(section.key) && !!q.data[section.key]).map(section => (
                  <SettingCard key={section.key} section={section} item={q.data[section.key]} plans={plans} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function FinancialSettings() {
  const q = useQuery({ queryKey: ['sa', 'settings'], queryFn: () => api.get<Record<string, SettingItem>>('/superadmin/settings') });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={4} />;
  return <div className="stack">{SECTIONS.filter(s => ['billing.general', 'billing.reconcile', 'billing.webhookIps'].includes(s.key) && !!q.data[s.key]).map(section => <SettingCard key={section.key} section={section} item={q.data[section.key]} plans={[]} />)}</div>;
}
