import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button, Icon, Logo, Spinner } from '@orvya/ui';
import { Check, ChevronRight } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { api } from '@/lib/api';
import { siteUrl } from '@/lib/siteLinks';
import type { AccessShowcaseKind } from './AccessShowcase';
import './access.css';

/**
 * Página de acesso no modelo do login do Cloudflare (17/12/2026, pedido do dono): fundo cinza bem claro, a marca pequena
 * no topo à esquerda e, à direita, o atalho para criar a conta ou entrar (`headerEnd`, com `AccessHeaderLink`); uma
 * coluna estreita centralizada sem cartão e um rodapé discreto com os links legais. O painel do produto à direita
 * (`showcase`) saiu do layout; a propriedade fica aceita para não mexer nas telas.
 * `aside` é a frase logo abaixo do formulário ("Ainda não usa o Orvya? Teste grátis"). `brand` diz para onde a marca
 * leva: o login (telas públicas), o app (configuração inicial) ou lugar nenhum; sem ele, o site.
 */
export function AccessPage({
  children,
  aside,
  size = 'base',
  brand = 'site',
  headerEnd,
  showcase,
}: {
  children: ReactNode;
  aside?: ReactNode;
  size?: 'base' | 'wide' | 'xwide';
  brand?: AccessBrandTarget;
  /** Ação no canto direito do topo (o "Pular" da configuração inicial). */
  headerEnd?: ReactNode;
  /** Painel do produto à direita, no computador (login e senha, ou cadastro). */
  showcase?: AccessShowcaseKind;
}) {
  return (
    <div className="access-page" data-variant={showcase ?? undefined}>
      <div className="access-shell">
        <a className="skip-link" href="#conteudo">
          Pular para o conteúdo
        </a>
        <AccessHeader brand={brand} end={headerEnd} />
        <main id="conteudo" tabIndex={-1} className="access-main">
          <div className="access-column" data-size={size}>
            {children}
            {aside && <p className="access-aside">{aside}</p>}
          </div>
        </main>
        <AccessFooter />
      </div>
    </div>
  );
}

type AccessBrandTarget = 'site' | 'login' | 'app' | 'static';

/** Topo das telas de acesso: a marca à esquerda e, quando houver, uma ação à direita. */
export function AccessHeader({ brand, end }: { brand: AccessBrandTarget; end?: ReactNode }) {
  return (
    <header className="access-header">
      <AccessBrand to={brand} />
      {end && <div className="access-header-end">{end}</div>}
    </header>
  );
}

/** Atalho no canto direito do topo ("Criar conta" no login, "Entrar" no cadastro), em botão de contorno fino. */
export function AccessHeaderLink({ to, children, onClick }: { to: string; children: ReactNode; onClick?: () => void }) {
  return (
    <Link className="access-header-link" to={to} onClick={onClick}>
      {children}
    </Link>
  );
}

/** Marca no topo: leva ao site, ao login, ao app ou não leva a lugar nenhum. */
export function AccessBrand({ to }: { to: AccessBrandTarget }) {
  const logo = <Logo width={88} />;
  if (to === 'static') return <span className="access-brand">{logo}</span>;
  if (to === 'site')
    return (
      <a className="access-brand" href={siteUrl('/')} aria-label="Orvya, ir para o site">
        {logo}
      </a>
    );
  return (
    <Link
      className="access-brand"
      to={to === 'login' ? '/login' : '/app/workspace'}
      aria-label={to === 'login' ? 'Orvya, ir para o login' : 'Orvya, ir para o Início'}
    >
      {logo}
    </Link>
  );
}

/** Rodapé discreto: a situação dos tribunais, os documentos legais e a ajuda, em outra aba. */
export function AccessFooter() {
  return (
    <footer className="access-footer">
      <span className="access-footer-start">
        <span>© {new Date().getFullYear()} Orvya Digital Ltda - Todos os direitos reservados.</span>
        <AccessStatus />
      </span>
      <nav aria-label="Links do Orvya">
        <a href={siteUrl('/termos')} target="_blank" rel="noreferrer">
          Termos de Uso
        </a>
        <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">
          Privacidade
        </a>
        <a href={siteUrl('/ajuda')} target="_blank" rel="noreferrer">
          Ajuda
        </a>
      </nav>
    </footer>
  );
}

type PublicState = 'OPERATIONAL' | 'UNSTABLE' | 'DOWN';
type PublicStatus = { overall: PublicState; groups: { items: { name: string; state: PublicState }[] }[] };
type PublicSources = { groups: { courts: { acronym: string; source: 'DIRECT' | 'JUSBR' }[] }[] };

