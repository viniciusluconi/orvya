import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Dropdown, IconButton, Icon, Skeleton, Tabs } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { CaptainMark } from '@/modules/captain/icons';
import { ASSISTANTS_KEY, knowledgeApi } from './api';

const AssistantsPanel = lazy(() => import('./AssistantsPanel'));
const DocumentsPanel = lazy(() => import('./DocumentsPanel'));
const ResponsesPanel = lazy(() => import('./ResponsesPanel'));
const ScenariosPanel = lazy(() => import('./ScenariosPanel'));
const ToolsPanel = lazy(() => import('./ToolsPanel'));
const PlaygroundPanel = lazy(() => import('./PlaygroundPanel'));

const SECTIONS = [
  { key: 'assistants', label: 'Assistentes' },
  { key: 'documents', label: 'Documentos' },
  { key: 'responses', label: 'Perguntas' },
  { key: 'scenarios', label: 'Cenários' },
  { key: 'tools', label: 'Ferramentas' },
  { key: 'playground', label: 'Playground' },
] as const;

type Section = (typeof SECTIONS)[number]['key'];

/**
 * Configurações › Captain › Base de conhecimento: os assistentes do escritório e tudo o que eles sabem — documentos,
 * perguntas revisadas, cenários, ferramentas — mais o Playground para experimentar antes de a equipe usar.
 */
export default function KnowledgePage() {
  const [section, setSection] = useState<Section>('assistants');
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
  const counts = {
    documents: assistant?.documents ?? 0,
    responses: assistant?.pendingResponses ?? 0,
  };

  const sectionLabel = SECTIONS.find((item) => item.key === section)?.label ?? '';

  return (
    <div className="flex flex-col gap-5">
      {/* O cabeçalho do Chatwoot: o assistente em que se está trabalhando, com a seta para trocar, um traço e o nome da
          seção (`components-next/captain/PageLayout.vue`). */}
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
          <span aria-hidden className="h-4 w-0.5 rounded-full bg-border" />
          <span className="text-xl font-medium text-muted-foreground">{sectionLabel}</span>
        </div>
      )}

      <Tabs
        value={section}
        onChange={setSection}
        ariaLabel="Base de conhecimento do Captain"
        items={SECTIONS.map((item) => ({
          ...item,
          count:
            item.key === 'assistants'
              ? items.length
              : item.key === 'documents'
                ? counts.documents
                : item.key === 'responses'
                  ? counts.responses
                  : undefined,
        }))}
      />

      {section !== 'assistants' && assistant === null && (
        <Banner tone="info">
          Crie um assistente em «Assistentes» para começar a montar a base de conhecimento.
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
            {section === 'playground' && <PlaygroundPanel assistantId={assistant.id} />}
          </>
        )}
      </Suspense>
    </div>
  );
}
