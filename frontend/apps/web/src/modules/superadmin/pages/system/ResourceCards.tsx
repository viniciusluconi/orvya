import { useId, useState, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api } from '@/lib/api';
import type { Resources } from './types';

const W = 120;
const H = 40;

const num = (v: number | null, digits = 1) =>
  v === null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: digits });

function bytes(v: number, suffix = ''): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 && i ? 1 : 0 })} ${units[i]}${suffix}`;
}
const rate = (v: number) => bytes(v, '/s');

function clock(t: number) {
  return new Date(t * 1000).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Cartão de uso de um recurso: valor atual e minigráfico do histórico recente. Sem `format`, percentual (escala 0–100,
 * cor por limite); com `format`, outra unidade (tráfego) e escala pelo maior valor do histórico.
 */
export function ResourceCard({
  label,
  value,
  detail,
  points,
  format,
  icon,
  tone = 'bg-(--sa-tone-blue-bg) text-(--sa-tone-blue-fg)',
}: {
  label: string;
  /** Ícone no quadro colorido ao lado do rótulo, como nos indicadores do console do Chatwoot. */
  icon?: IconName;
  tone?: string;
  value: number | null;
  detail?: string;
  points: { t: number; v: number | null }[];
  format?: (v: number) => string;
}) {
  const gradient = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const isPercent = !format;
  const display =
    value === null
      ? { n: '—', unit: '' }
      : isPercent
        ? { n: num(value), unit: '%' }
        : (() => {
            const [n, ...unit] = format(value).split(' ');
            return { n, unit: unit.join(' ') };
          })();
  const p = isPercent ? (value ?? 0) : 0;
  const valueTone = p >= 90 ? 'text-destructive' : p >= 75 ? 'text-warning' : 'text-foreground';
  const valid = points.filter((pt): pt is { t: number; v: number } => pt.v !== null);
  const max = isPercent ? 100 : Math.max(1, ...valid.map((pt) => pt.v)) * 1.15;
  const coords = valid.map((pt, i) => ({
    ...pt,
    x: valid.length === 1 ? W : (i / (valid.length - 1)) * W,
    y: H - 2 - (Math.min(max, Math.max(0, pt.v)) / max) * (H - 4),
  }));
  const linePts = coords.length === 1 ? [{ ...coords[0], x: 0 }, coords[0]] : coords;
  const line = linePts.map((c, i) => `${i ? 'L' : 'M'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const marker = (hover !== null ? coords[hover] : undefined) ?? coords[coords.length - 1];
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (coords.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(
      Math.max(
        0,
        Math.min(coords.length - 1, Math.round(((e.clientX - rect.left) / rect.width) * (coords.length - 1))),
      ),
    );
  };
  const hovered = hover !== null ? coords[hover] : null;
  return (
    // Célula da faixa de indicadores (fundo do cartão sobre a grade de 1 px), com o quadro do ícone e o valor grande.
    <div className="@container flex min-w-0 flex-col gap-3 bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 flex min-w-0 items-center gap-2.5 text-sm text-muted-foreground">
          {icon && (
            <span
              aria-hidden
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-lg [&_:is(svg,[data-symbol])]:size-4',
                tone,
              )}
            >
              <Icon name={icon} />
            </span>
          )}
          <span className="truncate">{label}</span>
        </p>
        {hovered && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {clock(hovered.t)} · {isPercent ? `${num(hovered.v)}%` : format(hovered.v)}
          </span>
        )}
      </div>
      <div className="flex items-end justify-between gap-3">
        <p
          className={cn(
            'm-0 shrink-0 font-heading text-3xl font-semibold tracking-tight tabular-nums',
            valueTone,
          )}
        >
          {display.n}
          <span className="ml-0.5 font-sans text-sm font-normal">{display.unit}</span>
        </p>
        <div className={cn('relative h-10 min-w-0 flex-1', valueTone)}>
          {line && (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="h-full w-full overflow-visible"
              role="img"
              aria-label={`Histórico de ${label.toLowerCase()}`}
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            >
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#${gradient})`} />
              <path
                d={line}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {marker && (
            <span
              aria-hidden
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current"
              style={{ left: `${(marker.x / W) * 100}%`, top: `${(marker.y / H) * 100}%` }}
            />
          )}
        </div>
      </div>
      {detail && (
        <p className="m-0 -mt-2 truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </p>
      )}
    </div>
  );
}

