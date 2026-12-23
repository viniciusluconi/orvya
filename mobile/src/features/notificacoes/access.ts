import type { Href } from 'expo-router';
import type { Perms } from '@/lib/auth';
import { hrefFor } from '@/lib/links';

/** Telas que dependem de permissão ou de um recurso do escritório, pela regra de cada item do menu. */
function allowed(path: string, perms: Perms): boolean {
  switch (path.split(/[/?]/)[1]) {
    case 'publicacoes':
      return perms.feature('publications') && perms.can('publications.access');
    case 'financeiro':
      return /^\/financeiro\/(?:faturas|lancamentos)\//.test(path)
        ? perms.can('financial.access')
        : perms.can('financial.access') || perms.can('honoraries.access');
    case 'cobrancas':
      return perms.can('financial.access');
    case 'assinaturas':
      return perms.feature('odsign');
    case 'paineis':
      return perms.feature('reports');
    case 'configuracoes':
      return perms.can('admin.access');
    default:
      return true;
  }
}

export interface Destination {
  /** Tela a abrir; `null` quando o aviso não leva a lugar nenhum no app. */
  href: Href | null;
  /** Por que não abre: o app não tem a tela ou a pessoa não tem acesso a ela. */
  reason: 'missing' | 'forbidden' | null;
}

/** Para onde uma notificação leva esta pessoa. */
export function destinationOf(link: string | null, perms: Perms): Destination {
  if (!link) return { href: null, reason: null };
  const href = hrefFor(link);
  if (!href) return { href: null, reason: 'missing' };
  return allowed(String(href), perms) ? { href, reason: null } : { href: null, reason: 'forbidden' };
}
