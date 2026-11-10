import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';

const BASE = '/superadmin/api-buscas';
const LINKS = [
  { key: '', label: 'Visão geral' },
  { key: 'cobertura', label: 'Cobertura' },
  { key: 'jusbr', label: 'JUS.BR' },
  { key: 'datajud', label: 'DataJud' },
  { key: 'djen', label: 'Publicações (DJEN)' },
  { key: 'lista-diaria', label: 'Lista diária do CNJ' },
  { key: '2captcha', label: '2Captcha' },
  { key: 'credenciais', label: 'Credenciais' },
  { key: 'referencia', label: 'Referência de mercado' },
];

export default function SearchApiLayout() {
  const { pathname } = useLocation();
  const current = pathname.slice(BASE.length + 1).split('/')[0];
  const active = current === 'tribunais' ? '' : current;
  return (
    <>
      <PageHeader title="Consultas judiciais" subtitle="Fontes e conectores usados nas buscas e no monitoramento de processos." />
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
