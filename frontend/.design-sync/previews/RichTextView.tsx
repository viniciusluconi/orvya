import { RichTextView } from '@orvya/ui';

export const Default = () => (
  <div className="w-full max-w-2xl">
    <RichTextView
      html={
        '<p>Cliente relatou <strong>atraso no pagamento</strong> das parcelas do contrato de prestação de serviços.</p><ul><li>Analisar cláusula 7ª (rescisão)</li><li>Calcular multa e juros</li></ul><p>Próximo passo: <a href="#">enviar notificação extrajudicial</a>.</p>'
      }
    />
  </div>
);
