import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { HeaderIcons } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { RowText } from '@/components/Row';
import { ListHeader, ScrollScreen } from '@/components/Screen';
import { EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { TagChips } from '@/features/etiquetas/Tags';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { space } from '@/theme';
import { ActionRow } from '../ActionRow';
import { adminOnly } from '../adminOnly';
import { tagsQuery, usageText, type Tag } from './tags';
import { useTagRemoval } from './useTagRemoval';

const TITLE = 'Etiquetas';
const addTag = () => router.push('/configuracoes/etiquetas/nova');

function Tags() {
  const perms = usePerms();
  const tags = useQuery(tagsQuery);
  useRefetchOnFocus(tags);
  const { remove } = useTagRemoval();
  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () => (
            <HeaderIcons
              items={[{ icon: 'plus', label: 'Nova etiqueta', hidden: perms.readOnly, onPress: addTag }]}
            />
          ),
        }}
      />
      <ScrollScreen flush gap={0} onRefresh={tags.refetch}>
        <ListHeader>
          <Text tone="muted">Organize contatos, processos e atendimentos. Aplique na ficha de cada um.</Text>
        </ListHeader>
        <QueryView
          query={tags}
          loading={<SkeletonRows />}
          isEmpty={(items) => items.length === 0}
          empty={
            <EmptyState
              illustration="settings"
              title="Nenhuma etiqueta cadastrada"
              description="Crie etiquetas como VIP ou Indicação para filtrar as listas."
              action={perms.readOnly ? undefined : { label: 'Nova etiqueta', onPress: addTag }}
            />
          }
        >
          {(items) =>
            items.map((tag, index) => (
              <TagRow
                key={tag.id}
                tag={tag}
                last={index === items.length - 1}
                onRemove={perms.readOnly ? undefined : () => void remove(tag)}
              />
            ))
          }
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function TagRow({ tag, last, onRemove }: { tag: Tag; last: boolean; onRemove?: () => void }) {
  const usage = usageText(tag);
  return (
    <ActionRow
      name={tag.name}
      actions={
        onRemove
          ? [
              {
                label: 'Excluir etiqueta',
                short: 'Excluir',
                icon: 'trash-alt',
                danger: true,
                onPress: onRemove,
              },
            ]
          : []
      }
      last={last}
      onPress={onRemove && (() => router.push(`/configuracoes/etiquetas/${tag.id}`))}
      accessibilityLabel={`${tag.name}, ${usage}`}
      style={styles.row}
    >
      <TagChips tags={[tag]} />
      <RowText muted lines={2}>
        {usage}
      </RowText>
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: space.md },
});

export const TagsScreen = adminOnly(TITLE, Tags);
