import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Banner, Button, EmptyState, Field, Icon, IconButton, Modal, TextInput, useConfirm, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { OPS, useOpsPerms } from './api';
import { CliTerminal } from './CliTerminal';
import { createPortal } from 'react-dom';
import { useSuperAdminCliLayout } from '@/layouts/SuperAdminCliLayout';

type Tab = { id: string; name: string; closing: boolean };
type TabList = { tabs: Tab[]; maxTabs: number };

export default function CliPage() {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const { fullscreen: expanded, setExpanded, tabsHost, toolbarHost } = useSuperAdminCliLayout();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState('');
  const [maxTabs, setMaxTabs] = useState(8);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mutationPending = useRef(false);
  const listVersion = useRef(0);
  const [renaming, setRenaming] = useState<Tab | null>(null);
  const [name, setName] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    const version = ++listVersion.current;
    try {
      const result = await api.get<TabList>(`${OPS}/cli/tabs`, undefined, { signal });
      if (signal?.aborted || version !== listVersion.current) return;
      setTabs(result.tabs);
      setMaxTabs(result.maxTabs);
      setActiveId((current) => result.tabs.some((tab) => tab.id === current) ? current : result.tabs[0]?.id ?? '');
      setError('');
      setLoaded(true);
    } catch (e) {
      if (!signal?.aborted && version === listVersion.current) setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    if (!canWrite) return;
    const controller = new AbortController();
    void load(controller.signal);
    // Sincroniza alterações feitas em outra janela sem remontar terminais existentes.
    const refresh = () => { if (!document.hidden && !mutationPending.current) void load(controller.signal); };
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [canWrite, load]);

  const mutate = async (action: () => Promise<void>) => {
    if (mutationPending.current) return;
    mutationPending.current = true;
    listVersion.current++;
    setBusy(true);
    try { await action(); }
    catch (e) { toast.error(errorMessage(e)); await load(); }
    finally { mutationPending.current = false; setBusy(false); }
  };

  const add = () => void mutate(async () => {
    const tab = await api.post<Tab>(`${OPS}/cli/tabs`);
    setTabs((current) => [...current, tab]);
    setActiveId(tab.id);
  });
  const close = async (tab: Tab) => {
    if (busy || !await confirm({ title: `Fechar ${tab.name}?`, message: 'O shell desta aba será encerrado na VPS. Comandos em execução podem ser interrompidos. Para manter a sessão, use Desconectar.', confirmLabel: 'Fechar aba', danger: true })) return;
    await mutate(async () => {
      await api.del(`${OPS}/cli/tabs/${tab.id}`);
      const index = tabs.findIndex((item) => item.id === tab.id);
      const remaining = tabs.filter((item) => item.id !== tab.id);
      setTabs(remaining);
      setActiveId((current) => current === tab.id ? remaining[Math.min(index, remaining.length - 1)]?.id ?? '' : current);
    });
  };
  const rename = () => void mutate(async () => {
    if (!renaming || !name.trim()) return;
    await api.patch(`${OPS}/cli/tabs/${renaming.id}`, { name: name.trim() });
    setTabs((current) => current.map((tab) => tab.id === renaming.id ? { ...tab, name: name.trim() } : tab));
    setRenaming(null);
  });
  const navigateTabs = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    setActiveId(tabs[next].id);
    document.getElementById(`cli-tab-${tabs[next].id}`)?.focus();
  };

  if (!canWrite) return <EmptyState title="O terminal CLI está disponível apenas para Super Admins." />;
  const tabsBar = <div className="flex shrink-0 items-center gap-1 border-b border-border p-1" onKeyDown={event => {
    if (expanded && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setExpanded(false); }
  }}>
        <div role="tablist" aria-label="Abas do terminal" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {tabs.map((tab, index) => <div key={tab.id} className="flex shrink-0 items-center rounded border border-border">
            <button type="button" role="tab" id={`cli-tab-${tab.id}`} aria-controls={`cli-panel-${tab.id}`} aria-selected={activeId === tab.id} tabIndex={activeId === tab.id ? 0 : -1}
              className={cn('max-w-48 truncate rounded px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring', activeId === tab.id ? 'bg-muted font-semibold' : 'hover:bg-muted/70')}
              title={tab.name} onClick={() => setActiveId(tab.id)} onKeyDown={(event) => navigateTabs(event, index)}>{tab.name}{tab.closing ? ' · encerrando' : ''}</button>
            <IconButton variant="ghost" size="icon-sm" label={`Renomear ${tab.name}`} disabled={busy || tab.closing} onClick={() => { setRenaming(tab); setName(tab.name); }}><Icon name="edit" size={14} /></IconButton>
            <IconButton variant="ghost" size="icon-sm" label={`Fechar ${tab.name}`} disabled={busy} onClick={() => void close(tab)}><Icon name="close" size={14} /></IconButton>
          </div>)}
        </div>
        <IconButton variant="outline" size="icon-sm" label="Adicionar aba" disabled={!loaded || busy || tabs.length >= maxTabs} onClick={add}><Icon name="add" size={18} /></IconButton>
        {expanded && <IconButton size="icon-sm" label="Sair da tela inteira" onClick={() => setExpanded(false)}><Icon name="fullscreen_exit" size={18} /></IconButton>}
      </div>;
  return <div className={expanded ? "flex min-h-0 flex-1 flex-col" : "stack"}>
    <h1 className="sr-only">Terminal de comandos</h1>
    <div className={cn('overflow-hidden rounded-md border border-border bg-background text-foreground', expanded && 'flex min-h-0 flex-1 flex-col rounded-none border-0')}>
      {expanded && tabsHost ? createPortal(tabsBar, tabsHost) : tabsBar}
      {error && <div className="p-3"><Banner tone="danger" title={error} /><Button variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>}
      {!loaded && !error && <p role="status" className="p-4">Carregando abas…</p>}
      {loaded && tabs.length === 0 && <div className="p-6"><p>Nenhuma aba aberta.</p><Button variant="outline" onClick={add} disabled={busy}>Abrir terminal</Button></div>}
      {tabs.map((tab) => <CliTerminal key={tab.id} tabId={tab.id} active={tab.id === activeId} closing={tab.closing} expanded={expanded} setExpanded={setExpanded} toolbarHost={toolbarHost} />)}
    </div>
    <Modal open={!!renaming} onClose={() => !busy && setRenaming(null)} title="Renomear aba" footer={<><Button variant="outline" disabled={busy} onClick={() => setRenaming(null)}>Cancelar</Button><Button disabled={busy || !name.trim()} onClick={rename}>Salvar nome</Button></>}>
      <form onSubmit={(event) => { event.preventDefault(); rename(); }}><Field label="Nome da aba" htmlFor="cli-tab-name"><TextInput id="cli-tab-name" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} autoFocus /></Field></form>
    </Modal>
  </div>;
}
