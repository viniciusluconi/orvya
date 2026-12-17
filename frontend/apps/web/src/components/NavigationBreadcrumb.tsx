import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@orvya/ui/shadcn/breadcrumb';

const SECTIONS: Record<string, string> = {
  workspace: 'Área de trabalho',
  calendar: 'Agenda',
  contacts: 'Contatos',
  consultations: 'Atendimentos',
  matters: 'Processos',
  publications: 'Publicações',
  financial: 'Financeiro',
  charges: 'Cobranças',
  billing: 'Honorários',
  calculos: 'Cálculos',
  documents: 'Documentos',
  dashboards: 'Business intelligence',
  alerts: 'Notificações',
  search: 'Pesquisa',
  support: 'Suporte',
  config: 'Configurações',
  profile: 'Meu perfil',
  plan: 'Plano e uso',
  workflows: 'Workflows',
  integrations: 'Integrações',
  odsign: 'Assinatura digital',
  trash: 'Lixeira',
};
const PAGES: Record<string, string> = {
  'workspace/lists': 'Gerenciar listas',
  'contacts/new': 'Adicionar contato',
  'contacts/merge': 'Mesclar contatos',
  'contacts/duplicates': 'Possíveis duplicados',
  'matters/new': 'Adicionar processo',
  'matters/history': 'Andamentos',
  'calculos/novo': 'Adicionar cálculo',
  'calculos/meus': 'Meus cálculos',
  'calculos/atualizacao': 'Atualização judicial',
  'calculos/rgps': 'Previdenciário',
  'documents/new': 'Adicionar documento',
  'documents/generate': 'Gerar documento',
  'documents/templates': 'Modelos de documento',
  'publications/settings': 'Configurar publicações',
  'financial/entries': 'Lançamentos',
  'financial/bills': 'Faturas',
  'financial/honoraries': 'Honorários',
  'financial/cash-flow': 'Fluxo de caixa',
  'financial/settings': 'Configurações',
  'config/access': 'Acesso',
  'config/office': 'Escritório',
  'config/teams': 'Equipe',
  'config/tables': 'Tabelas',
  'config/integrations': 'Integrações',
  'config/plan': 'Plano e uso',
  'config/templates': 'Modelos de documento',
  'config/workflows': 'Workflows',
  'profile/identification': 'Identificação',
  'profile/security': 'Segurança',
  'profile/preferences': 'Preferências',
  'profile/notifications': 'Notificações',
  'profile/calendar': 'Agenda',
  'dashboards/strategic': 'Gestão estratégica',
  'dashboards/personal': 'Estatísticas pessoais',
  'dashboards/overview': 'Visão geral',
  'dashboards/activities': 'Atividades',
  'dashboards/financial': 'Financeiro',
  'lawsuit-search/results': 'Resultados de buscas',
  'odsign/new': 'Configurar envelope',
  'odsign/settings': 'Configurações',
  'integrations/odsign': 'ODSign',
  'integrations/cobrancas': 'Cobranças',
  'integrations/agenda': 'Agenda no calendário',
  'integrations/google': 'Conta Google',
};
// Abas no caminho (ficha do contato, financeiro): o nome é o da aba, para não repetir o h1 (o nome do contato).
const TABS: Record<string, string> = {
  data: 'Cadastro',
  contacts: 'Contatos',
  matters: 'Processos',
  charges: 'Cobranças',
  notifications: 'Notificações',
  activities: 'Atividades',
  documents: 'Documentos',
  financial: 'Financeiro',
  consultations: 'Atendimentos',
  history: 'Histórico',
  notes: 'Registros',
  values: 'Valores',
  edit: 'Editar',
  editar: 'Editar',
  memoria: 'Memória de cálculo',
  enviado: 'Enviado',
  tasks: 'Tarefas',
  events: 'Eventos',
  deadlines: 'Prazos',
  hearings: 'Audiências',
  honoraries: 'Honorários',
  expenses: 'Despesas',
  'charge-provider': 'Provedor de cobranças',
  asaas: 'Provedor de cobranças',
  signatures: 'Assinaturas',
};
/** Seções com abas no topo: a aba marcada já diz onde a pessoa está. */
const TABBED_SECTIONS = new Set(['financial', 'config', 'profile', 'dashboards']);
/** Listas de segundo nível abertas direto pelo menu ou pelas abas de Configurações. */
const TOP_PAGES = new Set(['documents/templates', 'lawsuit-search/results']);
type Crumb = { path: string; title: string };
const normalize = (title: string) => title.trim();

