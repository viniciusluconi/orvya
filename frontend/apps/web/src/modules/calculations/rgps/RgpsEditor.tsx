import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Badge,
  Banner,
  Button,
  Card,
  Disclosure,
  Field,
  FormRow,
  Icon,
  IconButton,
  TextInput,
  useConfirm,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime, plural } from '@/lib/format';
import { suggest } from '@/lib/lookups';
import { contentSignature, useEditorGuard } from '@/lib/useEditorGuard';
import {
  isRunning,
  RGPS_STATUS_LABEL,
  RGPS_STATUS_TONE,
  rgpsPath,
  useReading,
  useRgpsIntegration,
  type ReadingType,
  type RgpsDetail,
  type RgpsKind,
} from './api';

type Options = RgpsDetail['options'];

/** O servidor devolve no máximo este número de itens a corrigir (RgpsInput::assert). */
const SERVER_ERRORS_MAX = 40;

const fieldErrors = (e: unknown) => (e instanceof ApiError ? Object.values(e.fieldErrors) : []);

/** Só o que a pessoa edita conta como mudança de outra sessão: a fila também muda a versão (updatedAt) ao calcular. */
const savedContent = (d?: RgpsDetail<object>) =>
  d && contentSignature([d.input, d.description, d.options, d.matter, d.contact]);

/**
 * Estado e ações comuns às calculadoras da Fábrica (RGPS Benefícios e RGPS Atrasados): carregar, salvar rascunho,
 * salvar e calcular (fila da Fábrica, acompanhada até o resultado), duplicar e excluir, com os vínculos de processo e
 * pessoa e o aviso de edição em outra sessão.
 */
