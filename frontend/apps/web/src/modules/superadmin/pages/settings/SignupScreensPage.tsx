import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BackLink, Button, Icon, PageHeader } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import {
  ACCESS_PREVIEW_FRAME,
  ACCESS_PREVIEW_GROUPS,
  ACCESS_PREVIEW_SCREENS,
  isAccessPreviewMessage,
  isAccessPreviewScreen,
  type AccessPreviewMessage,
  type AccessPreviewScreen,
} from '@/pages/access/accessPreview';
import { settingsPath } from '../../paths';

type Device = 'desktop' | 'mobile';

/**
 * Configurações › Cadastro › Telas do cadastro: todas as etapas do cadastro público e da configuração inicial do app,
 * na ordem em que um escritório novo passa por elas. O iframe abre as próprias telas do app em modo de prévia
 * (`/previa-do-cadastro`), então o que muda no app aparece aqui sem outro ajuste. Os botões das telas também andam.
 */
export default function SignupScreensPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tela');
  const screen: AccessPreviewScreen = isAccessPreviewScreen(requested) ? requested : 'signup-identity';
  const [device, setDevice] = useState<Device>('desktop');
  const frame = useRef<HTMLIFrameElement>(null);
  // Endereço inicial do iframe; as trocas seguintes vão por mensagem, sem recarregar as telas.
  const [src] = useState(() => `${ACCESS_PREVIEW_FRAME}?tela=${screen}`);
  const index = ACCESS_PREVIEW_SCREENS.findIndex((item) => item.id === screen);
  const current = ACCESS_PREVIEW_SCREENS[index]!;

  const mark = (next: AccessPreviewScreen) => setParams({ tela: next }, { replace: true });
  const send = (next: AccessPreviewScreen) =>
    frame.current?.contentWindow?.postMessage(
      { type: 'orvya:access-preview', screen: next } satisfies AccessPreviewMessage,
      window.location.origin,
    );
  const open = (next: AccessPreviewScreen) => {
    mark(next);
    send(next);
  };

  // Botões dentro das telas: a prévia avisa qual tela abriu.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (isAccessPreviewMessage(event.data)) setParams({ tela: event.data.screen }, { replace: true });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [setParams]);

  const step = (delta: number) => {
    const next = ACCESS_PREVIEW_SCREENS[index + delta];
    if (next) open(next.id);
  };

  return (
    <>
      <PageHeader
        back={<BackLink to={settingsPath('signup')} label="Configurações" />}
        title="Telas do cadastro"
        subtitle="O que um escritório novo vê, do cadastro público à configuração inicial do app. São as próprias telas do app, com dados de exemplo: nada é gravado nem enviado."
        actions={
          <div className="flex gap-1 rounded-md border p-1" role="group" aria-label="Tamanho da tela">
            {(
              [
                ['desktop', 'Computador'],
                ['mobile', 'Celular'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="xs"
                variant={device === value ? 'secondary' : 'ghost'}
                aria-pressed={device === value}
                onClick={() => setDevice(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Telas" className="flex flex-col gap-5">
          {ACCESS_PREVIEW_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-1">
              <h2 className="m-0 px-2 text-xs font-medium text-muted-foreground">{group.title}</h2>
              <ol className="m-0 flex list-none flex-col gap-0.5 p-0">
                {group.screens.map((item) => {
                  const position = ACCESS_PREVIEW_SCREENS.findIndex((entry) => entry.id === item.id) + 1;
                  const active = item.id === screen;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={active ? 'step' : undefined}
                        onClick={() => open(item.id)}
                        className={cn(
                          'flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted',
                          active && 'bg-muted font-medium',
                        )}
                      >
                        <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">
                          {position}
                        </span>
                        {item.label}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </nav>
        <section aria-label="Prévia da tela" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm">
              <span className="text-muted-foreground">
                {current.group} · {index + 1} de {ACCESS_PREVIEW_SCREENS.length}
              </span>{' '}
              <strong className="font-medium">{current.label}</strong>
            </p>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="outline" disabled={index === 0} onClick={() => step(-1)}>
                <Icon name="arrow-left" />
                Anterior
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={index === ACCESS_PREVIEW_SCREENS.length - 1}
                onClick={() => step(1)}
              >
                Próxima
                <Icon name="arrow-right" />
              </Button>
              <Button size="xs" variant="ghost" asChild>
                <a href={`${ACCESS_PREVIEW_FRAME}?tela=${screen}`} target="_blank" rel="noreferrer">
                  <Icon name="external-link" />
                  Abrir em outra aba
                </a>
              </Button>
            </div>
          </div>
          <div className="flex justify-center overflow-hidden rounded-lg border bg-muted/40">
            <iframe
              ref={frame}
              src={src}
              title={`Prévia: ${current.label}`}
              onLoad={() => send(screen)}
              className={cn(
                'block border-0 bg-white',
                device === 'desktop'
                  ? 'h-[max(40rem,calc(100dvh-16rem))] w-full'
                  : 'my-6 h-[50rem] max-h-[calc(100dvh-12rem)] w-[390px] max-w-full rounded-[1.75rem] shadow-lg ring-1 ring-black/10',
              )}
            />
          </div>
        </section>
      </div>
    </>
  );
}