/** Trilha da estrutura da página: filtros, abas em querystring e visitas anteriores não criam repetições. */
export function NavigationBreadcrumb() {
  const { pathname } = useLocation();
  const [heading, setHeading] = useState<{ path: string; title: string } | null>(null);
  useEffect(() => {
    const root = document.querySelector('[data-page-content]');
    if (!root) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      // `data-breadcrumb-skip`: cabeçalho repetido de uma seção (o "Configurações" das abas de outros módulos), que não
      // nomeia a página atual.
      const title = [...root.querySelectorAll('h1')]
        .find((node) => !node.closest('[role="dialog"], [role="alertdialog"], [data-breadcrumb-skip]'))
        ?.textContent?.replace(/\s+/g, ' ')
        .trim();
      setHeading((previous) => {
        const next = title ? normalize(title) : '';
        return previous?.path === pathname && previous.title === next
          ? previous
          : { path: pathname, title: next };
      });
    };
    const observer = new MutationObserver(() => {
      frame ||= requestAnimationFrame(read);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    read();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  const parts = pathname
    .replace(/^\/app\/?/, '')
    .split('/')
    .filter(Boolean);
  const section = parts[0];
  // O chat do Assistente ocupa a tela inteira, com o próprio cabeçalho (título da conversa).
  if (!section || section === 'captain') return null;
  // Nas páginas abertas pelo menu ou por abas, a trilha só repetiria o título; ela aparece a partir do registro aberto.
  const place = parts.join('/');
  if (
    parts.length === 1 ||
    TOP_PAGES.has(place) ||
    (parts.length === 2 && TABBED_SECTIONS.has(section) && PAGES[place])
  )
    return null;
  const currentTitle = heading?.path === pathname ? heading.title : '';
  const sectionTitle =
    SECTIONS[section] ?? (section === 'lawsuit-search' ? 'Consultas judiciais' : currentTitle || 'Página');
  const items: Crumb[] = [{ path: '/app/workspace', title: 'Área de trabalho' }];
  const add = (path: string, title: string) => {
    if (!items.some((item) => item.path === path)) items.push({ path, title: normalize(title) });
  };
  // Abas de Configurações que moram em outros módulos ficam sob Configurações na trilha.
  const standaloneAdminPage =
    section === 'workflows' || section === 'integrations' || pathname === '/app/documents/templates';
  if (standaloneAdminPage) add('/app/config', 'Configurações');
  if (section !== 'workspace' && pathname !== '/app/documents/templates')
    add(`/app/${section}`, sectionTitle);
  const entitySections = ['contacts', 'matters', 'consultations', 'calculos', 'workflows', 'publications'];
  const second = parts.slice(0, 2).join('/');
  // Os detalhes do envelope ficam direto sob Assinatura digital: /app/odsign/envelopes só redireciona para a lista.
  const skipSecond = second === 'odsign/envelopes';
  if (parts.length > 1) {
    if (PAGES[second]) add(`/app/${second}`, PAGES[second]);
    else if (entitySections.includes(section)) {
      // Na aba do contato o h1 é o nome dele; na edição o h1 é "Editar contato" e o elo do contato fica genérico.
      const title = parts.length === 2 || (section === 'contacts' && parts[2] !== 'edit') ? currentTitle : '';
      add(
        `/app/${second}`,
        title ||
          ({
            contacts: 'Contato',
            matters: 'Processo',
            consultations: 'Atendimento',
            calculos: 'Cálculo',
            workflows: 'Workflow',
            publications: 'Publicação',
          }[section] ??
            'Detalhes'),
      );
    } else if (!skipSecond) add(`/app/${second}`, currentTitle || TABS[parts[1]] || sectionTitle);
    if (parts.length > 2 && second !== 'workspace/lists')
      add(pathname, TABS[parts.at(-1)!] || currentTitle || 'Detalhes');
  }
  // A página raiz é nomeada pelo módulo, evitando duplicar o mesmo h1.
  return (
    <div className="mb-4">
      <Breadcrumb>
        {/* Elos alinhados ao topo e em 13 px (desde 28/11/2026). */}
        <BreadcrumbList className="items-start">
          {items.map((item, index) => (
            <Fragment key={item.path}>
              {index > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem className="min-w-0">
                {index === items.length - 1 ? (
                  <BreadcrumbPage className="max-w-80 truncate text-sm">{item.title}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link to={item.path} className="max-w-64 truncate text-sm">
                      {item.title}
                    </Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}
