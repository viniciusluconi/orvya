import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { Tabs } from '@/components/Tabs';
import { useSection } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { AnalysisPanel } from './AnalysisPanel';
import { ComparisonPanel } from './ComparisonPanel';
import { OverviewPanel } from './OverviewPanel';
import { PersonalPanel } from './PersonalPanel';
import { StrategicPanel } from './StrategicPanel';

type Section = 'geral' | 'gestao' | 'pessoais' | 'comparativo' | 'atividades';

const PANELS: Record<Section, { label: string; Panel: ComponentType }> = {
  geral: { label: 'Visão geral', Panel: OverviewPanel },
  gestao: { label: 'Gestão estratégica', Panel: StrategicPanel },
  pessoais: { label: 'Estatísticas pessoais', Panel: PersonalPanel },
  comparativo: { label: 'Comparativo', Panel: ComparisonPanel },
  atividades: { label: 'Análise de atividades', Panel: AnalysisPanel },
};
const SECTIONS = Object.keys(PANELS) as Section[];

/** Painéis do escritório. O recurso pode estar desligado para o escritório, e só a tela confere isso. */
export function DashboardsScreen() {
  const available = usePerms().feature('reports');
  const [section, setSection] = useSection(SECTIONS, 'geral');
  const { Panel } = PANELS[section];
  return (
    <Page grouped>
      <Stack.Screen options={{ title: 'Painéis' }} />
      {available ? (
        <>
          <Tabs
            fixed
            items={SECTIONS.map((value) => ({ value, label: PANELS[value].label }))}
            value={section}
            onChange={setSection}
          />
          <Panel />
        </>
      ) : (
        <EmptyState
          illustration="lock"
          title="Função não disponível"
          description="Esta função não está disponível para o seu escritório."
        />
      )}
    </Page>
  );
}
