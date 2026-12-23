import { formatBRL, formatMatterCourt, INSTANCE_LABEL, MATTER_TYPE_LABEL } from '@orvya/shared';
import { StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { Card, Details, Divider, type Detail } from '@/components/Card';
import { Text } from '@/components/Text';
import { date } from '@/lib/format';
import { openExternalLink } from '@/lib/links';
import { space } from '@/theme';
import { EditAction } from './cards';
import { editMatter, openConsultation } from './links';
import { elapsedSince } from './rules';
import type { MatterDetail } from './types';

/** Capa do processo: só os campos preenchidos, na ordem da consulta processual dos tribunais. */
export function DataCard({ matter, canEdit }: { matter: MatterDetail; canEdit: boolean }) {
  const today = useToday();
  const lawsuit = matter.type === 'LAWSUIT';
  const { distributedAt, tribunalUrl, fromConsultation } = matter;
  const elapsed = matter.status === 'ACTIVE' && distributedAt ? elapsedSince(distributedAt, today) : null;
  const type: Detail[] = [
    { label: 'Tipo', value: MATTER_TYPE_LABEL[matter.type] },
    { label: 'Ficha', value: matter.recordNumber },
  ];
  const main: Detail[] = lawsuit
    ? [
        { label: 'Número CNJ', value: matter.cnjFormatted ?? 'Não informado' },
        { label: 'Classe', value: matter.actionType },
        { label: 'Tribunal', value: matter.court?.code },
        { label: 'Juízo', value: formatMatterCourt(matter) },
        { label: 'Instância', value: matter.instance && INSTANCE_LABEL[matter.instance] },
        { label: 'Segredo de justiça', value: matter.judicialSecrecy && 'Sim' },
        {
          label: 'Distribuição',
          value: distributedAt && (
            <Text selectable>
              {date(distributedAt)}
              {elapsed && <Text tone="muted">{` (${elapsed})`}</Text>}
            </Text>
          ),
        },
      ]
    : type;
  const details: Detail[] = [
    ...(lawsuit
      ? [
          ...type,
          { label: 'Valor da causa', value: matter.claimValue !== null && formatBRL(matter.claimValue) },
          {
            label: 'Consulta no tribunal',
            value: tribunalUrl && (
              <Link onPress={() => void openExternalLink(tribunalUrl)}>Abrir no tribunal</Link>
            ),
          },
        ]
      : []),
    { label: 'Criado em', value: date(matter.createdAt) },
    { label: 'Criado por', value: matter.createdByName },
    {
      label: 'Atendimento de origem',
      value: fromConsultation && (
        <Link onPress={() => openConsultation(fromConsultation.id)}>{fromConsultation.subject}</Link>
      ),
    },
  ];
  return (
    <Card
      title="Dados processuais"
      action={
        canEdit && (
          <EditAction label="Editar dados processuais" onPress={() => editMatter(matter.id, 'process')} />
        )
      }
    >
      <View style={styles.blocks}>
        <Details items={main.filter((item) => item.value)} />
        <Divider />
        <Details items={details.filter((item) => item.value)} />
      </View>
    </Card>
  );
}

/**
 * Assunto e observações. No web eles só aparecem ao editar o processo inteiro; aqui têm cartão próprio, porque a edição é
 * por partes. Sem nada escrito, o cartão só interessa a quem pode preencher.
 */
export function NotesCard({ matter, canEdit }: { matter: MatterDetail; canEdit: boolean }) {
  const title = matter.type === 'CASE' ? 'Descrição e observações' : 'Assunto e observações';
  if (!canEdit && !matter.subject && !matter.notes) return null;
  return (
    <Card
      title={title}
      action={
        canEdit && (
          <EditAction
            label={`Editar ${title.toLocaleLowerCase('pt-BR')}`}
            onPress={() => editMatter(matter.id, 'notes')}
          />
        )
      }
    >
      <Details
        items={[
          {
            label: matter.type === 'CASE' ? 'Descrição' : 'Assunto',
            value: matter.subject ?? 'Não informado',
          },
          { label: 'Observações', value: matter.notes ?? 'Não informado' },
        ]}
      />
    </Card>
  );
}

function Link({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Text tone="primary" accessibilityRole="link" onPress={onPress} style={styles.link}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  blocks: { gap: space.lg },
  link: { alignSelf: 'flex-start', paddingVertical: space.xs },
});
