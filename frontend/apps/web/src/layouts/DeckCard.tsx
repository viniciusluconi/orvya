import type { ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { deckCardClass, deckPlace, type DeckSpot } from './noticeDeck';

/** Ação do rodapé do card ("Ler mais", "Contratar", "Dispensar"): o texto pequeno e cinza do Chatwoot, que escurece no hover. */
export const CARD_ACTION =
  'inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent p-0 text-xs font-normal text-muted-foreground no-underline transition-all duration-100 ease-out hover:text-foreground hover:no-underline disabled:cursor-default disabled:opacity-50';

/** Moldura da imagem do card, em 5:2 (mais baixa que o 16:9 do Chatwoot), com a borda clara e o fundo cinza enquanto a imagem carrega. */
export const CARD_IMAGE =
  'mt-2 block aspect-[5/2] w-full overflow-hidden rounded-[6px] border border-border/40 bg-muted p-0';

/**
 * Card do fim do menu (teste grátis, lembrete da OAB e Novidades), no desenho dos cards de novidades do Chatwoot: o
 * título numa linha (com reticências), o texto em cinza em até duas linhas, a imagem opcional (`media`) e o rodapé com
 * a ação à esquerda (`action`) e o "Dispensar" à direita (`dismiss`). Branco, com borda clara, 8 px de canto e uma sombra
 * leve que aumenta no hover; compacto, com 10 px de respiro e 8 px entre o texto, a imagem e o rodapé. Na pilha (`spot`), um card de trás mostra só a borda de cima; o clique nela (ou o botão
 * "Mostrar…", pelo teclado) o traz para a frente (`onFront`, com `true` pelo teclado).
 */
export function DeckCard({
  slot,
  tone,
  spot,
  leaving = false,
  onFront,
  title,
  titleClass,
  description,
  media,
  action,
  dismiss,
}: {
  slot: string;
  tone?: string;
  spot?: DeckSpot;
  leaving?: boolean;
  onFront?: (keyboard: boolean) => void;
  title: string;
  titleClass?: string;
  description?: string;
  media?: ReactNode;
  action?: ReactNode;
  dismiss?: { label?: string; onClick: () => void; disabled?: boolean };
}) {
  const place = deckPlace(spot);
  const back = place === 'back';
  return (
    <div
      data-slot={slot}
      data-tone={tone}
      data-deck={place}
      data-leaving={leaving || undefined}
      role={place ? 'group' : undefined}
      aria-label={place ? title : undefined}
      tabIndex={place ? -1 : undefined}
      className={cn('group-data-[collapsible=icon]:hidden', deckCardClass(spot, leaving))}
    >
      <div
        inert={back || leaving || undefined}
        className="flex h-full w-full flex-col justify-between rounded-lg border bg-card p-2.5 text-card-foreground shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] transition-all duration-200 hover:shadow-[0_1px_3px_0_rgb(0_0_0/0.1),0_1px_2px_-1px_rgb(0_0_0/0.1)]"
      >
        <div>
          <p className={cn('m-0 mb-0.5 line-clamp-1 text-sm font-semibold', titleClass)}>{title}</p>
          {description && (
            <p className="m-0 line-clamp-2 text-xs leading-snug text-muted-foreground">{description}</p>
          )}
        </div>
        {media}
        {(action || dismiss) && (
          <div className="mt-2 flex items-center justify-between gap-2">
            {action ?? <span />}
            {dismiss && (
              <button
                type="button"
                className={CARD_ACTION}
                disabled={dismiss.disabled}
                onClick={dismiss.onClick}
              >
                {dismiss.label ?? 'Dispensar'}
              </button>
            )}
          </div>
        )}
      </div>
      {back && (
        // Atrás, só a borda de cima aparece acima do card da frente: é ela que recebe o clique.
        <button
          type="button"
          data-slot={`${slot}-front`}
          aria-label={`Mostrar: ${title}`}
          onClick={(e) => onFront?.(e.detail === 0)}
          className="absolute inset-0 cursor-pointer rounded-lg border-0 bg-transparent p-0"
        />
      )}
    </div>
  );
}
