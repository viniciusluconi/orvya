import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Chevron } from '@/components/Chevron';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, iconSize, space, typography } from '@/theme';
import type { Step } from './steps';
import { elapsed } from './time';

/** Antes disto, o tempo só distrairia. */
export const SHOW_TIME_FROM = 3;

/** Segundos desde que esta linha apareceu. */
export function useSeconds(): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds;
}

function Line({ icon, note, children }: { icon: ReactNode; note?: string | null; children: ReactNode }) {
  return (
    <View style={styles.line}>
      <View style={styles.icon}>{icon}</View>
      <Text style={styles.text}>
        {children}
        {!!note && <Text variant="small" tone="muted">{` · ${note}`}</Text>}
      </Text>
    </View>
  );
}

/** O que o Assistente faz agora, com o tempo quando demora. `since`: segundos que já tinham passado. */
export function RunningStep({ label, since = 0 }: { label: string; since?: number }) {
  const seconds = since + useSeconds();
  return (
    <Line
      icon={<ActivityIndicator size="small" color={colors.primary} style={styles.spinner} />}
      note={seconds >= SHOW_TIME_FROM ? elapsed(seconds) : null}
    >
      {label}
    </Line>
  );
}

function StepLine({ step }: { step: Step }) {
  if (step.state === 'running') return <RunningStep label={step.label} />;
  const done = step.state === 'done';
  return (
    <Line
      icon={<Icon name={done ? 'check-circle' : 'times-circle'} size="small" color={colors.muted} />}
      note={done ? step.note : 'sem resposta'}
    >
      {step.label}
    </Line>
  );
}

/** A partir de quantas etapas elas se recolhem numa linha. */
const COLLAPSE_FROM = 4;

/**
 * Etapas da resposta, uma embaixo da outra. Numa conversa reaberta, a lista longa vem recolhida numa linha, para a resposta
 * ficar à vista; ao abrir, cada etapa mostra também o que encontrou.
 */
export function Steps({ steps, skill, live }: { steps: Step[]; skill?: string | null; live: boolean }) {
  const [open, setOpen] = useState(false);
  // Quem viu a resposta chegar continua com as etapas abertas: recolher ali tiraria o texto do lugar durante a leitura.
  const [stored] = useState(!live);
  const count = steps.length + (skill ? 1 : 0);
  if (!count) return null;
  const collapsible = stored && count >= COLLAPSE_FROM;
  const lines = (
    <>
      {!!skill && (
        <Line icon={<Icon name="check-circle" size="small" color={colors.muted} />}>
          {'Ativou habilidade: '}
          <Text variant="strong">{skill}</Text>
        </Line>
      )}
      {steps.map((step, index) => (
        <View key={index}>
          <StepLine step={step} />
          {open &&
            step.details.length > 1 &&
            step.details.map((detail, n) => (
              <Text key={n} variant="small" tone="muted" style={styles.detail}>
                {detail}
              </Text>
            ))}
        </View>
      ))}
    </>
  );
  if (!collapsible) return <View style={styles.steps}>{lines}</View>;
  return (
    <View style={styles.steps}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Etapas da resposta, ${count}`}
        hitSlop={10}
        onPress={() => setOpen(!open)}
        style={styles.toggle}
      >
        <Icon name="check-circle" size="small" color={colors.muted} />
        <Text style={styles.text}>{`Etapas da resposta (${count})`}</Text>
        <Chevron open={open} />
      </Pressable>
      {open && lines}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.sm },
  line: { flexDirection: 'row', gap: space.sm },
  // Da altura da primeira linha do texto, para o ícone ficar no meio dela.
  icon: {
    width: iconSize.small,
    height: typography.body.lineHeight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinner: { transform: [{ scale: 0.8 }] },
  text: { flexShrink: 1 },
  detail: { paddingLeft: iconSize.small + space.sm, paddingBottom: space.xs },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'flex-start' },
});
