import { useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { NEWS_CATEGORIES, publicNewsPageSchema, type PublishedNewsItem } from '@orvya/shared';
import { Icon, type IconName } from '@orvya/ui';
import { Badge } from '@orvya/ui/shadcn/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@orvya/ui/shadcn/popover';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@orvya/ui/shadcn/sheet';
import { api } from '@/lib/api';
import { TZ } from '@/lib/format';
import './PublicNews.css';

export const publicNewsKey = ['public', 'news'] as const;
type Category = PublishedNewsItem['category'];
const categoryIcons: Record<Category, IconName> = { NEWS: 'rocket_launch', GUIDE: 'menu_book', ANNOUNCEMENT: 'campaign', RELEASE: 'history' };
const categories = Object.keys(NEWS_CATEGORIES) as Category[];
const normalizeSearch = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

function NewsTag({ category }: { category: Category }) {
  return <Badge className="public-news-tag" data-category={category}>
    <Icon name={categoryIcons[category]} aria-hidden />{NEWS_CATEGORIES[category]}
  </Badge>;
}

function NewsFilter({ value, onChange }: { value: Category | null; onChange: (category: Category | null) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const menu = useRef<HTMLDivElement>(null);
  const query = normalizeSearch(search);
  const options = categories.filter(category => normalizeSearch(NEWS_CATEGORIES[category]).includes(query));

  return <div className="public-news-filter">
    <Popover open={open} onOpenChange={next => { setSearch(''); setOpen(next); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={value ? `Filtrar notícias por categoria: ${NEWS_CATEGORIES[value]}` : 'Filtrar notícias por categoria'}>
          Filtrar por <span className="public-news-filter-icon" aria-hidden />{value && <NewsTag category={value} />}
        </button>
      </PopoverTrigger>
      <PopoverContent ref={menu} align="end" alignOffset={-8} sideOffset={0} className="public-news-menu" aria-label="Categorias de notícias"
        onOpenAutoFocus={event => { event.preventDefault(); menu.current?.focus(); }}>
        <label className="public-news-category-search">
          <input type="search" aria-label="Pesquisar categorias" placeholder="Pesquisar categorias" value={search} onChange={event => setSearch(event.target.value)} />
          <Icon name="search" aria-hidden />
        </label>
        {options.map(category => <button key={category} type="button" aria-pressed={value === category}
          onClick={() => { onChange(category); setOpen(false); }}>
          <NewsTag category={category} />
        </button>)}
        {!options.length && <p role="status">Nenhuma categoria encontrada.</p>}
      </PopoverContent>
    </Popover>
    {value && <button type="button" className="public-news-clear" aria-label="Limpar filtro de notícias" onClick={() => onChange(null)}>
      <Icon name="close" aria-hidden />
    </button>}
  </div>;
}

function NewsClose() {
  return <SheetClose className="public-news-close" aria-label="Fechar"><Icon name="close" aria-hidden /></SheetClose>;
}

function NewsArticle({ item, onHistory }: { item: PublishedNewsItem; onHistory?: () => void }) {
  const date = <time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleDateString('pt-BR', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: TZ,
  })}</time>;
  return <Sheet>
    <article className="public-news-card">
      {date}
      <NewsTag category={item.category} />
      <h3><SheetTrigger asChild><button type="button" className="public-news-open">{item.title}</button></SheetTrigger></h3>
      <p className="public-news-preview">{item.body || (item.category === 'RELEASE' && item.changes[0])}</p>
    </article>
    <SheetContent className="public-news-panel public-news-reader" showCloseButton={false} aria-describedby={undefined}>
      <div className="public-news-panel-bar">
        <NewsClose />
        <SheetClose className="public-news-history-link" onClick={onHistory}>{onHistory ? 'Acesse o Histórico' : 'Voltar ao histórico'}</SheetClose>
      </div>
      <article>
        {date}
        <NewsTag category={item.category} />
        <SheetTitle>{item.title}</SheetTitle>
        {item.category === 'RELEASE' ? (
          <div className="public-news-release">
            {item.body && <>
              <h3>Notas da revisão</h3>
              <p className="public-news-body">{item.body}</p>
            </>}
            {item.changes.length > 0 && <>
              <h3>Alterações realizadas</h3>
              <ul>{item.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>
            </>}
          </div>
        ) : <p className="public-news-body">{item.body}</p>}
      </article>
    </SheetContent>
  </Sheet>;
}

function NewsFeed({ onHistory }: { onHistory?: () => void }) {
  const [category, setCategory] = useState<Category | null>(null);
  const limit = onHistory ? 15 : 3;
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

  return <>
    <NewsFilter value={category} onChange={setCategory} />
    {items.size ? (
      <ol className="public-news-list" aria-busy={news.isFetchingNextPage}>
        {Array.from(items.values(), item => <li key={item.id}><NewsArticle item={item} onHistory={onHistory} /></li>)}
      </ol>
    ) : <div className="public-news-status" role="status">
      {news.isError ? <>Não foi possível carregar as notícias. <button type="button" onClick={() => void news.refetch()}>Tentar novamente</button></>
        : news.isPending ? 'Carregando notícias…' : category ? 'Nenhuma notícia nesta categoria.' : 'Nenhuma notícia publicada no momento.'}
    </div>}
    {onHistory ? (items.size > 0 || category !== null) && (
      <SheetTrigger className="public-news-history-link public-news-more">Acesse o Histórico</SheetTrigger>
    ) : news.hasNextPage && <>
      {news.isFetchNextPageError && <p className="public-news-status" role="alert">Não foi possível carregar as notícias anteriores.</p>}
      <button type="button" className="public-news-history-link public-news-more" disabled={news.isFetching} onClick={() => void news.fetchNextPage()}>
        {news.isFetchingNextPage ? 'Carregando…' : 'Ver notícias anteriores'}
      </button>
    </>}
  </>;
}

export function PublicNews() {
  const [historyOpen, setHistoryOpen] = useState(false);
  return <aside id="noticias" tabIndex={-1} aria-labelledby="public-news-title" className="public-news">
    <h2 id="public-news-title" className="public-news-heading">Notícias do Orvya</h2>
    <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
      <NewsFeed onHistory={() => setHistoryOpen(true)} />
      <SheetContent showCloseButton={false} className="public-news-panel public-news-archive" aria-describedby={undefined}>
        <div className="public-news-panel-bar">
          <NewsClose />
          <SheetTitle>Histórico de notícias</SheetTitle>
        </div>
        <NewsFeed />
      </SheetContent>
    </Sheet>
  </aside>;
}
