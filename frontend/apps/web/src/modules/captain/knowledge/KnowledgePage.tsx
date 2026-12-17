import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Dropdown, IconButton, Icon, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { captainConfigHref, type KnowledgeSection } from '@/modules/captain/configLinks';
import { CaptainMark } from '@/modules/captain/icons';
import { ASSISTANTS_KEY, knowledgeApi } from './api';

const AssistantsPanel = lazy(() => import('./AssistantsPanel'));
const DocumentsPanel = lazy(() => import('./DocumentsPanel'));
const ResponsesPanel = lazy(() => import('./ResponsesPanel'));
const ScenariosPanel = lazy(() => import('./ScenariosPanel'));
const ToolsPanel = lazy(() => import('./ToolsPanel'));

/**
 * Configurações › Assistente › Assistente do escritório: os assistentes e tudo o que eles sabem — documentos, perguntas
 * revisadas, cenários e ferramentas. Cada parte é um subitem do menu lateral (`section` vem da rota).
 */
export default function KnowledgePage({ section }: { section: KnowledgeSection }) {
  const [assistantId, setAssistantId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ASSISTANTS_KEY,
    queryFn: ({ signal }) => knowledgeApi.assistants(signal),
  });
  const items = q.data?.items ?? [];
  const limit = q.data?.limit ?? items.length;

  // Ao abrir, trabalha-se com o assistente padrão; se o escolhido for excluído, volta-se para ele.
  useEffect(() => {
    if (items.length === 0) return;
    if (assistantId !== null && items.some((a) => a.id === assistantId)) return;
    setAssistantId((items.find((a) => a.isDefault) ?? items[0]).id);
  }, [items, assistantId]);

  if (q.isLoading) return <Skeleton height={240} />;
  if (q.isError)
    return (
      <ErrorCard
        title="Não foi possível carregar a base de conhecimento."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  const assistant = items.find((a) => a.id === assistantId) ?? null;

  return (
    <div className="flex flex-col gap-5">
      {/* O assistente em que se está trabalhando, com a seta para trocar; a seção fica marcada no menu lateral. */}
      {assistant !== null && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2 text-xl font-medium">
            <CaptainMark size={18} />
            <span className="truncate">{assistant.name}</span>
          </span>
          {items.length > 1 && (
            <Dropdown
              align="start"
              items={items.map((a) => ({
                label: a.isDefault ? `${a.name} (padrão)` : a.name,
                onClick: () => setAssistantId(a.id),
              }))}
              trigger={(props) => (
                <IconButton label="Trocar de assistente" {...props}>
                  <Icon name="angle-down" />
                </IconButton>
              )}
            />
          )}
        </div>
      )}

      {section !== 'assistants' && assistant === null && (
        <Banner tone="info">
          Crie um assistente em <Link to={captainConfigHref('assistant', 'assistants')}>Assistentes</Link>{' '}
          para começar a montar a base de conhecimento.
        </Banner>
      )}

      <Suspense fallback={<Skeleton height={200} />}>
        {section === 'assistants' && <AssistantsPanel items={items} limit={limit} />}
        {section !== 'assistants' && assistant !== null && (
          <>
            {section === 'documents' && <DocumentsPanel assistantId={assistant.id} />}
            {section === 'responses' && <ResponsesPanel assistantId={assistant.id} />}
            {section === 'scenarios' && <ScenariosPanel assistantId={assistant.id} />}
            {section === 'tools' && <ToolsPanel assistantId={assistant.id} />}
          </>
        )}
      </Suspense>
    </div>
  );
}
