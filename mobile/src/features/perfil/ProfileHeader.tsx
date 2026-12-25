import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Avatar, refreshPhotos } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Menu, type MenuContent } from '@/components/Menu';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { useAuth, useMe } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { appendFile, pickPhotos, takePhoto, type PickedFile } from '@/lib/files';
import { alpha, colors, pillShadow, size, space } from '@/theme';

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO = 88;

/** Foto e nome da pessoa. A foto vem da câmera ou das fotos do iPhone, já com o recorte quadrado. */
export function ProfileHeader() {
  const me = useMe();
  const { refresh } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { hasPhoto } = me.user;

  /** Uma troca por vez, com o aviso do web e a foto nova em todas as telas. */
  const change = async (loading: string, done: string, work: () => Promise<unknown>) => {
    setBusy(true);
    const id = toast.loading(loading);
    try {
      await work();
      refreshPhotos();
      await refresh();
      toast.success(done, { id });
    } catch (error) {
      toast.error((error instanceof ApiError && error.fieldErrors.file) || error, { id });
    } finally {
      setBusy(false);
    }
  };

  const send = async (choose: () => Promise<PickedFile[]>) => {
    let picked: PickedFile | undefined;
    try {
      [picked] = await choose();
    } catch {
      toast.error('Não foi possível carregar a foto. Tente de novo.');
    }
    if (!picked) return;
    if (!picked.mime.startsWith('image/') || picked.size > PHOTO_MAX_BYTES) {
      toast.error('Escolha uma imagem de até 5 MB.');
      return;
    }
    const photo = picked;
    await change('Enviando foto…', 'Foto atualizada.', () => {
      const form = new FormData();
      appendFile(form, 'file', photo);
      return api.upload('/me/photo', form, photo.size);
    });
  };

  const remove = async () => {
    const sure = await confirm({
      title: 'Remover foto',
      message: 'Deseja remover a foto do perfil?',
      confirmLabel: 'Remover',
      destructive: true,
    });
    if (sure) await change('Removendo foto…', 'Foto removida.', () => api.del('/me/photo'));
  };

  const menu: MenuContent = {
    actions: [
      {
        label: 'Tirar foto',
        icon: 'camera',
        onPress: () => void send(() => takePhoto({ square: true })),
      },
      {
        label: 'Escolher das fotos',
        icon: 'file-image',
        onPress: () => void send(() => pickPhotos({ multiple: false, square: true })),
      },
      {
        label: 'Remover foto',
        icon: 'trash-alt',
        destructive: true,
        hidden: !hasPhoto,
        onPress: () => void remove(),
      },
    ],
  };

  return (
    <View style={styles.header}>
      {/* Atalho para quem toca na foto; o VoiceOver usa o botão, que abre o mesmo menu. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Menu menu={menu} disabled={busy}>
          <Avatar name={me.user.name} size={PHOTO} tone="soft" photo={hasPhoto ? '/me/photo' : null} />
          {busy ? (
            <View style={styles.sending}>
              <ActivityIndicator color={colors.inverse} />
            </View>
          ) : (
            <View style={styles.camera}>
              <Icon name="camera" />
            </View>
          )}
        </Menu>
      </View>
      <Text variant="title" align="center" accessibilityRole="header">
        {me.user.name}
      </Text>
      <Button
        title={hasPhoto ? 'Alterar foto' : 'Enviar foto'}
        variant="neutral"
        size="sm"
        disabled={busy}
        menu={menu}
        testID="foto"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', gap: space.md, paddingTop: space.sm },
  sending: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: PHOTO / 2,
    // Escuro nos dois temas: cobre a foto, e o que gira por cima é branco.
    backgroundColor: alpha(colors.gray, 0.7),
  },
  camera: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: size.small,
    height: size.small,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: size.small / 2,
    backgroundColor: colors.raised,
    ...pillShadow,
  },
});
