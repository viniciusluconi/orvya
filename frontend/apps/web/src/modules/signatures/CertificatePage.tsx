import { PageActionLink } from '@/components/PageActionLink';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, Field, PageHeader, Spinner, TextInput, useDraftGuard, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '@/components/ErrorCard';
import { useSaPerms } from '@/modules/superadmin/ui';

interface Status {
  connected: boolean;
  certificateReady?: boolean;
  certificateSubject?: string;
  certificateNotAfter?: string;
  certificateIsTest?: boolean;
  tsa?: boolean;
  dssVersion?: string;
  message?: string;
}
export default function CertificatePage({ embedded = false }: { embedded?: boolean }) {
  const toast = useToast(),
    qc = useQueryClient(),
    perms = useSaPerms();
  const [file, setFile] = useState<File | null>(null),
    [password, setPassword] = useState('');
  const q = useQuery({
    queryKey: ['sa', 'signature-certificate'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Status>('/platform/signature-certificate', undefined, { signal }),
  });
  const install = useMutation({
    mutationFn: async () => {
      if (!file || file.size > 2 * 1024 * 1024)
        throw new Error('Selecione um certificado PFX/P12 de até 2 MB.');
      const certificate = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('Não foi possível ler o certificado.'));
        reader.readAsDataURL(file);
      });
      return api.post('/platform/signature-certificate', { certificate, password });
    },
    onMutate: () => toast.loading('Instalando e validando o certificado…'),
    onSuccess: (_r, _v, id) => {
      draft.commit();
      setPassword('');
      setFile(null);
      qc.invalidateQueries({ queryKey: ['sa', 'signature-certificate'] });
      toast.success('Certificado instalado e validado.', { id });
    },
    onError: (e, _v, id) => toast.error((e as Error).message || errorMessage(e), { id }),
  });
  const draft = useDraftGuard(!!file || !!password, install.isPending);
  return (
    <>
      {!embedded && <PageHeader
        title="Assinatura digital"
        actions={<PageActionLink to="/superadmin/integrations" icon="arrow_back">Voltar às integrações</PageActionLink>}
      />}
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="stack">
          <Card title="Selo da plataforma">
            <div className="stack">
              <p>
                {q.data?.connected
                  ? q.data.certificateReady === false
                    ? 'Serviço conectado. Instale o certificado para gerar os PDFs assinados.'
                    : 'Serviço conectado e certificado disponível.'
                  : q.data?.message}
              </p>
              {q.data?.certificateIsTest && (
                <Banner tone="warning" title="Certificado de teste">
                  Os PDFs gerados usam um selo de desenvolvimento.
                </Banner>
              )}
              {q.data?.certificateSubject && <p>Titular: {q.data.certificateSubject}</p>}
              {q.data?.certificateNotAfter && <p>Validade: {dateTime(q.data.certificateNotAfter)}</p>}
              <p>Carimbo do tempo: {q.data?.tsa ? 'Configurado' : 'Não configurado (selo B-B)'}</p>
              <Button variant="outline" onClick={() => q.refetch()}>
                Atualizar estado
              </Button>
            </div>
          </Card>
          <Card title="Instalar ou substituir certificado A1">
            <form
              className="stack"
              onSubmit={(ev) => {
                ev.preventDefault();
                install.mutate();
              }}
            >
              <p>
                O certificado e a senha são enviados ao serviço PAdES, que mantém a custódia cifrada. A
                aplicação não armazena a senha.
              </p>
              <Field label="Arquivo PFX ou P12" required>
                <TextInput
                  key={install.isSuccess ? 'installed' : 'pending'}
                  type="file"
                  accept=".pfx,.p12"
                  onChange={(ev) => setFile(ev.target.files?.[0] ?? null)}
                />
              </Field>
              <Field label="Senha do certificado" required>
                <TextInput
                  type="password"
                  value={password}
                  autoComplete="new-password"
                  onChange={(ev) => setPassword(ev.target.value)}
                />
              </Field>
              <div>
                <Button
                  type="submit"
                  disabled={!file || !password || !perms.canWrite}
                  loading={install.isPending}
                >
                  Instalar certificado
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </>
  );
}
