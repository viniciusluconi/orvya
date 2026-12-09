import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, Modal, PageHeader } from '@orvya/ui';
import { api } from '@/lib/api';
import { siteUrl } from '@/lib/siteLinks';
import { supportChat, useSupportChatState } from '@/lib/supportChat';
import { HelpTopicIcon, type HelpIconName } from './HelpTopicIcon';

/** Vídeos cadastrados no Super Admin (Configurações › Suporte). */
interface SupportLinks {
  videos?: { title: string; url: string; thumbnail?: string }[];
}

/**
 * Os assuntos da central de ajuda (orvya.net/ajuda), na mesma ordem e com os mesmos títulos e descrições do site
 * (desde 29/11/2026), e os ícones do site (HelpTopicIcon). Cada cartão abre a seção em outra aba. Ao criar ou renomear uma seção no site, atualize esta lista.
 */
const TOPICS: { icon: HelpIconName; title: string; tip: string; subject: string; path: string }[] = [
  {
    icon: 'agenda',
    title: 'Agenda, atividades e workflows',
    tip: 'Faça a distribuição de prazos, tarefas, audiências e rotinas.',
    subject: 'agenda',
    path: '/ajuda/agenda/',
  },
  {
    icon: 'contatos',
    title: 'Clientes e atendimentos',
    tip: 'Mantenha o histórico de pessoas, empresas, atendimentos e acessos ao portal.',
    subject: 'clientes',
    path: '/ajuda/clientes/',
  },
  {
    icon: 'equipe',
    title: 'Conta, equipe e permissões',
    tip: 'Organize o escritório, os convites, a visibilidade e as notificações.',
    subject: 'equipe',
    path: '/ajuda/escritorio/',
  },
  {
    icon: 'calculos',
    title: 'Cálculos jurídicos e previdenciários',
    tip: 'Revise parâmetros, consulte a memória e compare cenários.',
    subject: 'cálculos',
    path: '/ajuda/calculos/',
  },
  {
    icon: 'documentos',
    title: 'Documentos e assinaturas',
    tip: 'Guarde arquivos, gere modelos e use a integração de assinatura quando habilitada.',
    subject: 'documentos',
    path: '/ajuda/documentos/',
  },
  {
    icon: 'financeiro',
    title: 'Financeiro, honorários e cobranças',
    tip: 'Acompanhe contas, lançamentos, faturas e cobranças do escritório.',
    subject: 'financeiro',
    path: '/ajuda/financeiro/',
  },
  {
    icon: 'recebidas',
    title: 'Migração e importação',
    tip: 'Confira os formatos disponíveis e valide os dados antes de ampliar uma migração.',
    subject: 'migração',
    path: '/ajuda/migracao/',
  },
  {
    icon: 'planos',
    title: 'Planos e assinaturas',
    tip: 'Entenda a avaliação, a contratação, os limites e a renovação.',
    subject: 'planos',
    path: '/ajuda/planos/',
  },
  {
    icon: 'acesso',
    title: 'Primeiros passos',
    tip: 'Crie seu acesso e volte ao escritório quando precisar.',
    subject: 'primeiros passos',
    path: '/ajuda/primeiros-passos/',
  },
  {
    icon: 'processos',
    title: 'Processos e monitoramento',
    tip: 'Cadastre casos, acompanhe andamentos e administre as vagas de monitoramento.',
    subject: 'processos',
    path: '/ajuda/processos/',
  },
  {
    icon: 'publicacoes',
    title: 'Publicações',
    tip: 'Configure os nomes pesquisados e encaminhe as publicações recebidas.',
    subject: 'publicações',
    path: '/ajuda/publicacoes/',
  },
  {
    icon: 'relatorios',
    title: 'Relatórios e indicadores',
    tip: 'Escolha o conjunto de dados, filtre e exporte o relatório.',
    subject: 'relatórios',
    path: '/ajuda/relatorios/',
  },
  {
    icon: 'ajuda',
    title: 'Resolução de problemas',
    tip: 'Identifique a origem de problemas recorrentes de acesso e de visualização.',
    subject: 'problemas',
    path: '/ajuda/problemas-frequentes/',
  },
];

