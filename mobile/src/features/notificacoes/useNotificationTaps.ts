import { useQueryClient } from '@tanstack/react-query';
import { router, usePathname, useRootNavigationState } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { AppState } from 'react-native';
import { releaseUnsaved } from '@/components/FormScreen';
import { closeSheets } from '@/components/Sheet';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { useAuth, useMe, usePerms, watchSession } from '@/lib/auth';
import { openHref } from '@/lib/links';
import { destinationOf } from './access';
import { iphone } from './iphone';
import { pushOwner } from './push';
import { planTap, type PushTarget } from './pushRules';

interface NavigationTree {
  routes: { name: string; state?: unknown }[];
}

/** A pilha do app na árvore de navegação: o roteador põe outras rotas em volta dela. */
function appStack(tree: NavigationTree | undefined): NavigationTree | undefined {
  for (const { name, state } of tree?.routes ?? []) {
    const inside = state as NavigationTree | undefined;
    const found = name === '(app)' ? inside : appStack(inside);
    if (found) return found;
  }
}

/**
 * Quantas telas fechar para sair das folhas e telas cheias abertas na pilha do app: por cima delas, uma tela comum
 * abriria sem o botão de voltar.
 */
export function screensOverSheets(root: NavigationTree | undefined): number {
  const names = appStack(root)?.routes.map((route) => route.name) ?? [];
  const first = names.findIndex((name) => /\((?:folha|cheia)\)/.test(name));
  return first < 0 ? 0 : names.length - first;
}

/** Aviso tocado que espera a troca de escritório para abrir. */
let waiting: PushTarget | null = null;
watchSession({
  ended: () => {
    waiting = null;
  },
});

/** Avisos do iPhone com a sessão aberta: o que aparece com o app em uso e o que um toque abre. */
export function useNotificationTaps() {
  const me = useMe();
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const pathname = usePathname();
  const navigation = useRootNavigationState();
  const { switchOffice, locked } = useAuth();
  const office = me.tenant?.id;
  const [away, setAway] = useState(false);
  const [taps, setTaps] = useState(0);

  const follow = useEffectEvent(async (target: PushTarget, switched: boolean) => {
    const plan = planTap(target, me, pushOwner());
    if (plan === 'ignore' || !(await releaseUnsaved())) return;
    closeSheets();
    if (plan === 'switch') {
      const id = toast.loading('Trocando de escritório…');
      waiting = target;
      try {
        await switchOffice(target.tenantId);
        const name = me.memberships.find((item) => item.tenantId === target.tenantId)?.tenantName;
        toast.success('Escritório alterado.', { id, description: name });
      } catch (error) {
        waiting = null;
        toast.error(error, { id });
      }
      return;
    }
    // Depois da troca de escritório, a pilha já recomeçou no Início.
    const over = switched ? 0 : screensOverSheets(navigation);
    if (over) router.dismiss(over);
    if (plan === 'list') {
      router.navigate('/notificacoes');
      return;
    }
    // Sem tela no app, a lista abre com o texto do aviso.
    const { href } = destinationOf(target.link, perms);
    openHref(href ?? `/notificacoes?aviso=${target.alertId}`);
    try {
      await api.post(`/alerts/${target.alertId}/read`, {});
    } catch {
      // Sem internet ou sem acesso ao registro: a tela aberta já mostra o motivo.
    }
    void client.invalidateQueries({ queryKey: ['alerts'] });
  });

  const show = useEffectEvent((target: PushTarget | null) => {
    if (!target || target.tenantId !== office) return true;
    void client.invalidateQueries({ queryKey: ['alerts'] });
    // O registro ou a lista já está à vista: os dados se atualizam, e a faixa só repetiria o que a pessoa vê.
    const path = String(destinationOf(target.link, perms).href ?? '').split('?')[0];
    return pathname !== '/notificacoes' && pathname !== path;
  });

  // Na abertura, depois da entrada e com o app em uso, o aviso tocado; depois da troca de escritório, o que a pediu. O
  // toque chega antes de o app voltar à frente e de se saber se ele volta bloqueado: aberta na hora, uma folha poderia
  // ficar por cima do bloqueio.
  const ready = !locked && !away;
  useEffect(() => {
    if (!ready) return;
    // Se a troca levou a outro lugar (escritório suspenso), o aviso fica para trás: abri-lo depois trocaria de novo.
    const pending = waiting?.tenantId === office ? waiting : null;
    waiting = null;
    const target = pending ?? iphone.takeTap();
    if (target) void follow(target, !!pending);
  }, [office, ready, taps]);

  useEffect(() => {
    iphone.whileOpen((target) => show(target));
    const stop = iphone.onTap(() => setTaps((count) => count + 1));
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'inactive') setAway(state === 'background');
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, []);
}
