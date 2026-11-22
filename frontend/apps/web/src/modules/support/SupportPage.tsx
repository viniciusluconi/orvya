import { ErrorCard } from '@/components/ErrorCard';
import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon, Button, Card, IconButton, IllustrationArt, PageHeader, Skeleton, type IllustrationName } from '@orvya/ui';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { siteUrl } from '@/lib/siteLinks';

interface SupportLinks {
  videos?: { title: string; url: string; thumbnail?: string }[];
}


const open = (url?: string) => url && window.open(url, '_blank', 'noopener,noreferrer');

/** Atalhos para os módulos mais usados, com uma dica de por onde começar. */
const GUIDES: { art: IllustrationName; title: string; tip: string; to: string; action: string }[] = [
  { art: 'matters', title: 'Processos', tip: 'Cadastre ou busque processos no tribunal e acompanhe andamentos, prazos e audiências em um só lugar.', to: '/app/matters', action: 'Abrir processos' },
  { art: 'calendar', title: 'Agenda', tip: 'Organize tarefas, eventos, prazos e audiências em lista, por semana ou por mês e delegue para a equipe.', to: '/app/calendar', action: 'Abrir agenda' },
  { art: 'contacts', title: 'Contatos e CRM', tip: 'Mantenha clientes e partes organizados e acompanhe cada atendimento no quadro do CRM.', to: '/app/contacts', action: 'Abrir contatos' },
  { art: 'documents', title: 'Documentos', tip: 'Gere documentos a partir de modelos, e guarde arquivos.', to: '/app/documents', action: 'Abrir documentos' },
];

/** Guias e vídeos de uso. O chat do Assistente de IA não faz parte desta versão (decisão do responsável). */
export default function SupportPage() {
  const me = useMe();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['public', 'settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ support: SupportLinks }>('/public/settings', undefined, { signal }), staleTime: 300_000 });
  const links = q.data?.support ?? {};
  const videos = (links.videos ?? []).filter((v) => v?.url);
  const track = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => track.current?.scrollBy({ left: dir * 320, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const firstName = (me.user.nickname || me.user.name).split(/\s+/)[0];
  // Ilustrações do lugar, iguais para todas as pessoas (SVG nas cores da paleta e do tema).
  const art = (name: IllustrationName, className: string) => <IllustrationArt name={name} className={className} />;

  return (
    <>
      <PageHeader title="Suporte" />
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
        <Skeleton count={3} height={80} />
      ) : (
        <div className="flex max-w-[1100px] flex-col gap-6">
          <section aria-labelledby="support-hero" className="flex flex-col items-center gap-4 rounded-lg border border-border bg-card px-6 py-8 text-center">
            {art('support', 'h-auto w-full max-w-[360px]')}
            <h2 id="support-hero" className="m-0 font-heading text-xl font-normal">Olá, {firstName}! Como podemos ajudar?</h2>
          </section>

          <Card
            title="Central de ajuda"
            action={<Button iconRight={<Icon name="arrow_forward" />} onClick={() => open(siteUrl('/ajuda'))}>Abrir a central de ajuda</Button>}
          >
            <p className="m-0 text-sm text-muted-foreground">Guias passo a passo de todas as funcionalidades do Orvya, com busca por assunto, problemas comuns e as mensagens que aparecem na tela.</p>
          </Card>

          <section aria-labelledby="support-guides" className="flex flex-col gap-3">
            <h2 id="support-guides" className="m-0 font-heading text-base font-normal">Comece por aqui</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {GUIDES.map((g) => (
                <Card key={g.to} className="h-full">
                  <div className="flex h-full flex-col items-start gap-3">
                    {art(g.art, 'h-auto w-full max-w-[240px] self-center')}
                    <h3 className="m-0 text-sm font-normal">{g.title}</h3>
                    <p className="m-0 flex-1 text-sm text-muted-foreground">{g.tip}</p>
                    <Button variant="link" size="sm" className="px-0" iconRight={<Icon name="arrow_forward" />} onClick={() => navigate(g.to)}>
                      {g.action}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          </section>

          <Card>
            <div className="grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              {art('videos', 'h-auto w-full max-w-[360px] justify-self-center')}
              <div className="flex min-w-0 flex-col items-start gap-3">
                <h2 className="m-0 font-heading text-base font-normal">Aprenda mais sobre o Orvya</h2>
                {videos.length === 0 ? (
                  <p className="m-0 text-sm text-muted-foreground">Em breve, vídeos com dicas de uso estarão disponíveis aqui.</p>
                ) : (
                  <div className="flex w-full items-center gap-1">
                    <IconButton label="Vídeos anteriores" variant="ghost" onClick={() => scroll(-1)} size="icon-sm">
                      <Icon name="chevron_left" />
                    </IconButton>
                    <div className="flex min-w-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto pb-1" ref={track}>
                      {videos.map((v, i) => (
                        <ShadButton
                          key={i}
                          variant="ghost"
                          className="group/video h-auto w-[200px] flex-none snap-start flex-col items-stretch text-left whitespace-normal"
                          onClick={() => open(v.url)}
                        >
                          <span
                            className="flex h-28 items-center justify-center rounded-md bg-border bg-cover bg-center bg-no-repeat text-primary-text group-hover/video:outline-2 group-hover/video:outline-border dark:group-hover/video:outline-accent group-hover/video:outline-solid"
                            style={v.thumbnail ? { backgroundImage: `url(${v.thumbnail})` } : undefined}
                          >
                            <Icon name="play_circle" size="2xl" />
                          </span>
                          <span className="text-sm">{v.title}</span>
                        </ShadButton>
                      ))}
                    </div>
                    <IconButton label="Próximos vídeos" variant="ghost" onClick={() => scroll(1)} size="icon-sm">
                      <Icon name="chevron_right" />
                    </IconButton>
                  </div>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
