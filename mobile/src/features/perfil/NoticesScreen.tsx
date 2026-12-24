import { useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Skeleton } from '@/components/Loading';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { QueryView } from '@/components/States';
import { usePerms } from '@/lib/auth';
import { space } from '@/theme';
import { EmailNotice, PhoneNotice } from './DeliveryNotices';
import { noticeGroups, summaryOf, type Notice } from './notices';
import { NoticeSheet } from './NoticeSheet';
import { usePreferences } from './usePreferences';

/** O que a pessoa recebe e por onde: uma linha por aviso, com a escolha atual, e as opções numa folha. */
export function NoticesScreen() {
  const perms = usePerms();
  const client = useQueryClient();
  const { query, prefs, save } = usePreferences();
  // O aviso escolhido continua na folha enquanto ela desce.
  const [chosen, setChosen] = useState<Notice | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'Notificações' }} />
      <ScrollScreen grouped onRefresh={() => client.invalidateQueries({ queryKey: ['me'] })} gap={space.xxl}>
        <EmailNotice />
        <PhoneNotice />
        <QueryView query={query} loading={<NoticesSkeleton />}>
          {() =>
            prefs &&
            noticeGroups(perms).map((group) => (
              <MenuGroup key={group.title} title={group.title}>
                {group.notices.map((notice, index) => (
                  <MenuRow
                    key={notice.key}
                    icon={notice.icon}
                    label={notice.label}
                    description={summaryOf(notice, prefs)}
                    last={index === group.notices.length - 1}
                    onPress={() => {
                      setChosen(notice);
                      setOpen(true);
                    }}
                  />
                ))}
              </MenuGroup>
            ))
          }
        </QueryView>
      </ScrollScreen>
      {chosen && prefs && (
        <NoticeSheet
          notice={chosen}
          prefs={prefs}
          open={open}
          onClose={() => setOpen(false)}
          onChange={save}
        />
      )}
    </>
  );
}

function NoticesSkeleton() {
  return (
    <View style={styles.skeleton} accessible accessibilityLabel="Carregando">
      {[2, 5, 2].map((rows, group) => (
        <MenuGroup key={group}>
          {Array.from({ length: rows }, (_, row) => (
            <View key={row} style={styles.skeletonRow}>
              <Skeleton width={20} height={20} />
              <View style={styles.skeletonText}>
                <Skeleton width={row % 2 ? '46%' : '58%'} height={16} />
                <Skeleton width="70%" height={12} />
              </View>
            </View>
          ))}
        </MenuGroup>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: space.xxl },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  skeletonText: { flex: 1, gap: space.sm },
});
