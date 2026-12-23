import { ACTIVITY_TYPE_LABEL, MODALITY_LABEL, formatCnj, matterPartyPole } from '@orvya/shared';
import { date, splitDateTime } from '@/lib/format';
import { activitySchedule, type ActivityDetail } from './api';

type ReminderActivity = Pick<
  ActivityDetail,
  | 'type'
  | 'title'
  | 'dueDate'
  | 'startAt'
  | 'endAt'
  | 'allDay'
  | 'matter'
  | 'consultation'
  | 'location'
  | 'modality'
  | 'meetingUrl'
  | 'description'
>;

export function activityReminderMessage(activity: ReminderActivity): string {
  const start = splitDateTime(activity.startAt);
  const end = splitDateTime(activity.endAt);
  const scheduledDate = activitySchedule(activity).day;
  const lines = ['*Lembrete*', '', `${ACTIVITY_TYPE_LABEL[activity.type]}: ${activity.title}`];
  if (scheduledDate) lines.push(`Data: ${date(scheduledDate)}`);
  if (activity.allDay) lines.push('Horário: Dia inteiro');
  else if (start.time) {
    const until = end.time ? ` às ${end.date !== start.date ? `${date(end.date)} ` : ''}${end.time}` : '';
    lines.push(`Horário: ${start.time}${until}`);
  }
  if (activity.matter) {
    if (activity.matter.cnjNumber) lines.push(`Processo: ${formatCnj(activity.matter.cnjNumber)}`);
    const parties = activity.matter.parties ?? [];
    // O polo gravado na parte vale antes do que a qualificação indica, como no título do processo.
    const poleOf = (party: (typeof parties)[number]) => party.pole ?? matterPartyPole(party.roleName);
    const names = (pole: 'ACTIVE' | 'PASSIVE') =>
      parties
        .filter((party) => poleOf(party) === pole)
        .map((party) => party.contactName.trim())
        .filter(Boolean)
        .join(', ');
    const active = names('ACTIVE');
    const passive = names('PASSIVE');
    if (active || passive)
      lines.push(
        '',
        'Partes:',
        ...[
          active && `Polo ativo: ${active}`,
          active && passive && 'X',
          passive && `Polo passivo: ${passive}`,
        ].filter((line): line is string => !!line),
      );
    else lines.push(`Processo/caso: ${activity.matter.title}`);
    const others = parties
      .filter((party) => !['ACTIVE', 'PASSIVE'].includes(poleOf(party) ?? ''))
      .map((party) => party.contactName.trim())
      .filter(Boolean);
    if (others.length) lines.push(`Outros envolvidos: ${others.join(', ')}`);
  }
  if (activity.consultation) lines.push(`Atendimento: ${activity.consultation.subject}`);
  if (activity.modality)
    lines.push(
      `Modalidade: ${MODALITY_LABEL[activity.modality as keyof typeof MODALITY_LABEL] ?? activity.modality}`,
    );
  if (activity.location?.trim()) lines.push(`Local: ${activity.location.trim()}`);
  if (activity.meetingUrl?.trim())
    lines.push(
      '',
      `${activity.type === 'HEARING' ? 'Link da audiência' : 'Link da reunião'}: ${activity.meetingUrl.trim()}`,
    );
  if (activity.description?.trim()) lines.push('', `Observações:\n${activity.description.trim()}`);
  return lines.join('\n');
}

/**
 * Link do WhatsApp com o lembrete e sem destinatário (`wa.me/?text=`): a página do próprio WhatsApp oferece abrir o app
 * instalado ou o WhatsApp Web, e lá a pessoa escolhe a conversa.
 */
export function activityReminderUrl(activity: ReminderActivity): string {
  return `https://wa.me/?text=${encodeURIComponent(activityReminderMessage(activity))}`;
}
