import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  LAWSUIT_SEARCH_KIND,
  LAWSUIT_SEARCH_KINDS,
  lawsuitSearchKindOf,
  type LawsuitSearchKind,
} from '@orvya/shared';
import { Button, Card, EmptyState, Icon, PageHeader, TabPanel, Tabs, type IconName } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { CreditsPanel } from './CreditsPanel';
import { CnjSearchForm, OabSearchForm, SourceSearchForm } from './SearchForms';

const TABS = 'lawsuit-search-kind';
const FORMS: Record<LawsuitSearchKind, () => React.JSX.Element> = {
  CNJ: CnjSearchForm,
  OAB: OabSearchForm,
  SOURCE: SourceSearchForm,
};

/**
 * Busca de processos automática: um formulário por tipo de busca (`LAWSUIT_SEARCH_KIND`). Os formulários
 * ficam montados para preservar o que foi digitado ao trocar de tipo; a busca continua no servidor.
 */
/** Ícone de cada tipo de busca nas abas (12/12/2026). */
const KIND_ICON: Record<LawsuitSearchKind, IconName> = { CNJ: 'search', OAB: 'id-card', SOURCE: 'landmark' };

export default function NewSearchPage() {
  const perms = usePerms();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  // Aceita os nomes antigos das abas (`COURT_SELECTION`, `OAB_BATCH`) em links salvos.
  const kind = lawsuitSearchKindOf(sp.get('mode')) ?? 'CNJ';
  const results = (
    <Button
      variant="outline"
      icon={<Icon name="globe" />}
      onClick={() => navigate('/app/lawsuit-search/results')}
    >
      Ver resultados
    </Button>
  );
  const header = (
    <PageHeader
      title="Busca de processos automática"
      actions={perms.feature('lawsuitSearch') ? results : undefined}
    />
  );

  if (!perms.feature('lawsuitSearch'))
    return (
      <>
        {header}
        <EmptyState
          illustration="lock"
          title="Busca automática indisponível"
          description="A busca automática de processos está desativada para o seu escritório."
        />
      </>
    );
  if (perms.readOnly || !perms.can('records.create'))
    return (
      <>
        {header}
        <EmptyState
          illustration="lock"
          title="Sem permissão para iniciar buscas"
          description={
            perms.readOnly
              ? 'O escritório está em modo somente leitura.'
              : 'Você ainda pode acompanhar os resultados.'
          }
        />
      </>
    );

  return (
    <>
      {header}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(260px,1fr)]">
        <Card>
          <div className="flex flex-col gap-5">
            <Tabs<LawsuitSearchKind>
              idPrefix={TABS}
              ariaLabel="Tipo de busca"
              value={kind}
              onChange={(next) =>
                setSp(
                  (current) => {
                    const params = new URLSearchParams(current);
                    params.set('mode', next);
                    return params;
                  },
                  { replace: true },
                )
              }
              items={LAWSUIT_SEARCH_KINDS.map((key) => ({
                key,
                label: LAWSUIT_SEARCH_KIND[key].label,
                icon: <Icon name={KIND_ICON[key]} />,
              }))}
            />
            <TabPanel idPrefix={TABS} value={kind}>
              <div className="flex flex-col gap-5">
                {LAWSUIT_SEARCH_KINDS.map((key) => {
                  const Form = FORMS[key];
                  return (
                    <div key={key} hidden={key !== kind}>
                      <Form />
                    </div>
                  );
                })}
              </div>
            </TabPanel>
          </div>
        </Card>
        <CreditsPanel />
      </div>
    </>
  );
}
