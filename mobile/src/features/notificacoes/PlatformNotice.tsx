import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NOTICE_ICONS, type PlatformNotice as Notice } from '@orvya/shared';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { hrefFor, openHref } from '@/lib/links';
import { radius, space } from '@/theme';
import { noticeColors } from './noticeColors';
import { useMinute } from './useMinute';

const EVERY = 5 * 60_000;

/** Aviso da plataforma (manutenção, novidades), em faixa no Início. Sem aviso, não ocupa espaço. */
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
  const fontSize = Math.min(18, Math.max(12, notice.fontSize));
  return (
    <View style={[styles.strip, { backgroundColor: background }]}>
      {notice.icon && (
        <Icon name={notice.icon in NOTICE_ICONS ? notice.icon : 'info-circle'} size={18} color={text} />
      )}
      <View style={styles.content}>
        {/* Só abre o texto inteiro para quem vê: o VoiceOver já lê tudo de uma vez. */}
        <Pressable accessible={false} onPress={() => setExpanded((open) => !open)}>
          <Text
            accessibilityLabel={`Aviso do Orvya: ${notice.text}`}
            numberOfLines={expanded ? undefined : 2}
            style={{ color: text, fontSize, lineHeight: Math.round(fontSize * 1.35) }}
          >
            {notice.text}
          </Text>
        </Pressable>
        {href && (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => openHref(href)}
            style={({ pressed }) => [styles.button, { borderColor: text }, pressed && styles.pressed]}
          >
            <Text variant="medium" numberOfLines={1} style={{ color: text }}>
              {notice.buttonText}
            </Text>
          </Pressable>
        )}
      </View>
      {notice.dismissible && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar aviso"
          accessibilityState={{ disabled: closing }}
          disabled={closing}
          hitSlop={14}
          onPress={onClose}
          style={({ pressed }) => (pressed || closing) && styles.pressed}
        >
          <Icon name="times" size={18} color={text} />
        </Pressable>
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
  button: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  pressed: { opacity: 0.6 },
});
