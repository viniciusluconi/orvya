import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Skeleton } from '@/components/Loading';
import { MenuGroup, MenuRow, SwitchRow } from '@/components/Row';
import { Sheet } from '@/components/Sheet';
import { ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { SITE_LINKS } from '@/lib/config';
import { dateTime } from '@/lib/format';
import { openExternalLink } from '@/lib/links';
import { colors, space } from '@/theme';

interface Privacy {
  adMeasurementOptOut: boolean;
  since: string | null;
}

const KEY = ['me', 'privacy'];
const OPT_OUT = 'Não usar meus dados na medição de anúncios';

/** Como funciona a medição de anúncios, nos termos do web sem o vocabulário técnico. */
const HOW_IT_WORKS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'link',
    title: 'Sem rastreamento no aparelho',
    text: 'O Orvya guarda só a origem do link pelo qual você chegou, para saber quais campanhas trazem escritórios.',
  },
  {
    icon: 'paper-plane',
    title: 'O que é informado',
    text: 'Com a medição ligada, eventos como o cadastro e o pagamento são informados às plataformas de anúncio.',
  },
  {
    icon: 'shield-check',
    title: 'Seus dados protegidos',
    text: 'Antes do envio, o e-mail e o celular são transformados em um código que não pode ser revertido.',
  },
  {
    icon: 'check-circle',
    title: 'Você decide',
    text: 'Com a opção ativada, nenhum evento com os seus dados, ou do escritório que você cadastrou, é enviado.',
  },
];

/** Escolha sobre o uso dos próprios dados na medição das campanhas do Orvya. Grava no toque, como no web. */
export function PrivacyGroup() {
  const client = useQueryClient();
  const toast = useToast();
  const [about, setAbout] = useState(false);
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<Privacy>('/me/privacy', undefined, { signal }),
  });
  const save = useMutation({
    mutationFn: (adMeasurementOptOut: boolean) => api.put<Privacy>('/me/privacy', { adMeasurementOptOut }),
    onSuccess: (saved) => {
      client.setQueryData(KEY, saved);
      toast.success(
        saved.adMeasurementOptOut ? 'Seus dados não serão usados na medição de anúncios.' : 'Escolha salva.',
      );
    },
    onError: (error) => void toast.error(error),
  });
  const privacy = query.data;
  // Enquanto grava, a chave já mostra a escolha; se o servidor recusar, ela volta sozinha.
  const optOut = save.isPending ? save.variables : !!privacy?.adMeasurementOptOut;

  return (
    <>
      <MenuGroup title="Privacidade">
        {privacy ? (
          <SwitchRow
            label={OPT_OUT}
            description={
              privacy.adMeasurementOptOut && privacy.since
                ? `Escolha registrada em ${dateTime(privacy.since)}. Vale para os envios a partir de agora.`
                : 'Escolha se os seus dados entram na medição das campanhas do Orvya.'
            }
            value={optOut}
            onChange={(next) => !save.isPending && save.mutate(next)}
          />
        ) : query.error ? (
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <View style={styles.loading} accessible accessibilityLabel="Carregando">
            <Skeleton width="80%" height={18} />
            <Skeleton width="60%" height={12} />
          </View>
        )}
        <MenuRow icon="info-circle" label="Como funciona a medição" onPress={() => setAbout(true)} />
        <MenuRow
          icon="shield"
          label="Política de Privacidade"
          last
          onPress={() => void openExternalLink(SITE_LINKS.privacy)}
        />
      </MenuGroup>
      <Sheet
        open={about}
        onClose={() => setAbout(false)}
        title="Medição de anúncios"
        description="Como o Orvya mede as campanhas e o que acontece com os seus dados."
        footer={<Button title="Entendi" size="lg" style={styles.fill} onPress={() => setAbout(false)} />}
      >
        <ScrollView contentContainerStyle={styles.topics} bounces={false}>
          {HOW_IT_WORKS.map((topic) => (
            <View key={topic.title} style={styles.topic} accessible>
              <View style={styles.topicIcon}>
                <Icon name={topic.icon} size={16} color={colors.primary} />
              </View>
              <View style={styles.fill}>
                <Text variant="medium">{topic.title}</Text>
                <Text tone="muted">{topic.text}</Text>
              </View>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { gap: space.sm, padding: space.lg },
  topics: { gap: space.lg, paddingHorizontal: space.lg, paddingVertical: space.sm },
  topic: { flexDirection: 'row', gap: space.md },
  topicIcon: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: colors.primarySoft,
  },
});
