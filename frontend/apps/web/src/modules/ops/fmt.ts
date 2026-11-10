// Formatação específica de infraestrutura (bytes, bits/s, durações).
export { dateTime } from '@/lib/format';

export function bytesH(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let x = v;
  while (x >= 1024 && i < u.length - 1) {
    x /= 1024;
    i++;
  }
  return `${x.toLocaleString('pt-BR', { maximumFractionDigits: i === 0 ? 0 : 1 })} ${u[i]}`;
}

/** bits/s → "12,3 Mbps" (ou kbps abaixo de 1 Mbps). */
export function bps(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const v = Number(n);
  if (v >= 1e9) return `${(v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} Gbps`;
  if (v >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} Mbps`;
  return `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kbps`;
}

export const mbps = (n: number | null | undefined) => (n === null || n === undefined ? 0 : Math.round((Number(n) / 1e6) * 100) / 100);

export function pct(a: number | null | undefined, b?: number | null): number {
  if (b === undefined) return Math.round(Number(a ?? 0) * 10) / 10;
  return b && Number(b) > 0 ? Math.round((Number(a ?? 0) / Number(b)) * 1000) / 10 : 0;
}

export const pctH = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}min`;
  if (m) return `${m}min`;
  return `${s}s`;
}

export const ms = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v < 1000 ? `${v} ms` : `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`);

export function agoShort(v?: string | null): string {
  if (!v) return 'nunca';
  const diff = Math.max(0, (Date.now() - new Date(v).getTime()) / 1000);
  if (diff < 60) return `há ${Math.floor(diff)}s`;
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  return `há ${Math.floor(diff / 86400)} dia(s)`;
}

export const hhmm = (v?: string | Date | null) =>
  v ? new Date(v).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : '';

export const chartTime = (v: string, long: boolean) =>
  new Date(v).toLocaleString('pt-BR', long ? { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

export function forSecondsH(s: number) {
  if (s % 3600 === 0) return `${s / 3600} h`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${s} s`;
}
