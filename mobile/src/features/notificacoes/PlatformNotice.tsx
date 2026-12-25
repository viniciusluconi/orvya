import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NOTICE_ICONS, type PlatformNotice as Notice } from '@orvya/shared';
import { Button, IconButton } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { hrefFor, openHref } from '@/lib/links';
import { space } from '@/theme';
import { noticeColors } from './noticeColors';
import { useMinute } from './useMinute';

const EVERY = 5 * 60_000;

/** Aviso da plataforma (manutenção, novidades), em faixa no alto da Agenda. Sem aviso, não ocupa espaço. */
export function PlatformNotice() {
  const me = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const now = useMinute();
  const queryKey = ['notices', me.user.id];
  const { data } = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<Notice[]>('/notices', undefined, { signal }),
    staleTime: EVERY / 5,
    refetchInterval: EVERY,
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => api.post(`/notices/${id}/dismiss`),
    onSuccess: (_, id) => {
      client.setQueryData<Notice[]>(queryKey, (current) => current?.filter((item) => item.id !== id));
      void client.invalidateQueries({ queryKey });
    },
    onError: (error) => toast.error(error),
  });
  const notice = data?.find((item) => item.enabled && Date.parse(item.expiresAt) > now);
  if (!notice) return null;
  return (
    <NoticeStrip
      key={notice.id}
      notice={notice}
      closing={dismiss.isPending}
      onClose={() => dismiss.mutate(notice.id)}
    />
  );
}

function NoticeStrip({
  notice,
  closing,
  onClose,
}: {
  notice: Notice;
  closing: boolean;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { text, background } = noticeColors(notice);
  // O botão só aparece quando leva a uma tela do app: páginas de fora podem falar de planos e preços.
  const href = notice.hasButton ? hrefFor(notice.buttonUrl) : null;
  // O tamanho escolhido no aviso vira o mais próximo dos tamanhos do app.
  const variant = notice.fontSize >= 16 ? 'input' : notice.fontSize >= 14 ? 'body' : 'small';
  return (
    <View style={[styles.strip, { backgroundColor: background }]}>
      {notice.icon && <Icon name={notice.icon in NOTICE_ICONS ? notice.icon : 'info-circle'} color={text} />}
      <View style={styles.content}>
        {/* Só abre o texto inteiro para quem vê: o VoiceOver já lê tudo de uma vez. */}
        <Pressable accessible={false} onPress={() => setExpanded((open) => !open)}>
          <Text
            variant={variant}
            accessibilityLabel={`Aviso do Orvya: ${notice.text}`}
            numberOfLines={expanded ? undefined : 2}
            style={{ color: text }}
          >
            {notice.text}
          </Text>
        </Pressable>
        {href && (
          <Button
            title={notice.buttonText}
            variant="neutral"
            size="sm"
            style={styles.button}
            onPress={() => openHref(href)}
          />
        )}
      </View>
      {notice.dismissible && (
        <IconButton
          icon="times"
          label="Fechar aviso"
          small
          disabled={closing}
          style={styles.close}
          onPress={onClose}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm + 2,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
  },
  content: { flex: 1, gap: space.sm },
  button: { alignSelf: 'flex-start', maxWidth: '100%' },
  // Mais alto que a linha do texto, o botão entra no respiro da faixa, que não muda de altura.
  close: { marginVertical: -6, marginRight: -6 },
});
