import { useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { SkeletonCards } from '@/components/Loading';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState, QueryView } from '@/components/States';
import { Page } from '@/components/Surface';
import { Tabs, type TabItem } from '@/components/Tabs';
import { useSection } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { refreshAreas } from '@/lib/refresh';
import { adminOnly } from '../adminOnly';
import { AccessPanel } from './AccessPanel';
import { useAccount } from './account';
import { FeaturesPanel } from './FeaturesPanel';
import { UsagePanel } from './UsagePanel';

const TITLE = 'Assistente';
const SECTIONS = ['funcionalidades', 'utilizacao', 'consumo'] as const;
type Section = (typeof SECTIONS)[number];

const TABS: TabItem<Section>[] = [
  { value: 'funcionalidades', label: 'Funcionalidades' },
  { value: 'utilizacao', label: 'Utilização' },
  { value: 'consumo', label: 'Uso e consumo' },
];

/** O que o Assistente faz no escritório, quem o usa e o consumo do mês. */
function AssistantSettings() {
  const perms = usePerms();
  const client = useQueryClient();
  const { query, save } = useAccount();
  const [section, setSection] = useSection(SECTIONS, 'funcionalidades');
  return (
    <Page grouped>
      <Stack.Screen options={{ title: TITLE }} />
      {query.data?.available && <Tabs fixed items={TABS} value={section} onChange={setSection} />}
      <ScrollScreen key={section} onRefresh={() => refreshAreas(client, 'captain')}>
        <QueryView query={query} loading={<SkeletonCards />}>
          {(account) =>
            account.available ? (
              <>
                {!account.ready && (
                  <Banner tone="warning">
                    O Assistente está indisponível no momento. A equipe do Orvya já foi avisada.
                  </Banner>
                )}
                {section === 'funcionalidades' && (
                  <FeaturesPanel account={account} save={save} readOnly={perms.readOnly} />
                )}
                {section === 'utilizacao' && (
                  <AccessPanel account={account} save={save} readOnly={perms.readOnly} />
                )}
                {section === 'consumo' && <UsagePanel account={account} />}
              </>
            ) : (
              <EmptyState
                illustration="suggestion"
                title="Assistente indisponível"
                description="O Assistente não está disponível para o seu escritório."
              />
            )
          }
        </QueryView>
      </ScrollScreen>
    </Page>
  );
}

export const AssistantSettingsScreen = adminOnly(TITLE, AssistantSettings);
