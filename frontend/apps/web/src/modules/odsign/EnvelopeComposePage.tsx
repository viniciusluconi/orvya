import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  BackLink,
  Banner,
  Button,
  Checkbox,
  EmptyState,
  Field,
  FileDrop,
  FormErrorSummary,
  FormSection,
  Icon,
  IconButton,
  RowActionButton,
  Modal,
  PageHeader,
  SearchBox,
  Select,
  PageLoading,
  Spinner,
  TextInput,
  Textarea,
  useDraftGuard,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { UPLOAD_MAX_TOTAL_BYTES } from '@orvya/shared';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { ErrorCard } from '@/components/ErrorCard';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { suggest } from '@/lib/lookups';
import { bytes, plural } from '@/lib/format';
import {
  envelopePath,
  ODSIGN_KEY,
  useOdsignConnection,
  type EnvelopeDetail,
  type FieldDraft,
  type FieldType,
  type OdsignPlan,
  type RecipientDraft,
} from './api';
import { FIELD_TYPES, phoneNeeded, phoneValid, signs } from './labels';
import { attachmentErrors, MOBILE, NumberInput, RecipientCard } from './RecipientCard';
import { ConnectionBanner } from './ConnectionBanner';
import { NotConnected } from './NotConnected';
import { PlanUsageHint } from './PlanUsageHint';

/** Tipos aceitos pela API v1 do ODSign; o plano da conta pode restringir (sem a conversão, sem DOC e DOCX). */
const EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type DocItem =
  | { key: string; source: 'upload'; file: File; name: string; size: number }
  | { key: string; source: 'document'; id: string; name: string; size: number | null }
  | { key: string; source: 'odsign'; id: string; name: string; size: number | null };

/**
 * Campo no documento, ligado ao arquivo pela chave: a posição (`documentIndex`) só é calculada no envio, e trocar a ordem
 * dos arquivos ou remover um não leva o campo para outro. Sem arquivo no envelope, a chave espera o primeiro que entrar.
 */
type FieldRow = Omit<FieldDraft, 'documentIndex'> & { documentKey: string | null };

/** Erros com lugar próprio na tela; os demais que o servidor mandar aparecem no aviso do topo, para o envio não parar calado. */
const PLACED_ERROR = new RegExp(
  '^(documents(\\.\\d+)?|contactId|matterId|subject|message|recipients' +
    '|recipients\\.\\d+\\.(name|email|phone|routingOrder|signAs|signAsLabel|authMethods|attachmentRequests.*)' +
    '|fields\\.\\d+\\.(recipientIndex|documentIndex|type|page|x|y|width|height))$',
);

/**
 * A criação não tem chave de repetição: sem a resposta do Orvya (conexão caída, 502, 504) ou com falha interna, o envelope
 * pode existir, e mandar "tentar novamente" duplicaria o convite. Os erros `ODSIGN_*` já dizem o que houve.
 */
const UNCERTAIN_MESSAGE =
  'Não foi possível confirmar o envio. O envelope pode ter sido criado: confira a lista antes de enviar de novo, para não duplicar.';
const uncertain = (error: unknown) =>
  error instanceof ApiError
    ? [500, 502, 504].includes(error.status) && !error.code.startsWith('ODSIGN_')
    : error instanceof TypeError;

let seq = 0;
const key = () => `k${++seq}`;
const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/**
 * Arquivos do envelope pelo plano do ODSign: tipos, quantidade e tamanho por arquivo da leitura do plano e, sem ela, os
 * padrões da API v1 (10 arquivos de até 25 MB). Só orienta: quem decide no envio é o ODSign.
 */
function fileRules(plan: OdsignPlan | null | undefined) {
  const caps = plan?.capabilities;
  const extensions = caps?.file_types?.length ? caps.file_types.map((t) => t.toLowerCase()) : EXTENSIONS;
  const has = (e: string) => extensions.includes(e);
  const images = [has('jpg') || has('jpeg') ? 'JPG' : null, has('png') ? 'PNG' : null].filter(Boolean);
  const words = [has('doc') ? 'DOC' : null, has('docx') ? 'DOCX' : null].filter(Boolean);
  const label = [
    has('pdf') ? 'PDF' : null,
    images.length ? `imagens (${images.join(' ou ')})` : null,
    words.length ? words.join(' ou ') : null,
  ]
    .filter(Boolean)
    .join(', ');
  const maxMb = caps?.max_file_mb ?? 25;
  return {
    extensions,
    label,
    maxFiles: caps?.max_files ?? 10,
    maxMb,
    maxBytes: maxMb * 1024 * 1024,
    planName: plan?.plan.name ?? null,
  };
}

export const newRecipient = (patch: Partial<RecipientDraft> = {}): RecipientDraft => ({
  key: key(),
  name: '',
  email: '',
  type: 'signer',
  routingOrder: null,
  // WhatsApp é a forma de envio padrão do escritório; o e-mail fica como complemento.
  channel: 'whatsapp',
  phone: '',
  // Documento pessoal é a autenticação padrão do escritório.
  authMethods: ['document'],
  requireTaxId: true,
  whatsappAuth: false,
  smsAuth: false,
  signAs: [],
  signAsLabel: '',
  initials: false,
  attachmentRequests: [],
  contactId: null,
  saveContact: true,
  ...patch,
});

type PickedDoc = { id: string; name: string; size: number | null };

/**
 * Documentos do Orvya para incluir no envelope (arquivos e documentos padrão, que vão em PDF): Adicionar inclui um; as
 * caixas de seleção juntam vários, mesmo de buscas diferentes, para incluí-los de uma vez.
 */
