import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { NEWS_CATEGORIES, publicNewsPageSchema, type PublishedNewsItem } from '@orvya/shared';
import { Badge, Button, Chip, EmptyState, ErrorState, FilterButton, FilterChips, Icon, Modal, SearchBox, Spinner, type BadgeTone, type IconName } from '@orvya/ui';
import { api } from '@/lib/api';
import { TZ } from '@/lib/format';
import './PublicNews.css';

export const publicNewsKey = ['public', 'news'] as const;
type Category = PublishedNewsItem['category'];
const categoryStyles = {
  NEWS: { icon: 'rocket_launch', tone: 'success' }, GUIDE: { icon: 'menu_book', tone: 'info' },
  ANNOUNCEMENT: { icon: 'campaign', tone: 'warning' }, RELEASE: { icon: 'history', tone: 'neutral' },
} satisfies Record<Category, { icon: IconName; tone: BadgeTone }>;
const categories = Object.keys(NEWS_CATEGORIES) as Category[];
const normalizeSearch = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

function NewsTag({ category }: { category: Category }) {
  const { icon, tone } = categoryStyles[category];
  return <Badge tone={tone} data-category={category}><Icon name={icon} />{NEWS_CATEGORIES[category]}</Badge>;
}

/** A categoria se aplica no clique. O rascunho da pesquisa só existe enquanto o painel está aberto. */
function CategoryChoices({ value, onPick }: { value: Category | null; onPick: (category: Category) => void }) {
  const [search, setSearch] = useState('');
  const options = categories.filter(category => normalizeSearch(NEWS_CATEGORIES[category]).includes(normalizeSearch(search)));
  return <div className="flex flex-col items-start gap-2 p-4">
    <SearchBox inputLabel="Pesquisar categorias" placeholder="Pesquisar categorias" value={search} onChange={setSearch} />
    {options.map(category => <Button key={category} variant="ghost" aria-pressed={value === category}
      className="w-full justify-start aria-pressed:bg-accent" onClick={() => onPick(category)}>{NEWS_CATEGORIES[category]}</Button>)}
    {!options.length && <div role="status"><EmptyState compact hideIllustration title="Nenhuma categoria encontrada" /></div>}
  </div>;
}

function NewsDate({ iso }: { iso: string }) {
  return <time dateTime={iso}>{new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', timeZone: TZ })}</time>;
}

function NewsStory({ item }: { item: PublishedNewsItem }) {
  return <article className="public-news-story">
    <NewsDate iso={item.publishedAt} />
    <NewsTag category={item.category} />
    {item.category === 'RELEASE' ? <>
      {item.body && <><h3>Notas da revisão</h3><p>{item.body}</p></>}
      {item.changes.length > 0 && <><h3>Alterações realizadas</h3><ul>{item.changes.map((change, index) => <li key={index}>{change}</li>)}</ul></>}
    </> : <p>{item.body}</p>}
  </article>;
}

function NewsFeed({ archive = false }: { archive?: boolean }) {
  const [category, setCategory] = useState<Category | null>(null);
  const [pane, setPane] = useState<PublishedNewsItem | 'history' | null>(null);
  const limit = archive ? 3 : 15;
  const news = useInfiniteQuery({
    queryKey: [...publicNewsKey, category, limit],
    queryFn: async ({ pageParam, signal }) => {
      const page = await api.get('/public/news', { cursor: pageParam, category, limit }, { signal });
      return publicNewsPageSchema.parse(page);
    },
    initialPageParam: null as string | null,
    getNextPageParam: page => page.nextCursor,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const items = new Map(news.data?.pages.flatMap(page => page.items).map(item => [item.id, item] as const));
  const history = pane === 'history';
  return <>
    <div className="flex flex-wrap justify-end gap-2 bg-muted/50 p-2">
      <FilterButton title="Categorias de notícias" panelClassName="dark" label="Filtrar notícias por categoria" count={category ? 1 : 0}>
        {(close) => <CategoryChoices value={category} onPick={next => { setCategory(next); close(); }} />}
      </FilterButton>
      {category && <FilterChips><Chip filter onRemove={() => setCategory(null)} removeLabel="Limpar filtro de notícias">{NEWS_CATEGORIES[category]}</Chip></FilterChips>}
    </div>
    {items.size ? (
      <ol className="public-news-list" aria-busy={news.isFetchingNextPage}>
        {Array.from(items.values(), item => <li key={item.id}><article className="public-news-card">
          <NewsDate iso={item.publishedAt} />
          <NewsTag category={item.category} />
          <h3><Button variant="link" size="inline" className="public-news-open" aria-haspopup="dialog" onClick={() => setPane(item)}>{item.title}</Button></h3>
          <p className="public-news-preview">{item.body || (item.category === 'RELEASE' && item.changes[0])}</p>
        </article></li>)}
      </ol>
    ) : news.isError ? <ErrorState title="Não foi possível carregar as notícias." onRetry={() => void news.refetch()} />
      : news.isPending ? <Spinner label="Carregando notícias…" />
        : <div role="status"><EmptyState compact hideIllustration title={category ? 'Nenhuma notícia nesta categoria' : 'Nenhuma notícia publicada no momento'} /></div>}
    {!archive ? (items.size > 0 || category !== null) && (
      <Button variant="link" className="public-news-more" aria-haspopup="dialog" onClick={() => setPane('history')}>Acesse o Histórico</Button>
    ) : news.isFetchNextPageError ? (
      <ErrorState title="Não foi possível carregar as notícias anteriores." onRetry={() => void news.fetchNextPage()} />
    ) : news.hasNextPage && (
      <Button variant="link" className="public-news-more" disabled={news.isFetching} loading={news.isFetchingNextPage} onClick={() => void news.fetchNextPage()}>Ver notícias anteriores</Button>
    )}
    <Modal open={pane !== null} placement="drawer" size="medium" className="dark public-news-panel" unpadded={history}
      onClose={() => setPane(null)} title={history ? 'Histórico de notícias' : pane?.title}
      headerActions={pane && !history && <Button variant="link" onClick={() => setPane(archive ? null : 'history')}>{archive ? 'Voltar ao histórico' : 'Acesse o Histórico'}</Button>}>
      {history ? <NewsFeed archive /> : pane && <NewsStory item={pane} />}
    </Modal>
  </>;
}

export function PublicNews({ inert }: { inert?: boolean }) {
  return <aside inert={inert} id="noticias" tabIndex={-1} aria-labelledby="public-news-title" className="public-news">
    <h2 id="public-news-title" className="public-news-heading">Notícias do Orvya</h2>
    <NewsFeed />
  </aside>;
}
