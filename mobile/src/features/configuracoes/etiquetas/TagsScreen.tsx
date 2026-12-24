import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { StyleSheet } from 'react-native';
import { HeaderIcons } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { RowText } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { EmptyState, QueryView } from '@/components/States';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { TagChips } from '@/features/etiquetas/Tags';
import { usePerms } from '@/lib/auth';
import { useRefetchOnFocus } from '@/lib/lists';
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
      <ScrollScreen grouped onRefresh={tags.refetch}>
        <Text tone="muted" style={styles.intro}>
          Organize contatos, processos e atendimentos. Aplique na ficha de cada um.
        </Text>
        <QueryView
          query={tags}
          loading={
            <Block>
              <SkeletonRows />
            </Block>
          }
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
          {(items) => (
            <Block>
              {items.map((tag, index) => (
                <TagRow
                  key={tag.id}
                  tag={tag}
                  last={index === items.length - 1}
                  onRemove={perms.readOnly ? undefined : () => void remove(tag)}
                />
              ))}
            </Block>
          )}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function TagRow({ tag, last, onRemove }: { tag: Tag; last: boolean; onRemove?: () => void }) {
  const usage = usageText(tag);
  return (
    <ActionRow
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
    >
      <TagChips tags={[tag]} />
      <RowText muted lines={2}>
        {usage}
      </RowText>
    </ActionRow>
  );
}

const styles = StyleSheet.create({
  // Alinhado com o texto das linhas do bloco.
  intro: { paddingHorizontal: space.lg },
});

export const TagsScreen = adminOnly(TITLE, Tags);
