import * as Application from 'expo-application';
import { router, usePathname, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Counter } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { PressScale } from '@/components/PressScale';
import { OptionSheet } from '@/components/Select';
import { useSideDrawer } from '@/components/SideDrawer';
import { TabIcon, type TabBarItem } from '@/components/TabBar';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useUnreadCount } from '@/features/notificacoes/useUnreadCount';
import { useAuth, useMe, usePerms } from '@/lib/auth';
import { SITE_LINKS } from '@/lib/config';
import { plural } from '@/lib/format';
import { openHref } from '@/lib/links';
import { useSignOut } from '@/lib/useSignOut';
import { alpha, colors, hairline, radius, size, space } from '@/theme';
import { useTabs } from './useTabs';

interface Entry {
  icon: TabBarItem['icon'];
  label: string;
  onPress: () => void;
  hidden?: boolean;
  /** Quantidade no selo vermelho, com o que ela conta para o VoiceOver. */
  badge?: { text: string; spoken: string };
  /** A aba em que a pessoa está. */
  current?: boolean;
  danger?: boolean;
}

/**
 * Menu lateral: as abas da barra de baixo e, depois delas, as outras áreas, na ordem do menu do web e com as mesmas regras
 * de permissão. A pesquisa fica no alto e a pessoa, no fim, como no ChatGPT do iPhone.
 */
export function SideMenu() {
  const insets = useSafeAreaInsets();
  const drawer = useSideDrawer();
  const me = useMe();
  const perms = usePerms();
  const signOut = useSignOut();
  const unread = useUnreadCount();
  const pathname = usePathname();
  const office = useOfficeSwitch();
  const financial = perms.can('financial.access');

  /** A tela entra por cima enquanto o menu se recolhe: na volta, a pessoa está de novo na aba. */
  const go = (href: string) => () => {
    router.push(href as Href);
    drawer?.close();
  };

  const tabs = useTabs().map(({ name, label, icon, badge }): Entry => ({
    icon,
    label,
    current: pathname === `/${name}`,
    badge: badge ? { text: badge, spoken: `${badge} a tratar` } : undefined,
    onPress: () => {
      openHref(`/${name}` as Href);
      drawer?.close();
    },
  }));
  const work: Entry[] = [
    { icon: 'user', label: 'Contatos', onPress: go('/contatos') },
    { icon: 'user-sound', label: 'Atendimentos', onPress: go('/atendimentos') },
    { icon: 'file-alt', label: 'Documentos', onPress: go('/documentos') },
    {
      icon: 'signature',
      label: 'Assinatura digital',
      onPress: go('/assinaturas'),
      hidden: !perms.feature('odsign'),
    },
    {
      icon: 'dollar-sign',
      label: 'Financeiro',
      onPress: go('/financeiro'),
      hidden: !financial && !perms.can('honoraries.access'),
    },
    { icon: 'hand-holding-usd', label: 'Cobranças', onPress: go('/cobrancas'), hidden: !financial },
    { icon: 'analytics', label: 'Painéis', onPress: go('/paineis'), hidden: !perms.feature('reports') },
  ];
  const account: Entry[] = [
    {
      icon: 'bell',
      label: 'Notificações',
      onPress: go('/notificacoes'),
      badge: unread
        ? { text: unread > 99 ? '99+' : String(unread), spoken: plural(unread, 'não lida', 'não lidas') }
        : undefined,
    },
    {
      icon: 'cog',
      label: 'Configurações',
      onPress: go('/configuracoes'),
      hidden: !perms.can('admin.access'),
    },
    { icon: 'info', label: 'Suporte', onPress: go('/suporte') },
    {
      icon: 'book-open',
      label: 'Central de ajuda',
      onPress: () => void WebBrowser.openBrowserAsync(SITE_LINKS.help),
    },
    {
      icon: 'briefcase',
      label: 'Trocar de escritório',
      onPress: office.choose,
      hidden: me.memberships.length < 2,
    },
    { icon: 'sign-out', label: 'Sair', onPress: () => void signOut(), danger: true },
  ];

  return (
    <View style={[styles.menu, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.brand}>
        <Logo width={92} />
      </View>
      <PressScale
        accessibilityRole="search"
        accessibilityLabel="Pesquisar no escritório"
        onPress={go('/busca')}
        style={styles.search}
        pressedStyle={{ backgroundColor: colors.neutralPressed }}
      >
        <Icon name="search" size={18} color={colors.muted} />
        <Text variant="input" tone="muted" numberOfLines={1} style={styles.fill}>
          Pesquisar no escritório
        </Text>
      </PressScale>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.entries}>
        <Entries entries={tabs} />
        <View style={styles.divider} />
        <Entries entries={work} />
        <View style={styles.divider} />
        <Entries entries={account} />
        <Text variant="small" tone="muted" style={styles.version}>
          {`Versão ${Application.nativeApplicationVersion ?? ''}`}
        </Text>
      </ScrollView>
      <View pointerEvents="none" style={styles.fade} />
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`Meu perfil, ${me.user.name}`}
        onPress={go('/perfil')}
        style={[styles.person, { marginBottom: Math.max(insets.bottom - space.xs, space.md) }]}
        pressedStyle={{ backgroundColor: colors.neutralPressed }}
      >
        <Avatar name={me.user.name} size={40} tone="soft" photo={me.user.hasPhoto ? '/me/photo' : null} />
        <View style={styles.fill}>
          <Text variant="heading" numberOfLines={1}>
            {me.user.name}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {me.tenant?.name ?? me.user.email}
          </Text>
        </View>
        <Icon name="angle-right" size={16} color={colors.subtle} />
      </PressScale>
      {office.sheet}
    </View>
  );
}

