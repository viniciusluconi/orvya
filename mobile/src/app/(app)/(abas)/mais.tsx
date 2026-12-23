import * as Application from 'expo-application';
import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Counter } from '@/components/Badge';
import { Icon, type IconName } from '@/components/Icon';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen, TabHeader } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useAssistant } from '@/features/assistente/status';
import { useUnreadCount } from '@/features/notificacoes/useUnreadCount';
import { useAuth, useMe, usePerms } from '@/lib/auth';
import { SITE_LINKS } from '@/lib/config';
import { plural } from '@/lib/format';
import { useSignOut } from '@/lib/useSignOut';
import { colors, radius, space } from '@/theme';

interface Entry {
  icon: IconName;
  label: string;
  href: Href;
  hidden?: boolean;
  count?: number;
}

/** Tudo o que não cabe nas abas, na ordem do menu do web, com as mesmas regras de permissão. */
export default function MoreScreen() {
  const me = useMe();
  const perms = usePerms();
  const toast = useToast();
  const { switchOffice } = useAuth();
  const signOut = useSignOut();
  const unread = useUnreadCount();
  const [choosing, setChoosing] = useState(false);
  const financial = perms.can('financial.access');
  const assistant = useAssistant();

  const work: Entry[] = [
    {
      icon: 'sparkles',
      label: 'Assistente',
      href: '/assistente' as Href,
      // Até a situação chegar, o item fica: some só quando se sabe que o escritório não tem o Assistente.
      hidden: !assistant.loading && !assistant.error && !assistant.visible('copilot'),
    },
    { icon: 'user', label: 'Contatos', href: '/contatos' as Href },
    { icon: 'user-sound', label: 'Atendimentos', href: '/atendimentos' as Href },
    { icon: 'file-alt', label: 'Documentos', href: '/documentos' as Href },
    {
      icon: 'signature',
      label: 'Assinatura digital',
      href: '/assinaturas' as Href,
      hidden: !perms.feature('odsign'),
    },
    {
      icon: 'dollar-sign',
      label: 'Financeiro',
      href: '/financeiro' as Href,
      hidden: !financial && !perms.can('honoraries.access'),
    },
    { icon: 'hand-holding-usd', label: 'Cobranças', href: '/cobrancas' as Href, hidden: !financial },
    { icon: 'analytics', label: 'Painéis', href: '/paineis' as Href, hidden: !perms.feature('reports') },
  ];
  const account: Entry[] = [
    { icon: 'bell', label: 'Notificações', href: '/notificacoes' as Href, count: unread },
    {
      icon: 'cog',
      label: 'Configurações',
      href: '/configuracoes' as Href,
      hidden: !perms.can('admin.access'),
    },
    { icon: 'info', label: 'Suporte', href: '/suporte' as Href },
  ];

  const change = async (tenantId: string | null) => {
    if (!tenantId || tenantId === me.tenant?.id) return;
    const id = toast.loading('Trocando de escritório…');
    try {
      await switchOffice(tenantId);
      toast.success('Escritório alterado.', { id });
    } catch (error) {
      toast.error(error, { id });
    }
  };

  return (
    <View style={styles.screen}>
      <TabHeader title="Mais" />
      <ScrollScreen>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Meu perfil, ${me.user.name}`}
          onPress={() => router.push('/perfil' as Href)}
          style={({ pressed }) => [styles.person, pressed && { backgroundColor: colors.pressed }]}
        >
          <Avatar name={me.user.name} size={56} tone="soft" photo={me.user.hasPhoto ? '/me/photo' : null} />
          <View style={styles.personText}>
            <Text variant="heading" numberOfLines={1}>
              {me.user.name}
            </Text>
            <Text tone="muted" numberOfLines={1}>
              {me.user.email}
            </Text>
            <Text variant="small" tone="muted" numberOfLines={1}>
              {me.tenant?.name ?? ''}
            </Text>
          </View>
          <Icon name="angle-right" size={16} color={colors.subtle} />
        </Pressable>
        <EntryGroup entries={work} />
        <EntryGroup entries={account} />
        <MenuGroup>
          {me.memberships.length > 1 && (
            <MenuRow
              icon="briefcase"
              label="Trocar de escritório"
              value={me.tenant?.name}
              onPress={() => setChoosing(true)}
            />
          )}
          <MenuRow
            icon="book-open"
            label="Central de ajuda"
            onPress={() => void WebBrowser.openBrowserAsync(SITE_LINKS.help)}
          />
          <MenuRow icon="sign-out" label="Sair" danger last onPress={() => void signOut()} />
        </MenuGroup>
        <Text variant="small" tone="muted" align="center">
          {`Versão ${Application.nativeApplicationVersion ?? ''}`}
        </Text>
      </ScrollScreen>
      <OptionSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Trocar de escritório"
        value={me.tenant?.id ?? null}
        options={me.memberships.map((office) => ({ value: office.tenantId, label: office.tenantName }))}
        onSelect={(tenantId) => void change(tenantId)}
      />
    </View>
  );
}

function EntryGroup({ entries }: { entries: Entry[] }) {
  const visible = entries.filter((entry) => !entry.hidden);
  return (
    <MenuGroup>
      {visible.map((entry, index) => (
        <MenuRow
          key={entry.label}
          icon={entry.icon}
          label={entry.label}
          badge={entry.count ? <Counter value={entry.count} tone="danger" /> : undefined}
          badgeLabel={entry.count ? plural(entry.count, 'não lida', 'não lidas') : undefined}
          last={index === visible.length - 1}
          onPress={() => router.push(entry.href)}
        />
      ))}
    </MenuGroup>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
  },
  personText: { flex: 1, gap: 1 },
});
