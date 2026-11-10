import { copyText } from '@/lib/clipboard';
import { createPortal } from 'react-dom';
import { subscribeAppTheme } from '@/lib/theme';
import { CLI_FONT_SIZE, cliTerminalTheme } from './cli-terminal-theme';
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Icon, IconButton, Banner, Button, useToast } from '@orvya/ui';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { api, errorMessage } from '@/lib/api';
import { OPS } from './api';
import { CliImages } from './CliImages';
import { findCliImages, type CliImage } from './cli-images';
import { getCliTerminalSelection, handleCliTerminalKey, openCliTerminalLink } from './cli-terminal-interactions';
import { createCliTerminalLinkProvider } from './cli-terminal-links';
import '@xterm/xterm/css/xterm.css';
import { cn } from '@orvya/ui/lib/utils';
import { useSuperAdminCliLayout } from '@/layouts/SuperAdminCliLayout';

type Status = 'connecting' | 'connected' | 'disconnected';
const LABELS: Record<Status, string> = { connecting: 'Conectando…', connected: 'Conectado como root', disconnected: 'Desconectado' };

export function CliTerminal({ tabId, active, closing, expanded, setExpanded, toolbarHost }: {
  toolbarHost?: HTMLElement | null;
  tabId: string; active: boolean; closing: boolean; expanded: boolean; setExpanded: (value: boolean | ((current: boolean) => boolean)) => void;
}) {
  const canWrite = !closing;
  const toast = useToast();
  const { imagesVisible, setImagesVisible } = useSuperAdminCliLayout();
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const socket = useRef<WebSocket | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [compact, setCompact] = useState(false);
  const resize = useRef<(() => void) | undefined>(undefined);
  const [hasSelection, setHasSelection] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [images, setImages] = useState<CliImage[]>([]);
  const uploadPending = useRef(false);

  useEffect(() => { if (active) resize.current?.(); }, [active, expanded]);
  useEffect(() => {
    if (!expanded || !active) return;
    const frame = requestAnimationFrame(() => terminal.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [expanded, active]);

  const copySelection = async () => {
    const text = terminal.current && getCliTerminalSelection(terminal.current);
    if (!text) return;
    await copyText(text, toast, 'Texto selecionado copiado.');
  };

  const pasteImage = async (image: Blob) => {
    if (uploadPending.current) return;
    const term = terminal.current;
    const ws = socket.current;
    if (!term || ws?.readyState !== WebSocket.OPEN || term.options.disableStdin) {
      toast.error('Conecte o terminal antes de colar uma imagem.');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.type)) {
      toast.error('Cole uma imagem PNG, JPG, WEBP ou GIF.');
      return;
    }
    if (!image.size || image.size > 10 * 1024 * 1024) {
      toast.error('A imagem deve ter no máximo 10 MB.');
      return;
    }
    uploadPending.current = true;
    setUploading(true);
    const id = toast.loading('Enviando imagem à VPS…');
    try {
      const form = new FormData();
      form.append('file', image, 'clipboard');
      const result = await api.upload<{ path: string }>(`${OPS}/cli/images`, form);
      if (terminal.current !== term || socket.current !== ws || ws.readyState !== WebSocket.OPEN || term.options.disableStdin) {
        toast.error('A conexão mudou durante o envio. Cole a imagem novamente.', { id });
        return;
      }
      setImages((current) => [...current.filter((item) => item.source !== result.path), { source: result.path, label: 'Imagem colada', remote: false }].slice(-12));
      term.paste(`'${result.path.replace(/'/g, "'\\''")}' `);
      term.focus();
      toast.success('Imagem enviada à VPS. O caminho foi inserido no terminal.', { id });
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally {
      uploadPending.current = false;
      setUploading(false);
    }
  };

  const readClipboard = async () => {
    const term = terminal.current;
    const ws = socket.current;
    const pasteText = (text: string) => {
      if (!term || terminal.current !== term || socket.current !== ws || ws?.readyState !== WebSocket.OPEN || term.options.disableStdin) {
        toast.error('Conecte o terminal antes de colar.');
        return;
      }
      term.paste(text);
      term.focus();
    };
    if (!navigator.clipboard?.read) {
      try {
        if (!navigator.clipboard?.readText) throw new Error('clipboard');
        pasteText(await navigator.clipboard.readText());
      } catch {
        toast.info('Use Ctrl+V ou ⌘V no terminal para colar da área de transferência.');
        terminal.current?.focus();
      }
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith('image/'));
        if (type) { await pasteImage(await item.getType(type)); return; }
      }
      for (const item of items) {
        if (!item.types.includes('text/plain')) continue;
        pasteText(await (await item.getType('text/plain')).text());
        return;
      }
      toast.info('Copie texto ou uma imagem para a área de transferência antes de colar.');
    } catch {
      toast.error('Não foi possível ler a área de transferência. Use Ctrl+V ou ⌘V no terminal.');
      terminal.current?.focus();
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLElement>) => {
    const item = Array.from(event.clipboardData.items).find((value) => value.kind === 'file' && value.type.startsWith('image/'));
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    const image = item.getAsFile();
    if (image) void pasteImage(image);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (expanded && event.key === 'Escape' && !(event.target as Element).closest('.xterm')) {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    } else if ((event.target as Element).closest('.xterm') && terminal.current) {
      handleCliTerminalKey(event, terminal.current, (text) => { void copyText(text, toast, 'Texto selecionado copiado.'); });
    }
  };

  useEffect(() => {
    if (!canWrite || !host.current) return;
    let disposed = false;
    let ws: WebSocket | undefined;
    let frame = 0;
    let imageTimer: ReturnType<typeof setTimeout> | undefined;
    const seenImages = new Set<string>();
    setStatus('connecting');
    setError('');
    setHasSelection(false);
    const term = new Terminal({
      cursorBlink: true,
      disableStdin: true,
      scrollback: 10_000,
      screenReaderMode: true,
      fontSize: CLI_FONT_SIZE,
      fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
      lineHeight: 1.1,
      // CLIs podem combinar texto padrão com fundos RGB e cores de 256 tons próprias.
      minimumContrastRatio: 4.5,
      theme: cliTerminalTheme(),
    });
    terminal.current = term;
    const unsubscribeTheme = subscribeAppTheme(() => { term.options.theme = cliTerminalTheme(); });
    // Trata os atalhos antes do processamento interno do xterm.
    term.attachCustomKeyEventHandler((event) => handleCliTerminalKey(event, term, (text) => { void copyText(text, toast, 'Texto selecionado copiado.'); }));
    const linkHandler = {
      activate: openCliTerminalLink,
      hover: (_event: MouseEvent, uri: string) => { term.element?.setAttribute('title', uri); },
      leave: () => { term.element?.removeAttribute('title'); },
    };
    term.options.linkHandler = linkHandler;
    const wrappedLinks = term.registerLinkProvider(createCliTerminalLinkProvider(term, linkHandler));
    term.loadAddon(new WebLinksAddon(openCliTerminalLink, linkHandler));
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    term.loadAddon(new ImageAddon({ storageLimit: 32, pixelLimit: 16_777_216, sixelSizeLimit: 10 * 1024 * 1024, iipSizeLimit: 10 * 1024 * 1024 }));
    term.textarea?.setAttribute('aria-label', 'Entrada do terminal SSH');
    const selection = term.onSelectionChange(() => setHasSelection(term.hasSelection()));
    const collectImages = (text: string) => {
      if (disposed) return;
      const found = findCliImages(text).filter((image) => {
        if (seenImages.has(image.source) || seenImages.size >= 200) return false;
        seenImages.add(image.source);
        return true;
      });
      if (found.length) setImages((current) => [...current.filter((image) => !found.some((value) => value.source === image.source)), ...found].slice(-12));
    };
    const parsed = term.onWriteParsed(() => {
      if (imageTimer) return;
      imageTimer = setTimeout(() => {
        imageTimer = undefined;
        const buffer = term.buffer.active;
        let text = '';
        for (let line = Math.max(0, buffer.length - 400); line < buffer.length; line++) {
          const wrapped = buffer.getLine(line + 1)?.isWrapped;
          text += (buffer.getLine(line)?.translateToString(!wrapped) ?? '') + (wrapped ? '' : '\n');
        }
        collectImages(text);
      }, 200);
    });
    const links = term.parser.registerOscHandler(8, (data) => {
      collectImages(data.slice(data.indexOf(';') + 1));
      return false;
    });
    const sendSize = () => {
      if (disposed || !host.current?.offsetWidth || !host.current?.offsetHeight) return;
      fit.fit();
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resize', cols: Math.min(500, term.cols), rows: Math.min(200, term.rows) }));
    };
    resize.current = sendSize;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sendSize);
    });
    observer.observe(host.current);
    sendSize();
    const input = term.onData((data) => {
      // Colagens grandes são enviadas em blocos, mantendo a ordem e a sessão interativa.
      for (let i = 0; i < data.length; i += 4096) {
        if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data: data.slice(i, i + 4096) }));
      }
    });

    void api.post<{ ticket: string; socketPath: string }>(`${OPS}/cli/ticket`, { tabId }).then((result) => {
      if (disposed) return;
      const url = new URL(result.socketPath, window.location.origin);
      url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(url, ['orvya-cli', `ticket.${result.ticket}`]);
      socket.current = ws;
      ws.onopen = sendSize;
      ws.onmessage = (event) => {
        if (disposed) return;
        const message = JSON.parse(event.data);
        if (message.type === 'output') {
          term.write(Uint8Array.from(atob(message.data), (c) => c.charCodeAt(0)));
        } else if (message.type === 'ready') {
          term.options.disableStdin = false;
          setStatus('connected');
          sendSize();
        } else if (message.type === 'closed') {
          term.options.disableStdin = true;
          setStatus('disconnected');
          setError(message.message);
        }
      };
      ws.onerror = () => {
        if (!disposed) setError('Não foi possível conectar ao terminal. Tente reconectar.');
      };
      ws.onclose = (event) => {
        if (disposed) return;
        term.options.disableStdin = true;
        setStatus('disconnected');
        setError((current) => current || event.reason || (event.code !== 1000 ? 'A conexão foi interrompida. Reconecte para retomar a sessão.' : ''));
      };
    }).catch((e) => {
      if (!disposed) { setError(errorMessage(e)); setStatus('disconnected'); }
    });

    return () => {
      disposed = true;
      unsubscribeTheme();
      resize.current = undefined;
      observer.disconnect();
      cancelAnimationFrame(frame);
      input.dispose();
      selection.dispose();
      parsed.dispose();
      links.dispose();
      wrappedLinks.dispose();
      clearTimeout(imageTimer);
      // Desconecta somente o navegador; o shell e os processos continuam no tmux da VPS.
      ws?.close();
      socket.current = undefined;
      terminal.current = undefined;
      term.dispose();
    };
  }, [canWrite, attempt, tabId]);

  if (closing) return <div hidden={!active} role="tabpanel" id={`cli-panel-${tabId}`} aria-labelledby={`cli-tab-${tabId}`} className="p-3 [&[hidden]]:hidden"><Banner tone="warning" title="Encerramento pendente. Clique em fechar novamente para concluir." /></div>;

  const toolbar = <div role="toolbar" aria-label="Opções do terminal CLI" className={cn('flex items-center gap-1 text-xs', !expanded && 'justify-end border-b border-border px-3 py-2')}>
          <div className={cn('flex items-center gap-1', expanded ? 'shrink-0 whitespace-nowrap' : 'flex-wrap justify-end')}>
            <span role="status" aria-live="polite" className={cn("px-1 text-muted-foreground", expanded && "max-xl:sr-only")}>{LABELS[status]}</span>
            {!expanded && <Button variant="outline" size="sm" aria-pressed={compact} onClick={() => setCompact((value) => !value)}>{compact ? 'Modo amplo' : 'Modo compacto'}</Button>}
            <IconButton variant="ghost" size="icon-sm" label="Copiar seleção" disabled={!hasSelection} onClick={() => void copySelection()}><Icon name="content_copy" size={16} /></IconButton>
            <IconButton variant="ghost" size="icon-sm" label="Colar da área de transferência" loading={uploading} disabled={status !== 'connected'} onClick={() => void readClipboard()} icon={<Icon name="content_paste" size={16} />} />
            {!imagesVisible && <IconButton variant="ghost" size="icon-sm" label="Abrir bloco de imagens" aria-expanded={false} aria-controls={images.length ? `cli-images-${tabId}` : undefined} onClick={() => { setImagesVisible(true); terminal.current?.focus(); }}><Icon name="photo_camera" size={16} /></IconButton>}
            <IconButton variant="ghost" size="icon-sm" label="Limpar tela" onClick={() => terminal.current?.clear()}><Icon name="ink_eraser" size={16} /></IconButton>
            <IconButton variant="ghost" size="icon-sm" label="Reconectar" disabled={status === 'connecting'} onClick={() => setAttempt((value) => value + 1)}><Icon name="refresh" size={16} /></IconButton>
            <IconButton variant="ghost" size="icon-sm" label="Desconectar" disabled={status !== 'connected'} onClick={() => socket.current?.close()}><Icon name="power_off" size={16} /></IconButton>
            {!expanded && <IconButton variant="ghost" size="icon-sm" label="Tela inteira" onClick={() => setExpanded(true)}><Icon name="fullscreen" size={16} /></IconButton>}
          </div>
        </div>;

  return (
    <div hidden={!active} role="tabpanel" id={`cli-panel-${tabId}`} aria-labelledby={`cli-tab-${tabId}`} className={cn("[&[hidden]]:hidden", expanded && "flex min-h-0 flex-1 flex-col")}>
      <section
        className={cn(
          'overflow-hidden rounded-md border border-border bg-background text-foreground',
          // Em tela inteira, ocupa o espaço restante abaixo da barra de abas.
          expanded && 'flex min-h-0 flex-1 flex-col rounded-none border-0',
        )}
        aria-label="Terminal SSH da VPS"
        tabIndex={-1}
        onPasteCapture={onPaste}
        onKeyDownCapture={onKeyDown}
      >
        {expanded && active && toolbarHost ? createPortal(toolbar, toolbarHost) : !expanded ? toolbar : null}

        {error && <Banner tone={status === 'disconnected' ? 'warning' : 'danger'} title={error} />}
        <div className={cn('m-2 min-w-0 [&_.xterm-viewport]:bg-background!', expanded ? 'h-auto min-h-0 flex-1' : compact ? 'h-[42vh] min-h-[240px]' : 'h-[65vh] min-h-[360px]')} ref={host} />
        {images.length > 0 && <CliImages images={images} tabId={tabId} visible={imagesVisible} onClose={() => {
          setImagesVisible(false);
          terminal.current?.focus();
        }} />}
      </section>
    </div>
  );
}
