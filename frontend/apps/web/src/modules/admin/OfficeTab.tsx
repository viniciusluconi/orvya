import { useEditorGuard } from '@/lib/useEditorGuard';
import { useDraftGuard } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useRef, useState, useId } from 'react';
import { Input as FileInput } from '@orvya/ui/shadcn/input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Icon, Button, Card, Checkbox, DescriptionList, Field, FormRow, IconButton, MaskedInput, Modal, MoneyInput, RadioGroup, RepeatableRows, Select, Skeleton, Textarea, TextInput, useConfirm, useToast,
} from '@orvya/ui';
import { billingSettingsSchema, formatBRL, formatCpfCnpj, officeSchema, onlyDigits, UFS } from '@orvya/shared';
import type { z } from 'zod';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';

interface Office {
  id: string;
  name: string;
  document: string | null;
  oabNumber: string | null;
  ccm: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  address: { zipCode?: string; street?: string; number?: string; district?: string; complement?: string | null; city?: string; state?: string; country?: string } | null;
  /** Pode vir nulo em escritórios criados sem áreas de atuação. */
  practiceAreas: string[] | null;
  /** Logotipo enviado (${Logo_escritório}). A API anterior à 1.1.4 não envia o campo, e o cartão do logotipo não aparece. */
  hasLogo?: boolean;
  /** Suspensão de 20/12 a 20/01 (CPC, art. 220) nas sugestões de prazo. Uma API anterior não envia o campo. */
  deadlineRecessSuspension?: boolean;
}
interface Billing {
  nextInvoiceNumber: number;
  serviceType: string | null;
  notes: string | null;
  taxes: { name: string; pct: number; minRetention: number }[];
  simplesNacional: boolean;
}

const addressText = (a: Office['address']) =>
  a && a.street ? [`${a.street}${a.number ? `, ${a.number}` : ''}${a.complement ? ` - ${a.complement}` : ''}`, a.district, [a.city, a.state].filter(Boolean).join('/'), a.zipCode ? `CEP ${a.zipCode}` : ''].filter(Boolean).join(' · ') : null;

const LOGO_MAX_BYTES = 1024 * 1024;

/** Logotipo do escritório: entra no lugar de ${Logo_escritório} nos modelos em Word. */
function OfficeLogoCard({ hasLogo }: { hasLogo: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [version, setVersion] = useState(() => Date.now());
  const upload = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return api.upload('/office/logo', body);
    },
    onMutate: () => toast.loading('Enviando logotipo…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Logotipo atualizado.', { id });
      setVersion(Date.now());
      qc.invalidateQueries({ queryKey: ['office'] });
    },
    // A mensagem do servidor vem no campo `file` (formato ou tamanho da imagem).
    onError: (e, _v, id) => toast.error(e instanceof ApiError ? e.fieldErrors.file ?? errorMessage(e) : errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: () => api.del('/office/logo'),
    onMutate: () => toast.loading('Removendo logotipo…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Logotipo removido.', { id });
      qc.invalidateQueries({ queryKey: ['office'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Card title="Logotipo" meta="Aparece no lugar da variável ${Logo_escritório} dos modelos em Word, com até 6 cm de largura e 2 cm de altura.">
      <div className="flex flex-wrap items-center gap-4">
        {hasLogo ? (
          <img src={`/api/v1/office/logo?v=${version}`} alt="Logotipo do escritório" className="max-h-16 max-w-60 rounded-md border border-border bg-white object-contain p-2" />
        ) : (
          <span className="text-sm text-muted-foreground">Nenhum logotipo enviado.</span>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" icon={<Icon name="upload" />} loading={upload.isPending} aria-describedby={hintId} onClick={() => fileRef.current?.click()}>
            {hasLogo ? 'Trocar logotipo' : 'Enviar logotipo'}
          </Button>
          {hasLogo && (
            <Button
              variant="outline"
              icon={<Icon name="delete" />}
              loading={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: 'Remover logotipo', message: 'Os documentos gerados daqui em diante saem sem o logotipo no lugar de ${Logo_escritório}. Os documentos já gerados não mudam.', confirmLabel: 'Remover', danger: true })) remove.mutate();
              }}
            >
              Remover
            </Button>
          )}
        </div>
      </div>
      <FileInput
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        hidden
        aria-label="Arquivo do logotipo"
        onChange={(ev) => {
          const file = ev.target.files?.[0];
          if (file && (!/^image\/(png|jpeg|gif)$/.test(file.type) || file.size > LOGO_MAX_BYTES)) toast.error('Escolha uma imagem PNG, JPG ou GIF de até 1 MB.');
          else if (file) upload.mutate(file);
          ev.target.value = '';
        }}
      />
      <p id={hintId} className="muted mt-3 mb-0">PNG, JPG ou GIF de até 1 MB. Prefira fundo transparente ou branco.</p>
    </Card>
  );
}

