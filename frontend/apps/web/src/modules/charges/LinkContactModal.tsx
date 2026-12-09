import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCpfCnpj } from '@orvya/shared';
import {
  Autocomplete,
  Banner,
  Button,
  Field,
  FormStack,
  Modal,
  RadioGroup,
  Spinner,
  useToast,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import type { ChargeContactCandidates, ChargeContactLinked, ChargeRow } from './api';

const OTHER = 'other';

/**
 * Vincular ao cadastro de contatos: o pagador da cobrança e os contatos com o mesmo CPF/CNPJ. Com mais de um
 * (duplicidade), oferece mesclar os cadastros; sem nenhum, cadastrar o contato com os dados do pagador. Na Efí, as
 * demais cobranças do mesmo pagador entram junto e as próximas chegam vinculadas; no Asaas, o vínculo é do cliente do
 * provedor (todas as cobranças dele).
 */
export function LinkContactModal({
  accountId,
  charge,
  onClose,
}: {
  accountId: string;
  charge: Pick<ChargeRow, 'id' | 'customerName'> | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const open = !!charge;
  const path = charge ? `/financial/charges/${encodeURIComponent(charge.id)}/contact` : '';
  const q = useQuery({
    queryKey: ['financial', 'charges', 'contact', accountId, charge?.id],
    queryFn: ({ signal }) => api.get<ChargeContactCandidates>(path, { accountId }, { signal }),
    enabled: open,
  });
  const [choice, setChoice] = useState('');
  const [other, setOther] = useState<AcOption | null>(null);
  useEffect(() => {
    if (!q.data) return;
    const { candidates, linked } = q.data;
    setChoice(
      linked?.id && candidates.some((c) => c.id === linked.id)
        ? linked.id
        : candidates.length === 1
          ? candidates[0].id
          : candidates.length
            ? ''
            : OTHER,
    );
    setOther(null);
  }, [q.data]);
  const done = (r: ChargeContactLinked) => {
    qc.invalidateQueries({ queryKey: ['financial', 'charges'] });
    toast.success(
      r.created
        ? `${r.contact.name} cadastrado nos contatos e vinculado à cobrança.`
        : `Cobrança vinculada a ${r.contact.name}.`,
      r.linked > 1
        ? { description: `${r.linked} cobranças do mesmo pagador ficaram com o contato.` }
        : undefined,
    );
    onClose();
  };
  const link = useMutation({
    mutationFn: (contactId: string) => api.post<ChargeContactLinked>(path, { accountId, contactId }),
    onSuccess: done,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const create = useMutation({
    mutationFn: () => api.post<ChargeContactLinked>(`${path}/new`, { accountId }),
    onSuccess: done,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const data = q.data;
  const document = data?.payer.document ?? null;
  const docLabel = document ? (document.length === 14 ? 'CNPJ' : 'CPF') : 'CPF/CNPJ';
  const contactId = choice === OTHER ? (other?.id ?? '') : choice;
  const busy = link.isPending || create.isPending;
  const payer = [
    data?.payer.name ?? charge?.customerName,
    document ? `${docLabel} ${formatCpfCnpj(document)}` : null,
    data?.payer.email,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Vincular ao cadastro de contatos"
      smallTitle
      size="medium"
      footer={
        <ModalActions
          onCancel={onClose}
          confirmLabel="Vincular"
          onConfirm={() => link.mutate(contactId)}
          loading={link.isPending}
          disabled={!contactId || busy || contactId === data?.linked?.id}
        />
      }
    >
      {q.isLoading ? (
        <Spinner label="Procurando contatos com o mesmo CPF/CNPJ…" />
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : data ? (
        <FormStack>
          <div className="rounded-lg bg-muted px-4 py-3 text-sm">
            <span className="text-muted-foreground">Pagador na cobrança</span>
            <p className="m-0 mt-0.5 [overflow-wrap:anywhere]">{payer || 'Sem dados do pagador'}</p>
          </div>
          {data.linked && (
            <p className="m-0 text-sm">
              Vinculada a{' '}
              <Link to={`/app/contacts/${data.linked.id}/data`} className="text-primary-text hover:underline">
                {data.linked.name}
              </Link>
              . Escolha outro contato para trocar o vínculo.
            </p>
          )}
          {data.duplicate && (
            <Banner
              tone="warning"
              title={`${data.candidates.length} contatos com este ${docLabel}`}
              action={
                <Button size="sm" variant="outline" asChild>
                  <Link to={`/app/contacts/merge?ids=${data.candidates.map((c) => c.id).join(',')}`}>
                    Mesclar contatos
                  </Link>
                </Button>
              }
            >
              Com cadastros duplicados, as cobranças não são vinculadas sozinhas. Mescle os contatos ou
              escolha abaixo o desta cobrança: a escolha também vale para as próximas cobranças deste pagador.
            </Banner>
          )}
          {data.candidates.length === 0 && (
            <Banner
              tone="info"
              title={
                document
                  ? `Nenhum contato com o ${docLabel} ${formatCpfCnpj(document)}`
                  : 'A cobrança não traz o CPF/CNPJ do pagador'
              }
              action={
                document && data.payer.name ? (
                  <Button
                    size="sm"
                    loading={create.isPending}
                    disabled={busy}
                    onClick={() => create.mutate()}
                  >
                    Cadastrar contato
                  </Button>
                ) : undefined
              }
            >
              {document && data.payer.name
                ? `Cadastre ${data.payer.name} com os dados da cobrança ou procure outro contato.`
                : 'Procure o contato desta cobrança.'}
            </Banner>
          )}
          <Field label="Contato">
            <RadioGroup
              name="charge-contact"
              vertical
              value={choice}
              onChange={setChoice}
              options={[
                ...data.candidates.map((c) => ({
                  value: c.id,
                  label: `${c.name}${c.email ? ` · ${c.email}` : ''}`,
                })),
                { value: OTHER, label: data.candidates.length ? 'Outro contato' : 'Procurar um contato' },
              ]}
            />
          </Field>
          {choice === OTHER && (
            <Field label="Procurar contato">
              <Autocomplete
                aria-label="Procurar contato"
                value={other}
                onChange={setOther}
                load={suggest('contact')}
                placeholder="Nome, CPF ou CNPJ"
              />
            </Field>
          )}
        </FormStack>
      ) : null}
    </Modal>
  );
}
