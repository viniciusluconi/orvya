import { Link } from 'react-router-dom';
import { Banner } from '@orvya/ui';
import { SpreadsheetImport } from '@/components/SpreadsheetImport';
import { matchText, type DuplicateMatch } from './DuplicateWarning';

const FIELDS = [
  { key: 'name', label: 'Nome', required: true },
  { key: 'kind', label: 'Tipo (PF ou PJ)' },
  { key: 'isClient', label: 'Cliente (sim ou não)' },
  { key: 'document', label: 'CPF ou CNPJ' },
  { key: 'email', label: 'E-mail' },
  { key: 'phone', label: 'Telefone' },
];

/** Linhas cadastradas mesmo assim, com documento, e-mail ou telefone de outro contato (aviso). */
type ImportDuplicate = {
  line: number;
  contactId: string | null;
  name: string;
  matches: DuplicateMatch['matches'];
};

function Duplicates({ items }: { items?: ImportDuplicate[] }) {
  if (!items?.length) return null;
  return (
    <Banner tone="warning" title="Possíveis repetidos">
      <ul className="m-0 max-h-[160px] list-none overflow-auto p-0 text-sm">
        {items.map((d) => (
          <li key={d.line}>
            Linha {d.line}: {matchText(d.matches)} de{' '}
            {d.contactId ? (
              <Link to={`/app/contacts/${d.contactId}/data`} target="_blank" rel="noopener">
                {d.name}
              </Link>
            ) : (
              `${d.name} (linha anterior)`
            )}
            .
          </li>
        ))}
      </ul>
      <Link to="/app/contacts/duplicates">Ver possíveis duplicados</Link>
    </Banner>
  );
}

/** Importar planilha de contatos (CSV ou XLSX), com o mapeamento das colunas e o aviso de possíveis repetidos. */
export function ImportModal({ onClose }: { onClose: () => void }) {
  return (
    <SpreadsheetImport
      title="Importar planilha de contatos"
      endpoint="/contacts/import"
      templateName="modelo-contatos"
      fields={FIELDS}
      noun={{ one: 'contato', many: 'contatos', imported: ['contato importado', 'contatos importados'] }}
      invalidate={['contacts']}
      maxLabel="5.000 contatos"
      extraResult={(result) => <Duplicates items={result.duplicates as ImportDuplicate[] | undefined} />}
      onClose={onClose}
    />
  );
}
