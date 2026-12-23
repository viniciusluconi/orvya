import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DescriptionList,
  Field,
  FormRow,
  IconButton,
  Icon,
  MaskedInput,
  Modal,
  ModalActions,
  Select,
  TextInput,
  useToast,
} from '@orvya/ui';
import { cleanCpfCnpj, formatCpfCnpj } from '@orvya/shared';
import { SectionAction } from '@/components/SectionAction';
import { api, errorMessage } from '@/lib/api';
import { useEditorGuard } from '@/lib/useEditorGuard';

export interface LegalSigner {
  name: string;
  oab: string;
  signs: 'ALL' | 'WHEN_INDICATED';
}

export interface LegalProfile {
  signers: LegalSigner[];
  signatureRule: string;
  proxyLetterSigner: string;
  defaultProxy: { name: string; cpf: string };
  payoutAccount: { bank: string; agency: string; account: string; beneficiary: string; document: string };
}

/** Os campos do escritório que a base jurídica do Assistente usa nas peças (Configurações › Escritório). */
export interface OfficeLegal {
  name: string;
  address: { city?: string } | null;
  legalName?: string | null;
  piecesCity?: string | null;
  legalProfile?: Partial<LegalProfile> | null;
}

const EMPTY: LegalProfile = {
  signers: [],
  signatureRule: '',
  proxyLetterSigner: '',
  defaultProxy: { name: '', cpf: '' },
  payoutAccount: { bank: '', agency: '', account: '', beneficiary: '', document: '' },
};

const profileOf = (p: Partial<LegalProfile> | null | undefined): LegalProfile => ({
  signers: p?.signers ?? [],
  signatureRule: p?.signatureRule ?? '',
  proxyLetterSigner: p?.proxyLetterSigner ?? '',
  defaultProxy: { ...EMPTY.defaultProxy, ...(p?.defaultProxy ?? {}) },
  payoutAccount: { ...EMPTY.payoutAccount, ...(p?.payoutAccount ?? {}) },
});

const SIGNS = [
  { value: 'ALL', label: 'Assina todas' },
  { value: 'WHEN_INDICATED', label: 'Só quando indicado' },
];

const orDash = (v: string | null | undefined) => (v && v.trim() ? v : null);

/**
 * Peças e assinaturas: razão social, cidade das peças, signatários, regra de assinatura, preposto padrão e conta para
 * alvará. O Assistente usa esses dados nas peças; campo vazio, ele pergunta.
 */
export function OfficeLegalCard({ office }: { office: OfficeLegal }) {
  const [edit, setEdit] = useState(false);
  const p = profileOf(office.legalProfile);
  const account = p.payoutAccount;
  const accountText = [
    account.bank,
    account.agency && `Ag. ${account.agency}`,
    account.account && `Conta ${account.account}`,
    account.beneficiary,
    account.document && formatCpfCnpj(account.document),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <Card
        title="Peças e assinaturas (Assistente)"
        // Marca do Assistente em 24 px e no roxo do Assistente (12/12/2026): o cartão põe os ícones do título em 20 px.
        icon={
          <Icon
            name="captain"
            className="size-6! text-(--identity-captain-violet) dark:text-(--identity-captain-violet-dark) [&>svg]:size-full!"
          />
        }
        meta="O Assistente usa estes dados ao redigir peças e documentos. Campo vazio, ele pergunta antes de usar."
        className="h-full"
        action={<SectionAction label="Editar peças e assinaturas" onClick={() => setEdit(true)} />}
      >
        <DescriptionList
          items={[
            ['Razão social', orDash(office.legalName)],
            [
              'Cidade das peças',
              orDash(office.piecesCity) ??
                (office.address?.city ? `${office.address.city} (cidade da sede)` : null),
            ],
            [
              'Signatários',
              p.signers.length
                ? p.signers
                    .map(
                      (s) =>
                        `${s.name}${s.oab ? ` — ${s.oab}` : ''}${s.signs === 'WHEN_INDICATED' ? ' (só quando indicado)' : ''}`,
                    )
                    .join('; ')
                : null,
            ],
            ['Regra de assinatura', orDash(p.signatureRule) ?? 'Todos os signatários, lado a lado'],
            ['Carta de preposição', orDash(p.proxyLetterSigner)],
            [
              'Preposto padrão',
              p.defaultProxy.name
                ? `${p.defaultProxy.name}${p.defaultProxy.cpf ? ` · CPF ${formatCpfCnpj(p.defaultProxy.cpf)}` : ''}`
                : null,
            ],
            ['Conta para alvará', orDash(accountText)],
          ]}
        />
      </Card>
      {edit && <OfficeLegalModal office={office} onClose={() => setEdit(false)} />}
    </>
  );
}

