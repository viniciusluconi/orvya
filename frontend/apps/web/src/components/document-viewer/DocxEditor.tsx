import { useEffect, useRef, useState } from 'react';
import { Button, Icon, Spinner } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import type { DocEditTarget } from './viewerStore';

type DocsEditor = { destroyEditor(): void; downloadAs(format?: string): void };
declare global {
  interface Window {
    DocsAPI?: { DocEditor: new (id: string, config: Record<string, unknown>) => DocsEditor };
  }
}

/** Script do ONLYOFFICE, servido pelo nginx do app em /office/ (mesma origem). */
const DOCS_API = '/office/web-apps/apps/api/documents/api.js';
let docsApi: Promise<void> | null = null;
function loadDocsApi(): Promise<void> {
  if (window.DocsAPI) return Promise.resolve();
  docsApi ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = DOCS_API;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      docsApi = null;
      script.remove();
      reject(new Error('Não foi possível carregar o editor de documentos.'));
    };
    document.head.appendChild(script);
  });
  return docsApi;
}

/**
 * Interface do editor na Inter, a fonte do app, e sem o logo do ONLYOFFICE (decisão do dono em 17/12/2026, ciente de
 * que a licença gratuita do ONLYOFFICE pede o logo). O ONLYOFFICE só troca fonte e logo pela licença de white label;
 * como o quadro dele é da mesma origem (/office/), a folha entra direto no documento do quadro. O texto do documento é
 * desenhado em canvas e não muda.
 */
