import { useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  FormModal,
  FormStack,
  Switch,
  Textarea,
  TextInput,
} from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import { ASSISTANTS_KEY, knowledgeApi, type Assistant } from './api';
import { CardList, CardMeta, KnowledgeCard } from './cards';
import { useSave } from './useKnowledge';

/** Uma linha por instrução, uma por linha do campo: a pessoa escreve a lista, não um JSON. */
const toLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

interface Draft {
  id: string | null;
  name: string;
  description: string;
  instructions: string;
  responseGuidelines: string;
  guardrails: string;
}

const EMPTY: Draft = {
  id: null,
  name: '',
  description: '',
  instructions: '',
  responseGuidelines: '',
  guardrails: '',
};

const draftOf = (a: Assistant): Draft => ({
  id: a.id,
  name: a.name,
  description: a.description ?? '',
  instructions: a.instructions ?? '',
  responseGuidelines: a.responseGuidelines.join('\n'),
  guardrails: a.guardrails.join('\n'),
});

/**
 * Assistentes do escritório: quem o Assistente é, como ele responde e o que ele não faz. No chat, só o assistente padrão
 * responde (OfficeCopilot::officeAssistant).
 */
export default function AssistantsPanel({ items, limit }: { items: Assistant[]; limit: number }) {
  const { save, saving } = useSave();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Assistant | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const submit = async () => {
    if (!draft) return;
    const body = {
      name: draft.name,
      description: draft.description,
      instructions: draft.instructions,
      responseGuidelines: toLines(draft.responseGuidelines),
      guardrails: toLines(draft.guardrails),
    };
    const ok = await save(
      () => (draft.id ? knowledgeApi.updateAssistant(draft.id, body) : knowledgeApi.createAssistant(body)),
      draft.id ? 'Assistente salvo.' : 'Assistente criado.',
      [ASSISTANTS_KEY],
    );
    if (ok) setDraft(null);
  };

  return (
    <>
      {/* Sem moldura nem título: o menu lateral e o cabeçalho da página já dizem onde se está. */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-muted-foreground">
            {items.length} de {limit}
            {items.length > 1 && '. Nas conversas, quem responde é o assistente padrão.'}
          </span>
          <Button disabled={items.length >= limit} onClick={() => setDraft({ ...EMPTY })}>
            Novo assistente
          </Button>
        </div>
        {items.length >= limit && (
          <p className="m-0 text-sm text-muted-foreground">
            {limit === 1
              ? 'O plano permite 1 assistente.'
              : `O plano permite ${limit} assistentes. Para criar outro, exclua um.`}
          </p>
        )}
        <CardList
          label="Assistentes do escritório"
          empty={<EmptyState compact illustration="team" title="Nenhum assistente ainda" />}
        >
          {items.map((a) => (
            <KnowledgeCard
              key={a.id}
              title={
                <span className="flex items-center gap-2">
                  <CaptainMark size={16} />
                  {a.name}
                  {a.isDefault && <Badge tone="info">Padrão</Badge>}
                  {!a.enabled && <Badge tone="neutral">Desligado</Badge>}
                </span>
              }
              onOpen={() => setDraft(draftOf(a))}
              menuLabel={`Ações de ${a.name}`}
              menu={[
                {
                  label: 'Tornar padrão',
                  hidden: a.isDefault,
                  disabled: !a.enabled,
                  onClick: () =>
                    void save(
                      () => knowledgeApi.setDefaultAssistant(a.id),
                      `«${a.name}» é o assistente padrão.`,
                      [ASSISTANTS_KEY],
                    ),
                },
                { label: 'Editar', onClick: () => setDraft(draftOf(a)) },
                {
                  label: 'Excluir',
                  danger: true,
                  hidden: a.isDefault,
                  onClick: () => setRemoving(a),
                },
              ]}
              body={
                a.description ? (
                  <span className="text-sm text-muted-foreground">{a.description}</span>
                ) : undefined
              }
              meta={
                <>
                  <CardMeta icon="file-alt">
                    {a.documents === 1 ? '1 documento' : `${a.documents} documentos`}
                  </CardMeta>
                  <CardMeta icon="question-circle">
                    {a.approvedResponses === 1
                      ? '1 pergunta no ar'
                      : `${a.approvedResponses} perguntas no ar`}
                    {a.pendingResponses > 0 ? ` · ${a.pendingResponses} a revisar` : ''}
                  </CardMeta>
                  <Switch
                    checked={a.enabled}
                    onChange={(v) =>
                      void save(
                        () => knowledgeApi.updateAssistant(a.id, { enabled: v }),
                        v ? 'Assistente ligado.' : 'Assistente desligado.',
                        [ASSISTANTS_KEY],
                      )
                    }
                    label={a.enabled ? 'Ligado' : 'Desligado'}
                  />
                </>
              }
            />
          ))}
        </CardList>
      </div>

      <FormModal
        open={draft !== null}
        placement="drawer"
        onClose={() => setDraft(null)}
        title={draft?.id ? 'Editar assistente' : 'Novo assistente'}
        description="Quem o Assistente é para a sua equipe e para quem pergunta a ele."
        confirmLabel={draft?.id ? 'Salvar' : 'Criar assistente'}
        loading={saving}
        disabled={(draft?.name.trim().length ?? 0) < 2}
        onConfirm={() => void submit()}
      >
        <FormStack>
          <Field label="Nome" htmlFor="assistant-name">
            <TextInput
              id="assistant-name"
              value={draft?.name ?? ''}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="Atendimento do escritório"
            />
          </Field>
          <Field
            label="Para que serve"
            htmlFor="assistant-description"
            hint="Aparece só aqui, para a equipe."
          >
            <TextInput
              id="assistant-description"
              value={draft?.description ?? ''}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
          <Field
            label="Como responder"
            htmlFor="assistant-instructions"
            hint="O jeito de falar e o que priorizar. Escreva como explicaria a alguém que começou hoje."
          >
            <Textarea
              id="assistant-instructions"
              rows={5}
              value={draft?.instructions ?? ''}
              onChange={(e) => set({ instructions: e.target.value })}
              placeholder="Responda em português, de forma direta e cordial. Sempre cite o número do processo quando houver."
            />
          </Field>
          <Field label="Regras de resposta" htmlFor="assistant-guidelines" hint="Uma por linha.">
            <Textarea
              id="assistant-guidelines"
              rows={4}
              value={draft?.responseGuidelines ?? ''}
              onChange={(e) => set({ responseGuidelines: e.target.value })}
              placeholder={'Use no máximo três parágrafos.\nTermine oferecendo ajuda.'}
            />
          </Field>
          <Field
            label="O que não fazer"
            htmlFor="assistant-guardrails"
            hint="Uma por linha. O Assistente recusa esses assuntos e orienta procurar a equipe."
          >
            <Textarea
              id="assistant-guardrails"
              rows={4}
              value={draft?.guardrails ?? ''}
              onChange={(e) => set({ guardrails: e.target.value })}
              placeholder={
                'Não dar opinião sobre o resultado de um processo.\nNão falar de valores de honorários.'
              }
            />
          </Field>
        </FormStack>
      </FormModal>

      <FormModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Excluir assistente"
        description={
          removing
            ? `«${removing.name}» sai do ar com os documentos e as perguntas da base dele. Não tem como desfazer.`
            : ''
        }
        confirmLabel="Excluir"
        danger
        loading={saving}
        onConfirm={() => {
          if (!removing) return;
          void save(() => knowledgeApi.removeAssistant(removing.id), 'Assistente excluído.', [
            ASSISTANTS_KEY,
          ]).then((ok) => {
            if (ok) setRemoving(null);
          });
        }}
      />
    </>
  );
}
