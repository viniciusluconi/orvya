import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { BackLink, PageHeader, Tabs } from '@orvya/ui';
import { integrationPath } from '../paths';

const BASE = '/superadmin/integrations/courts';
const LINKS = [
  { key: '', label: 'Tribunais' },
  { key: 'jusbr', label: 'JUS.BR' },
  { key: 'datajud', label: 'DataJud' },
  { key: 'djen', label: 'Publicações (DJEN)' },
  { key: 'lista-diaria', label: 'Lista diária do CNJ' },
  { key: '2captcha', label: 'CAPTCHA (2Captcha)' },
  { key: 'credenciais', label: 'Credenciais' },
  // Relatório de cobertura e custo: por último, depois das fontes que se configuram.
  { key: 'cobertura', label: 'Cobertura' },
];

export default function SearchApiLayout() {
  const { pathname } = useLocation();
  const current = pathname.slice(BASE.length + 1).split('/')[0];
  const active = current === 'tribunais' ? '' : current;
  return (
    <>
      <PageHeader
        back={<BackLink to={integrationPath()} label="Integrações" />}
        title="Consultas judiciais"
        subtitle="Fontes e conectores usados nas buscas, no monitoramento de processos e na captura de publicações."
      />
      <div className="mb-5">
        <Tabs
          ariaLabel="Seções das consultas judiciais"
          items={LINKS}
          value={active}
          renderLink={(item, props, content) => <NavLink end to={BASE + (item.key ? `/${item.key}` : '')} {...props}>{content}</NavLink>}
        />
      </div>
      <div className="stack">
        <Outlet />
      </div>
    </>
  );
}
