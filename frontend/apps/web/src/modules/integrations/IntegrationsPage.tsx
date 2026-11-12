import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Icon, PageHeader, Skeleton, useToast, type BadgeTone } from '@orvya/ui';
import { GoogleLogo } from '@/components/GoogleSignIn';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { copyText } from '@/lib/clipboard';
import { useAccounts } from '@/modules/financial/api';
import { AdminTabs } from '@/modules/admin/AdminTabs';
import { useOdsignConnection, useOdsignEnabled } from '@/modules/odsign/api';

type Status = { label: string; tone: BadgeTone };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Cartão de integração: ícone, nome, situação atual, descrição e ações. */
function IntegrationCard({ icon, title, status, loading, children, actions }: {
  icon: ReactNode;
  title: string;
  status?: Status;
  loading?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <header className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary-text">{icon}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="m-0 text-base font-semibold">{title}</h3>
          {loading ? <Skeleton width={120} height={20} /> : status && <span><Badge tone={status.tone}>{status.label}</Badge></span>}
        </div>
      </header>
      <div className="flex-1 text-sm text-muted-foreground [&_p]:m-0">{children}</div>
      {actions && <footer className="flex flex-wrap gap-2">{actions}</footer>}
    </article>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <div>
        <h2 className="m-0 text-base font-semibold">{title}</h2>
        <p className="m-0 text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{children}</div>
    </section>
  );
}

/** Integrações (Admin › Integrações): situação real de cada conexão do escritório e do usuário, com o próximo passo. */
export default function IntegrationsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const perms = usePerms();
  const me = useMe();
  const canFinance = perms.can('financial.access');

  // Sem acesso ao financeiro o card de cobrança não aparece e a API recusaria (403): nem consulta as contas.
  const accounts = useAccounts(canFinance);
  const pub = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }) => api.get<{ googleLoginEnabled?: boolean }>('/public/settings', undefined, { signal }),
    staleTime: 300_000,
  });

  const credentialed = (accounts.data ?? []).filter((a) => a.chargeEnabled);
  const pending = (accounts.data ?? []).filter((a) => !a.chargeEnabled && a.chargeStatus === 'WEBHOOK_PENDING');
  const chargeStatus: Status = credentialed.length
    ? { label: `Ativa · ${plural(credentialed.length, 'conta credenciada', 'contas credenciadas')}`, tone: 'success' }
    : pending.length ? { label: 'Credenciamento pendente', tone: 'warning' } : { label: 'Não configurada', tone: 'neutral' };
  const chargeTarget = credentialed[0] ?? pending[0];

  // ODSign: conta de assinatura eletrônica do escritório (o módulo só existe com a funcionalidade ligada pela API).
  const odsignEnabled = useOdsignEnabled();
  const odsign = useOdsignConnection(odsignEnabled);
  const odsignStatus: Status = !odsign.data?.connected
    ? { label: 'Não configurada', tone: 'neutral' }
    : odsign.data.status === 'INVALID' ? { label: 'Token recusado pelo ODSign', tone: 'danger' } : { label: 'Conectada', tone: 'success' };

  const google = me.user.google;
  const showGoogle = !!google || !!pub.data?.googleLoginEnabled;

  const copyFeed = async () => {
    const id = toast.loading('Buscando o link da agenda…');
    try {
      const feed = await api.get<{ url: string }>('/me/ical-url');
      // A cópia conclui o mesmo aviso (copiado ou orientação para copiar manualmente).
      await copyText(feed.url, toast, 'Link da agenda copiado. Cole no seu aplicativo de calendário.', id);
    } catch (e) {
      toast.error(errorMessage(e), { id });
    }
  };

  return (
    <>
      <AdminTabs active="integrations" />
      <PageHeader title="Integrações" subtitle="Conecte o Orvya aos serviços que o escritório já usa e acompanhe a situação de cada conexão." />
      <div className="flex max-w-[1100px] flex-col gap-8">
        {(canFinance || odsignEnabled) && (
          <Section title="Do escritório" description="Valem para toda a equipe e são configuradas pelos responsáveis.">
            {odsignEnabled && (
              <IntegrationCard
                icon={<Icon name="signature" size="lg" />}
                title="ODSign (assinatura eletrônica)"
                status={odsignStatus}
                loading={odsign.isLoading}
                actions={
                  <>
                    {odsign.data?.canManage && (
                      <Button variant={odsign.data.connected ? 'outline' : 'default'} onClick={() => navigate('/app/odsign/settings')}>
                        {odsign.data.connected ? 'Gerenciar conexão' : 'Conectar o ODSign'}
                      </Button>
                    )}
                    {odsign.data?.connected && <Button variant="outline" onClick={() => navigate('/app/odsign')}>Ver envelopes</Button>}
                  </>
                }
              >
                <p>Envie documentos para assinatura com todas as formas de envio e de autenticação do ODSign, acompanhe cada destinatário, baixe o documento assinado e vincule os envelopes aos contatos e processos.</p>
              </IntegrationCard>
            )}
            {canFinance && <IntegrationCard
              icon={<Icon name="paid" size="lg" />}
              title="Cobranças (Asaas ou Efí Bank)"
              status={chargeStatus}
              loading={accounts.isLoading}
              actions={
                <Button
                  variant={credentialed.length ? 'outline' : 'default'}
                  onClick={() => navigate(chargeTarget ? `/app/financial/accounts/${chargeTarget.id}/charge-provider` : '/app/financial/settings')}
                >
                  {credentialed.length ? 'Gerenciar credenciamento' : pending.length ? 'Concluir credenciamento' : 'Credenciar uma conta'}
                </Button>
              }
            >
              <p>Emita boletos, Pix, carnês e cobranças por cartão a partir de uma conta financeira credenciada no provedor.</p>
            </IntegrationCard>}
          </Section>
        )}

        <Section title="Pessoais" description="Valem só para a sua conta.">
          <IntegrationCard
            icon={<Icon name="calendar_month" size="lg" />}
            title="Agenda no seu calendário"
            status={{ label: 'Disponível', tone: 'info' }}
            actions={
              <>
                <Button icon={<Icon name="content_copy" />} onClick={copyFeed}>Copiar link da agenda</Button>
                <Button variant="outline" onClick={() => navigate('/app/profile/calendar')}>Configurar</Button>
              </>
            }
          >
            <p>Veja suas atividades no Google Agenda, Outlook ou Apple Calendar pelo feed iCal. A sincronização é somente leitura e o tempo de atualização depende do aplicativo.</p>
          </IntegrationCard>
          {showGoogle && (
            <IntegrationCard
              icon={<GoogleLogo size={22} />}
              title="Conta Google"
              status={google ? { label: 'Conectada', tone: 'success' } : { label: 'Não conectada', tone: 'neutral' }}
              actions={
                <Button variant={google ? 'outline' : 'default'} onClick={() => navigate('/app/profile/security')}>
                  {google ? 'Gerenciar conexão' : 'Conectar conta Google'}
                </Button>
              }
            >
              <p>{google?.email ? `Entre no Orvya com um clique usando ${google.email}.` : 'Entre no Orvya com um clique usando sua conta Google, sem digitar senha.'}</p>
            </IntegrationCard>
          )}
        </Section>

        <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
          <Icon name="help" size="sm" aria-hidden />
          Precisa de ajuda com alguma integração? <Link to="/app/support">Acesse o Suporte</Link>.
        </p>
      </div>
    </>
  );
}
