import { Button } from '@/components/Button';
import { Card, Details } from '@/components/Card';
import { useMembers } from '@/features/comum/lookups';
import { shareFile } from '@/lib/files';
import { dateTime } from '@/lib/format';
import { OpenCard } from './OpenCard';
import type { DocumentItem } from './types';
import { useDocumentActions } from './useDocumentActions';

/**
 * Documento para quem só pode consultar. O Assistente e as notificações apontam para a edição, como no web: quem não edita
 * ainda precisa chegar ao arquivo.
 */
export function DocumentView({ document }: { document: DocumentItem }) {
  const { nameOf } = useMembers();
  const actions = useDocumentActions();
  return (
    <>
      <OpenCard document={document} actions={actions} />
      {document.kind !== 'LINK' && (
        <Button
          title="Baixar"
          variant="neutral"
          icon="download"
          size="lg"
          block
          disabled={!!actions.busyId}
          onPress={() => void actions.download(document, shareFile)}
        />
      )}
      <Card compact>
        <Details
          items={[
            { label: 'Descrição', value: document.description },
            {
              label: document.consultation ? 'Atendimento' : 'Processo',
              value: document.matter?.title ?? document.consultation?.subject,
            },
            { label: 'Pessoa', value: document.contact?.name },
            { label: 'Responsável', value: nameOf(document.responsibleId) },
            { label: 'Última edição', value: dateTime(document.updatedAt) },
            {
              label: 'Portal do Cliente',
              value: 'Visível para o cliente',
              hidden: !document.shareWithClient,
            },
          ]}
        />
      </Card>
    </>
  );
}
