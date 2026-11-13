import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Modal, Tooltip, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { integrationPath } from '../../paths';
import { REVIEW_KIND_TEXT, type ReviewCatalog, type ReviewRow, type ReviewTarget } from './reviewTypes';

/** Por que o botão de revisão está desligado para este alvo (ou `null` se pode revisar). */
export function reviewBlockReason(catalog: ReviewCatalog | undefined, target: ReviewTarget) {
  if (!catalog) return 'Carregando…';
  if (catalog.blockers.length) return 'Indisponível: há pré-requisito pendente (veja o aviso acima).';
  if (catalog.running) return catalog.running.key === target.key ? 'Revisão em andamento' : 'Outra revisão em andamento';
  const at = target.lastReview?.availableAt;
  if (at && new Date(at) > new Date()) return `Disponível a partir de ${dateTime(at)}`;
  return null;
}

/** Botão "Revisar" com a confirmação do que a IA fará (e não fará). */
export function StartReviewButton({ target, catalog, onStarted, size = 'sm' }: { target: ReviewTarget; catalog?: ReviewCatalog; onStarted: (id: string) => void; size?: 'sm' | 'lg' }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const start = useMutation({
    mutationFn: () => api.post<ReviewRow>('/superadmin/reviews', { key: target.key }),
    onMutate: () => toast.loading('Colocando a revisão na fila…'),
    onSuccess: (r, _v, id) => { toast.success('Revisão na fila. Acompanhe o andamento no relatório.', { id }); setConfirming(false); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); onStarted(r.id); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!perms.canWrite || !perms.canOperations) return null;
  const reason = reviewBlockReason(catalog, target);
  const text = REVIEW_KIND_TEXT[target.kind] ?? REVIEW_KIND_TEXT.module;
  return (
    <>
      <Tooltip content={reason ?? undefined}>
        <span className="inline-flex"><Button size={size} variant="outline" disabled={!!reason} onClick={() => setConfirming(true)}>Revisar</Button></span>
      </Tooltip>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Revisar ${text.title} · ${target.name}`}
        footer={<><Button variant="ghost" onClick={() => setConfirming(false)}>Cancelar</Button><Button loading={start.isPending} onClick={() => start.mutate()}>Iniciar revisão</Button></>}
      >
        <div className="space-y-3 text-sm">
          <p className="m-0">A IA ({catalog?.settings.modelLabel ?? 'modelo configurado'}, esforço {catalog?.settings.effort ?? '—'}) lê o código {text.of} no repositório local ({target.scope}), corrige o que encontrar, roda as verificações e registra a integridade em <code>{target.docPath}</code>.</p>
          {target.kind === 'design' && <p className="m-0">A revisão abrange o aplicativo, o Super Admin e as telas públicas: junta componentes duplicados em um só (em packages/ui), migra todos os usos e padroniza tokens, componentes, UI e UX pela identidade visual, sem mudar regras de negócio nem o backend.</p>}
          <p className="m-0">Nada é commitado, enviado ao GitHub ou publicado. Os originais dos arquivos alterados ficam guardados e o relatório mostra as diferenças. Sem terminal livre: a IA só usa as ferramentas da revisão, fora de segredos, dependências e infraestrutura.</p>
          <p className="m-0">Uma revisão por vez; depois de concluída, {text.noun} só pode ser {text.reviewed} de novo após o intervalo mínimo. A revisão usa a conta configurada em Integrações › Anthropic e consome créditos ou o limite da assinatura.</p>
        </div>
      </Modal>
    </>
  );
}

/** Pré-requisitos que faltam para revisar (Anthropic, executor, verificações), com o caminho para resolver. */
export function ReviewBlockers({ catalog }: { catalog?: ReviewCatalog }) {
  if (!catalog || catalog.blockers.length === 0) return null;
  return (
    <div className="mb-4">
      <Banner tone="warning" title="Revisão por IA indisponível">
        <ul className="m-0 list-disc pl-5">{catalog.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="mt-2 mb-0">Configure em <Link to={integrationPath('anthropic')}>Integrações › Anthropic</Link>.</p>
      </Banner>
    </div>
  );
}
