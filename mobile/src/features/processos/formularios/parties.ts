import {
  MATTER_ROLE_PAIRS,
  matterPartyPole,
  type MatterLookupResult,
  type MatterPartyPole,
} from '@orvya/shared';
import type { Suggestion } from '@/features/comum/lookups';
import { api } from '@/lib/api';
import type { MatterParty } from '../types';

// Partes no cadastro do processo: as mesmas regras do formulário do web (MatterFormPage), sem nada de tela.

export interface PartyDraft {
  /** Identifica a linha na tela; não vai para o servidor. */
  key: string;
  /** Sem `id`, a pessoa é cadastrada pelo nome ao salvar. */
  contact: { id: string | null; name: string } | null;
  /** Sem `id`, a qualificação veio do tribunal e é cadastrada ao salvar. */
  role: { id: string | null; name: string } | null;
  pole: MatterPartyPole;
  isClient: boolean;
  isMainClient: boolean;
}

export const POLE_LABEL: Record<MatterPartyPole, string> = {
  ACTIVE: 'Polo ativo',
  PASSIVE: 'Polo passivo',
  THIRD: 'Terceiros interessados',
};

let lastKey = 0;
const newKey = () => `parte-${++lastKey}`;

/** Registros antigos sem polo: a qualificação decide; sem ela, o cliente fica no ativo e os demais no passivo. */
const poleOf = (party: { pole: MatterPartyPole | null; roleName: string | null; isClient: boolean }) =>
  party.pole ?? matterPartyPole(party.roleName) ?? (party.isClient ? 'ACTIVE' : 'PASSIVE');

export const partiesOf = (parties: MatterParty[]): PartyDraft[] =>
  parties.map((party) => ({
    key: party.id,
    contact: { id: party.contactId, name: party.contactName },
    role: party.roleId ? { id: party.roleId, name: party.roleName ?? '' } : null,
    pole: poleOf(party),
    isClient: party.isClient,
    isMainClient: party.isMainClient,
  }));

/** Cliente que já vem de outra tela (contato ou atendimento): entra no polo ativo, e dá para mover depois. */
export const clientParty = (contact: { id: string; name: string }, main: boolean): PartyDraft => ({
  key: contact.id,
  contact,
  role: null,
  pole: 'ACTIVE',
  isClient: true,
  isMainClient: main,
});

/** Linha nova no polo, já com a qualificação usada nele (vários autores, vários réus). */
export const newParty = (parties: PartyDraft[], pole: MatterPartyPole): PartyDraft => ({
  key: newKey(),
  contact: null,
  role: parties.find((party) => party.pole === pole && party.role)?.role ?? null,
  pole,
  isClient: false,
  isMainClient: false,
});

export const changeParty = (parties: PartyDraft[], key: string, patch: Partial<PartyDraft>) =>
  parties.map((party) => (party.key === key ? { ...party, ...patch } : party));

/** Quem deixa de ser cliente deixa também de ser o principal. */
export const setClient = (parties: PartyDraft[], key: string, isClient: boolean) =>
  changeParty(parties, key, isClient ? { isClient } : { isClient, isMainClient: false });

export const setMainClient = (parties: PartyDraft[], key: string) =>
  parties.map((party) => ({ ...party, isMainClient: party.key === key }));

/** Cliente principal que o servidor vai gravar: o marcado ou, sem marcação, o primeiro da lista. */
export const mainClientKey = (parties: PartyDraft[]) =>
  (parties.find((party) => party.isClient && party.isMainClient) ?? parties.find((party) => party.isClient))
    ?.key;

export const partyBody = (party: PartyDraft) => ({
  contactId: party.contact?.id ?? null,
  contactName: party.contact?.id ? null : (party.contact?.name ?? null),
  roleId: party.role?.id ?? null,
  roleName: party.role?.id ? null : (party.role?.name ?? null),
  pole: party.pole,
  isClient: party.isClient,
  isMainClient: party.isMainClient,
});

const comparable = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

/** Junta as partes encontradas no tribunal às da tela: quem já estava fica como está, só ganha a qualificação que faltava. */
export function mergeCourtParties(current: PartyDraft[], found: MatterLookupResult['parties']): PartyDraft[] {
  const result = [...current];
  for (const party of found) {
    const role = party.roleName || party.roleId ? { id: party.roleId, name: party.roleName ?? '' } : null;
    const pole = poleOf(party);
    const index = result.findIndex(
      ({ contact }) =>
        contact &&
        ((party.contactId && contact.id === party.contactId) ||
          comparable(contact.name) === comparable(party.contactName)),
    );
    if (index < 0)
      result.push({
        key: newKey(),
        contact: { id: party.contactId, name: party.contactName },
        role,
        pole,
        isClient: party.isClient,
        isMainClient: false,
      });
    else if (!result[index].role) result[index] = { ...result[index], role, pole };
  }
  return result;
}

/** Qualificação oposta (Autor → Réu), pelo par gravado no servidor ou pela tabela de pares; `null` quando não há. */
export async function findOppositeRole(role: Suggestion): Promise<PartyDraft['role']> {
  const pair = MATTER_ROLE_PAIRS.find((names) => names.includes(role.label));
  const name = pair?.find((other) => other !== role.label);
  if (!name && !role.oppositeId) return null;
  const roles = await api.get<Suggestion[]>('/suggest', {
    type: 'stakeholder-role',
    q: name ?? '',
    limit: 50,
  });
  const opposite =
    roles.find((other) => other.id === role.oppositeId) ?? roles.find((other) => other.label === name);
  return opposite ? { id: opposite.id, name: opposite.label } : null;
}

/** As linhas do outro polo ainda sem qualificação recebem a oposta. Terceiros não entram na regra. */
export const fillOppositeRole = (parties: PartyDraft[], pole: MatterPartyPole, role: PartyDraft['role']) =>
  parties.map((party) =>
    !party.role && party.pole !== pole && party.pole !== 'THIRD' ? { ...party, role } : party,
  );
