import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import { SkeletonCards } from '@/components/Loading';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { ErrorState } from '@/components/States';
import { Tabs } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useSection } from '@/features/comum/context';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import type { CursorPage } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, space } from '@/theme';
import { SignaturesUnavailable } from './AccountNotice';
import { EnvelopeBanners } from './EnvelopeBanners';
import { EnvelopeFacts } from './EnvelopeFacts';
import { EnvelopeFiles } from './EnvelopeFiles';
import { EnvelopeHistory, HistoryUnavailable } from './EnvelopeHistory';
import { inProgress, STATUS } from './labels';
import { useEnvelope, useSignatureConnection } from './queries';
import { Recipients } from './Recipients';
import { withoutProvider } from './service';
import type { EnvelopeDetail, EnvelopeItem } from './types';
import { useEnvelopeActions, type EnvelopeActions } from './useEnvelopeActions';

const SECTIONS = ['geral', 'detalhes', 'historico'] as const;
type Section = (typeof SECTIONS)[number];
const TABS: { value: Section; label: string }[] = [
  { value: 'geral', label: 'Resumo' },
  { value: 'detalhes', label: 'Detalhes' },
  { value: 'historico', label: 'Histórico' },
];

/** O envelope como veio na lista, para o título aparecer enquanto o serviço de assinaturas responde. */
function listed(client: QueryClient, id: string): EnvelopeItem | undefined {
  return client
    .getQueriesData<InfiniteData<CursorPage<EnvelopeItem>>>({ queryKey: ['odsign', 'envelopes'] })
    .flatMap(([, data]) => data?.pages ?? [])
    .flatMap((page) => page.items)
    .find((envelope) => envelope.id === id);
}

/** Envelope: situação, documentos, quem já assinou, dados do envio e o histórico. */
export function EnvelopeScreen() {
  const enabled = usePerms().feature('odsign');
  if (!enabled)
    return (
      <View style={styles.screen}>
        <Stack.Screen options={{ title: 'Envelope' }} />
        <SignaturesUnavailable />
      </View>
    );
  return <Envelope />;
}

function Envelope() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const [section, setSection] = useSection(SECTIONS, 'geral');
  const connection = useSignatureConnection();
  const connected = !!connection.data?.connected;
  const query = useEnvelope(id);
  useRefetchOnFocus(query);
  const actions = useEnvelopeActions({ connected, onDeleted: goBack });
  const envelope = query.data;
  const known = envelope ?? listed(client, id);

  // Abrir conta como ver os avisos do envelope e confere a situação dele: o número do menu e a lista acompanham.
  const status = envelope?.status;
  useEffect(() => {
    if (!status) return;
    void client.invalidateQueries({ queryKey: ['odsign', 'counts'] });
    void refresh('alerts');
    const before = listed(client, id)?.status;
    if (before && before !== status) void client.invalidateQueries({ queryKey: ['odsign', 'envelopes'] });
    // A conferência pode ter acabado de guardar a via assinada em Documentos.
    if (status === 'completed') void client.invalidateQueries({ queryKey: ['documents'] });
  }, [status, id, client, refresh]);

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: 'Envelope',
          headerRight: () => (
            <HeaderIcons
              items={[
                {
                  icon: 'ellipsis-h',
                  label: 'Mais ações',
                  hidden: !envelope || !actions.hasMenu(envelope),
                  onPress: () => envelope && actions.menu(envelope, { inside: true }),
                },
              ]}
            />
          ),
        }}
      />
      {envelope && <Tabs items={TABS} value={section} onChange={setSection} />}
      {!envelope ? (
        <ScrollScreen onRefresh={() => query.refetch()}>
          {known && <Heading envelope={known} />}
          {query.error ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <SkeletonCards />
          )}
        </ScrollScreen>
      ) : section === 'historico' ? (
        connected || connection.isPending ? (
          <EnvelopeHistory id={id} />
        ) : (
          <HistoryUnavailable />
        )
      ) : (
        <ScrollScreen key={section} onRefresh={() => query.refetch()}>
          {section === 'detalhes' ? (
            <EnvelopeFacts envelope={envelope} />
          ) : (
            <Summary envelope={envelope} actions={actions} connected={connected} />
          )}
        </ScrollScreen>
      )}
      {actions.dialogs}
    </View>
  );
}

/** Situação, assunto, remetente e prazo. */
function Heading({ envelope }: { envelope: EnvelopeItem & Partial<Pick<EnvelopeDetail, 'sender'>> }) {
  const { label, tone } = STATUS[envelope.status] ?? STATUS.created;
  const sender = envelope.sender?.name ?? envelope.senderName;
  return (
    <View style={styles.heading}>
      <View style={styles.badges}>
        <Badge tone={tone}>{withoutProvider(envelope.statusLabel) ?? label}</Badge>
        {envelope.deletedAt && <Badge>Excluído do Orvya</Badge>}
      </View>
      <Text variant="record" accessibilityRole="header" selectable>
        {envelope.subject}
      </Text>
      <Text tone="muted">
        {[
          `De: ${sender ?? '—'}`,
          inProgress(envelope.status) && envelope.expiresAt && `Expira em ${date(envelope.expiresAt)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </View>
  );
}

function Summary({
  envelope,
  actions,
  connected,
}: {
  envelope: EnvelopeDetail;
  actions: EnvelopeActions;
  connected: boolean;
}) {
  const main = actions.primary(envelope);
  return (
    <>
      <Heading envelope={envelope} />
      <EnvelopeBanners envelope={envelope} actions={actions} connected={connected} />
      {main && (
        <Button
          title={main.label}
          icon={main.icon}
          size="lg"
          block
          loading={actions.isBusy(envelope)}
          onPress={main.run}
        />
      )}
      {envelope.status === 'completed' && (
        <EnvelopeFiles envelope={envelope} actions={actions} connected={connected} />
      )}
      <Recipients envelope={envelope} />
      {envelope.status !== 'completed' && (
        <EnvelopeFiles envelope={envelope} actions={actions} connected={connected} />
      )}
      <Links envelope={envelope} />
    </>
  );
}

/** Processo, contato e documento do Orvya ligados ao envelope. */
function Links({ envelope }: { envelope: EnvelopeDetail }) {
  const { matter, matterRestricted, contact, signedDocument } = envelope;
  const rows = [
    matter && {
      icon: 'folder' as const,
      label: matter.title,
      description: 'Processo',
      href: `/processos/${matter.id}`,
    },
    contact && {
      icon: 'user' as const,
      label: contact.name,
      description: 'Contato',
      href: `/contatos/${contact.id}`,
    },
    signedDocument && {
      icon: 'file-alt' as const,
      label: signedDocument.description,
      description: 'Documento guardado no Orvya',
      href: `/documentos/${signedDocument.id}/editar`,
    },
  ].filter((row) => !!row);
  if (!rows.length && !matterRestricted) return null;
  return (
    <>
      {rows.length > 0 && (
        <MenuGroup title="Vínculos">
          {rows.map((row, index) => (
            <MenuRow
              key={row.href}
              icon={row.icon}
              label={row.label}
              description={row.description}
              last={index === rows.length - 1}
              onPress={() => router.push(row.href as Href)}
            />
          ))}
        </MenuGroup>
      )}
      {matterRestricted && (
        <Card compact>
          <Text tone="muted">Ligado a um processo restrito, que você não pode ver.</Text>
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  heading: { gap: space.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