/**
 * Todos os tribunais têm por onde ser consultados? Um tribunal fora do ar na consulta direta continua coberto pela
 * reserva do JUS.BR (o motor cai nela quando a consulta ao tribunal falha), então só conta como problema quando o
 * JUS.BR também está fora, isto é, quando nenhum tribunal lido só pelo JUS.BR responde. Instabilidade não tira a
 * cobertura. Sem a lista das fontes, vale o estado geral.
 */
export function allCourtsCovered(status: PublicStatus, sources?: PublicSources): boolean {
  if (status.overall !== 'DOWN') return true;
  if (!Array.isArray(sources?.groups) || !Array.isArray(status.groups)) return false;
  const source = new Map(
    sources!.groups.flatMap((group) => group.courts.map((court) => [court.acronym, court.source] as const)),
  );
  const items = status.groups.flatMap((group) => group.items);
  const viaJusbr = items.filter((item) => source.get(item.name) === 'JUSBR');
  const jusbrUp = viaJusbr.some((item) => item.state !== 'DOWN');
  return items.every((item) => item.state !== 'DOWN' || (jusbrUp && source.get(item.name) !== 'JUSBR'));
}

/**
 * Situação dos tribunais no rodapé (a mesma fonte de status.orvya.net), de forma genérica: verde, "Todos os tribunais
 * funcionando", enquanto todos estiverem cobertos, ainda que pela reserva do JUS.BR; âmbar só quando algum ficou sem
 * nenhum caminho. Sem resposta, não aparece.
 */
