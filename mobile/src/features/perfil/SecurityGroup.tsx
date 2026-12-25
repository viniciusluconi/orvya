import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { MenuGroup, MenuRow, SwitchRow } from '@/components/Row';
import { ANY_BIOMETRICS, biometricLabel, biometricLock, confirmIdentity } from '@/lib/biometrics';
import { haptics } from '@/lib/haptics';

/** Bloqueio do app com o rosto ou a digital, só neste aparelho, e a lista de acessos da conta. */
export function SecurityGroup() {
  const [locked, setLocked] = useState(biometricLock.enabled);
  const [asking, setAsking] = useState(false);
  const { data: available } = useQuery({
    queryKey: ['me', 'biometrics'],
    queryFn: biometricLabel,
    // O rosto ou a digital podem ser cadastrados nos Ajustes com o app aberto.
    staleTime: 0,
  });
  // Ligado e, depois, sem rosto nem digital no aparelho: a opção continua à vista, para poder ser desligada.
  const label = available ?? (locked ? ANY_BIOMETRICS : null);

  const change = async (next: boolean) => {
    if (asking) return;
    setAsking(true);
    // Sem rosto nem digital no aparelho, não há o que confirmar para desligar, e a pessoa ficaria presa à opção.
    const confirmed =
      (!next && !(await biometricLabel())) ||
      (await confirmIdentity(
        `Confirme que é você para ${next ? 'ativar' : 'desativar'} o acesso com ${label}`,
      ).catch(() => false));
    setAsking(false);
    if (!confirmed) return;
    biometricLock.set(next);
    setLocked(next);
    haptics.success();
  };

  return (
    <MenuGroup title="Segurança">
      {label && (
        <SwitchRow
          label={`Acesso com ${label}`}
          description={`O app pede ${label === 'biometria' ? 'a' : 'o'} ${label} ao abrir e ao voltar depois de um minuto fora dele. Vale só neste aparelho.`}
          value={locked}
          onChange={(next) => void change(next)}
        />
      )}
      <MenuRow
        icon="desktop"
        label="Acessos"
        description="Aparelhos e navegadores em que você entrou."
        last
        onPress={() => router.push('/perfil/acessos')}
      />
    </MenuGroup>
  );
}
