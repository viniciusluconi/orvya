import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, Icon, IconButton, Logo, Modal, Spinner, useToast } from '@orvya/ui';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { errorMessage } from '@/lib/api';
import { DocxDocument } from './DocxDocument';
import { DocxEditor, docEditorEnabled, finishDocEditing, type FinishedEditing } from './DocxEditor';
import { PdfDocument } from './PdfDocument';
import { printPdf } from './pdf';
import './document-viewer.css';
import {
  closeDocumentViewer,
  getCurrentDocument,
  kindOf,
  saveBlob,
  subscribeDocumentViewer,
  type DocumentViewerSource,
  type Kind,
} from './viewerStore';

type Loaded = { blob: Blob; name: string; kind: Kind };

/** Visualizador em tela cheia (PDF, Word e imagens), montado uma vez na raiz do app. */
export function DocumentViewerHost() {
  const source = useSyncExternalStore(subscribeDocumentViewer, getCurrentDocument);
  if (!source) return null;
  return <DocumentViewer key={source.key} source={source} onClose={closeDocumentViewer} />;
}

function DocumentViewer({ source, onClose }: { source: DocumentViewerSource; onClose: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [printing, setPrinting] = useState(false);
  // Edição do .docx (ONLYOFFICE): o botão só aparece com o editor ligado no servidor e um alvo editável.
  const [editable, setEditable] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  // Com o editor pronto, Concluir edição, Baixar e Fechar vão para a linha das abas dele, no desenho do Office.
  const [editorReady, setEditorReady] = useState(false);
  const toast = useToast();
  const { load, name: fallbackName, edit, onSaved } = source;

  useEffect(() => {
    let active = true;
    if (edit) void docEditorEnabled().then((on) => active && setEditable(on));
    return () => {
      active = false;
    };
  }, [edit]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    setLoaded(null);
    void (async () => {
      try {
        const file = await load(controller.signal);
        const name = file.name || fallbackName;
        const kind = await kindOf(file.blob, name, file.type ?? file.blob.type);
        if (!controller.signal.aborted) setLoaded({ blob: file.blob, name, kind });
      } catch (e) {
        if (!controller.signal.aborted) setError(e);
      }
    })();
    return () => controller.abort();
  }, [load, fallbackName, attempt]);

  const name = loaded?.name ?? source.name;
  const canEdit = editable && !!edit && loaded?.kind === 'docx' && !unreadable;

  /** A edição não entrou no original (outra pessoa o trocou no meio) e ficou num documento à parte. */
  const warnCopy = (documentId: string) =>
    toast.warning('Sua edição ficou em outro documento.', {
      description: 'O arquivo original foi substituído ou excluído por outra pessoa enquanto você editava.',
      action: { label: 'Abrir', onClick: () => window.location.assign(`/app/documents/${documentId}/edit`) },
    });

  /**
   * Concluir edição: salva agora, espera a gravação e volta para a prévia do arquivo novo. Se a gravação falhar, o editor
   * continua aberto: é onde o texto ainda está.
   */
  const finishEditing = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      const result: FinishedEditing = editKey ? await finishDocEditing(editKey) : { saved: true };
      if (result.failed) {
        toast.error('A edição não foi gravada.', {
          description: `${result.message ?? ''} O texto continua aberto: tente concluir de novo ou baixe uma cópia.`.trim(),
        });
        return;
      }
      if (result.documentId) warnCopy(result.documentId);
      if (!result.saved) {
        toast.error('As alterações ainda estão sendo salvas.', {
          description: 'Elas ficam gravadas em alguns segundos. Abra o arquivo de novo para ver a versão final.',
        });
      }
      setEditing(false);
      setEditorReady(false);
      setEditKey(null);
      setAttempt((n) => n + 1);
      onSaved?.();
    } catch (e) {
      toast.error('Não foi possível concluir a edição.', { description: errorMessage(e) });
    } finally {
      setFinishing(false);
    }
  };

  /** Fechar no meio da edição também salva (o ONLYOFFICE grava sozinho ao fechar; aqui só se adianta). */
  const close = () => {
    if (editing && editKey) {
      void finishDocEditing(editKey).then(
        (result) => {
          if (result.failed)
            toast.error('A edição não foi gravada.', {
              description: `${result.message ?? ''} Abra o arquivo no editor para conferir o texto.`.trim(),
            });
          else if (result.documentId) warnCopy(result.documentId);
          onSaved?.();
        },
        (e) =>
          toast.error('Não foi possível confirmar se a edição foi gravada.', { description: errorMessage(e) }),
      );
    }
    onClose();
  };
  const download = () => loaded && saveBlob(loaded.blob, loaded.name);
  const print = async () => {
    if (!loaded || printing) return;
    setPrinting(true);
    try {
      await printPdf(loaded.blob);
    } catch (e) {
      toast.error('Não foi possível imprimir o PDF.', { description: errorMessage(e) });
    } finally {
      setPrinting(false);
    }
  };
  const downloadButton = (
    <Button variant="default" size="sm" icon={<Icon name="download" />} onClick={download}>
      Baixar
    </Button>
  );

  return (
    <Modal
      open
      placement="screen"
      onClose={close}
      title={<ViewerTitle name={name} />}
      className={editing && editorReady ? 'document-viewer-editing' : undefined}
      smallTitle
      dividers
      unpadded
      headerActions={
        editing && editorReady ? null : (
        <>
          {canEdit &&
            (editing ? (
              <Button
                variant="default"
                size="sm"
                icon={<Icon name="check" />}
                loading={finishing}
                onClick={() => void finishEditing()}
              >
                Concluir edição
              </Button>
            ) : (
              <Button variant="secondary" size="sm" data-with-icon onClick={() => setEditing(true)}>
                {/* Ícone como filho (o `icon` do Button some quando há texto) e `data-with-icon` para o global.css mostrá-lo. */}
                <Icon name="edit" />
                Editar
              </Button>
            ))}
          {source.tabUrl && !editing && (
            <IconButton
              label="Abrir em nova aba (para imprimir)"
              onClick={() => window.open(source.tabUrl, '_blank', 'noopener')}
            >
              <Icon name="external-link" />
            </IconButton>
          )}
          {loaded?.kind === 'pdf' && !unreadable && (
            <IconButton label="Imprimir" loading={printing} onClick={() => void print()}>
              <Icon name="print" />
            </IconButton>
          )}
          <IconButton label="Baixar" disabled={!loaded || editing} onClick={download}>
            <Icon name="download" />
          </IconButton>
        </>
        )
      }
    >
      <div data-document-viewer className="relative h-full min-h-0 bg-muted">
        {error ? (
          <Message title="Não foi possível abrir o arquivo." detail={errorMessage(error)}>
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </Button>
          </Message>
        ) : !loaded ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner label="Carregando o arquivo…" />
          </div>
        ) : unreadable || loaded.kind === 'other' ? (
          <Message
            title={unreadable ? 'Não foi possível mostrar este arquivo.' : 'Este tipo de arquivo não tem pré-visualização.'}
            detail={
              unreadable
                ? 'Ele pode estar danificado ou protegido por senha. Baixe o arquivo para abrir no seu computador.'
                : 'Baixe o arquivo para abrir no programa do seu computador.'
            }
          >
            {downloadButton}
          </Message>
        ) : loaded.kind === 'pdf' ? (
          <PdfDocument blob={loaded.blob} label={name} onFailed={() => setUnreadable(true)} />
        ) : loaded.kind === 'docx' && editing && edit ? (
          <DocxEditor
            target={edit}
            onSession={setEditKey}
            onReady={setEditorReady}
            finishing={finishing}
            onFinish={() => void finishEditing()}
            onClose={close}
            title={name}
          />
        ) : loaded.kind === 'docx' ? (
          <DocxDocument blob={loaded.blob} label={name} onFailed={() => setUnreadable(true)} onEscape={close} />
        ) : (
          <ImageDocument blob={loaded.blob} label={name} onFailed={() => setUnreadable(true)} />
        )}
      </div>
    </Modal>
  );
}

