import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner } from '@orvya/ui';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/useDebounced';

export interface DuplicateMatch {
  id: string;
  name: string;
  matches: ('document' | 'email' | 'phone')[];
}

const MATCH_LABEL: Record<DuplicateMatch['matches'][number], string> = {
  document: 'o mesmo CPF/CNPJ',
  email: 'o mesmo e-mail',
  phone: 'o mesmo telefone',
};

/** "o mesmo CPF/CNPJ e o mesmo e-mail". */
export function matchText(matches: DuplicateMatch['matches']): string {
  const parts = matches.map((m) => MATCH_LABEL[m]);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`
    : (parts[0] ?? '');
}

/**
 * Aviso, sem bloquear, quando o CPF/CNPJ, o e-mail ou o telefone do cadastro já são de outro contato, com o link para
 * ele. Consulta enquanto a pessoa digita (com uma pequena espera).
 */
export function DuplicateWarning({
  document,
  email,
  phone,
  excludeId,
}: {
  document?: string;
  email?: string;
  phone?: string;
  excludeId?: string;
}) {
  const params = useDebounced(
    JSON.stringify({ document: document || undefined, email: email || undefined, phone: phone || undefined }),
    500,
  );
  const parsed = JSON.parse(params) as Record<string, string | undefined>;
  const any = !!(parsed.document || parsed.email || parsed.phone);
  const q = useQuery({
    queryKey: ['contacts', 'duplicates', params, excludeId],
    queryFn: ({ signal }) =>
      api.get<DuplicateMatch[]>('/contacts/duplicates', { ...parsed, excludeId }, { signal }),
    enabled: any,
    staleTime: 30_000,
  });
  const found = any && Array.isArray(q.data) ? q.data : [];
  if (!found.length) return null;
  return (
    <Banner tone="warning" title="Pode ser um contato repetido" className="mb-4">
      <ul className="m-0 list-none p-0">
        {found.map((d) => (
          <li key={d.id}>
            <Link to={`/app/contacts/${d.id}/data`} target="_blank" rel="noopener">
              {d.name}
            </Link>{' '}
            já tem {matchText(d.matches)}. Você pode salvar mesmo assim ou mesclar depois.
          </li>
        ))}
      </ul>
    </Banner>
  );
}
