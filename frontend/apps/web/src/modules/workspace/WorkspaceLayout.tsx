import type { ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import type { HomeBlock, HomeLayout, HomeZone } from './homeLayout';

/**
 * A página do Início em quatro lugares: em cima e embaixo na largura toda e, no meio, a coluna principal com a lateral de
 * 280 px (340 px quando ela tem só os cards de resumo). Lugar vazio não ocupa espaço: sem a lateral (ou sem a principal), a outra usa a largura toda. Cada bloco fica num
 * contêiner (`@container/block`) e se arruma pela largura do lugar, não pela da tela.
 */
export function WorkspaceLayout({
  heading,
  layout,
  blocks,
}: {
  heading: ReactNode;
  layout: HomeLayout;
  blocks: Record<HomeBlock, ReactNode>;
}) {
  const split = layout.main.length > 0 && layout.side.length > 0;
  // A lista de atividades precisa de mais largura que os cards para dividir a linha com a lateral.
  const roomy = layout.main.includes('activities');
  // Só com os cards de resumo, a lateral é mais larga (23/12/2026, pedido do dono); com outro bloco, a largura de sempre.
  const wide = layout.side.length === 1 && layout.side[0] === 'summary';
  // Telas estreitas, numa coluna só: com os cards na lateral, ela vem antes da principal; senão (calendário), fecha a página.
  const sideOrder = layout.side.includes('summary') ? '-order-10' : 'order-10';
  const zone = (name: HomeZone, className?: string) =>
    layout[name].length > 0 && (
      <div data-home-zone={name} className={cn('flex min-w-0 flex-col gap-6', className)}>
        {layout[name].map((block) => (
          <div key={block} data-home-block={block} className="@container/block min-w-0">
            {blocks[block]}
          </div>
        ))}
      </div>
    );
  return (
    <div className="@container/home min-w-0">
      <div className="flex flex-col gap-4">
        <div className="-order-30">{heading}</div>
        {zone('top', '-order-20')}
        <div
          className={cn(
            'contents',
            split && 'items-start gap-x-6',
            split &&
              (roomy
                ? cn(
                    '@[960px]/home:grid',
                    wide
                      ? '@[960px]/home:grid-cols-[minmax(0,1fr)_340px]'
                      : '@[960px]/home:grid-cols-[minmax(0,1fr)_280px]',
                  )
                : cn(
                    'min-[901px]:grid',
                    wide
                      ? 'min-[901px]:grid-cols-[minmax(0,1fr)_340px]'
                      : 'min-[901px]:grid-cols-[minmax(0,1fr)_280px]',
                  )),
          )}
        >
          {zone('main')}
          {zone(
            'side',
            split ? cn(sideOrder, roomy ? '@[960px]/home:order-0' : 'min-[901px]:order-0') : undefined,
          )}
        </div>
        {zone('bottom')}
      </div>
    </div>
  );
}