/** Nome do arquivo sem a extensão ("Contrato.pdf" → "Contrato"); sem extensão, o nome inteiro. */
function baseName(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, '') || name;
}

/**
 * Cabeçalho: logo do Orvya à esquerda e, no centro da tela, o ícone do tipo do arquivo (PDF, Word…) com o nome sem a
 * extensão. O centro é absoluto (a superfície do modal é a referência), sem altura própria: fica na linha do logo e não
 * passa por cima dos botões, com o nome cortado em reticências.
 */
function ViewerTitle({ name }: { name: string }) {
  return (
    <span className="flex min-w-0 items-center">
      <span className="flex shrink-0" aria-hidden>
        <Logo height={30} />
      </span>
      <span className="absolute left-1/2 flex max-w-[min(56vw,720px)] -translate-x-1/2 items-center gap-2">
        <span className="flex shrink-0">
          <FileTypeIcon fileName={name} size="md" />
        </span>
        <span className="min-w-0 truncate" title={name}>
          {baseName(name)}
        </span>
      </span>
    </span>
  );
}

function ImageDocument({ blob, label, onFailed }: { blob: Blob; label: string; onFailed: () => void }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-auto p-6">
      <img src={url} alt={label} className="max-h-full max-w-full object-contain shadow-sm" onError={onFailed} />
    </div>
  );
}

function Message({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-3 rounded-lg bg-popover p-8 text-center ring-1 ring-border">
        <Icon name="file-slash" size="xl" className="text-muted-foreground" />
        <p className="m-0 text-base font-semibold">{title}</p>
        {detail && <p className="m-0 text-sm text-muted-foreground">{detail}</p>}
        {children}
      </div>
    </div>
  );
}
