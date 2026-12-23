import { formatCnj, MATTER_STATUS_LABEL, MATTER_TYPE_LABEL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Row, RowText, RowTitle } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { useAddMenu } from '@/features/comum/addActions';
import type { RecordRef } from '@/features/comum/context';
import { api } from '@/lib/api';
import { useCursorList, useRefetchOnFocus } from '@/lib/lists';
import { openMatter } from './links';
import type { MatterStatus, MatterType } from './types';

interface ContactMatter {
  id: string;
  title: string;
  type: MatterType;
  status: MatterStatus;
  cnjNumber: string | null;
  isClient: boolean;
  responsibleName: string | null;
}

/** Processos de um contato, com "Adicionar processo". Ocupa a área que recebe e rola sozinho. */
export function ContactMattersPanel({ contact }: { contact: RecordRef }) {
  const add = useAddMenu(['MATTER'], { contact });
  const list = useCursorList<ContactMatter>({
    queryKey: ['contacts', contact.id, 'matters'],
    // A API manda todos de uma vez: uma página só, com os mesmos estados das outras listas.
    fetchPage: async (_cursor, signal) => ({
      items: await api.get<ContactMatter[]>(`/contacts/${contact.id}/related/matters`, undefined, { signal }),
      nextCursor: null,
    }),
    keepPrevious: false,
  });
  useRefetchOnFocus(list.query);
  return (
    <PagedList
      list={list}
      header={
        add.available ? (
          <ListHeader>
            <Button
              title="Adicionar processo"
              icon="plus"
              variant="neutral"
              onPress={add.open}
              style={{ alignSelf: 'flex-end' }}
            />
          </ListHeader>
        ) : undefined
      }
      renderItem={(matter) => <ContactMatterRow matter={matter} />}
      empty={<EmptyState illustration="matters" title="Nenhum processo encontrado" />}
    />
  );
}

function ContactMatterRow({ matter }: { matter: ContactMatter }) {
  const number = matter.cnjNumber ? formatCnj(matter.cnjNumber) : null;
  const status = MATTER_STATUS_LABEL[matter.status];
  const role = `${MATTER_TYPE_LABEL[matter.type]} · ${matter.isClient ? 'Cliente' : 'Envolvido'}`;
  const responsible = matter.responsibleName ? `Responsável: ${matter.responsibleName}` : null;
  return (
    <Row
      onPress={() => openMatter(matter.id)}
      accessibilityLabel={[matter.title, number, role, responsible, status].filter(Boolean).join(', ')}
      trailing={<Badge tone={matter.status === 'ACTIVE' ? 'success' : 'neutral'}>{status}</Badge>}
    >
      <RowTitle lines={2}>{matter.title}</RowTitle>
      {!!number && <RowText muted>{number}</RowText>}
      <RowText muted>{role}</RowText>
      {!!responsible && <RowText muted>{responsible}</RowText>}
    </Row>
  );
}
