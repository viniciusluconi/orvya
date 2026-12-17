import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Card,
  EmptyState,
  Field,
  FormModal,
  FormStack,
  Skeleton,
  Switch,
  Textarea,
  TextInput,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { CardList, KnowledgeCard } from './cards';
import { knowledgeApi, scenariosKey, type Scenario } from './api';
import { useSave } from './useKnowledge';

interface Draft {
  id: string | null;
  title: string;
  description: string;
  instruction: string;
}

const EMPTY: Draft = { id: null, title: '', description: '', instruction: '' };

const draftOf = (s: Scenario): Draft => ({
  id: s.id,
  title: s.title,
  description: s.description ?? '',
  instruction: s.instruction,
});

/**
 * Cenários: situações que se repetem e o que o Assistente deve fazer em cada uma. Diferente de uma pergunta da base, que
 * é uma resposta pronta, um cenário é uma orientação — o Assistente reconhece a situação e segue o passo a passo.
 */
export default function ScenariosPanel({ assistantId }: { assistantId: string }) {
  const { save, saving } = useSave();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Scenario | null>(null);
  const q = useQuery({
    queryKey: scenariosKey(assistantId),
    queryFn: ({ signal }) => knowledgeApi.scenarios(assistantId, signal),
  });

  const keys = [scenariosKey(assistantId)];
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const submit = async () => {
    if (!draft) return;
    const body = {
      title: draft.title,
      description: draft.description,
      instruction: draft.instruction,
    };
    const ok = await save(
      () =>
        draft.id
          ? knowledgeApi.updateScenario(draft.id, body)
          : knowledgeApi.createScenario(assistantId, body),
      draft.id ? 'Cenário salvo.' : 'Cenário criado.',
      keys,
    );
    if (ok) setDraft(null);
  };

  if (q.isLoading) return <Skeleton height={160} />;
  if (q.isError || !q.data)
    return (
      <ErrorCard
        title="Não foi possível carregar os cenários."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  return (
    <>
      <Card
        flush
        title="Cenários"
        meta="O que fazer em cada situação que se repete"
        action={<Button onClick={() => setDraft({ ...EMPTY })}>Novo cenário</Button>}
      >
        <div className="px-4 pb-4">
          <CardList
            label="Cenários do assistente"
            empty={
              <EmptyState
                compact
                illustration="workflow"
                title="Nenhum cenário ainda"
                description="Por exemplo: alguém pergunta por um processo que não é cliente do escritório, ou pede um documento assinado."
              />
            }
          >
            {q.data.items.map((item) => (
              <KnowledgeCard
                key={item.id}
                title={item.title}
                onOpen={() => setDraft(draftOf(item))}
                menuLabel={`Ações de ${item.title}`}
                menu={[
                  { label: 'Editar', onClick: () => setDraft(draftOf(item)) },
                  { label: 'Excluir', danger: true, onClick: () => setRemoving(item) },
                ]}
                body={
                  <>
                    {item.description && (
                      <span className="text-sm text-muted-foreground">{item.description}</span>
                    )}
                    <span className="line-clamp-3 text-sm">{item.instruction}</span>
                  </>
                }
                meta={
                  <Switch
                    checked={item.enabled}
                    onChange={(v) =>
                      void save(
                        () => knowledgeApi.updateScenario(item.id, { enabled: v }),
                        v ? 'Cenário ligado.' : 'Cenário desligado.',
                        keys,
                      )
                    }
                    label={item.enabled ? 'Ligado' : 'Desligado'}
                  />
                }
              />
            ))}
          </CardList>
        </div>
      </Card>

      <FormModal
        open={draft !== null}
        placement="drawer"
        onClose={() => setDraft(null)}
        title={draft?.id ? 'Editar cenário' : 'Novo cenário'}
        description="Quando esta situação aparecer, o Assistente segue a orientação que você escrever."
        confirmLabel={draft?.id ? 'Salvar' : 'Criar cenário'}
        loading={saving}
        disabled={(draft?.title.trim().length ?? 0) < 3 || (draft?.instruction.trim().length ?? 0) < 10}
        onConfirm={() => void submit()}
      >
        <FormStack>
          <Field label="Nome do cenário" htmlFor="scenario-title">
            <TextInput
              id="scenario-title"
              value={draft?.title ?? ''}
              onChange={(e) => set({ title: e.target.value })}
              placeholder="Pessoa que não é cliente pede informação de processo"
            />
          </Field>
          <Field
            label="Quando acontece"
            htmlFor="scenario-description"
            hint="Como reconhecer a situação. Aparece só aqui, para a equipe."
          >
            <TextInput
              id="scenario-description"
              value={draft?.description ?? ''}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
          <Field
            label="O que o Assistente deve fazer"
            htmlFor="scenario-instruction"
            hint="Escreva o passo a passo, como orientaria alguém da equipe."
          >
            <Textarea
              id="scenario-instruction"
              rows={7}
              value={draft?.instruction ?? ''}
              onChange={(e) => set({ instruction: e.target.value })}
              placeholder="Explique que informações de processo são passadas só a quem é parte, peça o nome completo e o CPF e ofereça transferir para a equipe."
            />
          </Field>
        </FormStack>
      </FormModal>

      <FormModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Excluir cenário"
        description={removing ? `«${removing.title}» deixa de orientar o Assistente.` : ''}
        confirmLabel="Excluir"
        danger
        loading={saving}
        onConfirm={() => {
          if (!removing) return;
          void save(() => knowledgeApi.removeScenario(removing.id), 'Cenário excluído.', keys).then((ok) => {
            if (ok) setRemoving(null);
          });
        }}
      />
    </>
  );
}