function AccessStatus() {
  const status = useQuery({
    queryKey: ['public', 'status'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PublicStatus>('/public/status', undefined, { signal }),
    retry: false,
    staleTime: 60_000,
  });
  const overallDown = status.data?.overall === 'DOWN';
  const sources = useQuery({
    queryKey: ['public', 'coverage'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PublicSources>('/public/coverage', undefined, { signal }),
    enabled: overallDown,
    retry: false,
    staleTime: 10 * 60_000,
  });
  if (!status.data || (overallDown && sources.isPending)) return null;
  const ok = allCourtsCovered(status.data, sources.data);
  return (
    <span className="access-status" data-ok={ok || undefined}>
      <span className="access-status-dot" aria-hidden />
      {ok ? 'Todos os tribunais funcionando' : 'Instabilidade em alguns tribunais'}
    </span>
  );
}

/** Linha de confiança abaixo do formulário: a conexão e o cuidado com os dados, como o login da Stripe. */
export function AccessTrust() {
  return (
    <p className="access-trust">
      <Icon name="lock" aria-hidden />
      Conexão criptografada · Dados conforme a LGPD
    </p>
  );
}

/**
 * Bloco do formulário. `progress` põe o andamento das etapas no topo (cadastro e recuperação da senha): "Etapa 2 de 4"
 * e um traço fino por etapa, lido pelos leitores de tela como "Etapa 2 de 4 (50%)".
 */
export function AccessCard({
  children,
  progress,
  className,
  labelledBy,
}: {
  children: ReactNode;
  progress?: { step: number; total: number; label?: string };
  className?: string;
  labelledBy?: string;
}) {
  return (
    <section className={cn('access-card', className)} aria-labelledby={labelledBy}>
      {progress && <AccessProgress {...progress} />}
      {children}
    </section>
  );
}

/** Andamento em traços finos, um por etapa: as feitas e a atual em azul, as próximas em cinza. */
function AccessProgress({
  step,
  total,
  label = 'Andamento',
}: {
  step: number;
  total: number;
  label?: string;
}) {
  const current = Math.min(total, Math.max(0, step));
  const percent = Math.round((current / total) * 100);
  return (
    <div
      className="access-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`Etapa ${current} de ${total} (${percent}%)`}
    >
      <span className="access-progress-label" aria-hidden>
        Etapa {current} de {total}
      </span>
      <span className="access-progress-track" aria-hidden>
        {Array.from({ length: total }, (_, index) => (
          <span key={index} data-done={index < current || undefined} />
        ))}
      </span>
    </div>
  );
}

/** Título da etapa (h1) e a frase de apoio logo abaixo. */
export function AccessHeading({
  id,
  title,
  children,
  center,
}: {
  id?: string;
  title: ReactNode;
  children?: ReactNode;
  center?: boolean;
}) {
  return (
    <header className={cn('flex flex-col gap-2', center && 'items-center text-center')}>
      <h1 id={id} className="access-title">
        {title}
      </h1>
      {children && <p className="access-lead">{children}</p>}
    </header>
  );
}

/**
 * "Voltar" em texto à esquerda e a ação principal à direita. O "Voltar" fica num invólucro próprio: um botão `cancel`
 * como filho direto transformaria os vizinhos em ações de texto (regra dos rodapés de modal em global.css).
 */
export function AccessActions({
  onBack,
  backLabel = 'Voltar',
  backDisabled,
  children,
}: {
  onBack?: () => void;
  backLabel?: string;
  backDisabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="access-actions">
      {onBack ? (
        <span className="flex">
          <Button variant="cancel" className="px-0" disabled={backDisabled} onClick={onBack}>
            {backLabel}
          </Button>
        </span>
      ) : (
        <span aria-hidden />
      )}
      {children}
    </div>
  );
}

/** Separador entre o Google/Apple e o e-mail: uma linha com "ou" no meio; sem texto, só a linha (cadastro). */
export function AccessOr({ label = 'ou' }: { label?: string }) {
  return (
    <p className="access-or" data-empty={label ? undefined : ''} role={label ? undefined : 'separator'}>
      {label}
    </p>
  );
}

/** Respostas de um clique: escolher uma já leva à etapa seguinte. */
export function ChoiceList<V extends string>({
  label,
  options,
  value,
  onPick,
  disabled,
}: {
  label: string;
  options: readonly { value: V; label: string }[];
  value?: V | '';
  onPick: (value: V) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="access-choices" aria-label={label}>
      {options.map((option) => (
        <li key={option.value}>
          <button
            type="button"
            className="access-choice"
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onPick(option.value)}
          >
            <span>{option.label}</span>
            <ChevronRight size="sm" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Sequências como 123456 ou 654321 (ou letras como abcd) deixam a senha fácil de adivinhar. */
function hasSequence(value: string) {
  const chars = [...value.toLowerCase()];
  for (let i = 0; i + 3 < chars.length; i++) {
    const codes = chars.slice(i, i + 4).map((char) => char.codePointAt(0)!);
    const step = codes[1] - codes[0];
    if (Math.abs(step) === 1 && codes.every((code, index) => index === 0 || code - codes[index - 1] === step))
      return true;
  }
  return false;
}

const PASSWORD_TIPS = [
  {
    key: 'case',
    label: 'Maiúsculas e minúsculas',
    met: (v: string) => /\p{Ll}/u.test(v) && /\p{Lu}/u.test(v),
  },
  { key: 'digit', label: 'Números', met: (v: string) => /\d/.test(v) },
  { key: 'symbol', label: 'Símbolos, como !@#$', met: (v: string) => /[^\p{L}\p{N}\s]/u.test(v) },
  { key: 'sequence', label: 'Nada de 123456', met: (v: string) => v.length >= 4 && !hasSequence(v) },
] as const;

/**
 * Dicas de senha forte. A política do Orvya só exige 6 caracteres (dica do campo); os selos ficam verdes conforme a senha
 * ganha força, sem bloquear o envio.
 */
export function PasswordTips({ value }: { value: string }) {
  return (
    <div className="access-tips" aria-live="polite">
      <p>Para deixar a senha mais forte, combine:</p>
      <ul>
        {PASSWORD_TIPS.map((tip) => {
          const met = tip.met(value);
          return (
            <li key={tip.key} data-met={met}>
              <Check size="xs" aria-hidden />
              {tip.label}
              <span className="sr-only">{met ? ' (atendido)' : ' (pendente)'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Aguarde de página inteira enquanto o pedido roda (envio do cadastro). */
export function ProcessingOverlay({ label }: { label: string }) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  return createPortal(
    <div className="access-overlay">
      <div className="access-overlay-box">
        <Spinner label={label} />
      </div>
    </div>,
    document.body,
  );
}

/** Etapas da configuração inicial: concluídas com o visto verde, a atual destacada e as próximas em cinza. */
export function WelcomeSteps({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <nav className="welcome-steps" aria-label="Etapas da configuração">
      <ol>
        {steps.map((label, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'todo';
          return (
            <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="welcome-steps-dot" aria-hidden>
                {state === 'done' && <Check />}
              </span>
              <span className="welcome-steps-label">
                {label}
                <span className="sr-only">
                  {state === 'done' ? ', concluída' : state === 'current' ? ', etapa atual' : ''}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
