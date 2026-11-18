import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Checkbox, EmptyState, Field, FormRow, Modal, Select, Table, Textarea, TextInput, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';

export interface Partner {
  id: string;
  code: string;
  name: string;
  kind: 'CAA' | 'SUBSECAO' | 'OUTRO';
  couponCode: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  conditions: string | null;
  isActive: boolean;
}

const KINDS = [{ value: 'CAA', label: 'Caixa de Assistência (CAA)' }, { value: 'SUBSECAO', label: 'Subseção da OAB' }, { value: 'OUTRO', label: 'Outra entidade' }];
const KIND_LABEL: Record<string, string> = { CAA: 'CAA', SUBSECAO: 'Subseção', OUTRO: 'Outra' };
const EMPTY: Omit<Partner, 'id'> = { code: '', name: '', kind: 'CAA', couponCode: '', contactName: '', contactEmail: '', contactPhone: '', conditions: '', isActive: true };

/**
 * Convênios com CAAs e subseções: o código vai no link (`?parceiro=`) e na página /convenios/{codigo} do site, e o
 * cupom do convênio é aplicado sozinho no checkout de quem chegou por ele. O resultado de cada convênio está no funil
 * acima, agrupado por convênio. As condições são decisão do dono.
 */
export function PartnersCard() {
  const perms = useSaPerms();
  const q = useQuery({ queryKey: ['sa', 'partners'], queryFn: ({ signal }) => api.get<{ items: Partner[] }>('/superadmin/partners', undefined, { signal }) });
  const [editing, setEditing] = useState<Partner | 'new' | null>(null);
  return (
    <Card title="Convênios" meta="CAAs, subseções e outras entidades. O link do convênio é orvya.net/convenios/CÓDIGO." action={perms.canWrite ? <Button size="sm" variant="outline" onClick={() => setEditing('new')}>Novo convênio</Button> : undefined}>
      <Table<Partner>
        caption="Convênios"
        rows={q.data?.items ?? []}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        onRowClick={perms.canWrite ? (r) => setEditing(r) : undefined}
        columns={[
          { key: 'name', header: 'Convênio', width: COLUMN_WIDTH.primary, render: (r) => r.name },
          { key: 'code', header: 'Código', width: COLUMN_WIDTH.code, render: (r) => <code>{r.code}</code> },
          { key: 'kind', header: 'Tipo', width: COLUMN_WIDTH.short, render: (r) => KIND_LABEL[r.kind] ?? r.kind },
          { key: 'coupon', header: 'Cupom', width: COLUMN_WIDTH.code, render: (r) => r.couponCode ?? '—' },
          { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: (r) => <Badge tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'Ativo' : 'Inativo'}</Badge> },
        ]}
        empty={<EmptyState compact illustration="search" title="Nenhum convênio cadastrado" />}
      />
      {editing && <PartnerModal partner={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function PartnerModal({ partner, onClose }: { partner: Partner | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const formId = useId();
  const [form, setForm] = useState<Omit<Partner, 'id'>>(partner ? { ...EMPTY, ...partner } : EMPTY);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm({ ...form, [key]: value });
  const save = useMutation({
    mutationFn: () => (partner ? api.put(`/superadmin/partners/${partner.id}`, form) : api.post('/superadmin/partners', form)),
    onMutate: () => toast.loading('Salvando o convênio…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Convênio salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'partners'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Modal open onClose={onClose} title={partner ? 'Editar convênio' : 'Novo convênio'} width={720}
      footer={<><Button variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" form={formId} loading={save.isPending}>Salvar</Button></>}>
      <form id={formId} className="stack-sm" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <FormRow>
          <Field label="Nome" required htmlFor="p-name"><TextInput id="p-name" value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Código" required htmlFor="p-code" hint="Vai no link: orvya.net/convenios/CÓDIGO."><TextInput id="p-code" value={form.code} maxLength={30} onChange={(e) => set('code', e.target.value.toUpperCase())} /></Field>
          <Field label="Tipo" htmlFor="p-kind"><Select id="p-kind" value={form.kind} onChange={(e) => set('kind', e.target.value as Partner['kind'])} options={KINDS} /></Field>
          <Field label="Cupom" htmlFor="p-coupon" hint="Crie antes em Planos › Cupons. Aplicado sozinho no checkout."><TextInput id="p-coupon" value={form.couponCode ?? ''} maxLength={30} onChange={(e) => set('couponCode', e.target.value.toUpperCase())} /></Field>
          <Field label="Contato" htmlFor="p-contact"><TextInput id="p-contact" value={form.contactName ?? ''} maxLength={120} onChange={(e) => set('contactName', e.target.value)} /></Field>
          <Field label="E-mail do contato" htmlFor="p-email"><TextInput id="p-email" type="email" value={form.contactEmail ?? ''} maxLength={160} onChange={(e) => set('contactEmail', e.target.value)} /></Field>
          <Field label="Telefone do contato" htmlFor="p-phone"><TextInput id="p-phone" value={form.contactPhone ?? ''} maxLength={30} onChange={(e) => set('contactPhone', e.target.value)} /></Field>
        </FormRow>
        <Field label="Condições do convênio" htmlFor="p-conditions" hint="Texto aprovado com a entidade, mostrado na página do convênio."><Textarea id="p-conditions" rows={4} maxLength={2000} value={form.conditions ?? ''} onChange={(e) => set('conditions', e.target.value)} /></Field>
        <Checkbox label="Convênio ativo" checked={form.isActive} onCheckedChange={(checked) => set('isActive', checked === true)} />
      </form>
    </Modal>
  );
}