function OrvyaDocumentsModal({
  open,
  onClose,
  onPick,
  extensions,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (docs: PickedDoc[]) => void;
  extensions: string[];
}) {
  const [rows, setRows] = useState<
    { id: string; description: string; fileName: string | null; sizeBytes: number | null; kind: string }[]
  >([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Map<string, PickedDoc>>(() => new Map());
  useEffect(() => {
    if (open) setPicked(new Map());
  }, [open]);
  const toggle = (doc: PickedDoc, checked: boolean) =>
    setPicked((current) => {
      const next = new Map(current);
      if (checked) next.set(doc.id, doc);
      else next.delete(doc.id);
      return next;
    });
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .get<{
          items: {
            id: string;
            description: string;
            fileName: string | null;
            sizeBytes: number | null;
            kind: string;
          }[];
        }>('/documents', { q: q || undefined, limit: 30 }, { signal: controller.signal })
        .then((r) => setRows(r.items.filter((d) => d.kind !== 'LINK')))
        .catch(() => setRows([]))
        .finally(() => setLoading(false));
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, q]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Documentos do Orvya"
      smallTitle
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button
            disabled={!picked.size}
            onClick={() => {
              onPick([...picked.values()]);
              onClose();
            }}
          >
            {picked.size ? `Adicionar selecionados (${picked.size})` : 'Adicionar selecionados'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchBox
          inputLabel="Buscar documentos"
          placeholder="Descrição ou nome do arquivo"
          value={q}
          onChange={setQ}
        />
        {loading ? (
          <Spinner label="Buscando documentos…" />
        ) : rows.length === 0 ? (
          <EmptyState
            compact
            illustration={q ? 'search' : 'documents'}
            title="Nenhum documento com arquivo encontrado"
            description={q ? 'Tente outra descrição ou outro nome de arquivo.' : undefined}
          />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
            {rows.map((d) => {
              const name = d.fileName ?? `${d.description}.pdf`;
              const allowed = extensions.includes(ext(name));
              const doc = { id: d.id, name, size: d.sizeBytes };
              return (
                <li key={d.id} className="flex items-center gap-3 py-2">
                  <Checkbox
                    aria-label={`Selecionar ${d.description}`}
                    checked={picked.has(d.id)}
                    disabled={!allowed}
                    onCheckedChange={(c) => toggle(doc, c === true)}
                  />
                  <FileTypeIcon fileName={name} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{d.description}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {name}
                      {d.sizeBytes ? ` · ${bytes(d.sizeBytes)}` : ''}
                      {allowed
                        ? ''
                        : EXTENSIONS.includes(ext(name))
                          ? ' · formato fora do plano do ODSign'
                          : ' · formato não aceito pelo ODSign'}
                    </span>
                  </span>
                  <Button variant="outline" size="xs" disabled={!allowed} onClick={() => onPick([doc])}>
                    Adicionar
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** Largura e altura mínimas de um campo (pontos PDF), as mesmas do servidor. */
const FIELD_MIN = 8;
const DOCUMENT_REMOVED = 'O arquivo deste campo saiu do envelope. Escolha outro ou remova o campo.';

function FieldsEditor({
  fields,
  setFields,
  recipients,
  docs,
  errors,
}: {
  fields: FieldRow[];
  setFields: (f: FieldRow[]) => void;
  recipients: RecipientDraft[];
  docs: DocItem[];
  errors: Record<string, string>;
}) {
  const update = (i: number, patch: Partial<FieldRow>) =>
    setFields(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const lost = (f: FieldRow) => !!f.documentKey && !docs.some((d) => d.key === f.documentKey);
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-muted-foreground">
        Opcional. Sem campos, as assinaturas vão para o fim do documento. Posição em pontos PDF, a partir do
        canto superior esquerdo (A4: 595 × 842).
      </p>
      {fields.map((f, i) => (
        <div
          key={f.key}
          className="grid grid-cols-2 items-end gap-2 rounded-lg border border-border p-3 md:grid-cols-4 xl:grid-cols-[repeat(4,minmax(0,1fr))_repeat(4,80px)_auto_auto]"
        >
          <Field label="Destinatário" error={errors[`fields.${i}.recipientIndex`]}>
            <Select
              value={String(f.recipientIndex)}
              onChange={(e) => update(i, { recipientIndex: Number(e.target.value) })}
              options={recipients.map((r, j) => ({
                value: String(j),
                label: r.name || `Destinatário ${j + 1}`,
              }))}
            />
          </Field>
          <Field
            label="Documento"
            error={errors[`fields.${i}.documentIndex`] ?? (lost(f) ? DOCUMENT_REMOVED : undefined)}
          >
            <Select
              value={lost(f) ? '' : (f.documentKey ?? '')}
              onChange={(e) => update(i, { documentKey: e.target.value })}
              options={[
                ...(lost(f) ? [{ value: '', label: 'Escolha o documento', disabled: true }] : []),
                ...(f.documentKey ? [] : [{ value: '', label: 'Documento 1' }]),
                ...docs.map((d) => ({ value: d.key, label: d.name })),
              ]}
            />
          </Field>
          <Field label="Tipo" error={errors[`fields.${i}.type`]}>
            <Select
              value={f.type}
              onChange={(e) => {
                const t = FIELD_TYPES.find((x) => x.value === e.target.value)!;
                update(i, { type: t.value as FieldType, width: null, height: null });
              }}
              options={FIELD_TYPES.map((t) => ({ value: t.value, label: t.label }))}
            />
          </Field>
          <Field label="Página" error={errors[`fields.${i}.page`]}>
            <NumberInput min={1} value={f.page} onChange={(v) => update(i, { page: Math.max(1, v ?? 1) })} />
          </Field>
          <Field label="X" error={errors[`fields.${i}.x`]}>
            <NumberInput min={0} value={f.x} onChange={(v) => update(i, { x: v ?? 0 })} />
          </Field>
          <Field label="Y" error={errors[`fields.${i}.y`]}>
            <NumberInput min={0} value={f.y} onChange={(v) => update(i, { y: v ?? 0 })} />
          </Field>
          <Field label="Largura" error={errors[`fields.${i}.width`]}>
            <TextInput
              type="number"
              min={FIELD_MIN}
              placeholder={String(FIELD_TYPES.find((t) => t.value === f.type)?.width)}
              value={f.width ?? ''}
              onChange={(e) => update(i, { width: e.target.value ? Number(e.target.value) : null })}
            />
          </Field>
          <Field label="Altura" error={errors[`fields.${i}.height`]}>
            <TextInput
              type="number"
              min={FIELD_MIN}
              placeholder={String(FIELD_TYPES.find((t) => t.value === f.type)?.height)}
              value={f.height ?? ''}
              onChange={(e) => update(i, { height: e.target.value ? Number(e.target.value) : null })}
            />
          </Field>
          <Checkbox
            className="pb-2"
            checked={f.required}
            onCheckedChange={(c) => update(i, { required: c === true })}
            label="Obrigatório"
          />
          <IconButton
            label={`Remover campo ${i + 1}`}
            variant="ghost"
            onClick={() => setFields(fields.filter((_, j) => j !== i))}
          >
            <Icon name="trash-alt" />
          </IconButton>
        </div>
      ))}
      <div>
        <Button
          variant="outline"
          icon={<Icon name="plus" />}
          onClick={() =>
            setFields([
              ...fields,
              {
                key: key(),
                recipientIndex: 0,
                documentKey: docs[0]?.key ?? null,
                type: 'signature',
                page: 1,
                x: 72,
                y: 740,
                width: null,
                height: null,
                required: true,
              },
            ])
          }
        >
          Adicionar campo
        </Button>
      </div>
    </div>
  );
}

/**
 * ODSign › Configurar envelope: documentos, destinatários (forma de envio e de autenticação de cada um), mensagem,
 * vínculos do Orvya e campos opcionais, no mesmo arranjo da tela do app do ODSign. Envia para assinatura ou salva
 * como rascunho no ODSign.
 */
export default function EnvelopeComposePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe();
  const perms = usePerms();
  const [params] = useSearchParams();
  const connection = useOdsignConnection();
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [pickingDocs, setPickingDocs] = useState(false);
  const [recipients, setRecipients] = useState<RecipientDraft[]>(() => [newRecipient()]);
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  const [soleSigner, setSoleSigner] = useState(false);
  const [signingOrder, setSigningOrder] = useState(false);
  const [subject, setSubject] = useState('');
  const [subjectTouched, setSubjectTouched] = useState(false);
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState<AcOption | null>(null);
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [fields, setFields] = useState<FieldRow[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<'send' | 'draft' | null>(null);
  const [prefill, setPrefill] = useState<{
    loading: boolean;
    error?: unknown;
    copiedFrom?: string;
    notes?: string[];
    /** A cópia deixou para trás os campos posicionados: a seção deles abre. */
    lostFields?: boolean;
  }>({ loading: false });
  const [dirty, setDirty] = useState(false);
  /** Rascunho que o ODSign guardou na última tentativa recusada desta tela. */
  const pendingDraft = useRef<string | null>(null);
  const draft = useDraftGuard(dirty, !!submitting);
  const touch = () => setDirty(true);

  // Pré-preenchimento: ?contato=, ?processo=, ?documento= e ?copiar= (Copiar envelope, como no app do ODSign).
  useEffect(() => {
    const contactId = params.get('contato');
    const matterId = params.get('processo');
    const documentId = params.get('documento');
    const copyId = params.get('copiar');
    if (!contactId && !matterId && !documentId && !copyId) return;
    let alive = true;
    setPrefill({ loading: true });
    (async () => {
      if (copyId) {
        const e = await api.get<EnvelopeDetail>(`/odsign/envelopes/${copyId}`);
        if (!alive) return;
        setSubject(e.subject);
        setSubjectTouched(true);
        setMessage(e.message ?? '');
        setSigningOrder(e.signingOrder);
        const names: Record<string, string> = {};
        // O original de vários arquivos volta num PDF só, e o formato dos campos no detalhe do ODSign não foi confirmado:
        // a posição não é copiada, e a pessoa é avisada.
        const lostFields = e.fields.length > 0;
        const byField = e.recipients.filter(
          (r) => lostFields && signs(r.type) && !r.authMethods?.length && !r.authMethod,
        );
        const byFieldNames = byField.map((r) => r.name).join(', ');
        setRecipients(
          e.recipients.map((r) => {
            if (r.contact) names[r.contact.id] = r.contact.name;
            const phone = r.phone ? `+${r.phone.replace(/\D+/g, '')}` : '';
            return newRecipient({
              name: r.name,
              email: r.email ?? '',
              type: r.type,
              routingOrder: e.signingOrder ? r.routingOrder : null,
              channel: r.channel ?? 'email',
              phone,
              authMethods: signs(r.type)
                ? r.authMethods?.length
                  ? r.authMethods
                  : r.authMethod
                    ? [r.authMethod]
                    : ['document']
                : [],
              requireTaxId: r.requireTaxId ?? true,
              whatsappAuth: r.whatsappAuth,
              smsAuth: r.smsAuth,
              signAs: r.signAs ?? [],
              signAsLabel: r.signAsLabel ?? '',
              initials: !!r.initials,
              attachmentRequests: (r.attachmentRequests ?? []).map((a) => ({
                key: key(),
                name: a.name,
                help: a.help ?? '',
                required: a.required,
              })),
              contactId: r.contact?.id ?? null,
            });
          }),
        );
        setContactNames(names);
        if (e.contact) setContact({ id: e.contact.id, label: e.contact.name });
        if (e.matter) setMatter({ id: e.matter.id, label: e.matter.title });
        if (e.status === 'completed')
          setDocs([
            { key: key(), source: 'odsign', id: e.id, name: `${e.subject}-original.pdf`, size: null },
          ]);
        setPrefill({
          loading: false,
          copiedFrom: e.subject,
          lostFields,
          notes: [
            e.status === 'completed'
              ? ''
              : 'O ODSign só libera os arquivos de envelopes concluídos: carregue os documentos de novo.',
            lostFields
              ? 'A posição dos campos no documento não vem na cópia: posicione-os de novo em Campos no documento, ou as assinaturas vão para o fim.'
              : '',
            byField.length
              ? `${byFieldNames} ${byField.length === 1 ? 'assinava só pelo campo e ficou' : 'assinavam só pelo campo e ficaram'} com Documento pessoal: confira a forma de autenticação.`
              : '',
          ].filter(Boolean),
        });
        return;
      }
      if (contactId) {
        const c = await api.get<{
          id: string;
          name: string;
          emails?: { address: string }[];
          phones?: { number: string; type?: string }[];
        }>(`/contacts/${contactId}`);
        if (!alive) return;
        const phone = c.phones?.find((p) => MOBILE.includes(p.type ?? '')) ?? c.phones?.[0];
        setContact({ id: c.id, label: c.name });
        setContactNames((n) => ({ ...n, [c.id]: c.name }));
        setRecipients([
          newRecipient({
            name: c.name,
            email: c.emails?.[0]?.address ?? '',
            phone: phone?.number ?? '',
            contactId: c.id,
          }),
        ]);
      }
      if (matterId) {
        const m = await api.get<{ id: string; title: string }>(`/matters/${matterId}`);
        if (alive) setMatter({ id: m.id, label: m.title });
      }
      if (documentId) {
        const d = await api.get<{
          id: string;
          description: string;
          fileName: string | null;
          sizeBytes: number | null;
        }>(`/documents/${documentId}`);
        if (alive)
          setDocs([
            {
              key: key(),
              source: 'document',
              id: d.id,
              name: d.fileName ?? `${d.description}.pdf`,
              size: d.sizeBytes,
            },
          ]);
      }
      if (alive) setPrefill({ loading: false });
    })().catch((error) => {
      if (alive) setPrefill({ loading: false, error });
    });
    return () => {
      alive = false;
    };
  }, [params]);

  // O campo posto antes de qualquer arquivo fica com o primeiro que entrar.
  const firstDoc = docs[0]?.key;
  useEffect(() => {
    if (firstDoc)
      setFields((list) =>
        list.some((f) => !f.documentKey)
          ? list.map((f) => (f.documentKey ? f : { ...f, documentKey: firstDoc }))
          : list,
      );
  }, [firstDoc]);

  // Assunto padrão do ODSign: "Assine: <nome do primeiro documento>", enquanto a pessoa não escreve outro.
  useEffect(() => {
    if (!subjectTouched) setSubject(docs[0] ? `Assine: ${docs[0].name}`.slice(0, 100) : '');
  }, [docs, subjectTouched]);

  if (connection.isLoading || prefill.loading) return <PageLoading />;
  if (connection.isError) return <ErrorCard error={connection.error} onRetry={() => connection.refetch()} />;
  if (!connection.data?.connected) {
    return connection.data?.status ? (
      <>
        <BackLink to="/app/odsign" label="Assinatura digital" />
        <ConnectionBanner connection={connection.data} />
      </>
    ) : (
      <NotConnected
        canManage={!!connection.data?.canManage}
        available={connection.data?.oauthAvailable !== false}
        provision={connection.data?.provision}
      />
    );
  }

  const uploads = docs.filter((d): d is Extract<DocItem, { source: 'upload' }> => d.source === 'upload');
  const uploadBytes = uploads.reduce((sum, d) => sum + d.size, 0);

  const rules = fileRules(connection.data.plan);
  // O link para o plano no app do ODSign fica só para quem administra a integração: os demais nem sempre entram lá.
  const plan =
    connection.data.plan && !connection.data.canManage
      ? { ...connection.data.plan, links: {} }
      : connection.data.plan;
  const addFiles = (list: FileList | File[]) => {
    const files = Array.from(list);
    const rejected: string[] = [];
    const accepted: DocItem[] = [];
    for (const file of files) {
      const type = ext(file.name);
      if (!rules.extensions.includes(type)) {
        rejected.push(
          EXTENSIONS.includes(type) && rules.planName
            ? `${file.name}: o plano ${rules.planName} do ODSign não aceita ${type.toUpperCase()}. Envie ${rules.label}.`
            : `${file.name}: envie ${rules.label}.`,
        );
      } else if (file.size > rules.maxBytes)
        rejected.push(`${file.name}: passa de ${rules.maxMb} MB, o limite do ODSign por arquivo.`);
      else accepted.push({ key: key(), source: 'upload', file, name: file.name, size: file.size });
    }
    const added = accepted.slice(0, Math.max(0, rules.maxFiles - docs.length));
    const left = accepted.length - added.length;
    if (left)
      rejected.push(
        `Um envelope aceita até ${plural(rules.maxFiles, 'documento', 'documentos')}: ${plural(left, 'ficou', 'ficaram')} de fora.`,
      );
    if (rejected.length) toast.error(rejected[0], { description: rejected.slice(1).join(' ') || undefined });
    if (added.length) {
      touch();
      setDocs([...docs, ...added]);
      setErrors(({ documents: _d, ...rest }) => rest);
    }
  };

  /** Os erros guardam a posição do item: quando a lista muda, os dela saem, para não apontarem o vizinho. */
  const clearErrors = (...lists: string[]) =>
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([k]) => !lists.some((l) => k === l || k.startsWith(`${l}.`))),
      ),
    );

  const moveDoc = (i: number, delta: number) => {
    touch();
    clearErrors('documents');
    setDocs((d) => {
      const next = [...d];
      const [item] = next.splice(i, 1);
      next.splice(i + delta, 0, item);
      return next;
    });
  };

  const updateRecipient = (i: number, patch: Partial<RecipientDraft>, contactName?: string | null) => {
    touch();
    setRecipients((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    if (contactName && patch.contactId) {
      setContactNames((n) => ({ ...n, [patch.contactId!]: contactName }));
      // O primeiro contato escolhido também vincula o envelope (aba Assinaturas do contato).
      if (!contact) setContact({ id: patch.contactId, label: contactName });
    }
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([k]) => k !== 'recipients' && !k.startsWith(`recipients.${i}.`)),
      ),
    );
  };

  /** "Incluir-me" só aparece disponível enquanto a pessoa não está entre os destinatários. */
  const myEmail = (me.user.email ?? '').trim().toLowerCase();
  const includesMe = !!myEmail && recipients.some((r) => r.email.trim().toLowerCase() === myEmail);

  const toggleSoleSigner = (checked: boolean) => {
    touch();
    setSoleSigner(checked);
    if (checked) {
      clearErrors('recipients');
      setSigningOrder(false);
      setRecipients([
        // De quem está na tela o Orvya só conhece o e-mail: esse destinatário começa pelo e-mail.
        newRecipient({
          name: me.user.name,
          email: me.user.email,
          channel: 'email',
          authMethods: ['document'],
          saveContact: false,
        }),
      ]);
    }
  };

  const validate = () => {
    const out: Record<string, string> = {};
    if (!docs.length) out.documents = 'Adicione pelo menos um documento.';
    if (uploadBytes > UPLOAD_MAX_TOTAL_BYTES)
      out.documents = `Os arquivos carregados somam ${bytes(uploadBytes)}; o limite por envio é de ${bytes(UPLOAD_MAX_TOTAL_BYTES)}. Para arquivos maiores, guarde-os antes em Documentos e escolha-os nos documentos do Orvya.`;
    if (!subject.trim()) out.subject = 'Informe o assunto.';
    recipients.forEach((r, i) => {
      const p = `recipients.${i}`;
      if (!r.name.trim()) out[`${p}.name`] = 'Informe o nome.';
      // O e-mail é obrigatório só com envio por e-mail; com WhatsApp ou SMS, se informado, precisa ser válido.
      const email = r.email.trim();
      if (email ? !EMAIL.test(email) : r.channel === 'email') out[`${p}.email`] = 'Informe um e-mail válido.';
      const phone = phoneNeeded(r) ? r.phone.trim() : '';
      const tokenByPhone = r.authMethods.includes('sms') || r.authMethods.includes('whatsapp');
      if (phone && !phoneValid(phone)) out[`${p}.phone`] = 'Informe um celular válido com DDD.';
      else if (!phone && r.channel !== 'email') out[`${p}.phone`] = 'Informe o celular com DDD.';
      if (signs(r.type)) {
        const hasSignatureField = fields.some((f) => f.recipientIndex === i && f.type === 'signature');
        if (!r.authMethods.length && !hasSignatureField)
          out[`${p}.authMethods`] = 'Escolha a forma de autenticação.';
        if (r.authMethods.includes('email') && r.channel !== 'email')
          out[`${p}.authMethods`] = 'O código por e-mail exige o e-mail como forma de envio.';
        if (!phone && (tokenByPhone || r.whatsappAuth || r.smsAuth) && !out[`${p}.phone`])
          out[`${p}.phone`] = tokenByPhone
            ? 'Informe o celular que recebe o código.'
            : 'Informe o celular que recebe o código para abrir o documento.';
        // Papel, rubrica e documentos pedidos: as regras da tela Preparar do ODSign.
        if (r.signAs.includes('other') && !r.signAsLabel.trim()) out[`${p}.signAsLabel`] = 'Informe o papel.';
        for (const [k, message] of Object.entries(attachmentErrors(r.attachmentRequests)))
          out[`${p}.${k}`] = message;
      }
      if (signingOrder && r.routingOrder !== null && (r.routingOrder < 1 || r.routingOrder > 50))
        out[`${p}.routingOrder`] = 'Use de 1 a 50.';
    });
    fields.forEach((f, i) => {
      if (docs.length && !docs.some((d) => d.key === f.documentKey))
        out[`fields.${i}.documentIndex`] = DOCUMENT_REMOVED;
      if (f.recipientIndex >= recipients.length)
        out[`fields.${i}.recipientIndex`] = 'Destinatário inexistente.';
      for (const side of ['width', 'height'] as const)
        if ((f[side] ?? FIELD_MIN) < FIELD_MIN) out[`fields.${i}.${side}`] = `Mínimo de ${FIELD_MIN} pontos.`;
    });
    return out;
  };

  /**
   * Com o novo envelope já no ODSign, tira do Orvya o rascunho que a tentativa anterior deixou, para não sobrar um por
   * tentativa. A API do ODSign não exclui: lá ele continua, e a pessoa fica sabendo.
   */
  const dropPreviousDraft = async () => {
    const previous = pendingDraft.current;
    if (!previous) return undefined;
    pendingDraft.current = null;
    try {
      await api.del(`/odsign/envelopes/${previous}`);
      return 'O rascunho anterior saiu do Orvya, mas continua na conta do ODSign.';
    } catch (error) {
      // Já excluído por outra pessoa: não há o que avisar. Enviado nesse meio-tempo, ele fica, e vale conferir.
      if (error instanceof ApiError && error.status === 404) return undefined;
      return 'O rascunho anterior não saiu do Orvya: confira-o na lista de envelopes.';
    }
  };

  const submit = async (send: boolean) => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;
    setSubmitting(send ? 'send' : 'draft');
    const payload = {
      subject: subject.trim(),
      message: message.trim() || null,
      signingOrder,
      send,
      documents: docs.map((d) =>
        d.source === 'upload' ? `upload:${uploads.indexOf(d)}` : `${d.source}:${d.id}`,
      ),
      recipients: recipients.map((r, i) => ({
        name: r.name.trim(),
        email: r.email.trim() || null,
        type: r.type,
        channel: r.channel,
        phone: phoneNeeded(r) ? r.phone.trim() || null : null,
        routingOrder: signingOrder ? (r.routingOrder ?? i + 1) : null,
        authMethods: signs(r.type) ? r.authMethods : [],
        requireTaxId: signs(r.type) && (r.requireTaxId || r.signAs.includes('witness')),
        saveContact: r.saveContact && !r.contactId,
        whatsappAuth: signs(r.type) && r.whatsappAuth,
        smsAuth: signs(r.type) && r.smsAuth,
        signAs: signs(r.type) ? r.signAs.filter(Boolean) : [],
        signAsLabel: signs(r.type) && r.signAs.includes('other') ? r.signAsLabel.trim() || null : null,
        initials: signs(r.type) && r.initials,
        attachmentRequests: signs(r.type)
          ? r.attachmentRequests.map((a) => ({
              name: a.name.trim(),
              help: a.help.trim() || null,
              required: a.required,
            }))
          : [],
        contactId: r.contactId,
      })),
      fields: fields.map(({ key: _key, documentKey, ...f }) => ({
        ...f,
        documentIndex: docs.findIndex((d) => d.key === documentKey),
      })),
      contactId: contact?.id ?? null,
      matterId: matter?.id ?? null,
    };
    const form = new FormData();
    form.append('payload', JSON.stringify(payload));
    for (const u of uploads) form.append('files', u.file, u.file.name);
    const id = toast.loading(send ? 'Enviando para assinatura…' : 'Salvando o rascunho no ODSign…');
    try {
      const created = await api.upload<EnvelopeDetail>('/odsign/envelopes', form);
      draft.commit();
      setDirty(false);
      const description = await dropPreviousDraft();
      qc.invalidateQueries({ queryKey: ODSIGN_KEY });
      toast.success(send ? 'Envelope enviado para assinatura.' : 'Rascunho salvo no ODSign.', {
        id,
        description,
      });
      navigate(envelopePath(created.id));
    } catch (error) {
      const fieldErrors = error instanceof ApiError ? error.fieldErrors : {};
      setErrors(fieldErrors);
      const draftId = error instanceof ApiError ? (error.details?.draftId as string | undefined) : undefined;
      if (draftId) {
        draft.commit();
        setDirty(false);
        const dropped = await dropPreviousDraft();
        pendingDraft.current = draftId;
        qc.invalidateQueries({ queryKey: ODSIGN_KEY });
        toast.warning('O ODSign salvou o envelope como rascunho, com pendências.', {
          id,
          description: [errorMessage(error), dropped].filter(Boolean).join(' '),
          label: 'Abrir rascunho',
          onClick: () => navigate(envelopePath(draftId)),
        });
      } else {
        toast.error(uncertain(error) ? UNCERTAIN_MESSAGE : errorMessage(error), { id });
      }
    } finally {
      setSubmitting(null);
    }
  };

  /** Algum erro nos campos da seção (`documents`, `recipients.0.email`…): a seção recolhida abre para mostrá-lo. */
  const errorIn = (...fields: string[]) =>
    Object.keys(errors).some((k) => fields.some((f) => k === f || k.startsWith(`${f}.`)));

  const unplaced = [
    ...new Set(
      Object.entries(errors)
        .filter(([k]) => !PLACED_ERROR.test(k))
        .map(([, message]) => message),
    ),
  ];

  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit(true);
      }}
      onChange={touch}
    >
      <PageHeader
        title="Configurar envelope"
        back={<BackLink to="/app/odsign" label="Assinatura digital" />}
      />
      <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-6">
        <FormErrorSummary errors={errors} />
        <ConnectionBanner connection={connection.data} />
        <PlanUsageHint plan={plan} />
        {prefill.error ? (
          <ErrorCard
            title="Não foi possível carregar os dados para preencher o envelope."
            error={prefill.error}
          />
        ) : null}
        {prefill.copiedFrom && (
          <Banner tone="info" title={`Cópia de “${prefill.copiedFrom}”`}>
            {prefill.notes?.length
              ? prefill.notes.map((note) => (
                  <p key={note} className="m-0">
                    {note}
                  </p>
                ))
              : undefined}
          </Banner>
        )}
        {unplaced.length > 0 && (
          <Banner tone="danger" title="Não foi possível enviar">
            {unplaced.map((message) => (
              <p key={message} className="m-0">
                {message}
              </p>
            ))}
          </Banner>
        )}

        <FormSection collapsible defaultOpen title="Adicionar documentos" invalid={errorIn('documents')}>
          {/* A caixa de envio compartilhada (27/11/2026); formatos, tamanho e quantidade seguem as regras do plano do ODSign
              (`addFiles`, com as mensagens próprias), e o seletor do sistema só mostra os formatos aceitos. */}
          <div className="flex flex-col gap-2">
            <FileDrop
              files={[]}
              onChange={addFiles}
              pickerAccept={rules.extensions.map((e) => `.${e}`).join(',')}
              label="Arraste os arquivos aqui ou clique para carregar"
              buttonLabel="Carregar"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="link"
                size="sm"
                className="h-auto"
                icon={<Icon name="file-alt" />}
                onClick={() => setPickingDocs(true)}
              >
                Escolher dos documentos do Orvya
              </Button>
            </div>
          </div>
          {errors.documents && (
            <p role="alert" className="mt-2 mb-0 text-sm text-destructive">
              {errors.documents}
            </p>
          )}
          {docs.length > 0 && (
            <ul
              aria-label="Documentos do envelope"
              className="mt-4 mb-0 flex list-none flex-col divide-y divide-border rounded-lg border border-border p-0"
            >
              {docs.map((d, i) => (
                <li key={d.key} className="flex items-center gap-3 px-4 py-3">
                  <FileTypeIcon fileName={d.name} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{d.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {d.source === 'upload'
                        ? 'Carregado agora'
                        : d.source === 'document'
                          ? 'Documento do Orvya'
                          : 'Documento original do envelope copiado'}
                      {d.size ? ` · ${bytes(d.size)}` : ''}
                    </span>
                    {errors[`documents.${i}`] && (
                      <span role="alert" className="text-xs text-destructive">
                        {errors[`documents.${i}`]}
                      </span>
                    )}
                  </span>
                  <RowActionButton
                    label={`Mover ${d.name} para cima`}
                    disabled={i === 0}
                    onClick={() => moveDoc(i, -1)}
                  >
                    <Icon name="arrow-up" />
                  </RowActionButton>
                  <RowActionButton
                    label={`Mover ${d.name} para baixo`}
                    disabled={i === docs.length - 1}
                    onClick={() => moveDoc(i, 1)}
                  >
                    <Icon name="arrow-down" />
                  </RowActionButton>
                  <RowActionButton
                    label={`Remover ${d.name}`}
                    onClick={() => {
                      touch();
                      clearErrors('documents');
                      setDocs(docs.filter((x) => x.key !== d.key));
                    }}
                  >
                    <Icon name="times" />
                  </RowActionButton>
                </li>
              ))}
            </ul>
          )}
          {uploadBytes > UPLOAD_MAX_TOTAL_BYTES && !errors.documents && (
            <Banner tone="warning" className="mt-3" title="Arquivos carregados acima do limite por envio">
              Os arquivos carregados somam {bytes(uploadBytes)}; o limite por envio é de{' '}
              {bytes(UPLOAD_MAX_TOTAL_BYTES)}. Guarde os maiores em Documentos e escolha-os nos documentos do
              Orvya.
            </Banner>
          )}
        </FormSection>

        <FormSection collapsible defaultOpen title="Adicionar destinatários" invalid={errorIn('recipients')}>
          <div className="mb-4 flex flex-wrap gap-x-6 gap-y-2">
            <Checkbox
              checked={soleSigner}
              onCheckedChange={(c) => toggleSoleSigner(c === true)}
              label="Sou o único signatário"
            />
            <Checkbox
              checked={signingOrder}
              disabled={soleSigner}
              onCheckedChange={(c) => {
                touch();
                setSigningOrder(c === true);
              }}
              label="Definir a ordem de assinatura"
            />
          </div>
          {signingOrder && (
            <p className="mt-0 mb-4 text-sm text-muted-foreground">
              Cada ordem recebe o convite quando todos da anterior concluírem; destinatários com o mesmo
              número recebem juntos.
            </p>
          )}
          {errors.recipients && (
            <p role="alert" className="mt-0 mb-4 text-sm text-destructive">
              {errors.recipients}
            </p>
          )}
          <div className="flex flex-col gap-4">
            {recipients.map((r, i) => (
              <RecipientCard
                key={r.key}
                index={i}
                value={r}
                errors={errors}
                signingOrder={signingOrder}
                locked={soleSigner}
                contactName={r.contactId ? contactNames[r.contactId] : null}
                onUnlinkContact={() => updateRecipient(i, { contactId: null })}
                onChange={(patch, name) => updateRecipient(i, patch, name)}
                plan={plan ?? null}
                onRemove={
                  recipients.length > 1
                    ? () => {
                        touch();
                        clearErrors('recipients', 'fields');
                        setRecipients(recipients.filter((x) => x.key !== r.key));
                        setFields(
                          fields
                            .filter((f) => f.recipientIndex !== i)
                            .map((f) =>
                              f.recipientIndex > i ? { ...f, recipientIndex: f.recipientIndex - 1 } : f,
                            ),
                        );
                      }
                    : undefined
                }
              />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              icon={<Icon name="user-plus" />}
              disabled={soleSigner || recipients.length >= 50}
              onClick={() => {
                touch();
                setRecipients([
                  ...recipients,
                  newRecipient({ routingOrder: signingOrder ? recipients.length + 1 : null }),
                ]);
              }}
            >
              Adicionar destinatário
            </Button>
            {/* "Incluir-me" da tela Preparar do ODSign: entra como mais um signatário, com o nome e o e-mail da conta. */}
            <Button
              variant="outline"
              icon={<Icon name="user-check" />}
              disabled={soleSigner || recipients.length >= 50 || includesMe}
              onClick={() => {
                touch();
                setRecipients([
                  ...recipients,
                  newRecipient({
                    name: me.user.name,
                    email: me.user.email,
                    channel: 'email',
                    saveContact: false,
                    routingOrder: signingOrder ? recipients.length + 1 : null,
                  }),
                ]);
              }}
            >
              Incluir-me
            </Button>
            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <Icon name="clock" size="xs" aria-hidden />
              Lembretes e validade seguem os padrões da conta no ODSign.
            </span>
          </div>
        </FormSection>

        {/* Ordem e estado inicial: documentos, destinatários e vínculos abertos; mensagem e campos recolhidos (o assunto já
            vem do primeiro documento). */}
        <FormSection
          collapsible
          defaultOpen
          title="Vincular no Orvya"
          invalid={errorIn('contactId', 'matterId')}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Contato" error={errors.contactId}>
              <Autocomplete
                aria-label="Contato"
                value={contact}
                onChange={(v) => {
                  touch();
                  setContact(v);
                }}
                load={suggest('contact')}
                placeholder="Buscar contato"
              />
            </Field>
            <Field label="Processo ou caso" error={errors.matterId}>
              <Autocomplete
                aria-label="Processo ou caso"
                value={matter}
                onChange={(v) => {
                  touch();
                  setMatter(v);
                }}
                load={suggest('matter')}
                placeholder="Buscar processo"
              />
            </Field>
          </div>
        </FormSection>

        <FormSection collapsible title="Adicionar mensagem" invalid={errorIn('subject', 'message')}>
          <div className="flex flex-col gap-4">
            <Field
              label="Assunto"
              required
              error={errors.subject}
              counter={{ value: subject.length, max: 100 }}
              hint="Vai no convite. Inclua o número do contrato ou do processo."
            >
              <TextInput
                value={subject}
                maxLength={100}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setSubjectTouched(true);
                }}
              />
            </Field>
            <Field
              label="Mensagem"
              error={errors.message}
              counter={{ value: message.length, max: 10000 }}
              hint="Aparece no convite e na tela de assinatura."
            >
              <Textarea
                value={message}
                maxLength={10000}
                rows={4}
                placeholder="Olá! Segue o documento para assinatura."
                onChange={(e) => setMessage(e.target.value)}
              />
            </Field>
          </div>
        </FormSection>

        <FormSection
          collapsible
          defaultOpen={prefill.lostFields}
          title="Campos no documento"
          invalid={errorIn('fields')}
        >
          <FieldsEditor
            fields={fields}
            setFields={(f) => {
              touch();
              if (f.length < fields.length) clearErrors('fields');
              else clearErrors(...f.flatMap((row, i) => (row === fields[i] ? [] : `fields.${i}`)));
              setFields(f);
            }}
            recipients={recipients}
            docs={docs}
            errors={errors}
          />
        </FormSection>

        {/* As ações ficam só no fim do formulário, como nas demais telas do app. */}
        <div className="flex flex-wrap justify-end gap-2 pb-6">
          <Button variant="cancel" onClick={() => void draft.close(() => navigate('/app/odsign'))}>
            Cancelar
          </Button>
          <Button
            variant="outline"
            icon={<Icon name="envelope-open" />}
            loading={submitting === 'draft'}
            disabled={!!submitting || perms.readOnly}
            onClick={() => void submit(false)}
          >
            Salvar rascunho
          </Button>
          <Button
            type="submit"
            icon={<Icon name="paper-plane" />}
            loading={submitting === 'send'}
            disabled={!!submitting || perms.readOnly}
          >
            Enviar para assinatura
          </Button>
        </div>
      </div>
      <OrvyaDocumentsModal
        open={pickingDocs}
        onClose={() => setPickingDocs(false)}
        extensions={rules.extensions}
        onPick={(picked) => {
          const fresh = picked.filter((d) => !docs.some((x) => x.source === 'document' && x.id === d.id));
          if (!fresh.length)
            return toast.info(
              picked.length === 1
                ? 'Esse documento já está no envelope.'
                : 'Esses documentos já estão no envelope.',
            );
          const room = rules.maxFiles - docs.length;
          if (room <= 0) return toast.error(`Um envelope aceita até ${rules.maxFiles} documentos.`);
          const added = fresh.slice(0, room);
          touch();
          setErrors(({ documents: _d, ...rest }) => rest);
          setDocs([...docs, ...added.map((d) => ({ key: key(), source: 'document' as const, ...d }))]);
          const left = fresh.length - added.length;
          toast.success(
            added.length === 1
              ? 'Documento adicionado ao envelope.'
              : `${added.length} documentos adicionados ao envelope.`,
            left
              ? {
                  description: `Um envelope aceita até ${rules.maxFiles} documentos: ${left === 1 ? '1 ficou' : `${left} ficaram`} de fora.`,
                }
              : undefined,
          );
        }}
      />
    </form>
  );
}
