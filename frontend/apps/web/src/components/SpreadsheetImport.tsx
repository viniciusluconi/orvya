import { useEditorGuard } from '@/lib/useEditorGuard';
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Field, FileDrop, Modal, Select, Table, Textarea, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';

/** Campo do Orvya que recebe uma coluna da planilha. */
export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
}

interface Preview {
  header: string[];
  rows: string[][];
  total: number;
  mapping: Record<string, number>;
}

export interface ImportOutcome {
  created: number;
  rejectedCsv: string;
  errors: { line: number; message: string }[];
  warnings?: { line: number; message: string }[];
}

type Mapping = Record<string, number | ''>;

const COLUMN_LETTER = (i: number) =>
  String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : '');

/**
 * Importação de planilha (CSV ou XLSX) em três passos: arquivo (com o modelo para baixar), colunas (cada campo do
 * Orvya recebe uma coluna da planilha, com a prévia das primeiras linhas) e resultado (com o motivo de cada linha
 * recusada e a reimportação só delas).
 */
export function SpreadsheetImport({
  title,
  endpoint,
  templateName,
  fields,
  noun,
  invalidate,
  maxLabel,
  extraResult,
  onClose,
}: {
  title: string;
  /** Rota da importação; a prévia é `${endpoint}/preview` e o modelo, `${endpoint}/template`. */
  endpoint: string;
  templateName: string;
  fields: ImportField[];
  noun: { one: string; many: string; imported: [string, string] };
  invalidate: string[];
  maxLabel: string;
  extraResult?: (result: ImportOutcome & Record<string, unknown>) => ReactNode;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [result, setResult] = useState<(ImportOutcome & Record<string, unknown>) | null>(null);
  const [rejected, setRejected] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const imported = (n: number) => `${n} ${n === 1 ? noun.imported[0] : noun.imported[1]}`;
  const lines = (n: number) => `${n} ${n === 1 ? 'linha não importada' : 'linhas não importadas'}`;
  const failure = (e: unknown) =>
    e instanceof ApiError ? (e.fieldErrors.file ?? errorMessage(e)) : errorMessage(e);

  // O arquivo da prévia: a importação envia este, mesmo que outro tenha sido escolhido enquanto a prévia carregava.
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const read = useMutation({
    mutationFn: (file: File) => {
      const f = new FormData();
      f.append('file', file);
      return api.upload<Preview>(`${endpoint}/preview`, f);
    },
    onSuccess: (p, file) => {
      setPreviewFile(file);
      setPreview(p);
      setMapping(Object.fromEntries(fields.map((field) => [field.key, p.mapping[field.key] ?? ''])));
    },
    // A planilha recusada inteira (vazia, linhas demais, aspas abertas) traz o motivo no campo `file`.
    onError: (e) => toast.error(failure(e)),
  });
  const send = useMutation({
    mutationFn: () => {
      const f = new FormData();
      f.append(
        'file',
        result
          ? new File([rejected], `${noun.many}-rejeitados.csv`, { type: 'text/csv' })
          : (previewFile ?? files[0]),
      );
      const chosen = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== ''));
      f.append('mapping', JSON.stringify(chosen));
      return api.upload<ImportOutcome & Record<string, unknown>>(endpoint, f);
    },
    onMutate: () => toast.loading(result ? 'Reimportando linhas rejeitadas…' : `Importando ${noun.many}…`),
    onSuccess: (r, _v, id) => {
      // Nova tentativa (só as linhas corrigidas): soma o que entrou e guarda os avisos e contagens das anteriores.
      setResult((previous) => {
        const next: ImportOutcome & Record<string, unknown> = {
          ...r,
          created: (previous?.created ?? 0) + r.created,
        };
        if (previous?.warnings?.length || r.warnings?.length)
          next.warnings = [...(previous?.warnings ?? []), ...(r.warnings ?? [])];
        // Avisos de possíveis repetidos (contatos) também se somam.
        if (Array.isArray(previous?.duplicates) && Array.isArray(r.duplicates))
          next.duplicates = [...previous.duplicates, ...r.duplicates];
        if (typeof next.monitored === 'number' && typeof previous?.monitored === 'number')
          next.monitored = previous.monitored + next.monitored;
        return next;
      });
      setRejected(r.rejectedCsv);
      for (const key of invalidate) void qc.invalidateQueries({ queryKey: [key] });
      const rejectedLines = r.errors.length;
      if (!rejectedLines)
        toast[r.created ? 'success' : 'warning'](
          r.created ? `${imported(r.created)}.` : `Nenhum ${noun.one} foi encontrado na planilha.`,
          { id },
        );
      else
        toast[r.created ? 'warning' : 'error'](
          r.created
            ? `${imported(r.created)}. ${lines(rejectedLines)}.`
            : `Nenhum ${noun.one} foi importado. ${lines(rejectedLines)}.`,
          { id, description: 'Corrija as linhas rejeitadas e reimporte.' },
        );
    },
    onError: (e, _v, id) => toast.error(failure(e), { id }),
  });
  const editor = useEditorGuard({ files: files.map((file) => file.name), rejected }, send.isPending);
  const requestClose = () => editor.close(onClose);
  const downloadRejected = () => {
    const url = URL.createObjectURL(new Blob([rejected], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${noun.many}-rejeitados.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const template = (format: 'xlsx' | 'csv') =>
    void api.download(`${endpoint}/template`, { format }, `${templateName}.${format}`);
  const missing = fields.filter((field) => field.required && mapping[field.key] === '');
  const step = result ? 'result' : preview ? 'map' : 'file';
  const columnOptions = (preview?.header ?? []).map((name, i) => ({
    value: String(i),
    label: `${COLUMN_LETTER(i)} · ${name || '(sem nome)'}`,
  }));
  const mapped = fields.filter((field) => mapping[field.key] !== '');

  return (
    <Modal
      open
      size={step === 'map' ? 'wide' : undefined}
      onClose={requestClose}
      title={title}
      footer={
        step === 'result' ? (
          <>
            <Button variant="outline" onClick={requestClose}>
              Concluir
            </Button>
            {result!.errors.length > 0 && (
              <Button disabled={!rejected.trim()} loading={send.isPending} onClick={() => send.mutate()}>
                Reimportar
              </Button>
            )}
          </>
        ) : step === 'map' ? (
          <>
            <Button variant="cancel" onClick={() => setPreview(null)} disabled={send.isPending}>
              Voltar
            </Button>
            <Button disabled={missing.length > 0} loading={send.isPending} onClick={() => send.mutate()}>
              {`Importar ${preview!.total} ${preview!.total === 1 ? 'linha' : 'linhas'}`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="cancel" onClick={requestClose}>
              Cancelar
            </Button>
            <Button
              disabled={!files.length}
              loading={read.isPending}
              onClick={() => files[0] && read.mutate(files[0])}
            >
              Continuar
            </Button>
          </>
        )
      }
    >
      {step === 'result' ? (
        <div className="stack-sm">
          <p className="m-0">{imported(result!.created)}.</p>
          {extraResult?.(result!)}
          {!!result!.warnings?.length && (
            <ul className="m-0 max-h-[160px] overflow-auto pl-5 text-sm text-warning">
              {result!.warnings.map((w) => (
                <li key={`w-${w.line}`}>
                  Linha {w.line}: {w.message}
                </li>
              ))}
            </ul>
          )}
          {/* Primeiro o motivo de cada linha; depois o texto para corrigir e reenviar só essas linhas. */}
          {result!.errors.length > 0 && (
            <>
              <p className="m-0">{lines(result!.errors.length)}:</p>
              <ul className="m-0 max-h-[200px] overflow-auto pl-5 text-sm text-destructive">
                {result!.errors.map((e) => (
                  <li key={e.line}>
                    Linha {e.line}: {e.message}
                  </li>
                ))}
              </ul>
              <Field label="Corrigir linhas rejeitadas (CSV)" hint="Só estas linhas são reenviadas.">
                <Textarea rows={6} value={rejected} onChange={(event) => setRejected(event.target.value)} />
              </Field>
              <div>
                <Button variant="link" size="sm" onClick={downloadRejected}>
                  Baixar linhas rejeitadas
                </Button>
              </div>
            </>
          )}
        </div>
      ) : step === 'map' ? (
        <div className="stack-sm">
          <p className="m-0">
            Escolha a coluna da planilha de cada campo do Orvya. As colunas sem campo não são importadas.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <Field
                key={field.key}
                label={field.label}
                required={field.required}
                htmlFor={`map-${field.key}`}
              >
                <Select
                  id={`map-${field.key}`}
                  value={mapping[field.key] === '' ? '' : String(mapping[field.key])}
                  onChange={(e) =>
                    setMapping({
                      ...mapping,
                      [field.key]: e.target.value === '' ? '' : Number(e.target.value),
                    })
                  }
                  options={[{ value: '', label: 'Não importar' }, ...columnOptions]}
                />
              </Field>
            ))}
          </div>
          <p className="m-0 mt-2 text-sm text-muted-foreground">
            Prévia das primeiras linhas, como vão entrar no Orvya:
          </p>
          <Table<{ index: number; cells: string[] }>
            caption="Prévia da importação"
            rows={preview!.rows.map((cells, index) => ({ index, cells }))}
            rowKey={(row) => String(row.index)}
            columns={mapped.map((field) => ({
              key: field.key,
              header: field.label,
              render: (row) => row.cells[mapping[field.key] as number] || '—',
            }))}
          />
        </div>
      ) : (
        <div className="stack-sm">
          <p className="m-0">
            Planilha <strong>.xlsx</strong> ou <strong>.csv</strong>, com até {maxLabel}. No próximo passo,
            você escolhe a coluna de cada campo.
          </p>
          <p className="m-0 text-sm">
            Baixar exemplo:{' '}
            <Button variant="link" size="inline" className="align-baseline" onClick={() => template('xlsx')}>
              .xlsx
            </Button>{' '}
            ·{' '}
            <Button variant="link" size="inline" className="align-baseline" onClick={() => template('csv')}>
              .csv
            </Button>
          </p>
          <FileDrop
            files={files}
            onChange={(f) => setFiles(f.slice(-1))}
            multiple={false}
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            label="Arraste a planilha aqui ou clique para carregar"
            buttonLabel="Enviar planilha"
          />
        </div>
      )}
    </Modal>
  );
}
