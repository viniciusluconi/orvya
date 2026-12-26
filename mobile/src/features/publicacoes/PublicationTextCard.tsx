import { useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Card, Details, type Detail } from '@/components/Card';
import { Chevron } from '@/components/Chevron';
import { GlassPressable } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Divider, useFill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { activityColors, colors, hairline, radius, SETTINGS_LOOK, size, space, wash } from '@/theme';
import { processNumber, publicationDate } from './rules';
import type { HighlightKind, TextBlock } from './text';
import type { PublicationDetail } from './types';
import { useCopy } from './useCopy';

// O bloco do texto se divide em três, para cada linha do texto ser um item da lista da tela: um diário de dezenas de
// páginas só desenha o que está à vista.

/** De onde a publicação veio. Outros valores são internos e não aparecem. */
const SOURCES: Record<string, string> = {
  DJEN: 'Recebida automaticamente',
  IMPORT: 'Adicionada manualmente',
};

/** Alto do bloco: o título, os dados da publicação e a chave dos destaques. */
export function TextCardTop({
  publication: p,
  text,
  found,
  marks,
  onMarks,
  onSkip,
}: {
  publication: PublicationDetail;
  text: string;
  /** Destaques que existem no texto, ligados ou não. */
  found: { deadline: boolean; date: boolean };
  marks: boolean;
  onMarks: (value: boolean) => void;
  /** Nos textos longos, leva ao que vem depois deles. */
  onSkip?: () => void;
}) {
  const copy = useCopy();
  return (
    <Card
      title="Texto da publicação"
      action={
        !!text && (
          <IconButton
            icon="copy"
            label="Copiar texto"
            small
            onPress={() => void copy(text, 'Texto da publicação copiado.')}
          />
        )
      }
      style={styles.top}
    >
      <View style={styles.about}>
        <PublicationFacts publication={p} />
        {(found.deadline || found.date) && (
          <>
            <Divider />
            <View style={styles.marks}>
              <View style={styles.marksText}>
                <Text>Destacar prazos e datas</Text>
                {marks && (
                  <View style={styles.legend} aria-hidden>
                    {found.deadline && <Legend kind="deadline">Prazos</Legend>}
                    {found.date && <Legend kind="date">Datas</Legend>}
                  </View>
                )}
              </View>
              <Switch
                accessibilityLabel="Destacar prazos e datas"
                value={marks}
                onValueChange={(value) => {
                  haptics.selection();
                  onMarks(value);
                }}
                trackColor={{ true: colors.primary, false: colors.neutralPressed }}
                ios_backgroundColor={colors.neutralPressed}
              />
            </View>
            <Divider />
          </>
        )}
        {onSkip && (
          <Button
            title="Ir para o processo e as atividades"
            icon="arrow-down"
            variant="neutral"
            size="sm"
            onPress={onSkip}
            style={styles.skip}
          />
        )}
        {!text && <Text tone="muted">Conteúdo da publicação não informado.</Text>}
      </View>
    </Card>
  );
}

