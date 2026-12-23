import { useEffect, useState } from 'react';
import { Cpu, Folder, HardDrive, MemoryStick, Record, Server, Terminal, WifiOff } from '../icons';
import { Tip } from '../kit/Tip';
import type { Stats } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { clockOf, sizeOf, timeOf, uptimeOf } from '../lib/text';
import { useCli } from './context';

const share = ([used, total]: [number, number]) => (total ? Math.round((100 * used) / total) : 0);
const toneOf = (percent: number) => (percent >= 90 ? 'danger' : percent >= 75 ? 'warning' : undefined);
const loadOf = (values: number[]) =>
  values.map((v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })).join('  ');

function facts(s: Stats) {
  const net = s.net ? ` · Rede: ${sizeOf(s.net[0])}/s recebidos, ${sizeOf(s.net[1])}/s enviados` : '';
  const swap = s.swap[1] ? ` · Troca (swap): ${sizeOf(s.swap[0])} de ${sizeOf(s.swap[1])}` : '';
  return [
    {
      icon: Cpu,
      value: s.cpu === null ? '…' : `${Math.round(s.cpu)}%`,
      tone: toneOf(s.cpu ?? 0),
      label: `Processador: ${s.cores} núcleos · Carga: ${loadOf(s.load)}${net} · Ligado há ${uptimeOf(s.uptime)}`,
    },
    {
      icon: MemoryStick,
      value: `${share(s.memory)}%`,
      tone: toneOf(share(s.memory)),
      label: `Memória: ${sizeOf(s.memory[0])} de ${sizeOf(s.memory[1])}${swap}`,
    },
    {
      icon: HardDrive,
      value: `${share(s.disk)}%`,
      tone: toneOf(share(s.disk)),
      label: `Disco: ${sizeOf(s.disk[0])} de ${sizeOf(s.disk[1])}`,
    },
  ];
}

/** Há quanto tempo a gravação roda. */
function Recording({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  return (
    <span className="ods-cli-fact" data-tone="danger">
      <Record size={16} aria-hidden="true" />
      Gravando {clockOf(Math.max(0, (now - since) / 1000))}
    </span>
  );
}

/** A barra de situação: onde se está (servidor, usuário, pasta, programa) e, à direita, as medidas do servidor e a conexão. */
export const CliStatus = observer(function CliStatus() {
  const { state, session: current, connection, transfers, ui, copy } = useCli();
  const session = current.value?.state;
  const { server, stats } = state;
  const { online, latency } = connection.state;
  const running = transfers.running.value.length;
  const last = session?.last;
  return (
    <footer className="ods-cli-status" aria-label="Situação">
      <Tip text={server && `${server.system} · Linux ${server.kernel} · ${server.arch}`}>
        <span className="ods-cli-fact ods-cli-fact--long">
          {online ? (
            <Server size={16} data-tone="success" aria-hidden="true" />
          ) : (
            <WifiOff size={16} data-tone="danger" aria-hidden="true" />
          )}
          <span className="truncate">{server ? `${server.user}@${server.host}` : 'Conectando…'}</span>
        </span>
      </Tip>
      {session?.folder && (
        <Tip text="Copiar o caminho">
          <button
            type="button"
            className="ods-cli-fact ods-cli-fact--long"
            onClick={() => void copy(session.folder, 'Caminho copiado')}
          >
            <Folder size={16} aria-hidden="true" />
            <span className="truncate">{session.folder}</span>
          </button>
        </Tip>
      )}
      {session?.busy ? (
        <span className="ods-cli-fact ods-cli-wide">
          <Terminal size={16} aria-hidden="true" />
          {session.process}
        </span>
      ) : (
        last && (
          <span className="ods-cli-fact ods-cli-wide" data-tone={last.code ? 'danger' : undefined}>
            {last.code ? `Código ${last.code}` : 'Certo'}
            {(last.took ?? 0) < 1000 ? '' : ` em ${timeOf(last.took!)}`}
          </span>
        )
      )}
      {session?.recording && <Recording key={session.recording} since={session.recording} />}
      {running > 0 && (
        <button type="button" className="ods-cli-fact" onClick={() => (ui.panel = 'files')}>
          {running === 1 ? '1 transferência' : `${running} transferências`}
        </button>
      )}
      <span className="flex-1" />
      {stats &&
        facts(stats).map(({ icon: Icon, value, tone, label }, i) => (
          <Tip key={i} text={label}>
            <span className="ods-cli-fact" data-tone={tone}>
              <Icon size={16} aria-hidden="true" />
              <span className="sr-only">{label}</span>
              <span aria-hidden="true">{value}</span>
            </span>
          </Tip>
        ))}
      {session && (
        <Tip text="Colunas e linhas do terminal">
          <span className="ods-cli-fact ods-cli-wide">
            {session.cols} × {session.rows}
          </span>
        </Tip>
      )}
      {latency !== null && (
        <Tip text="Tempo de resposta do servidor">
          <span className="ods-cli-fact ods-cli-wide" data-tone={latency > 400 ? 'warning' : undefined}>
            {latency} ms
          </span>
        </Tip>
      )}
    </footer>
  );
});