const FRAME_STYLE_ID = 'orvya-doc-editor-style';
const FRAME_CSS = `
@font-face { font-family: 'Inter'; src: url('/assets/fonts/inter/inter-4.1-variable.woff2') format('woff2'); font-style: normal; font-weight: 100 900; font-display: swap; }
@font-face { font-family: 'Inter'; src: url('/assets/fonts/inter/inter-4.1-italic-variable.woff2') format('woff2'); font-style: italic; font-weight: 100 900; font-display: swap; }
body, body *:not(canvas) { font-family: 'Inter', -apple-system, 'Segoe UI', sans-serif !important; }
#header-logo, section.logo { display: none !important; }
`;
function styleFrame(frame: HTMLIFrameElement | null) {
  let doc: Document | null = null;
  try {
    doc = frame?.contentDocument ?? null;
  } catch {
    return;
  }
  if (!doc?.head || doc.getElementById(FRAME_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = FRAME_STYLE_ID;
  style.textContent = FRAME_CSS;
  doc.head.appendChild(style);
}

/**
 * Faixa de opções no desenho do Word (17/12/2026, a pedido do dono, "o mais próximo possível"):
 * - abas sobre o fundo cinza do Word, a ativa sublinhada (opções do próprio ONLYOFFICE), "Revisão" e "Exibir";
 * - botões num cartão branco arredondado, com o nome de cada grupo embaixo, como no Word, em todas as abas;
 * - Área de Transferência só na Página Inicial: "Colar" grande e Recortar, Copiar e Pincel de Formatação com texto;
 *   Salvar e Imprimir saem da faixa (o salvamento é automático; imprimir fica em Arquivo); Desfazer e Refazer vão para
 *   a linha das abas, como no topo do Word;
 * - N, I e S no lugar de B, I e U; Editando com Localizar (a busca do cabeçalho), Substituir e Selecionar tudo;
 * - grupo "Exportar em PDF", que baixa o documento em PDF pelo próprio editor;
 * - sem as barras laterais (busca, comentários e navegação à esquerda; configurações à direita): o documento ocupa a
 *   largura toda.
 * O ONLYOFFICE monta a barra depois do "pronto" e a redesenha às vezes: a montagem é refeita a cada mudança (só onde
 * falta, para não realimentar o observador). O layout dele grava as alturas em linha; as regras abaixo as substituem.
 */
const RIBBON_STYLE_ID = 'orvya-doc-editor-ribbon';
const TAB_NAMES: Record<string, string> = { review: 'Revisão', view: 'Exibir' };
/** Nome de cada grupo, pela posição na aba (versão 10 do ONLYOFFICE); vazio = grupo que continua o anterior. */
const PANEL_LABELS: Record<string, string[]> = {
  ins: ['Páginas', 'Tabelas', 'Ilustrações', 'Comentários e Links', 'Cabeçalho e Rodapé', 'Texto', 'Símbolos', 'Controles'],
  draw: ['Ferramentas de Desenho'],
  layout: ['Configurar Página', 'Recuar', 'Espaçamento', 'Organizar', 'Plano de Fundo da Página', 'Cores'],
  links: ['Sumário', '', 'Notas de Rodapé', 'Links', 'Legendas', ''],
  review: ['Coedição', 'Comentários', 'Controle', '', 'Alterações', 'Comparar', '', '', 'Mala Direta'],
  protect: ['Criptografar', '', 'Proteger'],
  view: ['Mostrar', '', 'Zoom', '', 'Aparência'],
};
const HOME_LABELS: [string, string][] = [
  ['#slot-field-fontname', 'Fonte'],
  ['#slot-btn-markers', 'Parágrafo'],
  ['#slot-field-styles', 'Estilos'],
];
const GLYPHS: [string, string][] = [
  ['id-toolbar-btn-bold', 'N'],
  ['id-toolbar-btn-italic', 'I'],
  ['id-toolbar-btn-underline', 'S'],
];
const PDF_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="#c43e1c" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/></svg>';

function ribbonCss(top: number, bottom: number, dark: boolean) {
  const c = dark
    ? { bg: '#1f1f1f', card: '#2b2b2b', text: '#e6e6e6', label: '#a8a8a8', line: '#3d3d3d', hover: '#383838' }
    : { bg: '#f3f3f3', card: '#ffffff', text: '#242424', label: '#424242', line: '#d9d9d9', hover: '#f0f0f0' };
  return `
#viewport-vbox-layout > #toolbar.layout-item { height: ${top}px !important; }
#viewport-vbox-layout > .layout-item.middle { top: ${top}px !important; height: calc(100% - ${top + bottom}px) !important; }
#viewport-hbox-layout > #left-menu, #viewport-hbox-layout > #right-menu { display: none !important; }
#viewport-hbox-layout > #editor-container { left: 0 !important; width: 100% !important; }
#toolbar, #toolbar .toolbar, #toolbar .box-tabs { background: ${c.bg} !important; }
#toolbar .box-tabs .ribtab > a { font-size: 13px !important; color: ${c.text} !important; }
#toolbar .box-controls { height: 108px !important; background: ${c.card} !important; border: 0 !important; border-radius: 8px; margin: 2px 8px 8px !important; padding: 6px 0 0 !important; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.05), 0 1px 3px rgba(0, 0, 0, 0.1); }
#toolbar .box-controls:not(:has(section.panel[data-tab="home"].active)) > .panel.static { display: none !important; }
#toolbar .panel.static { padding-right: 4px; border-right: 1px solid ${c.line}; height: 92px; }
#toolbar .box-panels { align-items: flex-start; }
#toolbar .box-panels .group, #toolbar .panel.static .group { height: 98px !important; align-self: flex-start !important; justify-content: flex-start; padding-bottom: 20px; box-sizing: border-box; }
#toolbar .separator.long, #toolbar .separator.long.invisible { width: 0 !important; border-left: 1px solid ${c.line} !important; background: none !important; display: block !important; visibility: visible !important; height: 92px !important; margin: 2px 6px 0 !important; }
#toolbar .group[data-orvya-label] { position: relative; }
#toolbar .box-controls::before { display: none !important; }
#toolbar .panel.static .separator { display: none !important; }
#toolbar .group[data-orvya-label]::after { content: attr(data-orvya-label); position: absolute; left: 0; right: 0; top: 82px; text-align: center; font-size: 12px; line-height: 14px; color: ${c.label}; white-space: nowrap; pointer-events: none; }
#toolbar [data-orvya-hide] { display: none !important; }
#toolbar .orvya-row { display: flex; align-items: flex-start; gap: 4px; padding: 0 6px; width: max-content; }
#toolbar .orvya-col { display: flex; flex-direction: column; gap: 2px; align-items: flex-start; padding: 0 6px; }
#toolbar .orvya-row .btn-slot, #toolbar .orvya-col .btn-slot { width: auto !important; min-width: 0 !important; display: block; }
#toolbar .orvya-row .btn-slot.orvya-bigslot { width: 56px !important; height: 74px !important; }
#toolbar .btn-toolbar.orvya-cap, #toolbar .orvya-col .btn-header { width: auto !important; min-width: 0 !important; height: 24px !important; display: inline-flex !important; align-items: center; gap: 6px; padding: 0 6px 0 2px !important; background: transparent; border: 0; }
#toolbar .orvya-cap .caption, #toolbar .orvya-col .btn-header .caption { display: inline !important; font-size: 12px; color: ${c.text}; white-space: nowrap; }
#toolbar .btn-toolbar.orvya-big { width: 56px !important; height: 74px !important; display: inline-flex !important; flex-direction: column; align-items: center; justify-content: flex-start; padding: 4px 2px !important; gap: 4px; }
#toolbar .btn-toolbar.orvya-big .icon { transform: scale(1.6); margin: 8px 0 6px; }
#toolbar .btn-toolbar.orvya-big .caption { display: block !important; font-size: 12px; line-height: 14px; color: ${c.text}; text-align: center; white-space: normal; }
#toolbar .btn-toolbar.orvya-big svg { width: 32px; height: 32px; }
#toolbar .orvya-pdf { cursor: pointer; border-radius: 4px; }
#toolbar .orvya-pdf:hover { background: ${c.hover}; }
#toolbar .group[data-orvya-label="Exportar em PDF"] { min-width: 104px; }
#toolbar .group[data-orvya-label="Exportar em PDF"] .orvya-row { justify-content: center; width: 100%; }
#toolbar .orvya-glyph .icon { display: none !important; }
#toolbar .orvya-glyph::before { content: attr(data-glyph); font-size: 14px; color: ${c.text}; width: 20px; display: inline-block; text-align: center; }
#toolbar #id-toolbar-btn-bold.orvya-glyph::before { font-weight: 700; }
#toolbar #id-toolbar-btn-italic.orvya-glyph::before { font-style: italic; font-family: Georgia, serif !important; }
#toolbar #id-toolbar-btn-underline.orvya-glyph::before { text-decoration: underline; }
#box-right-btn-group .orvya-qat { display: inline-flex; gap: 2px; margin-right: 8px; align-items: center; }
#box-right-btn-group > .hedset:has(#slot-btn-edit-mode), #box-right-btn-group > .hedset:has(> .btn-slot:not([id])), #box-right-btn-group #tlb-box-users { display: none !important; }
#box-right-btn-group .orvya-actions { display: inline-flex; align-items: center; gap: 8px; margin: 0 8px 0 4px; }
#box-right-btn-group .orvya-action { height: 28px; min-width: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 10px; border-radius: 4px; border: 1px solid ${c.line}; background: ${c.card}; color: ${c.text}; font-size: 13px; line-height: 1; cursor: pointer; white-space: nowrap; }
#box-right-btn-group .orvya-action:hover:not(:disabled) { background: ${c.hover}; }
#box-right-btn-group .orvya-action.orvya-icon { padding: 0; width: 28px; }
#box-right-btn-group .orvya-action.orvya-primary { background: #0f6cbd; border-color: #0f6cbd; color: #ffffff; }
#box-right-btn-group .orvya-action.orvya-primary:hover:not(:disabled) { background: #115ea3; border-color: #115ea3; }
#box-right-btn-group .orvya-action:disabled { opacity: 0.6; cursor: default; }
#box-right-btn-group .orvya-action svg { width: 16px; height: 16px; flex: none; }
`;
}

/** Ações do visualizador na linha das abas, no desenho dos botões do Office (contorno fino; a principal em azul). */
type EditorActions = { finish: () => void; download: () => void; close: () => void };
const ACTION_ICONS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  download: '<path d="M12 15V3"/><path d="m7 10 5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};
const actionIcon = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
export const FINISH_BUTTON_ID = 'orvya-finish';

function buildActions(doc: Document, actions: EditorActions) {
  const right = doc.getElementById('box-right-btn-group');
  if (!right || right.querySelector('.orvya-actions')) return;
  const box = doc.createElement('div');
  box.className = 'orvya-actions';
  const make = (cls: string, icon: string, label: string, text: string | null, onClick: () => void, id?: string) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = `orvya-action ${cls}`;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    if (id) btn.id = id;
    btn.innerHTML = actionIcon(icon) + (text ? `<span>${text}</span>` : '');
    btn.addEventListener('click', onClick);
    return btn;
  };
  box.append(
    make('orvya-primary', ACTION_ICONS.check, 'Concluir edição', 'Concluir edição', actions.finish, FINISH_BUTTON_ID),
    make('orvya-icon', ACTION_ICONS.download, 'Baixar', null, actions.download),
    make('orvya-icon', ACTION_ICONS.close, 'Fechar', null, actions.close),
  );
  right.appendChild(box);
}

/** Monta a faixa do Word sobre os botões do ONLYOFFICE (mesmos elementos, com os eventos deles). */
function buildRibbon(doc: Document, onExportPdf: () => void) {
  const byId = (id: string) => doc.getElementById(id);
  const slot = (el: HTMLElement) => (el.closest('.btn-slot') as HTMLElement | null) ?? el;
  const caption = (btn: HTMLElement, text: string) => {
    let span = btn.querySelector<HTMLElement>('.caption');
    if (!span) {
      span = doc.createElement('span');
      span.className = 'caption';
      btn.appendChild(span);
    }
    if (span.textContent !== text) span.textContent = text;
  };

  for (const [tab, name] of Object.entries(TAB_NAMES))
    doc.querySelectorAll(`.ribtab > a[data-tab="${tab}"]`).forEach((a) => {
      if (a.textContent !== name) a.textContent = name;
    });

  // Área de Transferência.
  const paste = byId('id-toolbar-btn-paste');
  const cut = byId('id-toolbar-btn-cut');
  const copy = byId('id-toolbar-btn-copy');
  const painter = byId('id-toolbar-btn-copystyle');
  const undo = byId('id-toolbar-btn-undo');
  const redo = byId('id-toolbar-btn-redo');
  const clip = paste?.closest('.group');
  if (paste && cut && copy && painter && clip && !clip.querySelector('.orvya-row')) {
    byId('id-toolbar-btn-save')?.closest('.group')?.setAttribute('data-orvya-hide', '');
    const cutGroup = cut.closest('.group');
    const right = byId('box-right-btn-group');
    if (undo && redo && right) {
      const qat = doc.createElement('div');
      qat.className = 'orvya-qat';
      qat.append(slot(undo), slot(redo));
      right.prepend(qat);
    }
    paste.classList.add('orvya-big');
    slot(paste).classList.add('orvya-bigslot');
    caption(paste, 'Colar');
    const col = doc.createElement('div');
    col.className = 'orvya-col';
    for (const [btn, text] of [
      [cut, 'Recortar'],
      [copy, 'Copiar'],
      [painter, 'Pincel de Formatação'],
    ] as const) {
      btn.classList.add('orvya-cap');
      caption(btn, text);
      col.appendChild(slot(btn));
    }
    const row = doc.createElement('div');
    row.className = 'orvya-row';
    row.append(slot(paste), col);
    clip.replaceChildren(row);
    clip.setAttribute('data-orvya-label', 'Área de Transferência');
    if (cutGroup && cutGroup !== clip) cutGroup.setAttribute('data-orvya-hide', '');
    doc.querySelectorAll('#toolbar .panel.static > .separator').forEach((s) => s.setAttribute('data-orvya-hide', ''));
  }

  // Fonte, Parágrafo e Estilos na Página Inicial; N, I e S.
  const home = doc.querySelector('#toolbar section.panel[data-tab="home"]');
  for (const [selector, label] of HOME_LABELS) {
    const group = home?.querySelector(selector)?.closest('.group');
    if (group && group.getAttribute('data-orvya-label') !== label) group.setAttribute('data-orvya-label', label);
  }
  for (const [id, glyph] of GLYPHS) {
    const btn = byId(id);
    if (btn && btn.getAttribute('data-glyph') !== glyph) {
      btn.classList.add('orvya-glyph');
      btn.setAttribute('data-glyph', glyph);
    }
  }

  // Editando: Localizar (a busca do cabeçalho), Substituir e Selecionar tudo.
  const replace = byId('id-toolbar-btn-replace');
  const selectAll = byId('id-toolbar-btn-select-all');
  const editing = replace?.closest('.group');
  const search = doc.querySelector('#box-right-btn-group .btn-menu-search')?.closest('button') as HTMLElement | null;
  if (replace && selectAll && editing && !editing.querySelector('.orvya-col')) {
    const col = doc.createElement('div');
    col.className = 'orvya-col';
    if (search) {
      search.querySelector('.icon')?.classList.remove('icon--inverse');
      caption(search, 'Localizar');
      col.appendChild(search);
    }
    for (const [btn, text] of [
      [replace, 'Substituir'],
      [selectAll, 'Selecionar tudo'],
    ] as const) {
      btn.classList.add('orvya-cap');
      caption(btn, text);
      col.appendChild(slot(btn));
    }
    editing.replaceChildren(col);
    editing.setAttribute('data-orvya-label', 'Editando');
  }

  // Exportar em PDF, depois de Parágrafo.
  const paragraph = home?.querySelector('#slot-btn-markers')?.closest('.group');
  if (paragraph && !home?.querySelector('.orvya-pdf')) {
    const separator = doc.createElement('div');
    separator.className = 'separator long';
    const group = doc.createElement('div');
    group.className = 'group small';
    group.setAttribute('data-orvya-label', 'Exportar em PDF');
    const row = doc.createElement('div');
    row.className = 'orvya-row';
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-toolbar orvya-big orvya-pdf';
    btn.title = 'Exportar em PDF';
    btn.innerHTML = `${PDF_ICON}<span class="caption">Exportar em PDF</span>`;
    btn.addEventListener('click', onExportPdf);
    row.appendChild(btn);
    group.appendChild(row);
    paragraph.after(separator, group);
  }

  // Nomes dos grupos das outras abas.
  for (const [tab, labels] of Object.entries(PANEL_LABELS)) {
    const groups = doc.querySelectorAll(`#toolbar section.panel[data-tab="${tab}"] > .group`);
    labels.forEach((label, i) => {
      const group = groups[i];
      if (label && group && group.getAttribute('data-orvya-label') !== label) group.setAttribute('data-orvya-label', label);
    });
  }
}

function styleRibbon(frame: HTMLIFrameElement | null, dark: boolean, onExportPdf: () => void, actions: EditorActions) {
  let doc: Document | null = null;
  try {
    doc = frame?.contentDocument ?? null;
  } catch {
    return;
  }
  const toolbar = doc?.getElementById('toolbar');
  if (!doc?.head || !toolbar || doc.getElementById(RIBBON_STYLE_ID)) return;
  const tabs = doc.querySelector<HTMLElement>('#toolbar .box-tabs')?.offsetHeight ?? 32;
  const style = doc.createElement('style');
  style.id = RIBBON_STYLE_ID;
  style.textContent = ribbonCss(tabs + 118, doc.getElementById('statusbar')?.offsetHeight ?? 0, dark);
  doc.head.appendChild(style);
  const root = doc;
  const build = () => {
    buildRibbon(root, onExportPdf);
    buildActions(root, actions);
  };
  build();
  new MutationObserver(build).observe(toolbar, { childList: true, subtree: true });
  frame?.contentWindow?.dispatchEvent(new Event('resize'));
}

/**
 * Tabelas sem borda sem as linhas de grade tracejadas, como no Word com "Exibir Linhas de Grade" desligado: as alças de
 * mover e redimensionar continuam aparecendo ao passar o mouse. É uma opção interna do editor (sdkjs), sem parâmetro na
 * configuração.
 */
function hideTableGridlines(frame: HTMLIFrameElement | null) {
  try {
    const api = (frame?.contentWindow as (Window & { editor?: { put_ShowTableEmptyLine?: (on: boolean) => void } }) | null)
      ?.editor;
    api?.put_ShowTableEmptyLine?.(false);
  } catch {
    // Quadro já fechado.
  }
}

let status: Promise<boolean> | null = null;
/** Se a edição de .docx está ligada no servidor (o botão Editar só aparece com ela). */
export function docEditorEnabled(): Promise<boolean> {
  status ??= api.get<{ enabled: boolean }>('/doc-editor/status').then(
    (r) => r.enabled,
    () => {
      status = null;
      return false;
    },
  );
  return status;
}

/** Pede ao servidor que salve agora e espera a gravação do arquivo ("Concluir edição"). */
export function finishDocEditing(key: string) {
  return api.post<{ saved: boolean }>(`/doc-editor/sessions/${encodeURIComponent(key)}/finish`);
}

/**
 * Editor de .docx (ONLYOFFICE) no lugar da prévia: abre a sessão pela API, carrega o script do editor e o monta no
 * quadro. O salvamento vai direto do ONLYOFFICE para o servidor, por cima do arquivo original.
 */
export function DocxEditor({
  target,
  onSession,
  onReady,
  finishing,
  onFinish,
  onClose,
}: {
  target: DocEditTarget;
  onSession: (key: string) => void;
  /** O editor está montado, com Concluir edição, Baixar e Fechar na linha das abas. */
  onReady: (ready: boolean) => void;
  finishing: boolean;
  onFinish: () => void;
  onClose: () => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const sessionRef = useRef(onSession);
  sessionRef.current = onSession;
  const handlers = useRef({ onReady, onFinish, onClose });
  handlers.current = { onReady, onFinish, onClose };
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const targetKey = JSON.stringify(target);

  useEffect(() => {
    let closed = false;
    let editor: DocsEditor | null = null;
    setState('loading');
    setError(null);
    void (async () => {
      try {
        const dark = document.documentElement.classList.contains('dark');
        const [session] = await Promise.all([
          api.post<{ key: string; config: Record<string, unknown> }>('/doc-editor/sessions', {
            ...(JSON.parse(targetKey) as DocEditTarget),
            dark,
          }),
          loadDocsApi(),
        ]);
        const root = holder.current;
        if (closed || !root || !window.DocsAPI) return;
        const id = `doc-editor-${session.key}-${Date.now()}`;
        const mount = document.createElement('div');
        mount.id = id;
        root.replaceChildren(mount);
        // Aparência do Word: tema claro (ou escuro, com o app), abas sublinhadas sobre o fundo da barra e sem o nome do
        // arquivo na linha das abas (ele já está no cabeçalho do visualizador).
        const editorConfig = session.config.editorConfig as { customization?: Record<string, unknown> } | undefined;
        const config = {
          ...session.config,
          editorConfig: {
            ...editorConfig,
            customization: {
              ...editorConfig?.customization,
              uiTheme: dark ? 'theme-dark' : 'theme-white',
              toolbarHideFileName: true,
              hideRightMenu: true,
              features: { tabStyle: { mode: 'line', change: false }, tabBackground: { mode: 'toolbar', change: false } },
            },
          },
        };
        editor = new window.DocsAPI.DocEditor(id, {
          ...config,
          events: {
            onAppReady: () => {
              if (closed) return;
              const frame = root.querySelector('iframe');
              styleFrame(frame);
              frameRef.current = frame;
              styleRibbon(frame, dark, () => editor?.downloadAs('pdf'), {
                finish: () => handlers.current.onFinish(),
                download: () => editor?.downloadAs('docx'),
                close: () => handlers.current.onClose(),
              });
              hideTableGridlines(frame);
              setState('ready');
              handlers.current.onReady(true);
            },
            // "Exportar em PDF": o ONLYOFFICE converte e devolve o endereço do arquivo no cache dele (mesma origem).
            // Baixar: a versão em edição, como .docx, pelo mesmo caminho.
            onDownloadAs: (event: { data?: { url?: string; fileType?: string } }) => {
              const url = event.data?.url;
              if (!url) return;
              const title = String((session.config.document as { title?: string } | undefined)?.title ?? 'documento');
              const link = document.createElement('a');
              link.href = url;
              link.download = `${title.replace(/\.docx$/i, '')}.${event.data?.fileType || 'pdf'}`;
              document.body.appendChild(link);
              link.click();
              link.remove();
            },
            onDocumentReady: () => hideTableGridlines(frameRef.current),
            onError: () => {
              if (closed) return;
              setError(new Error('O editor encontrou um erro ao abrir o arquivo.'));
              setState('failed');
            },
          },
        });
        // A folha entra assim que o quadro carrega, antes de a interface aparecer.
        const frame = root.querySelector('iframe');
        frame?.addEventListener('load', () => styleFrame(frame));
        styleFrame(frame);
        sessionRef.current(session.key);
      } catch (e) {
        if (closed) return;
        setError(e);
        setState('failed');
      }
    })();
    return () => {
      closed = true;
      handlers.current.onReady(false);
      try {
        editor?.destroyEditor();
      } catch {
        // O quadro já saiu da página.
      }
    };
  }, [targetKey, attempt]);

  // "Concluir edição" da linha das abas mostra o salvamento em andamento.
  useEffect(() => {
    const btn = frameRef.current?.contentDocument?.getElementById(FINISH_BUTTON_ID) as HTMLButtonElement | null;
    if (!btn) return;
    btn.disabled = finishing;
    const label = btn.querySelector('span');
    if (label) label.textContent = finishing ? 'Salvando…' : 'Concluir edição';
  }, [finishing, state]);

  return (
    <div className="absolute inset-0">
      <div ref={holder} className={state === 'failed' ? 'hidden' : 'size-full'} />
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted">
          <Spinner label="Abrindo o editor…" />
        </div>
      )}
      {state === 'failed' && (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="flex max-w-md flex-col items-center gap-3 rounded-lg bg-popover p-8 text-center ring-1 ring-border">
            <Icon name="file-slash" size="xl" className="text-muted-foreground" />
            <p className="m-0 text-base font-semibold">Não foi possível abrir o editor.</p>
            <p className="m-0 text-sm text-muted-foreground">{errorMessage(error)}</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
