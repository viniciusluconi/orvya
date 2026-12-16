import { SpreadsheetImport } from '@/components/SpreadsheetImport';

const FIELDS = [
  { key: 'name', label: 'Nome', required: true },
  { key: 'kind', label: 'Tipo (PF ou PJ)' },
  { key: 'isClient', label: 'Cliente (sim ou não)' },
  { key: 'document', label: 'CPF ou CNPJ' },
  { key: 'email', label: 'E-mail' },
  { key: 'phone', label: 'Telefone' },
];

/** Importar planilha de contatos (CSV ou XLSX), com o mapeamento das colunas. */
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
      onClose={onClose}
    />
  );
}
