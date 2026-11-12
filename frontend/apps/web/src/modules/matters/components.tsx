import { Tooltip } from '@orvya/ui';
import { Icon, type IconSize } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Ícone do monitoramento automático do processo (vínculo com o tribunal), com um desenho por situação: ativo em verde
 * (sinal cheio), com problema em amarelo (falha na última consulta ou suspenso pela cota do plano) e desativado em
 * cinza claro (sem sinal). A situação também vai no nome acessível e na dica.
 */
export function MonitorIcon({ monitored, status, size = 'sm' }: { monitored: boolean; status?: string | null; size?: IconSize }) {
  const label = status==='SUSPENDED'?'Monitoramento suspenso pela cota do plano':status==='PENDING'?'Monitoramento aguardando a primeira coleta':!monitored ? 'Não vinculado ao tribunal' : status === 'FAILED' ? 'A última consulta ao tribunal falhou; nova tentativa automática' : 'Vinculado ao tribunal (busca automática)';
  const problem = status === 'SUSPENDED' || (monitored && status === 'FAILED');
  const active = monitored && !problem;
  return (
    <Tooltip content={label}><span aria-label={label} role="img" data-state={active ? 'active' : problem ? 'problem' : 'off'} className={active ? 'text-success' : problem ? 'text-warning' : 'text-muted-foreground/70'} style={{ display: 'inline-flex' }}>
      {active ? <Icon name="signal_wifi_4_bar" size={size} /> : problem ? <Icon name="perm_scan_wifi" size={size} /> : <Icon name="signal_wifi_statusbar_null" size={size} />}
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
