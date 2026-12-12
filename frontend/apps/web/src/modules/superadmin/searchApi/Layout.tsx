import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BackLink, Icon, PageHeader, Segmented, Tabs } from '@orvya/ui';
import { integrationPath } from '../paths';

const BASE = '/superadmin/integrations/courts';
/**
 * Abas (03/12/2026): visão geral, os tribunais por segmento, o JUS.BR e, agrupadas com subabas, as fontes do CNJ e as
 * integrações gerais (auxiliares das buscas). Cada aba aponta para a primeira subaba do grupo.
 */
const LINKS = [
  { key: '', label: 'Visão geral', icon: <Icon name="th-large" /> },
  { key: 'estaduais', label: 'Estaduais', icon: <Icon name="map-marker-alt" /> },
  { key: 'federais', label: 'Federais', icon: <Icon name="landmark" /> },
  { key: 'trts', label: 'Trabalho (TRTs)', icon: <Icon name="briefcase" /> },
  { key: 'superiores', label: 'Superiores', icon: <Icon name="gavel" /> },
  { key: 'jusbr', label: 'JUS.BR', icon: <Icon name="globe" /> },
  { key: 'cnj', label: 'Fontes do CNJ', icon: <Icon name="newspaper" />, target: 'djen' },
  { key: 'gerais', label: 'Integrações gerais', icon: <Icon name="plugs" />, target: '2captcha' },
];
const SUBTABS: Record<string, { value: string; label: string }[]> = {
  cnj: [
    { value: 'djen', label: 'Publicações (DJEN)' },
    { value: 'lista-diaria', label: 'Lista diária do CNJ' },
  ],
  gerais: [
    { value: '2captcha', label: 'CAPTCHA (2Captcha)' },
    { value: 'credenciais', label: 'Credenciais' },
    { value: 'cobertura', label: 'Cobertura' },
    { value: 'saidas', label: 'Saídas (AWS)' },
  ],
};

/** Aba do endereço atual; a página de um tribunal (`tribunais/<slug>`) fica na aba do segmento dele. */
function activeTab(current: string, slug: string): string {
  if (current === 'tribunais')
    return slug.startsWith('tj')
      ? 'estaduais'
      : slug.startsWith('trt')
        ? 'trts'
        : /^(jf|trf)/.test(slug)
          ? 'federais'
          : slug
            ? 'superiores'
            : 'estaduais';
  const group = Object.keys(SUBTABS).find((key) => SUBTABS[key].some((item) => item.value === current));
  return group ?? current;
}

export default function SearchApiLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [current = '', slug = ''] = pathname.slice(BASE.length + 1).split('/');
  const active = activeTab(current, slug);
  const subtabs = SUBTABS[active];
  return (
    <>
      <PageHeader
        back={<BackLink to={integrationPath()} label="Integrações" />}
        title="Consultas judiciais"
        subtitle="Fontes das buscas, do monitoramento e das publicações."
      />
      <div className="mb-5 space-y-4">
        <Tabs
          ariaLabel="Seções das consultas judiciais"
          items={LINKS}
          value={active}
          renderLink={(item, props, content) => {
            const to = LINKS.find((link) => link.key === item.key)?.target ?? item.key;
            return (
              <NavLink end to={BASE + (to ? `/${to}` : '')} {...props}>
                {content}
              </NavLink>
            );
          }}
        />
        {subtabs && (
          <Segmented
            ariaLabel="Subseções"
            value={current}
            onChange={(value) => navigate(`${BASE}/${value}`)}
            options={subtabs}
          />
        )}
      </div>
      <div className="stack">
        <Outlet />
      </div>
    </>
  );
}
