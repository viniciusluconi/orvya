import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DescriptionList, Field, FormModal, Spinner, TextInput, useToast } from '@orvya/ui';
import { Link } from 'react-router-dom';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { settingsPath } from '../../paths';
import type { SupportSettings } from './types';
import { WaText } from './wa';

/** Resposta ao pedido de falar com a equipe (a mesma do servidor), para ver como o horário entra nela. */
const handoffText = (hours: string, email: string) => `Certo, a sua conversa foi passada para a equipe do *Orvya*. Ela responde por aqui em ${hours}. Se preferir, escreva para ${email}.`;

/**
 * Ajustes do Atendimento: o horário da equipe, que entra na resposta ao pedido de falar com a equipe ("responde por
 * aqui em …"), e por quanto tempo as conversas ficam guardadas (em Configurações › Retenção). Salvar pede
 * `platform.write`.
 */
export function SettingsDrawer({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['sa', 'support', 'settings'], queryFn: ({ signal }) => api.get<SupportSettings>('/superadmin/support/settings', undefined, { signal }) });
  const [hours, setHours] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (settings.data) setHours(settings.data.hours === settings.data.defaultHours ? '' : settings.data.hours);
  }, [settings.data]);
  const shown = hours.trim() || settings.data?.defaultHours || '';

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const data = await api.put<SupportSettings>('/superadmin/support/settings', { hours: hours.trim() || null });
      queryClient.setQueryData(['sa', 'support', 'settings'], data);
      void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] });
      toast.success('Ajustes do atendimento salvos.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError) setError(e.fieldErrors.hours);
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
          <Field label="Horário da equipe" htmlFor="support-hours" error={error} hint={`Vazio usa o padrão: ${settings.data.defaultHours}.`}>
            <TextInput id="support-hours" value={hours} maxLength={80} readOnly={!canEdit} placeholder={settings.data.defaultHours} autoComplete="off" onChange={(e) => setHours(e.target.value)} />
          </Field>
          <div className="rounded-md bg-muted px-3 py-2.5 text-sm">
            <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">Resposta ao pedido de falar com a equipe</p>
            <p className="m-0 whitespace-pre-wrap"><WaText text={handoffText(shown, settings.data.supportEmail)} /></p>
          </div>
          <DescriptionList items={[
            ['Guarda das conversas', <>{settings.data.retentionDays} dias depois da última mensagem · <Link to={`${settingsPath()}#setting-retention`} className="text-primary-text underline-offset-2 hover:underline">Retenção</Link></>],
            ['E-mail indicado às pessoas', settings.data.supportEmail],
          ]} />
        </div>
      )}
    </FormModal>
  );
}
