import { afterEach, expect, it } from 'vitest';
import { setTimeZone } from '@/lib/format';
import { activityReminderMessage } from './reminder';

const event = {
  type: 'EVENT' as const,
  title: 'Mutirão',
  dueDate: '2026-12-10',
  startAt: '2026-12-10T03:00:00.000Z',
  endAt: '2026-12-10T03:00:00.000Z',
  allDay: true,
  matter: null,
  consultation: null,
  location: null,
  modality: null,
  meetingUrl: null,
  description: null,
};
afterEach(() => setTimeZone(null));

it.each(['America/Cuiaba', 'America/Manaus', 'America/Noronha'])(
  'lembrete de evento de dia inteiro diz o mesmo dia da tela em %s',
  (zone) => {
    setTimeZone(zone);
    expect(activityReminderMessage(event)).toContain('Data: 10/12/2026\nHorário: Dia inteiro');
  },
);

it('lembrete traz o número do processo pontuado e as partes pelo polo gravado', () => {
  const message = activityReminderMessage({
    ...event,
    matter: {
      id: 'm',
      title: 'Processo',
      type: 'LAWSUIT',
      cnjNumber: '10001234520268260100',
      parties: [
        { contactName: 'Ana', roleName: 'Interessado', pole: 'ACTIVE' },
        { contactName: 'Banco', roleName: 'Réu', pole: null },
        { contactName: 'Seguradora', roleName: 'Réu', pole: 'THIRD' },
        { contactName: 'Carla', roleName: 'Autora' },
      ],
    },
  });
  expect(message).toContain('Processo: 1000123-45.2026.8.26.0100');
  expect(message).toContain('Polo ativo: Ana, Carla\nX\nPolo passivo: Banco\nOutros envolvidos: Seguradora');
});
