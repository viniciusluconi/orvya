import { SectionAction } from '@/components/SectionAction';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useRef, useState, useId } from 'react';
import { Input as FileInput } from '@orvya/ui/shadcn/input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Icon,
  Button,
  IconButton,
  Card,
  Checkbox,
  DescriptionList,
  Field,
  FormRow,
  MaskedInput,
  Modal,
  Select,
  Skeleton,
  TextInput,
  useConfirm,
  useToast,
  ModalActions,
} from '@orvya/ui';
import { formatCpfCnpj, officeSchema, onlyDigits, UFS } from '@orvya/shared';
import type { z } from 'zod';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { OfficeLegalCard, type LegalProfile } from './OfficeLegalCard';

interface Office {
  id: string;
  name: string;
  document: string | null;
  oabNumber: string | null;
  ccm: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  address: {
    zipCode?: string;
    street?: string;
    number?: string;
    district?: string;
    complement?: string | null;
    city?: string;
    state?: string;
    country?: string;
  } | null;
  /** Pode vir nulo em escritórios criados sem áreas de atuação. */
  practiceAreas: string[] | null;
  /** Logotipo enviado (${Logo_escritório}). A API anterior à 1.1.4 não envia o campo, e o cartão do logotipo não aparece. */
  hasLogo?: boolean;
  /** Suspensão de 20/12 a 20/01 (CPC, art. 220) nas sugestões de prazo. Uma API anterior não envia o campo. */
  deadlineRecessSuspension?: boolean;
  /** Dias "Aguardando o cliente" no atendimento até avisar o responsável. Uma API anterior não envia o campo. */
  consultationWaitDays?: number;
  /** Peças e assinaturas (base jurídica do Assistente). Uma API anterior não envia os campos. */
  legalName?: string | null;
  piecesCity?: string | null;
  legalProfile?: Partial<LegalProfile> | null;
}
const addressText = (a: Office['address']) =>
  a && a.street
    ? [
        `${a.street}${a.number ? `, ${a.number}` : ''}${a.complement ? ` - ${a.complement}` : ''}`,
        a.district,
        [a.city, a.state].filter(Boolean).join('/'),
        a.zipCode ? `CEP ${a.zipCode}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

const LOGO_MAX_BYTES = 1024 * 1024;
/** Caixa do logotipo (com a imagem ou vazia), clicável para escolher o arquivo. */
const LOGO_BOX =
  'flex h-32 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-muted/40 p-3 text-muted-foreground transition-colors hover:bg-muted';

/** Logotipo do escritório: entra no lugar de ${Logo_escritório} nos modelos em Word. */
function OfficeLogoCard({ hasLogo }: { hasLogo: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const inputId = useId();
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
    onError: (e, _v, id) =>
      toast.error(e instanceof ApiError ? (e.fieldErrors.file ?? errorMessage(e)) : errorMessage(e), { id }),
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
    <Card
      title="Logotipo"
      icon={<Icon name="file-image" />}
      meta="PNG, JPG ou GIF de até 1 MB, usado nos modelos em Word."
      className="h-full"
    >
      {/* A caixa mostra o logotipo ou, sem ele, uma imagem vazia; clicar nela abre a escolha do arquivo. Com logotipo, Trocar e Remover aparecem dentro dela ao passar o mouse ou com o foco do teclado.
          Sem logotipo, a caixa é o botão "Enviar logotipo" (o campo de arquivo fica oculto e não recebe foco). */}
      <div className="group relative">
        {hasLogo ? (
          <label htmlFor={inputId} aria-describedby={hintId} className={LOGO_BOX}>
            <img
              src={`/api/v1/office/logo?v=${version}`}
              alt="Logotipo do escritório"
              className="box-border max-h-full max-w-full rounded-sm bg-white object-contain p-2"
            />
          </label>
        ) : (
          <button
            type="button"
            title="Enviar logotipo"
            aria-label="Enviar logotipo"
            aria-describedby={hintId}
            aria-busy={upload.isPending || undefined}
            disabled={upload.isPending}
            onClick={() => fileRef.current?.click()}
            className={`${LOGO_BOX} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-outline) disabled:cursor-progress`}
          >
            <Icon name="camera" size="2xl" aria-label="Sem logotipo" />
          </button>
        )}
        {hasLogo && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-black/40 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <IconButton
              label="Trocar logotipo"
              variant="outline"
              className="rounded-full"
              loading={upload.isPending}
              aria-describedby={hintId}
              onClick={() => fileRef.current?.click()}
            >
              <Icon name="upload" />
            </IconButton>
            <IconButton
              label="Remover logotipo"
              variant="outline"
              className="rounded-full"
              loading={remove.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Remover logotipo',
                    message: 'Os próximos documentos saem sem o logotipo. Os já gerados não mudam.',
                    confirmLabel: 'Remover',
                    danger: true,
                  })
                )
                  remove.mutate();
              }}
            >
              <Icon name="trash-alt" />
            </IconButton>
          </div>
        )}
      </div>
      <FileInput
        ref={fileRef}
        id={inputId}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        hidden
        aria-label="Arquivo do logotipo"
        onChange={(ev) => {
          const file = ev.target.files?.[0];
          if (file && (!/^image\/(png|jpeg|gif)$/.test(file.type) || file.size > LOGO_MAX_BYTES))
            toast.error('Escolha uma imagem PNG, JPG ou GIF de até 1 MB.');
          else if (file) upload.mutate(file);
          ev.target.value = '';
        }}
      />
      <span id={hintId} className="sr-only">
        PNG, JPG ou GIF de até 1 MB.
      </span>
    </Card>
  );
}

/** Admin › Escritório: dados do escritório, logotipo e manutenção de conta. */
export default function OfficeTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const office = useQuery({
    queryKey: ['office'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Office>('/office', undefined, { signal }),
  });
  const [editOffice, setEditOffice] = useState(false);

  const cleanup = useMutation({
    mutationFn: (kind: 'financial' | 'account') =>
      api.post<Record<string, number>>(`/office/maintenance/cleanup-${kind}`, {
        confirm: kind === 'financial' ? 'LIMPAR' : office.data?.name,
      }),
    onMutate: (kind) =>
      toast.loading(
        kind === 'financial' ? 'Removendo os dados do financeiro…' : 'Limpando os dados da conta…',
      ),
    onSuccess: (_r, kind, id) => {
      toast.success(
        kind === 'financial'
          ? 'Os dados do financeiro foram removidos.'
          : 'A limpeza da conta foi concluída.',
        { id },
      );
      qc.invalidateQueries();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  if (office.isError && !office.data)
    return <ErrorCard error={office.error} onRetry={() => office.refetch()} />;
  const o = office.data;
  return (
    <>
      {/* Blocos em duas colunas (12/12/2026), como no Meu perfil: dados e peças em cima, logotipo e zona de perigo
          embaixo, com a mesma altura na linha; abaixo de 768 px, um embaixo do outro. */}
      <div className="grid gap-6 md:grid-cols-2">
        <Card
          title="Dados do escritório"
          icon={<Icon name="building" />}
          className="h-full"
          action={
            <SectionAction
              label="Editar dados do escritório"
              onClick={() => setEditOffice(true)}
              disabled={!o}
            />
          }
        >
          {!o ? (
            <Skeleton count={4} />
          ) : (
            <DescriptionList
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
                  ? [
                      [
                        'Prazos no fim do ano',
                        o.deadlineRecessSuspension ? 'Suspensos de 20/12 a 20/01' : 'Correm normalmente',
                      ] as [string, string],
                    ]
                  : []),
                ...(typeof o.consultationWaitDays === 'number'
                  ? [
                      [
                        'Atendimento aguardando o cliente',
                        `Avisar o responsável após ${o.consultationWaitDays} ${o.consultationWaitDays === 1 ? 'dia' : 'dias'}`,
                      ] as [string, string],
                    ]
                  : []),
              ]}
            />
          )}
        </Card>
        {o && 'legalProfile' in o && <OfficeLegalCard office={o} />}
        {typeof o?.hasLogo === 'boolean' && <OfficeLogoCard hasLogo={o.hasLogo} />}
        <Card title="Zona de perigo" icon={<Icon name="exclamation-triangle" />} className="h-full">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0 [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-sm [&_p]:text-muted-foreground">
            <div>
              <div className="text-sm font-normal">Financeiro</div>
              <p>Exclui lançamentos, transferências e faturas. Contas e categorias ficam.</p>
            </div>
            <Button
              variant="destructive"
              disabled={!o}
              loading={cleanup.isPending && cleanup.variables === 'financial'}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Limpar dados do financeiro',
                    message: 'Esta ação é irreversível e será registrada na auditoria.',
                    warning:
                      'Todos os lançamentos, transferências e faturas serão excluídos. Os honorários que estavam em fatura voltam para "A faturar" e as despesas, para "A reembolsar", inclusive os já recebidos e as já reembolsadas.',
                    typeToConfirm: 'LIMPAR',
                    confirmLabel: 'Limpar dados',
                    danger: true,
                  })
                )
                  cleanup.mutate('financial');
              }}
            >
              Limpar dados do financeiro
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0 [&_p]:mt-0.5 [&_p]:mb-0 [&_p]:text-sm [&_p]:text-muted-foreground">
            <div>
              <div className="text-sm font-normal">Conta inteira</div>
              <p>
                Exclui processos, contatos, atividades, publicações, documentos, envelopes, cálculos,
                conversas do Assistente e financeiro. Usuários e configurações ficam.
              </p>
            </div>
            <Button
              variant="destructive"
              disabled={!o}
              loading={cleanup.isPending && cleanup.variables === 'account'}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Limpeza de conta',
                    message:
                      'Processos, contatos, atividades, atendimentos, publicações, documentos, envelopes, cálculos, conversas do Assistente e o financeiro serão excluídos definitivamente. Usuários, equipes, modelos e configurações ficam. Esta ação é irreversível e será registrada na auditoria.',
                    warning:
                      'Recomendamos exportar seus dados antes de continuar. As cobranças no provedor e os envelopes no ODSign continuam lá, e as cobranças voltam a aparecer enquanto a conta financeira estiver conectada.',
                    typeToConfirm: o!.name,
                    confirmLabel: 'Limpar a conta',
                    danger: true,
                  })
                )
                  cleanup.mutate('account');
              }}
            >
              Limpar toda a conta
            </Button>
          </div>
        </Card>
      </div>
      {editOffice && o && <OfficeModal office={o} onClose={() => setEditOffice(false)} />}
    </>
  );
}

type OfficeFV = z.input<typeof officeSchema> & { areasText?: string };

function OfficeModal({ office, onClose }: { office: Office; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const a = office.address ?? {};
  const [addr, setAddr] = useState({
    zipCode: a.zipCode ?? '',
    street: a.street ?? '',
    number: a.number ?? '',
    district: a.district ?? '',
    complement: a.complement ?? '',
    city: a.city ?? '',
    state: a.state ?? '',
    country: a.country ?? 'Brasil',
  });
  const [areas, setAreas] = useState((office.practiceAreas ?? []).join(', '));
  const [suspension, setSuspension] = useState(office.deadlineRecessSuspension ?? true);
  const [waitDays, setWaitDays] = useState(String(office.consultationWaitDays ?? 3));
  const waitDaysValue = Number(waitDays);
  const waitDaysError =
    typeof office.consultationWaitDays === 'number' &&
    (!Number.isInteger(waitDaysValue) || waitDaysValue < 1 || waitDaysValue > 90)
      ? 'Informe de 1 a 90 dias'
      : undefined;
  const { register, control, handleSubmit, setError, formState, watch } = useForm<OfficeFV>({
    resolver: zodResolver(officeSchema),
    defaultValues: {
      name: office.name,
      document: office.document ?? '',
      oabNumber: office.oabNumber ?? '',
      ccm: office.ccm ?? '',
      email: office.email ?? '',
      phone: office.phone ?? '',
      website: office.website ?? '',
    },
  });
  const save = useMutation({
    mutationFn: (v: OfficeFV) => {
      const hasAddr = Object.entries(addr).some(([k, x]) => k !== 'country' && x.trim());
      return api.put('/office', {
        ...v,
        address: hasAddr ? { type: 'BUSINESS', ...addr } : null,
        practiceAreas: areas
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        ...(typeof office.deadlineRecessSuspension === 'boolean'
          ? { deadlineRecessSuspension: suspension }
          : {}),
        ...(typeof office.consultationWaitDays === 'number' ? { consultationWaitDays: waitDaysValue } : {}),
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
      if (!j.erro)
        setAddr((x) =>
          onlyDigits(x.zipCode ?? '') !== d
            ? x
            : {
                ...x,
                street: x.street || j.logradouro || '',
                district: x.district || j.bairro || '',
                city: x.city || j.localidade || '',
                state: x.state || j.uf || '',
              },
        );
    } catch {
      /* falha silenciosa */
    }
  };
  const submit = handleSubmit((v) => {
    if (waitDaysError) return toast.error(waitDaysError);
    save.mutate(v);
  }, onInvalid(toast));
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      size="wide"
      title="Editar dados do escritório"
      footer={
        <ModalActions onCancel={requestClose} confirmLabel="Salvar" form={formId} loading={save.isPending} />
      }
    >
      <form id={formId} className="stack-sm" onSubmit={submit}>
        <FormRow>
          <Field label="Nome" required htmlFor="o-name" error={err('name')}>
            <TextInput id="o-name" {...register('name')} invalid={!!err('name')} />
          </Field>
          <Field label="CPF/CNPJ" htmlFor="o-doc" error={err('document')}>
            <Controller
              control={control}
              name="document"
              render={({ field }) => (
                <MaskedInput
                  id="o-doc"
                  mask="cpfCnpj"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  invalid={!!err('document')}
                />
              )}
            />
          </Field>
          <Field label="OAB" htmlFor="o-oab">
            <TextInput id="o-oab" {...register('oabNumber')} placeholder="Ex.: SP 123.456" />
          </Field>
          <Field label="CCM" htmlFor="o-ccm">
            <TextInput id="o-ccm" {...register('ccm')} />
          </Field>
          <Field label="Telefone" htmlFor="o-phone">
            <Controller
              control={control}
              name="phone"
              render={({ field }) => (
                <MaskedInput id="o-phone" mask="phone" value={field.value ?? ''} onChange={field.onChange} />
              )}
            />
          </Field>
          <Field label="Email" htmlFor="o-email" error={err('email')}>
            <TextInput id="o-email" type="email" {...register('email')} invalid={!!err('email')} />
          </Field>
          <Field label="Site" htmlFor="o-site">
            <TextInput id="o-site" {...register('website')} />
          </Field>
          <Field label="Área de atuação" htmlFor="o-areas">
            <TextInput
              id="o-areas"
              value={areas}
              onChange={(e) => setAreas(e.target.value)}
              placeholder="Cível, Trabalhista"
            />
          </Field>
        </FormRow>
        {typeof office.deadlineRecessSuspension === 'boolean' && (
          <Field label="Prazos no fim do ano">
            <Checkbox
              label="Suspender de 20/12 a 20/01 (CPC, art. 220)"
              checked={suspension}
              onCheckedChange={(checked) => setSuspension(checked === true)}
            />
          </Field>
        )}
        {typeof office.consultationWaitDays === 'number' && (
          <Field
            label="Atendimento aguardando o cliente"
            htmlFor="o-wait-days"
            error={waitDaysError}
            hint="Dias sem retorno do cliente até avisar o responsável. Nada é enviado ao cliente."
          >
            <TextInput
              id="o-wait-days"
              type="number"
              min={1}
              max={90}
              inputMode="numeric"
              className="max-w-28"
              value={waitDays}
              invalid={!!waitDaysError}
              onChange={(e) => setWaitDays(e.target.value)}
            />
          </Field>
        )}
        <h3 style={{ margin: 'var(--space-4) 0 0' }}>Endereço</h3>
        <FormRow cols={3}>
          <Field label="CEP" error={addrErr('zipCode')}>
            <MaskedInput
              aria-label="CEP"
              mask="cep"
              value={addr.zipCode}
              onChange={onCep}
              invalid={!!addrErr('zipCode')}
            />
          </Field>
          <Field label="Rua" error={addrErr('street')}>
            <TextInput
              aria-label="Rua"
              value={addr.street}
              onChange={(e) => setAddr({ ...addr, street: e.target.value })}
              invalid={!!addrErr('street')}
            />
          </Field>
          <Field label="Número" error={addrErr('number')}>
            <TextInput
              aria-label="Número"
              value={addr.number}
              onChange={(e) => setAddr({ ...addr, number: e.target.value })}
              invalid={!!addrErr('number')}
            />
          </Field>
          <Field label="Bairro" error={addrErr('district')}>
            <TextInput
              aria-label="Bairro"
              value={addr.district}
              onChange={(e) => setAddr({ ...addr, district: e.target.value })}
              invalid={!!addrErr('district')}
            />
          </Field>
          <Field label="Complemento">
            <TextInput
              aria-label="Complemento"
              value={addr.complement}
              onChange={(e) => setAddr({ ...addr, complement: e.target.value })}
            />
          </Field>
          <Field label="Cidade" error={addrErr('city')}>
            <TextInput
              aria-label="Cidade"
              value={addr.city}
              onChange={(e) => setAddr({ ...addr, city: e.target.value })}
              invalid={!!addrErr('city')}
            />
          </Field>
          <Field label="Estado" error={addrErr('state')}>
            <Select
              aria-label="Estado"
              value={addr.state}
              onChange={(e) => setAddr({ ...addr, state: e.target.value })}
              options={UFS.map((u) => ({ value: u, label: u }))}
              placeholder="UF"
              invalid={!!addrErr('state')}
            />
          </Field>
          <Field label="País" error={addrErr('country')}>
            <TextInput
              aria-label="País"
              value={addr.country}
              onChange={(e) => setAddr({ ...addr, country: e.target.value })}
            />
          </Field>
        </FormRow>
      </form>
    </Modal>
  );
}
