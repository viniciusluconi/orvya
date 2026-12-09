import { PhoneModal } from '@/modules/profile/PhoneModal';
import { closePhoneReminder, usePhoneReminderModalOpen } from './phoneReminderState';

/**
 * Modal do celular do lembrete do fim do menu (`PhoneReminder`): fica fora do menu para o menu do celular poder
 * fechar sem levá-lo. Abre só pelo lembrete, nunca sozinho; salvar atualiza o `me` e o lembrete sai pela verdade do
 * servidor. É o mesmo modal do perfil (`PUT /auth/phone`).
 */
export default function PhoneHost() {
  const open = usePhoneReminderModalOpen();
  if (!open) return null;
  return <PhoneModal onClose={closePhoneReminder} />;
}
