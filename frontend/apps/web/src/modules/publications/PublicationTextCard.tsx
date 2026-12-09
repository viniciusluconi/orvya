import { useMemo, useState, type ReactNode } from 'react';
import { Card, CopyButton, DescriptionList, Switch } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { highlightSegments, type HighlightKind } from './publicationText';

/** Prazos no vermelho dos prazos da agenda, datas no azul das tarefas e o termo pesquisado como na busca dos andamentos. */
const MARK: Record<HighlightKind, string> = {
  match: 'bg-accent text-accent-foreground',
  deadline:
    'bg-[color-mix(in_srgb,var(--activity-deadline)_14%,transparent)] text-foreground shadow-[inset_0_-1.5px_0_var(--activity-deadline)]',
  date: 'bg-[color-mix(in_srgb,var(--activity-task)_14%,transparent)] text-foreground',
};

/**
 * Texto completo da publicação, para ler sem cortes: tipografia de leitura (linhas de até ~80 caracteres), cópia do texto
 * e, ligados por padrão, os destaques dos prazos e das datas que as regras de sugestão leem, além do termo pesquisado
 * na lista. Os destaques só marcam o texto: as atividades continuam sendo criadas e revisadas no cartão Atividades.
 * Os detalhes (data, diário, número, origem, pesquisa, recebimento) abrem o cartão, acima do texto.
 */
export function PublicationTextCard({
  text,
  query,
  details,
}: {
  text: string;
  query?: string | null;
  details?: [string, ReactNode][];
}) {
  const [marks, setMarks] = useState(true);
  const all = useMemo(() => highlightSegments(text, { query, rules: true }), [text, query]);
  const segments = useMemo(
    () => (marks ? all : highlightSegments(text, { query, rules: false })),
    [all, marks, text, query],
  );
  const found = (kind: HighlightKind) => all.some((segment) => segment.kind === kind);
  const hasRules = found('deadline') || found('date');
  return (
    <Card
      title="Texto da publicação"
      action={
        text && (
          <CopyButton iconOnly text={text} label="Copiar texto" message="Texto da publicação copiado." />
        )
      }
    >
      {/* Dados acima do texto, com as linhas mais juntas que o padrão da lista de dados (4 px em vez de 12 px). */}
      {details && details.length > 0 && (
        <div className="mb-5 border-b border-border pb-4 [&_dl]:gap-y-1 [&_dd]:mb-0 max-md:[&_dd]:mb-1.5">
          <DescriptionList items={details} />
        </div>
      )}
      {!text ? (
        <p className="m-0 text-sm text-muted-foreground">Conteúdo da publicação não informado.</p>
      ) : (
        <div className="min-w-0 space-y-4">
          {hasRules && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
              <Switch checked={marks} onChange={setMarks} label="Destacar prazos e datas" />
              {marks && (
                <span aria-hidden className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {found('deadline') && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn('inline-block size-3 rounded-[3px]', MARK.deadline)} />
                      Prazos
                    </span>
                  )}
                  {found('date') && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn('inline-block size-3 rounded-[3px]', MARK.date)} />
                      Datas
                    </span>
                  )}
                </span>
              )}
            </div>
          )}
          {/* Sem rolagem própria: o texto inteiro fica na página, onde a seleção e a busca do navegador valem sobre ele. */}
          <div
            data-slot="publication-text"
            className="text-sm leading-6 text-foreground whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {segments.map((segment, index) =>
              segment.kind ? (
                <mark
                  key={index}
                  data-mark={segment.kind}
                  className={cn(
                    'rounded-[3px] px-0.5 py-px [box-decoration-break:clone]',
                    MARK[segment.kind],
                  )}
                >
                  {segment.text}
                </mark>
              ) : (
                <span key={index}>{segment.text}</span>
              ),
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
