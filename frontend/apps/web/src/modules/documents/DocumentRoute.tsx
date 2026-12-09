import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { QuickAddKind } from '@/app/quickAdd';
import DocumentFormModal from './DocumentFormModal';
import DocumentsPage from './DocumentsPage';

/** Links diretos preservam o contexto do processo, atendimento ou pessoa. */
export default function DocumentRoute({ kind }: { kind: QuickAddKind }) {
  const navigate = useNavigate();
  const { id } = useParams();
  const [query] = useSearchParams();
  return (
    <>
      <DocumentsPage />
      <DocumentFormModal
        kind={kind}
        context={{
          editId: id,
          matterId: query.get('matterId') || query.get('processo') || undefined,
          consultationId: query.get('consultationId') || undefined,
          contactId: query.get('contactId') || query.get('pessoa') || undefined,
        }}
        onClose={() => navigate('/app/documents')}
      />
    </>
  );
}
