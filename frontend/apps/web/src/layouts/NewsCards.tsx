import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@orvya/ui';
import { isAppPath, type PlatformNotice } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { CARD_ACTION, CARD_IMAGE, DeckCard } from './DeckCard';
import type { DeckSpot } from './noticeDeck';

const NEWS_KEY = ['notices', 'cards'];

/** Novidades do Super Admin (Configurações › Comunicação › Novidades) que o usuário ainda não dispensou, as mais novas primeiro. */
export function useNewsCards(): PlatformNotice[] {
  const q = useQuery({
    queryKey: NEWS_KEY,
    queryFn: ({ signal }) => api.get<PlatformNotice[]>('/notices/cards', undefined, { signal }),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  return q.data ?? [];
}

/** Dispensa uma novidade para o usuário (em todos os escritórios e dispositivos) e a tira da pilha. */
export function useDismissNews() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: string) => api.post(`/notices/${id}/dismiss`, {}),
    onSuccess: (_r, id) =>
      qc.setQueryData<PlatformNotice[]>(NEWS_KEY, (list) => list?.filter((item) => item.id !== id)),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/** Link da novidade: uma tela do app abre na mesma aba ("/app/…"); um site, em outra aba. */
function NewsLink({
  href,
  className,
  children,
  hidden = false,
}: {
  href: string;
  className: string;
  children: ReactNode;
  hidden?: boolean;
}) {
  // A imagem leva ao mesmo lugar do "Ler mais": fica fora do teclado e dos leitores de tela, como atalho do mouse.
  const extra = hidden ? { tabIndex: -1, 'aria-hidden': true } : {};
  return isAppPath(href) ? (
    <Link to={href} className={className} {...extra}>
      {children}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} {...extra}>
      {children}
    </a>
  );
}

/**
 * Card de uma Novidade no fim do menu, junto do card do teste grátis, no desenho dos cards de novidades do Chatwoot
 * (`DeckCard`): título, texto, a imagem (em geral a do artigo do blog) e o rodapé com "Ler mais" e "Dispensar".
 * `onDismiss` vem da pilha, que faz a saída animada antes de dispensar; sem ele (a prévia do Super Admin), o "Dispensar"
 * fica desativado.
 */
export function NewsCard({
  notice,
  spot,
  leaving,
  onFront,
  onDismiss,
}: {
  notice: PlatformNotice;
  spot?: DeckSpot;
  leaving?: boolean;
  onFront?: (keyboard: boolean) => void;
  onDismiss?: () => void;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const href = notice.hasButton && notice.buttonUrl ? notice.buttonUrl : '';
  const image =
    notice.imageUrl && broken !== notice.imageUrl ? (
      <img
        src={notice.imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        className="block size-full rounded-[6px] object-cover"
        onError={() => setBroken(notice.imageUrl)}
      />
    ) : null;
  return (
    <DeckCard
      slot="news-card"
      spot={spot}
      leaving={leaving}
      onFront={onFront}
      title={notice.title}
      description={notice.text || undefined}
      media={
        image &&
        (href ? (
          <NewsLink href={href} className={CARD_IMAGE} hidden>
            {image}
          </NewsLink>
        ) : (
          <div className={CARD_IMAGE}>{image}</div>
        ))
      }
      action={
        href && notice.buttonText ? (
          <NewsLink href={href} className={CARD_ACTION}>
            {notice.buttonText}
          </NewsLink>
        ) : undefined
      }
      dismiss={notice.dismissible ? { onClick: () => onDismiss?.(), disabled: !onDismiss } : undefined}
    />
  );
}