/** Vídeos de demonstração do site (orvya.net/videos), sem som, com a capa do próprio site. Vêm depois dos cadastrados. */
const SITE_VIDEOS: (Video & { thumbnail: string })[] = [
  {
    title: 'Processos',
    demo: true,
    url: siteUrl('/videos/01-orvya-processos.mp4?v=2'),
    thumbnail: siteUrl('/videos/01-orvya-processos.webp?v=2'),
  },
  {
    title: 'Agenda e prazos',
    demo: true,
    url: siteUrl('/videos/02-orvya-agenda.mp4?v=2'),
    thumbnail: siteUrl('/videos/02-orvya-agenda.webp?v=2'),
  },
  {
    title: 'Financeiro',
    demo: true,
    url: siteUrl('/videos/03-orvya-financeiro.mp4?v=2'),
    thumbnail: siteUrl('/videos/03-orvya-financeiro.webp?v=2'),
  },
];

type Video = { title: string; url: string; thumbnail?: string; demo?: boolean };

/** Código do vídeo num link do YouTube (watch, youtu.be, embed, shorts, live). */
const youtubeId = (url: string) =>
  url.match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/,
  )?.[1];
/** Arquivo de vídeo tocado pelo navegador (o .mp4 do site, por exemplo). */
const isVideoFile = (url: string) => /\.(mp4|webm|ogv|mov)(?:[?#]|$)/i.test(url);

/** Capa do vídeo: a cadastrada no Super Admin ou, sem ela, a miniatura do próprio YouTube. */
function videoCover(v: Video) {
  if (v.thumbnail) return v.thumbnail;
  const id = youtubeId(v.url);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined;
}

/**
 * Vídeo aberto num modal na própria página, sem cabeçalho (só o X sobre o vídeo): YouTube pelo player sem cookies, em
 * 16:9; arquivos pelo player do navegador, com a altura na proporção do próprio vídeo, sem faixas pretas.
 */
function VideoModal({ video, onClose }: { video: Video; onClose: () => void }) {
  const id = youtubeId(video.url);
  return (
    <Modal
      open
      onClose={onClose}
      ariaLabel={video.title}
      title={video.title}
      size="xwide"
      unpadded
      headless
      align="center"
    >
      {id ? (
        <div className="aspect-video w-full bg-black">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
            title={video.title}
            className="block size-full border-0"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : (
        <video
          src={video.url}
          poster={videoCover(video)}
          controls
          autoPlay
          playsInline
          className="block h-auto max-h-[85dvh] w-full bg-black object-contain"
        />
      )}
    </Modal>
  );
}

/**
 * Suporte: no topo, "Em destaque" com os vídeos (os cadastrados no Super Admin e, depois, os de demonstração do site, que
 * aparecem já na abertura e mesmo se a lista falhar); abaixo, os assuntos da central de ajuda em cartões.
 */
export default function SupportPage() {
  const q = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ support: SupportLinks }>('/public/settings', undefined, { signal }),
    staleTime: 300_000,
  });
  const videos: Video[] = [...(q.data?.support?.videos ?? []).filter((v) => v?.url), ...SITE_VIDEOS];
  const [playing, setPlaying] = useState<Video | null>(null);
  // YouTube e arquivos de vídeo tocam no modal; outros endereços (Vimeo, uma página) continuam abrindo em outra aba.
  const play = (v: Video) =>
    youtubeId(v.url) || isVideoFile(v.url)
      ? setPlaying(v)
      : window.open(v.url, '_blank', 'noopener,noreferrer');
  const chat = useSupportChatState();
  return (
    <>
      <PageHeader
        title="Suporte"
        actions={
          chat.available && (
            <Button icon={<Icon name="comment-dot" />} onClick={() => supportChat.open()}>
              Conversar com o suporte
            </Button>
          )
        }
      />
      <div className="flex max-w-[1100px] flex-col gap-6">
        <section
          aria-labelledby="support-featured"
          className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card p-5"
        >
          {/* Cabeçalho com o selo de destaque (estrela no azul suave) e uma linha de apoio. */}
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="inline-grid size-[42px] shrink-0 place-items-center rounded-[9px] bg-primary-soft text-primary"
            >
              <Icon name="star" size="md" />
            </span>
            <div className="flex min-w-0 flex-col">
              <h2 id="support-featured" className="m-0 text-base">
                Em destaque
              </h2>
              <p className="m-0 text-sm text-muted-foreground">Veja o Orvya em ação em vídeos curtos.</p>
            </div>
          </div>
          <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
            {videos.map((v, i) => {
              const cover = videoCover(v);
              return (
                <li key={`${i}-${v.url}`} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => play(v)}
                    aria-label={`Assistir: ${v.title}`}
                    className="group/video flex w-full cursor-pointer flex-col gap-2 rounded-lg border-0 bg-transparent p-0 text-left text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    {/* Capa em 16:9: leve aproximação e véu escuro no hover, "play" branco ao centro e a etiqueta do tipo. */}
                    <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-muted text-primary-text">
                      {cover && (
                        <img
                          src={cover}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="absolute inset-0 size-full object-cover transition-transform duration-300 motion-safe:group-hover/video:scale-105"
                        />
                      )}
                      <span
                        aria-hidden
                        className="absolute inset-0 bg-black/0 transition-colors group-hover/video:bg-black/20"
                      />
                      {/* "Play" sólido em preto no círculo branco (o `play` do app é só o contorno). */}
                      <span
                        aria-hidden
                        className="relative flex size-11 items-center justify-center rounded-full bg-white/95 text-black shadow-(--shadow-floating) transition-transform motion-safe:group-hover/video:scale-110"
                      >
                        <svg viewBox="0 0 2040 2040" className="size-6" focusable="false">
                          <path
                            d="M273.5 1714C273.5 1813 330.5 1860 398.5 1860 428.5 1860 459.5 1850 490.5 1834L1655.5 1153C1738.5 1105 1766.5 1072 1766.5 1020 1766.5 967 1738.5 935 1655.5 887L490.5 206C459.5 189 428.5 180 398.5 180 330.5 180 273.5 227 273.5 326Z"
                            fill="currentColor"
                          />
                        </svg>
                      </span>
                      {v.demo && (
                        <span className="absolute top-2 left-2 rounded-sm bg-black/60 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-white">
                          Demonstração
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 items-start gap-1.5">
                      <Icon
                        name="play-circle"
                        size="xs"
                        aria-hidden
                        className="mt-0.5 shrink-0 text-muted-foreground group-hover/video:text-primary-text-hover"
                      />
                      <span className="line-clamp-2 min-w-0 text-sm font-medium group-hover/video:text-primary-text-hover">
                        {v.title}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <ul
          aria-label="Assuntos da central de ajuda"
          className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3"
        >
          {TOPICS.map((t) => (
            <li key={t.path} className="min-w-0">
              <a
                href={siteUrl(t.path)}
                target="_blank"
                rel="noreferrer"
                aria-label={`${t.title}: ver artigos (abre em outra aba)`}
                className="group/topic flex h-full flex-col items-start gap-2 rounded-lg border border-border bg-card p-5 text-foreground no-underline transition-colors hover:bg-list-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <span className="mb-1">
                  <HelpTopicIcon name={t.icon} />
                </span>
                <h2 className="m-0 text-base">{t.title}</h2>
                <p className="m-0 flex-1 text-sm text-muted-foreground">{t.tip}</p>
                <span className="mt-1 inline-flex items-center gap-1 text-sm text-primary-text group-hover/topic:text-primary-text-hover">
                  Ver artigos sobre {t.subject}
                  <Icon name="arrow-right" size="xs" aria-hidden />
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      {playing && <VideoModal video={playing} onClose={() => setPlaying(null)} />}
    </>
  );
}
