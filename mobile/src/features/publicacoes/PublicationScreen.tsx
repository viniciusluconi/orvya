import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PUBLICATION_STATUS_LABEL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { HeaderIcons } from '@/components/Header';
import { Skeleton, SkeletonCards } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useAskAssistant } from '@/features/assistente/open';
import { useAssistant } from '@/features/assistente/status';
import { ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { useRefresh } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { colors, size, space } from '@/theme';
import { PublicationsGate } from './access';
import { PublicationActivitiesCard } from './PublicationActivitiesCard';
import { PublicationAssistantCard } from './PublicationAssistantCard';
import { PublicationMatterCard } from './PublicationMatterCard';
import { TextCardBottom, TextCardLine, TextCardTop } from './PublicationTextCard';
import { useAnalysis, useNeighbors, usePublication, useSuggestions } from './queries';
import {
  isSecret,
  listContextOf,
  matterTitle,
  pendingWarning,
  processNumber,
  publicationDate,
  publicationHref,
  publicationName,
  treatedLabel,
} from './rules';
import { highlightSegments, publicationText, readingBlocks, type TextBlock } from './text';
import { TreatmentFooter } from './TreatmentFooter';
import type { PublicationDetail } from './types';
import { useCopy } from './useCopy';
import { confirmTreatment, useTreatment, type Treatment } from './useTreatment';

type Params = { id: string; situacao?: string; tipo?: string; q?: string; periodo?: string };

/** Excluída do app, de outro escritório ou sem acesso: o servidor não diz qual deles é. */
const isGone = (error: unknown) => error instanceof ApiError && [403, 404].includes(error.status);
const openList = () => router.dismissTo('/publicacoes');
/** A partir daqui, o processo e as atividades ficam a várias telas do começo do texto. */
const LONG_TEXT = 3000;

/** Publicação aberta pela lista, por um aviso ou pelo processo: a leitura, o processo, as atividades e o tratamento. */
export function PublicationScreen() {
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Publicação' }} />
      <PublicationsGate>
        <Loader />
      </PublicationsGate>
    </View>
  );
}

function Loader() {
  const params = useLocalSearchParams<Params>();
  const query = usePublication(params.id);
  if (query.data && !isGone(query.error))
    return <Detail key={params.id} publication={query.data} params={params} onRefresh={query.refetch} />;
  if (isGone(query.error))
    return (
      <EmptyState
        illustration="not-found"
        title="Publicação não encontrada"
        description="Ela pode ter sido excluída do aplicativo ou você não tem acesso a ela."
        action={{ label: 'Voltar para publicações', onPress: openList }}
      />
    );
  if (query.error)
    return (
      <ErrorState
        error={query.error}
        title="Não foi possível carregar a publicação."
        onRetry={() => void query.refetch()}
      />
    );
  return (
    <View style={styles.loading} accessible accessibilityLabel="Carregando publicação">
      <Skeleton width="72%" height={28} />
      <Skeleton width="88%" height={16} />
      <SkeletonCards />
    </View>
  );
}

