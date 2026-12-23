/** Aceita ficha com ou sem zeros à esquerda e o prefixo opcional "Ficha". */
export function parseMatterRecordNumber(value: string): number | null {
  const match = /^(?:ficha\s*(?:n[º°o.]?\s*)?)?#?\s*(\d{1,4})$/i.exec(value.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return number > 0 && number <= 9999 ? number : null;
}

/** O primeiro nome de cada par identifica o polo ativo; o segundo, o passivo. */
export const MATTER_ROLE_PAIRS: [string, string][] = [
  ['Autor', 'Réu'],
  ['Acusante', 'Acusado'],
  ['Adotante', 'Adotado'],
  ['Agravante', 'Agravado'],
  ['Apelante', 'Apelado'],
  ['Comunicante', 'Comunicado'],
  ['Corrigente', 'Corrigido'],
  ['Embargante', 'Embargado'],
  ['Excipiente', 'Excepto'],
  ['Exequente', 'Executado'],
  ['Expropriante', 'Expropriado'],
  ['Impetrante', 'Impetrado'],
  ['Impugnante', 'Impugnado'],
  ['Interpelante', 'Interpelado'],
  ['Inventariante', 'Inventariado'],
  ['Noticiante', 'Noticiado'],
  ['Notificante', 'Notificado'],
  ['Nunciante', 'Nunciado'],
  ['Ofendido', 'Ofensor'],
  ['Opoente', 'Oposto'],
  ['Reclamante', 'Reclamado'],
  ['Recorrente', 'Recorrido'],
  ['Representante', 'Representado'],
  ['Requerente', 'Requerido'],
  ['Suscitante', 'Suscitado'],
];

const normalizeRole = (name: string) =>
  name
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
/** Femininos e qualificações fora dos pares padrão, com polo certo (espelho: a função SQL `matter_party_pole`). */
const OTHER_ACTIVE_ROLES = [
  'Autora',
  'Ofendida',
  'Querelante',
  'Denunciante',
  'Demandante',
  'Promovente',
  'Postulante',
  'Arrestante',
  'Alimentando',
  'Alimentanda',
  'Credor',
  'Credora',
  'Polo Ativo',
];
const OTHER_PASSIVE_ROLES = [
  'Ré',
  'Acusada',
  'Adotada',
  'Agravada',
  'Apelada',
  'Comunicada',
  'Corrigida',
  'Embargada',
  'Excepta',
  'Executada',
  'Expropriada',
  'Impetrada',
  'Impugnada',
  'Interpelada',
  'Inventariada',
  'Noticiada',
  'Notificada',
  'Nunciada',
  'Ofensora',
  'Oposta',
  'Reclamada',
  'Recorrida',
  'Representada',
  'Requerida',
  'Suscitada',
  'Querelado',
  'Querelada',
  'Denunciado',
  'Denunciada',
  'Demandado',
  'Demandada',
  'Promovido',
  'Promovida',
  'Arrestado',
  'Arrestada',
  'Alimentante',
  'Devedor',
  'Devedora',
  'Autoridade coatora',
  'Polo Passivo',
];
const activeRoles = new Set(
  [...MATTER_ROLE_PAIRS.map(([active]) => active), ...OTHER_ACTIVE_ROLES].map(normalizeRole),
);
const passiveRoles = new Set(
  [...MATTER_ROLE_PAIRS.map(([, passive]) => passive), ...OTHER_PASSIVE_ROLES].map(normalizeRole),
);

export type MatterPole = 'ACTIVE' | 'PASSIVE';

export function matterPartyPole(roleName?: string | null): MatterPole | null {
  const role = normalizeRole(roleName ?? '');
  return activeRoles.has(role) ? 'ACTIVE' : passiveRoles.has(role) ? 'PASSIVE' : null;
}

/** Partes na ordem de cadastro. Um polo vazio não gera rótulo nem separador. */
/** Terceiros (`THIRD`) não entram no título "Ativo x Passivo". */
export function formatMatterTitle(
  parties: readonly { name?: string | null; roleName?: string | null; pole?: MatterPole | 'THIRD' | null }[],
  fallback = 'Processo sem partes',
): string {
  const named = parties.filter((party) => party.name?.trim());
  const pole = (party: (typeof parties)[number]) => party.pole ?? matterPartyPole(party.roleName);
  const label = (rows: typeof named) =>
    rows.length ? `${rows[0].name!.trim()}${rows.length > 1 ? ' e Outro' : ''}` : '';
  const active = label(named.filter((party) => pole(party) === 'ACTIVE'));
  const passive = label(named.filter((party) => pole(party) === 'PASSIVE'));
  return (
    [active, passive].filter(Boolean).join(' x ') || label(named) || fallback.trim() || 'Processo sem partes'
  );
}

/** Palavras de um trecho do juízo, sem caixa, acentos, pontuação ou o sinal do ordinal (3º, 3°, 3ª). */
function courtWords(value: string): Set<string> {
  const plain = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[º°ª]/g, '');
  return new Set(plain.split(/[^a-z0-9]+/).filter(Boolean));
}

/**
 * Remove trechos repetidos do juízo: o formulário grava o juízo completo e a captura grava depois a vara
 * em courtBranch, às vezes com outra grafia ("3º Juizado ... de Cascavel/PR" e "3° JUIZADO ..."). Um trecho
 * cujas palavras já estão todas em outro some; fica o mais completo, na posição do primeiro.
 */
export function dedupeCourtParts(values: readonly (string | null | undefined)[]): string[] {
  const parts: { value: string; words: Set<string> }[] = [];
  for (const raw of values) {
    const value = raw?.trim();
    if (!value) continue;
    const words = courtWords(value);
    const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));
    if (parts.some((part) => within(words, part.words))) continue;
    const covered = parts.findIndex((part) => within(part.words, words));
    if (covered < 0) {
      parts.push({ value, words });
      continue;
    }
    parts[covered] = { value, words };
    for (let i = parts.length - 1; i > covered; i--) if (within(parts[i].words, words)) parts.splice(i, 1);
  }
  return parts.map((part) => part.value);
}

/** Combina o juízo e os campos legados sem perder dados de registros existentes. */
export function formatMatterCourt(matter: {
  courtDivision?: string | null;
  courtBranch?: string | null;
  courtForum?: string | null;
}): string {
  return dedupeCourtParts([matter.courtDivision, matter.courtBranch, matter.courtForum]).join(' / ');
}
