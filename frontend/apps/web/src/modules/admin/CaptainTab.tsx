import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Field,
  FormStack,
  ProgressBar,
  Skeleton,
  Switch,
  TextInput,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import {
  STATUS_KEY,
  type CaptainAccountView,
  type CaptainFeature,
  type CaptainUsageView,
} from '@/modules/captain/api';

// A base de conhecimento é uma área por si: carrega só quando o escritório a tem ligada.
const KnowledgePage = lazy(() => import('@/modules/captain/knowledge/KnowledgePage'));

const KEY = ['captain', 'account'] as const;

const FEATURES: { key: CaptainFeature; label: string; hint: string }[] = [
  {
    key: 'editor',
    label: 'Botão Captain nos textos',
    hint: 'Linguagem simples, mais formal, mais curto, corrigir e traduzir.',
  },
  {
    key: 'publications',
    label: 'Publicações',
    hint: 'Resumo, providência e prazo sugerido com os feriados do escritório.',
  },
  { key: 'matters', label: 'Processos', hint: 'Resumo, situação atual, linha do tempo e próximos passos.' },
  {
    key: 'copilot',
    label: 'Copilot',
    hint: 'Perguntar ao Captain sobre prazos, processos, publicações, clientes e financeiro.',
  },
  {
    key: 'knowledge',
    label: 'Base de conhecimento',
    hint: 'O Captain aprende com os documentos do escritório e responde pelas perguntas que a equipe aprovou.',
  },
];

const FEATURE_USAGE: Record<string, string> = {
  EDITOR: 'Textos',
  PUBLICATIONS: 'Publicações',
  MATTERS: 'Processos',
  COPILOT: 'Perguntas',
  KNOWLEDGE: 'Base de conhecimento',
};

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Configurações › Captain: o que o Captain faz no escritório, quem pode usar, o teto de respostas do mês e o uso. É
 * tela de administrador.
 */
export default function CaptainTab() {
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
    if (a) setLimit(a.monthlyActionLimit != null ? String(a.monthlyActionLimit) : '');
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

  if (q.isLoading) return <Skeleton height={140} count={2} />;
  if (q.isError || !a)
    return (
      <ErrorCard
        title="Não foi possível carregar o Captain."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  if (!a.available)
    return (
      <Banner tone="info">
        O Captain não está disponível no plano do escritório. Fale com o suporte do Orvya para saber como
        incluir.
      </Banner>
    );

  const u = a.usage;
  return (
    <div className="flex flex-col gap-5">
      {!a.ready && (
        <Banner tone="warning">
          O Captain está indisponível no momento. A equipe do Orvya já foi avisada.
        </Banner>
      )}
      {/* Configuração e uso lado a lado: o que o Captain faz, quem usa e até quanto, e o que já foi usado no mês. */}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card className="captain-card" title="Funcionalidades">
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
        <Card title="Quem usa e teto">
          <FormStack>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Quem pode usar o Captain</span>
              {/* Dois checkboxes que se excluem: um dos dois fica sempre marcado. */}
              <div
                className="flex flex-wrap gap-x-6 gap-y-2"
                role="group"
                aria-label="Quem pode usar o Captain"
              >
                <Checkbox
                  id="captain-members-all"
                  label="Toda a equipe"
                  checked={a.members === 'ALL'}
                  onCheckedChange={(v) => {
                    if (v === true && a.members !== 'ALL')
                      void save({ members: 'ALL' }, 'Toda a equipe pode usar o Captain.');
                  }}
                />
                <Checkbox
                  id="captain-members-admins"
                  label="Só administradores"
                  checked={a.members === 'ADMINS'}
                  onCheckedChange={(v) => {
                    if (v === true && a.members !== 'ADMINS')
                      void save({ members: 'ADMINS' }, 'Só os administradores usam o Captain.');
                  }}
                />
              </div>
              <p className="m-0 text-xs text-muted-foreground">
                Mudar estas opções e ver o uso é sempre só para administradores.
              </p>
            </div>
            <Field label="Teto de respostas por mês" htmlFor="captain-limit">
              <div className="flex items-center gap-2">
                <TextInput
                  id="captain-limit"
                  inputMode="numeric"
                  className="w-28"
                  placeholder="Sem teto"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))}
                />
                <span className="text-sm text-muted-foreground">respostas</span>
                <Button
                  variant="outline"
                  className="ml-auto"
                  loading={saving}
                  disabled={limit === (a.monthlyActionLimit ? String(a.monthlyActionLimit) : '')}
                  onClick={() =>
                    void save({ monthlyActionLimit: limit ? Number(limit) : null }, 'Teto salvo.')
                  }
                >
                  Salvar
                </Button>
              </div>
            </Field>
            <p className="mb-0 -mt-2 text-[12px] text-muted-foreground">
              Em branco: vale só a franquia do plano.
            </p>
          </FormStack>
        </Card>
        <Card title={`Uso de ${u.month.slice(5)}/${u.month.slice(0, 4)}`}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <p className="m-0 text-xs text-muted-foreground">Respostas no mês</p>
              <p className="m-0 text-2xl font-semibold">
                {u.actions}
                <span className="text-sm font-normal text-muted-foreground">
                  {' '}
                  de {u.includedActions} incluídas
                </span>
              </p>
              <ProgressBar
                label="Franquia do mês usada"
                value={
                  u.includedActions > 0 ? Math.min(100, Math.round((u.actions / u.includedActions) * 100)) : 0
                }
                tone={u.actions >= u.includedActions ? 'warning' : 'success'}
              />
            </div>
            {a.monthlyActionLimit ? (
              <div className="flex flex-col gap-1.5">
                <p className="m-0 text-xs text-muted-foreground">
                  Teto do escritório: {a.monthlyActionLimit}
                </p>
                <ProgressBar
                  label="Teto do escritório usado"
                  value={Math.min(100, Math.round((u.actions / a.monthlyActionLimit) * 100))}
                  tone={u.actions >= a.monthlyActionLimit ? 'danger' : 'primary'}
                />
              </div>
            ) : null}
            {u.extraActions > 0 && (
              <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 text-sm">
                <dt className="text-muted-foreground">Extras na fatura</dt>
                <dd className="m-0 text-right font-medium">
                  {u.extraActions}
                  {u.extraActionCents > 0 ? (
                    <span className="font-normal text-muted-foreground">
                      {' '}
                      · {brl(u.extraActions * u.extraActionCents)}
                    </span>
                  ) : null}
                </dd>
              </dl>
            )}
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
                          {usage.data.byFeature[k as keyof CaptainUsageView['byFeature']] ?? 0}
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
                          <span className="tabular-nums">{p.actions}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="m-0 text-muted-foreground">Ninguém usou o Captain neste mês.</p>
                  )}
                  {usage.data.failed > 0 && (
                    <p className="m-0 mt-2 text-xs text-muted-foreground">
                      {usage.data.failed} pedido(s) falharam e não contam.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </Card>
      </div>
      {a.features.knowledge && (
        <Suspense fallback={<Skeleton height={240} />}>
          <KnowledgePage />
        </Suspense>
      )}
    </div>
  );
}
