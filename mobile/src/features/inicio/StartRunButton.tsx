import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { IconButton } from '@/components/Button';
import { useToast } from '@/components/Toast';
import { colors } from '@/theme';
import { RUN_PARAM, runQuery, type RunScope } from './run';

/** Play que percorre as atividades do cartão uma a uma. */
export function StartRunButton({ scope }: { scope: RunScope }) {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const run = await client.fetchQuery({ ...runQuery(scope), staleTime: 0 });
      if (run.items.length) router.push({ pathname: '/prazos', params: { escopo: RUN_PARAM[scope] } });
      else toast.info('Nada para percorrer agora.');
    } catch (error) {
      toast.error(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <IconButton
      icon="play"
      label={scope === 'today' ? 'Começar as atividades de hoje' : 'Começar as atividades atrasadas'}
      color={colors.primary}
      size={34}
      iconSize={14}
      style={styles.button}
      loading={busy}
      onPress={() => void start()}
    />
  );
}

const styles = StyleSheet.create({ button: { alignSelf: 'center' } });
