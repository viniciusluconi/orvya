import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FormModal,
  FormStack,
  Segmented,
  Skeleton,
  Switch,
  Textarea,
  TextInput,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { CardList, CardMeta, KnowledgeCard } from './cards';
import type { IconName } from '@orvya/ui';
import { documentsKey, knowledgeApi, type DocumentKind, type KnowledgeDocument } from './api';
import { DOCUMENT_KIND, DOCUMENT_STATUS, readAsBase64, useSave } from './useKnowledge';

const KINDS: { value: DocumentKind; label: string }[] = [
  { value: 'UPLOAD', label: 'Arquivo' },
  { value: 'URL', label: 'Endereço na web' },
  { value: 'TEXT', label: 'Texto colado' },
];

/** O ícone de cada origem, como no cartão de documento do Chatwoot (arquivo, endereço, texto). */
const KIND_ICON: Record<DocumentKind, IconName> = {
  UPLOAD: 'file-upload',
  URL: 'link',
  TEXT: 'align-left',
};

const size = (bytes: number | null) => {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/**
 * Documentos da base: o escritório manda um arquivo, um endereço ou um texto, e o Assistente tira dali as perguntas e
 * respostas que a equipe revisa. É de propósito que nada entra na base sem passar por essa revisão.
 */
export default function DocumentsPanel({ assistantId }: { assistantId: string }) {
  const { save, saving } = useSave();
  const q = useQuery({
    queryKey: documentsKey(assistantId),
    queryFn: ({ signal }) => knowledgeApi.documents(assistantId, signal),
    // Enquanto um documento está sendo lido, a lista se atualiza sozinha.
    refetchInterval: (query) =>
      query.state.data?.items.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING') ? 4000 : false,
  });
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<DocumentKind>('UPLOAD');
  const [title, setTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [content, setContent] = useState('');
  const [sync, setSync] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [removing, setRemoving] = useState<KnowledgeDocument | null>(null);
  const [rereading, setRereading] = useState<KnowledgeDocument | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const reset = () => {
    setKind('UPLOAD');
    setTitle('');
    setSourceUrl('');
    setContent('');
    setSync(true);
    setFile(null);
  };

  const ready =
    kind === 'UPLOAD'
      ? file !== null
      : kind === 'URL'
        ? sourceUrl.trim().length > 10
        : content.trim().length > 20;

  const submit = async () => {
    const body: Record<string, unknown> = { kind, title: title.trim() || undefined };
    if (kind === 'URL') {
      body.sourceUrl = sourceUrl.trim();
      body.syncEnabled = sync;
    }
    if (kind === 'TEXT') body.content = content.trim();
    if (kind === 'UPLOAD' && file) {
      body.fileName = file.name;
      body.mimeType = file.type || 'application/octet-stream';
      body.data = await readAsBase64(file);
    }
    const ok = await save(
      () => knowledgeApi.createDocument(assistantId, body),
      'Documento recebido. As perguntas aparecem em Perguntas quando a leitura terminar.',
      [documentsKey(assistantId)],
    );
    if (ok) {
      setAdding(false);
      reset();
    }
  };

  const reread = (d: KnowledgeDocument) =>
    save(() => knowledgeApi.reindexDocument(d.id), 'O documento entrou na fila de leitura.', [
      documentsKey(assistantId),
    ]);

  if (q.isLoading) return <Skeleton height={180} />;
  if (q.isError || !q.data)
    return (
      <ErrorCard
        title="Não foi possível carregar os documentos."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  const { items, limit } = q.data;
  return (
    <>
      <Card
        flush
        title="Documentos"
        meta={`${items.length} de ${limit}`}
        action={
          <Button disabled={items.length >= limit} onClick={() => setAdding(true)}>
            Adicionar documento
          </Button>
        }
      >
        <div className="px-4 pb-4">
          {items.length >= limit && (
            <p className="m-0 pb-4 text-sm text-muted-foreground">
              {limit === 1
                ? 'O plano permite 1 documento. Para adicionar outro, exclua este.'
                : `O plano permite ${limit} documentos, somando todos os assistentes. Para adicionar outro, exclua um.`}
            </p>
          )}
          <CardList
            label="Documentos da base"
            empty={
              <EmptyState
                compact
                illustration="documents"
                title="Nenhum documento na base"
                description="Adicione um arquivo, um endereço ou um texto para o Assistente aprender com ele."
              />
            }
          >
            {items.map((d) => (
              <KnowledgeCard
                key={d.id}
                title={d.title}
                menuLabel={`Ações de ${d.title}`}
                menu={[
                  {
                    label: 'Ler de novo',
                    disabled: d.status === 'PROCESSING' || d.status === 'PENDING',
                    onClick: () => (d.responseCount > 0 ? setRereading(d) : void reread(d)),
                  },
                  { label: 'Excluir', danger: true, onClick: () => setRemoving(d) },
                ]}
                body={d.error ? <span className="text-sm text-danger">{d.error}</span> : undefined}
                meta={
                  <>
                    <Badge tone={DOCUMENT_STATUS[d.status]?.tone ?? 'neutral'}>
                      {DOCUMENT_STATUS[d.status]?.label ?? d.status}
                    </Badge>
                    <CardMeta icon={KIND_ICON[d.kind]} title={d.sourceUrl ?? undefined}>
                      {d.sourceUrl ?? DOCUMENT_KIND[d.kind]}
                    </CardMeta>
                    {d.sizeBytes != null && <CardMeta icon="database">{size(d.sizeBytes)}</CardMeta>}
                    <CardMeta icon="question-circle">
                      {d.responseCount === 1 ? '1 pergunta' : `${d.responseCount} perguntas`}
                    </CardMeta>
                    {d.kind === 'URL' && (
                      <Switch
                        checked={d.syncEnabled}
                        onChange={(v) =>
                          void save(
                            () => knowledgeApi.updateDocument(d.id, { syncEnabled: v }),
                            v
                              ? 'O Orvya vai reler essa página todo dia.'
                              : 'A releitura automática foi desligada.',
                            [documentsKey(assistantId)],
                          )
                        }
                        label={d.syncEnabled ? 'Relido todo dia' : 'Sem releitura'}
                      />
                    )}
                  </>
                }
              />
            ))}
          </CardList>
        </div>
      </Card>

      <FormModal
        open={adding}
        placement="drawer"
        onClose={() => {
          setAdding(false);
          reset();
        }}
        title="Adicionar documento"
        description="O Assistente lê o documento e propõe perguntas e respostas. Nada vai ao ar antes de a equipe aprovar."
        confirmLabel="Adicionar"
        loading={saving}
        disabled={!ready}
        onConfirm={() => void submit()}
      >
        <FormStack>
          <Field label="De onde vem" htmlFor="document-kind">
            <Segmented
              value={kind}
              onChange={(v) => setKind(v)}
              options={KINDS}
              ariaLabel="De onde vem o documento"
            />
          </Field>
          {kind === 'UPLOAD' && (
            <Field
              label="Arquivo"
              htmlFor="document-file"
              hint="PDF ou arquivo de texto (TXT, Markdown, CSV), até 10 MB. Documento do Word: salve como PDF."
            >
              <div className="flex items-center gap-3">
                <input
                  ref={picker}
                  id="document-file"
                  type="file"
                  className="sr-only"
                  accept=".pdf,.txt,.md,.markdown,.csv,text/plain,text/markdown,text/csv,application/pdf"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                <Button variant="outline" onClick={() => picker.current?.click()}>
                  Escolher arquivo
                </Button>
                <span className="truncate text-sm text-muted-foreground">
                  {file ? `${file.name} · ${size(file.size)}` : 'Nenhum arquivo escolhido'}
                </span>
              </div>
            </Field>
          )}
          {kind === 'URL' && (
            <>
              <Field
                label="Endereço da página"
                htmlFor="document-url"
                hint="Uma página pública da web, como a página de perguntas frequentes do escritório."
              >
                <TextInput
                  id="document-url"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://"
                />
              </Field>
              <Switch
                checked={sync}
                onChange={setSync}
                label="Reler a página todo dia, para acompanhar mudanças"
              />
              <p className="-mt-2 mb-0 text-xs text-muted-foreground">
                Quando a página muda, as perguntas dela que ninguém editou são trocadas pelas novas, que esperam a
                aprovação da equipe, e a leitura gasta créditos. Sem mudança, nada é gasto.
              </p>
            </>
          )}
          {kind === 'TEXT' && (
            <Field label="Texto" htmlFor="document-content" hint="Cole o texto que o Assistente deve conhecer.">
              <Textarea
                id="document-content"
                rows={10}
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </Field>
          )}
          <Field
            label="Nome na base"
            htmlFor="document-title"
            hint="Em branco: usamos o nome do arquivo ou da página."
          >
            <TextInput id="document-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </FormStack>
      </FormModal>

      <FormModal
        open={rereading !== null}
        onClose={() => setRereading(null)}
        title="Ler de novo"
        description={
          rereading
            ? `As perguntas de «${rereading.title}» que ninguém editou saem da base, inclusive as que estão no ar, e as novas esperam a aprovação da equipe. As editadas continuam. A leitura gasta créditos do Assistente.`
            : ''
        }
        confirmLabel="Ler de novo"
        loading={saving}
        onConfirm={() => {
          if (!rereading) return;
          void reread(rereading).then((ok) => {
            if (ok) setRereading(null);
          });
        }}
      />

      <FormModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Excluir documento"
        description={
          removing
            ? `«${removing.title}» sai da base${
                removing.responseCount === 0
                  ? ''
                  : removing.responseCount === 1
                    ? ' com a pergunta que veio dele'
                    : ` com as ${removing.responseCount} perguntas que vieram dele`
              }. Não tem como desfazer.`
            : ''
        }
        confirmLabel="Excluir"
        danger
        loading={saving}
        onConfirm={() => {
          if (!removing) return;
          void save(() => knowledgeApi.removeDocument(removing.id), 'Documento excluído.', [
            documentsKey(assistantId),
          ]).then((ok) => {
            if (ok) setRemoving(null);
          });
        }}
      />
    </>
  );
}
