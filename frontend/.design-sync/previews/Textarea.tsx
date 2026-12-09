import { Textarea, Field } from '@orvya/ui';

export const Default = () => (
  <div className="w-full max-w-md">
    <Field label="Descrição da tarefa" htmlFor="ta-1">
      <Textarea id="ta-1" placeholder="Digite a descrição da tarefa" />
    </Field>
  </div>
);

export const Filled = () => (
  <div className="w-full max-w-md">
    <Field label="Resumo do atendimento" htmlFor="ta-2" counter={{ value: 142, max: 500 }}>
      <Textarea
        id="ta-2"
        rows={4}
        defaultValue="Cliente relatou atraso no pagamento das parcelas do contrato de prestação de serviços. Solicitou análise das cláusulas de rescisão e multa."
      />
    </Field>
  </div>
);

export const States = () => (
  <div className="flex w-full max-w-md flex-col gap-4">
    <Field label="Motivo do arquivamento" htmlFor="ta-3" required error="Descreva o motivo.">
      <Textarea id="ta-3" invalid />
    </Field>
    <Field label="Observações (somente leitura)" htmlFor="ta-4">
      <Textarea id="ta-4" disabled defaultValue="Processo encerrado por acordo homologado." />
    </Field>
  </div>
);
