import { FormScreen } from '@/components/FormScreen';
import { EmptyState } from '@/components/States';

/** Formulário aberto por um endereço guardado enquanto o escritório está só para consulta: diz por que não há campos. */
export function ReadOnlyForm({ title, submitLabel }: { title: string; submitLabel?: string }) {
  return (
    <FormScreen title={title} submitLabel={submitLabel} disabled onSubmit={() => undefined}>
      <EmptyState
        illustration="lock"
        title="Escritório em modo somente leitura"
        description="No momento, só é possível consultar."
      />
    </FormScreen>
  );
}
