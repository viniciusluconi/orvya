import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet } from 'react-native';
import type { IconName } from '@/components/Icon';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Banner, EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { pickDocuments, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { haptics } from '@/lib/haptics';
import { colors, space } from '@/theme';
import { CancelHeader } from './CancelHeader';
import { GenerateForm } from './GenerateForm';
import { LinkForm } from './LinkForm';
import { UploadForm } from './UploadForm';
import { checkFiles } from './uploads';

type Source = 'files' | 'photos' | 'camera';

const SOURCES: {
  source: Source;
  icon: IconName;
  label: string;
  description: string;
  pick: () => Promise<PickedFile[]>;
}[] = [
  {
    source: 'files',
    icon: 'folder-open',
    label: 'Arquivos',
    description: 'PDF, Word, planilhas e outros, até 25 MB cada',
    pick: () => pickDocuments(),
  },
  {
    source: 'photos',
    icon: 'file-image',
    label: 'Fotos',
    description: 'Uma ou mais fotos da galeria',
    pick: () => pickPhotos(),
  },
  {
    source: 'camera',
    icon: 'camera',
    label: 'Câmera',
    description: 'Fotografe um documento em papel',
    pick: () => takePhoto(),
  },
];

/** "Adicionar documento": arquivos, fotos ou câmera do iPhone, um link ou um documento gerado de um modelo. */
export function NewDocumentScreen() {
  const perms = usePerms();
  const { tipo } = useLocalSearchParams<{ tipo?: string }>();
  const [form, setForm] = useState(tipo === 'link' || tipo === 'modelo' ? tipo : null);
  const [picking, setPicking] = useState<Source | null>(null);
  const [chosen, setChosen] = useState<PickedFile[]>([]);
  const [refused, setRefused] = useState<string[]>([]);

  const pick = async ({ source, pick: open }: (typeof SOURCES)[number]) => {
    setPicking(source);
    setRefused([]);
    try {
      const { accepted, messages } = checkFiles(await open());
      setChosen(accepted);
      setRefused(messages);
      if (messages.length) {
        haptics.warning();
        AccessibilityInfo.announceForAccessibility(messages.join(' '));
      }
    } catch {
      setRefused(['Não foi possível abrir o que você escolheu. Tente de novo.']);
      haptics.error();
    } finally {
      setPicking(null);
    }
  };

  if (perms.readOnly)
    return (
      <ScrollScreen>
        <CancelHeader title="Adicionar documento" label="Fechar" />
        <EmptyState
          illustration="lock"
          title="Escritório em modo somente leitura"
          description="No momento, só é possível consultar os documentos."
        />
      </ScrollScreen>
    );
  if (chosen.length) return <UploadForm files={chosen} refused={refused} />;
  if (form === 'link') return <LinkForm />;
  if (form === 'modelo') return <GenerateForm />;

  return (
    <ScrollScreen gap={space.xl}>
      <CancelHeader title="Adicionar documento" />
      {refused.length > 0 && (
        <Banner tone="danger" title="Nenhum arquivo foi adicionado">
          {refused.map((message) => (
            <Text key={message}>{message}</Text>
          ))}
        </Banner>
      )}
      <MenuGroup title="Enviar documento">
        {SOURCES.map((item, index) => (
          <MenuRow
            key={item.source}
            icon={item.icon}
            label={item.label}
            description={item.description}
            disabled={!!picking}
            hideArrow={picking === item.source}
            badge={
              picking === item.source ? (
                <ActivityIndicator size="small" color={colors.muted} style={styles.busy} />
              ) : undefined
            }
            last={index === SOURCES.length - 1}
            onPress={() => void pick(item)}
          />
        ))}
      </MenuGroup>
      <MenuGroup title="Criar no Orvya">
        <MenuRow
          icon="file-edit"
          label="Gerar documento"
          description="Preencha um modelo do escritório, em Word ou PDF"
          disabled={!!picking}
          onPress={() => setForm('modelo')}
        />
        <MenuRow
          icon="link"
          label="Adicionar link"
          description="Página ou pasta guardada na internet"
          disabled={!!picking}
          last
          onPress={() => setForm('link')}
        />
      </MenuGroup>
    </ScrollScreen>
  );
}

const styles = StyleSheet.create({ busy: { width: 16 } });
