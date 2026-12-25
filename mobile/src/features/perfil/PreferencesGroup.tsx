import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { TIMEZONE_OPTIONS } from '@orvya/shared';
import { MenuGroup, MenuRow } from '@/components/Row';
import { OptionSheet } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { CalendarSheet } from './CalendarSheet';
import { THIS_DEVICE } from '@/lib/device';

/** Avisos, fuso horário e agenda no Calendário: as abas "Notificações" e "Agenda" do perfil no web. */
export function PreferencesGroup() {
  const me = useMe();
  const { refresh } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [sheet, setSheet] = useState<'timezone' | 'calendar' | null>(null);
  const [saving, setSaving] = useState(false);
  const zone = me.preferences?.timezone ?? 'America/Sao_Paulo';
  // Um fuso fora da lista, gravado por outro caminho, continua à vista com o próprio nome.
  const zones = TIMEZONE_OPTIONS.some((option) => option.value === zone)
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { value: zone, label: zone }];

  const changeZone = async (timezone: string | null) => {
    if (!timezone || timezone === zone || saving) return;
    setSaving(true);
    const id = toast.loading('Salvando fuso horário…');
    try {
      await api.put('/me/preferences', { timezone });
      await refresh();
      // Datas, horários e o dia de hoje mudam em todas as telas: tudo o que estava carregado começa de novo.
      void client.resetQueries();
      toast.success('Fuso horário atualizado.', { id });
    } catch (error) {
      toast.error(error, { id });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <MenuGroup title="Preferências">
        <MenuRow
          icon="bell"
          label="Notificações"
          description={`O que você recebe por e-mail, no app e no ${THIS_DEVICE}.`}
          onPress={() => router.push('/perfil/notificacoes')}
        />
        <MenuRow
          icon="globe"
          label="Fuso horário"
          description={zones.find((option) => option.value === zone)?.label}
          disabled={saving}
          onPress={() => setSheet('timezone')}
        />
        <MenuRow
          icon="calendar-plus"
          label={`Agenda no Calendário do ${THIS_DEVICE}`}
          last
          onPress={() => setSheet('calendar')}
        />
      </MenuGroup>
      <OptionSheet
        open={sheet === 'timezone'}
        onClose={() => setSheet(null)}
        title="Fuso horário"
        options={zones}
        value={zone}
        onSelect={(value) => void changeZone(value)}
      />
      <CalendarSheet open={sheet === 'calendar'} onClose={() => setSheet(null)} />
    </>
  );
}
