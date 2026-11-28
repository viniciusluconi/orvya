import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { type AiKind, costText, useAiCredits, useAiCreditsEnabled } from './api';

/**
 * Ferramenta de IA como um bloco próprio, fora de cartões (desde 28/11/2026): botão na largura da coluna, mais alto que
 * os demais (64 px), com borda violeta e o símbolo da IA, o nome alinhado à esquerda e, abaixo dele, os créditos que a
 * tarefa vai gastar (só com a cobrança por créditos ligada). É um `<button>` sem `data-slot`, fora das regras globais
 * dos botões com texto.
 */
export function AiToolButton({ kind, label, onClick, disabled }: { kind: AiKind; label: string; onClick: () => void; disabled?: boolean }) {
  const enabled = useAiCreditsEnabled();
  const summary = useAiCredits(enabled).data;
  const cost = enabled && summary?.active ? summary.costs?.find((c) => c.kind === kind) : undefined;
  return (
    <button
      type="button"
      data-ai-tool=""
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg border border-ai-violet/50 bg-card px-4 py-3 text-left text-ai-violet outline-none transition-colors',
        'hover:bg-ai-violet/10 focus-visible:ring-2 focus-visible:ring-ai-violet/40 disabled:cursor-not-allowed disabled:opacity-50',
      )}
    >
      <Icon name="sparkles" size="md" gradient="ai" aria-hidden />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        {cost && <span className="text-xs text-muted-foreground">{costText(cost)}</span>}
      </span>
    </button>
  );
}

/** Redação e pesquisa com IA: "Gerar minuta" e "Pesquisar jurisprudência", um bloco abaixo do outro. */
export function AiDraftingButtons({ onDraft, onCaseLaw, disabled }: { onDraft: () => void; onCaseLaw: () => void; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Redação e pesquisa com IA">
      <AiToolButton kind="DRAFT" label="Gerar minuta" onClick={onDraft} disabled={disabled} />
      <AiToolButton kind="CASE_LAW" label="Pesquisar jurisprudência" onClick={onCaseLaw} disabled={disabled} />
    </div>
  );
}
