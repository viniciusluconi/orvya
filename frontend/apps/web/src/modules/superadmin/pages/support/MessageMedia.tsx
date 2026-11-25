import { useEffect, useState } from 'react';
import { Icon } from '@orvya/ui';
import { bytes } from '@/lib/format';
import { fileUrl, type ItemMedia } from './types';

const LABELS: Record<ItemMedia['type'], string> = { image: 'Imagem', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha', location: 'Localização' };

/**
 * Arquivo dentro do balão, como no WhatsApp: foto e figurinha na própria conversa (clique abre em outra aba), vídeo e áudio
 * com o player do navegador, documento num cartão com o nome, o tipo, o tamanho e o botão de baixar, e a localização com o
 * link para o mapa. Arquivo indisponível (o WhatsApp só guarda os recebidos por 7 dias) diz o motivo.
 */
export function MessageMedia({ media }: { media: ItemMedia }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [media.url]);
  if (media.type === 'location') {
    return (
      <a href={media.url ?? undefined} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-2 rounded-md bg-muted px-3 py-2.5 text-sm font-medium text-primary-text no-underline hover:underline">
        <Icon name="map-marker-alt" size="md" aria-hidden />{media.name ? `${media.name} · ` : ''}Abrir no mapa<Icon name="external-link" size="xs" aria-hidden />
      </a>
    );
  }
  const url = failed || !media.url ? null : fileUrl(media.url);
  if (!url) {
    return <p className="m-0 mb-1 flex items-center gap-1.5 text-sm text-muted-foreground italic"><Icon name="file-alt" aria-hidden />{LABELS[media.type]} indisponível{!failed && media.error ? `: ${media.error}` : ''}</p>;
  }
  if (media.type === 'image' || media.type === 'sticker') {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="mb-1 block" aria-label={`Abrir ${LABELS[media.type].toLowerCase()}`}>
        <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} className={media.type === 'sticker' ? 'block size-32 object-contain' : 'block max-h-80 w-full max-w-[330px] rounded-md bg-muted object-cover'} />
      </a>
    );
  }
  if (media.type === 'video') return <video src={url} controls preload="metadata" onError={() => setFailed(true)} className="mb-1 block max-h-80 w-full max-w-[330px] rounded-md bg-muted" />;
  if (media.type === 'audio') {
    return (
      <div className="mb-1">
        {media.voice && <p className="m-0 mb-1 flex items-center gap-1 text-xs text-muted-foreground"><Icon name="microphone" size="xs" aria-hidden />Mensagem de voz</p>}
        <audio src={url} controls preload="none" onError={() => setFailed(true)} className="block w-72 max-w-full" />
      </div>
    );
  }
  const ext = (media.name ?? '').includes('.') ? (media.name ?? '').split('.').pop() : (media.mime ?? '').split('/').pop();
  return (
    <div className="mb-1 flex min-w-56 items-center gap-3 rounded-md bg-muted py-2 pr-2 pl-3">
      <Icon name="file-alt" size="xl" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{media.name ?? 'Documento'}</span>
        <span className="block text-xs text-muted-foreground">{[ext?.toUpperCase().slice(0, 5), media.size ? bytes(media.size) : null].filter(Boolean).join(' · ')}</span>
      </span>
      <a href={media.url ? fileUrl(media.url, true) : undefined} aria-label="Baixar o documento" title="Baixar" className="flex size-10 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-card"><Icon name="download" size="md" aria-hidden /></a>
    </div>
  );
}
