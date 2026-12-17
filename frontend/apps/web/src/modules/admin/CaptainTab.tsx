import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Field,
  FormStack,
  Icon,
  ProgressBar,
  Skeleton,
  Switch,
  TextInput,
  useToast,
} from '@orvya/ui';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { sidebarNavigationItemClass } from '@orvya/ui/shadcn/sidebar';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import {
  STATUS_KEY,
  formatCredits,
  type CaptainAccountView,
  type CaptainFeature,
  type CaptainUsageView,
} from '@/modules/captain/api';
import {
  CAPTAIN_CONFIG_SECTIONS,
  KNOWLEDGE_SECTIONS,
  captainConfigHref,
  type CaptainConfigSection,
  type KnowledgeSection,
} from '@/modules/captain/configLinks';

// A base de conhecimento é uma área por si: carrega só quando o escritório a tem ligada.
const KnowledgePage = lazy(() => import('@/modules/captain/knowledge/KnowledgePage'));

const KEY = ['captain', 'account'] as const;

const FEATURES: { key: CaptainFeature; label: string; hint: string }[] = [
  {
    key: 'editor',
    label: 'Botão Assistente nos textos',
    hint: 'Linguagem simples, mais formal, mais curto, corrigir e traduzir.',
  },
  {
    key: 'publications',
    label: 'Publicações',
    hint: 'Resumo, providência e prazo sugerido com os feriados do escritório.',
  },
  {
    key: 'triage',
    label: 'Triagem automática das publicações',
    hint: 'Cada publicação que chega é lida sozinha: urgência, resumo e prazo calculado, para conferir. Usa até 80% das respostas do plano no mês, nunca respostas extras.',
  },
  { key: 'matters', label: 'Processos', hint: 'Resumo, situação atual, linha do tempo e próximos passos.' },
  {
    key: 'copilot',
    label: 'Assistente',
    hint: 'Perguntar ao Assistente sobre prazos, processos, publicações, clientes e financeiro.',
  },
  {
    key: 'research',
    label: 'Pesquisa em fontes oficiais',
    hint: 'No chat, o Assistente pesquisa jurisprudência e leis em sites de tribunais, do governo e do Legislativo, com o link de cada fonte.',
  },
  {
    key: 'knowledge',
    label: 'Base de conhecimento',
    hint: 'O Assistente aprende com os documentos do escritório e responde pelas perguntas que a equipe aprovou.',
  },
];

const FEATURE_USAGE: Record<string, string> = {
  EDITOR: 'Textos',
  PUBLICATIONS: 'Publicações',
  MATTERS: 'Processos',
  COPILOT: 'Perguntas',
  KNOWLEDGE: 'Base de conhecimento',
};

// O mesmo item do menu principal (AppShell): 38 px de altura, ícone de 16 px, fundo cinza no hover e na página atual.
const NAV_ITEM = cn(
  sidebarNavigationItemClass,
  'h-9.5 cursor-pointer border-0 bg-transparent px-3 no-underline',
);
// Subitens: menores, com a linha vertical à esquerda (o desenho próprio do menu do Assistente, mantido a pedido do dono).
const NAV_SUB_ITEM =
  'flex h-7 w-full items-center rounded-lg px-2.5 text-left text-[13px] text-muted-foreground no-underline transition-colors outline-none hover:bg-action-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 aria-[current=page]:bg-action-hover aria-[current=page]:font-medium aria-[current=page]:text-foreground';

/**
 * Menu lateral do Assistente: Funcionalidades, Utilização, Uso e consumo e Assistente do escritório, que abre os subitens
 * da base de conhecimento (assistentes, documentos, perguntas, cenários e ferramentas).
 */
