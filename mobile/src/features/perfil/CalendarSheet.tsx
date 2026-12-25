import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Skeleton } from '@/components/Loading';
import { Sheet } from '@/components/Sheet';
import { Banner, QueryView } from '@/components/States';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { openExternalLink } from '@/lib/links';
import { SYSTEM, THIS_DEVICE } from '@/lib/device';
import { space } from '@/theme';

/** O Google Agenda só recebe uma agenda por link no computador; daí em diante, ela aparece também no celular. */
const GOOGLE = SYSTEM === 'Android';
const TEXTS = GOOGLE
  ? {
      title: 'Agenda no Google Agenda',
      description: `Copie o link e, no computador, abra o Google Agenda. Em "Outras agendas", escolha "Do URL" e cole. Seus compromissos do Orvya aparecem também no app Google Agenda deste ${THIS_DEVICE}, só para consulta.`,
    }
  : {
      title: `Agenda no Calendário do ${THIS_DEVICE}`,
      description: `Veja seus compromissos do Orvya no app Calendário. A agenda é só para consulta, e o ${THIS_DEVICE} a atualiza de tempos em tempos.`,
    };

export const CALENDAR_TITLE = TEXTS.title;

/** Assinatura da agenda no Calendário. O endereço dá acesso aos compromissos: só é pedido com a folha aberta. */
export function CalendarSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const query = useQuery({
    queryKey: ['me', 'ical'],
    queryFn: ({ signal }) =>
      api.get<{ url: string; webcalUrl: string }>('/me/ical-url', undefined, { signal }),
    enabled: open,
    // Trocar a senha muda o endereço: cada abertura confere de novo.
    staleTime: 0,
    gcTime: 0,
  });

  const add = async (address: string) => {
    try {
      await openExternalLink(address);
      onClose();
    } catch {
      toast.error('Não foi possível abrir o Calendário. Copie o link para adicionar a agenda.');
    }
  };
  const copy = async (address: string) => {
    await Clipboard.setStringAsync(address);
    toast.success('Link copiado.');
  };

  return (
    <Sheet open={open} onClose={onClose} title={TEXTS.title} description={TEXTS.description}>
      <View style={styles.body}>
        <QueryView
          query={query}
          compact
          loading={
            <View style={styles.actions} accessible accessibilityLabel="Carregando">
              <Skeleton height={48} />
              <Skeleton height={38} width="50%" style={styles.centered} />
            </View>
          }
        >
          {({ url, webcalUrl }) => (
            <>
              <View style={styles.actions}>
                {!GOOGLE && (
                  <Button
                    title="Adicionar ao Calendário"
                    icon="calendar-plus"
                    size="lg"
                    block
                    haptic
                    onPress={() => void add(webcalUrl)}
                  />
                )}
                <Button
                  title="Copiar link"
                  icon="copy"
                  onPress={() => void copy(url)}
                  {...(GOOGLE
                    ? { size: 'lg' as const, block: true }
                    : { variant: 'neutral' as const, hug: true })}
                />
              </View>
              <Banner tone="gray">Não compartilhe este link: quem o tiver vê seus compromissos.</Banner>
            </>
          )}
        </QueryView>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.sm },
  actions: { gap: space.sm },
  centered: { alignSelf: 'center' },
});
