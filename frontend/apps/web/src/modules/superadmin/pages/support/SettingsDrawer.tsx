import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Checkbox, DescriptionList, Field, FormModal, Select, Spinner, Switch, TextInput, useConfirm, useToast } from '@orvya/ui';
import { Link } from 'react-router-dom';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import { settingsPath } from '../../paths';
import type { SiteChatSettings, SupportSettings } from './types';
import { WaText } from './wa';

/** Resposta ao pedido de falar com a equipe (a mesma do servidor), para ver como o horário entra nela. */
const handoffText = (hours: string, email: string) => `Certo, a sua conversa foi passada para a equipe do *Orvya*. Ela responde por aqui em ${hours}. Se preferir, escreva para ${email}.`;

/** Dias da semana como o servidor guarda: 1 = segunda … 7 = domingo. */
const SITE_DAYS: [number, string][] = [[1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [7, 'Dom']];
const pad = (n: number) => String(n).padStart(2, '0');
/** De meia em meia hora; o fim vai até 23:59 (o dia todo). */
const STARTS = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);
const ENDS = [...STARTS.slice(1), '23:59'];
const options = (times: string[], current: string) => (times.includes(current) ? times : [...times, current].sort()).map((t) => ({ value: t, label: t }));

interface SiteForm { enabled: boolean; days: number[]; start: string; end: string; assistant: boolean; app: boolean }
const toSiteForm = (s: SiteChatSettings): SiteForm => ({ enabled: s.enabled, days: [...s.days].sort((a, b) => a - b), start: s.start, end: s.end, assistant: s.assistant ?? false, app: s.app ?? false });

/**
 * Ajustes do Atendimento: o horário da equipe, que entra na resposta ao pedido de falar com a equipe ("responde por
 * aqui em …") e aparece no chat do site, por quanto tempo as conversas ficam guardadas (em Configurações › Retenção) e,
 * com `features.siteChat`, o chat do site: ligar ou desligar, a agenda da equipe nele (dias e horário, que dizem ao
 * site se a equipe está disponível agora), as respostas com IA no site (o assistente do Atendimento) e o mesmo chat
 * dentro do app (o ícone no canto, que depende do chat do site). Salvar pede `platform.write`; ligar o chat, a IA no site
 * e o chat no app pedem confirmação.
 */
