import { Link, router, usePathname, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Counter } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { Glass } from '@/components/Glass';
import { Icon, type IconName } from '@/components/Icon';
import { Logo } from '@/components/Logo';
import { PressScale } from '@/components/PressScale';
import { Fade } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { useSideDrawer } from '@/components/SideDrawer';
import { useBackdrop } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useUnreadCount } from '@/features/notificacoes/useUnreadCount';
import { useAuth, useMe, usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { openHref } from '@/lib/links';
import { colors, fonts, radius, size, space } from '@/theme';
import { useTabs } from './useTabs';

interface Entry {
  icon: IconName;
  label: string;
  onPress: () => void;
  hidden?: boolean;
  /** Quantidade no selo vermelho, com o que ela conta para o VoiceOver. */
  badge?: { text: string; spoken: string };
  /** A aba em que a pessoa está. */
  current?: boolean;
}

/** Abas que ficam só na barra de baixo. */
const ONLY_BELOW = new Set(['assistente', 'perfil']);

/**
 * Menu lateral: as áreas do escritório numa lista só, com as regras de permissão do web. O rodapé é como o do app do Claude:
 * ajustes, pesquisa e notificações sempre à mão. Sair da conta fica em Meu perfil.
 */
export function SideMenu() {
  const insets = useSafeAreaInsets();
  const drawer = useSideDrawer();
  const me = useMe();
  const perms = usePerms();
  const pathname = usePathname();
  const office = useOfficeSwitch();
  const financial = perms.can('financial.access');
  const bottom = Math.max(insets.bottom - space.xs, space.md);

  /** A tela entra por cima enquanto o menu se recolhe: na volta, a pessoa está de novo na aba. */
  const go = (href: string) => () => {
    router.push(href as Href);
    drawer?.close();
  };

  const tabs = useTabs()
    .filter(({ name }) => !ONLY_BELOW.has(name))
    .map(({ name, label, icon, badge }): Entry => ({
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
      icon: 'odsign',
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
    {
      icon: 'briefcase',
      label: 'Trocar de escritório',
      onPress: office.choose,
      hidden: me.memberships.length < 2,
    },
  ];

  return (
    <View style={[styles.fill, { paddingTop: insets.top + space.sm }]}>
      <View style={styles.brand}>
        <Logo width={92} />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.entries, { paddingBottom: bottom + size.touch + space.xxl }]}
      >
        <Entries entries={[...tabs, ...work]} />
      </ScrollView>
      <MenuFooter
        bottom={bottom}
        onSettings={perms.can('admin.access') ? go('/configuracoes') : undefined}
        onNotifications={go('/notificacoes')}
      />
      {office.sheet}
    </View>
  );
}

/**
 * Rodapé do menu: ajustes e notificações, só com o ícone, e no meio a pesquisa reduzida, que cresce até virar a tela inteira
 * e, na volta, encolhe para o mesmo lugar (a passagem do próprio iOS 18; antes dele, a tela entra pela direita).
 */
function MenuFooter({
  bottom,
  onSettings,
  onNotifications,
}: {
  bottom: number;
  /** Só para quem administra. */
  onSettings?: () => void;
  onNotifications: () => void;
}) {
  const unread = useUnreadCount();
  return (
    <View style={[styles.footer, { paddingBottom: bottom, backgroundColor: useBackdrop() }]}>
      <Fade edge="top" height={space.xl} />
      {onSettings && (
        <Glass interactive style={styles.round}>
          <IconButton icon="cog" label="Configurações" onPress={onSettings} />
        </Glass>
      )}
      <View style={styles.fill}>
        <Link href={'/busca' as Href} asChild>
          <Link.AppleZoom>
            <Pressable accessibilityRole="search" accessibilityLabel="Pesquisar no escritório">
              <Glass interactive style={styles.search}>
                <Text variant="input" tone="muted" numberOfLines={1}>
                  Pesquisar
                </Text>
              </Glass>
            </Pressable>
          </Link.AppleZoom>
        </Link>
      </View>
      <View>
        <Glass interactive style={styles.round}>
          <IconButton
            icon="bell"
            label={unread ? `Notificações, ${plural(unread, 'não lida', 'não lidas')}` : 'Notificações'}
            onPress={onNotifications}
          />
        </Glass>
        {unread > 0 && (
          <View aria-hidden pointerEvents="none" style={styles.unread}>
            <Text variant="tiny" tone="inverse" maxFontSizeMultiplier={1}>
              {unread > 99 ? '99+' : String(unread)}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

function Entries({ entries }: { entries: Entry[] }) {
  return entries
    .filter((entry) => !entry.hidden)
    .map(({ icon, label, onPress, badge, current }) => (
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
        <Icon name={icon} size="button" />
        <Text variant="input" numberOfLines={1} style={[styles.fill, current && fonts.semibold]}>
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
  fill: { flex: 1 },
  brand: { height: size.touch, justifyContent: 'center', paddingHorizontal: space.xl },
  entries: { paddingHorizontal: space.md, paddingTop: space.xs },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md + 2,
    minHeight: size.touch + 2,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
  },
  current: { backgroundColor: colors.glassMark },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
  },
  round: { width: size.touch, height: size.touch, borderRadius: size.touch / 2 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: size.touch,
    paddingHorizontal: space.md + 2,
    borderRadius: size.touch / 2,
  },
  unread: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
  },
});
