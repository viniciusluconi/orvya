import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Loading } from '@/components/Loading';
import { EmptyState, ErrorState } from '@/components/States';
import { colors } from '@/theme';
import { ConversationView } from './ConversationView';
import { useSubject } from './open';
import { useAssistant } from './status';

/**
 * Assistente: uma conversa nova (`/assistente`, com o registro de origem quando há um) ou uma guardada
 * (`/assistente/[id]`).
 */
export function AssistantScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  // Um aviso tocado pode pedir outra conversa com esta tela já aberta.
  return <Conversations key={id ?? 'nova'} id={id ?? null} />;
}

function Conversations({ id }: { id: string | null }) {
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
        onNew={startOver}
      />
    );
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Assistente' }} />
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
