import type { Perms } from '@/lib/auth';
import type { Subject } from './open';
import type { Skill } from './types';

/** Sugestão da conversa nova: uma pergunta pronta, que já é enviada, ou uma habilidade. */
export interface Suggestion {
  label: string;
  question?: string;
  skill?: Skill;
}

/** Habilidades que completam as sugestões, com o texto da linha. */
const STARTERS = [
  ['resumo', 'Resumir um processo'],
  ['minuta', 'Redigir uma petição, notificação ou contrato'],
  ['prazo', 'Calcular um prazo'],
  ['cliente', 'Ver o panorama de um cliente'],
  ['pesquisa', 'Pesquisar jurisprudência e lei em sites oficiais'],
] as const;
/** As primeiras quando a conversa não começou num registro. */
const GENERAL = ['agenda', 'publicacoes', 'resumo'];

/** Funcionam sem texto nem registro: tocar já envia. A triagem de publicações abre antes a escolha da publicação. */
const INSTANT = new Set(['agenda', 'financeiro']);
export const isInstant = (skill: Skill) => INSTANT.has(skill.id) && !skill.mention;

/** Quantas aparecem antes de "Mostrar mais sugestões". */
export const SHOWN = 4;

/** Perguntas prontas sobre o registro com que a conversa abriu e, depois, as habilidades mais usadas. */
export function suggestionsFor(subject: Subject | null, skills: Skill[], perms: Perms): Suggestion[] {
  const skill = (id: string) => skills.find((other) => other.id === id);
  const bySkill = (id: string, label?: string): Suggestion[] => {
    const found = skill(id);
    return found ? [{ label: label ?? found.label, skill: found }] : [];
  };
  const own = subject ? aboutSubject(subject, skill, bySkill, perms) : [];
  const first = own.length ? own : GENERAL.flatMap((id) => bySkill(id));
  const used = new Set(first.map((item) => item.skill?.id));
  return [...first, ...STARTERS.flatMap(([id, label]) => (used.has(id) ? [] : bySkill(id, label)))];
}

function aboutSubject(
  { type }: Subject,
  skill: (id: string) => Skill | undefined,
  bySkill: (id: string) => Suggestion[],
  perms: Perms,
): Suggestion[] {
  if (type === 'matter')
    return [
      { label: 'Resumir este processo', question: 'Resuma este processo.', skill: skill('resumo') },
      {
        label: 'Próximos prazos e audiências',
        question: 'Quais são os próximos prazos e audiências deste processo?',
      },
      {
        label: 'O que mudou recentemente?',
        question: 'O que mudou recentemente neste processo? Resuma as últimas movimentações e publicações.',
      },
    ];
  if (type === 'contact')
    return [
      {
        label: 'Panorama deste cliente',
        question: 'Faça um panorama deste cliente.',
        skill: skill('cliente'),
      },
      {
        label: 'Processos e prazos do cliente',
        question: 'Quais processos e prazos deste cliente pedem atenção agora?',
      },
      // No web a pergunta aparece para todos; quem não vê o financeiro só receberia uma recusa.
      ...(perms.can('financial.access')
        ? [{ label: 'Cobranças em aberto', question: 'Este cliente tem cobranças em aberto ou atrasadas?' }]
        : []),
    ];
  if (type === 'publication')
    return [
      ...bySkill('publicacoes'),
      {
        label: 'Quais publicações geram prazo?',
        question: 'Quais publicações recentes geram prazo e quando cada prazo vence?',
      },
      {
        label: 'Resumo das publicações de hoje',
        question: 'Resuma as publicações de hoje, processo por processo.',
      },
    ];
  return [];
}
