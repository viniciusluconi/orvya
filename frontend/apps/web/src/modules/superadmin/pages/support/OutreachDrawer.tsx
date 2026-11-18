import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, DescriptionList, EmptyState, Field, FormModal, Icon, Select, Spinner, Switch, TextInput, useConfirm, useToast, type BadgeTone } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { integrationPath } from '../../paths';
import type { OutreachJourney, OutreachSend, OutreachSendStatus, OutreachView } from './types';
import { WaPreview } from './wa';

export const OUTREACH_KEY = ['sa', 'support', 'outreach'] as const;

const TZ = 'America/Sao_Paulo';
const WHEN = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const count = (n: number) => new Intl.NumberFormat('pt-BR').format(n);
const list = (days: number[]) => (days.length > 1 ? `${days.slice(0, -1).join(', ')} e ${days[days.length - 1]}` : String(days[0] ?? ''));

const TEMPLATE_TONE: Record<string, BadgeTone> = { APPROVED: 'success', PENDING: 'warning', IN_APPEAL: 'warning', REJECTED: 'danger', PAUSED: 'warning', DISABLED: 'danger' };
const SEND_STATUS: Record<OutreachSendStatus, { label: string; tone: BadgeTone }> = {
  sent: { label: 'Enviada', tone: 'neutral' },
  delivered: { label: 'Entregue', tone: 'neutral' },
  read: { label: 'Lida', tone: 'success' },
  failed: { label: 'Falhou', tone: 'danger' },
  skipped: { label: 'Pulada', tone: 'warning' },
};
const REPLY: Record<string, string> = { email: 'pediu a fatura por e-mail', paid: 'disse que já pagou', team: 'pediu a equipe', stop: 'pediu para parar', more: 'quer saber mais', text: 'respondeu', reply: 'respondeu' };

/** Situação das mensagens automáticas em poucas palavras (a mesma do botão da lista). */
export function outreachState(s: { enabled: boolean; active: boolean } | null | undefined): { label: string; tone: 'success' | 'warning' | 'neutral' } {
  if (!s || !s.enabled) return { label: 'desligadas', tone: 'neutral' };
  return s.active ? { label: 'ligadas', tone: 'success' } : { label: 'não prontas', tone: 'warning' };
}

interface JourneyForm { enabled: boolean; days: string }
interface Form { enabled: boolean; startHour: string; endHour: string; sundays: boolean; dailyLimit: string; marketingEveryDays: string; journeys: Record<string, JourneyForm> }

const toForm = (v: OutreachView): Form => ({
  enabled: v.settings.enabled,
  startHour: String(v.settings.startHour),
  endHour: String(v.settings.endHour),
  sundays: v.settings.sundays,
  dailyLimit: String(v.settings.dailyLimit),
  marketingEveryDays: String(v.settings.marketingEveryDays),
  journeys: Object.fromEntries(v.journeys.map((j) => [j.key, { enabled: j.enabled, days: j.days ? j.days.join(', ') : '' }])),
});