/** Admin › Escritório: dados do escritório, logotipo, dados do faturamento e manutenção de conta. */
export default function OfficeTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const office = useQuery({ queryKey: ['office'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Office>('/office', undefined, { signal }) });
  const billing = useQuery({ queryKey: ['office', 'billing'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Billing>('/office/billing-settings', undefined, { signal }) });
  const [editOffice, setEditOffice] = useState(false);
  const [editBilling, setEditBilling] = useState(false);

  const cleanup = useMutation({
    mutationFn: (kind: 'financial' | 'account') => api.post<Record<string, number>>(`/office/maintenance/cleanup-${kind}`, { confirm: kind === 'financial' ? 'LIMPAR' : office.data?.name }),
    onMutate: (kind) => toast.loading(kind === 'financial' ? 'Removendo os dados do financeiro…' : 'Limpando os dados da conta…'),
    onSuccess: (_r, kind, id) => {
      toast.success(kind === 'financial' ? 'Os dados do financeiro foram removidos.' : 'A limpeza da conta foi concluída.', { id });
      qc.invalidateQueries();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  if (office.isError && !office.data) return <ErrorCard error={office.error} onRetry={() => office.refetch()} />;
  const o = office.data;
  const b = billing.data;
  return (
    <>
      <Card
        title="Dados do escritório"
        action={
          <IconButton label="Editar dados do escritório" variant="ghost" onClick={() => setEditOffice(true)} disabled={!o} size="icon-sm">
            <Icon name="edit" />
          </IconButton>
        }
      >
        {!o ? (
          <Skeleton count={4} />
        ) : (
          <DescriptionList
            upper
            items={[
              ['Nome', o.name],
              ['Email', o.email],
              ['Telefone', o.phone],
              ['Endereço', addressText(o.address)],
              ['Site', o.website],
              ['CPF/CNPJ', o.document ? formatCpfCnpj(o.document) : null],
              ['CCM', o.ccm],
              ['OAB', o.oabNumber],
              ['Área de atuação', o.practiceAreas?.length ? o.practiceAreas.join(', ') : null],
              ...(typeof o.deadlineRecessSuspension === 'boolean'
                ? [['Sugestão de prazos', o.deadlineRecessSuspension ? 'Com a suspensão de 20/12 a 20/01 (CPC, art. 220)' : 'Sem a suspensão de 20/12 a 20/01'] as [string, string]]
                : []),
            ]}
          />
        )}
      </Card>
      {typeof o?.hasLogo === 'boolean' && <OfficeLogoCard hasLogo={o.hasLogo} />}
      <Card
        title="Dados do faturamento"
        action={
          <IconButton label="Editar dados do faturamento" variant="ghost" onClick={() => setEditBilling(true)} disabled={!b} size="icon-sm">
            <Icon name="edit" />
          </IconButton>
        }
      >
        {billing.isError ? <ErrorCard error={billing.error} onRetry={() => billing.refetch()} /> : !b ? (
          <Skeleton count={3} />
        ) : (
          <DescriptionList
            upper
            items={[
              ...b.taxes.map((t) => ['Imposto', `${t.name} ${String(t.pct).replace('.', ',')}% sobre o valor bruto, mínimo de ${formatBRL(t.minRetention)}`] as [string, string]),
              ['Simples nacional', b.simplesNacional ? 'Sim (retenções não aplicadas)' : 'Não'],
              ['Próxima fatura', String(b.nextInvoiceNumber)],
              ['Tipo de serviço', b.serviceType],
              ['Observações', b.notes ? <span style={{ whiteSpace: 'pre-wrap' }}>{b.notes}</span> : null],
            ]}
          />
        )}
      </Card>
      <Card title="Manutenção de conta">
        <div className="flex items-center justify-between gap-5 border-b border-border py-3 last:border-b-0 max-[900px]:flex-col max-[900px]:items-start [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-sm [&_p]:text-muted-foreground">
          <div>
            <div className="text-sm font-normal">Limpar dados do financeiro</div>
            <p>Exclui todos os lançamentos, transferências e faturas. Honorários e despesas faturados voltam a ficar "a faturar". Contas, categorias e centros de custo são mantidos.</p>
          </div>
          <Button
            variant="outline"
            disabled={!o}
            loading={cleanup.isPending && cleanup.variables === 'financial'}
            onClick={async () => {
              if (await confirm({ title: 'Limpar dados do financeiro', message: 'Esta ação é irreversível e será registrada na auditoria.', warning: 'Todos os lançamentos, transferências e faturas serão excluídos.', typeToConfirm: 'LIMPAR', confirmLabel: 'Limpar dados', danger: true }))
                cleanup.mutate('financial');
            }}
          >
            Limpar dados do financeiro
          </Button>
        </div>
        <div className="flex items-center justify-between gap-5 border-b border-border py-3 last:border-b-0 max-[900px]:flex-col max-[900px]:items-start [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-sm [&_p]:text-muted-foreground">
          <div>
            <div className="text-sm font-normal">Limpeza de conta</div>
            <p>Exclua todas as informações desta conta: processos, atendimentos, contatos, atividades, documentos, faturamento e financeiro. Usuários, equipes, modelos e configurações são mantidos.</p>
          </div>
          <Button
            variant="destructive"
            disabled={!o}
            loading={cleanup.isPending && cleanup.variables === 'account'}
            onClick={async () => {
              if (await confirm({ title: 'Limpeza de conta', message: 'Todas as informações do escritório serão excluídas definitivamente. Esta ação é irreversível e será registrada na auditoria.', warning: 'Recomendamos exportar seus dados antes de continuar.', typeToConfirm: o!.name, confirmLabel: 'Excluir todas as informações', danger: true }))
                cleanup.mutate('account');
            }}
          >
            Limpeza de conta
          </Button>
        </div>
      </Card>
      {editOffice && o && <OfficeModal office={o} onClose={() => setEditOffice(false)} />}
      {editBilling && b && <BillingModal billing={b} onClose={() => setEditBilling(false)} />}
    </>
  );
}

type OfficeFV = z.input<typeof officeSchema> & { areasText?: string };

function OfficeModal({ office, onClose }: { office: Office; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const a = office.address ?? {};
  const [addr, setAddr] = useState({ zipCode: a.zipCode ?? '', street: a.street ?? '', number: a.number ?? '', district: a.district ?? '', complement: a.complement ?? '', city: a.city ?? '', state: a.state ?? '', country: a.country ?? 'Brasil' });
  const [areas, setAreas] = useState((office.practiceAreas ?? []).join(', '));
  const [suspension, setSuspension] = useState(office.deadlineRecessSuspension ?? true);
  const { register, control, handleSubmit, setError, formState, watch } = useForm<OfficeFV>({
    resolver: zodResolver(officeSchema),
    defaultValues: { name: office.name, document: office.document ?? '', oabNumber: office.oabNumber ?? '', ccm: office.ccm ?? '', email: office.email ?? '', phone: office.phone ?? '', website: office.website ?? '' },
  });
  const save = useMutation({
    mutationFn: (v: OfficeFV) => {
      const hasAddr = Object.entries(addr).some(([k, x]) => k !== 'country' && x.trim());
      return api.put('/office', {
        ...v,
        address: hasAddr ? { type: 'BUSINESS', ...addr } : null,
        practiceAreas: areas.split(',').map((x) => x.trim()).filter(Boolean),
        ...(typeof office.deadlineRecessSuspension === 'boolean' ? { deadlineRecessSuspension: suspension } : {}),
      });
    },
    onMutate: () => toast.loading('Salvando dados do escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Dados do escritório atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['office'] });
      refreshMe();
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const editor = useEditorGuard({ values: watch(), addr, areas, suspension }, save.isPending);
  const requestClose = () => editor.close(onClose);
  const err = (p: string) => fieldError(formState.errors, p);
  const addrErr = (k: string) => fieldError(formState.errors, `address.${k}`);
  const onCep = async (v: string) => {
    setAddr((x) => ({ ...x, zipCode: v }));
    const d = onlyDigits(v);
    if (d.length !== 8) return;
    try {
      const j = await (await fetch(`https://viacep.com.br/ws/${d}/json/`)).json();
      if (!j.erro) setAddr((x) => onlyDigits(x.zipCode ?? '') !== d ? x : ({ ...x, street: x.street || j.logradouro || '', district: x.district || j.bairro || '', city: x.city || j.localidade || '', state: x.state || j.uf || '' }));
    } catch {
      /* falha silenciosa */
    }
  };
  const submit = handleSubmit((v) => save.mutate(v), onInvalid(toast));
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      width={800}
      title="Editar dados do escritório"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button variant="default" loading={save.isPending} type="submit" form={formId}>Salvar</Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={submit}>
        <FormRow>
          <Field label="Nome" required htmlFor="o-name" error={err('name')}>
            <TextInput id="o-name" {...register('name')} invalid={!!err('name')} />
          </Field>
          <Field label="CPF/CNPJ" htmlFor="o-doc" error={err('document')}>
            <Controller control={control} name="document" render={({ field }) => <MaskedInput id="o-doc" mask="cpfCnpj" value={field.value ?? ''} onChange={field.onChange} invalid={!!err('document')} />} />
          </Field>
          <Field label="OAB" htmlFor="o-oab">
            <TextInput id="o-oab" {...register('oabNumber')} placeholder="Ex.: SP 123.456" />
          </Field>
          <Field label="CCM" htmlFor="o-ccm">
            <TextInput id="o-ccm" {...register('ccm')} />
          </Field>
          <Field label="Telefone" htmlFor="o-phone">
            <Controller control={control} name="phone" render={({ field }) => <MaskedInput id="o-phone" mask="phone" value={field.value ?? ''} onChange={field.onChange} />} />
          </Field>
          <Field label="Email" htmlFor="o-email" error={err('email')}>
            <TextInput id="o-email" type="email" {...register('email')} invalid={!!err('email')} />
          </Field>
          <Field label="Site" htmlFor="o-site">
            <TextInput id="o-site" {...register('website')} />
          </Field>
          <Field label="Área de atuação" htmlFor="o-areas" hint="Separe por vírgulas">
            <TextInput id="o-areas" value={areas} onChange={(e) => setAreas(e.target.value)} placeholder="Cível, Trabalhista" />
          </Field>
        </FormRow>
        {typeof office.deadlineRecessSuspension === 'boolean' && (
          <Field
            label="Sugestão de prazos das publicações"
            hint="Desmarque se o escritório atua em ritos que não suspendem os prazos no fim do ano. Feriados locais e do tribunal entram pelos feriados do escritório."
          >
            <Checkbox label="Aplicar a suspensão de 20/12 a 20/01 (CPC, art. 220)" checked={suspension} onCheckedChange={(checked) => setSuspension(checked === true)} />
          </Field>
        )}
        <h3 style={{ margin: 'var(--space-4) 0 0' }}>Endereço</h3>
        <FormRow cols={3}>
          <Field label="CEP" error={addrErr('zipCode')}>
            <MaskedInput aria-label="CEP" mask="cep" value={addr.zipCode} onChange={onCep} invalid={!!addrErr('zipCode')} />
          </Field>
          <Field label="Rua" error={addrErr('street')}>
            <TextInput aria-label="Rua" value={addr.street} onChange={(e) => setAddr({ ...addr, street: e.target.value })} invalid={!!addrErr('street')} />
          </Field>
          <Field label="Número" error={addrErr('number')}>
            <TextInput aria-label="Número" value={addr.number} onChange={(e) => setAddr({ ...addr, number: e.target.value })} invalid={!!addrErr('number')} />
          </Field>
          <Field label="Bairro" error={addrErr('district')}>
            <TextInput aria-label="Bairro" value={addr.district} onChange={(e) => setAddr({ ...addr, district: e.target.value })} invalid={!!addrErr('district')} />
          </Field>
          <Field label="Complemento">
            <TextInput aria-label="Complemento" value={addr.complement} onChange={(e) => setAddr({ ...addr, complement: e.target.value })} />
          </Field>
          <Field label="Cidade" error={addrErr('city')}>
            <TextInput aria-label="Cidade" value={addr.city} onChange={(e) => setAddr({ ...addr, city: e.target.value })} invalid={!!addrErr('city')} />
          </Field>
          <Field label="Estado" error={addrErr('state')}>
            <Select aria-label="Estado" value={addr.state} onChange={(e) => setAddr({ ...addr, state: e.target.value })} options={UFS.map((u) => ({ value: u, label: u }))} placeholder="UF" invalid={!!addrErr('state')} />
          </Field>
          <Field label="País" error={addrErr('country')}>
            <TextInput aria-label="País" value={addr.country} onChange={(e) => setAddr({ ...addr, country: e.target.value })} />
          </Field>
        </FormRow>
      </form>
    </Modal>
  );
}

type BillingFV = z.input<typeof billingSettingsSchema>;

function BillingModal({ billing, onClose }: { billing: Billing; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, control, handleSubmit, setError, formState } = useForm<BillingFV>({
    resolver: zodResolver(billingSettingsSchema),
    defaultValues: { nextInvoiceNumber: billing.nextInvoiceNumber, serviceType: billing.serviceType ?? '', notes: billing.notes ?? '', taxes: billing.taxes, simplesNacional: billing.simplesNacional },
  });
  const save = useMutation({
    mutationFn: (v: BillingFV) => api.put('/office/billing-settings', v),
    onMutate: () => toast.loading('Salvando dados do faturamento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Dados do faturamento atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['office', 'billing'] });
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const editor = useDraftGuard(formState.isDirty, save.isPending);
  const requestClose = () => editor.close(onClose);
  const err = (p: string) => fieldError(formState.errors, p);
  const submit = handleSubmit((v) => save.mutate(v), onInvalid(toast));
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      width={760}
      title="Editar dados do faturamento"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button variant="default" loading={save.isPending} type="submit" form={formId}>Salvar</Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={submit}>
        <FormRow>
          <Field label="Próxima fatura" required htmlFor="b-next" error={err('nextInvoiceNumber')} hint="Número sequencial da próxima fatura emitida.">
            <TextInput id="b-next" type="number" min={1} {...register('nextInvoiceNumber')} invalid={!!err('nextInvoiceNumber')} />
          </Field>
          <Field label="Tipo de serviço" htmlFor="b-type">
            <TextInput id="b-type" {...register('serviceType')} placeholder="Ex.: Serviços advocatícios" />
          </Field>
        </FormRow>
        <Field label="Observações" htmlFor="b-notes" hint="Aparece na fatura." error={err('notes')}>
          <Textarea id="b-notes" rows={3} {...register('notes')} />
        </Field>
        <h3 style={{ margin: 'var(--space-4) 0 0' }}>Impostos</h3>
        <Controller
          control={control}
          name="taxes"
          render={({ field }) => (
            <RepeatableRows
              items={(field.value ?? []) as { name: string; pct: number | string; minRetention: number | string }[]}
              onChange={field.onChange}
              addLabel="Adicionar imposto"
              empty={() => ({ name: '', pct: '', minRetention: '' })}
              render={(t, up, i) => (
                <div className="grid grid-cols-[minmax(0,1fr)_120px_160px] items-end gap-2 max-[900px]:grid-cols-1">
                  <Field label="Imposto" required error={err(`taxes.${i}.name`)}>
                    <TextInput aria-label="Nome do imposto" value={t.name} onChange={(e) => up({ ...t, name: e.target.value })} invalid={!!err(`taxes.${i}.name`)} />
                  </Field>
                  <Field label="%" required error={err(`taxes.${i}.pct`)}>
                    <TextInput aria-label="Percentual" inputMode="decimal" value={String(t.pct)} onChange={(e) => up({ ...t, pct: e.target.value.replace(',', '.') })} invalid={!!err(`taxes.${i}.pct`)} />
                  </Field>
                  <Field label="Mín. retenção" required error={err(`taxes.${i}.minRetention`)}>
                    <MoneyInput aria-label="Mínimo de retenção" value={t.minRetention === '' ? null : String(t.minRetention)} onChange={(v) => up({ ...t, minRetention: v ?? '' })} invalid={!!err(`taxes.${i}.minRetention`)} />
                  </Field>
                </div>
              )}
            />
          )}
        />
        <Field label="Simples nacional">
          <Controller
            control={control}
            name="simplesNacional"
            render={({ field }) => (
              <RadioGroup value={field.value ? 'Y' : 'N'} onChange={(v) => field.onChange(v === 'Y')} options={[{ value: 'Y', label: 'Sim' }, { value: 'N', label: 'Não' }]} />
            )}
          />
        </Field>
      </form>
    </Modal>
  );
}
