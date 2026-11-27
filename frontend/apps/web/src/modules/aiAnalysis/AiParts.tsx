import { Banner, Button, Icon, IconButton, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { type AiAnalysis, type AiKind, type CaseLawFlag, costText, credits, useAiCredits, useAiCreditsEnabled, useAiFeedback } from './api';

/** Aviso fixo de toda análise: foi gerada por IA, com a data e a hora e, com a cobrança por créditos, quanto usou. */
export function AiDisclaimer({ analysis }: { analysis: AiAnalysis }) {
  const when = analysis.finishedAt ? ` em ${dateTime(analysis.finishedAt)}` : '';
  const used = analysis.creditsCharged ? ` Usou ${credits(analysis.creditsCharged)}.` : '';
  return (
    <p className="m-0 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon name="sparkles" size="xs" gradient="ai" aria-hidden />
      <span>Gerado por IA{when}.{used}</span>
    </p>
  );
}

/**
 * Custo das tarefas e o saldo do escritório, perto do botão que pede a análise. Só com a cobrança por créditos ligada
 * (`features.aiCredits`); a análise reaproveitada (item sem mudança) não cobra de novo.
 */
export function AiCreditsHint({ kinds }: { kinds: AiKind[] }) {
  const enabled = useAiCreditsEnabled();
  const q = useAiCredits(enabled);
  const s = q.data;
  if (!enabled || !s?.active) return null;
  const costs = (s.costs ?? []).filter((c) => kinds.includes(c.kind));
  if (!costs.length) return null;
  const parts = costs.map((c) => (costs.length > 1 ? `${c.label}: ${costText(c)}` : `Usa ${costText(c)}`));
  return (
    <p className="m-0 text-xs text-muted-foreground">
      {parts.join(' · ')} · saldo de {credits(s.balance ?? 0)}
    </p>
  );
}

/**
 * A IA trabalhando, igual em todo o app: contorno em degradê da IA (`.ai-outline`), o ícone `sparkles` pulsando sobre um
 * halo, o texto em degradê com brilho que passa e três linhas que se preenchem (`.ai-thinking`, styles/shadcn.css).
 * `label` diz o que está sendo feito ("Lendo o documento com IA"). Parado com `prefers-reduced-motion`.
 */
export function AiPending({ label = 'Analisando com IA', bare = false }: { label?: string; bare?: boolean }) {
  // `bare`: dentro de um bloco que já tem a cor da IA (o da publicação), sem contorno, fundo nem espaçamento próprios.
  return (
    <div className={bare ? undefined : 'ai-outline ai-thinking rounded-lg p-4'} role="status" aria-live="polite" data-ai-pending>
      <div className="flex items-center gap-3">
        <span className="ai-thinking__orb" aria-hidden>
          <Icon name="sparkles" size="md" gradient="ai" />
        </span>
        <div className="min-w-0">
          <p className="m-0 text-sm font-semibold"><span className="ai-thinking__text">{label}…</span></p>
          <p className="m-0 text-xs text-muted-foreground">Costuma levar de alguns segundos a um minuto.</p>
        </div>
      </div>
      <div className="ai-thinking__lines mt-3" aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

/**
 * Pergunta antes de começar uma análise aberta por um botão de lista (leitura e revisão de documento): o que a IA vai
 * fazer, o custo em créditos (quando a cobrança está ligada) e os botões. Nada é enviado à IA antes de "Começar".
 */
export function AiConfirm({ title, intro, kinds, startLabel, starting, onStart, onCancel }: {
  title: string; intro: string; kinds: AiKind[]; startLabel: string; starting?: boolean; onStart: () => void; onCancel: () => void;
}) {
  return (
    <div className="ai-outline rounded-lg p-4" data-ai-confirm>
      <div className="flex items-start gap-3">
        <span className="ai-thinking__orb ai-thinking__orb--still" aria-hidden>
          <Icon name="sparkles" size="md" gradient="ai" />
        </span>
        <div className="stack-sm min-w-0">
          <p className="m-0 font-semibold">{title}</p>
          <p className="m-0 text-sm text-muted-foreground">{intro}</p>
          <p className="m-0 text-sm text-muted-foreground">Costuma levar de alguns segundos a um minuto, e você pode fechar o painel enquanto isso.</p>
          <AiCreditsHint kinds={kinds} />
          <div className="flex flex-wrap gap-2 pt-1">
            <Button icon={<Icon name="sparkles" />} loading={starting} onClick={onStart}>{startLabel}</Button>
            <Button variant="outline" disabled={starting} onClick={onCancel}>Cancelar</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AiFailed({ analysis, onRetry, retrying }: { analysis: AiAnalysis; onRetry?: () => void; retrying?: boolean }) {
  return (
    <Banner
      tone="danger"
      title="A análise não foi concluída"
      action={onRetry && <Button variant="outline" size="sm" loading={retrying} onClick={onRetry}>Tentar de novo</Button>}
    >
      {analysis.errorMessage ?? 'Tente de novo em instantes.'}
    </Banner>
  );
}

/** O item mudou depois da análise (andamento novo, texto editado): a pessoa decide se refaz. */
export function AiStale({ onRefresh, refreshing }: { onRefresh?: () => void; refreshing?: boolean }) {
  return (
    <Banner
      tone="warning"
      title="O item mudou depois desta análise"
      action={onRefresh && <Button variant="outline" size="sm" loading={refreshing} onClick={onRefresh}>Atualizar análise</Button>}
    />
  );
}

/** Cortes de tamanho avisados pelo servidor (andamentos demais, texto longo). */
export function AiNotes({ notes }: { notes: string[] | undefined }) {
  if (!notes?.length) return null;
  return (
    <Banner tone="info" title="Limites desta análise">
      {notes.map((n) => (
        <p key={n} className="m-0">{n}</p>
      ))}
    </Banner>
  );
}

export function AiList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="stack-sm">
      <strong className="text-sm">{title}</strong>
      <ul className="m-0 list-disc space-y-1 pl-5 text-sm">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** Avaliação de quem leu (útil ou não), para medir a qualidade antes de mudar modelo ou instruções. */
export function AiFeedback({ analysis, kind, subjectId }: { analysis: AiAnalysis; kind: AiKind; subjectId: string }) {
  const toast = useToast();
  const feedback = useAiFeedback(kind, subjectId);
  const set = (value: 'UP' | 'DOWN') =>
    feedback.mutate(
      { analysisId: analysis.id, value: analysis.feedback === value ? null : value },
      { onSuccess: (a) => a.feedback && toast.success('Obrigado pela avaliação.'), onError: (e) => toast.error(errorMessage(e)) },
    );
  return (
    <div className="flex items-center gap-0.5">
      <IconButton label="A análise foi útil" variant="ghost" size="icon-sm" className="hover:bg-ai-violet/10 hover:text-ai-violet aria-pressed:bg-ai-violet/15 aria-pressed:text-ai-violet" aria-pressed={analysis.feedback === 'UP'} disabled={feedback.isPending} onClick={() => set('UP')}>
        <Icon name="thumbs-up" />
      </IconButton>
      <IconButton label="A análise não ajudou" variant="ghost" size="icon-sm" className="hover:bg-ai-violet/10 hover:text-ai-violet aria-pressed:bg-ai-violet/15 aria-pressed:text-ai-violet" aria-pressed={analysis.feedback === 'DOWN'} disabled={feedback.isPending} onClick={() => set('DOWN')}>
        <Icon name="thumbs-down" />
      </IconButton>
    </div>
  );
}

/** A IA não roda neste item (segredo de justiça, cliente que pediu para não usar IA): o motivo no lugar do botão. */
export function AiBlocked({ reason }: { reason: string }) {
  return (
    <p className="m-0 flex items-start gap-1.5 text-sm text-muted-foreground">
      <Icon name="ban" size="xs" aria-hidden />
      <span>{reason}</span>
    </p>
  );
}

const FLAG_KIND: Record<CaseLawFlag['kind'], string> = {
  SUMULA_VINCULANTE: 'Súmula vinculante', SUMULA: 'Súmula', TEMA: 'Tema', DECISAO: 'Julgado', PROCESSO: 'Processo',
};

/** Citações de jurisprudência do texto, a conferir no inteiro teor (a busca abre o site oficial do tribunal). */
export function CaseLawFlags({ flags, title = 'Citações a conferir' }: { flags: CaseLawFlag[] | undefined; title?: string }) {
  if (!flags?.length) return null;
  return (
    <div className="stack-sm">
      <strong className="text-sm">{title}</strong>
      <ul className="m-0 list-none space-y-1 p-0 text-sm">
        {flags.map((f) => (
          <li key={f.text} className="flex flex-wrap items-center gap-x-2">
            <span>{f.text}</span>
            <span className="text-xs text-muted-foreground">{FLAG_KIND[f.kind]}{f.court ? ` · ${f.court}` : ''}</span>
            {f.searchUrl && (
              <a className="text-xs text-primary-text hover:underline" href={f.searchUrl} target="_blank" rel="noopener noreferrer">
                Pesquisar no tribunal
              </a>
            )}
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs text-muted-foreground">O formato certo não garante que o julgado exista ou diga o que o texto afirma: confira cada um no inteiro teor.</p>
    </div>
  );
}
