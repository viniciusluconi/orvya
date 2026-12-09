import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  DescriptionList,
  Field,
  PasswordInput,
  Skeleton,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import type { FabricaCalculosConfig } from './types';

/**
 * Fábrica de Cálculos (TRF3): a chave `x-api-key` que faz os cálculos previdenciários dos escritórios. O teste
 * fica no cabeçalho da integração. A chave é pedida pelo dono da plataforma no portal da
 * Fábrica e é pessoal e intransferível nos Termos de Uso de lá.
 */
export function FabricaCalculosPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | undefined>();
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'fabrica-calculos'],
    queryFn: ({ signal }) =>
      api.get<FabricaCalculosConfig>('/superadmin/integrations/fabrica-calculos', undefined, { signal }),
  });
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/fabrica-calculos', { apiKey }),
    onMutate: () => toast.loading('Salvando a chave da Fábrica de Cálculos…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Chave salva.', { id });
      setApiKey('');
      setError(undefined);
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setError(e.fieldErrors.apiKey);
      toast.error(errorMessage(e), { id });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del('/superadmin/integrations/fabrica-calculos'),
    onMutate: () => toast.loading('Removendo a chave…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Chave removida do painel.', { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  if (!c) return <Skeleton count={6} height={22} />;
  const ro = !perms.canWrite;
  const fromEnv = c.source === 'env';
  return (
    <div className="space-y-6">
      <Banner tone="info" title="Chave da Fábrica de Cálculos">
        A chave é pedida pelo dono da plataforma no portal da Fábrica de Cálculos (Chave de API, com o login
        da PDPJ-br) e, pelos Termos de Uso de lá, é pessoal e intransferível; o resultado é estimativa sem
        caráter oficial e não pode ser apresentado como oficial; e os dados enviados (CNIS, períodos e
        salários) são processados nos servidores da Fábrica. A disponibilidade dos cálculos previdenciários é
        definida em Planos › Funções.
      </Banner>
      <Card title="Uso" flush>
        <DescriptionList
          inline
          divided
          items={[
            ['Endereço da API', c.baseUrl],
            ['Cálculos concluídos em 24 h', String(c.usage.computed24h)],
            ['Cálculos com falha em 24 h', String(c.usage.failed24h)],
            ['Na fila agora', String(c.usage.queued)],
            ['Cotas', c.limits],
            ...(c.lastTest
              ? [
                  [
                    'Último teste',
                    `${c.lastTest.ok ? 'Aprovado' : 'Falhou'} · ${dateTime(c.lastTest.at)}${c.lastTest.ok ? '' : ` · ${c.lastTest.error ?? ''}`}`,
                  ] as [string, string],
                ]
              : []),
          ]}
        />
      </Card>
      <Card title="Chave de API">
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ro && apiKey.trim()) save.mutate();
          }}
        >
          <Field
            label="Chave de API (x-api-key)"
            htmlFor="fabrica-key"
            error={error}
            hint={
              fromEnv
                ? 'Definida no servidor (FABRICA_CALCULOS_API_KEY).'
                : c.keyMasked
                  ? `Atual: ${c.keyMasked}. Deixe em branco para manter.`
                  : undefined
            }
          >
            <PasswordInput
              id="fabrica-key"
              autoComplete="off"
              value={apiKey}
              disabled={ro || fromEnv}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={c.keyMasked ?? 'Chave da Fábrica de Cálculos'}
            />
          </Field>
          {!ro && !fromEnv && (
            <div className="form-actions">
              {c.keyMasked && (
                <Button
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Remover a chave da Fábrica de Cálculos?',
                        message:
                          'RGPS Benefícios, RGPS Atrasados, a leitura do CNIS e a pesquisa de tempo especial ficam indisponíveis até uma nova chave ser salva. As utilidades do Orvya continuam.',
                        confirmLabel: 'Remover',
                        danger: true,
                      })
                    )
                      remove.mutate();
                  }}
                >
                  Remover chave
                </Button>
              )}
              <Button type="submit" loading={save.isPending} disabled={!apiKey.trim()}>
                Salvar
              </Button>
            </div>
          )}
        </form>
      </Card>
    </div>
  );
}
