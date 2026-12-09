import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Outlet, ScrollRestoration, useBlocker, useLocation } from 'react-router-dom';
import { draftRegistry, useConfirm } from '@orvya/ui';
import { RouteLoading } from './RouteLoading';

/** Um blocker para todos os editores, inclusive troca de alvo na querystring. */
export function NavigationCoordinator() {
  const active = useSyncExternalStore(draftRegistry.subscribe, draftRegistry.snapshot);
  const confirm = useConfirm();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    // Estas abas mantêm os formulários montados e preservam os rascunhos.
    if (
      ['/superadmin/settings', '/app/lawsuit-search/new'].includes(currentLocation.pathname) &&
      nextLocation.pathname === currentLocation.pathname &&
      nextLocation.hash === currentLocation.hash
    ) {
      const current = new URLSearchParams(currentLocation.search);
      const next = new URLSearchParams(nextLocation.search);
      // Nas Configurações, o bloco aberto (`secao`) também só esconde os outros, e sai do endereço ao trocar de aba.
      const preserved = currentLocation.pathname === '/superadmin/settings' ? ['tab', 'secao'] : ['mode'];
      for (const key of preserved) {
        current.delete(key);
        next.delete(key);
      }
      if (current.toString() === next.toString()) return false;
    }
    return draftRegistry.snapshot();
  });
  const asking = useRef(false);
  const location = useLocation();
  useEffect(() => {
    if (blocker.state !== 'blocked' || asking.current) return;
    asking.current = true;
    void draftRegistry
      .requestExit(confirm)
      .then((allow) => {
        if (allow) blocker.proceed();
        else blocker.reset();
      })
      .finally(() => {
        asking.current = false;
      });
  }, [blocker, confirm]);
  useEffect(() => {
    if (!active) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [active]);
  useEffect(() => {
    let done = false;
    const startedOn = document.activeElement;
    // Depois de um gesto do usuário, o título que carrega atrasado não pode tirar o foco de um campo nem fechar um menu.
    const interacted = () => {
      done = true;
    };
    document.addEventListener('pointerdown', interacted, true);
    document.addEventListener('keydown', interacted, true);
    const moveFocus = () => {
      if (done || document.querySelector('[data-overlay-layer]')) return;
      const active = document.activeElement;
      if (active !== startedOn && active?.matches('input, textarea, select, [contenteditable="true"]')) {
        done = true;
        return;
      }
      const title = document.querySelector<HTMLElement>('main h1, main h2, [data-page-title]');
      if (!title || !title.getClientRects().length || title.closest('[hidden], [inert]')) return;
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      done = true;
    };
    const frame = requestAnimationFrame(moveFocus);
    const observer = new MutationObserver(moveFocus);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('pointerdown', interacted, true);
      document.removeEventListener('keydown', interacted, true);
    };
  }, [location.pathname]);
  return (
    <>
      <RouteLoading key={location.key} />
      <Outlet />
      <ScrollRestoration />
    </>
  );
}