/** Ícone e tom de cada recurso na faixa de indicadores. */
const RESOURCE_ICONS: Record<string, [IconName, string]> = {
  vCPUs: ['microchip', 'bg-(--sa-tone-blue-bg) text-(--sa-tone-blue-fg)'],
  'Memória RAM': ['memory', 'bg-(--sa-tone-teal-bg) text-(--sa-tone-teal-fg)'],
  Armazenamento: ['hdd', 'bg-(--sa-tone-amber-bg) text-(--sa-tone-amber-fg)'],
  'Tráfego de entrada': ['cloud-download', 'bg-(--sa-tone-slate-bg) text-(--sa-tone-slate-fg)'],
  'Tráfego de saída': ['cloud-upload-alt', 'bg-(--sa-tone-ruby-bg) text-(--sa-tone-ruby-fg)'],
};

/** Uso do servidor ao vivo (CPU, RAM, disco e tráfego), atualizado a cada 5 s enquanto a aba está visível. */
export function ResourceCards() {
  const q = useQuery({
    queryKey: ['sa', 'system', 'resources'],
    queryFn: ({ signal }) => api.get<Resources>('/superadmin/system/resources', undefined, { signal }),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const r = q.data;
  if (!r) {
    return (
      <section
        aria-label="Uso do servidor"
        className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
      >
        {['vCPUs', 'Memória RAM', 'Armazenamento', 'Tráfego de entrada', 'Tráfego de saída'].map((label) => (
          <ResourceCard
            key={label}
            label={label}
            icon={RESOURCE_ICONS[label]?.[0]}
            tone={RESOURCE_ICONS[label]?.[1]}
            value={null}
            points={[]}
            detail={q.isError ? 'Sem leitura do servidor' : 'Carregando…'}
          />
        ))}
      </section>
    );
  }
  const series = (k: 'cpu' | 'mem' | 'disk' | 'rx' | 'tx') => r.history.map((h) => ({ t: h.t, v: h[k] }));
  const gb = (mb: number | null) => (mb === null ? '—' : num(mb / 1024));
  const cores = r.cpu.cores ? `${r.cpu.cores} vCPU${r.cpu.cores > 1 ? 's' : ''}` : 'vCPUs';
  const cpuDetail = r.cpu.load?.length
    ? `${cores} · carga ${r.cpu.load.map((l) => l.toLocaleString('pt-BR')).join(' / ')}`
    : cores;
  const netDetail = (total: number | null) =>
    [
      total === null ? null : `${bytes(total)} desde a inicialização`,
      r.network.interface
        ? r.network.host
          ? r.network.interface
          : `${r.network.interface} (contêiner)`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <section
      aria-label="Uso do servidor"
      className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
    >
      <ResourceCard
        label="vCPUs"
        icon={RESOURCE_ICONS['vCPUs'][0]}
        tone={RESOURCE_ICONS['vCPUs'][1]}
        value={r.cpu.percent}
        detail={cpuDetail}
        points={series('cpu')}
      />
      <ResourceCard
        label="Memória RAM"
        icon={RESOURCE_ICONS['Memória RAM'][0]}
        tone={RESOURCE_ICONS['Memória RAM'][1]}
        value={r.memory.percent}
        detail={`${gb(r.memory.usedMb)} de ${gb(r.memory.totalMb)} GB`}
        points={series('mem')}
      />
      <ResourceCard
        label="Armazenamento"
        icon={RESOURCE_ICONS['Armazenamento'][0]}
        tone={RESOURCE_ICONS['Armazenamento'][1]}
        value={r.disk.percent}
        detail={`${num(r.disk.usedGb)} de ${num(r.disk.totalGb)} GB`}
        points={series('disk')}
      />
      <ResourceCard
        label="Tráfego de entrada"
        icon={RESOURCE_ICONS['Tráfego de entrada'][0]}
        tone={RESOURCE_ICONS['Tráfego de entrada'][1]}
        value={r.network.rxBps}
        detail={netDetail(r.network.rxTotal)}
        points={series('rx')}
        format={rate}
      />
      <ResourceCard
        label="Tráfego de saída"
        icon={RESOURCE_ICONS['Tráfego de saída'][0]}
        tone={RESOURCE_ICONS['Tráfego de saída'][1]}
        value={r.network.txBps}
        detail={netDetail(r.network.txTotal)}
        points={series('tx')}
        format={rate}
      />
    </section>
  );
}
