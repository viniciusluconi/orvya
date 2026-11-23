import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, Modal, RadioGroup, Select, Tooltip, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { integrationPath } from '../../paths';
import { REVIEW_KIND_TEXT, type ReviewCatalog, type ReviewProvider, type ReviewProviderId, type ReviewRow, type ReviewTarget } from './reviewTypes';

/** Por que o botão de revisão está desligado para este alvo (ou `null` se pode revisar). */
export function reviewBlockReason(catalog: ReviewCatalog | undefined, target: ReviewTarget) {
  if (!catalog) return 'Carregando…';
  if (catalog.blockers.length) return 'Indisponível: há pré-requisito pendente (veja o aviso acima).';
  if (catalog.running) return catalog.running.key === target.key ? 'Revisão em andamento' : 'Outra revisão em andamento';
  const at = target.lastReview?.availableAt;
  if (at && new Date(at) > new Date()) return `Disponível a partir de ${dateTime(at)}`;
  return null;
}

/** Força que vale para o modelo: a atual, se ele aceitar; senão a alta (a recomendada) ou a mais forte que ele aceita. */
export function effortFor(model: ReviewProvider['models'][number] | undefined, current: string) {
  if (!model) return current;
  if (model.efforts.includes(current)) return current;
  return model.efforts.includes('high') ? 'high' : model.efforts[model.efforts.length - 1] ?? current;
}

const INTEGRATION_LABEL: Record<ReviewProvider['integration'], string> = { openai: 'Integrações › OpenAI', anthropic: 'Integrações › Anthropic' };

/**
 * Botão "Revisar": abre o modal com a escolha da IA (ChatGPT, Codex CLI, Anthropic ou Claude Code), do modelo e da
 * força do raciocínio, e a confirmação do que a revisão fará (e não fará). A IA que não está pronta aparece desligada,
 * com o que falta e o caminho para resolver.
 */
