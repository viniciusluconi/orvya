-- Fatura da plataforma: o vencimento prorrogado não muda a data da recorrência, que é a do período pago; e o valor
-- recebido em dinheiro pode ser diferente do valor da fatura. Vazios quando não houve prorrogação nem recebimento em dinheiro.
ALTER TABLE "PlatformInvoice" ADD COLUMN "originalDueDate" TIMESTAMP(3);
ALTER TABLE "PlatformInvoice" ADD COLUMN "receivedValue" DECIMAL(14,2);
