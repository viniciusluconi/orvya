import { Outlet, useLocation } from 'react-router-dom';
import { Icon, PageHeader, Tabs } from '@orvya/ui';
import { conversionsPath } from '../../paths';
import { useSaPerms } from '../../ui';

const BASE = '/superadmin/acquisition';

/**
 * Aquisição em abas: Visão geral (o funil por origem, área Clientes) e Conversões de anúncios (o envio das conversões
 * ao Google, à Meta e à Microsoft, área Plataforma). Cada aba é uma rota; quem tem uma só área vê só a sua aba.
 */
export default function AcquisitionLayout() {
  const { canClients, canPlatform } = useSaPerms();
  const { pathname } = useLocation();
  const tab = pathname.startsWith(conversionsPath) ? 'conversions' : 'overview';
  return (
    <>
      <PageHeader
        title="Aquisição"
        subtitle="De onde vêm os escritórios e o que volta para as plataformas de anúncios."
      />
      <Tabs<'overview' | 'conversions'>
        ariaLabel="Seções de aquisição"
        className="mb-5"
        value={tab}
        items={[
          {
            key: 'overview',
            label: 'Visão geral',
            icon: <Icon name="th-large" />,
            to: BASE,
            hidden: !canClients,
          },
          {
            key: 'conversions',
            label: 'Conversões de anúncios',
            icon: <Icon name="bullseye-pointer" />,
            to: conversionsPath,
            hidden: !canPlatform,
          },
        ]}
      />
      <Outlet />
    </>
  );
}
