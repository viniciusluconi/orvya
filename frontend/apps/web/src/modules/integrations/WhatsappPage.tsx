import { Link } from 'react-router-dom';
import { EmptyState, PageHeader } from '@orvya/ui';
import { AdminTabs } from '@/modules/admin/AdminTabs';

export default function WhatsappPage() {
  return <><AdminTabs active="integrations" /><PageHeader title="Integração via WhatsApp" />
    <EmptyState illustration="integrations" title="Serviço de mensagens indisponível" description="A plataforma ainda não possui um provedor de WhatsApp conectado. A habilitação no plano não permite conectar números nem enviar mensagens neste momento." action={<Link to="/app/support">Consultar suporte</Link>} />
  </>;
}
