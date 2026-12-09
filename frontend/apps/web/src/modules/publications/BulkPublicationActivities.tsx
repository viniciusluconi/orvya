import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Spinner } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { AssignModal } from './AssignModal';
import type { Publication } from './types';

/** Cada publicação mantém seu processo e suas sugestões; o usuário revisa os dados de cada item. */
export function BulkPublicationActivities({
  ids,
  onProcessed,
  onClose,
}: {
  ids: string[];
  onProcessed: (id: string) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const id = ids[index];
  const query = useQuery({
    queryKey: ['publications', 'detail', id],
    queryFn: ({ signal }) => api.get<Publication>(`/publications/${id}`, undefined, { signal }),
    enabled: !!id,
    retry: false,
  });
  const next = () => {
    if (index + 1 < ids.length) setIndex(index + 1);
    else onClose();
  };
  const title = `Adicionar atividades — ${index + 1} de ${ids.length}`;
  if (query.data)
    return (
      <AssignModal
        key={id}
        publication={query.data}
        title={title}
        onClose={onClose}
        onDone={() => {
          onProcessed(id);
          next();
        }}
      />
    );
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          {query.isError && <Button onClick={next}>Pular publicação</Button>}
        </>
      }
    >
      {query.isError ? (
        <ErrorCard error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <Spinner label="Carregando publicação…" />
      )}
    </Modal>
  );
}
