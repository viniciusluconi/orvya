import { Tooltip } from '@orvya/ui';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/** Ícone de vínculo com o tribunal (monitoramento automático). */
export function MonitorIcon({ monitored, status, size = 14 }: { monitored: boolean; status?: string | null; size?: number }) {
  const label = status==='SUSPENDED'?'Monitoramento suspenso pela cota do plano':status==='PENDING'?'Monitoramento aguardando a primeira coleta':!monitored ? 'Não vinculado ao tribunal' : status === 'FAILED' ? 'A última consulta ao tribunal falhou; nova tentativa automática' : 'Vinculado ao tribunal (busca automática)';
  return (
    <Tooltip content={label}><span aria-label={label} role="img" className={!monitored ? 'text-input' : status === 'FAILED' ? 'text-destructive' : 'text-primary-text'} style={{ display: 'inline-flex' }}>
      <Icon name="trending_up" size={size} />
    </span></Tooltip>
  );
}

export type PartyChipPole = 'ACTIVE' | 'PASSIVE' | 'OTHER';
const PARTY_CHIP_TONE: Record<PartyChipPole, string> = {
  ACTIVE: 'bg-transparent p-0 text-primary-text',
  PASSIVE: 'bg-transparent p-0 text-primary-text',
  OTHER: 'bg-neutral-600 px-1.5 py-1 text-white',
};
const PARTY_CHIP_HOVER: Record<PartyChipPole, string> = {
  ACTIVE: 'hover:underline',
  PASSIVE: 'hover:underline',
  OTHER: 'hover:bg-neutral-700 hover:text-white hover:no-underline',
};

/** Links das partes em azul por polo; os demais envolvidos mantêm a badge neutro. */
export function partyChipClass(pole: PartyChipPole, interactive = false) {
  return cn(
    'inline-flex max-w-full rounded-md text-sm leading-5 no-underline [overflow-wrap:anywhere]',
    PARTY_CHIP_TONE[pole],
    interactive &&
      cn(
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        PARTY_CHIP_HOVER[pole],
      ),
  );
}

/** Partes abaixo do número do processo, no formato "Autor x Réu", com quebra conforme a largura disponível. */
export function MatterSides({ title }: { title: string }) {
  return <span className="block min-w-0 [contain:inline-size]" title={title}>{title}</span>;
}

// O acompanhamento das ações em segundo plano fica no registro global do app (continua fora da página).
export { useJobPolling, type JobStatus } from '@/lib/backgroundJobs';
