import { ACTIVITY_TYPE_LABEL, formatCnj, matterPartyPole, MODALITY_LABEL } from '@orvya/shared';
import { date, splitDateTime } from '@/lib/format';
import type { ActivityDetail } from './types';

/** Texto do lembrete para compartilhar: o mesmo do web, sem a marcação de negrito de um aplicativo de mensagens. */
export function reminderText(activity: ActivityDetail): string {
  const { matter, consultation, modality } = activity;
  const start = splitDateTime(activity.startAt);
  const end = splitDateTime(activity.endAt);
  // No dia inteiro o instante é a meia-noite de Brasília: a data pura não depende do fuso da pessoa.
  const day = activity.allDay ? activity.dueDate : start.date || activity.dueDate;
  const lines = ['Lembrete', '', `${ACTIVITY_TYPE_LABEL[activity.type]}: ${activity.title}`];
  if (day) lines.push(`Data: ${date(day)}`);
  if (activity.allDay) lines.push('Horário: Dia inteiro');
  else if (start.time) {
    const otherDay = end.date !== start.date ? `${date(end.date)} ` : '';
    lines.push(`Horário: ${start.time}${end.time ? ` às ${otherDay}${end.time}` : ''}`);
  }
  if (matter) {
    if (matter.cnjNumber) lines.push(`Processo: ${formatCnj(matter.cnjNumber)}`);
    const names = (pole: ReturnType<typeof matterPartyPole>) =>
      matter.parties
        .filter((party) => matterPartyPole(party.roleName) === pole)
        .map((party) => party.contactName.trim())
        .filter(Boolean)
        .join(', ');
    const active = names('ACTIVE');
    const passive = names('PASSIVE');
    if (active || passive) {
      lines.push('', 'Partes:');
      if (active) lines.push(`Polo ativo: ${active}`);
      if (active && passive) lines.push('X');
      if (passive) lines.push(`Polo passivo: ${passive}`);
    } else lines.push(`Processo/caso: ${matter.title}`);
    const others = names(null);
    if (others) lines.push(`Outros envolvidos: ${others}`);
  }
  if (consultation) lines.push(`Atendimento: ${consultation.subject}`);
  if (modality) lines.push(`Modalidade: ${MODALITY_LABEL[modality]}`);
  if (activity.location?.trim()) lines.push(`Local: ${activity.location.trim()}`);
  if (activity.meetingUrl?.trim())
    lines.push(
      '',
      `${activity.type === 'HEARING' ? 'Link da audiência' : 'Link da reunião'}: ${activity.meetingUrl.trim()}`,
    );
  if (activity.description?.trim()) lines.push('', `Observações:\n${activity.description.trim()}`);
  return lines.join('\n');
}
