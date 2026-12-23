import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo } from 'react';

/** Registro com o nome já conhecido, para o formulário abrir preenchido sem buscar de novo. */
export interface RecordRef {
  id: string;
  label: string;
}

/** De onde a pessoa partiu: o formulário abre ligado a estes registros. */
export interface RecordContext {
  matter?: RecordRef | null;
  consultation?: RecordRef | null;
  contact?: RecordRef | null;
  publication?: RecordRef | null;
}

/** Nome de cada registro nos endereços das telas: `processo=<id>&processoNome=<título>`. */
const PARAMS = {
  matter: 'processo',
  consultation: 'atendimento',
  contact: 'contato',
  publication: 'publicacao',
} as const;

const KINDS = Object.keys(PARAMS) as (keyof typeof PARAMS)[];

/**
 * Abre um formulário ligado ao registro de origem:
 *
 *   openForm('/atividades/nova', { matter: { id, label: title } }, { tipo: 'DEADLINE' });
 */
export function openForm(
  pathname: string,
  context: RecordContext = {},
  params: Record<string, string | null | undefined> = {},
) {
  router.push(formHref(pathname, context, params));
}

export function formHref(
  pathname: string,
  context: RecordContext = {},
  params: Record<string, string | null | undefined> = {},
): Href {
  const query = new URLSearchParams();
  for (const kind of KINDS) {
    const record = context[kind];
    if (!record) continue;
    query.set(PARAMS[kind], record.id);
    query.set(`${PARAMS[kind]}Nome`, record.label);
  }
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  const text = query.toString();
  return (text ? `${pathname}?${text}` : pathname) as Href;
}

/** Registros de origem lidos do endereço da tela. Sem o nome (atalho de fora), `label` vem vazio. */
export function useRecordContext(): RecordContext {
  const params = useLocalSearchParams<Record<string, string>>();
  const key = JSON.stringify(KINDS.map((kind) => [params[PARAMS[kind]], params[`${PARAMS[kind]}Nome`]]));
  return useMemo(() => {
    const values = JSON.parse(key) as [string | null, string | null][];
    return Object.fromEntries(
      KINDS.map((kind, index) => {
        const [id, label] = values[index];
        return [kind, id ? { id, label: label ?? '' } : null];
      }),
    );
  }, [key]);
}

/**
 * Seção aberta de uma tela de detalhe, guardada no endereço (`?secao=comentarios`): um aviso tocado abre direto na seção
 * certa, inclusive com a tela já aberta.
 */
export function useSection<T extends string>(sections: readonly T[], initial: T): [T, (section: T) => void] {
  const { secao } = useLocalSearchParams<{ secao?: string }>();
  const current = sections.find((section) => section === secao) ?? initial;
  return [current, (section) => router.setParams({ secao: section })];
}