function CaptainNav({ section, sub }: { section: CaptainConfigSection; sub: KnowledgeSection | null }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(section === 'assistant');
  useEffect(() => {
    if (section === 'assistant') setOpen(true);
  }, [section]);
  return (
    // A coluna da navegação secundária (SecondarySidebar): fundo e divisória do menu principal, na largura dele.
    <nav
      aria-label="Configurações do Assistente"
      className="min-w-0 shrink-0 bg-sidebar px-2 pt-1 pb-1 text-sidebar-foreground lg:w-(--size-sidebar-w) lg:self-stretch lg:border-r lg:border-sidebar-border lg:pb-4"
    >
      <ul className="m-0 flex list-none flex-col gap-px p-0">
        {CAPTAIN_CONFIG_SECTIONS.map((item) =>
          item.key === 'assistant' ? (
            <li key={item.key}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls="captain-nav-assistant"
                className={NAV_ITEM}
                onClick={() => {
                  if (section !== 'assistant') {
                    setOpen(true);
                    navigate(captainConfigHref('assistant', 'assistants'));
                  } else setOpen((v) => !v);
                }}
              >
                <Icon name={item.icon} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
                <ChevronDownIcon
                  aria-hidden
                  className={cn('ml-auto size-4! shrink-0 transition-transform', !open && '-rotate-90')}
                />
              </button>
              {open && (
                <ul
                  id="captain-nav-assistant"
                  className="m-0 mt-0.5 ml-[1.1rem] flex list-none flex-col gap-0.5 border-0 border-l border-solid border-border p-0 pl-2"
                >
                  {KNOWLEDGE_SECTIONS.map((s) => (
                    <li key={s.key}>
                      <Link
                        to={captainConfigHref('assistant', s.key)}
                        aria-current={section === 'assistant' && sub === s.key ? 'page' : undefined}
                        className={NAV_SUB_ITEM}
                      >
                        <span className="min-w-0 truncate">{s.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ) : (
            <li key={item.key}>
              <Link
                to={captainConfigHref(item.key)}
                aria-current={section === item.key ? 'page' : undefined}
                className={NAV_ITEM}
              >
                <Icon name={item.icon} aria-hidden />
                <span className="min-w-0 truncate text-sm">{item.label}</span>
              </Link>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

/** A base jurídica do assistente, comum a todos os escritórios: só a versão e a data. */
function LegalBaseCard() {
  const q = useQuery({
    queryKey: ['captain', 'legal-base'],
    queryFn: ({ signal }) =>
      api.get<{ legalBase: { version: number; label: string | null; baseDate: string } | null }>(
        '/captain/legal-base',
        undefined,
        { signal },
      ),
  });
  const b = q.data?.legalBase;
  if (!b) return null;
  return (
    <Card className="mt-5" title="Base jurídica do assistente" icon={<Icon name="book-open" />}>
      <p className="m-0 text-sm">
        O Assistente redige e analisa peças seguindo a base jurídica do assistente, versão {b.version}, de{' '}
        {b.baseDate}. As instruções, diretrizes e limites do assistente do escritório valem mais que ela.
      </p>
      <p className="mb-0 text-xs text-muted-foreground">
        Os dados usados nas peças (razão social, signatários, preposto e conta para alvará) ficam em
        Configurações › Escritório › Peças e assinaturas.
      </p>
    </Card>
  );
}

/**
 * Configurações › Assistente: um menu lateral com uma página para cada parte — o que o Assistente faz no escritório, quem pode
 * usar e o teto de créditos, os créditos do mês e o assistente do escritório (a base de conhecimento). É tela de
 * administrador.
 */
export default function CaptainTab() {
  const path = (useParams()['*'] ?? '').split('/').filter(Boolean);
  const section = CAPTAIN_CONFIG_SECTIONS.find((s) => s.key === path[0])?.key ?? null;
  const sub = KNOWLEDGE_SECTIONS.find((s) => s.key === path[1])?.key ?? null;
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<CaptainAccountView>('/captain/account', undefined, { signal }),
  });
  const usage = useQuery({
    queryKey: ['captain', 'usage'],
    queryFn: ({ signal }) => api.get<CaptainUsageView>('/captain/usage', undefined, { signal }),
  });
  const [limit, setLimit] = useState('');
  const [saving, setSaving] = useState(false);
  const a = q.data;
  useEffect(() => {
    if (a) setLimit(a.monthlyCreditLimit != null ? String(a.monthlyCreditLimit) : '');
  }, [a]);

  const save = async (body: Record<string, unknown>, message: string) => {
    setSaving(true);
    try {
      qc.setQueryData(KEY, await api.put<CaptainAccountView>('/captain/account', body));
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
      toast.success(message);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  if (!section) return <Navigate to={captainConfigHref('features')} replace />;
  if (section === 'assistant' && !sub)
    return <Navigate to={captainConfigHref('assistant', 'assistants')} replace />;
  if (section !== 'assistant' && path.length > 1) return <Navigate to={captainConfigHref(section)} replace />;
  if (q.isLoading) return <Skeleton height={140} count={2} />;
  if (q.isError || !a)
    return (
      <ErrorCard
        title="Não foi possível carregar o Assistente."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  if (!a.available)
    return (
      <Banner tone="info">
        O Assistente não está disponível no plano do escritório. Fale com o suporte do Orvya para saber como
        incluir.
      </Banner>
    );

  const u = a.usage;
  return (
    <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:gap-0">
      <CaptainNav section={section} sub={sub} />
      <div className="flex min-w-0 flex-1 flex-col gap-5 lg:pl-6">
        {!a.ready && (
          <Banner tone="warning">
            O Assistente está indisponível no momento. A equipe do Orvya já foi avisada.
          </Banner>
        )}
        {section === 'features' && (
          <div>
            <Card className="captain-card" title="Funcionalidades" icon={<Icon name="sliders-h" />}>
              <FormStack>
                {FEATURES.map((f) => (
                  <div key={f.key}>
                    <Switch
                      checked={a.features[f.key]}
                      onChange={(v) =>
                        void save(
                          { features: { [f.key]: v } },
                          v ? `${f.label}: ligado.` : `${f.label}: desligado.`,
                        )
                      }
                      label={f.label}
                    />
                    <p className="m-0 ml-12 text-xs text-muted-foreground">{f.hint}</p>
                  </div>
                ))}
                <p className="m-0 text-xs text-muted-foreground">
                  Processos em segredo de justiça ficam sempre de fora.
                </p>
              </FormStack>
            </Card>
            <LegalBaseCard />
          </div>
        )}
        {section === 'access' && (
          <div>
            <Card title="Utilização" icon={<Icon name="users" />}>
              <FormStack>
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">Quem pode usar o Assistente</span>
                  {/* Dois checkboxes que se excluem: um dos dois fica sempre marcado. */}
                  <div
                    className="flex flex-wrap gap-x-6 gap-y-2"
                    role="group"
                    aria-label="Quem pode usar o Assistente"
                  >
                    <Checkbox
                      id="captain-members-all"
                      label="Toda a equipe"
                      checked={a.members === 'ALL'}
                      onCheckedChange={(v) => {
                        if (v === true && a.members !== 'ALL')
                          void save({ members: 'ALL' }, 'Toda a equipe pode usar o Assistente.');
                      }}
                    />
                    <Checkbox
                      id="captain-members-admins"
                      label="Só administradores"
                      checked={a.members === 'ADMINS'}
                      onCheckedChange={(v) => {
                        if (v === true && a.members !== 'ADMINS')
                          void save({ members: 'ADMINS' }, 'Só os administradores usam o Assistente.');
                      }}
                    />
                  </div>
                  <p className="m-0 text-xs text-muted-foreground">
                    Mudar estas opções e ver o uso é sempre só para administradores.
                  </p>
                </div>
                <Field label="Teto de créditos por mês" htmlFor="captain-limit">
                  <div className="flex items-center gap-2">
                    <TextInput
                      id="captain-limit"
                      inputMode="numeric"
                      className="w-28"
                      placeholder="Sem teto"
                      value={limit}
                      onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))}
                    />
                    <span className="text-sm text-muted-foreground">créditos</span>
                    <Button
                      variant="outline"
                      className="ml-auto"
                      loading={saving}
                      disabled={limit === (a.monthlyCreditLimit ? String(a.monthlyCreditLimit) : '')}
                      onClick={() =>
                        void save({ monthlyCreditLimit: limit ? Number(limit) : null }, 'Teto salvo.')
                      }
                    >
                      Salvar
                    </Button>
                  </div>
                </Field>
                <p className="mb-0 -mt-2 text-[12px] text-muted-foreground">
                  Em branco: valem só os créditos do plano. Cada pergunta gasta créditos conforme o tamanho do
                  trabalho; acabados os do mês, o Assistente para até o dia 1º.
                </p>
              </FormStack>
            </Card>
          </div>
        )}
        {section === 'usage' && (
          <div>
            <Card
              title="Uso e consumo"
              icon={<Icon name="chart-bar" />}
              meta={`${u.month.slice(5)}/${u.month.slice(0, 4)}`}
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <p className="m-0 text-xs text-muted-foreground">Créditos do mês</p>
                  <p className="m-0 text-2xl font-semibold">
                    {formatCredits(u.left)}
                    <span className="text-sm font-normal text-muted-foreground">
                      {' '}
                      de {formatCredits(u.total)} restantes
                    </span>
                  </p>
                  <ProgressBar
                    label="Créditos do mês usados"
                    value={u.total > 0 ? Math.min(100, Math.round((u.used / u.total) * 100)) : 100}
                    tone={u.blocked ? 'danger' : u.low ? 'warning' : 'success'}
                  />
                  <p className="m-0 text-xs text-muted-foreground">
                    {u.actions} {u.actions === 1 ? 'resposta' : 'respostas'} no mês
                    {a.monthlyCreditLimit && a.monthlyCreditLimit < u.planCredits
                      ? ` · teto do escritório: ${formatCredits(a.monthlyCreditLimit)} de ${formatCredits(u.planCredits)} do plano`
                      : ''}
                    .
                  </p>
                  {u.blocked ? (
                    <Banner tone="danger">
                      Os créditos deste mês acabaram. O Assistente volta a responder no dia 1º.
                    </Banner>
                  ) : u.low ? (
                    <Banner tone="warning">Restam menos de 20% dos créditos do mês.</Banner>
                  ) : null}
                </div>
                {usage.data && (
                  <>
                    <div className="border-t border-border pt-3 text-sm">
                      <p className="m-0 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                        Por funcionalidade
                      </p>
                      <ul className="m-0 list-none space-y-0.5 p-0">
                        {Object.entries(FEATURE_USAGE).map(([k, label]) => (
                          <li key={k} className="flex justify-between">
                            <span>{label}</span>
                            <span className="tabular-nums">
                              {formatCredits(
                                usage.data.byFeature[k as keyof CaptainUsageView['byFeature']] ?? 0,
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="border-t border-border pt-3 text-sm">
                      <p className="m-0 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                        Por pessoa
                      </p>
                      {usage.data.byUser.length ? (
                        <ul className="m-0 list-none space-y-0.5 p-0">
                          {usage.data.byUser.map((p) => (
                            <li key={p.userId} className="flex justify-between gap-2">
                              <span className="truncate">{p.name}</span>
                              <span className="tabular-nums">{formatCredits(p.credits)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="m-0 text-muted-foreground">Ninguém usou o Assistente neste mês.</p>
                      )}
                      {usage.data.failed > 0 && (
                        <p className="m-0 mt-2 text-xs text-muted-foreground">
                          {usage.data.failed} pedido(s) falharam e não gastaram créditos.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            </Card>
          </div>
        )}
        {section === 'assistant' &&
          (a.features.knowledge ? (
            <Suspense fallback={<Skeleton height={240} />}>
              <KnowledgePage section={sub ?? 'assistants'} />
            </Suspense>
          ) : (
            <Banner tone="info">
              O assistente do escritório usa a Base de conhecimento, que está desligada. Ligue em{' '}
              <Link to={captainConfigHref('features')}>Funcionalidades</Link>.
            </Banner>
          ))}
      </div>
    </div>
  );
}
