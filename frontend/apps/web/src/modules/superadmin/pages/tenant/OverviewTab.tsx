import { SectionAction } from '@/components/SectionAction';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, DescriptionList, Textarea, useToast } from '@orvya/ui';
import { formatCpfCnpj } from '@orvya/shared';
import { RemoteUpdateNotice } from '@/components/RemoteUpdateNotice';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { officeAddress, type TenantDetail } from '../../components/TenantActionModal';
import { OriginCard } from './OriginCard';

/**
 * Cadastro do escritório: dados (com o editar) e as observações internas. Uso e limites ficam em Plano e limites, a
 * assinatura em Assinatura e faturas e o histórico em Atividades, cada um num lugar só.
 */
export function OverviewTab({ t, onEdit }: { t: TenantDetail; onEdit: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const stored = t.internalNotes ?? '';
  const [notes, setNotes] = useState(stored);
  const saveNotes = useMutation({
    mutationFn: () => api.patch<TenantDetail>(`/superadmin/tenants/${t.id}`, { internalNotes: notes }),
    onMutate: () => toast.loading('Salvando observações…'),
    onSuccess: (saved, _v, id) => {
      editor.commit();
      // O campo volta a aceitar texto antes da releitura: o que ela trouxer já não é novidade.
      qc.setQueryData(['sa', 'tenant', t.id], saved);
      toast.success('Observações salvas.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard(notes, saveNotes.isPending, true, stored);
  const showStored = () => {
    if (notes === stored) return;
    editor.hydrate();
    setNotes(stored);
  };
  // Observação gravada por outra pessoa entra no campo enquanto não há texto por salvar.
  useEffect(() => {
    if (!editor.dirty) showStored();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o que está gravado muda
  }, [stored]);
  const a = officeAddress(t);
  const addr = [
    a.street,
    a.number,
    a.complement,
    a.district,
    a.city && `${a.city}${a.state ? `/${a.state}` : ''}`,
    a.zipCode,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <div className="grid-main-side">
      <div className="stack">
        <Card
          title="Dados do escritório"
          action={
            perms.canWrite && !t.deletedAt ? (
              <SectionAction label="Editar dados do escritório" onClick={onEdit} />
            ) : undefined
          }
        >
          <DescriptionList
            items={[
              ['Nome', t.name],
              ['Titular', t.owner?.name ?? 'Responsável pendente'],
              ['Contato do titular', t.owner?.email ?? '—'],
              ['CPF/CNPJ', t.document ? formatCpfCnpj(t.document) : '—'],
              ['E-mail', t.email],
              ['Telefone', t.phone],
              ['Endereço', addr || '—'],
              ['Site', t.website],
              ['OAB', t.oabNumber],
              ['CCM', t.ccm],
              ['Identificador dos links', t.slug],
            ]}
          />
        </Card>
      </div>
      <div className="stack">
        {perms.canClients && <OriginCard tenantId={t.id} />}
        <Card title="Observações internas">
          <RemoteUpdateNotice visible={editor.remoteChanged} onReview={() => void editor.close(showStored)} />
          <Textarea
            aria-label="Observações internas"
            rows={5}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={!perms.canWrite}
            readOnly={saveNotes.isPending}
            maxLength={2000}
          />
          {perms.canWrite && (
            <div className="mt-3 text-right">
              <Button
                size="sm"
                loading={saveNotes.isPending}
                onClick={() => saveNotes.mutate()}
                disabled={!editor.dirty}
              >
                Salvar
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