export function useRgpsEditor<I extends object>(
  kind: RgpsKind,
  defaults: () => I,
  /** O que vai ao cálculo de cada tipo: sem o que a tela dele não mostra. */
  relevant: (input: I, kind: RgpsKind) => I = (current) => current,
) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const integration = useRgpsIntegration();
  const [input, setInput] = useState<I>(defaults);
  const [description, setDescription] = useState('');
  const [options, setOptions] = useState<Options>({});
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [contact, setContact] = useState<AcOption | null>(null);
  const [linkErrors, setLinkErrors] = useState<{ matter?: string; contact?: string }>({});
  const [busy, setBusy] = useState(false);
  // O que faltava no cálculo recém-criado vem com a troca de rota; ao recarregar ou voltar, a lista não reaparece.
  const [errors, setErrors] = useState<string[]>(
    () =>
      (navigationType !== 'POP' && (location.state as { rgpsErrors?: string[] } | null)?.rgpsErrors) || [],
  );
  const detail = useQuery({
    queryKey: ['rgps-calculation', id],
    enabled: !!id,
    queryFn: ({ signal }) => api.get<RgpsDetail<I>>(`/rgps-calculations/${id}`, undefined, { signal }),
    refetchInterval: ({ state: { data } }) =>
      isRunning(data?.status) ? (data?.stalled ? 30_000 : 3000) : false,
  });
  const loadedId = useRef<string | undefined>(undefined);
  const saved = useMemo(() => savedContent(detail.data), [detail.data]);
  const editor = useEditorGuard(
    { input, description, options, matter, contact },
    busy,
    !id || !!detail.data,
    saved,
  );
  useEffect(() => {
    if (!detail.data || (editor.dirty && loadedId.current === id)) return;
    loadedId.current = id;
    editor.hydrate();
    setInput({ ...defaults(), ...(detail.data.input as I) });
    setDescription(detail.data.description);
    setOptions(detail.data.options ?? {});
    setMatter(detail.data.matter ? { id: detail.data.matter.id, label: detail.data.matter.title } : null);
    setContact(detail.data.contact ? { id: detail.data.contact.id, label: detail.data.contact.name } : null);
  }, [detail.data]);
  const dirty = useRef(false);
  dirty.current = editor.dirty;
  // Vínculos vindos do processo ou da pessoa ("Novo cálculo" a partir deles).
  useEffect(() => {
    if (id) return;
    let active = true;
    const matterId = params.get('matterId');
    const contactId = params.get('contactId');
    // O vínculo entra na base do formulário, a não ser que a pessoa já tenha digitado: aí nada pode passar por salvo.
    const link = (set: typeof setMatter, option: AcOption) => {
      if (!active) return;
      if (!dirty.current) editor.hydrate();
      set((chosen) => chosen ?? option);
    };
    const failed = (key: 'matter' | 'contact') => (e: unknown) => {
      if (active) setLinkErrors((current) => ({ ...current, [key]: errorMessage(e) }));
    };
    if (matterId)
      void api
        .get<{ id: string; title: string }>(`/matters/${matterId}`)
        .then((r) => link(setMatter, { id: r.id, label: r.title }))
        .catch(failed('matter'));
    if (contactId)
      void api
        .get<{ id: string; name: string }>(`/contacts/${contactId}`)
        .then((r) => link(setContact, { id: r.id, label: r.name }))
        .catch(failed('contact'));
    return () => {
      active = false;
    };
  }, [id, params]);
  // Aviso quando a Fábrica devolve o resultado (a tela acompanha a fila).
  const lastStatus = useRef(detail.data?.status);
  useEffect(() => {
    const status = detail.data?.status;
    if (isRunning(lastStatus.current) && status === 'COMPUTED') {
      toast.success('Cálculo concluído pela Fábrica de Cálculos.');
      void qc.invalidateQueries({ queryKey: ['rgps-calculations'] });
      void qc.invalidateQueries({ queryKey: ['saved-calculations'] });
    } else if (isRunning(lastStatus.current) && status === 'FAILED') {
      toast.error('A Fábrica de Cálculos não concluiu o cálculo. Veja o motivo na tela.');
    }
    lastStatus.current = status;
  }, [detail.data?.status]);

  const currentKind = detail.data?.kind ?? kind;
  const editable = !perms.readOnly && (!id || detail.data?.canManage === true);
  const stalled = detail.data?.stalled === true;
  const running = isRunning(detail.data?.status) && !stalled;

  const action = async (loading: string, fn: () => Promise<string>) => {
    setBusy(true);
    setErrors([]);
    const toastId = toast.loading(loading);
    try {
      toast.success(await fn(), { id: toastId });
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const body = {
      kind: currentKind,
      description,
      input: relevant(input, currentKind),
      options,
      matterId: matter?.id ?? null,
      contactId: contact?.id ?? null,
      expectedUpdatedAt: id ? detail.data?.updatedAt : undefined,
    };
    const r = id
      ? await api.put<{ id: string }>(`/rgps-calculations/${id}`, body)
      : await api.post<{ id: string }>('/rgps-calculations', body);
    editor.commit();
    await qc.invalidateQueries({ queryKey: ['rgps-calculations'] });
    await qc.invalidateQueries({ queryKey: ['saved-calculations'] });
    // Relê já a versão gravada: o envio à fila pode ser recusado, e o próximo salvar precisa dela.
    if (id) {
      const { data, isSuccess } = await detail.refetch();
      if (isSuccess) editor.adoptRemote(savedContent(data));
    }
    return r.id;
  };
  /** O cálculo novo passa a ter endereço próprio: daqui em diante, salvar altera em vez de criar outro. */
  const openCreated = (savedId: string, rgpsErrors: string[] = []) => {
    editor.commit();
    navigate(rgpsPath(currentKind, savedId), { replace: true, state: { rgpsErrors } });
  };
  const saveDraft = () =>
    action('Salvando cálculo…', async () => {
      const savedId = await save();
      if (!id) openCreated(savedId);
      return 'Cálculo salvo.';
    });
  const saveAndRun = () =>
    action('Salvando e enviando à Fábrica de Cálculos…', async () => {
      const savedId = await save();
      try {
        await api.post(`/rgps-calculations/${savedId}/run`);
      } catch (e) {
        if (!id) openCreated(savedId, fieldErrors(e));
        // A resposta pode ter se perdido com o cálculo já na fila.
        else void detail.refetch();
        throw e;
      }
      await qc.invalidateQueries({ queryKey: ['rgps-calculation', savedId] });
      if (!id) openCreated(savedId);
      return 'Cálculo enviado. O resultado aparece aqui assim que a Fábrica responder.';
    });
  const duplicate = async () => {
    if (
      editor.dirty &&
      !(await confirm({
        title: 'Duplicar sem as alterações?',
        message:
          'A cópia sai do cálculo como ele está salvo. As alterações não salvas desta tela serão perdidas.',
        confirmLabel: 'Duplicar',
        danger: true,
      }))
    )
      return;
    await action('Duplicando cálculo…', async () => {
      const r = await api.post<{ id: string }>(`/rgps-calculations/${id}/duplicate`);
      editor.commit();
      navigate(rgpsPath(currentKind, r.id));
      return 'Cálculo duplicado.';
    });
  };
  const remove = async () => {
    const ok = await confirm({
      title: 'Excluir cálculo?',
      message: 'A entrada, o resultado e os demonstrativos salvos serão excluídos.',
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    await action('Excluindo cálculo…', async () => {
      await api.del(`/rgps-calculations/${id}`);
      editor.commit();
      await qc.invalidateQueries({ queryKey: ['saved-calculations'] });
      navigate('/app/calculos/meus');
      return 'Cálculo excluído.';
    });
  };
  const patch = (value: Partial<I>) => setInput((current) => ({ ...current, ...value }));

  return {
    id,
    detail,
    integration,
    input,
    setInput,
    patch,
    description,
    setDescription,
    options,
    setOptions,
    matter,
    setMatter,
    contact,
    setContact,
    linkErrors,
    busy,
    errors,
    readOnly: perms.readOnly,
    editable,
    running,
    stalled,
    editor,
    currentKind,
    saveDraft,
    saveAndRun,
    duplicate,
    remove,
    canRun: editable && !busy && !running && integration.data?.active === true,
  };
}

export type RgpsEditor<I extends object> = ReturnType<typeof useRgpsEditor<I>>;

/** Duplicar e excluir no cabeçalho do cálculo salvo. */
export function RgpsHeaderActions<I extends object>({ editor }: { editor: RgpsEditor<I> }) {
  if (!editor.id) return null;
  return (
    <>
      {editor.detail.data && (
        <Badge tone={RGPS_STATUS_TONE[editor.detail.data.status]}>
          {RGPS_STATUS_LABEL[editor.detail.data.status]}
        </Badge>
      )}
      <IconButton label="Duplicar" disabled={editor.busy || editor.readOnly} onClick={editor.duplicate}>
        <Icon name="copy" />
      </IconButton>
      {editor.editable && (
        <IconButton label="Excluir" disabled={editor.busy || editor.running} onClick={editor.remove}>
          <Icon name="trash-alt" />
        </IconButton>
      )}
    </>
  );
}

/** Avisos do topo: integração indisponível, edição em outra sessão, fila, falha e erros de validação. */
export function RgpsNotices<I extends object>({ editor }: { editor: RgpsEditor<I> }) {
  const d = editor.detail.data;
  return (
    <>
      {editor.integration.data && !editor.integration.data.active && (
        <Banner tone="warning">{editor.integration.data.message}</Banner>
      )}
      {editor.integration.isError && !editor.integration.data && (
        <Banner
          tone="warning"
          action={
            <Button
              variant="outline"
              size="sm"
              loading={editor.integration.isFetching}
              onClick={() => void editor.integration.refetch()}
            >
              Tentar novamente
            </Button>
          }
        >
          Não foi possível consultar a integração com a Fábrica de Cálculos. Sem ela, dá para salvar o
          rascunho, mas não para calcular nem ler arquivos.
        </Banner>
      )}
      {editor.editor.remoteChanged && (
        <Banner tone="warning">
          O cálculo mudou em outra sessão. Suas alterações foram mantidas; confira antes de salvar.
        </Banner>
      )}
      {editor.linkErrors.matter && !editor.matter && (
        <Banner tone="warning">
          O processo não foi vinculado: {editor.linkErrors.matter} Escolha-o no campo Processo.
        </Banner>
      )}
      {editor.linkErrors.contact && !editor.contact && (
        <Banner tone="warning">
          A pessoa não foi vinculada: {editor.linkErrors.contact} Escolha-a no campo Pessoa.
        </Banner>
      )}
      {d && editor.running && (
        <Banner tone="progress" title={RGPS_STATUS_LABEL[d.status]}>
          {d.error?.message ?? 'Pode sair desta tela: o resultado fica salvo aqui.'}
        </Banner>
      )}
      {editor.stalled && (
        <Banner tone="warning" title="Cálculo parado na fila há mais de 20 minutos">
          Os dados estão salvos, mas o resultado não chegou.{' '}
          {editor.editable
            ? 'Envie o cálculo de novo.'
            : editor.readOnly
              ? 'O cálculo não pode ser enviado de novo no modo somente leitura.'
              : 'Quem criou o cálculo ou um coordenador pode enviá-lo de novo.'}
        </Banner>
      )}
      {d?.status === 'FAILED' && d.error && (
        <Banner tone="danger" title="A Fábrica de Cálculos não concluiu o cálculo">
          <span className="whitespace-pre-line">{d.error.message}</span>
        </Banner>
      )}
      {editor.errors.length > 0 && (
        <Banner tone="danger" title="Confira os dados do cálculo">
          <ul className="m-0 list-disc pl-5">
            {editor.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          {editor.errors.length >= SERVER_ERRORS_MAX && (
            <p className="m-0 mt-2">Pode haver outros: corrija estes e calcule de novo para conferir.</p>
          )}
        </Banner>
      )}
    </>
  );
}

/** Descrição, processo e pessoa do cálculo. */
export function RgpsLinksFields<I extends object>({
  editor,
  extra,
}: {
  editor: RgpsEditor<I>;
  extra?: ReactNode;
}) {
  return (
    <FormRow cols={3}>
      <Field label="Descrição" htmlFor="rgps-description">
        <TextInput
          id="rgps-description"
          maxLength={400}
          value={editor.description}
          onChange={(e) => editor.setDescription(e.target.value)}
          placeholder="Ex.: Aposentadoria — Maria da Silva"
        />
      </Field>
      <Field label="Processo">
        <Autocomplete
          aria-label="Processo"
          value={editor.matter}
          onChange={editor.setMatter}
          load={suggest('matter')}
          placeholder="Vincular processo"
        />
      </Field>
      <Field label="Pessoa">
        <Autocomplete
          aria-label="Pessoa"
          value={editor.contact}
          onChange={editor.setContact}
          load={suggest('contact')}
          placeholder="Vincular pessoa"
        />
      </Field>
      {extra}
    </FormRow>
  );
}

/** O que a tela fez com o arquivo lido: importou, a pessoa desistiu na confirmação ou não havia nada a importar. */
export type ReadingOutcome = 'imported' | 'cancelled' | 'empty';

/** Botão de arquivo que manda o documento para leitura pela Fábrica e devolve o resultado. */
export function ReadingButton<T>({
  type,
  label,
  accept,
  onResult,
  disabled,
}: {
  type: ReadingType;
  label: string;
  accept: string;
  onResult: (result: T, messages: string[]) => Promise<ReadingOutcome>;
  disabled?: boolean;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const { reading, start } = useReading<T>(async (result, messages) => {
    const outcome = await onResult(result, messages);
    if (outcome === 'imported') toast.success('Arquivo lido e dados importados.');
    if (outcome === 'empty')
      toast.warning('O arquivo não traz dados para este cálculo. Confira se é o arquivo certo.');
  });
  const running = reading.state === 'running';
  const readingFile = useRef<string | null>(null);
  readingFile.current = running ? reading.fileName : null;
  // Salvar o cálculo novo ou sair da tela para a leitura no meio: sem o aviso, os dados pareceriam importados.
  useEffect(
    () => () => {
      if (readingFile.current)
        toast.warning(
          `A leitura de ${readingFile.current} foi interrompida porque a tela mudou. Envie o arquivo de novo.`,
        );
    },
    [],
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void start(type, f);
        }}
      />
      <Button
        type="button"
        variant="outline"
        icon={<Icon name="file-upload" />}
        loading={running}
        disabled={disabled || running}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      {reading.state === 'running' && (
        <span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Lendo {reading.fileName} na Fábrica…
        </span>
      )}
      {reading.state === 'failed' && (
        <span className="min-w-0 text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
          {reading.error}
        </span>
      )}
    </span>
  );
}

function MessageList({ messages }: { messages: string[] }) {
  return (
    <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      {messages.map((m, i) => (
        <li key={i}>{m}</li>
      ))}
    </ul>
  );
}

/** Demonstrativos em PDF, permalinks para reabrir na Fábrica e a data do cálculo. */
export function RgpsOutputs<I extends object>({ editor }: { editor: RgpsEditor<I> }) {
  const toast = useToast();
  const d = editor.detail.data;
  const [saving, setSaving] = useState<string | null>(null);
  if (!d || d.status !== 'COMPUTED') return null;
  const links = Object.entries(d.permalinks ?? {}).filter(
    ([, url]) => typeof url === 'string' && url.startsWith('https://'),
  );
  const saveToDocuments = async (part: string, label: string) => {
    setSaving(part);
    const id = toast.loading('Salvando em Documentos…');
    try {
      await api.post(`/rgps-calculations/${d.id}/save-pdf/${part}`);
      toast.success(`${label} salvo em Documentos${d.matter ? ', no processo vinculado' : ''}.`, { id });
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally {
      setSaving(null);
    }
  };
  return (
    <Card
      title="Demonstrativos"
      meta={
        d.computedAt
          ? `Calculado pela Fábrica de Cálculos em ${dateTime(d.computedAt)}. Ferramenta de apoio: o resultado não é oficial.`
          : undefined
      }
    >
      <div className="space-y-3">
        {d.pdfs.length === 0 && (
          <p className="m-0 text-sm text-muted-foreground">
            {d.kind === 'VALOR_CAUSA'
              ? 'Este cálculo não gera demonstrativo em PDF.'
              : `O demonstrativo em PDF não veio com o resultado. Calcule de novo para tentar recebê-lo${links.length ? ' ou reabra o cálculo na Fábrica pelo link abaixo' : ''}.`}
          </p>
        )}
        {d.pdfs.map((pdf) => (
          <div key={pdf.part} className="flex flex-wrap items-center gap-2">
            <Icon name="file-alt" aria-hidden />
            <span className="min-w-0 flex-1">
              {pdf.label}
              {pdf.pages ? ` · ${pdf.pages} ${pdf.pages === 1 ? 'página' : 'páginas'}` : ''}
            </span>
            <Button
              variant="outline"
              size="sm"
              icon={<Icon name="download" />}
              onClick={() =>
                void api
                  .download(`/rgps-calculations/${d.id}/pdf/${pdf.part}`, undefined, pdf.name)
                  .catch((e) => toast.error(errorMessage(e)))
              }
            >
              Baixar
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon={<Icon name="folder-open" />}
              loading={saving === pdf.part}
              disabled={!!saving || editor.readOnly}
              onClick={() => void saveToDocuments(pdf.part, pdf.label)}
            >
              Salvar em Documentos
            </Button>
          </div>
        ))}
        {links.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            {links.map(([part, url]) => (
              <Button
                key={part}
                variant="ghost"
                size="sm"
                className="max-sm:h-auto max-sm:min-h-(--control-h-md) max-sm:max-w-full max-sm:py-1.5 max-sm:text-left max-sm:whitespace-normal"
                icon={<Icon name="external-link" />}
                onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
              >
                Reabrir {part === 'rmi' ? 'a RMI' : part === 'tempo' ? 'o tempo' : 'os atrasados'} na Fábrica
                de Cálculos
              </Button>
            ))}
          </div>
        )}
        {d.messages.length > 0 && <MessageList messages={d.messages.slice(0, 20)} />}
        {d.messages.length > 20 && (
          <Disclosure title={`Mais ${plural(d.messages.length - 20, 'aviso', 'avisos')}`}>
            <MessageList messages={d.messages.slice(20)} />
          </Disclosure>
        )}
      </div>
    </Card>
  );
}

/** Rodapé com Salvar rascunho e Salvar e calcular. */
export function RgpsFormActions<I extends object>({
  editor,
  runLabel = 'Salvar e calcular',
}: {
  editor: RgpsEditor<I>;
  runLabel?: string;
}) {
  return (
    <div className="form-actions">
      <Button
        variant="outline"
        disabled={!editor.editable || editor.busy || editor.running}
        onClick={editor.saveDraft}
      >
        Salvar rascunho
      </Button>
      <Button
        disabled={!editor.canRun}
        loading={editor.busy}
        onClick={editor.saveAndRun}
        title={
          editor.integration.data?.active === false
            ? (editor.integration.data.message ?? undefined)
            : undefined
        }
      >
        {runLabel}
      </Button>
    </div>
  );
}