/** A data, com o nome certo dela, e os demais dados ao tocar: o diário e o número já estão no alto da tela. */
function PublicationFacts({ publication: p }: { publication: PublicationDetail }) {
  const copy = useCopy();
  const [open, setOpen] = useState(false);
  const number = processNumber(p);
  const dateLabel = p.source === 'DJEN' ? 'Disponibilizada em' : 'Data da publicação';
  const items: Detail[] = [
    { label: 'Diário', value: p.journal },
    {
      label: 'Número do processo',
      value: number && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Copiar número do processo ${number}`}
          hitSlop={8}
          onPress={() => void copy(number, 'Número do processo copiado.')}
          style={styles.number}
        >
          <Text>{number}</Text>
          <Icon name="copy" size="small" />
        </Pressable>
      ),
    },
    { label: 'Origem', value: SOURCES[p.source], hidden: !SOURCES[p.source] },
    {
      label: 'Nome acompanhado',
      value: [p.search?.name, p.search?.oabNumber && `OAB/${p.search.oabUf ?? ''} ${p.search.oabNumber}`]
        .filter(Boolean)
        .join(' · '),
      hidden: !p.search,
    },
    { label: 'Recebida em', value: dateTime(p.createdAt) },
    {
      label: p.status === 'ASSIGNED' ? 'Concluída por' : 'Dispensada por',
      value: `${p.treatedByName} em ${dateTime(p.treatedAt)}`,
      hidden: p.status === 'RECEIVED' || !p.treatedByName || !p.treatedAt,
    },
  ];
  return (
    <View style={styles.facts}>
      <View style={styles.factsLine}>
        <Text tone="muted" style={styles.factsDate}>
          {`${dateLabel} ${publicationDate(p)}`}
        </Text>
        <GlassPressable
          height={size.small}
          accessibilityRole="button"
          accessibilityLabel="Detalhes da publicação"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          contentStyle={styles.details}
        >
          <Text variant="medium" style={styles.detailsText}>
            Detalhes
          </Text>
          <Chevron open={open} />
        </GlassPressable>
      </View>
      {open && <Details items={items} />}
    </View>
  );
}

function Legend({ kind, children }: { kind: 'deadline' | 'date'; children: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, kind === 'deadline' ? styles.deadlineSwatch : styles.dateSwatch]} />
      <Text variant="small" tone="muted">
        {children}
      </Text>
    </View>
  );
}

/** Uma linha do texto, com os destaques. */
export function ReadingText({ block, first }: { block: TextBlock; first: boolean }) {
  return (
    <Text variant="reading" selectable style={!first && ABOVE[block.above]}>
      {block.segments.map(({ text, kind }, index) =>
        kind ? (
          <Text key={index} variant="reading" style={MARKS[kind]}>
            {text}
          </Text>
        ) : (
          text
        ),
      )}
    </Text>
  );
}

/** Meio do bloco: uma linha do texto, com o branco dele atrás. */
export const TextCardLine = (props: { block: TextBlock; first: boolean }) => (
  <View style={[styles.line, { backgroundColor: useFill() }]}>
    <ReadingText {...props} />
  </View>
);

/** Fim do bloco, com os cantos de baixo. */
export const TextCardBottom = () => <View style={[styles.bottom, { backgroundColor: useFill() }]} />;

const DEADLINE = activityColors.DEADLINE;
const DATE = activityColors.TASK;

/**
 * O bloco do texto vem em pedaços, e uma sombra em cada um marcaria as emendas: na página branca do Android, o que o separa é
 * uma linha fina. No iPhone, o fundo dos Ajustes basta.
 */
const EDGE = SETTINGS_LOOK ? 0 : hairline;
const sides = { borderLeftWidth: EDGE, borderRightWidth: EDGE, borderColor: colors.border } as const;

const styles = StyleSheet.create({
  top: {
    ...sides,
    borderTopWidth: EDGE,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingBottom: space.md,
    boxShadow: [],
  },
  about: { gap: space.md },
  facts: { gap: space.lg },
  factsLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  factsDate: { flex: 1 },
  details: { flexDirection: 'row', gap: space.xs, paddingHorizontal: space.md },
  detailsText: { color: colors.action },
  number: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  marks: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  marksText: { flex: 1, gap: space.xs },
  legend: { flexDirection: 'row', gap: space.md },
  skip: { alignSelf: 'flex-start' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  deadlineSwatch: {
    backgroundColor: wash(DEADLINE),
    borderBottomWidth: 1.5,
    borderBottomColor: DEADLINE,
  },
  dateSwatch: { backgroundColor: wash(DATE) },
  line: { ...sides, paddingHorizontal: space.lg },
  newLine: { marginTop: space.xs },
  newParagraph: { marginTop: space.lg },
  deadline: {
    backgroundColor: wash(DEADLINE),
    textDecorationLine: 'underline',
    textDecorationColor: DEADLINE,
  },
  date: { backgroundColor: wash(DATE) },
  match: { backgroundColor: colors.neutral },
  bottom: {
    ...sides,
    borderBottomWidth: EDGE,
    height: space.lg,
    borderBottomLeftRadius: radius.card,
    borderBottomRightRadius: radius.card,
    borderCurve: 'continuous',
  },
});

const ABOVE = { piece: undefined, line: styles.newLine, blank: styles.newParagraph };
const MARKS: Record<HighlightKind, object> = {
  deadline: styles.deadline,
  date: styles.date,
  match: styles.match,
};
