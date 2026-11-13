import type { ReactNode } from 'react';
import { Badge, HEADER_LOGO_OFFSET, HEADER_LOGO_WIDTH, Logo, LogoSymbol, StatusDot } from '@orvya/ui';
import { CalendarDays, CreditCard, Folder, Mail } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { trialLine, type PublicSettings } from './publicSettings';
import './SignupScene.css';

/** Larguras das linhas do menu lateral do fundo (px). */
const NAV = [72, 96, 80, 64, 88, 70, 58];

/** Saudação do Início do app ("Bom dia, Ana"), na hora local. */
function greeting(name?: string) {
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const first = name?.trim().split(/\s+/)[0];
  return first ? `${hello}, ${first}` : hello;
}

/**
 * Fundo das etapas 2 e 3 do cadastro: o Orvya (menu, cabeçalho, saudação e cartões) desfocado e escurecido, como o app
 * que a pessoa abre ao terminar. Só decoração: sem dados reais, sem foco e fora da árvore de acessibilidade.
 */
function SignupBackdrop({ name }: { name?: string }) {
  return (
    <div aria-hidden="true" inert className="pointer-events-none fixed inset-0 overflow-hidden select-none" data-slot="signup-backdrop">
      <div className="flex h-full scale-105 blur-[6px]">
        <div className="hidden w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
          <div className="flex h-16 items-center px-5"><span className={HEADER_LOGO_OFFSET}><Logo width={HEADER_LOGO_WIDTH} /></span></div>
          <div className="flex flex-col gap-1 px-3">
            {NAV.map((width, index) => (
              <div key={index} className={cn('flex items-center gap-3 rounded-md px-3 py-2.5', index === 0 && 'bg-sidebar-accent')}>
                <span className="size-4 rounded-sm bg-muted" />
                <span className="h-2.5 rounded-full bg-muted" style={{ width }} />
              </div>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col bg-background">
          <div className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-6">
            <span className="h-9 w-72 max-w-[50%] rounded-md bg-muted" />
            <span className="ml-auto size-9 rounded-full bg-primary-soft" />
          </div>
          <div className="signup-backdrop-band px-8 py-10">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6">
              <p className="m-0 font-heading text-3xl font-semibold">{greeting(name)}</p>
              <div className="flex gap-3">
                <span className="signup-backdrop-cta h-10 w-48 rounded-md" />
                <span className="signup-backdrop-outline h-10 w-36 rounded-md" />
              </div>
            </div>
          </div>
          <div className="mx-auto grid w-full max-w-6xl gap-6 px-8 py-8 lg:grid-cols-[2fr_1fr]">
            <div className="flex flex-col gap-6">
              {[3, 4].map((rows, card) => (
                <div key={card} className="rounded-lg border border-border bg-card">
                  <div className="border-b border-border px-5 py-4"><span className="block h-3 w-32 rounded-full bg-muted" /></div>
                  {Array.from({ length: rows }, (_, row) => (
                    <div key={row} className="flex items-center gap-3 border-b border-divider px-5 py-4 last:border-b-0">
                      <span className="size-9 shrink-0 rounded-full bg-primary-soft" />
                      <span className="flex flex-1 flex-col gap-2">
                        <span className="block h-2.5 w-2/3 rounded-full bg-muted" />
                        <span className="block h-2.5 w-1/3 rounded-full bg-muted" />
                      </span>
                      <span className="h-6 w-16 rounded-full bg-accent" />
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="hidden h-fit flex-col gap-5 rounded-lg border border-border bg-card p-5 lg:flex">
              <span className="block h-3 w-28 rounded-full bg-muted" />
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center justify-between gap-3">
                  <span className="h-2.5 w-36 rounded-full bg-muted" />
                  <span className="size-6 rounded-md bg-primary-soft" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="absolute inset-0 bg-modal-overlay/45" />
    </div>
  );
}

/**
 * Etapas 2 e 3 do cadastro: cartão de duas colunas sobre o Orvya desfocado, como o teste grátis do odsign. À esquerda
 * o formulário da etapa; à direita (a partir de 768 px) a ilustração.
 */
export function SignupStage({ name, aside, children }: { name?: string; aside: ReactNode; children: ReactNode }) {
  return (
    <div className="relative min-h-svh bg-background text-foreground">
      <SignupBackdrop name={name} />
      <main className="relative z-10 flex min-h-svh items-center justify-center p-4 sm:p-8">
        <div className="grid w-full max-w-4xl overflow-hidden rounded-lg border border-border bg-card text-card-foreground md:grid-cols-2">
          <section aria-labelledby="signup-title" className="flex min-w-0 flex-col gap-6 p-6 sm:p-10 md:min-h-[540px]">{children}</section>
          <div className="hidden flex-col justify-center gap-8 bg-accent p-10 md:flex" data-slot="signup-aside">{aside}</div>
        </div>
      </main>
    </div>
  );
}

/** Coluna da etapa de dados: um processo do Orvya e o que vem na conta. */
export function DetailsAside({ offer }: { offer?: PublicSettings['offer'] }) {
  const perks = [
    { icon: Folder, text: 'Processos, clientes e prazos do escritório em um só lugar' },
    { icon: CalendarDays, text: 'Agenda e tarefas da equipe sempre à vista' },
    { icon: CreditCard, text: trialLine(offer, 'sem cartão de crédito') ?? 'Você escolhe o plano quando quiser, em Plano de uso' },
  ];
  return (
    <>
      <div aria-hidden="true" className="mx-auto flex w-full max-w-xs flex-col gap-4 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-muted-foreground">Processo</span>
          <Badge tone="success">Prazo em dia</Badge>
        </div>
        <p className="m-0 text-sm font-medium tabular-nums">0012345-67.2026.8.26.0100</p>
        <div className="flex flex-col gap-2">
          <span className="block h-2.5 w-full rounded-full bg-muted" />
          <span className="block h-2.5 w-4/5 rounded-full bg-muted" />
        </div>
        <div className="flex flex-col gap-3 border-t border-divider pt-4">
          {(['success', 'info', 'neutral'] as const).map((tone, index) => (
            <div key={tone} className="flex items-center gap-3">
              <StatusDot tone={tone} />
              <span className="block h-2.5 rounded-full bg-muted" style={{ width: `${70 - index * 15}%` }} />
            </div>
          ))}
        </div>
      </div>
      <ul className="mx-auto my-0 flex w-full max-w-xs list-none flex-col gap-3 p-0 text-sm">
        {perks.map(({ icon: PerkIcon, text }) => (
          <li key={text} className="flex items-start gap-3">
            <PerkIcon size="sm" className="mt-px shrink-0 text-primary-text" />
            {text}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Coluna da etapa do código: o celular recebendo o SMS ou a caixa de entrada com o e-mail do código. */
export function CodeAside({ sms, destination }: { sms: boolean; destination: string }) {
  return (
    <>
      {sms ? (
        <div aria-hidden="true" className="signup-phone mx-auto flex w-56 flex-col bg-card p-3">
          <span className="mx-auto mb-4 block h-1.5 w-16 rounded-full bg-muted" />
          <p className="m-0 text-center text-xs text-muted-foreground">Agora</p>
          <div className="mt-3 flex items-start gap-2">
            <span className="signup-sms-avatar flex size-8 shrink-0 items-center justify-center rounded-full"><LogoSymbol size={16} tone="sky" /></span>
            <p className="m-0 rounded-lg rounded-tl-sm bg-accent px-3 py-2 text-xs leading-5">
              Orvya: seu código de cadastro é <strong className="tracking-widest">••••••</strong>. Válido por 15 minutos.
            </p>
          </div>
          <span className="mx-auto mt-16 block h-1 w-20 rounded-full bg-muted" />
        </div>
      ) : (
        <div aria-hidden="true" className="mx-auto flex w-full max-w-xs flex-col gap-4 rounded-lg border border-border bg-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text"><Mail size="md" /></span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-medium">Orvya</span>
              <span className="truncate text-xs text-muted-foreground">Confirme seu e-mail no Orvya</span>
            </span>
            <span className="text-xs text-muted-foreground">Agora</span>
          </div>
          <span className="block h-2.5 w-11/12 rounded-full bg-muted" />
          <p className="m-0 rounded-md bg-accent py-3 text-center text-lg font-semibold tracking-[0.4em] tabular-nums">••••••</p>
          <span className="block h-2.5 w-2/3 rounded-full bg-muted" />
        </div>
      )}
      <p className="mx-auto my-0 max-w-xs text-center text-sm text-muted-foreground">
        {sms
          ? <>O SMS chega em alguns segundos no <strong className="text-foreground tabular-nums">{destination}</strong>. Só depois do código o acesso ao Orvya é liberado.</>
          : <>O e-mail chega em alguns segundos em <strong className="break-words text-foreground">{destination}</strong>. Confira também a caixa de spam.</>}
      </p>
    </>
  );
}
