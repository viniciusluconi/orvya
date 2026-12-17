import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, type IconName } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import type { Movement } from './types';

interface CourtDocument {
  id: string;
  name: string;
  type: string | null;
}

function iconOf(type: string | null): IconName {
  if (type === 'pdf') return 'file-pdf';
  if (type && ['jpg', 'jpeg', 'png', 'gif', 'tif', 'tiff', 'webp'].includes(type)) return 'file-image';
  return 'file-alt';
}

/**
 * Documentos do andamento no tribunal (TJPR: Projudi e eproc). A lista é lida no tribunal ao abrir e cada documento
 * abre numa nova aba pelo Orvya, sem ser gravado no app: os links do próprio tribunal só valem na sessão que os gerou.
 */
export function MovementCourtDocuments({ movement }: { movement: Movement }) {
  const [open, setOpen] = useState(false);
  const base = `/matters/${movement.matterId}/movements/${movement.id}/court-documents`;
  const list = useQuery({
    queryKey: ['movement-court-documents', movement.id],
    queryFn: () => api.get<{ items: CourtDocument[] }>(base),
    enabled: open,
    staleTime: 30 * 60_000,
    retry: false,
  });
  return (
    <div className="mt-1.5 text-sm">
      <Button
        variant="ghost"
        size="inline"
        aria-expanded={open}
        icon={<Icon name="paperclip" />}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Ocultar documentos' : 'Documentos do tribunal'}
      </Button>
      {open && (
        <div className="mt-1.5">
          {list.isPending ? (
            <p className="text-muted-foreground" role="status">
              Buscando os documentos no tribunal…
            </p>
          ) : list.isError ? (
            <p className="text-muted-foreground">
              {errorMessage(list.error)}{' '}
              <Button variant="ghost" size="inline" onClick={() => void list.refetch()}>
                Tentar de novo
              </Button>
            </p>
          ) : list.data.items.length === 0 ? (
            <p className="text-muted-foreground">Nenhum documento neste andamento no tribunal.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {list.data.items.map((doc) => (
                <li key={doc.id}>
                  <a
                    className="inline-flex items-start gap-1.5 text-primary hover:underline"
                    href={`/api/v1${base}/${encodeURIComponent(doc.id)}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Icon name={iconOf(doc.type)} className="mt-0.5 shrink-0" />
                    <span>{doc.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
