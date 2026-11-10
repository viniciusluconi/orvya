import { Tooltip } from '@orvya/ui';
import { useEffect, useState } from 'react';
import { Button, Icon, IconButton, Modal, useToast } from '@orvya/ui';
import { copyText } from '@/lib/clipboard';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { OPS } from './api';
import type { CliImage } from './cli-images';

const imageUrl = (image: CliImage, tabId: string) => image.remote ? image.source : `/api/v1${OPS}/cli/images/preview?${new URLSearchParams({ path: image.source, tabId })}`;

function Thumbnail({ image, tabId, onOpen, onReady }: { image: CliImage; tabId: string; onOpen: () => void; onReady: () => void }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!failed || image.remote || attempt >= 2) return;
    const timer = setTimeout(() => { setFailed(false); setAttempt((value) => value + 1); }, 1500 * (attempt + 1));
    return () => clearTimeout(timer);
  }, [failed, attempt, image.remote]);
  return (
    <Tooltip content={image.source}><ShadButton
      variant="ghost"
      className="h-auto flex-[0_0_calc(var(--space-12)*2)] cursor-zoom-in flex-col items-stretch gap-1 py-1 text-left text-foreground whitespace-normal hover:bg-muted [&[hidden]]:hidden"
      hidden={!ready}
      aria-label={`Ampliar imagem: ${image.label}`}
      onClick={onOpen}
    >
      {!failed && <img key={attempt} className="h-[var(--space-12)] w-full object-contain" src={imageUrl(image, tabId)} alt={image.label} referrerPolicy="no-referrer" onLoad={() => { setReady(true); onReady(); }} onError={() => setFailed(true)} />}
      <span className="max-w-[calc(var(--space-12)*2)] truncate text-xs">{image.label}</span>
    </ShadButton></Tooltip>
  );
}

export function CliImages({ images, tabId, visible, onClose }: { images: CliImage[]; tabId: string; visible: boolean; onClose: () => void }) {
  const toast = useToast();
  const [selected, setSelected] = useState<CliImage | null>(null);
  const [ready, setReady] = useState<Set<string>>(() => new Set());
  const copyImage = async () => {
    if (!selected) return;
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('clipboard');
      // ClipboardItem aceita PNG; converte também JPG, GIF e WEBP antes de copiar.
      const png = (async () => {
        const response = await fetch(imageUrl(selected, tabId), { referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error('image');
        const bitmap = await createImageBitmap(await response.blob());
        try {
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('canvas');
          context.drawImage(bitmap, 0, 0);
          return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('png')), 'image/png'));
        } finally { bitmap.close(); }
      })();
      void png.catch(() => undefined); // a permissão pode ser recusada antes de terminar o fetch
      // Registra a escrita durante o gesto do usuário, inclusive em Safari.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      toast.success('Imagem copiada.');
    } catch {
      toast.error('Não foi possível copiar a imagem. Para imagens externas, o servidor precisa permitir acesso pelo navegador.');
    }
  };
  return (
    <>
      <div id={`cli-images-${tabId}`} role="region" className="flex shrink-0 items-start gap-1 border-t border-border px-2 py-1 [&[hidden]]:hidden" aria-label="Imagens da CLI" hidden={!visible || !images.some((image) => ready.has(image.source))}>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {images.map((image) => <Thumbnail key={image.source} image={image} tabId={tabId} onOpen={() => setSelected(image)} onReady={() => setReady((current) => new Set([...current, image.source]))} />)}
        </div>
        <IconButton size="icon-sm" label="Fechar bloco de imagens" onClick={onClose}><Icon name="close" size={16} /></IconButton>
      </div>
      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.label} width="var(--size-modal-w-lg)" footer={
        <>
          <Button variant="outline" onClick={() => void copyImage()}>Copiar imagem</Button>
          <Button variant="outline" onClick={() => selected && void copyText(selected.source, toast)}>Copiar caminho</Button>
          <Button variant="outline" icon={<Icon name="close" size={20} className="size-5!" />} onClick={() => setSelected(null)}>Fechar imagem</Button>
        </>
      }>
        {selected && <div tabIndex={0} aria-label="Prévia da imagem; Ctrl+C para copiar" onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'c') {
            event.preventDefault();
            event.stopPropagation();
            void copyImage();
          }
        }}><img className="block max-h-[65vh] w-full object-contain" src={imageUrl(selected, tabId)} alt={selected.label} referrerPolicy="no-referrer" /></div>}
      </Modal>
    </>
  );
}
