import { Tooltip } from '@orvya/ui';
import { Icon, type IconSize } from '@orvya/ui';

/**
 * Ícone do monitoramento automático do processo (vínculo com o tribunal), com um desenho por situação: ativo em verde
 * (Wi-Fi), com problema em amarelo (Wi-Fi com menos sinal: falha na última consulta ou suspenso pela cota do plano) e
 * desativado em cinza claro (Wi-Fi desligado). A situação também vai no nome acessível e na dica. Na lista e na ficha
 * do processo, com 16 px (`xs`), o menor degrau da escala de ícones.
 */
/** Ícone do vínculo com o tribunal. `iconClassName` ajusta o tamanho fora da escala (ex.: `size-3.5`, 14 px, na lista de processos). */
export function MonitorIcon({
  monitored,
  status,
  size = 'xs',
  iconClassName,
}: {
  monitored: boolean;
  status?: string | null;
  size?: IconSize;
  iconClassName?: string;
}) {
  const label =
    status === 'SUSPENDED'
      ? 'Monitoramento suspenso pela cota do plano'
      : status === 'PENDING'
        ? 'Monitoramento aguardando a primeira coleta'
        : !monitored
          ? 'Não vinculado ao tribunal'
          : status === 'FAILED'
            ? 'A última consulta ao tribunal falhou; nova tentativa automática'
            : 'Vinculado ao tribunal (busca automática)';
  const problem = status === 'SUSPENDED' || (monitored && status === 'FAILED');
  const active = monitored && !problem;
  return (
    <Tooltip content={label}>
      <span
        aria-label={label}
        role="img"
        data-state={active ? 'active' : problem ? 'problem' : 'off'}
        className={active ? 'text-success' : problem ? 'text-warning' : 'text-muted-foreground/70'}
        style={{ display: 'inline-flex' }}
      >
        <Icon
          name={active ? 'wifi' : problem ? 'wifi-2' : 'wifi-slash'}
          size={iconClassName ? undefined : size}
          className={iconClassName}
        />
      </span>
    </Tooltip>
  );
}

/** Partes abaixo do número do processo, no formato "Autor x Réu", com quebra conforme a largura disponível. */
export function MatterSides({ title }: { title: string }) {
  return (
    <span className="block min-w-0 [contain:inline-size]" title={title}>
      {title}
    </span>
  );
}

// O acompanhamento das ações em segundo plano fica no registro global do app (continua fora da página).
export { useJobPolling, type JobStatus } from '@/lib/backgroundJobs';
