import { formatCnj } from '@orvya/shared';
import type { AlertRow } from './types';

/** Também formata números antigos embutidos no título ou no corpo da notificação. */
export function formatAlertText(text: string): string {
  return text.replace(/\b\d{20}\b/g, formatCnj);
}

export function alertContextLabel(alert: Pick<AlertRow, 'matter' | 'contextLabel'>): string | null {
  const matter = alert.matter;
  const parts = [alert.contextLabel === matter?.title ? null : alert.contextLabel, matter?.cnjNumber, matter?.title]
    .filter((part): part is string => !!part?.trim())
    .map((part) => formatAlertText(part.trim()));
  return [...new Set(parts)].join(' · ') || null;
}
