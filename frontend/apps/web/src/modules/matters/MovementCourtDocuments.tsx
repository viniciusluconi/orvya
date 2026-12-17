import type { MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, IconButton, type IconName } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { canViewDocument, viewApiFile } from '@/components/document-viewer';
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

const baseOf = (movement: Movement) => `/matters/${movement.matterId}/movements/${movement.id}/court-documents`;

/**
 * Documentos do andamento no tribunal (TJPR: Projudi e eproc). A lista é lida no tribunal ao abrir e cada documento
 * abre numa nova aba pelo Orvya, sem ser gravado no app: os links do próprio tribunal só valem na sessão que os gerou.
 * O "+" fica antes do título do andamento e a lista, abaixo do texto; os dois leem a mesma consulta (mesma chave).
 */
function useCourtDocuments(movement: Movement, open: boolean) {
  return useQuery({
    queryKey: ['movement-court-documents', movement.id],
    queryFn: () => api.get<{ items: CourtDocument[] }>(baseOf(movement)),
    enabled: open,
    staleTime: 30 * 60_000,
    retry: false,
  });
}

/** "+" antes do título; sem documentos no tribunal, vira um documento riscado em cinza claro, sem texto. */
export function CourtDocumentsToggle({
  movement,
  open,
  onToggle,
}: {
  movement: Movement;
  open: boolean;
  onToggle: () => void;
}) {
  const list = useCourtDocuments(movement, open);
  if (open && list.isSuccess && list.data.items.length === 0)
    return (
      <span
        role="img"
        aria-label="Nenhum documento neste andamento no tribunal"
        title="Nenhum documento neste andamento no tribunal"
        className="inline-flex size-3 items-center justify-center text-[color:var(--identity-neutral-400)]"
      >
        <Icon name="file-slash" className="size-3!" aria-hidden />
      </span>
    );
  return (
    <IconButton
      size="icon-xs"
      className="no-fill size-3! min-w-0 rounded-none! border border-current! p-0! bg-transparent! hover:bg-transparent! active:bg-transparent! aria-expanded:bg-transparent! text-black! hover:text-black!"
      label={open ? 'Ocultar documentos do tribunal' : 'Documentos do tribunal'}
      aria-expanded={open}
      onClick={onToggle}
    >
      <Icon name={open ? 'minus' : 'plus'} className="size-2.5!" aria-hidden />
    </IconButton>
  );
}

/**
 * Documentos de todos os andamentos do processo na tela, já listados ao abrir (17/12/2026; antes, pelo "+" de cada
 * um): uma consulta por processo, e o backend abre o tribunal uma vez para todos os que não estão em cache. Andamento
 * sem documentos, ou cuja lista falhou, fica sem nada. O arquivo só é aberto no tribunal no clique.
 */
export function useCourtDocumentsOf(matterId: string | undefined, movements: Movement[]) {
  const ids = matterId ? movements.filter((m) => m.courtDocuments && m.matterId === matterId).map((m) => m.id) : [];
  const query = useQuery({
    queryKey: ['movement-court-documents-many', matterId, ids],
    queryFn: () =>
      api.get<{ items: { movementId: string; items: CourtDocument[] }[] }>(
        `/matters/${matterId}/court-documents?movements=${ids.map(encodeURIComponent).join(',')}`,
      ),
    enabled: !!matterId && ids.length > 0,
    staleTime: 30 * 60_000,
    retry: false,
  });
  return new Map((query.data?.items ?? []).map((entry) => [entry.movementId, entry.items]));
}

/** Links dos documentos, abaixo do texto do andamento; nada quando a lista está vazia. */
export function CourtDocumentLinks({ movement, items }: { movement: Movement; items: CourtDocument[] | undefined }) {
  if (!items?.length) return null;
  return (
    <div className="mt-1.5 text-xs">
      <CourtDocumentItems movement={movement} items={items} />
    </div>
  );
}

/** Nome com a extensão do tipo informado pelo tribunal, para o visualizador reconhecer o arquivo e baixá-lo com nome. */
const fileNameOf = (doc: CourtDocument) =>
  doc.type && !doc.name.toLowerCase().endsWith(`.${doc.type}`) ? `${doc.name}.${doc.type}` : doc.name;

function CourtDocumentItems({ movement, items }: { movement: Movement; items: CourtDocument[] }) {
  const base = baseOf(movement);
  // PDF, Word e imagens abrem no visualizador em tela cheia (17/12/2026); os demais (HTML do tribunal) seguem na nova aba.
  // Ctrl/Cmd/Shift ou o botão do meio mantêm a nova aba do navegador.
  const view = (event: MouseEvent<HTMLAnchorElement>, doc: CourtDocument) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!canViewDocument(fileNameOf(doc))) return;
    event.preventDefault();
    viewApiFile(`${base}/${encodeURIComponent(doc.id)}`, { name: fileNameOf(doc), tab: true });
  };
  return (
    <ul className="flex flex-col gap-1">
      {items.map((doc) => (
        <li key={doc.id}>
          <a
            className="inline-flex items-start gap-1.5 text-primary hover:underline"
            href={`/api/v1${base}/${encodeURIComponent(doc.id)}`}
            target="_blank"
            rel="noopener"
            onClick={(event) => view(event, doc)}
          >
            {/* O ícone fica numa caixa da altura de uma linha, centrado nela: alinha com o meio da primeira linha do nome. */}
            <span className="inline-flex h-[1lh] shrink-0 items-center">
              <Icon name={iconOf(doc.type)} className="size-3!" />
            </span>
            <span>{doc.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Lista aberta pelo "+" (Histórico geral, com andamentos de vários processos): nada enquanto fechada ou quando o
 * tribunal não tem documentos (o "+" já mostra isso).
 */
export function CourtDocumentsList({ movement, open }: { movement: Movement; open: boolean }) {
  const list = useCourtDocuments(movement, open);
  if (!open || (list.isSuccess && list.data.items.length === 0)) return null;
  return (
    // Recuo do "+" antes do título (12 px + 4 px): os documentos começam alinhados ao título, como a descrição.
    <div className="mt-1.5 pl-4 text-xs">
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
      ) : (
        <CourtDocumentItems movement={movement} items={list.data.items} />
      )}
    </div>
  );
}
