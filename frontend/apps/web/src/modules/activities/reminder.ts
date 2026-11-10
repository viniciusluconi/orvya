import { ACTIVITY_TYPE_LABEL, MODALITY_LABEL, matterPartyPole } from '@orvya/shared';
import { date, splitDateTime } from '@/lib/format';
import type { ActivityDetail } from './api';

type ReminderActivity = Pick<ActivityDetail, 'type' | 'title' | 'dueDate' | 'startAt' | 'endAt' | 'allDay' | 'matter' | 'consultation' | 'location' | 'modality' | 'courthouse' | 'courtRoom' | 'meetingUrl' | 'description'>;

export function activityReminderMessage(activity: ReminderActivity): string {
  const start = splitDateTime(activity.startAt);
  const end = splitDateTime(activity.endAt);
  const scheduledDate = start.date || activity.dueDate;
  const lines = ['*Lembrete*', '', `${ACTIVITY_TYPE_LABEL[activity.type]}: ${activity.title}`];
  if (scheduledDate) lines.push(`Data: ${date(scheduledDate)}`);
  if (activity.allDay) lines.push('Horário: Dia inteiro');
  else if (start.time) {
    const until = end.time ? ` às ${end.date !== start.date ? `${date(end.date)} ` : ''}${end.time}` : '';
    lines.push(`Horário: ${start.time}${until}`);
  }
  if (activity.matter) {
    if (activity.matter.cnjNumber) lines.push(`Processo: ${activity.matter.cnjNumber}`);
    const parties = activity.matter.parties ?? [];
    const names = (pole: 'ACTIVE' | 'PASSIVE') => parties.filter((party) => matterPartyPole(party.roleName) === pole).map((party) => party.contactName.trim()).filter(Boolean).join(', ');
    const active = names('ACTIVE');
    const passive = names('PASSIVE');
    if (active || passive) lines.push('', 'Partes:', ...[active && `Polo ativo: ${active}`, active && passive && 'X', passive && `Polo passivo: ${passive}`].filter((line): line is string => !!line));
    else lines.push(`Processo/caso: ${activity.matter.title}`);
    const others = parties.filter((party) => !matterPartyPole(party.roleName)).map((party) => party.contactName.trim()).filter(Boolean);
    if (others.length) lines.push(`Outros envolvidos: ${others.join(', ')}`);
  }
  if (activity.consultation) lines.push(`Atendimento: ${activity.consultation.subject}`);
  if (activity.modality) lines.push(`Modalidade: ${MODALITY_LABEL[activity.modality as keyof typeof MODALITY_LABEL] ?? activity.modality}`);
  if (activity.location?.trim()) lines.push(`Local: ${activity.location.trim()}`);
  const courthouse = [activity.courthouse?.trim(), activity.courtRoom?.trim()].filter(Boolean).join(' — ');
  if (courthouse) lines.push(`Fórum/sala: ${courthouse}`);
  if (activity.meetingUrl?.trim()) lines.push('', `${activity.type === 'HEARING' ? 'Link da audiência' : 'Link da reunião'}: ${activity.meetingUrl.trim()}`);
  if (activity.description?.trim()) lines.push('', `Observações:\n${activity.description.trim()}`);
  return lines.join('\n');
}

export function activityReminderUrl(activity: ReminderActivity, target: 'web' | 'app'): string {
  const base = target === 'web' ? 'https://web.whatsapp.com/send' : 'whatsapp://send';
  return `${base}?text=${encodeURIComponent(activityReminderMessage(activity))}`;
}
