import { ErrorCard } from '@/components/ErrorCard';
import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon, Button, Card, IconButton, PageHeader, Skeleton } from '@orvya/ui';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';

interface SupportLinks {
  videos?: { title: string; url: string; thumbnail?: string }[];
}

type Art = 'suporte' | 'processos' | 'agenda' | 'contatos' | 'documentos' | 'videos';

const open = (url?: string) => url && window.open(url, '_blank', 'noopener,noreferrer');

/** Atalhos para os módulos mais usados, com uma dica de por onde começar. */
const GUIDES: { art: Art; title: string; tip: string; to: string; action: string }[] = [
  { art: 'processos', title: 'Processos', tip: 'Cadastre ou busque processos no tribunal e acompanhe andamentos, prazos e audiências em um só lugar.', to: '/app/matters', action: 'Abrir processos' },
  { art: 'agenda', title: 'Agenda', tip: 'Organize tarefas, eventos, prazos e audiências em lista, por semana ou por mês e delegue para a equipe.', to: '/app/calendar', action: 'Abrir agenda' },
  { art: 'contatos', title: 'Contatos e CRM', tip: 'Mantenha clientes e partes organizados e acompanhe cada atendimento no quadro do CRM.', to: '/app/contacts', action: 'Abrir contatos' },
  { art: 'documentos', title: 'Documentos', tip: 'Gere documentos a partir de modelos, guarde arquivos e envie para assinatura digital.', to: '/app/documents', action: 'Abrir documentos' },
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
  // Ilustrações próprias da página, no par feminino/masculino; sem gênero informado, o pacote feminino.
  const pack = (me.user as { gender?: string | null }).gender === 'MALE' ? 'male' : 'female';
  const art = (name: Art, className: string) => (
    <img src={`/illustrations/support/${pack}/${name}.webp`} alt="" aria-hidden="true" loading="lazy" decoding="async" className={className} />
  );

  return (
    <>
      <PageHeader title="Suporte" />
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? (
        <Skeleton count={3} height={80} />
      ) : (
        <div className="flex max-w-[1100px] flex-col gap-6">
          <section aria-labelledby="support-hero" className="flex flex-col items-center gap-4 rounded-xl border border-border bg-card px-6 py-8 text-center">
            {art('suporte', 'h-auto w-full max-w-[560px]')}
            <h2 id="support-hero" className="m-0 text-xl font-semibold">Olá, {firstName}! Como podemos ajudar?</h2>
          </section>

          <section aria-labelledby="support-guides" className="flex flex-col gap-3">
            <h2 id="support-guides" className="m-0 text-base font-semibold">Comece por aqui</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {GUIDES.map((g) => (
                <Card key={g.to} className="h-full">
                  <div className="flex h-full flex-col items-start gap-3">
                    {art(g.art, 'aspect-[16/10] h-auto w-full object-contain')}
                    <h3 className="m-0 text-sm font-semibold">{g.title}</h3>
                    <p className="m-0 flex-1 text-sm text-muted-foreground">{g.tip}</p>
                    <Button variant="link" size="sm" className="px-0" iconRight={<Icon name="arrow_forward" size={14} />} onClick={() => navigate(g.to)}>
                      {g.action}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          </section>

          <Card>
            <div className="grid items-center gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              {art('videos', 'h-auto w-full max-w-[520px] justify-self-center')}
              <div className="flex min-w-0 flex-col items-start gap-3">
                <h2 className="m-0 text-base font-semibold">Aprenda mais sobre o Orvya</h2>
                {videos.length === 0 ? (
                  <p className="m-0 text-sm text-muted-foreground">Em breve, vídeos com dicas de uso estarão disponíveis aqui.</p>
                ) : (
                  <div className="flex w-full items-center gap-1">
                    <IconButton label="Vídeos anteriores" variant="ghost" onClick={() => scroll(-1)} size="icon-sm">
                      <Icon name="chevron_left" size={20} />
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
                            className="flex h-28 items-center justify-center rounded-md bg-border bg-cover bg-center bg-no-repeat text-primary-text group-hover/video:outline-2 group-hover/video:outline-[var(--accent)] group-hover/video:outline-solid"
                            style={v.thumbnail ? { backgroundImage: `url(${v.thumbnail})` } : undefined}
                          >
                            <Icon name="play_circle" size={36} />
                          </span>
                          <span className="text-sm">{v.title}</span>
                        </ShadButton>
                      ))}
                    </div>
                    <IconButton label="Próximos vídeos" variant="ghost" onClick={() => scroll(1)} size="icon-sm">
                      <Icon name="chevron_right" size={20} />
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
