import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Banner, Button, Card, Field, Icon, PageHeader, Spinner, TextInput, useToast } from '@orvya/ui';
import { api } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { ErrorCard } from '@/components/ErrorCard';
import type { Envelope, Signer } from './types';

/**
 * Tela exibida logo após "Salvar e enviar": o link individual de cada signatário que já pode
 * assinar e o recebe pelo escritório, gerado a pedido porque cada link obtido entra na trilha de
 * evidências. Quem recebe por e-mail ganha o convite do Orvya; quem aguarda a vez (ordem de grupos)
 * recebe depois, pela página do envelope.
 */
export default function EnvelopeSentPage() {
  const { id } = useParams(),
    navigate = useNavigate();
  const q = useQuery({
    queryKey: ['signatures', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Envelope>(`/signatures/${id}`, undefined, { signal }),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  if (!e) return null;
  const ready = e.signers.filter((s) => ['INVITED', 'VIEWED'].includes(s.status));
  const byLink = ready.filter((s) => s.delivery === 'LINK');
  const byEmail = ready.length - byLink.length;
  const waiting = e.signers.filter((s) => s.status === 'WAITING_TURN');
  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Documento enviado para assinatura"
        actions={
          <Button variant="outline" onClick={() => navigate(`/app/assinaturas/${id}`)}>
            Ver envelope
          </Button>
        }
      />
      <div className="stack">
        {e.status !== 'IN_PROGRESS' ? (
          <Banner>Este envelope não está aguardando assinaturas.</Banner>
        ) : (
          <>
            {byLink.length > 0 && (
              <p className="m-0 text-sm text-muted-foreground">
                Gere o link de cada signatário e compartilhe com a pessoa correspondente.
              </p>
            )}
            {byLink.map((s) => (
              <SignerLink key={s.id} envelopeId={e.id} signer={s} />
            ))}
            {byEmail > 0 && <Banner>{byEmail} signatário(s) recebem o convite por e-mail automaticamente.</Banner>}
            {waiting.length > 0 && (
              <Banner>
                {waiting.length} signatário(s) aguardam a vez na ordem de grupos. O link fica disponível na página do
                envelope quando o grupo anterior concluir.
              </Banner>
            )}
          </>
        )}
        <div className="row">
          <Button variant="ghost" onClick={() => navigate('/app/assinaturas')}>
            Voltar aos envelopes
          </Button>
        </div>
      </div>
    </div>
  );
}

function SignerLink({ envelopeId, signer }: { envelopeId: string; signer: Signer }) {
  const toast = useToast();
  const link = useMutation({
    mutationFn: () => api.post<{ link: string; shareText: string }>(`/signatures/${envelopeId}/signers/${signer.id}/link`),
  });
  return (
    <Card title={signer.name}>
      {link.isError ? (
        <ErrorCard error={link.error} onRetry={() => link.mutate()} />
      ) : !link.data ? (
        <Button loading={link.isPending} icon={<Icon name="link" size={16} />} onClick={() => link.mutate()}>
          Gerar link
        </Button>
      ) : (
        <div className="stack">
          {signer.email && <p className="muted m-0">{signer.email}</p>}
          <Field label={`Link de ${signer.name}`}>
            <TextInput readOnly value={link.data.link} onFocus={(ev) => ev.target.select()} />
          </Field>
          <div className="row">
            <Button icon={<Icon name="content_copy" size={16} />} onClick={() => copyText(link.data.link, toast, 'Link copiado.')}>
              Copiar link
            </Button>
            <Button variant="outline" onClick={() => copyText(link.data.shareText, toast, 'Convite copiado.')}>
              Copiar convite
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
