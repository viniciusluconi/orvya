import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Loading } from '@/components/Loading';
import { TabHeader } from '@/components/Screen';
import { EmptyState, ErrorState } from '@/components/States';
import { colors } from '@/theme';
import { ConversationView } from './ConversationView';
import { useSubject } from './open';
import { useAssistant } from './status';

/** Aba do Assistente: a conversa continua ali enquanto a pessoa usa as outras. */
export const AssistantTab = () => <Conversations id={null} tab />;

/**
 * Conversa por cima das outras telas: uma nova (`/assistente/nova`, com o registro de origem quando há um) ou uma guardada
 * (`/assistente/[id]`).
 */
export function AssistantScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  // Um aviso tocado pode pedir outra conversa com esta tela já aberta.
  return <Conversations key={id ?? 'nova'} id={id ?? null} />;
}

function Conversations({ id, tab }: { id: string | null; tab?: boolean }) {
  const assistant = useAssistant();
  const subject = useSubject();
  const [session, setSession] = useState(0);
  const startOver = useCallback(() => setSession((current) => current + 1), []);
  if (assistant.visible('copilot'))
    return (
      <ConversationView
        key={session}
        id={session ? null : id}
        subject={session ? null : subject}
        tab={tab}
        onNew={startOver}
      />
    );
  return (
    <View style={styles.screen}>
      {tab ? <TabHeader title="Assistente" /> : <Stack.Screen options={{ title: 'Assistente' }} />}
      {assistant.loading ? (
        <Loading />
      ) : assistant.error ? (
        <ErrorState error={assistant.error} onRetry={assistant.reload} />
      ) : (
        <EmptyState
          title="O Assistente não está ativo neste escritório"
          description="O Assistente responde perguntas sobre processos, prazos, publicações e clientes. Fale com quem administra o escritório."
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background } });
