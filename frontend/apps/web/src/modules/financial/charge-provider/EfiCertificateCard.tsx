import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  DescriptionList,
  Icon,
  Skeleton,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import {
  efiBase,
  efiKey,
  useEfiCertificate,
  type CertificateProbe,
  type EfiCertificate,
} from './efiCertificate';

/**
 * Certificado .p12 da API Pix da Efí: necessário para o extrato da conta (a API Cobranças dispensa). O arquivo
 * é conferido no ambiente da conta antes de ser guardado, e cada escopo testado aparece como um selo.
 */
export function EfiCertificateCard({ accountId, canEdit }: { accountId: string; canEdit: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const cert = useEfiCertificate(accountId);
  const [probes, setProbes] = useState<CertificateProbe[] | null>(null);
  const done = (r: EfiCertificate) => {
    qc.setQueryData(efiKey(accountId, 'certificate'), r);
    qc.invalidateQueries({ queryKey: efiKey(accountId) });
    setProbes(r.probes ?? null);
  };
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.upload<EfiCertificate>(`${efiBase(accountId)}/certificate`, form);
    },
    onMutate: () => toast.loading('Enviando certificado…'),
    onSuccess: (r, _v, id) => {
      done(r);
      if (r.probes?.some((p) => !p.ok))
        toast.warning('Certificado salvo, mas a Efí recusou alguns escopos. Confira os escopos testados.', {
          id,
        });
      else toast.success('Certificado salvo. O extrato será sincronizado em instantes.', { id });
    },
    // O motivo da recusa vem no campo `certificate` (arquivo, validade, ambiente ou autorização).
    onError: (e, _v, id) =>
      toast.error(e instanceof ApiError ? (e.fieldErrors.certificate ?? errorMessage(e)) : errorMessage(e), {
        id,
      }),
  });
  const test = useMutation({
    mutationFn: () => api.post<EfiCertificate>(`${efiBase(accountId)}/certificate/test`),
    onMutate: () => toast.loading('Testando certificado…'),
    onSuccess: (r, _v, id) => {
      done(r);
      if (r.probes?.some((p) => !p.ok)) toast.warning('A Efí recusou alguns escopos do certificado.', { id });
      else toast.success('Certificado testado com sucesso.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`${efiBase(accountId)}/certificate`),
    onMutate: () => toast.loading('Removendo certificado…'),
    onSuccess: (_r, _v, id) => (
      qc.invalidateQueries({ queryKey: efiKey(accountId) }),
      setProbes(null),
      toast.success('Certificado removido.', { id })
    ),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const c = cert.data;
  const pick = () => input.current?.click();
  return (
    <Card
      title="Certificado da API Pix (extrato)"
      action={
        canEdit && c?.present ? (
          <div className="row">
            <Button variant="outline" size="sm" loading={test.isPending} onClick={() => test.mutate()}>
              Testar
            </Button>
            <Button variant="outline" size="sm" loading={upload.isPending} onClick={pick}>
              Trocar certificado
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={remove.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Remover certificado?',
                    message:
                      'O saldo e o extrato da conta deixam de ser atualizados. O extrato já sincronizado continua em Relatórios. As cobranças não são afetadas.',
                    confirmLabel: 'Remover',
                    danger: true,
                  })
                )
                  remove.mutate();
              }}
            >
              Remover
            </Button>
          </div>
        ) : undefined
      }
    >
      <input
        ref={input}
        type="file"
        accept=".p12,.pfx,application/x-pkcs12"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) upload.mutate(f);
        }}
      />
      {cert.isError && !c ? (
        <ErrorCard error={cert.error} onRetry={() => void cert.refetch()} />
      ) : !c ? (
        <Skeleton count={2} />
      ) : !c.present ? (
        <div className="stack-sm">
          <p style={{ margin: 0 }}>
            Para gerar o extrato da conta Efí em Relatórios, envie o certificado da sua aplicação. Na Efí:{' '}
            <strong>API › Meus certificados</strong>, gere o certificado do mesmo ambiente desta conta (
            {c.environment === 'PRODUCTION' ? 'produção' : 'homologação'}) e baixe o arquivo .p12. Na
            aplicação, ative os escopos de consulta de saldo, Pix recebidos e Pix enviados.
          </p>
          {canEdit ? (
            <div>
              <Button icon={<Icon name="file-upload" />} loading={upload.isPending} onClick={pick}>
                Enviar certificado (.p12)
              </Button>
            </div>
          ) : (
            <Banner tone="gray">Somente administradores podem enviar o certificado.</Banner>
          )}
        </div>
      ) : (
        <div className="stack-sm">
          <DescriptionList
            items={[
              ['Impressão digital', c.fingerprint],
              ['Válido até', c.expiresAt ? date(c.expiresAt) : 'Não informado no arquivo'],
              [
                'Extrato sincronizado',
                c.statementSyncedAt ? dateTime(c.statementSyncedAt) : 'Aguardando a primeira sincronização',
              ],
            ]}
          />
          {c.expired ? (
            <Banner tone="danger">
              O certificado venceu. Gere um novo na Efí e envie aqui para voltar a atualizar saldo e extrato.
            </Banner>
          ) : c.expiringSoon ? (
            <Banner tone="warning">
              O certificado vence em {c.expiresAt ? date(c.expiresAt) : 'breve'}. Gere um novo na Efí antes do
              vencimento.
            </Banner>
          ) : null}
          {c.statementWarnings?.map((w) => (
            <Banner key={w} tone="warning">
              {w}
            </Banner>
          ))}
        </div>
      )}
      {probes && (
        <div className="row" style={{ marginTop: 'var(--space-3)' }} aria-label="Escopos testados">
          {probes.map((p) => (
            <span key={p.scope} title={p.message ?? undefined}>
              <Badge tone={p.ok ? 'success' : 'danger'} pill>
                <Icon name={p.ok ? 'check' : 'times'} aria-label={p.ok ? 'Autorizado' : 'Recusado'} />{' '}
                {p.label}
              </Badge>
            </span>
          ))}
        </div>
      )}
      {probes?.some((p) => !p.ok) && (
        <p className="muted" style={{ marginBottom: 0 }}>
          Escopos recusados: ative-os na aplicação da Efí (API › Aplicações › editar escopos) e clique em
          Testar.
        </p>
      )}
    </Card>
  );
}