function Entries({ entries }: { entries: Entry[] }) {
  return entries
    .filter((entry) => !entry.hidden)
    .map(({ icon, label, onPress, badge, current, danger }) => (
      <PressScale
        key={label}
        to={0.98}
        accessibilityRole="button"
        accessibilityLabel={badge ? `${label}, ${badge.spoken}` : label}
        accessibilityState={{ selected: current }}
        onPress={onPress}
        style={[styles.entry, current && styles.current]}
        pressedStyle={{ backgroundColor: colors.neutral }}
      >
        <TabIcon
          name={icon}
          size={20}
          color={danger ? colors.danger : current ? colors.primary : colors.icon}
        />
        <Text
          variant="input"
          tone={danger ? 'danger' : current ? 'primary' : 'default'}
          numberOfLines={1}
          style={styles.fill}
        >
          {label}
        </Text>
        {badge && <Counter value={badge.text} tone="danger" />}
      </PressScale>
    ));
}

function useOfficeSwitch() {
  const me = useMe();
  const toast = useToast();
  const { switchOffice } = useAuth();
  const [choosing, setChoosing] = useState(false);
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
  return {
    choose: () => setChoosing(true),
    sheet: (
      <OptionSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Trocar de escritório"
        value={me.tenant?.id ?? null}
        options={me.memberships.map((item) => ({ value: item.tenantId, label: item.tenantName }))}
        onSelect={(tenantId) => void change(tenantId)}
      />
    ),
  };
}

const styles = StyleSheet.create({
  menu: { flex: 1 },
  fill: { flex: 1 },
  brand: { height: size.touch, justifyContent: 'center', paddingHorizontal: space.xl },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: size.touch,
    marginHorizontal: space.md,
    marginTop: space.xs,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.neutral,
  },
  entries: { paddingHorizontal: space.md, paddingBottom: space.lg },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md + 2,
    minHeight: size.touch,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
  },
  current: { backgroundColor: colors.glassMark },
  divider: {
    marginHorizontal: space.sm,
    marginVertical: space.sm,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
  },
  // A lista some aos poucos atrás do perfil: é o sinal de que há mais itens embaixo.
  fade: {
    height: space.xxl,
    marginTop: -space.xxl,
    experimental_backgroundImage: `linear-gradient(${alpha(colors.field, 0)}, ${colors.field})`,
  },
  version: { paddingHorizontal: space.sm, paddingTop: space.md },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginHorizontal: space.sm,
    marginTop: space.xs,
    paddingHorizontal: space.sm + 2,
    paddingVertical: space.sm,
    borderRadius: radius.card,
  },
});
