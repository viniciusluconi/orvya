import { useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Banner, Button, Card, Field, HEADER_LOGO_WIDTH, Logo, Table, TextInput, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import { signatureVerifySchema } from '@orvya/shared';

interface Result {
  title: string;
  publicCode: string;
  completedAt: string;
  chainIntact: boolean;
  fileIntact: boolean;
  fileMatches: boolean | null;
  sha256: string;
  sealInfo: { holder: string; level: string; isTest: boolean };
  signers: { name: string; email: string | null; cpf: string | null; signedAt: string }[];
}
export default function VerifyPage() {
  const [params] = useSearchParams(),
    [code, setCode] = useState(params.get('code') ?? ''),
    [file, setFile] = useState<File | null>(null);
  const { errors, validate, apiError } = useFormErrors();
  const toast = useToast(),
    toastId = useId();
  const verify = useMutation({
    mutationFn: async () => {
      let sha256: string | undefined;
      if (file) {
        toast.loading('Conferindo o arquivo…', { id: toastId });
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
      }
      const input = validate(signatureVerifySchema, { code: code.trim() || undefined, sha256 });
      if (!input) { toast.dismiss(toastId); return null; }
      toast.loading('Verificando documento…', { id: toastId });
      return api.post<Result>('/public/signatures/verify', input);
    },
    // O resultado (inclusive divergências) aparece na própria página.
    onSuccess: () => toast.dismiss(toastId),
    onError: (e) => apiError(e, toastId),
  });
  const r = verify.data;
  const verdict = !r ? '' : r.fileMatches === false
    ? 'O arquivo selecionado não corresponde à via assinada.'
    : r.fileIntact && r.chainIntact
      ? 'A integridade da via assinada e da trilha de evidências confere.'
      : 'Foi encontrada uma divergência de integridade.';
  return (
    <div className="flex min-h-svh min-w-0 flex-col bg-muted/40">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-[720px] items-center px-4"><Logo width={HEADER_LOGO_WIDTH} /></div>
      </header>
      <main className="stack mx-auto w-full max-w-[720px] min-w-0 flex-1 px-4 py-6">
        <h1 className="text-xl font-semibold">Verificar documento</h1>
        <p>
          Informe o código impresso no PDF ou selecione a via assinada para conferir seu hash. O arquivo é
          analisado no seu navegador.
        </p>
        <form
          className="stack"
          onSubmit={(ev) => {
            ev.preventDefault();
            verify.mutate();
          }}
        >
          <Field label="Código de verificação" error={errors.code}>
            <TextInput
              value={code}
              maxLength={12}
              onChange={(ev) => setCode(ev.target.value.toUpperCase())}
            />
          </Field>
          <Field label="PDF assinado" hint="O arquivo permanece no seu aparelho.">
            <TextInput
              type="file"
              accept="application/pdf,.pdf"
              onChange={(ev) => setFile(ev.target.files?.[0] ?? null)}
            />
          </Field>
          <Button type="submit" loading={verify.isPending}>
            Verificar documento
          </Button>
        </form>
        {/* O resultado positivo usa um aviso neutro (role=note): esta região anuncia qualquer conclusão da verificação. */}
        <p role="status" className="sr-only">{r && r.fileIntact && r.chainIntact && r.fileMatches !== false ? `${r.title}: ${verdict}` : ''}</p>
        {r && (
          <Card title={r.title}>
            <div className="stack">
              <Banner tone={r.fileIntact && r.chainIntact && r.fileMatches !== false ? 'gray' : 'danger'}>
                {verdict}
              </Banner>
              {r.sealInfo.isTest && (
                <Banner tone="warning">Documento selado com certificado de teste.</Banner>
              )}
              <p>
                Concluído em {dateTime(r.completedAt)} · Selo {r.sealInfo.level} · {r.sealInfo.holder}
              </p>
              <p className="text-xs [overflow-wrap:anywhere]">SHA-256: {r.sha256}</p>
              <Table
                caption="Signatários do documento"
                rows={r.signers}
                rowKey={(s) => `${s.name}:${s.signedAt}`}
                columns={[
                  { key: 'name', header: 'Nome', render: (s) => s.name },
                  { key: 'cpf', header: 'CPF', width: COLUMN_WIDTH.code, render: (s) => s.cpf },
                  { key: 'signedAt', header: 'Assinou em', width: COLUMN_WIDTH.date, render: (s) => dateTime(s.signedAt) },
                ]}
              />
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}
