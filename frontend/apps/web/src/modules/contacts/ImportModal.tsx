import { useEditorGuard } from '@/lib/useEditorGuard';
import { Link } from 'react-router-dom';
import { matchText, type DuplicateMatch } from './DuplicateWarning';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, FileDrop, Modal, Textarea, Field, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';

const TEMPLATE =
  'nome,tipo,cliente,cpf_cnpj,email,telefone\nMaria Souza,PF,sim,123.456.789-09,maria@exemplo.com.br,(11) 98888-7777\nEmpresa Exemplo Ltda.,PJ,não,,contato@exemplo.com.br,(11) 3333-4444\n';
const contacts = (n: number) => `${n} ${n === 1 ? 'contato importado' : 'contatos importados'}`;
const lines = (n: number) => `${n} ${n === 1 ? 'linha não importada' : 'linhas não importadas'}`;

interface ImportResult {
  created: number;
  rejectedCsv: string;
  errors: { line: number; message: string }[];
  /** Linhas cadastradas mesmo assim, com documento, e-mail ou telefone de outro contato (aviso). */
  duplicates?: { line: number; contactId: string | null; name: string; matches: DuplicateMatch['matches'] }[];
}

/** Importar planilha de contatos (CSV). */
export function ImportModal({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [rejected, setRejected] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => {
      const f = new FormData();
      f.append(
        'file',
        result ? new File([rejected], 'contatos-rejeitados.csv', { type: 'text/csv' }) : files[0],
      );
      return api.upload<ImportResult>('/contacts/import', f);
    },
    onMutate: () => toast.loading(result ? 'Reimportando linhas rejeitadas…' : 'Importando contatos…'),
    onSuccess: (r, _v, id) => {
      setResult((previous) => ({ ...r, created: (previous?.created ?? 0) + r.created }));
      setRejected(r.rejectedCsv);
      qc.invalidateQueries({ queryKey: ['contacts'] });
      const rejectedLines = r.errors.length;
      if (!rejectedLines)
        toast[r.created ? 'success' : 'warning'](
          r.created ? `${contacts(r.created)}.` : 'Nenhum contato foi encontrado na planilha.',
          { id },
        );
      else if (r.created)
        toast.warning(`${contacts(r.created)}. ${lines(rejectedLines)}.`, {
          id,
          description: 'Corrija as linhas rejeitadas e reimporte.',
        });
      else
        toast.error(`Nenhum contato foi importado. ${lines(rejectedLines)}.`, {
          id,
          description: 'Corrija as linhas rejeitadas e reimporte.',
        });
    },
    // A planilha recusada inteira (cabeçalho, linhas demais, aspas abertas) traz o motivo no campo `file`.
    onError: (e, _v, id) =>
      toast.error(e instanceof ApiError ? (e.fieldErrors.file ?? errorMessage(e)) : errorMessage(e), { id }),
  });
  const editor = useEditorGuard({ files: files.map((file) => file.name), rejected }, m.isPending);
  const requestClose = () => editor.close(onClose);
  const downloadRejected = () => {
    const url = URL.createObjectURL(new Blob([rejected], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'contatos-rejeitados.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(['﻿' + TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo-contatos.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Modal
      open
      onClose={requestClose}
      title="Importar planilha de contatos"
      footer={
        result ? (
          <>
            <Button variant="outline" onClick={requestClose}>
              Concluir
            </Button>
            {result.errors.length > 0 && (
              <Button disabled={!rejected.trim()} loading={m.isPending} onClick={() => m.mutate()}>
                Reimportar
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="cancel" onClick={requestClose}>
              Cancelar
            </Button>
            <Button
              variant="default"
              disabled={!files.length}
              loading={m.isPending}
              onClick={() => m.mutate()}
            >
              Importar
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="stack-sm">
          <p className="m-0">{contacts(result.created)}.</p>
          {!!result.duplicates?.length && (
            <Banner tone="warning" title="Possíveis repetidos">
              <ul className="m-0 max-h-[160px] list-none overflow-auto p-0 text-sm">
                {result.duplicates.map((d) => (
                  <li key={d.line}>
                    Linha {d.line}: {matchText(d.matches)} de{' '}
                    {d.contactId ? (
                      <Link to={`/app/contacts/${d.contactId}/data`} target="_blank" rel="noopener">
                        {d.name}
                      </Link>
                    ) : (
                      `${d.name} (linha anterior)`
                    )}
                    .
                  </li>
                ))}
              </ul>
              <Link to="/app/contacts/duplicates">Ver possíveis duplicados</Link>
            </Banner>
          )}
          {/* Primeiro o motivo de cada linha; depois o texto para corrigir e reenviar só essas linhas. */}
          {result.errors.length > 0 && (
            <>
              <p className="m-0">{lines(result.errors.length)}:</p>
              <ul className="m-0 max-h-[200px] overflow-auto pl-5 text-sm text-destructive">
                {result.errors.map((e) => (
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
      ) : (
        <div className="stack-sm">
          <p className="m-0">
            Arquivo <strong>.csv</strong> no formato da planilha modelo, com até 5.000 contatos.{' '}
            <Button variant="link" size="inline" className="align-baseline" onClick={downloadTemplate}>
              Baixar planilha modelo
            </Button>
          </p>
          <FileDrop
            files={files}
            onChange={(f) => setFiles(f.slice(-1))}
            multiple={false}
            accept=".csv,text/csv"
            label="Arraste a planilha aqui ou clique para carregar"
            buttonLabel="Enviar planilha"
          />
        </div>
      )}
    </Modal>
  );
}
