import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { CustomRendererProps, StreamdownProps } from 'streamdown';
import { Icon, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { RESPONSE_REHYPE, responseHref } from '@/components/ai-elements/message';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { ITEM_LANGUAGE, TONE, parseItemBlock, plainInline, rehypeTones, settleItemBlock } from './itemBlock';

/** Cartões do chat (itens e confirmações): fundo do cartão, borda cinza, cantos de 12 px e texto de 13 px. */
// Fundo no cinza bem fraco do app (bg-muted/50, o dos cabeçalhos do ai-elements), desde 16/12/2026; antes, bg-card.
export const CAPTAIN_CARD = 'rounded-xl border border-border bg-muted/50 text-[13px]';
/** Linhas "Rótulo: valor" dos cartões: o rótulo em cinza, na largura do maior, e o valor no resto. */
export const CARD_ROWS = 'm-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 text-xs';

/** Sem acento e em minúsculas, para reconhecer o tipo e comparar com o nome. */
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/gu, '').toLowerCase().trim();

/** Ícone de cada tipo de item, os mesmos do menu e das atividades (ActivityTypeIcon). */
const KIND_ICON: [RegExp, IconName][] = [
  [/^(audiencia|sessao|pericia|julgamento)/u, 'gavel'],
  [/^prazo/u, 'stopwatch'],
  [/^tarefa/u, 'clipboard-list'],
  [/^(evento|reuniao|compromisso|atendimento)/u, 'calendar-alt'],
  [/^(atividade|agenda)/u, APP_NAV_ICONS.calendar],
  [/^(processo|caso|acao|recurso|execucao|inventario)/u, APP_NAV_ICONS.matters],
  [/^(contato|cliente|pessoa|empresa|parte|advogad)/u, APP_NAV_ICONS.contacts],
  [/^(assinatura|envelope)/u, APP_NAV_ICONS.signatures],
  [/^(documento|minuta|contrato|peticao|procuracao|modelo|arquivo)/u, APP_NAV_ICONS.documents],
  [/^(publicacao|intimacao|citacao|diario)/u, APP_NAV_ICONS.publications],
  [/^calculo/u, APP_NAV_ICONS.calculations],
  [/^(cobranca|fatura|boleto|parcela)/u, APP_NAV_ICONS.charges],
  [/^(lancamento|financeiro|pagamento|receita|despesa|honorario)/u, APP_NAV_ICONS.financial],
];

const kindIcon = (kind: string): IconName =>
  KIND_ICON.find(([pattern]) => pattern.test(fold(kind)))?.[1] ?? APP_NAV_ICONS.documents;

/** Link do cartão: os mesmos destinos aceitos nas respostas (responseHref); fora deles, só o texto. */
function ItemLink({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  const target = responseHref(href);
  if (!target) return <>{children}</>;
  if (target.startsWith('/app') || target.startsWith('?'))
    return (
      <Link to={target} className={className}>
        {children}
      </Link>
    );
  return (
    <a href={target} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

const VALUE_LINK = 'text-primary-text underline underline-offset-2 [overflow-wrap:anywhere]';
const TITLE_LINK = 'text-foreground no-underline underline-offset-2 hover:text-primary-text hover:underline';

const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|!!(\S|\S.*?\S)!!|\+\+(\S|\S.*?\S)\+\+/gu;

/** Texto de um valor: links e os destaques (**azul**, !!vermelho!!, ++verde++), um dentro do outro se vier assim. */
function inline(text: string, linkClass: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const k = `${key}.${at}`;
    if (m[1] !== undefined)
      out.push(
        <ItemLink key={k} href={m[2]} className={linkClass}>
          {inline(m[1], linkClass, k)}
        </ItemLink>,
      );
    else {
      const tone = m[3] !== undefined ? TONE.primary : m[4] !== undefined ? TONE.danger : TONE.success;
      out.push(
        <span key={k} className={tone}>
          {inline(m[3] ?? m[4] ?? m[5] ?? '', linkClass, k)}
        </span>,
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Bloco ```orvya da resposta como cartão, no estilo dos cartões de confirmação: o ícone do tipo, "Tipo · nome" numa
 * linha (o tipo some quando o nome já começa por ele, como "Audiência de Conciliação") e as linhas "Rótulo: valor" com
 * os destaques. Vários itens no mesmo bloco ficam no mesmo cartão, separados por uma linha fina.
 */
function ItemBlock({ code, isIncomplete }: CustomRendererProps) {
  const sections = parseItemBlock(isIncomplete ? settleItemBlock(code) : code);
  if (!sections.length) return null;
  return (
    <div data-captain-item className={cn(CAPTAIN_CARD, 'flex flex-col px-3')}>
      {sections.map((s, n) => {
        const title = plainInline(s.title);
        const showKind = !!s.kind && !fold(title).startsWith(fold(s.kind));
        return (
          <div
            key={n}
            role="group"
            aria-label={s.kind ? `${s.kind}: ${title}` : title}
            className={cn('flex flex-col gap-1.5 py-2', n > 0 && 'border-t border-border')}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <Icon name={kindIcon(s.kind)} aria-hidden className="size-3.5! shrink-0 text-(--captain-accent)" />
              <p className="m-0 min-w-0 flex-1 truncate" title={title}>
                {showKind && <span className="text-muted-foreground">{s.kind} · </span>}
                <span className="font-medium text-foreground">{inline(s.title, TITLE_LINK)}</span>
              </p>
            </div>
            {s.rows.length > 0 && (
              <div className={CARD_ROWS}>
                {s.rows.map((r, k) =>
                  r.label === null ? (
                    <p key={k} className="col-span-2 m-0 [overflow-wrap:anywhere] text-muted-foreground">
                      {inline(r.value, VALUE_LINK)}
                    </p>
                  ) : (
                    <Fragment key={k}>
                      <span className="text-muted-foreground">{r.label}</span>
                      <span className="min-w-0 [overflow-wrap:anywhere] text-foreground">
                        {inline(r.value, VALUE_LINK)}
                      </span>
                    </Fragment>
                  ),
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Plugins das respostas do Assistente: os blocos ```orvya como cartão e os destaques em cor no texto. */
export const CAPTAIN_PLUGINS: StreamdownProps['plugins'] = {
  renderers: [{ language: ITEM_LANGUAGE, component: ItemBlock }],
};
export const CAPTAIN_REHYPE: StreamdownProps['rehypePlugins'] = [...RESPONSE_REHYPE, rehypeTones];
