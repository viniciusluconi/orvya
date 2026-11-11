import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Tabs } from '@orvya/ui';
import { AdminPageHeader, BackLink } from '../kit';
import { integrationPath } from '../paths';

const BASE = '/superadmin/integrations/courts';
const LINKS = [
  { key: '', label: 'Visão geral' },
  { key: 'cobertura', label: 'Cobertura' },
  { key: 'jusbr', label: 'JUS.BR' },
  { key: 'datajud', label: 'DataJud' },
  { key: 'djen', label: 'Publicações (DJEN)' },
  { key: 'lista-diaria', label: 'Lista diária do CNJ' },
  { key: '2captcha', label: 'CAPTCHA (2Captcha)' },
  { key: 'credenciais', label: 'Credenciais' },
];

export default function SearchApiLayout() {
  const { pathname } = useLocation();
  const current = pathname.slice(BASE.length + 1).split('/')[0];
  const active = current === 'tribunais' ? '' : current;
  return (
    <>
      <BackLink to={integrationPath()} label="Integrações" />
      <AdminPageHeader title="Consultas judiciais" subtitle="Fontes e conectores usados nas buscas, no monitoramento de processos e na captura de publicações." />
      <div className="mb-5">
        <Tabs
          ariaLabel="Seções das consultas judiciais"
          items={LINKS}
          value={active}
          renderLink={(item, props) => <NavLink end to={BASE + (item.key ? `/${item.key}` : '')} {...props}>{item.label}</NavLink>}
        />
      </div>
      <div className="stack">
        <Outlet />
      </div>
    </>
  );
}
