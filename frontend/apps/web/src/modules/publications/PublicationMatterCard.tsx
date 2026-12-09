import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Autocomplete, Button, Card, Field, useToast, type AcOption } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { onlyDigits } from '@orvya/shared';
import { suggest } from '@/lib/lookups';
import type { MatterRef, PublicationDetail } from './types';

/** O título completo do processo, em uma linha: "Ficha 4525 - 5003147-12.2026.8.24.0060 - M de Cristo x Fabiano Camargo". */
export function matterTitle(matter: MatterRef, processNumber?: string | null): string {
  return [`Ficha ${matter.recordNumber}`, processNumber || matter.sublabel, matter.label]
    .filter(Boolean)
    .join(' - ');
}

/** O processo como link de texto, no azul primário, com o título completo. */
function MatterLink({ matter }: { matter: MatterRef }) {
  return (
    <Link
      to={`/app/matters/${matter.id}`}
      className="text-sm text-primary-text tabular-nums [overflow-wrap:anywhere] hover:underline focus-visible:underline"
    >
      {matterTitle(matter)}
    </Link>
  );
}

/**
 * Processo da publicação. Vinculada (pelo número, automaticamente, ou aqui): o processo e o que a conclusão faz com ele.
 * Sem vínculo: o processo com o mesmo número, em um clique, ou a busca por título e número; sem processo com o número,
 * o cadastro dele já com o número preenchido, voltando para cá. Vincular não conclui: a publicação segue na mesma aba.
 */
export function PublicationMatterCard({
  publication: p,
  readOnly,
  returnTo,
  onLinked,
}: {
  publication: PublicationDetail;
  readOnly: boolean;
  returnTo: string;
  onLinked: (p: PublicationDetail) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [choice, setChoice] = useState<AcOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = p.status !== 'ASSIGNED';
  const canLink = open && !readOnly;
  const link = useMutation({
    mutationFn: (matterId: string) => api.post<PublicationDetail>(`/publications/${p.id}/link`, { matterId }),
    onMutate: () => toast.loading('Vinculando a publicação ao processo…'),
    onSuccess: (updated, _matterId, id) => {
      toast.success(
        updated.matter
          ? `Publicação vinculada ao processo ${updated.matter.label}.`
          : 'Publicação vinculada ao processo.',
        { id },
      );
      setChanging(false);
      setChoice(null);
      setError(null);
      onLinked(updated);
      void qc.invalidateQueries({ queryKey: ['publications', 'list'] });
    },
    onError: (e, _matterId, id) => {
      if (e instanceof ApiError && e.fieldErrors.matterId) setError(e.fieldErrors.matterId);
      toast.error(errorMessage(e), { id });
    },
  });
  const suggestion = !p.matter && open ? p.matterSuggestion : null;
  const choosing = canLink && (changing || (!p.matter && !suggestion));
  const processNumber = p.cnjFormatted || p.cnjNumber;
  const register = `/app/matters/new?${new URLSearchParams({ type: 'LAWSUIT', cnj: onlyDigits(p.cnjNumber ?? ''), returnTo })}`;

  return (
    <Card
      title="Processo"
      action={
        canLink &&
        p.matter &&
        !changing && (
          <Button variant="link" size="inline" onClick={() => setChanging(true)} disabled={link.isPending}>
            Trocar
          </Button>
        )
      }
    >
      <div className="stack-sm">
        {p.matter && !changing && (
          <>
            <MatterLink matter={p.matter} />
            {p.status === 'RECEIVED' && (
              <p className="m-0 text-sm text-muted-foreground">
                Ao concluir, a publicação entra nos andamentos deste processo.
              </p>
            )}
            {p.status === 'ASSIGNED' && (
              <p className="m-0 text-sm text-muted-foreground">
                A publicação está nos andamentos do processo.{' '}
                <Link
                  className="text-primary-text hover:underline"
                  to={`/app/matters/${p.matter.id}?tab=events`}
                >
                  Ver andamentos
                </Link>
              </p>
            )}
          </>
        )}
        {suggestion && !changing && (
          <>
            <MatterLink matter={suggestion} />
            {canLink && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" loading={link.isPending} onClick={() => link.mutate(suggestion.id)}>
                  Vincular a este processo
                </Button>
                <Button size="sm" variant="ghost" disabled={link.isPending} onClick={() => setChanging(true)}>
                  Escolher outro
                </Button>
              </div>
            )}
          </>
        )}
        {!p.matter && !suggestion && !choosing && (
          <p className="m-0 text-sm text-muted-foreground">
            {p.status === 'ASSIGNED'
              ? 'Concluída sem processo vinculado.'
              : 'Esta publicação não está vinculada a um processo.'}
          </p>
        )}
        {choosing && (
          <>
            {!p.matter && !suggestion && (
              <p className="m-0 text-sm text-muted-foreground">
                Vincule a publicação ao processo dela: ao concluir, ela entra nos andamentos do processo.
              </p>
            )}
            <Field
              label={p.matter ? 'Novo processo' : 'Processo'}
              htmlFor="publication-matter"
              error={error ?? undefined}
            >
              <Autocomplete
                id="publication-matter"
                value={choice}
                onChange={(value) => {
                  setChoice(value);
                  setError(null);
                }}
                load={suggest('matter')}
                placeholder="Encontre o processo pelo título ou número"
                invalid={!!error}
                disabled={link.isPending}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                loading={link.isPending}
                disabled={!choice}
                onClick={() => choice && link.mutate(choice.id)}
              >
                Vincular
              </Button>
              {(p.matter || suggestion) && (
                <Button
                  size="sm"
                  variant="cancel"
                  disabled={link.isPending}
                  onClick={() => {
                    setChanging(false);
                    setChoice(null);
                    setError(null);
                  }}
                >
                  Cancelar
                </Button>
              )}
            </div>
            {processNumber && !p.matter && !suggestion && (
              <p className="m-0 text-sm text-muted-foreground">
                Nenhum processo cadastrado com o número <span className="tabular-nums">{processNumber}</span>.{' '}
                <Link className="text-primary-text hover:underline" to={register}>
                  Cadastrar processo
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
