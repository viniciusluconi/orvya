import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { LineArt, type LineArtName } from '@/components/LineArt';
import { Logo } from '@/components/Logo';
import { Page } from '@/components/Surface';
import { Text } from '@/components/Text';
import { SITE_LINKS } from '@/lib/config';
import { usePublicSettings } from '@/lib/publicSettings';
import { colors, radius, space } from '@/theme';

const SLIDES: { art: LineArtName; title: string; text: string }[] = [
  {
    art: 'matters',
    title: 'Processos sob controle',
    text: 'Acompanhe andamentos, partes e documentos de onde você estiver',
  },
  {
    art: 'publications',
    title: 'Publicações em dia',
    text: 'Leia, distribua para a equipe e crie o prazo em poucos toques',
  },
  {
    art: 'calendar',
    title: 'Agenda da equipe',
    text: 'Veja os prazos, as audiências e as tarefas do dia, da semana e do mês',
  },
  {
    art: 'assistant',
    title: 'Um Assistente ao seu lado',
    text: 'Tire dúvidas sobre os processos e prepare textos em uma conversa',
  },
];

/** Tamanho do desenho: acompanha a altura da tela, para os botões caberem também num iPhone pequeno. */
const ART = { part: 0.29, most: 280 };

/**
 * Primeira tela de quem não entrou: a marca, uma apresentação que passa para o lado e, embaixo, entrar ou criar a conta. O
 * cadastro é o do navegador, que confere se quem se cadastra é uma pessoa, e só aparece com ele aberto no servidor.
 */
export default function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  const { signup } = usePublicSettings();
  const screen = useWindowDimensions();
  const [width, setWidth] = useState(screen.width);
  const [current, setCurrent] = useState(0);
  const slides = useRef<ComponentRef<typeof ScrollView>>(null);
  const art = Math.round(Math.min(ART.most, screen.height * ART.part));

  // O iPad girado muda a largura de cada página: a mesma continua à vista.
  const stay = useEffectEvent(() => slides.current?.scrollTo({ x: current * width, animated: false }));
  useEffect(() => stay(), [width]);

  return (
    <Page tab>
      <ScrollView
        bounces={false}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + screen.height * 0.06, paddingBottom: insets.bottom + space.lg },
        ]}
      >
        <View style={styles.brand}>
          <Logo width={152} />
          <Text variant="input" tone="muted" align="center" style={styles.tagline}>
            A gestão do seu escritório de advocacia em um só lugar
          </Text>
        </View>

        <View style={styles.middle}>
          <ScrollView
            ref={slides}
            testID="apresentacao"
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
            onScroll={({ nativeEvent: { contentOffset, layoutMeasurement } }) => {
              if (!layoutMeasurement.width) return;
              const page = Math.round(contentOffset.x / layoutMeasurement.width);
              setCurrent(Math.max(0, Math.min(SLIDES.length - 1, page)));
            }}
            style={styles.slides}
          >
            {SLIDES.map((slide) => (
              <View
                key={slide.art}
                accessible
                accessibilityLabel={`${slide.title}. ${slide.text}`}
                style={[styles.slide, { width }]}
              >
                <LineArt name={slide.art} size={art} />
                <View style={styles.words}>
                  <Text variant="title" align="center">
                    {slide.title}
                  </Text>
                  <Text variant="input" tone="muted" align="center">
                    {slide.text}
                  </Text>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>

        <View accessible accessibilityLabel={`Página ${current + 1} de ${SLIDES.length}`} style={styles.dots}>
          {SLIDES.map(({ art: name }, index) => (
            <View key={name} style={[styles.dot, index === current && styles.dotOn]} />
          ))}
        </View>

        <View style={styles.actions}>
          <Button
            title="Entrar"
            accessibilityLabel="Entrar na minha conta"
            variant={signup ? 'neutral' : 'primary'}
            size="lg"
            style={styles.action}
            onPress={() => router.push('/entrar')}
            testID="boas-vindas-entrar"
          />
          {signup && (
            <Button
              title="Criar conta"
              accessibilityHint="Abre o cadastro no navegador"
              size="lg"
              style={styles.action}
              onPress={() => void WebBrowser.openBrowserAsync(SITE_LINKS.signup)}
              testID="boas-vindas-criar-conta"
            />
          )}
        </View>
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, gap: space.xxl },
  brand: { alignItems: 'center', gap: space.xl, paddingHorizontal: space.xxl },
  tagline: { maxWidth: 300 },
  middle: { flexGrow: 1, justifyContent: 'center' },
  slides: { flexGrow: 0 },
  slide: { alignItems: 'center', gap: space.xxl, paddingHorizontal: space.xxl },
  words: { gap: space.sm, maxWidth: 340 },
  dots: { flexDirection: 'row', alignSelf: 'center', gap: space.sm, padding: space.xs },
  dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.inactive },
  dotOn: { backgroundColor: colors.link },
  actions: {
    flexDirection: 'row',
    gap: space.sm,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
  },
  action: { flex: 1 },
});
