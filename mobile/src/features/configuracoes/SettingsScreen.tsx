import { router, Stack, type Href } from 'expo-router';
import type { IconName } from '@/components/Icon';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { adminOnly } from './adminOnly';
import { useAssistantAvailable } from './assistente/account';

const TITLE = 'Configurações';

interface Entry {
  icon: IconName;
  label: string;
  href: Href;
}

const OFFICE: Entry[] = [
  { icon: 'building', label: 'Dados do escritório', href: '/configuracoes/escritorio' },
  { icon: 'lock', label: 'Usuários e acessos', href: '/configuracoes/usuarios' },
  { icon: 'users', label: 'Equipes', href: '/configuracoes/equipes' },
];
const ORGANIZATION: Entry[] = [
  { icon: 'tag', label: 'Etiquetas', href: '/configuracoes/etiquetas' },
  { icon: 'calendar-alt', label: 'Feriados', href: '/configuracoes/feriados' },
];
const ASSISTANT: Entry[] = [{ icon: 'assistant', label: 'Assistente', href: '/configuracoes/assistente' }];

/** Seções das configurações que cabem no celular; as demais ficam no computador. */
function Settings() {
  const assistant = useAssistantAvailable();
  return (
    <>
      <Stack.Screen options={{ title: TITLE }} />
      <ScrollScreen grouped onRefresh={assistant.refetch}>
        <Section title="Escritório" entries={OFFICE} />
        <Section title="Organização" entries={ORGANIZATION} />
        {assistant.data && <Section entries={ASSISTANT} />}
        <Text variant="small" tone="muted" align="center">
          Outras configurações estão disponíveis no Orvya pelo computador.
        </Text>
      </ScrollScreen>
    </>
  );
}

function Section({ title, entries }: { title?: string; entries: Entry[] }) {
  return (
    <MenuGroup title={title}>
      {entries.map(({ icon, label, href }, index) => (
        <MenuRow
          key={label}
          icon={icon}
          label={label}
          last={index === entries.length - 1}
          onPress={() => router.push(href)}
        />
      ))}
    </MenuGroup>
  );
}

export const SettingsScreen = adminOnly(TITLE, Settings);