export function SettingsDrawer({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const me = useMe();
  const siteFeature = me.features?.siteChat === true;
  const settings = useQuery({ queryKey: ['sa', 'support', 'settings'], queryFn: ({ signal }) => api.get<SupportSettings>('/superadmin/support/settings', undefined, { signal }) });
  const [hours, setHours] = useState('');
  const [site, setSite] = useState<SiteForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!settings.data) return;
    setHours(settings.data.hours === settings.data.defaultHours ? '' : settings.data.hours);
    setSite(settings.data.siteChat ? toSiteForm(settings.data.siteChat) : null);
  }, [settings.data]);
  const shown = hours.trim() || settings.data?.defaultHours || '';
  const siteChat = siteFeature && site ? site : null;

  const setSiteField = <K extends keyof SiteForm>(key: K, value: SiteForm[K]) => {
    setSite((s) => (s ? { ...s, [key]: value } : s));
    setErrors((e) => ({ ...e, [`siteChat.${key}`]: undefined }));
  };
  const toggleDay = (day: number, on: boolean) => {
    if (!site) return;
    setSiteField('days', on ? [...new Set([...site.days, day])].sort((a, b) => a - b) : site.days.filter((d) => d !== day));
  };

  const save = async () => {
    if (siteChat) {
      const problems: Record<string, string> = {};
      if (!siteChat.days.length) problems['siteChat.days'] = 'Escolha pelo menos um dia.';
      if (siteChat.end <= siteChat.start) problems['siteChat.end'] = 'O fim do horário precisa ser depois do começo.';
      if (Object.keys(problems).length) {
        setErrors(problems);
        toast.error('Confira os campos destacados.');
        return;
      }
      if (siteChat.enabled && !settings.data?.siteChat?.enabled) {
        const ok = await confirm({
          title: 'Ligar o chat do site?',
          message: 'O chat passa a aparecer no orvya.net para os visitantes, e as mensagens chegam aqui no Atendimento. Antes de ligar em produção, publique a Política de Privacidade com o trecho do chat do site.',
          confirmLabel: 'Ligar o chat',
        });
        if (!ok) return;
      }
      if (siteChat.enabled && siteChat.app && !(settings.data?.siteChat?.enabled && settings.data.siteChat.app)) {
        const ok = await confirm({
          title: 'Ligar o chat no app?',
          message: 'O ícone do chat passa a aparecer no canto do app para as pessoas dos escritórios, e as mensagens chegam aqui no Atendimento, no canal do site. Antes de ligar em produção, confira se a Política de Privacidade cobre o chat no app.',
          confirmLabel: 'Ligar o chat no app',
        });
        if (!ok) return;
      }
      if (siteChat.assistant && !settings.data?.siteChat?.assistant) {
        const ok = await confirm({
          title: 'Ligar as respostas com IA no chat do site?',
          message: 'O assistente virtual do Orvya passa a responder primeiro as mensagens do site, como no WhatsApp, e a equipe continua podendo assumir a conversa. Antes de ligar, publique a Política de Privacidade com a IA no chat do site.',
          confirmLabel: 'Ligar as respostas com IA',
        });
        if (!ok) return;
      }
    }
    setSaving(true);
    setErrors({});
    try {
      const data = await api.put<SupportSettings>('/superadmin/support/settings', {
        hours: hours.trim() || null,
        ...(siteChat ? { siteChat: { enabled: siteChat.enabled, days: siteChat.days, start: siteChat.start, end: siteChat.end, assistant: siteChat.assistant, app: siteChat.app } } : {}),
      });
      queryClient.setQueryData(['sa', 'support', 'settings'], data);
      void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] });
      toast.success('Ajustes do atendimento salvos.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal open placement="drawer" size="narrow" onClose={onClose} title="Ajustes do atendimento" confirmLabel="Salvar" loading={saving} disabled={!canEdit || !settings.data} onConfirm={() => void save()}>
      {settings.isLoading && <Spinner />}
      {settings.isError && <ErrorCard title="Não foi possível carregar os ajustes." error={settings.error} onRetry={() => void settings.refetch()} />}
      {settings.data && (
        <div className="flex flex-col gap-5">
          <Field label="Horário da equipe" htmlFor="support-hours" error={errors.hours} hint={`Vazio usa o padrão: ${settings.data.defaultHours}.`}>
            <TextInput id="support-hours" value={hours} maxLength={80} readOnly={!canEdit} placeholder={settings.data.defaultHours} autoComplete="off" onChange={(e) => setHours(e.target.value)} />
          </Field>
          <div className="rounded-md bg-muted px-3 py-2.5 text-sm">
            <p className="m-0 mb-1 text-xs text-muted-foreground">Resposta ao pedido de falar com a equipe</p>
            <p className="m-0 whitespace-pre-wrap"><WaText text={handoffText(shown, settings.data.supportEmail)} /></p>
          </div>
          <DescriptionList items={[
            ['Guarda das conversas', <>{settings.data.retentionDays} dias depois da última mensagem · <Link to={`${settingsPath()}#setting-retention`} className="text-primary-text underline-offset-2 hover:underline">Retenção</Link></>],
            ['E-mail indicado às pessoas', settings.data.supportEmail],
          ]} />

          {siteChat && settings.data.siteChat && (
            <section aria-labelledby="support-site-chat" className="flex flex-col gap-4 border-t border-border pt-5">
              <h3 id="support-site-chat" className="m-0 text-sm font-normal">Chat do site</h3>
              <Switch checked={siteChat.enabled} disabled={!canEdit} onChange={(on) => setSiteField('enabled', on)} label="Atender pelo chat do site (orvya.net)" />
              <p className="m-0 text-xs text-muted-foreground">As mensagens do site chegam aqui, como as do WhatsApp. O visitante vê o horário da equipe.</p>
              <Field label="Dias da equipe no chat" error={errors['siteChat.days']}>
                <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Dias da equipe no chat">
                  {SITE_DAYS.map(([day, label]) => <Checkbox key={day} label={label} disabled={!canEdit} checked={siteChat.days.includes(day)} onCheckedChange={(checked) => toggleDay(day, checked === true)} />)}
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Começa às" htmlFor="site-chat-start" error={errors['siteChat.start']} hint={settings.data.siteChat.timezone === 'America/Sao_Paulo' ? 'Horário de Brasília.' : `Fuso ${settings.data.siteChat.timezone}.`}>
                  <Select id="site-chat-start" value={siteChat.start} disabled={!canEdit} options={options(STARTS, siteChat.start)} onChange={(e) => setSiteField('start', e.target.value)} />
                </Field>
                <Field label="Termina às" htmlFor="site-chat-end" error={errors['siteChat.end']}>
                  <Select id="site-chat-end" value={siteChat.end} disabled={!canEdit} options={options(ENDS, siteChat.end)} onChange={(e) => setSiteField('end', e.target.value)} />
                </Field>
              </div>
              <div className="flex flex-col gap-2">
                <Switch checked={siteChat.assistant} disabled={!canEdit} onChange={(on) => setSiteField('assistant', on)} label="Respostas com IA (assistente virtual)" />
                <p className="m-0 text-xs text-muted-foreground">Antes de ligar, publique a Política de Privacidade com a IA no chat do site.</p>
                {siteChat.assistant && settings.data.siteChat.assistantActive === false && (
                  <p className="m-0 text-xs text-warning-soft-foreground">O assistente de IA não está respondendo agora (veja Atendimento › Assistente de IA): o chat do site segue só com a equipe.</p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Switch checked={siteChat.app} disabled={!canEdit || !siteChat.enabled} onChange={(on) => setSiteField('app', on)} label="Chat no app (ícone no canto do app)" />
                <p className="m-0 text-xs text-muted-foreground">
                  {siteChat.enabled
                    ? 'O mesmo atendimento para quem está logado no app, sem pedir conta nem e-mail.'
                    : 'Depende do chat do site: ligue o chat do site para usar o chat no app.'}
                </p>
              </div>
              <DescriptionList inline items={[
                ['Agora', !settings.data.siteChat.enabled ? 'Desligado' : settings.data.siteChat.online ? 'No horário: o site mostra a equipe disponível' : 'Fora do horário: as mensagens continuam chegando'],
              ]} />
            </section>
          )}
        </div>
      )}
    </FormModal>
  );
}
