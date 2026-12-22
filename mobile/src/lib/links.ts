import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';

/**
 * Endereços do web (`/app/...`) que chegam em avisos, notificações e respostas do Assistente, traduzidos para as telas do
 * app. Cada linha da tabela corresponde a um endereço que o servidor gera.
 */

interface WebLocation {
  /** Partes do caminho depois de `/app/`. */
  parts: string[];
  query: URLSearchParams;
  hash: string;
}

function parse(link: string): WebLocation | null {
  const match = /^\/app(?:\/([^?#]*))?(?:\?([^#]*))?(?:#(.*))?$/.exec(link.trim());
  if (!match) return null;
  return {
    parts: (match[1] ?? '').split('/').filter(Boolean).map(decode),
    query: new URLSearchParams(match[2] ?? ''),
    hash: match[3] ?? '',
  };
}

function decode(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Identificadores do servidor: nada além disto entra numa rota do app. */
const isId = (value: string | null | undefined): value is string => !!value && /^[\w-]{1,64}$/.test(value);

const withParams = (pathname: string, params: Record<string, string | null | undefined>): Href => {
  const entries = Object.entries(params).filter((entry): entry is [string, string] => !!entry[1]);
  const query = new URLSearchParams(entries).toString();
  return (query ? `${pathname}?${query}` : pathname) as Href;
};

/** Seções do processo no web → no app. */
const MATTER_SECTIONS: Record<string, string> = {
  events: 'andamentos',
  history: 'andamentos',
  publications: 'publicacoes',
  activities: 'atividades',
  documents: 'documentos',
  financial: 'financeiro',
  comments: 'comentarios',
};

const CONTACT_SECTIONS: Record<string, string> = {
  documents: 'documentos',
  consultations: 'atendimentos',
  matters: 'processos',
  expenses: 'despesas',
  honoraries: 'honorarios',
  charges: 'cobrancas',
  notifications: 'notificacoes',
  messages: 'mensagens',
  comments: 'comentarios',
  signatures: 'assinaturas',
  history: 'historico',
};

/** Tela do app para um endereço do web; `null` quando o app não tem essa tela. */
export function hrefFor(link: string | null | undefined): Href | null {
  const location = link ? parse(link) : null;
  if (!location) return null;
  const { parts, query, hash } = location;
  const [area, id, section] = parts;

  // No web, a atividade e o lançamento abrem por cima de qualquer página.
  const activity = query.get('activity');
  if (isId(activity)) return `/atividades/${activity}` as Href;
  const entry = query.get('entry');
  if (isId(entry)) return `/financeiro/lancamentos/${entry}` as Href;

  switch (area) {
    case undefined:
    case 'workspace':
      return '/inicio';
    case 'calendar':
      return withParams('/agenda', { situacao: query.get('status') === 'OVERDUE' ? 'atrasadas' : null });
    case 'matters':
      if (!isId(id)) return '/processos';
      return withParams(`/processos/${id}`, {
        secao: hash === 'comentarios' ? 'comentarios' : MATTER_SECTIONS[query.get('tab') ?? ''],
        andamento: isId(query.get('movementId')) ? query.get('movementId') : null,
      });
    case 'consultations':
      return isId(id)
        ? withParams(`/atendimentos/${id}`, { secao: hash === 'comentarios' ? 'comentarios' : null })
        : ('/atendimentos' as Href);
    case 'contacts':
      return isId(id)
        ? withParams(`/contatos/${id}`, { secao: CONTACT_SECTIONS[section ?? ''] })
        : ('/contatos' as Href);
    case 'publications':
      if (id === 'settings') return '/publicacoes/nomes' as Href;
      return isId(id) ? (`/publicacoes/${id}` as Href) : '/publicacoes';
    case 'financial': {
      const bill = id === 'bills' ? (section ?? query.get('bill')) : null;
      if (isId(bill)) return `/financeiro/faturas/${bill}` as Href;
      if (id === 'accounts' || id === 'settings') return null;
      return '/financeiro' as Href;
    }
    case 'charges':
      return '/cobrancas' as Href;
    case 'documents':
      return '/documentos' as Href;
    case 'odsign':
      if (id === 'envelopes' && isId(section)) return `/assinaturas/${section}` as Href;
      return id ? null : ('/assinaturas' as Href);
    case 'captain':
      return (isId(id) ? `/assistente/${id}` : '/assistente') as Href;
    case 'alerts':
      return '/notificacoes' as Href;
    case 'reports':
    case 'dashboards':
      return '/paineis' as Href;
    case 'profile':
      return '/perfil' as Href;
    case 'config':
      return '/configuracoes' as Href;
    case 'support':
      return '/suporte' as Href;
    case 'search':
      return withParams('/busca', { q: query.get('q') });
    default:
      return null;
  }
}

/** Abre um endereço do web na tela do app. `false` quando o app não tem essa tela: quem chamou explica à pessoa. */
export function openAppLink(link: string | null | undefined): boolean {
  const href = hrefFor(link);
  if (!href) return false;
  router.push(href);
  return true;
}

/** Endereço de fora: páginas no navegador do sistema, telefone e e-mail nos próprios apps. Outros esquemas não abrem. */
export async function openExternalLink(url: string) {
  if (/^https?:\/\//i.test(url)) await WebBrowser.openBrowserAsync(url);
  else if (/^(?:tel|mailto|sms|webcal):/i.test(url)) await Linking.openURL(url);
}
