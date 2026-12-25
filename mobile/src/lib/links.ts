import { router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';
import { ORVYA_URL } from './config';

/**
 * Endereços do web (`/app/...`) que chegam em avisos, notificações e respostas do Assistente, traduzidos para as telas do
 * app. Cada linha da tabela corresponde a um endereço que o servidor gera ou que já gerou e ainda está em avisos antigos.
 */

interface WebLocation {
  /** Partes do caminho depois de `/app/`; `null` num endereço só com a consulta (`?activity=<id>`). */
  parts: string[] | null;
  query: URLSearchParams;
  hash: string;
}

const APP_PATH = /^(\/app(?:\/[^?#]*)?)?(?:\?([^#]*))?(?:#(.*))?$/;

function parse(link: string): WebLocation | null {
  const text = link.trim();
  const match = APP_PATH.exec(text.startsWith(`${ORVYA_URL}/`) ? text.slice(ORVYA_URL.length) : text);
  if (!match?.[0]) return null;
  return {
    parts: match[1] === undefined ? null : match[1].split('/').slice(2).filter(Boolean).map(decode),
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

/** Partes do caminho que são telas do web, e não registros. */
const SCREENS = new Set(['new', 'history', 'merge', 'duplicates', 'settings', 'generate', 'templates']);

/** Identificadores do servidor: nada além disto entra numa rota do app. O das publicações recebidas tem 69 caracteres. */
const isId = (value: string | null | undefined): value is string =>
  !!value && /^[\w-]{1,80}$/.test(value) && !SCREENS.has(value);

const isDay = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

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
  messages: 'mensagens',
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

const FINANCIAL_TABS: Record<string, string> = {
  entries: 'lancamentos',
  bills: 'faturas',
  honoraries: 'honorarios',
  expenses: 'despesas',
};

const CALENDAR_VIEWS: Record<string, string> = { list: 'lista', week: 'semana', month: 'mes' };

function matterHref([, id, page]: string[], query: URLSearchParams, hash: string): Href {
  if (id === 'new') return '/processos/novo';
  if (!isId(id)) return '/processos';
  if (page === 'edit') return `/processos/${id}/editar`;
  // No web, os valores são uma página; no app, ficam no Financeiro do processo (`/valor` é o formulário de um deles).
  if (page === 'values') return withParams(`/processos/${id}`, { secao: 'financeiro' });
  const movement = query.get('movementId');
  return withParams(`/processos/${id}`, {
    secao: hash === 'comentarios' ? 'comentarios' : MATTER_SECTIONS[query.get('tab') ?? ''],
    andamento: isId(movement) ? movement : null,
  });
}

function contactHref([, id, section]: string[]): Href {
  if (id === 'new') return '/contatos/novo';
  if (!isId(id)) return '/contatos';
  if (section === 'edit') return `/contatos/${id}/editar`;
  return withParams(`/contatos/${id}`, { secao: CONTACT_SECTIONS[section ?? ''] });
}

function financialHref([, page, section]: string[], query: URLSearchParams): Href | null {
  // O servidor escreve a fatura das duas formas: `/bills/<id>` e `/bills?bill=<id>`.
  const bill = page === 'bills' ? (section ?? query.get('bill')) : null;
  if (isId(bill)) return `/financeiro/faturas/${bill}`;
  if (page === 'charges') return '/cobrancas';
  // Contas de cobrança e configurações do financeiro ficam só no computador.
  if (page === 'accounts' || page === 'settings') return null;
  return withParams('/financeiro', {
    aba: FINANCIAL_TABS[page === 'honoraries' && section === 'expenses' ? section : (page ?? '')],
  });
}

/** Tela do app para um endereço do web; `null` quando o app não tem essa tela. */
export function hrefFor(link: string | null | undefined): Href | null {
  const location = link ? parse(link) : null;
  if (!location) return null;
  const { parts, query, hash } = location;

  // No web, a atividade e o lançamento abrem por cima de qualquer página: o Assistente os cita só com a consulta.
  const activity = query.get('activity');
  if (isId(activity)) return `/atividades/${activity}`;
  const entry = query.get('entry');
  if (isId(entry)) return `/financeiro/lancamentos/${entry}`;
  if (!parts) return null;

  const [area, id, section] = parts;
  switch (area) {
    // A página inicial do web; no app, quem abre o dia é a Agenda. As listas de tarefas dela têm tela própria.
    case undefined:
    case 'workspace':
      return id === 'lists' && isId(section) ? `/filas/${section}` : '/agenda';
    case 'calendar':
      return withParams('/agenda', {
        situacao: query.get('status') === 'OVERDUE' ? 'atrasadas' : null,
        visao: CALENDAR_VIEWS[query.get('view') ?? ''],
        de: isDay(query.get('from')),
        ate: isDay(query.get('to')),
        dia: isDay(query.get('date')),
      });
    case 'matters':
      return matterHref(parts, query, hash);
    case 'consultations':
      return isId(id)
        ? withParams(`/atendimentos/${id}`, { secao: hash === 'comentarios' ? 'comentarios' : null })
        : '/atendimentos';
    case 'contacts':
      return contactHref(parts);
    case 'publications':
      if (id === 'settings') return '/publicacoes/nomes';
      return isId(id) ? `/publicacoes/${id}` : '/publicacoes';
    case 'financial':
      return financialHref(parts, query);
    // Endereço antigo de Honorários.
    case 'billing':
      return financialHref(['financial', 'honoraries', id], query);
    case 'charges':
      return '/cobrancas';
    case 'documents':
      return isId(id) && section === 'edit' ? `/documentos/${id}/editar` : '/documentos';
    case 'odsign':
      if (id === 'envelopes' && isId(section)) return `/assinaturas/${section}`;
      if (id === 'new') return null;
      // O aviso da conta parada aponta para as configurações, que ficam no computador: a lista explica o que fazer.
      return withParams('/assinaturas', { situacao: query.get('situacao') ?? query.get('pasta') });
    case 'captain':
      return isId(id) ? `/assistente/${id}` : '/assistente';
    case 'alerts':
      return '/notificacoes';
    case 'reports':
    case 'dashboards':
      return '/paineis';
    case 'profile':
      return id === 'notifications' ? '/perfil/notificacoes' : '/perfil';
    case 'config':
    case 'admin':
      return '/configuracoes';
    case 'support':
      return '/suporte';
    case 'search':
      return withParams('/busca', { q: query.get('q') });
    default:
      return null;
  }
}

const TABS = new Set(['/agenda', '/processos', '/publicacoes', '/assistente', '/perfil']);

/**
 * Abre uma tela do app. As das abas já estão embaixo da pilha, que fecha até elas: `push` poria outra barra de abas por
 * cima da primeira. As demais abrem por cima, sem repetir a que já está à vista.
 */
export function openHref(href: Href) {
  if (TABS.has(String(href).split('?')[0])) router.dismissTo(href);
  else router.navigate(href);
}

/** Abre um endereço do web na tela do app. `false` quando o app não tem essa tela: quem chamou explica à pessoa. */
export function openAppLink(link: string | null | undefined): boolean {
  const href = hrefFor(link);
  if (!href) return false;
  openHref(href);
  return true;
}

/** Endereço de fora: páginas no navegador do sistema, telefone e e-mail nos próprios apps. Outros esquemas não abrem. */
export async function openExternalLink(url: string) {
  if (/^https?:\/\//i.test(url)) await WebBrowser.openBrowserAsync(url);
  else if (/^(?:tel|mailto|sms|webcal):/i.test(url)) await Linking.openURL(url);
}
