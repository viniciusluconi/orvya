import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useChatConfig, type ChatMention, type ChatSkill } from '../chat/api';
import type { CaptainRequest } from './CaptainAssistant';

/** Sugestões gerais (fora das páginas com sugestões próprias), na ordem. */
export const SUGGESTED_SKILLS = ['agenda', 'publicacoes', 'resumo'];

export interface PageSuggestion {
  key: string;
  label: string;
  /** Explicação curta (dica do botão). */
  hint?: string;
  request: CaptainRequest;
}

/** Nome do item aberto, lido do título da página (só aparece no selo da mensagem; o servidor usa o id). */
const pageTitle = (fallback: string) =>
  document.querySelector('#conteudo h1')?.textContent?.trim().slice(0, 120) || fallback;

/** Pergunta pronta: envia o texto, com a habilidade e o item citado quando houver. */
const ask = (send: string, opts: { skill?: string; mentions?: ChatMention[] } = {}): CaptainRequest => ({
  send,
  ...opts,
});

/**
 * Sugestões do Assistente conforme a página aberta (17/12/2026): num processo, perguntas sobre aquele processo (já citado);
 * num contato, sobre aquele cliente; em Publicações, Agenda, Financeiro, Cobranças e na lista de Processos, perguntas da
 * área. Nas demais, as habilidades gerais. As que dependem de uma habilidade só aparecem se ela estiver ligada.
 */
export function usePageSuggestions(): PageSuggestion[] {
  const { pathname } = useLocation();
  const config = useChatConfig();
  const skills = config.data?.skills;

  return useMemo(() => {
    const has = (id: string) => !!skills?.some((s) => s.id === id);
    const path = pathname.replace(/\/+$/, '');
    let match: RegExpMatchArray | null;

    // Processo aberto: /app/matters/:id (fora de new e history).
    if ((match = path.match(/^\/app\/matters\/([^/]+)(?:\/|$)/)) && !['new', 'history'].includes(match[1])) {
      const id = match[1];
      const matter = (): ChatMention => ({ type: 'matter', id, label: pageTitle('Processo') });
      return [
        {
          key: 'matter-summary',
          label: 'Resumir este processo',
          get request() {
            return ask('Resuma este processo.', { skill: has('resumo') ? 'resumo' : undefined, mentions: [matter()] });
          },
        },
        {
          key: 'matter-deadlines',
          label: 'Próximos prazos e audiências',
          get request() {
            return ask('Quais são os próximos prazos e audiências deste processo?', { mentions: [matter()] });
          },
        },
        {
          key: 'matter-news',
          label: 'O que mudou recentemente?',
          get request() {
            return ask('O que mudou recentemente neste processo? Resuma as últimas movimentações e publicações.', {
              mentions: [matter()],
            });
          },
        },
      ];
    }

    // Contato aberto: /app/contacts/:id ou /app/contacts/:id/:aba.
    if (
      (match = path.match(/^\/app\/contacts\/([^/]+)(?:\/|$)/)) &&
      !['new', 'merge', 'duplicates'].includes(match[1])
    ) {
      const id = match[1];
      const contact = (): ChatMention => ({ type: 'contact', id, label: pageTitle('Contato') });
      return [
        {
          key: 'contact-overview',
          label: 'Panorama deste cliente',
          get request() {
            return ask('Faça um panorama deste cliente.', {
              skill: has('cliente') ? 'cliente' : undefined,
              mentions: [contact()],
            });
          },
        },
        {
          key: 'contact-matters',
          label: 'Processos e prazos do cliente',
          get request() {
            return ask('Quais processos e prazos deste cliente pedem atenção agora?', { mentions: [contact()] });
          },
        },
        {
          key: 'contact-charges',
          label: 'Cobranças em aberto',
          get request() {
            return ask('Este cliente tem cobranças em aberto ou atrasadas?', { mentions: [contact()] });
          },
        },
      ];
    }

    if (path === '/app/matters')
      return [
        {
          key: 'matters-stale',
          label: 'Processos parados há mais de 30 dias',
          request: ask('Quais processos estão parados há mais de 30 dias e o que fazer em cada um?'),
        },
        {
          key: 'matters-deadlines',
          label: 'Prazos desta semana',
          request: ask('Quais prazos vencem esta semana e em quais processos?'),
        },
        ...(has('publicacoes')
          ? [{ key: 'matters-publications', label: 'Triagem de publicações', request: { skill: 'publicacoes' } }]
          : []),
      ];

    if (path.startsWith('/app/publications'))
      return [
        ...(has('publicacoes')
          ? [{ key: 'pub-triage', label: 'Triagem de publicações', request: { skill: 'publicacoes' } }]
          : []),
        {
          key: 'pub-deadlines',
          label: 'Quais publicações geram prazo?',
          request: ask('Quais publicações recentes geram prazo e quando cada prazo vence?'),
        },
        {
          key: 'pub-today',
          label: 'Resumo das publicações de hoje',
          request: ask('Resuma as publicações de hoje, processo por processo.'),
        },
      ];

    if (path.startsWith('/app/calendar'))
      return [
        ...(has('agenda') ? [{ key: 'cal-week', label: 'Minha semana', request: { skill: 'agenda' } }] : []),
        { key: 'cal-tomorrow', label: 'O que tenho amanhã?', request: ask('O que tenho na agenda amanhã?') },
        {
          key: 'cal-deadlines',
          label: 'Prazos que vencem esta semana',
          request: ask('Quais prazos vencem esta semana? Ordene pelo mais urgente.'),
        },
      ];

    if (path.startsWith('/app/financial') || path.startsWith('/app/charges'))
      return [
        ...(has('financeiro')
          ? [{ key: 'fin-month', label: 'Resumo financeiro do mês', request: { skill: 'financeiro' } }]
          : []),
        {
          key: 'fin-overdue',
          label: 'Cobranças vencidas',
          request: ask('Quais cobranças estão vencidas e de quais clientes?'),
        },
        {
          key: 'fin-forecast',
          label: 'O que entra nos próximos 30 dias?',
          request: ask('Quanto o escritório tem a receber nos próximos 30 dias?'),
        },
      ];

    return SUGGESTED_SKILLS.map((id) => skills?.find((s) => s.id === id))
      .filter((s): s is ChatSkill => !!s)
      .map((s) => ({ key: s.id, label: s.label, hint: s.description, request: { skill: s.id } }));
  }, [pathname, skills]);
}
