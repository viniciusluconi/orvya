import { SpreadsheetImport } from '@/components/SpreadsheetImport';

const FIELDS = [
  { key: 'cnj', label: 'Número CNJ', required: true },
  { key: 'client', label: 'Cliente' },
  { key: 'document', label: 'CPF ou CNPJ do cliente' },
  { key: 'title', label: 'Título' },
];

/**
 * Importar processos por planilha de números CNJ (e cliente, se houver). Cada processo é vinculado ao tribunal, que
 * traz os dados e os andamentos.
 */
export function MatterImportModal({ onClose }: { onClose: () => void }) {
  return (
    <SpreadsheetImport
      title="Importar processos por planilha"
      endpoint="/matters/import"
      templateName="modelo-processos"
      fields={FIELDS}
      noun={{ one: 'processo', many: 'processos', imported: ['processo importado', 'processos importados'] }}
      invalidate={['matters', 'contacts']}
      maxLabel="5.000 processos"
      extraResult={(r) =>
        typeof r.monitored === 'number' ? (
          <p className="m-0 text-sm text-muted-foreground">
            {r.monitored === 1
              ? '1 vinculado ao tribunal: os dados e os andamentos chegam em instantes.'
              : `${r.monitored} vinculados ao tribunal: os dados e os andamentos chegam em instantes.`}
          </p>
        ) : null
      }
      onClose={onClose}
    />
  );
}
