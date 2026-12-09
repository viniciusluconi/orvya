import {
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
  TableCell as MatrixCell,
} from '@orvya/ui/shadcn/table';
import { ErrorCard } from '@/components/ErrorCard';
import { Radio } from '@orvya/ui';
import { TableSurface } from '@orvya/ui';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, EmptyState, PageHeader, PageLoading, useConfirm, useToast } from '@orvya/ui';
import { CONTACT_MERGE_FIELDS, MARITAL_STATUS_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { docLabel, type Contact } from './types';

const show = (c: Contact, key: string): string => {
  const v = (c as unknown as Record<string, unknown>)[key];
  switch (key) {
    case 'kind':
      return c.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica';
    case 'isClient':
      return c.isClient ? 'Cliente' : 'Contato';
    case 'birthDate':
      return date(c.birthDate);
    case 'maritalStatus':
      return c.maritalStatus
        ? (MARITAL_STATUS_LABEL[c.maritalStatus as keyof typeof MARITAL_STATUS_LABEL] ?? c.maritalStatus)
        : '';
    case 'documents':
      return docLabel(c.documents);
    case 'bankAccount':
      return c.bankAccount
        ? [c.bankAccount.bank, c.bankAccount.agency, c.bankAccount.account, c.bankAccount.pix]
            .filter(Boolean)
            .join(' · ')
        : '';
    default:
      return v === null || v === undefined ? '' : String(v);
  }
};

/** Mesclar contatos: escolher o contato mantido e o valor de cada campo (doc 01 §3.7). */
export default function ContactMergePage() {
  const [sp] = useSearchParams();
  const ids = useMemo(() => (sp.get('ids') ?? '').split(',').filter(Boolean), [sp]);
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['contacts', 'detail', id],
      enabled: ids.length <= 10,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<Contact>(`/contacts/${id}`, undefined, { signal }),
    })),
  });
  const contacts = results.map((r) => r.data).filter(Boolean) as Contact[];
  const loading = results.some((r) => r.isLoading);
  const [keepId, setKeepId] = useState<string>('');
  const [choices, setChoices] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!keepId && contacts.length) setKeepId(contacts[0].id);
  }, [contacts, keepId]);

  const merge = useMutation({
    mutationFn: () => {
      const fieldChoices: Record<string, string> = {};
      for (const f of CONTACT_MERGE_FIELDS) fieldChoices[f.key] = choices[f.key] ?? keepId;
      return api.post<{ contact: Contact }>('/contacts/merge', {
        keepId,
        mergeIds: contacts.map((c) => c.id).filter((x) => x !== keepId),
        fieldChoices,
      });
    },
    onMutate: () => toast.loading('Mesclando contatos…'),
    onSuccess: (r, _v, id) => {
      toast.success('Os contatos foram mesclados.', { id });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      navigate(`/app/contacts/${r.contact.id}/data`);
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  if (ids.length < 2)
    return (
      <EmptyState
        illustration="contacts"
        title="Selecione ao menos 2 contatos"
        description="Marque os duplicados na lista e use Mesclar contatos."
        action={<Button onClick={() => navigate('/app/contacts')}>Ir para contatos</Button>}
      />
    );
  if (ids.length > 10)
    return (
      <EmptyState
        illustration="contacts"
        title="Selecione no máximo 10 contatos"
        description="Volte à lista e revise a seleção."
        action={<Button onClick={() => navigate('/app/contacts')}>Voltar para contatos</Button>}
      />
    );
  if (loading) return <PageLoading />;
  const failed = results.find((r) => r.isError);
  if (failed)
    return (
      <ErrorCard
        error={failed.error}
        onRetry={() => {
          results.filter((r) => r.isError).forEach((r) => void r.refetch());
        }}
      />
    );
  if (contacts.length < 2)
    return (
      <EmptyState
        illustration="not-found"
        title="Contatos não encontrados"
        description="Algum dos contatos selecionados foi excluído."
      />
    );

  const fields = CONTACT_MERGE_FIELDS.filter((f) => contacts.some((c) => show(c, f.key)));
  return (
    <>
      <PageHeader title="Mesclar contatos" />
      <div className="stack">
        <Banner tone="gray">
          Escolha o contato mantido e o valor de cada campo. Telefones, e-mails, sites e endereços de todos se
          somam; processos, atendimentos, documentos, honorários, despesas e lançamentos passam para o contato
          mantido, e os demais são excluídos.
        </Banner>
        <div className="min-w-0 overflow-x-auto">
          <TableSurface
            compact
            caption="Comparação dos contatos"
            className="[&_td]:border-b [&_td]:border-border [&_td]:p-2 [&_td]:text-left [&_td]:align-top [&_td]:text-sm [&_th]:border-b [&_th]:border-border [&_th]:p-2 [&_th]:text-left [&_th]:align-top"
          >
            <MatrixHeader>
              <MatrixRow>
                <MatrixHead scope="col">Campo</MatrixHead>
                {contacts.map((c) => (
                  <MatrixHead scope="col" key={c.id}>
                    {c.name}
                  </MatrixHead>
                ))}
              </MatrixRow>
            </MatrixHeader>
            <MatrixBody>
              <MatrixRow>
                <MatrixCell>
                  <strong>Contato mantido</strong>
                </MatrixCell>
                {contacts.map((c) => (
                  <MatrixCell key={c.id}>
                    <label className="row">
                      <Radio
                        name="keep"
                        value={c.id}
                        checked={keepId === c.id}
                        onCheckedChange={() => setKeepId(c.id)}
                        aria-label={`Manter este contato: ${c.name}`}
                      />
                      Manter este
                    </label>
                  </MatrixCell>
                ))}
              </MatrixRow>
              {fields.map((f) => (
                <MatrixRow key={f.key}>
                  <MatrixCell>{f.label}</MatrixCell>
                  {contacts.map((c) => {
                    const v = show(c, f.key);
                    const chosen = (choices[f.key] ?? keepId) === c.id;
                    return (
                      <MatrixCell key={c.id}>
                        <label className="row" style={{ alignItems: 'flex-start' }}>
                          <Radio
                            name={`f-${f.key}`}
                            value={c.id}
                            checked={chosen}
                            onCheckedChange={() => setChoices((x) => ({ ...x, [f.key]: c.id }))}
                            aria-label={`${f.label}: ${v || 'Vazio'} (${c.name})`}
                          />
                          <span>{v || <span className="muted">—</span>}</span>
                        </label>
                      </MatrixCell>
                    );
                  })}
                </MatrixRow>
              ))}
              <MatrixRow>
                <MatrixCell>Telefones / e-mails</MatrixCell>
                {contacts.map((c) => (
                  <MatrixCell key={c.id}>
                    {c.phones.map((p) => p.number).join(', ') || '—'}
                    <br />
                    <span className="muted">{c.emails.map((e) => e.address).join(', ')}</span>
                  </MatrixCell>
                ))}
              </MatrixRow>
            </MatrixBody>
          </TableSurface>
        </div>
        <div className="form-actions">
          <Button variant="link" onClick={() => navigate('/app/contacts')}>
            Cancelar
          </Button>
          <Button
            loading={merge.isPending}
            onClick={async () => {
              const keep = contacts.find((c) => c.id === keepId);
              if (
                await confirm({
                  title: 'Mesclar contatos',
                  message: `Os ${contacts.length} contatos serão mesclados em "${keep?.name}". Esta ação não pode ser desfeita.`,
                  confirmLabel: 'Mesclar',
                  danger: true,
                })
              )
                merge.mutate();
            }}
          >
            Mesclar contatos
          </Button>
        </div>
      </div>
    </>
  );
}
