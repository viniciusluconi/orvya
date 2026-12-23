import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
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
  SecondarySidebar,
  useToast,
} from '@orvya/ui';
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
    hint: 'Cada publicação que chega é lida sozinha: urgência, resumo e prazo calculado, para conferir. Para quando o escritório usa 80% dos créditos do mês, somando o chat e os outros usos, e volta no dia 1º. Publicação com mais de 3 dias não é lida sozinha: use o botão na página dela.',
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

const TriagePaused = () => (
  <Banner tone="warning">
    A triagem automática parou: acabou a parte dos créditos do mês que ela pode usar (80%). Ela volta no dia
    1º; até lá, as publicações chegam sem urgência, resumo nem prazo sugerido.
  </Banner>
);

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
    <Card title="Base jurídica do assistente" icon={<Icon name="book-open" />}>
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
    // Seções no menu da aba Assistente (SecondarySidebar, 17/12/2026; antes, um menu lateral próprio com subitens): as
    // partes da configuração e, depois de uma linha, os subitens da base de conhecimento.
    <SecondarySidebar<string>
      ariaLabel="Configurações do Assistente"
      value={section === 'assistant' ? `assistant/${sub}` : section}
      items={[
        ...CAPTAIN_CONFIG_SECTIONS.filter((item) => item.key !== 'assistant').map((item) => ({
          key: item.key as string,
          label: item.label,
          icon: <Icon name={item.icon} />,
        })),
        ...KNOWLEDGE_SECTIONS.map((item, index) => ({
          key: `assistant/${item.key}`,
          label: item.label,
          divider: index === 0,
        })),
      ]}
      renderLink={(item, props, content) => (
        <Link to={`/app/config/captain/${item.key}`} {...props}>
          {content}
        </Link>
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        {!a.ready && (
          <Banner tone="warning">
            O Assistente está indisponível no momento. Tente mais tarde. Se continuar, fale com o suporte do
            Orvya.
          </Banner>
        )}
        {section === 'features' && (
          <div className="flex flex-col gap-5">
            {a.triagePaused && <TriagePaused />}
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
                  {a.triagePaused && <TriagePaused />}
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
                          {usage.data.failed === 1
                            ? '1 pedido falhou e não gastou créditos.'
                            : `${usage.data.failed} pedidos falharam e não gastaram créditos.`}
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
              A Base de conhecimento está desligada: o Assistente não consulta os documentos nem as perguntas do
              escritório. As instruções e os cenários do assistente continuam valendo; para mudá-los, ligue a
              base em <Link to={captainConfigHref('features')}>Funcionalidades</Link>.
            </Banner>
          ))}
      </div>
    </SecondarySidebar>
  );
}
