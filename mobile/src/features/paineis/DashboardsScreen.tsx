import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import type { IconName } from '@/components/Icon';
import { EmptyState } from '@/components/States';
import { Tabs } from '@/components/Tabs';
import { useSection } from '@/features/comum/context';
import { usePerms } from '@/lib/auth';
import { colors } from '@/theme';
import { AnalysisPanel } from './AnalysisPanel';
import { ComparisonPanel } from './ComparisonPanel';
import { OverviewPanel } from './OverviewPanel';
import { PersonalPanel } from './PersonalPanel';
import { StrategicPanel } from './StrategicPanel';

type Section = 'geral' | 'gestao' | 'pessoais' | 'comparativo' | 'atividades';

const PANELS: Record<Section, { label: string; icon: IconName; Panel: ComponentType }> = {
  geral: { label: 'Visão geral', icon: 'th-large', Panel: OverviewPanel },
  gestao: { label: 'Gestão estratégica', icon: 'chart-line', Panel: StrategicPanel },
  pessoais: { label: 'Estatísticas pessoais', icon: 'circle-user', Panel: PersonalPanel },
  comparativo: { label: 'Comparativo', icon: 'chart-line', Panel: ComparisonPanel },
  atividades: { label: 'Análise de atividades', icon: 'chart-area', Panel: AnalysisPanel },
};
const SECTIONS = Object.keys(PANELS) as Section[];

/** Painéis do escritório. O recurso pode estar desligado para o escritório, e só a tela confere isso. */
export function DashboardsScreen() {
  const available = usePerms().feature('reports');
  const [section, setSection] = useSection(SECTIONS, 'geral');
  const { Panel } = PANELS[section];
  return (
    <>
      <Stack.Screen options={{ title: 'Painéis', headerShadowVisible: !available }} />
      {available ? (
        <View style={styles.screen}>
          <Tabs
            items={SECTIONS.map((value) => ({ value, label: PANELS[value].label, icon: PANELS[value].icon }))}
            value={section}
            onChange={setSection}
          />
          <Panel />
        </View>
      ) : (
        <EmptyState
          illustration="lock"
          title="Função não disponível"
          description="Esta função não está disponível para o seu escritório."
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background } });
