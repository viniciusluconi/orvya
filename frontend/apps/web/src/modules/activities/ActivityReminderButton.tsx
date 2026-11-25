import { Tooltip } from '@orvya/ui';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { buttonVariants } from '@orvya/ui/shadcn/button';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

/** Desenho do logo oficial do WhatsApp (grade de 24 × 24), o mesmo de `public/whatsapp.svg`. */
const WHATSAPP_PATH = 'M20.52 3.449A11.867 11.867 0 0 0 12.005 0C5.495 0 .192 5.3.189 11.814c0 2.083.544 4.116 1.578 5.909L.089 24l6.335-1.652a11.85 11.85 0 0 0 5.572 1.418h.005c6.51 0 11.812-5.3 11.815-11.815a11.867 11.867 0 0 0-3.296-8.502ZM12.001 21.77h-.004a9.834 9.834 0 0 1-5.018-1.374l-.36-.214-3.759.986 1.004-3.665-.236-.376a9.812 9.812 0 0 1-1.506-5.313c.002-5.416 4.41-9.824 9.833-9.824a9.775 9.775 0 0 1 6.951 2.881 9.775 9.775 0 0 1 2.875 6.956c-.003 5.418-4.411 9.824-9.83 9.824Zm5.393-7.356c-.295-.148-1.746-.862-2.017-.96-.27-.099-.467-.148-.664.148-.197.295-.763.96-.935 1.157-.172.197-.344.222-.639.074-.295-.148-1.247-.46-2.376-1.467-.878-.783-1.47-1.75-1.642-2.046-.172-.295-.018-.455.13-.602.133-.132.295-.345.443-.517.148-.172.197-.295.295-.492.099-.197.05-.37-.025-.517-.074-.148-.664-1.6-.91-2.19-.24-.576-.483-.498-.664-.507-.172-.009-.37-.01-.566-.01-.197 0-.517.074-.788.37-.27.295-1.033 1.01-1.033 2.462 0 1.452 1.058 2.856 1.206 3.053.148.197 2.083 3.18 5.047 4.459.705.304 1.255.486 1.684.622.708.225 1.353.193 1.862.117.568-.085 1.746-.714 1.992-1.403.246-.69.246-1.28.172-1.403-.074-.123-.27-.197-.566-.345Z';

/** Abre direto a página do WhatsApp com o lembrete; a escolha entre o app e o WhatsApp Web fica com o próprio WhatsApp. */
export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  return (
    <Tooltip content="Lembrar pelo WhatsApp">
      <button type="button" aria-label="Lembrar" data-icon-size="lg"
        className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), closeButtonClass)}
        onClick={() => window.open(activityReminderUrl(activity), '_blank', 'noopener,noreferrer')}>
        {/* Logo oficial do WhatsApp em SVG embutido (sem a máscara, que o borrava), na cor do botão, que é a mesma do X ao
            lado. A caixa é a do X (24 px no cabeçalho do modal, por `data-icon-size="lg"`) e a margem do viewBox deixa o
            desenho com cerca de 17 px: o X é cheio (13 px) e o logo é só contorno, e assim os dois levam a mesma tinta e
            parecem do mesmo tamanho. O traço de 0,6 na cor do desenho engrossa o anel e o telefone, para o peso ficar perto
            do X. */}
        <svg aria-hidden="true" data-slot="whatsapp-icon" viewBox="-5 -5 34 34" fill="currentColor" stroke="currentColor" strokeWidth={0.6} strokeLinejoin="round" className="size-6! shrink-0">
          <path d={WHATSAPP_PATH} />
        </svg>
      </button>
    </Tooltip>
  );
}
