import { PUBLICATION_SCOPE_LABEL } from '@orvya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router, Stack, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { HeaderIcons } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { Row, RowText } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useMembers } from '@/features/comum/lookups';
import { SwipeRow } from '@/components/SwipeRow';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm, inform, showMenu, type MenuAction } from '@/lib/dialogs';
import { dateTime } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, hairline, space } from '@/theme';
import { PublicationsGate } from './access';
import { SEARCHES, useSearches } from './queries';
import { searchStatus } from './rules';
import type { PublicationSearch, PublicationSearches } from './types';

/** Nomes que o escritório acompanha nos diários oficiais: é por eles que as publicações chegam. */
export function NamesScreen() {
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Configurar publicações' }} />
      <PublicationsGate>
        <Names />
      </PublicationsGate>
    </View>
  );
}

const openName = (id: string) => router.push(`/publicacoes/nomes/${id}` as Href);

function Names() {
  const perms = usePerms();
  const query = useSearches();
  const data = query.data;
  const canAdd = !perms.readOnly && !!data && data.limit > 0;
  const add = () => {
    if (data && data.used >= data.limit)
      inform({
        title: 'O escritório já usa todos os nomes disponíveis.',
        message: 'Para acompanhar outro nome, exclua um dos cadastrados.',
      });
    else openName('novo');
  };
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'plus',
                  label: 'Cadastrar nome',
                  // Sem nomes, o botão fica no meio da tela.
                  hidden: !canAdd || !data.items.length,
                  onPress: add,
                },
              ]}
            />
          ),
        }}
      />
      <ScrollScreen flush gap={0} onRefresh={query.refetch}>
        <QueryView
          query={query}
          loading={<SkeletonRows rows={4} />}
          isEmpty={({ items }) => !items.length}
          empty={
            <>
              {data?.limit === 0 && <NoNames />}
              <EmptyState
                illustration="publications"
                title="Você ainda não cadastrou nomes para receber publicações"
                description="Cadastre o nome e a OAB a acompanhar nos diários oficiais."
                action={canAdd ? { label: 'Cadastrar nome', onPress: add } : undefined}
              />
            </>
          }
        >
          {(searches) => <NameList searches={searches} now={query.dataUpdatedAt} />}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

const NoNames = () => (
  <View style={styles.notice}>
    <Banner>Seu escritório não tem nomes disponíveis para acompanhar.</Banner>
  </View>
);

function NameList({ searches, now }: { searches: PublicationSearches; now: number }) {
  const { items, used, limit } = searches;
  const failures = items.filter(({ isActive, lastError }) => isActive && lastError).length;
  return (
    <>
      <View style={styles.header}>
        <Text tone="muted">
          <Text variant="strong" tone="muted">
            {String(used)}
          </Text>
          {' de '}
          <Text variant="strong" tone="muted">
            {String(limit)}
          </Text>
          {limit === 1 ? ' nome em uso.' : ' nomes em uso.'}
        </Text>
        {limit === 0 && <Banner>Seu escritório não tem nomes disponíveis para acompanhar.</Banner>}
        {failures > 0 && (
          <Banner
            tone="warning"
            title={`A última busca de publicações falhou para ${failures === 1 ? '1 nome' : `${failures} nomes`}`}
          >
            O diário oficial não respondeu. A próxima busca relê o período, sem perder publicações.
          </Banner>
        )}
      </View>
      {items.map((search, index) => (
        <NameRow key={search.id} search={search} now={now} last={index === items.length - 1} />
      ))}
    </>
  );
}

function NameRow({ search, now, last }: { search: PublicationSearch; now: number; last: boolean }) {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const { nameOf } = useMembers();
  const status = searchStatus(search, now);
  const failed = status.tone === 'danger' && search.lastErrorAt;
  const kind = `${search.personKind === 'PF' ? 'Pessoa física' : 'Pessoa jurídica'}${search.homonymRisk ? ' · possui homônimos' : ''}`;
  const scope = `${PUBLICATION_SCOPE_LABEL[search.scope]}${search.states.length ? `: ${search.states.join(', ')}` : ''}`;
  const place = [search.oabNumber && `OAB ${search.oabNumber}/${search.oabUf ?? ''}`, scope]
    .filter(Boolean)
    .join(' · ');
  const recipients = `Quem recebe: ${search.recipientIds.map(nameOf).join(', ')}`;

  const remove = async () => {
    const agreed = await confirm({
      title: 'Excluir pesquisa?',
      message: 'Você deixará de receber publicações para este nome.',
      confirmLabel: 'Excluir mesmo assim',
      destructive: true,
    });
    if (!agreed) return;
    const notice = toast.loading('Excluindo pesquisa…');
    try {
      await api.del(`/publication-searches/${search.id}`);
      toast.success('Pesquisa excluída.', { id: notice });
      client.setQueryData<PublicationSearches>(
        SEARCHES,
        (data) =>
          data && {
            ...data,
            items: data.items.filter(({ id }) => id !== search.id),
            used: data.used - (search.isActive ? 1 : 0),
          },
      );
    } catch (error) {
      toast.error(error, { id: notice });
    }
    void refresh('publications');
  };

  const actions: MenuAction[] = perms.readOnly
    ? []
    : [
        { label: 'Editar', onPress: () => openName(search.id) },
        { label: 'Excluir', destructive: true, onPress: () => void remove() },
      ];
  const openMenu = actions.length ? () => showMenu(actions, { title: search.name }) : undefined;

  return (
    <SwipeRow
      trailing={
        actions.length
          ? [{ label: 'Excluir', icon: 'trash-alt', color: colors.danger, onPress: () => void remove() }]
          : []
      }
    >
      <View>
        <Row
          last={last}
          onPress={actions[0]?.onPress}
          onLongPress={openMenu}
          accessibilityLabel={[search.name, status.label, kind, place, recipients].join(', ')}
          accessibilityHint={actions.length ? 'Abre para editar' : undefined}
          accessibilityActions={actions.map(({ label }) => ({ name: label, label }))}
          onAccessibilityAction={(name) => actions.find(({ label }) => label === name)?.onPress()}
          style={openMenu && styles.withMenu}
        >
          <View style={styles.name}>
            <Text variant="strong" style={styles.nameText}>
              {search.name}
            </Text>
            <Badge tone={status.tone}>{status.label}</Badge>
          </View>
          <RowText muted lines={2}>
            {kind}
          </RowText>
          <RowText lines={3}>{place}</RowText>
          <RowText muted lines={3}>
            {recipients}
          </RowText>
          {!!failed && <RowText muted lines={2}>{`Última tentativa em ${dateTime(failed)}`}</RowText>}
        </Row>
        {openMenu && (
          <IconButton
            icon="ellipsis-h"
            label={`Ações de ${search.name}`}
            color={colors.muted}
            size={MENU}
            onPress={openMenu}
            style={styles.menu}
          />
        )}
      </View>
    </SwipeRow>
  );
}

/** Largura do botão "…", ao lado do texto. */
const MENU = 34;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  notice: { padding: space.lg, paddingBottom: 0 },
  header: {
    gap: space.md,
    padding: space.lg,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  name: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  nameText: { flexShrink: 1 },
  withMenu: { paddingRight: space.lg + MENU + space.md },
  menu: { position: 'absolute', top: space.sm + 2, right: space.lg },
});
