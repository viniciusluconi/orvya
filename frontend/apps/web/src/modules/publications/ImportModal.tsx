import { CodeBlock, Disclosure } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Field, FileDrop, Modal, Segmented, Textarea, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';

type LineError = { line: number; message: string };
/** `duplicated`: as que o escritório já tinha ou que se repetem no arquivo, não gravadas de novo. */
type ImportResult = {
  imported: number;
  duplicated?: number;
  rejected: number;
  errors: LineError[];
  rejectedItems: unknown[];
};

/**
 * Erros por linha da recusa: o CSV volta com `details.errors`; a lista JSON é validada inteira antes da importação e volta
 * com `fieldErrors` em `items.<índice>.<campo>`, agrupados aqui por linha no mesmo formato.
 */
export function importLineErrors(error: ApiError): LineError[] | null {
  if (Array.isArray(error.details?.errors)) return error.details!.errors as LineError[];
  const byLine = new Map<number, string[]>();
  for (const { path, message } of error.details?.fieldErrors ?? []) {
    const match = /^items\.(\d+)(?:\.(.+))?$/.exec(path);
    if (!match) continue;
    const line = Number(match[1]) + 1;
    byLine.set(line, [...(byLine.get(line) ?? []), `${match[2] ?? 'linha'}: ${message}`]);
  }
  return byLine.size
    ? [...byLine]
        .sort(([a], [b]) => a - b)
        .map(([line, messages]) => ({ line, message: messages.join('; ') }))
    : null;
}

/**
 * Texto do arquivo escolhido. O "CSV (separado por ponto e vírgula)" do Excel em português sai em Windows-1252: lido como
 * UTF-8, cada acento viraria um símbolo.
 */
export function importText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** O pedido inteiro, com o texto do arquivo, cabe em 2 MB no servidor. */
const MAX_SIZE = 2 * 1024 * 1024;

const lineCount = (n: number) => `${n} ${n === 1 ? 'linha' : 'linhas'}`;

const EXAMPLE =
  'data;diario;conteudo;cnj\n20/10/2026;DJE-SP;"Intimação: manifeste-se a parte no prazo de 15 dias.";1000123-45.2026.8.26.0100';

/** Importação manual de publicações (CSV ou JSON) — provedor "manual" do MVP. */
export function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'FILE' | 'PASTE'>('FILE');
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<LineError[]>([]);
  // Uma importação parcial já gravou as linhas válidas: o conteúdo passa a ser só o das rejeitadas.
  const [saved, setSaved] = useState(false);

  const run = useMutation({
    mutationFn: async () => {
      let raw = text;
      if (mode === 'FILE') {
        if (!files[0]) throw new Error('Selecione um arquivo .csv ou .json');
        raw = importText(await files[0].arrayBuffer());
      }
      const trimmed = raw.trim();
      if (!trimmed) throw new Error('Informe o conteúdo a importar');
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw new Error('JSON inválido');
        }
        const items = Array.isArray(parsed) ? parsed : ((parsed as { items?: unknown[] }).items ?? []);
        return api.post<ImportResult>('/publications/import', { items });
      }
      return api.post<ImportResult>('/publications/import', { csv: trimmed });
    },
    onMutate: () => toast.loading('Importando publicações…'),
    onSuccess: (r, _v, id) => {
      const repeated = r.duplicated
        ? r.duplicated === 1
          ? '; 1 já existia ou estava repetida no arquivo'
          : `; ${r.duplicated} já existiam ou estavam repetidas no arquivo`
        : '';
      const imported = `${r.imported === 1 ? '1 publicação importada' : `${r.imported} publicações importadas`}${repeated}`;
      const ignored = `${lineCount(r.rejected)} ${r.rejected === 1 ? 'ignorada' : 'ignoradas'}`;
      if (!r.rejected) toast.success(`${imported}.`, { id });
      else if (r.imported)
        toast.warning(`${imported}; ${ignored}.`, {
          id,
          description: 'Corrija as linhas rejeitadas e reimporte.',
        });
      else
        toast.error(`Nenhuma publicação foi importada${repeated}; ${ignored}.`, {
          id,
          description: 'Corrija as linhas rejeitadas e reimporte.',
        });
      if (r.rejected) {
        setErrors(r.errors);
        setSaved(true);
        setMode('PASTE');
        setFiles([]);
        setText(JSON.stringify(r.rejectedItems, null, 2));
      } else {
        editor.commit();
        onDone();
      }
    },
    onError: (e, _v, id) => {
      const lines = e instanceof ApiError ? importLineErrors(e) : null;
      // Nada foi importado: a lista mostra as linhas desta tentativa, não as de uma anterior.
      if (lines) setErrors(lines);
      toast.error(
        lines
          ? `Nenhuma publicação foi importada; ${lineCount(lines.length)} com erro.`
          : e instanceof ApiError
            ? // O arquivo recusado inteiro (vazio, linhas demais, aspas abertas) traz o motivo no campo.
              (e.fieldErrors.csv ?? e.fieldErrors.items ?? errorMessage(e))
            : (e as Error).message,
        { id, ...(lines ? { description: 'Corrija as linhas indicadas e importe de novo.' } : {}) },
      );
    },
  });

  const editor = useEditorGuard({ mode, files, text }, run.isPending);
  // Depois de uma importação parcial, fechar também atualiza a lista com o que entrou.
  const requestClose = () => editor.close(saved ? onDone : onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title="Importar publicações"
      footer={
        <>
          <Button variant="cancel" onClick={requestClose}>
            {errors.length ? 'Fechar' : 'Cancelar'}
          </Button>
          <Button loading={run.isPending} onClick={() => run.mutate()}>
            {saved ? 'Reimportar somente rejeitadas' : 'Importar'}
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        <p className="muted" style={{ margin: 0 }}>
          CSV com as colunas <strong>data; diário; conteúdo; número CNJ</strong> ou JSON com a lista de
          publicações. Até 500 publicações e 2 MB por importação.
        </p>
        <Segmented
          value={mode}
          onChange={setMode}
          ariaLabel="Forma de importação"
          options={[
            { value: 'FILE', label: 'Arquivo' },
            { value: 'PASTE', label: 'Colar conteúdo' },
          ]}
        />
        {mode === 'FILE' ? (
          <FileDrop
            files={files}
            onChange={setFiles}
            multiple={false}
            maxSize={MAX_SIZE}
            accept=".csv,.json,text/csv,application/json"
            buttonLabel="Enviar arquivo"
            label="Arraste o arquivo .csv ou .json aqui ou clique para carregar"
          />
        ) : (
          <Field label="Conteúdo (CSV ou JSON)" htmlFor="imp-text">
            <Textarea
              id="imp-text"
              rows={8}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLE}
            />
          </Field>
        )}
        <Disclosure title="Ver exemplo de CSV">
          <CodeBlock wrap label="Exemplo de CSV" className="max-h-45">
            {EXAMPLE}
          </CodeBlock>
        </Disclosure>
        {errors.length > 0 && (
          <div>
            <strong>Linhas não importadas</strong>
            <p>
              {saved
                ? 'As demais já foram salvas. Corrija o conteúdo acima e reimporte.'
                : 'Nenhuma publicação foi importada. Corrija as linhas indicadas e importe de novo.'}
            </p>
            <ul className="list-disc pl-5">
              {errors.map((er) => (
                <li key={er.line}>
                  Linha {er.line}: {er.message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
