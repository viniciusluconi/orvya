import { useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Checkbox,
  EmptyState,
  Field,
  Icon,
  Modal,
  Select,
  Skeleton,
  Textarea,
  TextInput,
  useToast,
  ModalActions,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { AddButton } from '@/components/AddButton';
import { ErrorCard, useSaPerms } from '../../ui';
import { EntityCard, ENTITY_CARD_GRID } from '../../kit';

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

const KINDS = [
  { value: 'CAA', label: 'Caixa de Assistência (CAA)' },
  { value: 'SUBSECAO', label: 'Subseção da OAB' },
  { value: 'OUTRO', label: 'Outra entidade' },
];
const KIND_FULL: Record<string, string> = {
  CAA: 'Caixa de Assistência (CAA)',
  SUBSECAO: 'Subseção da OAB',
  OUTRO: 'Outra entidade',
};
const EMPTY: Omit<Partner, 'id'> = {
  code: '',
  name: '',
  kind: 'CAA',
  couponCode: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  conditions: '',
  isActive: true,
};

/**
 * Convênios com CAAs e subseções: o código vai no link (`?parceiro=`) e na página /convenios/{codigo} do site, e o
 * cupom do convênio é aplicado sozinho no checkout de quem chegou por ele. O resultado de cada convênio está em
 * Aquisição, agrupado por convênio. O botão Adicionar convênio do cabeçalho abre o formulário por `?new=partner`. As condições são decisão do dono.
 */
export function PartnersTab() {
  const perms = useSaPerms();
  const q = useQuery({
    queryKey: ['sa', 'partners'],
    queryFn: ({ signal }) => api.get<{ items: Partner[] }>('/superadmin/partners', undefined, { signal }),
  });
  const [params, setParams] = useSearchParams();
  const [editingState, setEditingState] = useState<Partner | null>(null);
  const creating = params.get('new') === 'partner';
  const editing: Partner | 'new' | null = creating ? 'new' : editingState;
  const setEditing = (value: Partner | 'new' | null) => {
    if (value === 'new' || (value === null && creating))
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value === 'new') next.set('new', 'partner');
          else next.delete('new');
          return next;
        },
        { replace: true },
      );
    setEditingState(value === 'new' ? null : value);
  };
  return (
    <>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <div className={ENTITY_CARD_GRID}>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} height={190} />
          ))}
        </div>
      ) : !q.data?.items.length ? (
        <EmptyState
          illustration="search"
          title="Nenhum convênio cadastrado"
          action={
            perms.canWrite ? (
              <AddButton label="Adicionar convênio" onClick={() => setEditing('new')} />
            ) : undefined
          }
        />
      ) : (
        <ul aria-label="Convênios" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
          {q.data.items.map((r) => (
            <li key={r.id} className="min-w-0">
              <EntityCard
                title={r.name}
                icon={<Icon name="building" />}
                iconActive={r.isActive}
                description={KIND_FULL[r.kind] ?? r.kind}
                onOpen={perms.canWrite ? () => setEditing(r) : undefined}
                menu={perms.canWrite ? [{ label: 'Editar', onClick: () => setEditing(r) }] : undefined}
                status={
                  <Badge tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'Ativo' : 'Inativo'}</Badge>
                }
                facts={[
                  { label: 'Código', value: <code className="text-xs">{r.code}</code> },
                  {
                    label: 'Cupom',
                    value: r.couponCode ? <code className="text-xs">{r.couponCode}</code> : '—',
                  },
                  {
                    label: 'Contato',
                    value: (
                      <span
                        title={
                          [r.contactName, r.contactEmail, r.contactPhone].filter(Boolean).join(' · ') ||
                          undefined
                        }
                      >
                        {r.contactName || r.contactEmail || '—'}
                      </span>
                    ),
                  },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <PartnerModal
          key={editing === 'new' ? 'new' : editing.id}
          partner={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function PartnerModal({ partner, onClose }: { partner: Partner | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const formId = useId();
  const [form, setForm] = useState<Omit<Partner, 'id'>>(partner ? { ...EMPTY, ...partner } : EMPTY);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm({ ...form, [key]: value });
  const save = useMutation({
    mutationFn: () =>
      partner ? api.put(`/superadmin/partners/${partner.id}`, form) : api.post('/superadmin/partners', form),
    onMutate: () => toast.loading('Salvando o convênio…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Convênio salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'partners'] });
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="wide"
      title={partner ? 'Editar convênio' : 'Novo convênio'}
      footer={
        <ModalActions onCancel={onClose} confirmLabel="Salvar" form={formId} loading={save.isPending} />
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <section aria-label="Entidade" className="flex flex-col gap-4">
          <h3 className="m-0 text-sm font-semibold">Entidade</h3>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
            <Field label="Nome" required htmlFor="p-name">
              <TextInput
                id="p-name"
                value={form.name}
                maxLength={120}
                placeholder="CAA do Paraná"
                onChange={(e) => set('name', e.target.value)}
              />
            </Field>
            <Field label="Tipo" htmlFor="p-kind">
              <Select
                id="p-kind"
                value={form.kind}
                onChange={(e) => set('kind', e.target.value as Partner['kind'])}
                options={KINDS}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,14rem)]">
            <Field label="Código" required htmlFor="p-code" hint="Vai no link: orvya.net/convenios/CÓDIGO.">
              <TextInput
                id="p-code"
                value={form.code}
                maxLength={30}
                placeholder="CAAPR"
                onChange={(e) => set('code', e.target.value.toUpperCase())}
              />
            </Field>
            <Field label="Cupom" htmlFor="p-coupon" hint="Crie antes na aba Cupons.">
              <TextInput
                id="p-coupon"
                value={form.couponCode ?? ''}
                maxLength={30}
                placeholder="Opcional"
                onChange={(e) => set('couponCode', e.target.value.toUpperCase())}
              />
            </Field>
          </div>
        </section>
        <section aria-label="Contato na entidade" className="flex flex-col gap-4">
          <h3 className="m-0 text-sm font-semibold">Contato na entidade</h3>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,11rem)]">
            <Field label="Nome" htmlFor="p-contact">
              <TextInput
                id="p-contact"
                value={form.contactName ?? ''}
                maxLength={120}
                onChange={(e) => set('contactName', e.target.value)}
              />
            </Field>
            <Field label="E-mail" htmlFor="p-email">
              <TextInput
                id="p-email"
                type="email"
                value={form.contactEmail ?? ''}
                maxLength={160}
                onChange={(e) => set('contactEmail', e.target.value)}
              />
            </Field>
            <Field label="Telefone" htmlFor="p-phone">
              <TextInput
                id="p-phone"
                inputMode="tel"
                value={form.contactPhone ?? ''}
                maxLength={30}
                placeholder="(41) 99999-0000"
                onChange={(e) => set('contactPhone', e.target.value)}
              />
            </Field>
          </div>
        </section>
        <section aria-label="Condições" className="flex flex-col gap-4">
          <h3 className="m-0 text-sm font-semibold">Condições</h3>
          <Field
            label="Condições do convênio"
            htmlFor="p-conditions"
            hint="Texto aprovado com a entidade, mostrado na página do convênio."
          >
            <Textarea
              id="p-conditions"
              rows={5}
              maxLength={2000}
              value={form.conditions ?? ''}
              onChange={(e) => set('conditions', e.target.value)}
            />
          </Field>
        </section>
        <div className="border-t border-border pt-4">
          <Checkbox
            label="Convênio ativo"
            checked={form.isActive}
            onCheckedChange={(checked) => set('isActive', checked === true)}
          />
        </div>
      </form>
    </Modal>
  );
}
