import {
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
  TableCell as MatrixCell,
  TableFooter as MatrixFooter,
} from '@orvya/ui/shadcn/table';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  PageLoading,
  TableSurface,
  useToast,
} from '@orvya/ui';
import type { CalculationInput } from '@orvya/shared/calc/engine/types';
import type { ComputeResponse } from '@orvya/shared/calc/contracts';
import { UI_TEXT, warningNotes } from '@orvya/shared/calc/presentation/messages';
import { buildSheet } from '@orvya/shared/calc/presentation/sheet';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';

type Detail = { id: string; status: string; input: CalculationInput; lastResult: ComputeResponse | null };

/** Memória do último cálculo salvo, com as opções de PDF; a edição fica na página do cálculo. */
export default function CalculationMemoryPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const perms = usePerms();
  const [busy, setBusy] = useState(false);
  const detail = useQuery({
    queryKey: ['calculation', id],
    queryFn: ({ signal }) => api.get<Detail>(`/calculations/${id}`, undefined, { signal }),
  });
  /** Processando → resultado no mesmo aviso; `fn` devolve a mensagem de conclusão. */
  const run = async (loading: string, fn: () => Promise<string>) => {
    setBusy(true);
    try {
      await toast.promise(fn, { loading, success: (message) => message });
    } catch {
      /* o erro já foi avisado */
    } finally {
      setBusy(false);
    }
  };

  if (detail.isPending) return <PageLoading />;
  if (detail.error)
    return (
      <ErrorCard
        title="Não foi possível carregar o cálculo."
        error={detail.error}
        onRetry={() => void detail.refetch()}
      />
    );
  const result = detail.data.lastResult;
  const sheet = result ? buildSheet(result.input, result.result, result.computedAt) : null;
  // No destaque do topo; na planilha (e no PDF) eles são as primeiras notas.
  const warnings = warningNotes(result?.result.warnings ?? []);
  const edit = () => navigate(`/app/calculos/${id}`);

  return (
    <div className="grid min-w-0 gap-3">
      <PageHeader
        title="Memória de cálculo"
        subtitle={detail.data.input.description || undefined}
        actions={
          <>
            <Button variant="outline" icon={<Icon name="pen-to-square" />} onClick={edit}>
              Editar cálculo
            </Button>
            {sheet && (
              <>
                <Button
                  variant="outline"
                  icon={<Icon name="file-alt" />}
                  disabled={busy || perms.readOnly}
                  onClick={() =>
                    run('Salvando PDF em Documentos…', async () => {
                      const d = await api.post<{ documentId: string }>(`/calculations/${id}/save-pdf`);
                      navigate(`/app/documents/${d.documentId}/edit`);
                      return 'PDF salvo em Documentos.';
                    })
                  }
                >
                  Salvar em Documentos
                </Button>
                <Button
                  icon={<Icon name="download" />}
                  loading={busy}
                  onClick={() =>
                    run('Gerando PDF do cálculo…', async () => {
                      await api.download(`/calculations/${id}/pdf`);
                      return 'PDF baixado.';
                    })
                  }
                >
                  Baixar PDF
                </Button>
              </>
            )}
          </>
        }
      />
      {detail.data.status === 'STALE' && (
        <Banner tone="warning">
          Os índices foram revisados. Para usar as séries atuais, edite o cálculo e use “Salvar e calcular”.
        </Banner>
      )}
      {warnings.length > 0 && (
        <Banner tone="warning" title={UI_TEXT.warningsTitle}>
          <span className="whitespace-pre-line">{warnings.join('\n')}</span>
        </Banner>
      )}
      {!sheet ? (
        <EmptyState
          illustration="calculations"
          title="Este cálculo ainda não foi calculado"
          description="Use “Salvar e calcular” no cálculo para gerar a memória."
          action={<Button onClick={edit}>Editar cálculo</Button>}
        />
      ) : (
        <Card>
          {sheet.headerLines.map((l, i) => (
            <p key={i} className="m-0 text-sm">
              {l}
            </p>
          ))}
          <div className="max-w-full overflow-auto">
            <TableSurface compact className="[&_th]:bg-muted" caption="Resultado detalhado">
              <MatrixHeader>
                <MatrixRow>
                  {sheet.columns.map((c) => (
                    <MatrixHead key={c.key}>{c.label}</MatrixHead>
                  ))}
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                {sheet.rows.map((r, i) => (
                  <MatrixRow key={i}>
                    {sheet.columns.map((c) => (
                      <MatrixCell key={c.key}>{r.cells[c.key]}</MatrixCell>
                    ))}
                  </MatrixRow>
                ))}
              </MatrixBody>
              <MatrixFooter>
                <MatrixRow>
                  {sheet.columns.map((c) => (
                    <MatrixCell key={c.key}>{sheet.totals[c.key]}</MatrixCell>
                  ))}
                </MatrixRow>
              </MatrixFooter>
            </TableSurface>
          </div>
          <dl className="m-0">
            {sheet.summary.map((s, i) => (
              <div className="flex justify-between gap-3 border-b border-border py-2 last:border-b-0" key={i}>
                <dt>{s.label}</dt>
                <dd className="m-0">
                  <strong className="tabular-nums">
                    {s.sign} {s.value}
                  </strong>
                </dd>
              </div>
            ))}
          </dl>
          {sheet.notes
            .filter((n) => !warnings.includes(n))
            .map((n, i) => (
              <p key={i} className="m-0 text-sm text-muted-foreground">
                {n}
              </p>
            ))}
        </Card>
      )}
    </div>
  );
}