export function StartReviewButton({ target, catalog, onStarted, size = 'sm' }: { target: ReviewTarget; catalog?: ReviewCatalog; onStarted: (id: string) => void; size?: 'sm' | 'lg' }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [provider, setProvider] = useState<ReviewProviderId | null>(null);
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const providers = catalog?.providers ?? [];
  const chosen = providers.find((p) => p.id === provider);
  const chosenModel = chosen?.models.find((m) => m.id === model);
  const effortLabel = (id: string) => catalog?.efforts?.find((e) => e.id === id)?.label ?? id;
  const choose = (p: ReviewProvider | undefined) => {
    setProvider(p?.id ?? null);
    setModel(p?.defaultModel ?? '');
    setEffort(p?.defaultEffort ?? '');
    setErrors({});
  };
  const open = () => {
    choose(providers.find((p) => p.id === catalog?.defaultProvider && p.available) ?? providers.find((p) => p.available));
    setConfirming(true);
  };
  const start = useMutation({
    mutationFn: () => api.post<ReviewRow>('/superadmin/reviews', providers.length ? { key: target.key, provider, model, effort } : { key: target.key }),
    onMutate: () => toast.loading('Colocando a revisão na fila…'),
    onSuccess: (r, _v, id) => { toast.success('Revisão na fila. Acompanhe o andamento no relatório.', { id }); setConfirming(false); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); onStarted(r.id); },
    onError: (e, _v, id) => { if (e instanceof ApiError) setErrors(e.fieldErrors); toast.error(errorMessage(e), { id }); },
  });
  if (!perms.canWrite || !perms.canOperations) return null;
  const reason = reviewBlockReason(catalog, target);
  const text = REVIEW_KIND_TEXT[target.kind] ?? REVIEW_KIND_TEXT.module;
  const unavailable = providers.filter((p) => !p.available);
  const ready = !providers.length || (!!chosen?.available && !!chosenModel && chosenModel.efforts.includes(effort));
  return (
    <>
      <Tooltip content={reason ?? undefined}>
        <span className="inline-flex"><Button size={size} variant="outline" disabled={!!reason} onClick={open}>Revisar</Button></span>
      </Tooltip>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Revisar ${text.title} · ${target.name}`}
        footer={<><Button variant="outline" onClick={() => setConfirming(false)}>Cancelar</Button><Button loading={start.isPending} disabled={!ready} onClick={() => start.mutate()}>Iniciar revisão</Button></>}
      >
        <div className="space-y-4 text-sm">
          {providers.length > 0 && (
            <div className="space-y-4">
              <Field label="Integração de IA" required error={errors.provider}>
                <RadioGroup<ReviewProviderId>
                  vertical
                  value={provider}
                  onChange={(id) => choose(providers.find((p) => p.id === id))}
                  options={providers.map((p) => ({ value: p.id, label: `${p.label} — ${p.description}`, disabled: !p.available }))}
                />
              </Field>
              {unavailable.length > 0 && (
                <ul className="m-0 list-none space-y-1 p-0 text-xs text-muted-foreground" aria-label="IAs indisponíveis">
                  {unavailable.map((p) => (
                    <li key={p.id}><span className="font-semibold text-foreground">{p.label}:</span> {p.reason} <Link to={integrationPath(p.integration)}>{INTEGRATION_LABEL[p.integration]}</Link></li>
                  ))}
                </ul>
              )}
              {chosen ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Modelo" required error={errors.model}>
                    <Select aria-label="Modelo" value={model} onChange={(e) => { const next = e.target.value; setModel(next); setEffort((current) => effortFor(chosen.models.find((m) => m.id === next), current)); }} options={chosen.models.map((m) => ({ value: m.id, label: m.label }))} />
                  </Field>
                  <Field label="Força do raciocínio" required error={errors.effort} hint="Alta é a recomendada. Acima dela a revisão fica mais lenta e consome mais créditos ou limite da assinatura.">
                    <Select aria-label="Força do raciocínio" value={effort} onChange={(e) => setEffort(e.target.value)} options={(chosenModel?.efforts ?? []).map((id) => ({ value: id, label: effortLabel(id) }))} />
                  </Field>
                </div>
              ) : (
                <Banner tone="warning" title="Nenhuma IA pronta">Configure a chave de API ou a assinatura em {INTEGRATION_LABEL.openai} ou {INTEGRATION_LABEL.anthropic}.</Banner>
              )}
            </div>
          )}
          <p className="m-0">A IA lê o código {text.of} no repositório local ({target.scope}), corrige o que encontrar, roda as verificações e registra a integridade em <code>{target.docPath}</code>.</p>
          {target.kind === 'design' && <p className="m-0">A revisão abrange o aplicativo, o Super Admin e as telas públicas: junta componentes duplicados em um só (em packages/ui), migra todos os usos e padroniza tokens, componentes, UI e UX pela identidade visual, sem mudar regras de negócio nem o backend.</p>}
          <p className="m-0">Nada é commitado, enviado ao GitHub ou publicado. Os originais dos arquivos alterados ficam guardados e o relatório mostra as diferenças. Sem terminal livre: a IA só usa as ferramentas da revisão, fora de segredos, dependências e infraestrutura.</p>
          <p className="m-0">Uma revisão por vez; depois de concluída, {text.noun} só pode ser {text.reviewed} de novo após o intervalo mínimo. A revisão usa a conexão escolhida acima e consome créditos da API ou o limite da assinatura.</p>
        </div>
      </Modal>
    </>
  );
}

/** Pré-requisitos que faltam para revisar (IA, executor, verificações), com o caminho para resolver. */
export function ReviewBlockers({ catalog }: { catalog?: ReviewCatalog }) {
  if (!catalog || catalog.blockers.length === 0) return null;
  return (
    <div className="mb-4">
      <Banner tone="warning" title="Revisão por IA indisponível">
        <ul className="m-0 list-disc pl-5">{catalog.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="mt-2 mb-0">Configure em <Link to={integrationPath('openai')}>{INTEGRATION_LABEL.openai}</Link> ou <Link to={integrationPath('anthropic')}>{INTEGRATION_LABEL.anthropic}</Link>.</p>
      </Banner>
    </div>
  );
}