function Detail({
  publication: p,
  params,
  onRefresh,
}: {
  publication: PublicationDetail;
  params: Params;
  onRefresh: () => Promise<unknown>;
}) {
  const insets = useSafeAreaInsets();
  const perms = usePerms();
  const copy = useCopy();
  const askAssistant = useAskAssistant();
  // A mesma consulta do cartão do Assistente: o processo em segredo de justiça só aparece na recusa dela.
  const secret = isSecret(useAnalysis(p.id, useAssistant().visible('publications')).error);
  const { treat } = useTreatment();
  // Como estava ao abrir: tratada, a publicação sai da lista de origem, mas a próxima continua sendo a de lá.
  const [opened] = useState({ status: p.status, list: listContextOf(params, p.status) });
  const neighbors = useNeighbors(p.id, opened.list);
  const suggestions = useSuggestions(p.id, p.status === 'RECEIVED');
  const refresh = useRefresh(() => Promise.all([onRefresh(), neighbors.refetch()]));
  const [busy, setBusy] = useState<Treatment | null>(null);
  /** Saiu desta publicação: a pergunta que ainda viria não pode aparecer por cima de outra. */
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const [marks, setMarks] = useState(true);
  const reading = useRef<FlatList<TextBlock>>(null);
  /** Indo para o fim: a altura do que ainda não foi desenhado é uma estimativa, e o fim muda enquanto a lista chega lá. */
  const skipping = useRef(false);
  const skipText = () => {
    skipping.current = true;
    reading.current?.scrollToEnd({ animated: false });
  };
  const { previousId = null, nextId = null } = neighbors.data ?? {};
  const text = publicationText(p.content);
  const query = opened.list.q;
  const highlights = highlightSegments(text, { query, rules: true });
  const found = {
    deadline: highlights.some(({ kind }) => kind === 'deadline'),
    date: highlights.some(({ kind }) => kind === 'date'),
  };
  const blocks = readingBlocks(marks ? highlights : highlightSegments(text, { query, rules: false }));
  const canExclude = !perms.readOnly && p.status !== 'ASSIGNED';

  const go = (id: string) => router.replace(publicationHref(id, opened.list));

  /** Prazo do texto que não foi para a agenda. Quem conclui antes de a leitura do texto chegar espera por ela. */
  const warningFor = async (action: Treatment) => {
    if (action !== 'complete') return null;
    const read = suggestions.data ?? (await suggestions.refetch({ cancelRefetch: false })).data;
    return pendingWarning(read ?? [], p);
  };

  const run = async (action: Treatment) => {
    if (busy) return;
    setBusy(action);
    const warning = await warningFor(action);
    const agreed = !left.current && (await confirmTreatment(action, { warning }));
    const done = agreed && (await treat(p.id, action, true));
    setBusy(null);
    if (!done || action !== 'exclude') return;
    const next = nextId ?? previousId;
    if (next) go(next);
    else goBack();
  };

  const openMenu = () =>
    showMenu([
      {
        label: 'Copiar texto',
        hidden: !text,
        onPress: () => void copy(text, 'Texto da publicação copiado.'),
      },
      {
        label: 'Compartilhar texto',
        hidden: !text,
        onPress: () =>
          void Share.share({ message: `${publicationName(p)}\n\n${text}` }).catch(() => undefined),
      },
      {
        ...askAssistant({ type: 'publication', id: p.id, label: publicationName(p) }),
        ...(secret && { hidden: true }),
      },
      {
        label: 'Não é do escritório',
        destructive: true,
        hidden: !canExclude,
        disabled: !!busy,
        onPress: () => void run('exclude'),
      },
    ]);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'angle-up',
                  iconSize: 26,
                  label: 'Publicação anterior',
                  disabled: !previousId,
                  onPress: () => previousId && go(previousId),
                },
                {
                  icon: 'angle-down',
                  iconSize: 26,
                  label: 'Próxima publicação',
                  disabled: !nextId,
                  onPress: () => nextId && go(nextId),
                },
                { icon: 'ellipsis-h', label: 'Mais ações', onPress: openMenu },
              ]}
            />
          ),
        }}
      />
      <FlatList
        ref={reading}
        data={blocks}
        keyExtractor={(_, index) => String(index)}
        renderItem={({ item, index }) => <TextCardLine block={item} first={index === 0} />}
        style={styles.fill}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
        onContentSizeChange={() => {
          if (skipping.current) reading.current?.scrollToEnd({ animated: false });
        }}
        onScrollBeginDrag={() => {
          skipping.current = false;
        }}
        refreshControl={<RefreshControl {...refresh} tintColor={colors.muted} />}
        ListHeaderComponent={
          <View style={styles.above}>
            <Summary publication={p} />
            <PublicationAssistantCard publication={p} />
            <TextCardTop
              publication={p}
              text={text}
              found={found}
              marks={marks}
              onMarks={setMarks}
              onSkip={text.length > LONG_TEXT ? skipText : undefined}
            />
          </View>
        }
        ListFooterComponent={
          <>
            <TextCardBottom />
            <View style={styles.below}>
              <PublicationMatterCard publication={p} />
              <PublicationActivitiesCard publication={p} suggestions={suggestions} />
            </View>
          </>
        }
      />
      <TreatmentFooter
        status={p.status}
        // Tratada nesta tela: a barra passa a oferecer a próxima.
        treated={p.status !== opened.status}
        busy={busy}
        onTreat={(action) => void run(action)}
        onNext={nextId ? () => go(nextId) : undefined}
        onList={openList}
      />
    </>
  );
}

/** Título da publicação, com o diário e o processo, como no alto da página do web. */
function Summary({ publication: p }: { publication: PublicationDetail }) {
  const copy = useCopy();
  const { matter } = p;
  const number = processNumber(p);
  const treated = treatedLabel(p);
  return (
    <View style={styles.summary}>
      <View style={styles.title}>
        <Text variant="title" accessibilityRole="header">
          {`Publicação de ${publicationDate(p)}`}
        </Text>
        {p.status !== 'RECEIVED' && (
          <Badge tone={p.status === 'ASSIGNED' ? 'success' : 'neutral'}>
            {PUBLICATION_STATUS_LABEL[p.status]}
          </Badge>
        )}
      </View>
      {!!p.journal && <Text tone="muted">{p.journal}</Text>}
      {(matter || !!number) && (
        <View style={styles.process}>
          {matter ? (
            <Text
              tone="primary"
              accessibilityRole="link"
              onPress={() => router.push(`/processos/${matter.id}`)}
              style={styles.processName}
            >
              {matterTitle(matter, number)}
            </Text>
          ) : (
            <Text tone="muted" style={styles.processName}>
              {number}
            </Text>
          )}
          {!!number && (
            <IconButton
              icon="copy"
              label="Copiar número do processo"
              color={colors.muted}
              size={28}
              iconSize={16}
              onPress={() => void copy(number, 'Número do processo copiado.')}
            />
          )}
        </View>
      )}
      {!!treated && (
        <Text variant="small" tone="muted">
          {treated}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1 },
  loading: { gap: space.lg, padding: space.lg },
  content: {
    width: '100%',
    maxWidth: size.content,
    alignSelf: 'center',
    padding: space.lg,
  },
  above: { gap: space.lg },
  below: { gap: space.lg, paddingTop: space.lg },
  summary: { gap: space.xs },
  title: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    rowGap: space.xs,
  },
  process: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  processName: { flexShrink: 1 },
});
