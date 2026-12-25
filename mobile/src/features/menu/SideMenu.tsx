import { Link, router, usePathname, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Counter } from '@/components/Badge';
import { IconButton } from '@/components/Button';
import { releaseUnsaved } from '@/components/FormScreen';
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
import { chooseTab } from '@/lib/navigation';
import { colors, fonts, radius, size, space, useWindowControls } from '@/theme';
import { useTabs, type Tab } from './useTabs';

interface Entry {
  icon: IconName;
  /** No lugar do ícone: a foto da pessoa. */
  leading?: ReactNode;
  label: string;
  onPress: () => void;
  hidden?: boolean;
  /** Quantidade no selo vermelho, com o que ela conta para o VoiceOver. */
  badge?: { text: string; spoken: string };
  /** Onde a pessoa está: a aba ou, no menu fixo, a área. */
  current?: boolean;
}

/** Abas que ficam só na barra de baixo. No menu fixo, que toma o lugar dela, aparecem todas. */
const ONLY_BELOW = new Set(['assistente', 'perfil']);
/** O que se abre pelo menu: a primeira parte do endereço de cada área. */
export const MENU_AREAS = [
  'contatos',
  'atendimentos',
  'documentos',
  'assinaturas',
  'financeiro',
  'cobrancas',
  'configuracoes',
  'notificacoes',
  'busca',
] as const;

/**
 * Menu lateral: as áreas do escritório numa lista só, com as regras de permissão do web. O rodapé é como o do app do Claude:
 * ajustes, pesquisa e notificações sempre à mão. Sair da conta fica em Meu perfil.
 *
 * No iPad deitado (`docked`), ele fica fixo ao lado da tela e toma o lugar da barra de abas: marca a área aberta, e escolher
 * outra troca a tela, em vez de empilhar mais uma.
 */
export function SideMenu({ docked }: { docked?: boolean }) {
  const insets = useSafeAreaInsets();
  const controls = useWindowControls();
  const drawer = useSideDrawer();
  const me = useMe();
  const perms = usePerms();
  const pathname = usePathname();
  const area = useArea();
  const office = useOfficeSwitch();
  const financial = perms.can('financial.access');
  const bottom = Math.max(insets.bottom - space.xs, space.md);

  /** Com o menu fixo, a tela ao lado pode ter algo por salvar: a pergunta de sempre vem antes da troca. */
  const choose = (open: () => void, href?: string) => async () => {
    if (docked && (pathname === href || !(await releaseUnsaved()))) return;
    open();
    drawer?.close();
  };
  /** A tela entra por cima enquanto o menu se recolhe: na volta, a pessoa está de novo na aba. */
  const go = (href: string) =>
    choose(() => {
      if (docked && router.canDismiss()) router.dismissAll();
      router.push(href as Href);
    }, href);
  const isHere = (name: string) => (docked ? area === name : pathname === `/${name}`);

  const tabs = useTabs();
  const entryOf = ({ name, label, icon, badge }: Tab): Entry => ({
    icon,
    label,
    current: isHere(name),
    badge: badge ? { text: badge, spoken: `${badge} a tratar` } : undefined,
    onPress: choose(() => {
      openHref(`/${name}` as Href);
      chooseTab(name);
    }),
  });
  const areaOf = (name: (typeof MENU_AREAS)[number], entry: Omit<Entry, 'onPress' | 'current'>): Entry => ({
    ...entry,
    current: isHere(name),
    onPress: go(`/${name}`),
  });
  const work: Entry[] = [
    areaOf('contatos', { icon: 'user', label: 'Contatos' }),
    areaOf('atendimentos', { icon: 'user-sound', label: 'Atendimentos' }),
    areaOf('documentos', { icon: 'file-alt', label: 'Documentos' }),
    areaOf('assinaturas', {
      icon: 'odsign',
      label: 'Assinatura digital',
      hidden: !perms.feature('odsign'),
    }),
    areaOf('financeiro', {
      icon: 'dollar-sign',
      label: 'Financeiro',
      hidden: !financial && !perms.can('honoraries.access'),
    }),
    areaOf('cobrancas', { icon: 'hand-holding-usd', label: 'Cobranças', hidden: !financial }),
    {
      icon: 'briefcase',
      label: 'Trocar de escritório',
      onPress: office.choose,
      hidden: me.memberships.length < 2,
    },
  ];

  return (
    <View style={[styles.fill, { paddingTop: insets.top + space.sm }]}>
      <View style={[styles.brand, !!controls && { paddingLeft: controls }]}>
        <Logo width={92} />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.entries, { paddingBottom: bottom + size.touch + space.xxl }]}
      >
        <Entries
          entries={[
            ...tabs.filter(({ name }) => (docked ? name !== 'perfil' : !ONLY_BELOW.has(name))).map(entryOf),
            ...work,
            ...tabs
              .filter(({ name }) => docked && name === 'perfil')
              .map((tab) => ({
                ...entryOf(tab),
                leading: (
                  <Avatar name={me.user.name} photo={me.user.hasPhoto ? '/me/photo' : null} tone="soft" />
                ),
              })),
          ]}
        />
      </ScrollView>
      <MenuFooter
        bottom={bottom}
        onSearch={docked ? go('/busca') : undefined}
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
  onSearch,
  onSettings,
  onNotifications,
}: {
  bottom: number;
  /** No menu fixo, a pesquisa abre ao lado dele, sem crescer. */
  onSearch?: () => void;
  /** Só para quem administra. */
  onSettings?: () => void;
  onNotifications: () => void;
}) {
  const unread = useUnreadCount();
  const search = (
    <Pressable accessibilityRole="search" accessibilityLabel="Pesquisar no escritório" onPress={onSearch}>
      <Glass interactive style={styles.search}>
        <Text variant="input" tone="muted" numberOfLines={1}>
          Pesquisar
        </Text>
      </Glass>
    </Pressable>
  );
  return (
    <View style={[styles.footer, { paddingBottom: bottom, backgroundColor: useBackdrop() }]}>
      <Fade edge="top" height={space.xl} />
      {onSettings && (
        <Glass interactive style={styles.round}>
          <IconButton icon="cog" label="Configurações" onPress={onSettings} />
        </Glass>
      )}
      <View style={styles.fill}>
        {onSearch ? (
          search
        ) : (
          <Link href={'/busca' as Href} asChild>
            <Link.AppleZoom>{search}</Link.AppleZoom>
          </Link>
        )}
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
    .map(({ icon, leading, label, onPress, badge, current }) => (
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
        {leading ?? <Icon name={icon} size="button" />}
        <Text variant="input" numberOfLines={1} style={[styles.fill, current && fonts.semibold]}>
          {label}
        </Text>
        {badge && <Counter value={badge.text} tone="danger" />}
      </PressScale>
    ));
}

const AREAS = new Set<string>([...MENU_AREAS, 'agenda', 'processos', 'publicacoes', 'assistente', 'perfil']);

/** Área à vista. Uma tela que não é de nenhuma, como uma atividade, continua na área de onde ela foi aberta. */
function useArea() {
  const first = usePathname().split('/')[1];
  const [area, setArea] = useState(first);
  if (first !== area && AREAS.has(first)) setArea(first);
  return area;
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
