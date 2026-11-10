import { Disclosure } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Field, FileDrop, Modal, Segmented, Textarea, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';

const EXAMPLE = 'data;diario;conteudo;cnj\n20/10/2026;DJE-SP;"Intimação: manifeste-se a parte no prazo de 15 dias.";1000123-45.2026.8.26.0100';

/** Importação manual de publicações (CSV ou JSON) — provedor "manual" do MVP. */
export function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'FILE' | 'PASTE'>('FILE');
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<{ line: number; message: string }[]>([]);

  const run = useMutation({
    mutationFn: async () => {
      let raw = text;
      if (mode === 'FILE') {
        if (!files[0]) throw new Error('Selecione um arquivo .csv ou .json');
        raw = await files[0].text();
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
        const items = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown[] }).items ?? [];
        return api.post<{ imported: number; rejected: number; errors: { line: number; message: string }[]; rejectedItems: unknown[] }>('/publications/import', { items });
      }
      return api.post<{ imported: number; rejected: number; errors: { line: number; message: string }[]; rejectedItems: unknown[] }>('/publications/import', { csv: trimmed });
    },
    onMutate: () => toast.loading('Importando publicações…'),
    onSuccess: (r, _v, id) => {
      if (!r.rejected) toast.success(`${r.imported} publicação(ões) importada(s).`, { id });
      else if (r.imported) toast.warning(`${r.imported} publicação(ões) importada(s); ${r.rejected} linha(s) ignorada(s).`, { id, description: 'Corrija as linhas rejeitadas e reimporte.' });
      else toast.error(`Nenhuma publicação foi importada; ${r.rejected} linha(s) ignorada(s).`, { id, description: 'Corrija as linhas rejeitadas e reimporte.' });
      if (r.rejected) { setErrors(r.errors); setMode('PASTE'); setFiles([]); setText(JSON.stringify(r.rejectedItems, null, 2)); }
      else { editor.commit(); onDone(); }
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && Array.isArray(e.details?.errors)) setErrors(e.details!.errors as { line: number; message: string }[]);
      toast.error(e instanceof ApiError ? errorMessage(e) : (e as Error).message, { id });
    },
  });

  const editor = useEditorGuard({ mode, files, text }, run.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title="Importar publicações"
      width={640}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            {errors.length ? 'Fechar' : 'Cancelar'}
          </Button>
          <Button loading={run.isPending} onClick={() => run.mutate()}>
            {errors.length ? 'Reimportar somente rejeitadas' : 'Importar'}
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        <p className="muted" style={{ margin: 0 }}>
          Envie um arquivo CSV com as colunas <strong>data; diário; conteúdo; número CNJ</strong> (separadas por ponto e vírgula ou vírgula) ou um JSON com a lista de
          publicações. Publicações com número CNJ cadastrado terão o processo sugerido automaticamente.
        </p>
        <Segmented value={mode} onChange={setMode} ariaLabel="Forma de importação" options={[{ value: 'FILE', label: 'Arquivo' }, { value: 'PASTE', label: 'Colar conteúdo' }]} />
        {mode === 'FILE' ? (
          <FileDrop files={files} onChange={setFiles} multiple={false} accept=".csv,.json,text/csv,application/json" buttonLabel="Enviar arquivo" label="Arraste o arquivo .csv ou .json aqui ou clique para carregar" />
        ) : (
          <Field label="Conteúdo (CSV ou JSON)" htmlFor="imp-text">
            <Textarea id="imp-text" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLE} />
          </Field>
        )}
        <Disclosure title="Ver exemplo de CSV">
          <pre className="m-0 max-h-[180px] overflow-auto rounded-md bg-muted p-2 text-sm whitespace-pre-wrap">{EXAMPLE}</pre>
        </Disclosure>
        {errors.length > 0 && (
          <div>
            <strong>Linhas não importadas</strong><p>As linhas aceitas estão salvas. Corrija somente o JSON rejeitado acima antes de tentar novamente.</p>
            <ul className="list-disc pl-5">
              {errors.map((er) => (
                <li key={er.line} >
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