/** "3, 1" → [1, 3]; null quando tem algo que não é dia. */
function parseDays(text: string, max: number): number[] | null {
  const parts = text.split(/[,;\s]+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const days = parts.map((p) => Number(p));
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > max)) return null;
  return [...new Set(days)].sort((a, b) => a - b).slice(0, 5);
}

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h}h` }));
const END_HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h + 1), label: `${h + 1}h` }));
const DAILY = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? '1 por dia' : `${n} por dia` }));
const EVERY = [3, 5, 7, 10, 14, 21, 30].map((n) => ({ value: String(n), label: `a cada ${n} dias` }));

/**
 * Mensagens automáticas do WhatsApp do Orvya (a estratégia de relacionamento e cobrança): a chave geral, o horário de
 * envio, os limites por número e, por jornada, ligar, os dias, o modelo (e a situação dele na Meta), a prévia e os
 * números de 30 dias; abaixo, os últimos envios. Salvar e rodar agora pedem `platform.write`. As mensagens só saem
 * para quem aceitou no app, com o modelo aprovado.
 */
export function OutreachDrawer({ canEdit, onClose, onOpenConversation }: { canEdit: boolean; onClose: () => void; onOpenConversation?: (id: string) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const view = useQuery({ queryKey: OUTREACH_KEY, queryFn: ({ signal }) => api.get<OutreachView>('/superadmin/support/outreach', undefined, { signal }) });
  const sends = useQuery({ queryKey: [...OUTREACH_KEY, 'sends'], queryFn: ({ signal }) => api.get<{ sends: OutreachSend[] }>('/superadmin/support/outreach/sends', { limit: 50 }, { signal }) });
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (view.data) setForm((f) => f ?? toForm(view.data));
  }, [view.data]);

  const v = view.data;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));
  const setJourney = (key: string, patch: Partial<JourneyForm>) => setForm((f) => (f ? { ...f, journeys: { ...f.journeys, [key]: { ...f.journeys[key], ...patch } } } : f));

  const save = async () => {
    if (!form || !v) return;
    const journeys: Record<string, { enabled: boolean; days?: number[] }> = {};
    const problems: Record<string, string> = {};
    for (const j of v.journeys) {
      const f = form.journeys[j.key];
      if (!f) continue;
      journeys[j.key] = { enabled: f.enabled };
      if (j.days !== null) {
        const days = parseDays(f.days, j.daysMax ?? 30);
        if (!days) problems[`journeys.${j.key}.days`] = `Use dias de 1 a ${j.daysMax ?? 30}, separados por vírgula.`;
        else journeys[j.key].days = days;
      }
    }
    if (Number(form.endHour) <= Number(form.startHour)) problems.endHour = 'O fim do horário precisa ser depois do começo.';
    if (Object.keys(problems).length) {
      setErrors(problems);
      toast.error('Confira os campos destacados.');
      return;
    }
    if (form.enabled && !v.settings.enabled) {
      const ok = await confirm({
        title: 'Ligar as mensagens automáticas?',
        message: 'Elas passam a sair pelo WhatsApp do Orvya para quem aceitou no aplicativo, nas jornadas ligadas, no horário e nos limites definidos, e só com o modelo aprovado pela Meta. Antes de ligar em produção: revise os textos em Integrações › WhatsApp › Modelos e publique a Política de Privacidade com o trecho dos avisos pelo WhatsApp.',
        confirmLabel: 'Ligar as mensagens',
      });
      if (!ok) return;
    }
    setSaving(true);
    setErrors({});
    try {
      const data = await api.put<OutreachView>('/superadmin/support/outreach', {
        enabled: form.enabled, startHour: Number(form.startHour), endHour: Number(form.endHour), sundays: form.sundays,
        dailyLimit: Number(form.dailyLimit), marketingEveryDays: Number(form.marketingEveryDays), journeys,
      });
      queryClient.setQueryData(OUTREACH_KEY, data);
      void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] });
      toast.success(data.settings.enabled ? (data.status.active ? 'Mensagens automáticas ligadas.' : 'Ajustes salvos. As mensagens ainda não saem: confira a situação.') : 'Ajustes salvos. As mensagens automáticas estão desligadas.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const data = await api.post<OutreachView & { result: { sent?: number; failed?: number; skipped?: number | string } }>('/superadmin/support/outreach/run');
      queryClient.setQueryData(OUTREACH_KEY, data);
      void sends.refetch();
      const r = data.result;
      if (typeof r.skipped === 'string') toast.info(`Nada saiu: ${r.skipped}.`);
      else toast.success(`Rodada concluída: ${count(r.sent ?? 0)} enviadas, ${count(r.failed ?? 0)} com falha.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const status = v?.status;
  const overdueDays = v ? v.dunning.overdueNoticeDays : [];
  const journeyDays = (j: OutreachJourney): string | null => {
    if (!v) return null;
    if (j.key === 'invoice_overdue') {
      const regular = v.dunning.enabled && overdueDays.length === 3 ? overdueDays.slice(0, 2) : overdueDays;
      return regular.length ? `Dias de atraso da régua: ${list(regular)}.` : 'A régua de inadimplência não tem dias de aviso.';
    }
    if (j.key === 'suspension_warning') {
      return v.dunning.enabled && overdueDays.length === 3 ? `No ${overdueDays[2]}º dia de atraso (último aviso da régua); suspensão com ${v.dunning.suspendAfterDays} dias.` : 'Sai só com a régua ligada e três dias de aviso.';
    }
    return null;
  };
  const stats = (j: OutreachJourney) => {
    const s = j.stats;
    const parts = [`${count(s.sent)} ${s.sent === 1 ? 'enviada' : 'enviadas'}`, `${count(s.read)} ${s.read === 1 ? 'lida' : 'lidas'}`, `${count(s.replied)} com resposta`];
    if (s.failed) parts.push(`${count(s.failed)} com falha`);
    if (s.skipped) parts.push(`${count(s.skipped)} puladas pelo limite`);
    return `30 dias: ${parts.join(' · ')}`;
  };

  return (
    <FormModal open placement="drawer" size="medium" onClose={onClose} title="Mensagens automáticas" confirmLabel="Salvar" loading={saving} disabled={!canEdit || !form} onConfirm={() => void save()}>
      {view.isLoading && <Spinner />}
      {view.isError && <ErrorCard title="Não foi possível carregar as mensagens automáticas." error={view.error} onRetry={() => void view.refetch()} />}
      {v && form && status && (
        <div className="flex flex-col gap-6">
          {status.enabled && status.issues.length > 0 && (
            <Banner tone="warning" title="As mensagens ainda não saem">
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5">{status.issues.map((i) => <li key={i}>{i}</li>)}</ul>
            </Banner>
          )}

          <section aria-labelledby="outreach-settings" className="flex flex-col gap-4">
            <h3 id="outreach-settings" className="m-0 text-sm font-semibold">Ajustes</h3>
            <Switch checked={form.enabled} disabled={!canEdit} onChange={(on) => set('enabled', on)} label="Enviar as mensagens automáticas pelo WhatsApp do Orvya" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Começa às" htmlFor="outreach-start" hint="Horário de Brasília.">
                <Select id="outreach-start" value={form.startHour} disabled={!canEdit} onChange={(e) => set('startHour', e.target.value)} options={HOURS} />
              </Field>
              <Field label="Termina às" htmlFor="outreach-end" error={errors.endHour}>
                <Select id="outreach-end" value={form.endHour} disabled={!canEdit} onChange={(e) => set('endHour', e.target.value)} options={END_HOURS} />
              </Field>
              <Field label="Avisos por número" htmlFor="outreach-daily" error={errors.dailyLimit} hint="Somando todas as jornadas de conta e cobrança.">
                <Select id="outreach-daily" value={form.dailyLimit} disabled={!canEdit} onChange={(e) => set('dailyLimit', e.target.value)} options={DAILY} />
              </Field>
              <Field label="Marketing por número" htmlFor="outreach-every" error={errors.marketingEveryDays} hint="Nunca no mesmo dia de outro aviso.">
                <Select id="outreach-every" value={form.marketingEveryDays} disabled={!canEdit} onChange={(e) => set('marketingEveryDays', e.target.value)} options={EVERY} />
              </Field>
            </div>
            <Switch checked={form.sundays} disabled={!canEdit} onChange={(on) => set('sundays', on)} label="Enviar também aos domingos" />
            <DescriptionList inline items={[
              ['Situação', status.active ? (status.inWindow ? 'Ligadas, enviando agora' : `Ligadas; envio ${status.window}`) : status.enabled ? 'Ligadas, mas o canal não está pronto' : 'Desligadas'],
              ['Aceites no app', `${count(v.consents.account)} ${v.consents.account === 1 ? 'número' : 'números'} com os avisos da conta · ${count(v.consents.marketing)} com novidades`],
            ]} />
            {canEdit && status.active && (
              <div><Button variant="outline" size="sm" loading={running} onClick={() => void runNow()}><Icon name="send" aria-hidden />Rodar agora</Button></div>
            )}
          </section>

          {v.groups.map((g) => (
            <section key={g.key} aria-labelledby={`outreach-${g.key}`} className="flex flex-col gap-3">
              <h3 id={`outreach-${g.key}`} className="m-0 text-sm font-semibold">{g.label}</h3>
              {g.key === 'marketing' && <p className="m-0 text-xs text-muted-foreground">Só para quem aceitou novidades no app, com o botão Parar promoções. A Meta cobra cada mensagem de Marketing.</p>}
              <ul className="m-0 flex list-none flex-col divide-y divide-border rounded-md border border-border p-0">
                {v.journeys.filter((j) => j.group === g.key).map((j) => {
                  const f = form.journeys[j.key];
                  const note = journeyDays(j);
                  const open = preview === j.key;
                  return (
                    <li key={j.key} className="flex flex-col gap-2 p-3" data-journey={j.key}>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1"><Switch checked={!!f?.enabled} disabled={!canEdit} onChange={(on) => setJourney(j.key, { enabled: on })} label={j.label} /></div>
                        {j.template
                          ? <Badge tone={TEMPLATE_TONE[j.template.status] ?? 'neutral'}>{j.template.status === 'APPROVED' ? 'Modelo aprovado' : `Modelo ${j.template.statusLabel.toLowerCase()}`}</Badge>
                          : <Badge tone="warning">Modelo não criado</Badge>}
                      </div>
                      <p className="m-0 text-sm text-muted-foreground">{j.description} <span className="whitespace-nowrap">Quem recebe: {j.audience.charAt(0).toLowerCase() + j.audience.slice(1)}.</span></p>
                      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
                      {j.days !== null && (
                        <Field label={j.daysLabel ?? 'Dias'} htmlFor={`outreach-days-${j.key}`} error={errors[`journeys.${j.key}.days`]} hint={`Separados por vírgula. Padrão: ${list(j.defaultDays ?? [])}.`}>
                          <TextInput id={`outreach-days-${j.key}`} value={f?.days ?? ''} readOnly={!canEdit} inputMode="numeric" autoComplete="off" className="max-w-40" onChange={(e) => setJourney(j.key, { days: e.target.value })} />
                        </Field>
                      )}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xs text-muted-foreground">{stats(j)}</span>
                        {j.template
                          ? <Button variant="link" size="sm" className="h-auto p-0" aria-expanded={open} onClick={() => setPreview(open ? null : j.key)}>{open ? 'Esconder a mensagem' : 'Ver a mensagem'}</Button>
                          : <Link to={`${integrationPath('whatsapp')}?tab=templates`} className="text-xs text-primary-text underline-offset-2 hover:underline">Criar o modelo {j.templateName} em Recomendados</Link>}
                      </div>
                      {open && j.template && <WaPreview compact preview={j.template.preview} />}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          <section aria-labelledby="outreach-sends" className="flex flex-col gap-3">
            <h3 id="outreach-sends" className="m-0 text-sm font-semibold">Últimos envios</h3>
            {sends.isLoading && <Spinner />}
            {sends.isError && <ErrorCard title="Não foi possível carregar os últimos envios." error={sends.error} onRetry={() => void sends.refetch()} />}
            {sends.data && !sends.data.sends.length && <EmptyState compact illustration="comments" title="Nenhuma mensagem automática enviada" description="Os envios das jornadas aparecem aqui, com a resposta de cada pessoa." />}
            {sends.data && sends.data.sends.length > 0 && (
              <ul className="m-0 flex list-none flex-col divide-y divide-border p-0" aria-label="Últimos envios">
                {sends.data.sends.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{s.person ?? s.phone}{s.tenant ? <span className="text-muted-foreground"> · {s.tenant}</span> : null}</span>
                      <span className="block truncate text-xs text-muted-foreground">{s.journeyLabel} · {WHEN.format(new Date(s.at))}{s.reply ? ` · ${REPLY[s.reply] ?? 'respondeu'}` : ''}{s.reason && s.status !== 'sent' ? ` · ${s.reason}` : ''}</span>
                    </span>
                    <Badge tone={SEND_STATUS[s.status].tone}>{SEND_STATUS[s.status].label}</Badge>
                    {s.conversationId && onOpenConversation && <Button variant="ghost" size="sm" onClick={() => onOpenConversation(s.conversationId!)}>Abrir conversa</Button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </FormModal>
  );
}