function OfficeLegalModal({ office, onClose }: { office: OfficeLegal; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const formId = useId();
  const [legalName, setLegalName] = useState(office.legalName ?? '');
  const [piecesCity, setPiecesCity] = useState(office.piecesCity ?? '');
  const [p, setP] = useState<LegalProfile>(() => profileOf(office.legalProfile));
  const save = useMutation({
    mutationFn: () =>
      api.put('/office/legal', {
        legalName,
        piecesCity,
        legalProfile: {
          ...p,
          signers: p.signers.filter((s) => s.name.trim()),
          defaultProxy: { ...p.defaultProxy, cpf: cleanCpfCnpj(p.defaultProxy.cpf) },
          payoutAccount: { ...p.payoutAccount, document: cleanCpfCnpj(p.payoutAccount.document) },
        },
      }),
    onMutate: () => toast.loading('Salvando…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Peças e assinaturas atualizadas.', { id });
      qc.invalidateQueries({ queryKey: ['office'] });
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard({ legalName, piecesCity, p }, save.isPending);
  const requestClose = () => editor.close(onClose);
  const setSigner = (i: number, patch: Partial<LegalSigner>) =>
    setP((x) => ({ ...x, signers: x.signers.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const setAccount = (patch: Partial<LegalProfile['payoutAccount']>) =>
    setP((x) => ({ ...x, payoutAccount: { ...x.payoutAccount, ...patch } }));
  return (
    <Modal
      open
      onClose={requestClose}
      size="wide"
      title="Peças e assinaturas"
      footer={
        <ModalActions onCancel={requestClose} confirmLabel="Salvar" form={formId} loading={save.isPending} />
      }
    >
      <form
        id={formId}
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FormRow>
          <Field label="Razão social" htmlFor="ol-legal-name">
            <TextInput id="ol-legal-name" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          </Field>
          <Field
            label="Cidade das peças"
            htmlFor="ol-city"
            hint={`Em "Cidade, 11 de dezembro de 2026". Vazia, vale a cidade da sede${office.address?.city ? ` (${office.address.city})` : ''}.`}
          >
            <TextInput id="ol-city" value={piecesCity} onChange={(e) => setPiecesCity(e.target.value)} />
          </Field>
        </FormRow>
        <h3 className="mt-4 mb-0">Advogados signatários</h3>
        {p.signers.map((s, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field label="Nome" htmlFor={`ol-s-name-${i}`} className="min-w-52 flex-1">
              <TextInput
                id={`ol-s-name-${i}`}
                value={s.name}
                onChange={(e) => setSigner(i, { name: e.target.value })}
              />
            </Field>
            <Field label="OAB" htmlFor={`ol-s-oab-${i}`} className="w-40">
              <TextInput
                id={`ol-s-oab-${i}`}
                value={s.oab}
                placeholder="OAB/PR 00.000"
                onChange={(e) => setSigner(i, { oab: e.target.value })}
              />
            </Field>
            <Field label="Assina" htmlFor={`ol-s-signs-${i}`} className="w-48">
              <Select
                id={`ol-s-signs-${i}`}
                value={s.signs}
                options={SIGNS}
                onChange={(e) => setSigner(i, { signs: e.target.value as LegalSigner['signs'] })}
              />
            </Field>
            <IconButton
              label="Remover signatário"
              onClick={() => setP((x) => ({ ...x, signers: x.signers.filter((_, j) => j !== i) }))}
            >
              <Icon name="trash-alt" />
            </IconButton>
          </div>
        ))}
        {p.signers.length < 10 && (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setP((x) => ({ ...x, signers: [...x.signers, { name: '', oab: '', signs: 'ALL' }] }))
              }
            >
              Adicionar signatário
            </Button>
          </div>
        )}
        <FormRow>
          <Field
            label="Regra de assinatura"
            htmlFor="ol-rule"
            hint="Vazia: todos os signatários, lado a lado."
          >
            <TextInput
              id="ol-rule"
              value={p.signatureRule}
              onChange={(e) => setP({ ...p, signatureRule: e.target.value })}
            />
          </Field>
          <Field label="Quem assina a carta de preposição" htmlFor="ol-proxy-signer">
            <TextInput
              id="ol-proxy-signer"
              value={p.proxyLetterSigner}
              onChange={(e) => setP({ ...p, proxyLetterSigner: e.target.value })}
            />
          </Field>
        </FormRow>
        <h3 className="mt-4 mb-0">Preposto padrão</h3>
        <FormRow>
          <Field label="Nome" htmlFor="ol-proxy-name">
            <TextInput
              id="ol-proxy-name"
              value={p.defaultProxy.name}
              onChange={(e) => setP({ ...p, defaultProxy: { ...p.defaultProxy, name: e.target.value } })}
            />
          </Field>
          <Field label="CPF" htmlFor="ol-proxy-cpf">
            <MaskedInput
              id="ol-proxy-cpf"
              mask="cpfCnpj"
              value={p.defaultProxy.cpf}
              onChange={(v) => setP({ ...p, defaultProxy: { ...p.defaultProxy, cpf: v } })}
            />
          </Field>
        </FormRow>
        <h3 className="mt-4 mb-0">Conta para alvará</h3>
        <p className="m-0 text-sm text-muted-foreground">
          Usada nos pedidos de levantamento de valores. Confira com cuidado: conta errada causa prejuízo.
        </p>
        <FormRow cols={3}>
          <Field label="Banco" htmlFor="ol-bank">
            <TextInput
              id="ol-bank"
              value={p.payoutAccount.bank}
              placeholder="000 - Banco"
              onChange={(e) => setAccount({ bank: e.target.value })}
            />
          </Field>
          <Field label="Agência" htmlFor="ol-agency">
            <TextInput
              id="ol-agency"
              value={p.payoutAccount.agency}
              onChange={(e) => setAccount({ agency: e.target.value })}
            />
          </Field>
          <Field label="Conta" htmlFor="ol-account">
            <TextInput
              id="ol-account"
              value={p.payoutAccount.account}
              onChange={(e) => setAccount({ account: e.target.value })}
            />
          </Field>
          <Field label="Beneficiário" htmlFor="ol-beneficiary">
            <TextInput
              id="ol-beneficiary"
              value={p.payoutAccount.beneficiary}
              onChange={(e) => setAccount({ beneficiary: e.target.value })}
            />
          </Field>
          <Field label="CPF/CNPJ do beneficiário" htmlFor="ol-account-doc">
            <MaskedInput
              id="ol-account-doc"
              mask="cpfCnpj"
              value={p.payoutAccount.document}
              onChange={(v) => setAccount({ document: v })}
            />
          </Field>
        </FormRow>
      </form>
    </Modal>
  );
}
