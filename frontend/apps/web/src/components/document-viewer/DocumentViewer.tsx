import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, Icon, IconButton, Modal, Spinner, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { DocxDocument } from './DocxDocument';
import { PdfDocument } from './PdfDocument';
import { printPdf } from './pdf';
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
  const toast = useToast();
  const { load, name: fallbackName } = source;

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
      onClose={onClose}
      title={name}
      smallTitle
      dividers
      unpadded
      headerActions={
        <>
          {source.tabUrl && (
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
          <IconButton label="Baixar" disabled={!loaded} onClick={download}>
            <Icon name="download" />
          </IconButton>
        </>
      }
    >
      <div className="relative h-full min-h-0 bg-muted">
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
        ) : loaded.kind === 'docx' ? (
          <DocxDocument blob={loaded.blob} label={name} onFailed={() => setUnreadable(true)} onEscape={onClose} />
        ) : (
          <ImageDocument blob={loaded.blob} label={name} onFailed={() => setUnreadable(true)} />
        )}
      </div>
    </Modal>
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
